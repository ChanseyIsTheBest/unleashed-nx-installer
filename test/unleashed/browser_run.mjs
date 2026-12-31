// The page in a real Chrome (headless, with a profile of its own), driven through its debugging port: files chosen, options set, the folder or the zip made.
//   node test/unleashed/browser_run.mjs --profile=<scratch folder> [--folder=<game folder>] [--files=<a;b>] [--to=folder|zip|none] [--down=<folder for the zip>]
//     [--only=<regular expression of the files the page is to know>] [--level=more] [--movies=keep] [--no-hevc] [--break-hevc[=n]] [--stop=<s>] [--shot=<png>] [--quota=<bytes>]
//     [--cores=<n>] [--memory=<GB the browser says>] [--most=<MB>] [--trace] [--port=8765] [--chrome=<chrome.exe>]
// A watcher adds up the private memory of this Chrome's processes, says where its peak was, and ends that Chrome when it has more than --most (2500), or when the PC has
// less than 4 GB left to give. --trace: also each time it has changed by 150 MB.
// --no-hevc: a browser that cannot encode H.265. --break-hevc=n: every encoder in the workers gives up after n pictures (n 200 when left out).
// "folder" is the browser's own private file system in the profile (the same kind of handle as a chosen folder: a picker cannot be used without a person).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { root } from './node_tools.mjs';

const option = (name, value = '') => (process.argv.find((a) => a.startsWith(`--${name}=`)) || `--${name}=${value}`).slice(name.length + 3), flag = (name) => process.argv.includes(`--${name}`);
const port = Number(option('port', 8765)), debug = port + 1, profile = path.resolve(option('profile')), t0 = Date.now();
const time = () => `${((Date.now() - t0) / 1000).toFixed(0)} s`, wait = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn('python', [path.join(root, 'serve.py'), String(port), root], { stdio: 'ignore' });
fs.mkdirSync(profile, { recursive: true });
const chrome = spawn(option('chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe'), [`--remote-debugging-port=${debug}`, `--user-data-dir=${profile}`, '--headless=new', '--no-first-run',
  '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--window-size=1000,1400', 'about:blank'], { stdio: 'ignore' });
os.setPriority(chrome.pid, os.constants.priority.PRIORITY_LOW);  // (idle: other work on the PC goes first; the processes Chrome starts later inherit it)
let told = 0, peak = { all: 0 }, doing = 'start', heard = Date.now();
const watcher = spawn('powershell', ['-NoProfile', '-Command', `while ($true) { $p = Get-CimInstance Win32_Process -Filter 'ProcessId=${chrome.pid} OR ParentProcessId=${chrome.pid}';
  $l = ($p | ForEach-Object { $t = if ($_.CommandLine -match '--type=([a-z-]+)') { $Matches[1] } else { 'browser' }; '{0}={1:0}' -f $t, ($_.PrivatePageCount / 1MB) }) -join ',';
  $f = (Get-CimInstance Win32_OperatingSystem).FreeVirtualMemory; Write-Output ('{0:0} {1}' -f ($f / 1KB), $l); Start-Sleep -Milliseconds 700 }`], { stdio: ['ignore', 'pipe', 'ignore'] });
// What each worker of the page holds: [script, JavaScript, buffers and WebAssembly] in MB, asked every three seconds.
const sessions = new Map(), holds = () => [...sessions.values()].filter((x) => x.now).map((x) => `${x.name} ${x.now.join('+')}`).join(', ');
const end = (code) => {
  console.log(`${time()} memory: at most ${peak.all} MB in all at ${peak.at}: ${peak.doing}\n  processes: ${peak.list}\n  JavaScript + buffers and WebAssembly: ${peak.holds}`);
  chrome.kill(); server.kill(); watcher.kill(); process.exit(code);
};
watcher.stdout.on('data', (d) => {
  for (const line of String(d).trim().split(/\r?\n/)) {
    const [left, list = ''] = line.split(' '), free = Number(left), all = list.split(',').reduce((n, x) => n + Number(x.split('=')[1] ?? 0), 0);
    if (!free || !all) continue;  // (Windows did not answer this time; 45 seconds without an answer end the run, below)
    heard = Date.now();
    if (flag('trace') && Math.abs(all - told) > 150) { told = all; console.log(`${time()} trace ${all} MB: ${list}\n      ${holds()}`); }
    if (all > peak.all) peak = { all, list, at: time(), doing, holds: holds() };
    if (all > Number(option('most', 2500)) || free < 4000) { console.log(`${time()} ENDED BY THE WATCHER: ${all} MB in this Chrome, ${free} MB left on the PC, ${doing}`); end(9); }
  }
});
watcher.on('exit', () => { console.log('the watcher ended'); end(9); });
setInterval(() => { if (Date.now() - heard > 45000) { console.log('the watcher is silent'); end(9); } }, 5000);
process.on('SIGINT', () => end(130));

let target = null;
for (let i = 0; i < 100 && !target; i++) { await wait(200); target = await fetch(`http://127.0.0.1:${debug}/json`).then((r) => r.json()).then((l) => l.find((x) => x.type === 'page')).catch(() => null); }
if (!target) { console.log('no Chrome'); end(1); }
const ws = new WebSocket(target.webSocketDebuggerUrl), waiting = new Map();
await new Promise((r) => { ws.onopen = r; });
let id = 0;
const send = (method, params = {}) => new Promise((resolve, reject) => { waiting.set(++id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
ws.onmessage = ({ data }) => {
  const m = JSON.parse(data);
  if (m.method === 'Target.attachedToTarget') {  // the page's workers, and theirs: their errors too
    sessions.set(m.params.sessionId, { name: m.params.targetInfo.url.split('/').pop() });
    const sessionId = m.params.sessionId, broken = option('break-hevc', flag('break-hevc') ? 200 : ''), tell = (method, params = {}) => ws.send(JSON.stringify({ id: ++id, sessionId, method, params }));
    tell('Runtime.enable'); tell('Log.enable'); tell('Inspector.enable'); tell('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    // (Seconds before anything in a new worker opens an encoder. A worker that is only just starting has no VideoEncoder yet: again.)
    const spoil = (left) => {
      waiting.set(++id, { resolve: (r) => { if (r.result?.value === undefined && left) setTimeout(spoil, 100, left - 1); }, reject: () => { if (left) setTimeout(spoil, 100, left - 1); } });
      ws.send(JSON.stringify({ id, sessionId, method: 'Runtime.evaluate', params: { expression: `(() => { if (!self.VideoEncoder) return; const real = VideoEncoder.prototype.encode; let n = 0;
        VideoEncoder.prototype.encode = function (...a) { if (++n > ${Number(broken)}) throw new DOMException('the test broke it', 'OperationError'); return real.apply(this, a); }; return 'broken'; })()` } }));
    };
    if (broken) spoil(50);
    return;
  }
  if (m.method === 'Target.detachedFromTarget') { sessions.delete(m.params.sessionId); return; }
  if (m.method === 'Inspector.targetCrashed') console.log(`${time()} A WORKER CRASHED`);
  if (m.id) { const w = waiting.get(m.id); if (!w) return; waiting.delete(m.id); if (m.error) w.reject(new Error(JSON.stringify(m.error))); else w.resolve(m.result); return; }
  if (m.method === 'Runtime.exceptionThrown') console.log(`${time()} PAGE ERROR`, m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled') console.log(`${time()} console:`, ...m.params.args.map((a) => a.value ?? a.description));
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') console.log(`${time()} log:`, m.params.entry.text, m.params.entry.url ?? '');
  if (m.method === 'Browser.downloadProgress' && m.params.state !== 'inProgress') console.log(`${time()} download ${m.params.state}: ${m.params.receivedBytes} bytes`);
};
setInterval(() => {
  for (const [sessionId, one] of [['', sessions.get('') ?? sessions.set('', { name: 'page' }).get('')], ...sessions]) {
    const mine = ++id;
    waiting.set(mine, { resolve: (u) => { one.now = [u.usedSize, u.backingStorageSize ?? 0].map((n) => Math.round(n / 1048576)); }, reject: () => {} });
    ws.send(JSON.stringify({ id: mine, method: 'Runtime.getHeapUsage', ...(sessionId && { sessionId }) }));
  }
}, 3000);
// (Chrome raises some of its processes by itself: down again, every ten seconds.)
const whole = new WebSocket((await fetch(`http://127.0.0.1:${debug}/json/version`).then((r) => r.json())).webSocketDebuggerUrl);
whole.onmessage = ({ data }) => { for (const p of JSON.parse(data).result?.processInfo ?? []) try { os.setPriority(p.id, os.constants.priority.PRIORITY_LOW); } catch { /* gone */ } };
const calm = () => whole.send(JSON.stringify({ id: 1, method: 'SystemInfo.getProcessInfo' }));
whole.onopen = () => { calm(); setInterval(calm, 10000); };
const page = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
await Promise.all(['Page', 'Runtime', 'DOM', 'Log'].map((d) => send(`${d}.enable`)));
await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
if (option('down')) await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: path.resolve(option('down')), eventsEnabled: true });
if (option('cores')) await send('Emulation.setHardwareConcurrencyOverride', { hardwareConcurrency: Number(option('cores')) });
if (option('quota')) await send('Storage.overrideQuotaForOrigin', { origin: `http://127.0.0.1:${port}`, quotaSize: Number(option('quota')) });
await send('Page.addScriptToEvaluateOnNewDocument', { source: `
  window.showDirectoryPicker = () => navigator.storage.getDirectory();
  if (${Number(option('memory', 0))}) Object.defineProperty(navigator, 'deviceMemory', { value: ${Number(option('memory', 0))} });
  if (${flag('no-hevc')}) VideoEncoder.isConfigSupported = async () => ({ supported: false });
  { const real = window.fetch, only = new RegExp(${JSON.stringify(option('only', '.'))}, 'i'), always = /^(default\\.xex|default\\.xexp|DLC\\.xml|shader\\.ar)$/;
    window.fetch = async (url, o) => { const r = await real(url, o); if (!String(url).endsWith('release/files.json')) return r;
      const t = await r.json(); for (const p of t) p.files = p.files.filter(([f]) => always.test(f) || only.test(p.folder + '/' + f)); return new Response(JSON.stringify(t)); }; }` });
await send('Page.navigate', { url: `http://127.0.0.1:${port}/index.html` });
for (let i = 0; i < 100 && !(await page('document.readyState === "complete" && document.querySelectorAll("#parts tr").length > 0').catch(() => false)); i++) await wait(100);
const { root: dom } = await send('DOM.getDocument');
const choose = async (selector, files) => { const { nodeId } = await send('DOM.querySelector', { nodeId: dom.nodeId, selector }); await send('DOM.setFileInputFiles', { nodeId, files }); };
const text = (what) => page(`document.getElementById(${JSON.stringify(what)}).innerText`);
const shot = async (name) => fs.writeFileSync(name, Buffer.from((await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })).data, 'base64'));
console.log(`${time()} ${await text('version')}; ${await text('movies-note')}`);
if (option('folder')) await choose('#folder', [path.resolve(option('folder'))]);
if (option('files')) await choose('#files', option('files').split(';').map((f) => path.resolve(f)));
const working = () => page('({ check: document.getElementById("check-bar").hidden, stop: document.getElementById("stop").hidden, checked: document.getElementById("checked").innerText })');
for (let quiet = 0; quiet < 12;) { await wait(250); const w = await working(); quiet = w.check && !/^(Looking|Checking)/.test(w.checked) ? quiet + 1 : 0; if (quiet > 1 && !(await page('document.getElementById("to-folder").disabled'))) break; }
console.log(`${time()} ${await text('checked')}\n${await text('parts')}\n${await text('notes')}`);
if (option('movies')) await page(`document.querySelector('input[name=movies][value=${option('movies')}]').click()`);
if (option('level')) await page(`document.querySelector('input[name=level][value=${option('level')}]').click()`);
console.log(`${time()} ${await text('sizes')}\n${await text('movies-note')}`);
if (await text('no-movies')) console.log(`no movies: ${await text('no-movies')}`);
if (option('shot')) await shot(option('shot').replace(/(\.png)?$/, '_chosen.png'));
const to = option('to', 'none');
let code = 0;
if (to !== 'none') {
  if (await page(`document.getElementById('to-${to}').disabled`)) { console.log('the button is off'); end(2); }
  await page(`document.getElementById('to-${to}').click()`);
  let last = '';
  for (let k = 0; ; k++) {
    await wait(1000);
    const [files, shaders] = [await text('files-text'), await text('shaders-text')], now = `${files}; ${shaders}`.replace(/\d %/g, '0 %');
    doing = `${files}; ${shaders}`;
    if (now !== last && k % 5 === 0) console.log(`${time()} ${files}; ${shaders}`), last = now;
    if (Number(option('stop', 0)) === k + 1) { await page('document.getElementById("stop").click()'); console.log(`${time()} stop pressed`); }
    if (option('shot') && k === 20) await shot(option('shot').replace(/(\.png)?$/, '_working.png'));
    if ((await working()).stop) break;
  }
  const result = await text('result');
  code = /^Finished/.test(result) ? 0 : 3;
  console.log(`${time()} ${result}\n-- log:\n${await text('log')}`);
  if (option('shot')) await shot(option('shot').replace(/(\.png)?$/, '_done.png'));
  if (to === 'folder') {
    const tree = await page(`(async () => { const out = []; const walk = async (d, at) => { for await (const [n, h] of d.entries()) { if (h.kind === 'directory') await walk(h, at + n + '/'); else { const f = await h.getFile(); out.push([at + n, f.size]); } } }; await walk(await navigator.storage.getDirectory(), ''); return out; })()`);
    console.log(`${tree.length} files, ${tree.reduce((n, [, s]) => n + s, 0)} bytes:`, tree.filter(([p]) => !/\/(game|update|dlc)\//.test(p)));
    const has = new Set(tree.map(([p]) => p));
    console.log('originals of movies or zeros:', tree.filter(([p]) => /\.(sfd|dmy)$/i.test(p)).length, 'originals beside their smaller file:', tree.filter(([p]) => ['.hevc.lz4b', '.adxo', '.lz4b'].some((s) => has.has(p + s))).length,
      'smaller files:', tree.filter(([p]) => /\.(hevc\.lz4b|adxo|dmy\.lz4b)$/i.test(p)).map(([p]) => p.split('/').pop()).join(' '));
    if (option('tree')) fs.writeFileSync(option('tree'), JSON.stringify(tree));
  } else await wait(3000);
}
end(code);
