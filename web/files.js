// Which files in the chosen folders are agent data. Paths are '/'-separated and start with the chosen folder's name.
import { YEAR } from './parse.js';
import { Decompress } from './vendor/fzstd.mjs';

// A tool's own folder: ~/.claude (any profile), ~/.codex, ~/.pi, ~/.clawdbot, ~/.moltbot, ~/.openclaw, ~/.t3,
// or Claude Desktop's "Claude" folder in Application Support.
const ANCHOR = /^(\.claude.*|\.codex|\.pi|\.clawdbot|\.moltbot|\.openclaw|\.t3|Claude)$/;

// Whether to look inside a folder. Keeps the walk away from repositories, caches and worktrees.
export function wantDir(parts) {
  if (parts.length <= 1) return true;
  let i = -1;
  for (let k = 0; k < parts.length; k++) if (ANCHOR.test(parts[k])) i = k;
  const rel = i >= 0 ? parts.slice(i + 1) : parts;
  if (!rel.length) return true;
  const [a, b, c] = rel;
  switch (a) {
    case 'projects': case 'local-agent-mode-sessions': case 'archived_sessions': return true;
    case 'sessions': return rel.length === 1 || !/^\d{4}$/.test(b) || b === String(YEAR);
    case 'agent': return rel.length === 1 || b === 'sessions';
    case 'agents': return rel.length <= 2 || c === 'sessions';
    case 'userdata': return rel.length === 1;
    default: return false;
  }
}

// Returns { kind, src } for a data file, or null.
export function classify(path) {
  const parts = path.split('/'), base = parts[parts.length - 1];
  if (/^rollout-.*\.jsonl(\.zst)?$/.test(base)) return { kind: 'codex', src: 'codex' };
  if (base === 'session_index.jsonl') return { kind: 'codex-index' };
  if (base === 'statev2.sqlite') return { kind: 't3' };
  if (base === 'statev2.sqlite-wal') return { kind: 't3-wal' };
  if (!base.endsWith('.jsonl')) return null;
  if (base === 'audit.jsonl' && parts.includes('local-agent-mode-sessions')) return { kind: 'claude', src: 'claude-desktop' };
  const ai = parts.indexOf('agents');
  if (ai >= 0 && parts.indexOf('sessions', ai) > ai) {
    const owner = parts.slice(0, ai).reverse().find(p => /^\.(clawdbot|moltbot|openclaw)$/.test(p));
    return { kind: 'pi', src: owner ? owner.slice(1) : 'clawdbot' };
  }
  const pi = parts.indexOf('agent');
  if (pi >= 0 && parts[pi + 1] === 'sessions') return { kind: 'pi', src: 'pi' };
  if (parts.includes('projects')) return { kind: 'claude', src: 'claude' };
  return null;
}

export const isTranscript = kind => kind === 'claude' || kind === 'codex' || kind === 'pi';

// Bytes -> bytes TransformStream that decompresses zstd (Codex compresses older sessions).
export function zstdStream() {
  let d;
  return new TransformStream({
    start(controller) { d = new Decompress(chunk => { if (chunk.length) controller.enqueue(chunk); }); },
    transform(chunk) { d.push(chunk); },
    flush() { d.push(new Uint8Array(0), true); },
  });
}
