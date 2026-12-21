# One command for a sync round with the Warlock sim: copies its files, then runs every check and says what to look at.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File tools\sync.ps1 [-Sim <path to the sim project>] [-Combat]
#   -Combat  run the four check-combat bases even when only manifest.json changed (or nothing)
# It never commits or pushes, and it only reads the sim's folder. "Changed" always means: against the last commit here.
# What it cannot decide: whether a change in the sim's engine or data needs a rule in js/combat.js. It says so when there is one.
# Exit code 1 when a check failed. Keep this file ASCII (Windows PowerShell 5.1).
param([string]$Sim = (Join-Path $PSScriptRoot '..\..\wow-forever-warlock-sim'), [switch]$Combat)
$ErrorActionPreference = 'Stop'
$began = Get-Date

if (-not (Test-Path $Sim)) { throw "Sim project not found: $Sim" }
$simRoot = (Resolve-Path $Sim).Path
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = Join-Path $env:ProgramFiles 'nodejs\node.exe' }
if (-not (Test-Path $node)) { throw 'Node was not found: the checks need it.' }
$env:GIT_TERMINAL_PROMPT = '0'                             # never wait for a password
$console = [Console]::OutputEncoding
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false   # what git and node write

$problems = @(); $notes = @()
function Write-Step([string]$text) { Write-Host ''; Write-Host "== $text" }
# Runs git in a folder; its messages on the error stream are dropped, $script:gitCode is its exit code.
function Invoke-GitIn([string]$dir, [string[]]$arguments) {
  $ErrorActionPreference = 'Continue'
  $out = & git -C $dir $arguments 2>$null
  $script:gitCode = $LASTEXITCODE
  return $out
}
# Runs a Node tool of this project, shows what it prints, and notes a failure.
function Invoke-Tool([string]$name, [string[]]$arguments) {
  $ErrorActionPreference = 'Continue'
  & $node (Join-Path $PSScriptRoot $name) $arguments | ForEach-Object { Write-Host "  $_" }
  if ($LASTEXITCODE -ne 0) { $script:problems += "$name failed"; return $false }
  return $true
}
function Read-Ranking([string]$js) {
  if ($js -notmatch '(?s)FW_BUILD_ORDER = (\{.*\});') { return @() }
  return @(($Matches[1] | ConvertFrom-Json).order)
}

try {
  # ---------- the sim's side ----------
  Write-Step 'The sim'
  $dirty = Invoke-GitIn $simRoot @('status', '--porcelain', '--', 'data', 'engine')
  if ($gitCode -ne 0) { throw "Not a git folder: $simRoot" }
  if ($dirty) {
    Write-Host 'STOP: the sim has uncommitted changes in data/ or engine/ (work in progress there). Nothing was copied.'
    $dirty | ForEach-Object { Write-Host "  $_" }
    exit 1
  }
  $head = Invoke-GitIn $simRoot @('rev-parse', 'HEAD')
  $short = Invoke-GitIn $simRoot @('rev-parse', '--short', 'HEAD')
  $subject = Invoke-GitIn $simRoot @('log', '-1', '--format=%s')
  Write-Host "  $short $subject"
  # On its GitHub? Asks the server which commit its main branch is at (nothing is fetched).
  $remote = (@(Invoke-GitIn $simRoot @('ls-remote', 'origin', 'refs/heads/main'))[0] -split '\s')[0]
  if (-not $remote) { $notes += "could not ask GitHub whether the sim's $short is there" }
  elseif ($remote -ne $head) {
    Invoke-GitIn $simRoot @('merge-base', '--is-ancestor', $head, $remote) | Out-Null
    if ($gitCode -ne 0) { $notes += "the sim's $short is NOT on its GitHub yet (main there is $($remote.Substring(0, 7))): do not push this sync before the sim is pushed" }
  }
  $oldManifest = (Invoke-GitIn $root @('show', 'HEAD:vendor/warlock-sim/manifest.json')) -join "`n" | ConvertFrom-Json
  $since = @(Invoke-GitIn $simRoot @('log', '--oneline', "$($oldManifest.commit)..HEAD"))
  if ($gitCode -ne 0) { $since = @(); $notes += "the last sync's commit $($oldManifest.commit) is not in the sim's history" }
  Write-Host "  last sync committed here: $($oldManifest.commit); new commits since: $($since.Count)"
  $since | ForEach-Object { Write-Host "    $_" }

  # ---------- copy, load, ranking ----------
  Write-Step 'Copy (sync-sim.ps1)'
  & (Join-Path $PSScriptRoot 'sync-sim.ps1') -Sim $simRoot
  $copied = [IO.File]::ReadAllText((Join-Path $root 'vendor\warlock-sim\manifest.json')) | ConvertFrom-Json
  if ($copied.uncommittedChanges -or $copied.commit -ne $short) { $problems += 'the sim changed while it was being copied: run this again once its work is committed' }
  Write-Step 'Does it load (check-vendor.js)'
  $vendorOk = Invoke-Tool 'check-vendor.js' @()
  Write-Step 'The build ranking (gen-build-order.js)'
  $rankOk = Invoke-Tool 'gen-build-order.js' @($simRoot)
  $before = Read-Ranking ((Invoke-GitIn $root @('show', 'HEAD:data/build-order.js')) -join "`n")
  $after = Read-Ranking ([IO.File]::ReadAllText((Join-Path $root 'data\build-order.js')))
  $moved = @()
  for ($i = 0; $i -lt $after.Count; $i++) {
    $was = -1
    for ($j = 0; $j -lt $before.Count; $j++) { if ($before[$j].key -eq $after[$i].key) { $was = $j } }
    $now = [Math]::Round([double]$after[$i].dps)
    if ($was -lt 0) { $moved += "$($after[$i].key): new, place $($i + 1), $now" }
    elseif ($was -ne $i -or [Math]::Round([double]$before[$was].dps) -ne $now) { $moved += "$($after[$i].key): place $($was + 1) to $($i + 1), $([Math]::Round([double]$before[$was].dps)) to $now" }
  }
  $before | Where-Object { @($after | ForEach-Object { $_.key }) -notcontains $_.key } | ForEach-Object { $moved += "$($_.key): gone" }
  $ranking = 'ranking unchanged'
  if ($moved.Count) { $ranking = 'ranking CHANGED (' + ($moved -join '; ') + ')' }
  Write-Host "  $ranking"

  # ---------- what changed ----------
  Write-Step 'What changed against the last commit'
  $changed = @(Invoke-GitIn $root @('diff', 'HEAD', '--name-only', '--', 'vendor', 'data/build-order.js'))
  $new = @(Invoke-GitIn $root @('ls-files', '--others', '--exclude-standard', '--', 'vendor'))
  $rules = @(($changed + $new) | Where-Object { $_ -match '^vendor/warlock-sim/(data|engine)/' } | ForEach-Object { $_ -replace '^vendor/warlock-sim/', '' })
  if ($changed.Count + $new.Count) {
    Invoke-GitIn $root @('diff', 'HEAD', '--stat=110', '--', 'vendor', 'data/build-order.js') | ForEach-Object { Write-Host " $_" }
    $new | ForEach-Object { Write-Host "  new file (not in the diff below): $_" }
    $diffFile = Join-Path $env:TEMP "forever-warlocking-sync-$short.diff"
    Invoke-GitIn $root @('diff', 'HEAD', "--output=$diffFile", '--', 'vendor', 'data/build-order.js') | Out-Null
    Write-Host "  full diff: $diffFile"
  } else { Write-Host '  nothing: the copy is already the one that is committed.' }

  # ---------- the casting rules against the engine ----------
  $combatLine = 'check-combat not run (no data or engine file changed)'
  if ($rules.Count -or $Combat) {
    Write-Step 'The casting rules against the engine (check-combat.mjs, four at a time, lowest priority)'
    $jobs = @()
    foreach ($base in 'plain', 'page', 'max', 'p1') {
      $out = Join-Path $env:TEMP "forever-warlocking-check-combat-$base.txt"
      $p = Start-Process -FilePath $node -ArgumentList @("`"$(Join-Path $PSScriptRoot 'check-combat.mjs')`"", $base) -WorkingDirectory $root -NoNewWindow -PassThru -RedirectStandardOutput $out -RedirectStandardError "$out.err"
      $null = $p.Handle                                    # without this Windows PowerShell loses the exit code
      try { $p.PriorityClass = 'Idle' } catch { }
      $jobs += [pscustomobject]@{ Base = $base; Process = $p; Out = $out }
    }
    $total = 0; $failed = @()
    try {
      foreach ($job in $jobs) {
        $job.Process.WaitForExit()
        $text = @(Get-Content -LiteralPath $job.Out -Encoding UTF8) + @(Get-Content -LiteralPath "$($job.Out).err" -Encoding UTF8)
        $last = @($text | Where-Object { $_ })[-1]
        $seconds = [Math]::Round(($job.Process.ExitTime - $job.Process.StartTime).TotalSeconds)
        $bad = $job.Process.ExitCode -ne 0
        if ("$last" -match '(\d+) (?:of \d+ )?fights') { $total += [int]$Matches[1] }
        Write-Host ("  {0,-6} {1,-5} {2,4} s  {3}" -f $job.Base, $(if ($bad) { 'FAIL' } else { 'OK' }), $seconds, $last)
        if ($bad) {
          $failed += $job.Base
          $text | Where-Object { $_ -match 'FAIL|Error' } | Select-Object -First 3 | ForEach-Object { Write-Host "         $($_.Substring(0, [Math]::Min(300, $_.Length)))" }
          Write-Host "         all of it: $($job.Out)"
        } else { Remove-Item -LiteralPath $job.Out, "$($job.Out).err" -Force -Confirm:$false -ErrorAction SilentlyContinue }
      }
    } finally { $jobs | ForEach-Object { if (-not $_.Process.HasExited) { $_.Process.Kill() } } }   # stopped by hand: leave nothing running
    if ($failed.Count) { $problems += "check-combat failed ($($failed -join ', '))"; $combatLine = "check-combat FAILS ($($failed -join ', '))" }
    else { $combatLine = "check-combat $total fights OK" }
  }

  # ---------- the game's own code ----------
  Write-Step 'The code (check-code.js)'
  $codeOk = Invoke-Tool 'check-code.js' @()
  Write-Step 'Playing it (check-play.mjs)'
  $playOk = Invoke-Tool 'check-play.mjs' @()

  # ---------- summary ----------
  Write-Step "Summary ($([Math]::Round(((Get-Date) - $began).TotalSeconds)) s)"
  if ($rules.Count) {
    Write-Host "  Sim data or engine changed: $($rules -join ', ')."
    Write-Host '  LOOK AT THE DIFF: does a new or changed rule have to be carried over to js/combat.js (or shown in a tooltip, a lesson,'
    Write-Host '  the Fight panel)? The checks only see rules their fights use; no script can tell you this.'
  }
  $notes | ForEach-Object { Write-Host "  NOTE: $_" }
  $problems | ForEach-Object { Write-Host "  FAIL: $_" }
  if (-not $problems.Count) { Write-Host '  All checks passed.' }
  if ($changed.Count + $new.Count) {
    $version = ''; $title = $subject
    if ($subject -match '^(v\d+)\s*:\s*(.*)$') { $version = $Matches[1] + ' '; $title = $Matches[2] }
    $what = 'manifest only'
    if ($rules.Count) { $what = $title }
    $files = 'Only manifest.json changed'
    if ($rules.Count) { $files = 'Vendored ' + ($rules -join ', ') }
    elseif ($changed -contains 'data/build-order.js') { $files = 'Only manifest.json and build-order.js changed' }
    Write-Host '  For the changelog:'
    Write-Host ''
    Write-Host "## $(Get-Date -Format 'yyyy-MM-dd') $([char]0x2014) Sync with sim $version($short): $what"
    Write-Host ''
    if ($since.Count -gt 1) { $files += " ($($since.Count) sim commits since $($oldManifest.commit))" }
    Write-Host "$files. Build $ranking. $combatLine; check-vendor $(if ($vendorOk) { 'OK' } else { 'FAILS' }), check-code $(if ($codeOk) { 'OK' } else { 'FAILS' }), check-play $(if ($playOk) { 'OK' } else { 'FAILS' }). Not pushed."
    Write-Host ''
  } else { Write-Host '  Nothing to commit from this sync.' }
  Write-Host '  Nothing was committed or pushed.'
  if ($problems.Count) { exit 1 }
} finally { [Console]::OutputEncoding = $console }
