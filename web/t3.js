// T3 Code: reads statev2.sqlite (and its -wal) in place. SQLite asks for pages one at a time, and each
// read is served from the File with a synchronous slice, so a database of any size never loads into memory.
import SQLiteESMFactory from './vendor/wa-sqlite/wa-sqlite.mjs';
import * as SQLite from './vendor/wa-sqlite/sqlite-api.js';
import * as VFS from './vendor/wa-sqlite/VFS.js';
import { inYear, tsOf, normHash } from './parse.js';

class ReadOnlyFileVFS extends VFS.Base {
  name = 'unwrapped-readonly';
  open = new Map();

  // files: Map of name -> { size, read(start, end) } where read returns a Uint8Array synchronously.
  constructor(files) {
    super();
    this.files = files;
  }

  xOpen(name, fileId, flags, pOutFlags) {
    const f = this.files.get(name);
    if (!f) return VFS.SQLITE_CANTOPEN;
    this.open.set(fileId, f);
    pOutFlags.setInt32(0, VFS.SQLITE_OPEN_READONLY, true);
    return VFS.SQLITE_OK;
  }

  xClose(fileId) {
    this.open.delete(fileId);
    return VFS.SQLITE_OK;
  }

  xRead(fileId, pData, iOffset) {
    const f = this.open.get(fileId);
    const end = Math.min(iOffset + pData.byteLength, f.size);
    const n = Math.max(0, end - iOffset);
    if (n) pData.set(f.read(iOffset, end));
    if (n < pData.byteLength) {
      pData.fill(0, n);
      return VFS.SQLITE_IOERR_SHORT_READ;
    }
    return VFS.SQLITE_OK;
  }

  xWrite() { return VFS.SQLITE_READONLY; }
  xTruncate() { return VFS.SQLITE_READONLY; }
  xDelete() { return VFS.SQLITE_OK; }

  xFileSize(fileId, pSize64) {
    pSize64.setBigInt64(0, BigInt(this.open.get(fileId).size), true);
    return VFS.SQLITE_OK;
  }

  xAccess(name, flags, pResOut) {
    pResOut.setInt32(0, this.files.has(name) ? 1 : 0, true);
    return VFS.SQLITE_OK;
  }
}

async function rows(sqlite3, db, sql) {
  const out = [];
  for await (const stmt of sqlite3.statements(db, sql)) {
    while (await sqlite3.step(stmt) === SQLite.SQLITE_ROW) out.push(sqlite3.row(stmt));
  }
  return out;
}

// db, wal: { size, read(start, end) }. wal may be null.
// Returns { t3: summary or null, agentHashes: number[] } — hashes of user-role texts that an agent wrote,
// so the prompt counter can leave them out.
export async function readT3(db, wal, moduleArg = {}) {
  const module = await SQLiteESMFactory(moduleArg);
  const sqlite3 = SQLite.Factory(module);
  const files = new Map([['statev2.sqlite', db]]);
  if (wal && wal.size) files.set('statev2.sqlite-wal', wal);
  const vfs = new ReadOnlyFileVFS(files);
  sqlite3.vfs_register(vfs, false);
  const h = await sqlite3.open_v2('statev2.sqlite', SQLite.SQLITE_OPEN_READONLY, vfs.name);
  try {
    // No shared memory in a browser VFS: exclusive mode keeps the WAL index on the heap.
    await sqlite3.exec(h, 'PRAGMA locking_mode=EXCLUSIVE');
    const threads = (await rows(sqlite3, h, `select default_provider, created_at,
        json_extract(payload_json, '$.lineage.relationshipToParent'), json_extract(payload_json, '$.worktreePath') is not null
        from orchestration_v2_projection_threads`))
      .map(([prov, created, rel, wt]) => ({ prov, t: tsOf(created), sub: rel === 'subagent', wt: !!wt }))
      .filter(r => inYear(r.t));
    let human = 0, mobile = 0;
    const agent = new Set();
    for (const [created, by, notification, source, text] of await rows(sqlite3, h, `select created_at,
        json_extract(payload_json, '$.createdBy'), json_extract(payload_json, '$.notification'),
        json_extract(payload_json, '$.creationSource'), substr(json_extract(payload_json, '$.text'), 1, 400)
        from orchestration_v2_projection_messages where role = 'user'`)) {
      if (by === 'user' && !notification) {
        if (inYear(tsOf(created))) {
          human++;
          if (source === 'mobile') mobile++;
        }
      } else if (text && text.trim()) agent.add(normHash(text));
    }
    if (!threads.length) return { t3: null, agentHashes: [...agent] };
    const prov = new Map();
    for (const r of threads) prov.set(r.prov, (prov.get(r.prov) || 0) + 1);
    return {
      t3: {
        threads: threads.length, sub: threads.filter(r => r.sub).length, worktrees: threads.filter(r => r.wt).length,
        human, mobile, first: Math.min(...threads.map(r => r.t)),
        providers: [...prov].sort((a, b) => b[1] - a[1]).slice(0, 4),
      },
      agentHashes: [...agent],
    };
  } finally {
    await sqlite3.close(h);
  }
}
