// Node harness: runs the browser modules over real folders. Usage: node run.mjs <folder>... [--out data.json] [--jobs N]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Readable } from 'node:stream';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { parser, eachLine, makeRate, Y0 } from '../web/parse.js';
import { wantDir, classify, isTranscript, zstdStream } from '../web/files.js';

async function parseFile(job, rate) {
  let stream = Readable.toWeb(fs.createReadStream(job.abs));
  if (job.abs.endsWith('.zst')) stream = stream.pipeThrough(zstdStream());
  const p = parser(job.kind, job.path, job.src, rate);
  await eachLine(stream.pipeThrough(new TextDecoderStream()), p.line);
  return p.done();
}

if (!isMainThread) {
  const rate = makeRate(workerData.prices);
  parentPort.on('message', async job => {
    let r = null;
    try { r = await parseFile(job, rate); } catch (e) { r = { error: String(e) }; }
    parentPort.postMessage(r);
  });
} else {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf('--out');
  const out = outIdx >= 0 ? args.splice(outIdx, 2)[1] : null;
  const jIdx = args.indexOf('--jobs');
  const jobsN = jIdx >= 0 ? +args.splice(jIdx, 2)[1] : Math.min(10, os.cpus().length);
  const { Year } = await import('../web/crunch.js');
  const { readT3 } = await import('../web/t3.js');

  const t0 = Date.now();
  const jobs = [], extra = [];
  function walk(abs, parts) {
    for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
      const p = [...parts, ent.name], a = path.join(abs, ent.name);
      if (ent.isDirectory()) { if (wantDir(p)) walk(a, p); continue; }
      if (!ent.isFile()) continue;
      const c = classify(p.join('/'));
      if (!c) continue;
      const st = fs.statSync(a);
      if (isTranscript(c.kind) && st.mtimeMs < Y0 * 1000) continue;
      (isTranscript(c.kind) ? jobs : extra).push({ ...c, abs: a, path: p.join('/'), size: st.size });
    }
  }
  for (const root of args) walk(root, [path.basename(root)]);
  const bytes = jobs.reduce((a, j) => a + j.size, 0);
  console.log(`${jobs.length} transcripts, ${(bytes / 1e9).toFixed(2)} GB, ${extra.length} other files; walk ${Date.now() - t0} ms`);

  const prices = await fetch('https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json').then(r => r.json()).catch(() => ({}));
  const Y = new Year();
  const t3 = extra.find(f => f.kind === 't3');
  if (t3) {
    const wal = extra.find(f => f.kind === 't3-wal' && path.dirname(f.abs) === path.dirname(t3.abs));
    const ta = Date.now();
    const fd = new Map();
    const src = f => ({ size: f.size, read: (s, e) => {
      if (!fd.has(f.abs)) fd.set(f.abs, fs.openSync(f.abs, 'r'));
      const b = Buffer.alloc(e - s);
      fs.readSync(fd.get(f.abs), b, 0, e - s, s);
      return new Uint8Array(b.buffer, b.byteOffset, b.length);
    } });
    const wasmBinary = fs.readFileSync(new URL('../web/vendor/wa-sqlite/wa-sqlite.wasm', import.meta.url));
    Y.setT3(await readT3(src(t3), wal && src(wal), { wasmBinary }));
    console.log(`T3: ${Date.now() - ta} ms`, JSON.stringify(Y.t3));
  }
  for (const f of extra.filter(f => f.kind === 'codex-index')) {
    const pairs = [];
    for (const line of fs.readFileSync(f.abs, 'utf8').split('\n')) { try { const e = JSON.parse(line); pairs.push([e.id, e.thread_name]); } catch { /* skip */ } }
    Y.addTitles(pairs);
  }

  jobs.sort((a, b) => b.size - a.size);
  let next = 0, done = 0, errors = 0;
  const tp = Date.now();
  await Promise.all(Array.from({ length: jobsN }, () => new Promise(resolve => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { prices } });
    const feed = () => { if (next < jobs.length) w.postMessage(jobs[next++]); else { w.terminate(); resolve(); } };
    w.on('message', r => {
      done++;
      if (r && r.error) errors++;
      else if (r) Y.addSession(r);
      feed();
    });
    feed();
  })));
  const secs = (Date.now() - tp) / 1000;
  console.log(`parsed ${done} files (${errors} errors) in ${secs.toFixed(1)} s = ${(bytes / 1e6 / secs).toFixed(0)} MB/s with ${jobsN} workers; heap ${(process.memoryUsage().heapUsed / 1e6).toFixed(0)} MB`);
  const D = Y.finish({ name: 'Test' });
  console.log(`total ${(Date.now() - t0) / 1000} s`);
  if (out) fs.writeFileSync(out, JSON.stringify(D, null, 1));
}
