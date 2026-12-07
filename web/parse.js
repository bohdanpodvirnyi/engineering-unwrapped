// Turns one agent transcript into a small session summary. Runs inside a Web Worker in the browser
// (and in Node for tests). Files are read as a stream of lines, and large tool-output lines are
// skipped before JSON.parse, so memory stays flat and speed stays close to disk speed.

export const YEAR = 2026;
export const Y0 = new Date(YEAR, 0, 1).getTime() / 1000;
export const Y1 = new Date(YEAR + 1, 0, 1).getTime() / 1000;
export const inYear = t => t != null && t >= Y0 && t < Y1;
const MAX_LINE = 8 << 20;

export function tsOf(s) {
  if (s == null) return null;
  if (typeof s === 'number') return s > 1e11 ? s / 1000 : s;
  if (typeof s !== 'string') return null;
  const v = Date.parse(s);
  return Number.isNaN(v) ? null : v / 1000;
}

const pad = n => (n < 10 ? '0' : '') + n;
export function lday(t) {
  const d = new Date(t * 1000);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

// 53-bit string hash (cyrb53): compact keys for dedup sets.
export function hash(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}
export const norm = t => t.slice(0, 150).replace(/\s+/g, ' ').trim().toLowerCase();
export const normHash = t => hash(norm(t));

// ---------------------------------------------------------------- prices
const ALIAS = { 'codex-auto-review': 'gpt-5.1-codex-mini', '?': 'gpt-5', 'gpt-5.3-codex-spark': 'gpt-5.3-codex' };

// table: the LiteLLM price table (or {}). Returns model -> [input, output, cache read, cache write] $/token.
export function makeRate(table) {
  const memo = new Map();
  const ok = k => table[k] && table[k].input_cost_per_token;
  return model => {
    let r = memo.get(model);
    if (r) return r;
    const m = ALIAS[model] || model;
    let hit = {};
    for (const c of new Set([m, m.replace(/-\d{8}$/, '')])) {
      let keys = [c, 'anthropic/' + c, 'openai/' + c, 'gemini/' + c].filter(ok);
      if (!keys.length) keys = Object.keys(table).filter(k => k.endsWith('/' + c) && ok(k)).sort((a, b) => a.length - b.length);
      if (keys.length) { hit = table[keys[0]]; break; }
    }
    const i = hit.input_cost_per_token || 0;
    r = [i, hit.output_cost_per_token || 0, hit.cache_read_input_token_cost || i * 0.1, hit.cache_creation_input_token_cost || i * 1.25];
    memo.set(model, r);
    return r;
  };
}

// ---------------------------------------------------------------- shell commands
const SPLIT_RE = /\s*(?:&&|\|\||;|\|)\s*/;
const SKIP_WORDS = new Set(['cd', 'sudo', 'env', 'time', 'timeout', 'export', 'set', 'then', 'do', 'else', 'fi', 'done', 'if', 'for', 'while', 'echo', 'true',
  'false', '2>&1', '(', ')', '{', '}', '[', '!', 'exit', 'local', 'source', '.', 'gtimeout', 'command']);
const SUBCMD_TOOLS = new Set(['git', 'gh', 'npm', 'pnpm', 'bun', 'yarn', 'xcrun', 'swift', 'cargo', 'docker', 'npx', 'bunx', 'uv', 'go', 'kubectl', 'brew', 'pip', 'xcodebuild']);
const ENV_RE = /^[A-Z_][A-Z0-9_]*=/;

export function cmdWords(cmd) {
  const out = [];
  if (typeof cmd !== 'string') return out;
  for (const seg of cmd.trim().slice(0, 4000).split(SPLIT_RE)) {
    const toks = seg.trim().replace(/^\(+/, '').trim().split(/\s+/).filter(Boolean);
    let i = 0;
    while (i < toks.length && (SKIP_WORDS.has(toks[i]) || ENV_RE.test(toks[i]))) i++;
    if (i >= toks.length) continue;
    let w = toks[i].replace(/^['"`()]+|['"`()]+$/g, '');
    w = w.slice(w.lastIndexOf('/') + 1);
    if (!w || !/^[A-Za-z0-9_.+-]+$/.test(w) || w.length > 30) continue;
    let sub = null;
    if (SUBCMD_TOOLS.has(w) && i + 1 < toks.length) {
      const n = toks[i + 1].replace(/^['"]+|['"]+$/g, '');
      if (/^[a-z][a-z0-9_-]*$/.test(n)) sub = n;
    }
    out.push([w, sub]);
    if (out.length > 12) break;
  }
  return out;
}

// ---------------------------------------------------------------- prompt filter
// Text that agents, bots and harnesses send as a "user" message. These are not prompts a person typed.
const AGENT_PREFIX = new RegExp('^\\s*(Continuation guidance|Review the (current )?code changes|Act as the|<send_user_message|<heartbeat>|You are working on GitHub issue|' +
  'Update on pull request|Delegated task|Context handoff|\\[T3 Code:|HEARTBEAT|Consider outstanding tasks|GatewayRestart|System:|' +
  '\\[cron:|<permissions instructions>|<environment_context>|# AGENTS\\.md|<local-command|The file /|File created successfully|' +
  '\\(Bash completed|No files found|No matches found|\\[\\{"type"|<subagent|<turn_aborted>|<user_shell_command>|Warmup|<INSTRUCTIONS>|' +
  '<collaboration_mode>|The following is the Codex agent history|You are a (helpful|code|senior)|<skill>|<task>|Todos have|' +
  'Exit code|Tool ran without|Error: |<review|<image name|\\[Image: original|Generate a file named AGENTS\\.md|Run the next iteration now|\\s*\\d+\\s*(→|\\t|//))');
const CHAT_PREFIX = /^\[(Telegram|WebChat|WhatsApp|Discord|Slack|Signal|iMessage)[^\]]*\]\s*/;
const CHAT_HARNESS = new Set(['clawdbot', 'moltbot', 'openclaw']);
const WORD = /[A-Za-z][A-Za-z'’-]+/g;
const count = (re, s) => (s.match(re) || []).length;
const PLEASE = /\b(please|pls|plz)\b/gi, THANKS = /\b(thanks|thank you|thx|ty)\b/gi, SORRY = /\bsorry\b/gi;
const SWEAR = /\b(fuck\w*|shit\w*|wtf|damn\w*|crap|bullshit|ffs|dammit)\b/gi;

// Everything the year summary needs from one prompt, without keeping the full text.
function promptRecord(harness, t, text, uid, slash) {
  if (CHAT_HARNESS.has(harness)) {
    if (!CHAT_PREFIX.test(text)) return null;
    text = text.replace(CHAT_PREFIX, '');
  }
  if (!text.trim() || AGENT_PREFIX.test(text)) return null;
  const n = norm(text);
  // Only ids that are unique across sessions can dedupe copies (Codex numbers its items per thread).
  const unique = typeof uid === 'string' && uid.length >= 8 && !/^item-\d+$/.test(uid);
  const rec = { t, h: harness, uid: unique ? hash(harness + '|' + uid) : 0, key: hash(harness + '|' + Math.floor(t) + '|' + n.slice(0, 80)),
    nh: hash(n), long: n.length >= 60 ? hash(n) : 0, slash, line: text.trim().split('\n')[0].slice(0, 140) };
  if (!slash) {
    const st = text.trim().toLowerCase().replace(/\s+/g, ' ');
    const words = st.match(WORD) || [];
    Object.assign(rec, { words: (text.match(WORD) || []).length, short: st.length <= 14 ? st : null, opener: words[0] || null,
      please: count(PLEASE, text), thanks: count(THANKS, text), sorry: count(SORRY, text), swears: count(SWEAR, text), q: count(/\?/g, text) });
  }
  return rec;
}

// ---------------------------------------------------------------- session
const EXT_RE = /\.([A-Za-z0-9]+)$/;
const NAMED_FILES = new Set(['Dockerfile', 'Makefile', 'Podfile', 'Gemfile', 'Fastfile', 'Package.swift']);
const inc = (m, k, n = 1) => m.set(k, (m.get(k) || 0) + n);

class Session {
  constructor(harness, src, rate) {
    Object.assign(this, { harness, src, rate, id: null, cwd: null, repo: null, kind: 'main', originator: null, title: null, firstPrompt: null,
      prompts: [], minutes: new Set(), cmds: new Map(), subcmds: new Map(), exts: new Map(), files: new Set(), efforts: new Map(),
      forkedAt: null, compactions: 0, interrupts: 0, web: 0, spawns: 0, usage: new Map(), turns: [], turnIds: new Set(), tok: 0, cost: 0 });
  }

  touch(t) {
    if (inYear(t)) this.minutes.add(Math.floor(t / 60));
  }

  cmd(c) {
    for (const [w, sub] of cmdWords(c)) {
      inc(this.cmds, w);
      if (sub) inc(this.subcmds, w + ' ' + sub);
    }
  }

  file(p) {
    if (typeof p !== 'string') return;
    this.files.add(p);
    const base = p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1);
    const m = EXT_RE.exec(base);
    const e = NAMED_FILES.has(base) ? base : m ? m[1].toLowerCase() : null;
    if (e) inc(this.exts, e);
  }

  prompt(t, text, uid, slash = false) {
    // A forked session starts by replaying the parent's messages with the fork time.
    if (this.forkedAt != null && t != null && t < this.forkedAt + 3) return;
    if (this.firstPrompt == null && !slash) this.firstPrompt = text.slice(0, 300);
    if (inYear(t)) this.prompts.push([t, text.slice(0, 4000), uid, slash]);
  }

  // Tokens that can't repeat across files: summed here by model and day.
  use(t, model, i, o, cr, cw, cost) {
    if (!inYear(t)) return;
    if (cost == null) {
      const r = this.rate(model);
      cost = i * r[0] + o * r[1] + cr * r[2] + cw * r[3];
    }
    const k = model + '\t' + lday(t);
    let u = this.usage.get(k);
    if (!u) this.usage.set(k, u = [0, 0, 0, 0, 0, t, t]);
    u[0] += i; u[1] += o; u[2] += cr; u[3] += cw; u[4] += cost;
    if (t < u[5]) u[5] = t;
    if (t > u[6]) u[6] = t;
    this.tok += i + o + cr + cw;
    this.cost += cost;
  }

  // Claude Code copies earlier messages into resumed sessions, so these are deduplicated across all files later.
  turn(t, model, i, o, cr, cw, id) {
    if (!inYear(t) || this.turnIds.has(id)) return;
    this.turnIds.add(id);
    const r = this.rate(model);
    this.turns.push([hash(id), t, model, i, o, cr, cw, i * r[0] + o * r[1] + cr * r[2] + cw * r[3]]);
  }

  out() {
    if (!this.minutes.size) return null;
    const keep = this.kind === 'main';
    const prompts = keep ? this.prompts.map(([t, text, uid, slash]) => promptRecord(this.harness, t, text, uid, slash)).filter(Boolean) : [];
    return {
      harness: this.harness, src: this.src, id: this.id, cwd: this.cwd, repo: this.repo, kind: this.kind, originator: this.originator,
      title: this.title, firstPrompt: this.firstPrompt, nPrompts: this.prompts.length, prompts,
      minutes: Int32Array.from([...this.minutes].sort((a, b) => a - b)),
      cmds: [...this.cmds], subcmds: [...this.subcmds], exts: [...this.exts], efforts: [...this.efforts], files: this.files.size,
      compactions: this.compactions, interrupts: this.interrupts, web: this.web, spawns: this.spawns,
      usage: [...this.usage], turns: this.turns, tok: this.tok, cost: this.cost,
    };
  }
}

// ---------------------------------------------------------------- line reading
// Calls fn(line) for each line of a stream of strings. Lines longer than MAX_LINE are dropped unread.
export async function eachLine(textStream, fn) {
  const reader = textStream.getReader();
  let rest = '', skipping = false;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    let start = 0, i;
    while ((i = value.indexOf('\n', start)) !== -1) {
      if (skipping) skipping = false;
      else {
        fn(rest ? rest + value.slice(start, i) : value.slice(start, i));
        rest = '';
      }
      start = i + 1;
    }
    if (!skipping && start < value.length) {
      rest += value.slice(start);
      if (rest.length > MAX_LINE) { rest = ''; skipping = true; }
    }
  }
  if (rest && !skipping) fn(rest);
}

const TS_RE = /"timestamp":\s*"([^"]+)"/;
const TOOL_RESULT = /"type":"user","message":\{"role":"user","content":\[\{"(tool_use_id"|type":"tool_result")/;
const parseObj = line => {
  try {
    const e = JSON.parse(line);
    return e && typeof e === 'object' && !Array.isArray(e) ? e : null;
  } catch {
    return null;
  }
};
const texts = content => (Array.isArray(content) ? content : [])
  .filter(c => c && typeof c === 'object' && c.type === 'text').map(c => (typeof c.text === 'string' ? c.text : '')).join('\n');

// ---------------------------------------------------------------- Claude Code
const NOISE_PREFIX = ['<local-command', 'Caveat:', '<bash-', '<task-notification', '<system-reminder>', 'This session is being continued',
  '<user-prompt-submit-hook>', '<command-message>', 'Base directory for this skill', '<summary>', '<teammate-message',
  '<channel', '<tick>', '<scheduled-task'];

function claudeParser(path, src, rate) {
  const s = new Session('claude', src, rate);
  if (path.includes('/subagents/')) s.kind = 'subagent';
  const line = raw => {
    // Tool results are most of the bytes, and only their time matters.
    if (raw.length > 4096 && TOOL_RESULT.test(raw.slice(0, 600))) {
      const m = TS_RE.exec(raw);
      if (m) s.touch(tsOf(m[1]));
      return;
    }
    const e = parseObj(raw);
    if (!e) return;
    const ty = e.type;
    if (ty === 'custom-title' || ty === 'summary') {
      s.title = e.customTitle || e.summary || s.title;
      return;
    }
    if ((ty !== 'user' && ty !== 'assistant') || e.parent_tool_use_id) return;
    const t = tsOf(e.timestamp || e._audit_timestamp);
    s.id = s.id || e.sessionId || e.session_id || null;
    s.cwd = s.cwd || e.cwd || null;
    s.originator = s.originator || e.entrypoint || null;
    if (e.isSidechain) s.kind = 'subagent';
    const msg = e.message && typeof e.message === 'object' ? e.message : {};
    s.touch(t);
    const content = msg.content;
    if (ty === 'assistant') {
      for (const c of Array.isArray(content) ? content : []) {
        if (!c || c.type !== 'tool_use') continue;
        const name = c.name, inp = c.input || {};
        if (name === 'Bash') s.cmd(inp.command);
        else if (name === 'Edit' || name === 'Write' || name === 'MultiEdit' || name === 'NotebookEdit') s.file(inp.file_path || inp.notebook_path);
        else if (name === 'WebSearch' || name === 'WebFetch') s.web++;
        else if (name === 'Agent' || name === 'Task') s.spawns++;
      }
      const model = msg.model, u = msg.usage || {};
      if (msg.id && model && model !== '<synthetic>') {
        s.turn(t, model, u.input_tokens || 0, u.output_tokens || 0, u.cache_read_input_tokens || 0, u.cache_creation_input_tokens || 0, msg.id + '|' + e.requestId);
      }
      return;
    }
    if (e.isCompactSummary) { s.compactions++; return; }
    if (e.isMeta) return;
    let text, isTool = false;
    if (typeof content === 'string') text = content;
    else {
      const items = (Array.isArray(content) ? content : []).filter(c => c && typeof c === 'object');
      text = texts(items);
      isTool = items.some(c => c.type === 'tool_result');
    }
    const st = text.trimStart();
    if (isTool || !st) return;
    if (st.startsWith('<command-name>')) {
      const m = /<command-name>\/?([^<]+)<\/command-name>/.exec(st);
      if (m) {
        const a = /<command-args>([\s\S]*?)<\/command-args>/.exec(st);
        const args = a && a[1].trim() ? ' ' + a[1].trim() : '';
        s.prompt(t, '/' + m[1].trim() + args, e.uuid, true);
      }
      return;
    }
    if (st.startsWith('[Request interrupted')) { s.interrupts++; return; }
    if (!NOISE_PREFIX.some(p => st.startsWith(p))) s.prompt(t, text, e.uuid);
  };
  return { line, done: () => s.out() };
}

// ---------------------------------------------------------------- Codex
const PATCH_FILE_RE = /^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm;
const JS_CMD_RE = /exec_command\(\s*\{\s*cmd\s*:\s*("(?:[^"\\]|\\.)*"|`[^`]*`|'(?:[^'\\]|\\.)*')/g;
// response_item payloads that are only output: their time counts, their content does not.
const CODEX_SKIP = /^\{"timestamp":"([^"]+)",(?:"ordinal":\d+,)?"type":"(?:response_item","payload":\{"type":"(?:function_call_output|custom_tool_call_output|reasoning|message)"|(compacted)")/;
const repoName = url => (typeof url === 'string' && url ? url.replace(/\/+$/, '').split('/').pop().split(':').pop().replace(/\.git$/, '') : null);

function codexParser(path, src, rate) {
  const s = new Session('codex', src, rate);
  let model = null, last = null, hasItems = false;
  const pending = [], legacy = [];
  const line = raw => {
    const skip = raw.length > 512 && CODEX_SKIP.exec(raw.slice(0, 200));
    if (skip) {
      if (skip[2]) s.compactions++;
      else s.touch(tsOf(skip[1]));
      return;
    }
    const e = parseObj(raw);
    if (!e) return;
    const ty = e.type, p = e.payload, t = tsOf(e.timestamp);
    if (ty === 'compacted') { s.compactions++; return; }
    if (!p || typeof p !== 'object') return;
    s.touch(t);
    const pt = p.type;
    if (ty === 'session_meta') {
      if (s.id == null) {
        s.id = p.id || null;
        s.cwd = p.cwd || null;
        s.originator = p.originator || null;
        s.repo = repoName(p.git && p.git.repository_url);
        if (p.forked_from_id) s.forkedAt = tsOf(p.timestamp) ?? t;
        const source = p.source;
        if (p.thread_source === 'subagent' || (source && typeof source === 'object' && ('subagent' in source || 'sub_agent' in source))) s.kind = 'subagent';
      }
    } else if (ty === 'turn_context') {
      model = p.model || model;
      const eff = p.effort || (((p.collaboration_mode || {}).settings || {}).reasoning_effort);
      if (model === 'codex-auto-review') s.kind = 'review';
      if (eff) inc(s.efforts, eff);
    } else if (ty === 'event_msg' && pt === 'token_count') {
      const tot = (p.info || {}).total_token_usage;
      if (tot) {
        const prev = last || {};
        if (last == null || tot.input_tokens !== prev.input_tokens || tot.output_tokens !== prev.output_tokens) {
          const di = Math.max(0, (tot.input_tokens || 0) - (prev.input_tokens || 0));
          const dc = Math.max(0, (tot.cached_input_tokens || 0) - (prev.cached_input_tokens || 0));
          const dout = Math.max(0, (tot.output_tokens || 0) - (prev.output_tokens || 0));
          if (di || dout) s.use(t, model || '?', Math.max(0, di - dc), dout, dc, 0);
          last = tot;
        }
      }
    } else if (ty === 'event_msg' && pt === 'item_completed') {
      const it = p.item || {};
      const ity = it.type;
      if (ity === 'UserMessage') {
        const txt = texts(it.content);
        if (txt) s.prompt(t, txt, it.id);
      } else if (ity === 'CommandExecution') {
        hasItems = true;
        const c = it.command;
        s.cmd(Array.isArray(c) ? c[c.length - 1] : c);
      } else if (ity === 'FileChange') {
        const ch = it.changes || {};
        for (const fp of Array.isArray(ch) ? ch : Object.keys(ch)) s.file(fp);
      } else if (ity === 'WebSearch') s.web++;
      else if (ity === 'ContextCompaction') s.compactions++;
      else if (ity === 'SubAgentActivity' && it.kind === 'started') s.spawns++;
    } else if (ty === 'event_msg' && pt === 'user_message') {
      legacy.push([t, p.message || '']);
    } else if (ty === 'event_msg' && pt === 'turn_aborted') {
      s.interrupts++;
    } else if (ty === 'response_item' && (pt === 'function_call' || pt === 'custom_tool_call')) {
      const name = p.name || '?';
      const raw2 = pt === 'function_call' ? p.arguments : p.input;
      if (name === 'shell_command' || name === 'exec_command' || name === 'shell' || name === 'local_shell') {
        let a = {};
        if (typeof raw2 === 'string') { try { a = JSON.parse(raw2); } catch { a = {}; } } else a = raw2 || {};
        const c = a && typeof a === 'object' ? (a.cmd || a.command) : null;
        pending.push(Array.isArray(c) ? c[c.length - 1] : c);
      } else if (name === 'apply_patch') {
        let txt = typeof raw2 === 'string' ? raw2 : '';
        if (pt === 'function_call') {
          try { const j = JSON.parse(raw2); txt = j.input || j.patch || ''; } catch { /* plain patch text */ }
        }
        for (const m of String(txt || '').matchAll(PATCH_FILE_RE)) s.file(m[1].trim());
      } else if (name === 'exec' && typeof raw2 === 'string') {
        for (const m of raw2.matchAll(JS_CMD_RE)) {
          const q = m[1];
          try { pending.push(q.startsWith('"') ? JSON.parse(q) : q.slice(1, -1)); } catch { /* bad quote */ }
        }
        if (raw2.includes('apply_patch')) for (const m of raw2.replace(/\\n/g, '\n').matchAll(PATCH_FILE_RE)) s.file(m[1].trim());
      } else if (name === 'spawn_agent') s.spawns++;
      else if (name === 'web_search') s.web++;
    } else if (ty === 'response_item' && pt === 'web_search_call') {
      s.web++;
    }
  };
  const done = () => {
    if (!hasItems) for (const c of pending) s.cmd(c);
    if (!s.prompts.length && s.kind === 'main') for (const [t, x] of legacy) s.prompt(t, x, null);
    return s.out();
  };
  return { line, done };
}

// ---------------------------------------------------------------- Pi (and Clawdbot, Moltbot, OpenClaw, which use Pi's format)
const PI_SKIP = /"role":"toolResult"/;
const PI_TS = /^\{"type":"message","id":"[^"]*","parentId":(?:"[^"]*"|null),"timestamp":"([^"]+)"/;
const PI_WEB = new Set(['web_search', 'websearch', 'web_fetch', 'webfetch', 'fetch', 'search']);
const PI_SPAWN = new Set(['agent', 'task', 'subagent', 'spawn_agent']);
const PI_EDIT = new Set(['edit', 'write', 'multiedit', 'notebookedit']);
const JUNK_TITLE = /^(agent_\d+|untitled|new session)$/i;

function piParser(path, harness, rate) {
  const s = new Session(harness, harness, rate);
  const toolParents = new Set();
  let level = null;
  const line = raw => {
    if (raw.length > 2048 && PI_SKIP.test(raw.slice(0, 300))) {
      const m = PI_TS.exec(raw);
      if (m) s.touch(tsOf(m[1]));
      return;
    }
    const e = parseObj(raw);
    if (!e) return;
    const ty = e.type, t = tsOf(e.timestamp);
    if (ty === 'session') {
      s.id = e.id || null;
      s.cwd = e.cwd || null;
      s.touch(t);
      return;
    }
    if (ty === 'compaction') { s.compactions++; return; }
    if (ty === 'thinking_level_change') { level = e.thinkingLevel || level; return; }
    if (ty === 'session_info') {
      if (e.name && !JUNK_TITLE.test(e.name)) s.title = e.name;
      return;
    }
    if (ty !== 'message') return;
    const m = e.message || {};
    s.touch(t);
    const role = m.role, content = m.content;
    const calls = Array.isArray(content) ? content.filter(c => c && c.type === 'toolCall') : [];
    if (role === 'assistant') {
      if (calls.length || m.stopReason === 'toolUse') toolParents.add(e.id);
      const u = m.usage || {};
      const cost = u.cost && typeof u.cost.total === 'number' ? u.cost.total : null;
      s.use(t, m.model || '?', u.input || 0, u.output || 0, u.cacheRead || 0, u.cacheWrite || 0, cost);
      for (const c of calls) {
        const name = String(c.name || '').toLowerCase();
        let a = c.arguments || {};
        if (typeof a === 'string') { try { a = JSON.parse(a); } catch { a = {}; } }
        if (name === 'bash') s.cmd(a.command);
        else if (PI_EDIT.has(name)) s.file(a.path || a.file_path);
        else if (PI_WEB.has(name)) s.web++;
        else if (PI_SPAWN.has(name)) s.spawns++;
      }
    } else if (role === 'user' && !toolParents.has(e.parentId)) {
      const txt = typeof content === 'string' ? content : texts(content);
      if (txt.trim()) {
        s.prompt(t, txt, e.id);
        if (level) inc(s.efforts, level);
      }
    }
  };
  return { line, done: () => s.out() };
}

// kind: 'claude' | 'codex' | 'pi'. src: 'claude' | 'claude-desktop' | 'codex' | 'pi' | 'clawdbot' | 'moltbot' | 'openclaw'.
export function parser(kind, path, src, rate) {
  if (kind === 'claude') return claudeParser(path, src, rate);
  if (kind === 'codex') return codexParser(path, src, rate);
  return piParser(path, src, rate);
}
