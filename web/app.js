// Landing page: collects the agent folders the user chooses, parses them in Web Workers on this computer,
// then opens the story. No file content leaves the browser.
import { Year } from './crunch.js';
import { wantDir, classify, isTranscript } from './files.js';
import { Y0 } from './parse.js';

const $ = s => document.querySelector(s);
const C = n => Math.round(n).toLocaleString('en-US');
const GB = n => (n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n >= 1e6 ? Math.round(n / 1e6) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB');
const abbr = n => (n >= 1e9 ? (n / 1e9).toFixed(1) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(0) + 'K' : C(n));

const PRICES_URL = 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';
const prices = fetch(PRICES_URL).then(r => (r.ok ? r.json() : {})).catch(() => ({}));

const OS = /Windows/.test(navigator.userAgent) ? 'win' : /Mac/.test(navigator.userAgent) ? 'mac' : 'linux';
const home = p => (OS === 'win' ? '%USERPROFILE%\\' + p.replace(/\//g, '\\') : '~/' + p);
const TOOLS = [
  { id: 'claude', name: 'Claude Code', dir: '.claude', has: f => f.src === 'claude' },
  { id: 'codex', name: 'Codex', dir: '.codex', has: f => f.src === 'codex' },
  { id: 'pi', name: 'Pi', dir: '.pi', has: f => f.src === 'pi' },
  { id: 't3', name: 'T3 Code', dir: '.t3/userdata', has: f => f.kind === 't3' },
  { id: 'claw', name: 'OpenClaw · Clawdbot', dir: '.openclaw', has: f => ['clawdbot', 'moltbot', 'openclaw'].includes(f.src) },
  { id: 'desktop', name: 'Claude Desktop', dir: OS === 'win' ? 'AppData/Roaming/Claude' : 'Library/Application Support/Claude', has: f => f.src === 'claude-desktop' },
];
const HINT = {
  mac: 'In the dialog, press <kbd>⌘</kbd><kbd>⇧</kbd><kbd>G</kbd> and paste it.',
  win: 'Paste it into the address bar of the dialog.',
  linux: 'In the dialog, press <kbd>Ctrl</kbd><kbd>L</kbd> and paste it.',
};

// ---------------------------------------------------------------- collected files
const found = new Map(); // anchor-relative key -> { kind, src, path, file }

async function settle(list) {
  // list: [{ kind, src, path, get }] -> File objects, newest-year transcripts only, deduped across folders.
  let added = 0;
  for (let i = 0; i < list.length; i += 64) {
    const files = await Promise.all(list.slice(i, i + 64).map(x => x.get().catch(() => null)));
    files.forEach((file, j) => {
      const x = list[i + j];
      if (!file || (isTranscript(x.kind) && file.lastModified < Y0 * 1000)) return;
      // The same file can arrive twice (home folder and .codex, say): the end of its path, size and time identify it.
      const key = x.path.split('/').slice(-3).join('/') + '|' + file.size + '|' + file.lastModified;
      if (found.has(key)) return;
      if (x.kind.startsWith('t3')) {
        // A newer copy of T3 Code's database replaces the old snapshot.
        for (const [k, f] of found) if (f.kind === x.kind && f.path === x.path) found.delete(k);
        t3New = true;
      }
      found.set(key, { kind: x.kind, src: x.src, path: x.path, file, get: x.get });
      added++;
    });
  }
  return added;
}

function take(parts, getFile, out) {
  const c = classify(parts.join('/'));
  if (c) out.push({ ...c, path: parts.join('/'), get: getFile });
}

async function walkHandle(dir, parts, out) {
  for await (const h of dir.values()) {
    const p = [...parts, h.name];
    if (h.kind === 'directory') { if (wantDir(p)) await walkHandle(h, p, out); }
    else take(p, () => h.getFile(), out);
  }
}

const readEntries = dir => new Promise((resolve, reject) => {
  const reader = dir.createReader(), all = [];
  const next = () => reader.readEntries(batch => { if (!batch.length) resolve(all); else { all.push(...batch); next(); } }, reject);
  next();
});
async function walkEntry(entry, parts, out) {
  for (const e of await readEntries(entry)) {
    const p = [...parts, e.name];
    if (e.isDirectory) { if (wantDir(p)) await walkEntry(e, p, out); }
    else take(p, () => new Promise((res, rej) => e.file(res, rej)), out);
  }
}

async function addRoots(roots) {
  setBusy(true);
  try {
    let added = 0;
    for (const r of roots) {
      const out = [];
      if (r.handle) {
        if (r.handle.kind === 'directory') await walkHandle(r.handle, [r.handle.name], out);
        else take([r.handle.name], () => r.handle.getFile(), out);
      } else if (r.entry) {
        if (r.entry.isDirectory) await walkEntry(r.entry, [r.entry.name], out);
        else take([r.entry.name], () => new Promise((res, rej) => r.entry.file(res, rej)), out);
      } else if (r.files) {
        for (const f of r.files) {
          const parts = (f.webkitRelativePath || f.name).split('/');
          if (parts.slice(1, -1).every((_, k) => wantDir(parts.slice(0, k + 2)))) take(parts, () => Promise.resolve(f), out);
        }
      }
      added += await settle(out);
    }
    toast(added ? `Added ${C(added)} file${added === 1 ? '' : 's'}.` : 'No new agent data in that folder. Check the path in the list.');
  } catch (e) {
    if (e.name !== 'AbortError') toast('Could not read that folder: ' + e.message);
  } finally {
    setBusy(false);
    if (t3New && [...found.values()].some(f => f.kind === 't3')) {
      t3New = false;
      t3Fail = false;
      const job = t3Early = readT3(false);
      job.then(r => { if (job === t3Early) { t3Fail = !r.result; render(); } });
    }
    render();
  }
}

// ---------------------------------------------------------------- T3 Code
// T3 Code writes to its database while it runs. A file from the folder input is a snapshot, and the browser
// refuses to read it after the next write. So the database is read as soon as it is added. At the run, a failed
// read is tried again with a fresh copy, where the browser can give one (folder picker or drag and drop).
let t3Early = null, t3Fail = false, t3New = false;
function readT3(fresh) {
  const all = [...found.values()];
  const db = all.find(f => f.kind === 't3');
  const wal = db && all.find(f => f.kind === 't3-wal' && f.path.replace(/-wal$/, '') === db.path);
  const get = f => (fresh ? f.get().catch(() => f.file) : Promise.resolve(f.file));
  return Promise.all([get(db), wal ? get(wal) : null]).then(([dbFile, walFile]) => new Promise(resolve => {
    const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }) => { if (data.type === 't3') { resolve(data); w.terminate(); } };
    w.onerror = e => { resolve({ error: e.message || 'The background thread failed.' }); w.terminate(); };
    w.postMessage({ type: 't3', db: dbFile, wal: walFile });
  }));
}

// ---------------------------------------------------------------- picking
const picker = $('#folder-input');
async function choose(tool) {
  if (tool) {
    try { await navigator.clipboard.writeText(home(tool.dir)); toast(`Copied ${home(tool.dir)}. ${HINT[OS].replace(/<[^>]+>/g, '')}`, 9000); } catch { /* no clipboard */ }
  }
  if ('showDirectoryPicker' in window) {
    try {
      const handle = await window.showDirectoryPicker({ id: 'unwrapped', mode: 'read' });
      await addRoots([{ handle }]);
    } catch (e) {
      if (e.name !== 'AbortError') toast(e.name === 'SecurityError' || e.name === 'NotAllowedError'
        ? 'The browser blocks that folder. Choose the tool’s own folder, such as .claude or .codex.' : 'Could not open that folder: ' + e.message);
    }
  } else picker.click();
}
picker.addEventListener('change', () => { if (picker.files.length) addRoots([{ files: [...picker.files] }]); picker.value = ''; });

const drop = $('#drop');
['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(t => drop.addEventListener(t, () => drop.classList.remove('over')));
drop.addEventListener('drop', async e => {
  e.preventDefault();
  const items = [...e.dataTransfer.items].filter(i => i.kind === 'file');
  // Both calls must happen before the first await, while the drop data is still readable.
  const handles = items.map(i => (i.getAsFileSystemHandle ? i.getAsFileSystemHandle() : null));
  const entries = items.map(i => (i.webkitGetAsEntry ? i.webkitGetAsEntry() : null));
  const roots = [];
  for (let k = 0; k < items.length; k++) {
    const handle = handles[k] && await handles[k].catch(() => null);
    if (handle) roots.push({ handle });
    else if (entries[k]) roots.push({ entry: entries[k] });
  }
  if (roots.length) addRoots(roots);
});

// ---------------------------------------------------------------- list of tools
function summary() {
  const all = [...found.values()];
  return TOOLS.map(t => {
    const fs = all.filter(t.has);
    return { ...t, n: fs.length, bytes: fs.reduce((a, f) => a + f.file.size, 0) };
  });
}

function render() {
  const rows = summary();
  $('#tools').innerHTML = rows.map(t => `
    <li class="${t.n && !(t.id === 't3' && t3Fail) ? 'ok' : ''}">
      <span class="dot" aria-hidden="true"></span>
      <span class="nm"><b>${t.name}</b><code>${home(t.dir)}</code></span>
      <span class="st">${!t.n ? '' : t.id !== 't3' ? `${C(t.n)} files, ${GB(t.bytes)}` : t3Fail ? 'Changed while reading. Quit T3 Code, then add again.' : GB(t.bytes)}</span>
      <button class="btn small" data-tool="${t.id}">${t.n ? 'Add more' : 'Add'}</button>
    </li>`).join('');
  const n = [...found.values()].filter(f => isTranscript(f.kind)).length;
  $('#go').disabled = !n || busy;
  $('#go-note').textContent = n ? `${C(n)} transcripts, ${GB([...found.values()].reduce((a, f) => a + f.file.size, 0))}.` : 'Add at least one folder first.';
  $('#clear').hidden = !found.size;
}
$('#tools').addEventListener('click', e => {
  const b = e.target.closest('button[data-tool]');
  if (b) choose(TOOLS.find(t => t.id === b.dataset.tool));
});
$('#clear').addEventListener('click', () => { found.clear(); t3Early = null; t3Fail = false; render(); });

let busy = false;
function setBusy(b) {
  busy = b;
  drop.classList.toggle('busy', b);
  $('#drop-text').textContent = b ? 'Looking through the folder…' : 'Drop folders here, or add them one by one.';
  render();
}

let toastT;
function toast(text, ms = 5000) {
  const t = $('#toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => { t.hidden = true; }, ms);
}

// ---------------------------------------------------------------- name
const nameIn = $('#name');
try { nameIn.value = localStorage.getItem('unwrapped-name') || ''; } catch { /* storage blocked */ }
nameIn.addEventListener('input', () => { try { localStorage.setItem('unwrapped-name', nameIn.value.trim()); } catch { /* storage blocked */ } });

// ---------------------------------------------------------------- the run
let workers = [];
let cancelled = false;

function stop() {
  cancelled = true;
  workers.forEach(w => w.terminate());
  workers = [];
}
$('#cancel').addEventListener('click', () => {
  stop();
  $('#run').hidden = true;
  $('#make').hidden = false;
});

function withTimeout(p, ms, fallback) {
  return Promise.race([p, new Promise(r => setTimeout(() => r(fallback), ms))]);
}

$('#go').addEventListener('click', async () => {
  const name = nameIn.value.trim() || 'You';
  const all = [...found.values()];
  const jobs = all.filter(f => isTranscript(f.kind)).sort((a, b) => b.file.size - a.file.size);
  const total = jobs.reduce((a, f) => a + f.file.size, 0);
  cancelled = false;
  $('#make').hidden = true;
  $('#run').hidden = false;
  $('#run-error').hidden = true;
  $('#run-title').textContent = 'Reading your year';
  $('#run').scrollIntoView({ block: 'center', behavior: 'smooth' });

  const Y = new Year();
  let bytes = 0, done = 0, errors = 0;
  const t0 = performance.now();
  let frame = 0;
  const paint = () => {
    frame = 0;
    const k = total ? Math.min(1, bytes / total) : 1;
    const secs = (performance.now() - t0) / 1000;
    const eta = k > 0.03 && secs > 2 ? Math.max(0, secs / k - secs) : null;
    $('#run-bar').style.width = (100 * k).toFixed(1) + '%';
    $('#run-tokens').textContent = abbr(Y.tokenTotal);
    $('#run-line').textContent = `${C(done)} of ${C(jobs.length)} files · ${GB(bytes)} of ${GB(total)}` +
      (eta != null ? ` · about ${eta < 60 ? Math.ceil(eta) + ' s' : Math.ceil(eta / 60) + ' min'} left` : '');
    $('#run-sessions').textContent = C(Y.sessionCount);
  };
  const tick = () => { if (!frame) frame = requestAnimationFrame(paint); };
  paint();

  try {
    $('#run-step').textContent = 'Loading the public price table';
    const table = await withTimeout(prices, 12000, {});
    if (cancelled) return;
    const n = Math.max(1, Math.min(jobs.length, Math.max(2, Math.min(12, navigator.hardwareConcurrency || 4))));
    const spawn = () => {
      const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      w.postMessage({ type: 'prices', prices: table });
      workers.push(w);
      return w;
    };

    // T3 Code's database, on its own thread (see readT3).
    const t3 = t3Early && t3Early.then(r => (r.result ? r : readT3(true)));

    // Codex thread titles.
    for (const f of all.filter(x => x.kind === 'codex-index')) {
      const pairs = [];
      for (const line of (await f.file.text()).split('\n')) { try { const e = JSON.parse(line); pairs.push([e.id, e.thread_name]); } catch { /* partial line */ } }
      Y.addTitles(pairs);
    }

    $('#run-step').textContent = 'Reading transcripts';
    let next = 0;
    await Promise.all(Array.from({ length: n }, () => new Promise((resolve, reject) => {
      const w = spawn();
      let sent = 0;
      const feed = () => {
        if (cancelled) return resolve();
        if (next >= jobs.length) { resolve(); return; }
        const j = jobs[next++];
        sent = j.file.size;
        w.postMessage({ type: 'file', id: next, kind: j.kind, src: j.src, path: j.path, file: j.file });
      };
      let streamed = 0;
      w.onmessage = ({ data }) => {
        if (data.type === 'progress') { streamed += data.bytes; bytes += data.bytes; tick(); return; }
        if (data.type !== 'file') return;
        bytes += sent - streamed; // count the rest of the file, whatever streamed
        streamed = 0;
        done++;
        if (data.error) errors++;
        else if (data.result) Y.addSession(data.result);
        tick();
        feed();
      };
      w.onerror = e => reject(new Error(e.message || 'A background thread failed.'));
      feed();
    })));
    if (cancelled) return;

    if (t3) {
      $('#run-step').textContent = 'Reading T3 Code’s database';
      const r = await t3;
      if (r.result) Y.setT3(r.result);
      else if (r.error) console.warn('T3 Code database skipped:', r.error);
    }
    $('#run-step').textContent = 'Crunching the year';
    paint();
    await new Promise(r => setTimeout(r, 30));
    const D = Y.finish({ name });
    if (errors) console.warn(`${errors} files could not be read.`);
    stop();
    sessionStorage.setItem('unwrapped-2026', JSON.stringify(D));
    $('#run-title').textContent = 'Your year is ready';
    location.href = 'wrapped.html';
  } catch (e) {
    stop();
    $('#run-error').hidden = false;
    $('#run-error').textContent = e.message;
    $('#run-title').textContent = 'Something went wrong';
  }
});

// ---------------------------------------------------------------- start
const canPick = 'showDirectoryPicker' in window || 'webkitdirectory' in document.createElement('input');
const coarse = matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches;
if (!canPick || coarse) $('#mobile-note').hidden = false;
$('#hint').innerHTML = '“Add” copies the path. ' + HINT[OS] + (OS === 'mac' ? ' In Finder, <kbd>⌘</kbd><kbd>⇧</kbd><kbd>.</kbd> shows hidden folders.' : '');
render();
