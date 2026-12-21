// Fast static check of the page's own code, for mistakes that a look at the page may miss or that take it down at once.
//
//   node tools/check-code.js            this project
//   node tools/check-code.js <folder>   another copy of it (an older version, say)
//
// 1. Every file in js/ and data/ (and the vendored sim) parses, as the browser will read it: ES modules, or classic scripts
//    (the background worker, everything index.html loads with a plain <script src>). A stray apostrophe in a lesson once
//    kept the whole page from starting.
// 2. Every file of ours that index.html names is there, with the same capital letters (GitHub Pages minds them, Windows does not).
// 3. Names nobody declared, exports a file does not have, imports of files that are not there. This uses the TypeScript
//    checker, but only these few of its messages. The project has no TypeScript and nothing is downloaded: it takes the one
//    in node_modules if there is one, else the one inside an installed VS Code. With neither, it says that the names were
//    not checked and the rest still counts.
//
// Not seen: a name the browser happens to have too (name, event, status, length, open, stop ...) and a wrong property of an
// object (x.lenght). Exit code 1 on a problem. The git pre-commit hook (tools/pre-commit) runs this before every commit.
const fs = require('fs'), path = require('path'), vm = require('vm'), { spawnSync } = require('child_process');

const WORKER = 'js/sim-worker.js';                         // a classic script (importScripts), not a module

// The parsing itself runs in a second Node: compiling a module without running it needs a flag. One process for all files.
if (process.argv[2] === '--parse') {
  const input = JSON.parse(fs.readFileSync(0, 'utf8')), bad = [];
  input.files.forEach(function (f) {
    const code = fs.readFileSync(path.join(input.root, f.name), 'utf8');
    try {
      if (f.module) new vm.SourceTextModule(code, { identifier: f.name }); else new vm.Script(code, { filename: f.name });
    } catch (e) { bad.push({ name: f.name, text: String(e.stack) }); }
  });
  process.stdout.write(JSON.stringify(bad));
  process.exit(0);
}

const root = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, '..');
const problems = [];

function list(dir) {
  const full = path.join(root, dir);
  if (!fs.existsSync(full)) return [];
  return fs.readdirSync(full).filter(function (n) { return /\.js$/.test(n); }).map(function (n) { return dir + '/' + n; });
}
const js = list('js'), classic = list('data').concat(list('vendor/warlock-sim/data'), list('vendor/warlock-sim/engine'), js.filter(function (f) { return f === WORKER; }));
const modules = js.filter(function (f) { return f !== WORKER; });
if (!modules.length) { console.error('FAIL: no js/ files in ' + root); process.exit(1); }

// ---------- 1. everything parses ----------
const run = spawnSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', __filename, '--parse'], {
  input: JSON.stringify({ root: root, files: modules.map(function (n) { return { name: n, module: true }; }).concat(classic.map(function (n) { return { name: n, module: false }; })) }),
  encoding: 'utf8', maxBuffer: 1e8 });
if (run.status !== 0) problems.push('the parser did not run: ' + (run.stderr || run.error));
else JSON.parse(run.stdout).forEach(function (b) {
  // A module's error does not say where; Node's own check of that one file does (the line, its text, an arrow).
  const again = modules.indexOf(b.name) < 0 ? null : spawnSync(process.execPath, ['--input-type=module', '--check'], { input: fs.readFileSync(path.join(root, b.name)), encoding: 'utf8' });
  const text = again && again.status ? again.stderr.replace(/^.*?:(\d+)\r?\n/, 'line $1\n') : b.text;
  problems.push('does not parse: ' + b.name + ': ' + text.split('\n    at ')[0].trim().replace(/(\r?\n\s*)*\r?\n/g, '\n     '));
});
const parsed = !problems.length;

// ---------- 2. the files index.html names ----------
// Exists with exactly this spelling, folder by folder.
function there(rel) {
  let dir = root;
  return rel.split('/').every(function (part) {
    const ok = fs.existsSync(dir) && fs.statSync(dir).isDirectory() && fs.readdirSync(dir).indexOf(part) >= 0;
    dir = path.join(dir, part);
    return ok;
  });
}
const page = path.join(root, 'index.html');
let named = 0;
if (fs.existsSync(page)) {
  const html = fs.readFileSync(page, 'utf8').replace(/<!--[\s\S]*?-->/g, ''), seen = {};
  const find = /\b(?:href|src)="([^"#:?]+)(?:\?[^"]*)?"|"\.\/(js\/[^"?]+)":/g;      // addresses (not https:), and the import map's
  let m;
  while ((m = find.exec(html))) seen[m[1] || m[2]] = true;
  Object.keys(seen).forEach(function (f) { named++; if (!there(f.replace(/^\.\//, ''))) problems.push('index.html names a file that is not there: ' + f); });
}

// ---------- 3. names, exports, imports ----------
function findTypeScript() {
  const spots = [path.join(__dirname, '..', 'node_modules', 'typescript', 'lib', 'typescript.js')], inside = path.join('resources', 'app', 'extensions', 'node_modules', 'typescript', 'lib', 'typescript.js');
  [process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs'), process.env.ProgramFiles, process.env['ProgramFiles(x86)']].forEach(function (base) {
    if (!base) return;
    const code = path.join(base, 'Microsoft VS Code');
    spots.push(path.join(code, inside));                   // the older layout, without a version folder
    let subs = [];
    try { subs = fs.readdirSync(code); } catch (e) { /* not installed there */ }
    subs.forEach(function (s) { spots.push(path.join(code, s, inside)); });
  });
  return spots.filter(function (f) { return fs.existsSync(f); })[0] || null;
}
// The messages that count: a name nobody declared (also in { shorthand }), an export or a module that is not there, a file
// name in other capital letters, a const that is given a new value, a let / const used before its line has run.
const CODES = [2304, 2552, 2503, 2580, 2581, 2582, 2583, 2584, 2592, 2593, 18004,
               2305, 2614, 2724, 2459, 2460, 1192, 2613,
               2307, 2306, 2792, 2834, 2835, 5097, 1149, 1261,
               2588, 2448];
function checkNames(ts, files, lib, globals) {
  const extra = path.join(root, '__globals.d.ts').replace(/\\/g, '/');        // only in memory
  const options = { allowJs: true, checkJs: true, noEmit: true, skipLibCheck: true, strict: false, types: [], lib: lib,
                    target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
                    forceConsistentCasingInFileNames: true };
  const host = ts.createCompilerHost(options), read = host.getSourceFile, exists = host.fileExists;
  host.fileExists = function (f) { return f === extra || exists(f); };
  host.getSourceFile = function (f, target) { return f === extra ? ts.createSourceFile(f, globals, target) : read.apply(host, arguments); };
  const program = ts.createProgram([extra].concat(files.map(function (f) { return path.join(root, f).replace(/\\/g, '/'); })), options, host);
  const out = [], base = path.join(root, '/').replace(/\\/g, '/');
  function text(d) { return (typeof d.messageText === 'string' ? d.messageText : d.messageText.messageText).split(base).join(''); }
  program.getSourceFiles().forEach(function (sf) {
    if (sf.isDeclarationFile) return;
    program.getSemanticDiagnostics(sf).forEach(function (d) {
      if (CODES.indexOf(d.code) < 0) return;
      const at = sf.getLineAndCharacterOfPosition(d.start);
      out.push(path.relative(root, sf.fileName).replace(/\\/g, '/') + ':' + (at.line + 1) + ':' + (at.character + 1) + ' ' + text(d));
    });
  });
  // Spelled in other capital letters than the file on disk (a program-wide message).
  program.getOptionsDiagnostics().concat(program.getGlobalDiagnostics()).forEach(function (d) { if (CODES.indexOf(d.code) >= 0) out.push(text(d)); });
  return out;
}

let names = 'names NOT checked: files that do not parse come first';
if (parsed) {
  const where = findTypeScript();
  if (!where) names = 'names NOT checked: no TypeScript found (neither node_modules nor an installed VS Code)';
  else {
    const ts = require(where);
    // three comes from the CDN: everything in it is taken as it is. The worker has globals of its own, so it is looked at alone
    // (its top-level names must not count as declared in the other files).
    problems.push.apply(problems, checkNames(ts, modules, ['lib.esnext.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'], "declare module 'three';"));
    if (js.indexOf(WORKER) >= 0) problems.push.apply(problems, checkNames(ts, [WORKER], ['lib.esnext.d.ts', 'lib.webworker.d.ts'], ''));
    names = 'names, exports and imports checked (TypeScript ' + ts.version + ')';
  }
}

console.log((modules.length + classic.length) + ' scripts parsed, ' + named + ' files named by index.html, ' + names);
if (problems.length) { console.log('FAIL\n - ' + problems.join('\n - ')); process.exit(1); }
console.log('OK');
