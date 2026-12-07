// One background thread on the user's computer. It parses the files the page sends and returns small summaries.
import { parser, eachLine, makeRate } from './parse.js';
import { zstdStream } from './files.js';

let rate = makeRate({});

// Counts raw bytes as they stream by, so the page can show progress inside big files.
function counter(report) {
  let pending = 0;
  return new TransformStream({
    transform(chunk, controller) {
      pending += chunk.byteLength;
      if (pending >= 4 << 20) { report(pending); pending = 0; }
      controller.enqueue(chunk);
    },
    flush() { if (pending) report(pending); },
  });
}

async function parseFile({ kind, src, path, file }) {
  let stream = file.stream().pipeThrough(counter(bytes => postMessage({ type: 'progress', bytes })));
  if (path.endsWith('.zst')) stream = stream.pipeThrough(zstdStream());
  const p = parser(kind, path, src, rate);
  await eachLine(stream.pipeThrough(new TextDecoderStream()), p.line);
  return p.done();
}

onmessage = async ({ data: msg }) => {
  if (msg.type === 'prices') {
    rate = makeRate(msg.prices);
  } else if (msg.type === 'file') {
    let result = null, error = null;
    try { result = await parseFile(msg); } catch (e) { error = String(e && e.message || e); }
    postMessage({ type: 'file', id: msg.id, result, error });
  } else if (msg.type === 't3') {
    try {
      const { readT3 } = await import('./t3.js');
      // The main file changes only at checkpoints, so it is read in place. The WAL changes all the time
      // while T3 Code runs, so it is copied into memory at once; if that fails, the main file alone is used.
      const reader = new FileReaderSync();
      const db = { size: msg.db.size, read: (s, e) => new Uint8Array(reader.readAsArrayBuffer(msg.db.slice(s, e))) };
      let wal = null;
      if (msg.wal) {
        try {
          const buf = new Uint8Array(await msg.wal.arrayBuffer());
          wal = { size: buf.length, read: (s, e) => buf.subarray(s, e) };
        } catch { wal = null; }
      }
      postMessage({ type: 't3', result: await readT3(db, wal) });
    } catch (e) {
      postMessage({ type: 't3', result: null, error: String(e && e.message || e) });
    }
  }
};
