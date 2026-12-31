// unleashed-nx-installer: the page. The player's files are found (lib/ur_sources.js), checked and turned into the SD card's folder by worker.js. After the renut
// ultimate installer's app.js (bejeweled3-nx-installer's; the download flow is nfsmw-nx-installer's, StevensND; GPL-3.0).
import { estimate, nameOf } from './lib/ur_install.js';
import { getJson } from './lib/ur_load.js';
import { canEncodeHevc } from './lib/ur_movie.js';
import { plan } from './lib/ur_plan.js';
import { findParts, missingFiles, partFiles } from './lib/ur_sources.js';
import { explain, placeIn } from './lib/ur_target.js';

const $ = (id) => document.getElementById(id);
const NEEDED = ['game', 'update'];
const gb = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${(bytes / 1e6).toFixed(0)} MB`);
const tables = getJson('release/files.json'), manifest = getJson('release/manifest.json');

let chosen = [];          // [{ path, file }]
let parts = [];           // [{ table, files, missing, from }]
let state = 'empty';      // empty | looking | checking | wrong | ready | working
let bad = [];
const PLAN = plan({ cores: navigator.hardwareConcurrency, memory: navigator.deviceMemory });
let worker = null, looking = 0;
let movies = null;        // whether this browser can make the movies; null: not known yet

const line = (parent, text, className = '') => {
  const d = document.createElement('div');
  d.textContent = text;
  d.className = className;
  parent.append(d);
  return d;
};
const count = (n) => `${n.toLocaleString('en')} ${n === 1 ? 'file' : 'files'}`, span = (ms) => (ms < 90000 ? `${Math.ceil(ms / 1000)} seconds` : `${Math.round(ms / 60000)} minutes`);
const log = (text, className) => { line($('log'), text, className); $('log').scrollTop = $('log').scrollHeight; };
const show = (box, kind, text) => { box.hidden = !text; box.className = `detected ${kind}`; box.textContent = text; };

const options = () => ({ level: document.querySelector('input[name=level]:checked').value, movies: document.querySelector('input[name=movies]:checked').value });

function update() {
  const busy = state === 'working';
  for (const id of ['to-folder', 'to-zip']) $(id).disabled = state !== 'ready' || (options().movies !== 'keep' && !movies);
  $('stop').hidden = !busy;
  $('clear').hidden = !chosen.length;
  $('clear').disabled = busy;
  for (const el of document.querySelectorAll('input')) el.disabled = busy;
  if (movies === false) document.querySelector('input[name=movies][value=small]').disabled = true;
  $('not-in-it').textContent = options().movies === 'keep' ? 'The original sounds and empty files are not in the result' : 'The original movies, sounds and empty files are not in the result';
  if (parts.length) {
    const { before, after } = estimate(parts.flatMap((p) => p.files), options());
    $('sizes').innerHTML = '';
    $('sizes').append(`Your game: ${gb(before)}. On the SD card, with the program and its shaders: about `, Object.assign(document.createElement('strong'), { textContent: gb(after) }), '. Have a little more than that free.');
  } else {
    $('sizes').textContent = 'Choose your game first.';
  }
}

async function table() {
  const t = await tables, body = $('parts');
  body.textContent = '';
  for (const p of t) {
    const have = parts.find((x) => x.table.id === p.id), wrong = bad.filter((b) => b.part === p.id), row = body.insertRow();
    row.insertCell().textContent = p.title[0].toUpperCase() + p.title.slice(1);
    let text = NEEDED.includes(p.id) ? 'not found yet: needed' : 'not found: optional, the game works without it', kind = '';
    if (have) {
      const n = have.missing.length + wrong.length;
      kind = n ? 'bad' : ['ready', 'working'].includes(state) ? 'good' : '';
      const size = `${have.files.length} ${have.files.length === 1 ? 'file' : 'files'}, ${gb(have.files.reduce((s, f) => s + f.size, 0))}`;
      text = n ? `${n} ${n === 1 ? 'file is' : 'files are'} missing or wrong` : kind ? `complete and right: ${size}` : `found: ${size}`;
    }
    row.className = kind;
    row.insertCell().textContent = text;
  }
}

function problems() {
  const out = [];
  for (const id of NEEDED) if (!parts.some((p) => p.table.id === id)) out.push(`Still needed: ${id === 'game' ? 'the game' : 'the title update'}.`);
  for (const p of parts) {
    const names = [...p.missing.map((f) => `${f} is missing`), ...bad.filter((b) => b.part === p.table.id).map((b) => `${b.path} ${b.what}`)];
    if (names.length) out.push(`${p.table.title[0].toUpperCase()}${p.table.title.slice(1)} (${p.from}): ${names.slice(0, 12).join('; ')}${names.length > 12 ? `; and ${names.length - 12} more` : ''}.`);
  }
  return out;
}

function run(message, transfer, on) {
  worker?.terminate();
  worker = new Worker('./worker.js', { type: 'module' });
  const mine = worker, over = (f) => (...a) => { if (worker === mine) { worker = null; mine.terminate(); f(...a); } };
  mine.onmessage = ({ data }) => {
    if (worker !== mine) return;
    const f = on[data.type];
    if (['done', 'checked', 'error', 'stopped'].includes(data.type)) over(f)(data); else f?.(data);
  };
  mine.onerror = over((e) => on.error({ message: e.message || 'A part of this page could not be loaded.' }));
  mine.postMessage({ ...message, plan: PLAN }, transfer);
  return mine;
}

async function look() {
  const mine = ++looking;
  worker?.terminate();
  worker = null;
  state = 'looking';
  bad = [];
  parts = [];
  show($('checked'), '', 'Looking at the files...');
  update();
  const { parts: found, notes } = await findParts(chosen, await tables);
  if (mine !== looking) return;
  parts = [...found.values()].map((p) => ({ table: p.table, from: p.from, files: partFiles(p), missing: missingFiles(p) }));
  $('notes').textContent = '';
  for (const n of notes.slice(0, 20)) line($('notes'), n, 'note');
  // The page reads disc images, packages and folders, no archives: without a word somebody would look for the fault in their copy of the game.
  const packed = parts.length < (await tables).length ? chosen.filter((e) => /\.(7z|zip|rar|001)$/i.test(e.path)) : [];
  for (const e of packed.slice(0, 12)) line($('notes'), `${e.path} is packed: unpack it first (for example with 7-Zip), then choose what was in it.`, 'warning');
  if (!parts.length) {
    state = 'empty';
    show($('checked'), 'bad', chosen.length ? 'Nothing of Sonic Unleashed was found in what you chose.' : '');
    await table();
    return update();
  }
  state = 'checking';
  await table();
  update();
  show($('checked'), '', 'Checking every file...');
  $('check-bar').hidden = false;
  const finished = () => { $('check-bar').hidden = true; };
  run({ cmd: 'check', parts: plain() }, [], {
    progress: ({ fraction }) => { $('check-bar').value = fraction; },
    checked: async (data) => {
      finished();
      bad = data.bad;
      const wrong = problems();
      state = wrong.length ? 'wrong' : 'ready';
      const missing = (await tables).filter((t) => !parts.some((p) => p.table.id === t.id)).map((t) => t.title);
      show($('checked'), wrong.length ? 'bad' : 'good', wrong.length ? wrong.join('\n') :
        `Every file is right.${missing.length ? ` Without: ${missing.join(', ')}. You can add ${missing.length === 1 ? 'it' : 'them'} now or later.` : ''}`);
      await table();
      update();
    },
    error: ({ message }) => { finished(); state = 'wrong'; show($('checked'), 'bad', message); update(); },
    stopped: () => {},
  });
}

// (Only what the worker needs: the tables of names stay here.)
const plain = () => parts.map((p) => ({ table: { id: p.table.id, title: p.table.title, folder: p.table.folder, marker: p.table.marker }, files: p.files }));

function add(list) {
  if (!list.length || state === 'working') return;
  const known = new Set(chosen.map((e) => `${e.path}\0${e.file.size}`));
  chosen.push(...list.filter((e) => !known.has(`${e.path}\0${e.file.size}`)));
  look().catch((e) => { state = 'wrong'; show($('checked'), 'bad', explain(e, 'What you chose')); update(); });
}
for (const id of ['folder', 'files']) {
  $(id).addEventListener('change', (event) => {
    const list = [...event.target.files].map((file) => ({ path: file.webkitRelativePath || file.name, file }));
    event.target.value = '';
    add(list);
  });
}
$('clear').addEventListener('click', () => {
  looking++;
  worker?.terminate();
  worker = null;
  chosen = []; parts = []; bad = []; state = 'empty';
  $('check-bar').hidden = true;
  $('notes').textContent = '';
  show($('checked'), '', '');
  table();
  update();
});
for (const el of document.querySelectorAll('section:nth-of-type(2) input')) el.addEventListener('change', update);

// ---- making it
const STEPS = { shaders: ['translating the game\'s shaders', 0, 0.35], variants: ['compiling them for the Switch', 0.35, 0.95], pack: ['packing them', 0.95, 1] };

async function make(message, transfer, place, onStart = null) {
  state = 'working';
  update();
  $('log').textContent = '';
  show($('result'), '', '');
  $('bars').hidden = false;
  $('files-bar').value = $('shaders-bar').value = 0;
  $('files-text').textContent = 'Files: starting';
  $('shaders-text').textContent = 'Shaders: starting';
  const began = performance.now(), o = options();
  const wake = await navigator.wakeLock?.request('screen').catch(() => null);
  const over = (kind, text) => {
    wake?.release().catch(() => {});
    clearTimeout(stopping);
    $('bars').hidden = true;
    state = 'ready';
    show($('result'), kind, text);
    update();
  };
  const unfinished = message.folder ? `\nThe folder is not finished: do not start the game from it. (INSTALL-NOT-FINISHED.txt in it says so too.) Choose the same folder again to go on.` :
    '\nThe zip is not whole: delete what the browser kept of it.';
  run({ cmd: 'install', parts: plain(), options: o, ...message }, transfer, {
    start: () => onStart?.(),
    log: ({ text }) => log(text),
    progress: ({ step, fraction }) => {
      if (step === 'files') {
        $('files-bar').value = fraction;
        $('files-text').textContent = `Files: ${(fraction * 100).toFixed(0)} %`;
      } else if (STEPS[step]) {
        const [text, from, to] = STEPS[step];
        $('shaders-bar').value = from + (to - from) * fraction;
        $('shaders-text').textContent = `Shaders: ${text}, ${(fraction * 100).toFixed(0)} %`;
      }
    },
    done: ({ result, program }) => {
      const kinds = Object.entries({ movies: 'Movies', sounds: 'Music and voices', zeros: 'Empty files' }).filter(([k]) => result.made[k])
        .map(([k, name]) => `${name}: ${gb(result.made[k].before)} to ${gb(result.made[k].after)} (${count(result.made[k].files)}).`);
      over('good', [
        `Finished in ${span(performance.now() - began)}. ${gb(result.before)} of game files became ${gb(result.after)} in ${place}.`,
        ...(result.originals.files ? [`Movies: the originals, copied as they are: ${gb(result.originals.bytes)} (${count(result.originals.files)}).${result.originals.replaced ? ` ${count(result.originals.replaced)} that this installer had made smaller earlier ${result.originals.replaced === 1 ? 'is' : 'are'} gone from the folder.` : ''}`] : []),
        ...kinds,
        `Shaders: ${result.shaders.shaders}, in ${result.shaders.variants.toLocaleString('en')} forms${result.shaders.failed.length ? `; ${result.shaders.failed.length} could not be compiled here, the Switch makes them itself` : ''}.`,
        ...(result.kept ? [`${result.kept} files were there already and right.`] : []),
        ...(result.left.length ? [`${result.left.length} original movies, sounds or empty files from an earlier time are still in the folder. The game does not need them: delete them there if you want the room (${gb(result.leftBytes)}). ${result.left.slice(0, 3).join(', ')}${result.left.length > 3 ? ', ...' : ''}`] : []),
        ...(program ? [] : ['This page has no program with it: put the UnleashedRecomp.nro that belongs to it into the same folder.']),
      ].join('\n'));
    },
    error: ({ message: text }) => over('bad', text + unfinished),
    stopped: () => over('bad', 'Stopped.' + unfinished),
  });
}

let stopping = 0;
$('stop').addEventListener('click', () => {
  worker?.postMessage({ cmd: 'stop' });
  $('files-text').textContent = 'Stopping...';
  // (Asked nicely first: it takes away what it was writing.)
  const mine = worker;
  stopping = setTimeout(() => { if (worker && worker === mine) mine.onmessage({ data: { type: 'stopped' } }); }, 15000);
});

$('to-folder').addEventListener('click', async () => {
  let folder;
  try {
    folder = await window.showDirectoryPicker({ id: 'sd-card', mode: 'readwrite' });
  } catch (e) {
    if (e.name !== 'AbortError') show($('result'), 'bad', explain(e, 'The folder'));
    return;
  }
  const below = placeIn(folder.name);
  await make({ folder, below }, [], `${folder.name}/${below}`.replace(/\/$/, ''));
});

// The zip goes through sw.js as a normal download of the browser, while it is being made.
async function downloadHelper() {
  if (!('serviceWorker' in navigator)) throw new Error('This browser cannot stream a download (no service workers).');
  await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
  const registration = await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    const claimed = new Promise((resolve) => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
    registration.active.postMessage({ type: 'claim' });
    await claimed;
  }
  return navigator.serviceWorker.controller;
}
const helper = downloadHelper();
helper.catch(() => {});

$('to-zip').addEventListener('click', async () => {
  let controller;
  try { controller = await helper; } catch (e) { show($('result'), 'bad', e.message); return; }
  const channel = new MessageChannel(), name = 'UnleashedRecomp.zip';
  const ping = setInterval(() => { if (state === 'working') controller.postMessage({ type: 'ping' }); else clearInterval(ping); }, 10000);
  await make({ port: channel.port1 }, [channel.port1], name, async () => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`, ack = new MessageChannel();
    const registered = new Promise((resolve) => { ack.port1.onmessage = resolve; });
    controller.postMessage({ type: 'download', id, filename: name, size: null }, [channel.port2, ack.port2]);
    await registered;
    // A hidden frame opens the download: its request is a navigation, which always reaches the service worker.
    document.querySelector('iframe')?.remove();
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.src = `./download/${id}/${name}`;
    document.body.append(frame);
    log('The download has started. Keep this page open until it is finished.');
  });
});

window.addEventListener('beforeunload', (event) => { if (state === 'working') event.preventDefault(); });

// ---- what this browser can do
if (!window.showDirectoryPicker) {
  $('to-folder').hidden = true;
  $('to-zip').className = 'primary';
  $('folder-note').textContent = 'This browser can only make a zip. Chrome and Edge can also write straight to the SD card, and go on after an interruption.';
}
canEncodeHevc().then((can) => {
  movies = can;
  $('movies-note').textContent = can ? 'This computer\'s video hardware makes them.' : 'Not possible here.';
  show($('no-movies'), '', can ? '' : 'This browser cannot make the movies smaller here, so the original movies are copied. Smaller ones need a current Chrome or Edge on a computer whose ' +
    'graphics chip encodes H.265 (most since about 2016), with its driver installed.');
  if (!can) document.querySelector('input[name=movies][value=keep]').checked = true;
  update();
});
manifest.then((m) => {
  $('version').textContent = m.program ? `version ${m.program.version}` : 'test page, without the program';
  if (!m.program) $('program-step').textContent = 'This page has no program with it. Put the UnleashedRecomp.nro that belongs to it into the same folder.';
});
table();
update();
