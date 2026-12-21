// After a push: waits until GitHub Pages serves the new version, then compares every file the page loads with the commit.
//
//   node tools/check-live.mjs                wait for origin/main's version (at most 9 minutes), then compare
//   node tools/check-live.mjs --no-wait      look once
//   node tools/check-live.mjs --ref <ref>    another commit than origin/main
//
// The version is the ?v= stamp in index.html (tools/stamp.js). What is compared is the committed content (git show), not the
// files on disk, which may already be ahead. Line endings do not count. It only reads: plain requests, no browser, so it does
// not see whether the page starts. Exit code 1 when a file is missing or different, or the version never came.
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const SITE = 'https://xnwlk.github.io/ForeverWarlocking/', EVERY = 5, LIMIT = 9 * 60;
const root = path.join(import.meta.dirname, '..'), args = process.argv.slice(2);
const wait = !args.includes('--no-wait'), ref = args.includes('--ref') ? args[args.indexOf('--ref') + 1] : 'origin/main';

const git = (...a) => execFileSync('git', a, { cwd: root, maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'ignore'] });
// Binary files (pictures) are compared byte for byte, the rest without their line endings.
const TEXT = /\.(html|css|js|json|md|svg)$/;
const same = (name, a, b) => TEXT.test(name) ? a.toString('utf8').replace(/\r\n/g, '\n') === b.toString('utf8').replace(/\r\n/g, '\n') : a.equals(b);
const versionOf = html => (/js\/main\.js\?v=([0-9a-f]+)/.exec(html) || [])[1] || 'none';
async function get(file) {
  for (let tries = 1; ; tries++) {
    try {
      const r = await fetch(SITE + file, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; page check)', 'Cache-Control': 'no-cache' }, signal: AbortSignal.timeout(20000) });
      if (r.ok || r.status === 404 || tries >= 3) return { status: r.status, body: Buffer.from(await r.arrayBuffer()) };
    } catch (e) { if (tries >= 3) return { status: String(e.cause && e.cause.code || e.message), body: Buffer.alloc(0) }; }
    await new Promise(done => setTimeout(done, 1000));
  }
}

// Returns the exit code. (process.exit() right after a fetch can crash Node on Windows, so the script ends by itself.)
async function main() {
  let commit, page;
  try { commit = git('rev-parse', '--short', ref).toString().trim(); page = git('show', ref + ':index.html').toString('utf8'); } catch (e) { console.log('FAIL: no commit ' + ref); return 1; }
  const want = versionOf(page), began = Date.now();
  console.log(ref + ' is ' + commit + ', version ' + want);

  // ---------- wait for it ----------
  let live = null, said = '';
  for (;;) {
    const r = await get('index.html?t=' + Date.now());       // a new address each time: no old copy from a cache
    live = r.status === 200 ? versionOf(r.body.toString('utf8')) : 'not served (' + r.status + ')';
    const seconds = Math.round((Date.now() - began) / 1000);
    if (live === want) { console.log('live after ' + seconds + ' s'); break; }
    if (live !== said) { console.log('the page has version ' + live + (wait ? ', waiting ...' : '')); said = live; }
    if (!wait || seconds + EVERY > LIMIT) { console.log('FAIL: version ' + want + ' is not live' + (wait ? ' after ' + seconds + ' s' : '')); return 1; }
    await new Promise(done => setTimeout(done, EVERY * 1000));
  }

  // ---------- compare ----------
  // Every address of ours in index.html (the import map's too), and what the worker loads: it names the vendored files itself.
  const files = new Map([['index.html', 'index.html?t=' + Date.now()]]);
  for (const m of page.matchAll(/"(?:\.\/)?((?:css|js|data|vendor|art)\/[^"?]+)(\?v=[0-9a-f]+)?"/g)) if (m[2] || !files.has(m[1])) files.set(m[1], m[1] + (m[2] || ''));
  files.set('js/sim-worker.js', 'js/sim-worker.js?v=' + want);
  files.set('vendor/warlock-sim/manifest.json', 'vendor/warlock-sim/manifest.json');
  // A file in js/, css/ or data/ that the commit has and index.html does not name would never get a stamp.
  git('ls-tree', '-r', '--name-only', ref, 'css', 'js', 'data').toString().split('\n').filter(Boolean).forEach(f => { if (!files.has(f)) files.set(f, f + '?v=' + want); });

  const problems = [], bodies = {}, queue = [...files];
  let ok = 0, bytes = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let next; (next = queue.shift());) {
      const [name, address] = next, r = await get(address);
      let mine = null;
      try { mine = git('show', ref + ':' + name); } catch (e) { problems.push(name + ': index.html names it, but it is not in ' + commit); continue; }
      if (r.status !== 200) { problems.push(name + ': ' + r.status); continue; }
      bodies[name] = r.body.toString('utf8'); bytes += r.body.length;
      if (same(name, r.body, mine)) ok++; else problems.push(name + ': different from ' + commit);
    }
  }));

  const manifest = JSON.parse(bodies['vendor/warlock-sim/manifest.json'] || '{}'), order = /"simCommit":\s*"([^"]+)"/.exec(bodies['data/build-order.js'] || '');
  const stamped = [...files.values()].filter(a => a.endsWith('?v=' + want)).length;
  console.log(ok + ' of ' + files.size + ' files the same as ' + commit + ' (' + stamped + ' on version ' + want + ', ' + Math.round(bytes / 1024) + ' KB)');
  console.log('sim data: manifest ' + (manifest.commit || '?') + ' (' + (manifest.subject || '?') + '), build order ' + (order ? order[1] : '?'));
  if (order && manifest.commit && order[1] !== manifest.commit) problems.push('build-order.js is from sim commit ' + order[1] + ', the vendored copy from ' + manifest.commit + ': run tools/gen-build-order.js');
  if (problems.length) { console.log('FAIL\n - ' + problems.join('\n - ')); return 1; }
  console.log('OK');
  return 0;
}
process.exitCode = await main();
