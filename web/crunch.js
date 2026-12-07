// Builds the year summary from session summaries, one at a time, so memory depends on the number of
// sessions, days and models, not on the size of the transcripts.
import { YEAR, lday } from './parse.js';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const HN = { codex: 'Codex', claude: 'Claude Code', pi: 'Pi', clawdbot: 'Clawdbot', moltbot: 'Moltbot', openclaw: 'OpenClaw' };
const AUTO_ORIGINATORS = new Set(['symphony-orchestrator']);
const LANG = {
  swift: 'Swift', ts: 'TypeScript', tsx: 'TypeScript', mts: 'TypeScript', cts: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript',
  mjs: 'JavaScript', cjs: 'JavaScript', py: 'Python', sql: 'SQL', md: 'Markdown', mdx: 'Markdown', yml: 'YAML', yaml: 'YAML',
  kt: 'Kotlin', kts: 'Kotlin', gradle: 'Kotlin', go: 'Go', rs: 'Rust', sh: 'Shell', zsh: 'Shell', bash: 'Shell', html: 'HTML',
  css: 'CSS', scss: 'CSS', toml: 'TOML', rb: 'Ruby', java: 'Java', m: 'Objective-C', h: 'C', c: 'C', cpp: 'C++', cc: 'C++',
  cs: 'C#', php: 'PHP', ex: 'Elixir', exs: 'Elixir', xml: 'XML', plist: 'Plist', csv: 'CSV', svg: 'SVG', vue: 'Vue',
  svelte: 'Svelte', dart: 'Dart', proto: 'Protobuf', graphql: 'GraphQL', lua: 'Lua', zig: 'Zig', Dockerfile: 'Docker',
  Makefile: 'Make', 'Package.swift': 'Swift', Fastfile: 'Ruby', Podfile: 'Ruby', Gemfile: 'Ruby', tf: 'Terraform', nix: 'Nix',
};
const NOT_COMMANDS = new Set(('const await import function select return --- let var export from if else then fi done do in true false null new class def print ' +
  'async try catch end case esac with sh -c - + EOF PY JS').split(' '));
const EFFORT_ORDER = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'ultra', 'max'];

// Counter on a Map: insertion order breaks ties, like Python's Counter.most_common.
class Counter extends Map {
  add(k, n = 1) { this.set(k, (this.get(k) || 0) + n); }
  merge(pairs) { for (const [k, v] of pairs) this.add(k, v); }
  top(n = Infinity) { return [...this].sort((a, b) => b[1] - a[1]).slice(0, n); }
  total() { let s = 0; for (const v of this.values()) s += v; return s; }
}

function modelName(m) {
  m = m.replace(/-\d{8}$/, '');
  if (m.startsWith('gpt-')) {
    const parts = m.slice(4).split('-');
    return 'GPT-' + parts[0] + parts.slice(1).map(p => (p === 'codex' ? '-Codex' : ' ' + p[0].toUpperCase() + p.slice(1))).join('');
  }
  if (m.startsWith('claude-')) {
    const p = m.slice(7).split('-');
    return `Claude ${p[0][0].toUpperCase() + p[0].slice(1)} ${p.slice(1).join('.')}`.trim();
  }
  if (m.startsWith('gemini-')) return 'Gemini ' + m.slice(7).split('-').map(x => x[0].toUpperCase() + x.slice(1)).join(' ');
  return { 'codex-auto-review': 'Codex Auto-review' }[m] || m;
}

function provider(m) {
  if (/^(gpt|codex|o1|o3|o4)/.test(m)) return 'OpenAI';
  if (m.startsWith('claude')) return 'Anthropic';
  if (m.startsWith('gemini')) return 'Google';
  return 'Other';
}

function clientOf(s) {
  const o = s.originator || '';
  if (o === 'T3 Code' || o === 't3-code' || o === 't3code_desktop' || (s.cwd || '').includes('/.t3/worktrees/')) return 'T3 Code';
  if (s.harness === 'claude') {
    if (s.src === 'claude-desktop' || o === 'claude-desktop') return 'Claude Desktop';
    return o === 'claude-vscode' ? 'Claude Code IDE' : 'Claude Code';
  }
  if (s.harness !== 'codex') return HN[s.harness];
  if (['codex_cli_rs', 'codex-tui', 'codex_exec', 'exec', 'cli'].includes(o)) return 'Codex CLI';
  return { 'Codex Desktop': 'Codex Desktop', codex_vscode: 'Codex IDE', 'symphony-orchestrator': 'Symphony' }[o] || 'Codex (other)';
}

// ---------------------------------------------------------------- project names from working directories
const JUNK = /^(\..*|[0-9a-f]{6,}(-[0-9a-f]+)*|[a-z]+-[0-9a-f]{8}-.*|t3-[0-9a-f-]+|agent_\d+|worktrees?|GH-\d+|\d{4}-\d{2}-\d{2}.*|tmp|temp|scratch)$/i;
const CONTAINER = new Set(['Users', 'home', 'projects', 'code', 'src', 'dev', 'repos', 'work', 'Documents', 'Desktop', 'Developer', 'workspace', 'git', 'github']);

function makeProject(sessions) {
  const clean = c => c.replace(/\\/g, '/').replace(/\/+$/, '');
  // Codex records the git remote: use it for that folder and for any folder with the same name.
  // The newest session wins, so a renamed repository shows its current name.
  const byRoot = new Map(), byBase = new Map();
  const newest = sessions.filter(s => s.repo && s.cwd).sort((a, b) => a.minutes[a.minutes.length - 1] - b.minutes[b.minutes.length - 1]);
  for (const s of newest) {
    const c = clean(s.cwd);
    byRoot.set(c, s.repo);
    byBase.set(c.split('/').pop(), s.repo);
  }
  const roots = [...byRoot].sort((a, b) => b[0].length - a[0].length);
  const memo = new Map();
  return cwd => {
    if (!cwd) return 'home';
    if (memo.has(cwd)) return memo.get(cwd);
    const c = clean(cwd);
    const user = (/^(?:[A-Za-z]:)?\/(?:Users|home)\/([^/]+)/.exec(c) || [])[1];
    let name;
    if (/^(?:[A-Za-z]:)?\/(?:Users|home)\/[^/]+$|^\/root$/.test(c)) name = 'home';
    else if (/^(\/tmp|\/private\/|\/var\/folders)/.test(c)) name = 'temp';
    else {
      const hit = roots.find(([r]) => c === r || c.startsWith(r + '/'));
      if (hit) name = hit[1];
      else {
        const parts = c.split('/').filter(Boolean);
        const w = parts.indexOf('worktrees');
        let pick = null;
        if (w > 0 && parts[w - 1] === '.claude') pick = parts[w - 2];
        else if (w >= 0) pick = parts.slice(w + 1).find(p => !JUNK.test(p) && p !== user);
        if (!pick) {
          const keep = parts.filter(p => !CONTAINER.has(p) && p !== user && !JUNK.test(p) && !/^[A-Za-z]:$/.test(p));
          pick = keep[keep.length - 1];
        }
        name = pick ? byBase.get(pick) || pick : 'other';
      }
    }
    memo.set(cwd, name);
    return name;
  };
}

// ---------------------------------------------------------------- the year
export class Year {
  sessions = [];
  prompts = [];
  seenTurns = new Set();
  usage = new Map(); // model \t day -> [in, out, cache read, cache write, cost]
  span = new Map(); // model -> [first, last]
  tokHarness = new Counter();
  cmds = new Counter();
  subcmds = new Counter();
  exts = new Counter();
  efforts = new Counter();
  misc = new Counter();
  titles = new Map();
  t3 = null;
  agentHashes = new Set();

  addSession(r) {
    const s = { harness: r.harness, src: r.src, id: r.id, cwd: r.cwd, repo: r.repo, kind: r.kind, originator: r.originator,
      title: r.title, firstPrompt: r.firstPrompt, nPrompts: r.nPrompts, minutes: r.minutes, tok: r.tok, cost: r.cost };
    for (const [k, u] of r.usage) this.addUsage(s, k.slice(0, k.indexOf('\t')), k.slice(k.indexOf('\t') + 1), u[0], u[1], u[2], u[3], u[4], u[5], u[6], false);
    for (const [h, t, model, i, o, cr, cw, cost] of r.turns) {
      if (this.seenTurns.has(h)) continue;
      this.seenTurns.add(h);
      this.addUsage(s, model, lday(t), i, o, cr, cw, cost, t, t, true);
    }
    this.cmds.merge(r.cmds);
    this.subcmds.merge(r.subcmds);
    this.exts.merge(r.exts);
    this.efforts.merge(r.efforts);
    this.misc.merge([['interrupts', r.interrupts], ['compactions', r.compactions], ['web', r.web], ['spawns', r.spawns], ['files', r.files]]);
    const idx = this.sessions.push(s) - 1;
    for (const p of r.prompts) { p.s = idx; this.prompts.push(p); }
  }

  addUsage(s, model, day, i, o, cr, cw, cost, t0, t1, toSession) {
    const k = model + '\t' + day;
    let u = this.usage.get(k);
    if (!u) this.usage.set(k, u = [0, 0, 0, 0, 0]);
    u[0] += i; u[1] += o; u[2] += cr; u[3] += cw; u[4] += cost;
    const n = i + o + cr + cw;
    this.tokHarness.add(s.harness, n);
    const sp = this.span.get(model);
    if (!sp) this.span.set(model, [t0, t1]);
    else { if (t0 < sp[0]) sp[0] = t0; if (t1 > sp[1]) sp[1] = t1; }
    if (toSession) { s.tok += n; s.cost += cost; }
  }

  addTitles(pairs) { for (const [id, name] of pairs) if (name) this.titles.set(id, name); }

  setT3({ t3, agentHashes }) {
    this.t3 = t3;
    this.agentHashes = new Set(agentHashes);
  }

  get sessionCount() { return this.sessions.length; }
  get tokenTotal() { let n = 0; for (const v of this.tokHarness.values()) n += v; return n; }

  finish({ name, today = new Date() }) {
    const S = this.sessions;
    if (!S.length) throw new Error(`No agent sessions from ${YEAR} in these folders.`);
    const proj = makeProject(S);

    // ---- tokens and cost
    const tok = { total: 0, output: 0, input: 0, cache: 0 };
    const tokModel = new Counter(), costModel = new Counter(), tokDay = new Counter();
    const costMonth = new Array(12).fill(0);
    for (const [k, [i, o, cr, cw, cost]] of this.usage) {
      const tab = k.indexOf('\t'), model = k.slice(0, tab), day = k.slice(tab + 1), n = i + o + cr + cw;
      tok.total += n; tok.output += o; tok.input += i; tok.cache += cr + cw;
      tokModel.add(model, n);
      costModel.add(model, cost);
      tokDay.add(day, n);
      costMonth[+day.slice(5, 7) - 1] += cost;
    }
    if (!tok.total) throw new Error(`No token usage from ${YEAR} in these folders.`);
    const provTok = new Counter(), provCost = new Counter();
    for (const [m, n] of tokModel) { provTok.add(provider(m), n); provCost.add(provider(m), costModel.get(m)); }
    const models = tokModel.top().filter(([m, n]) => m !== '?' && n > 0)
      .map(([m, n]) => ({ name: modelName(m), tok: n, cost: Math.round(costModel.get(m)), first: this.span.get(m)[0], last: this.span.get(m)[1], prov: provider(m) }));

    // ---- prompts a person typed
    const seen = new Set();
    let typedAll = [];
    for (const p of this.prompts) {
      const s = S[p.s];
      if (AUTO_ORIGINATORS.has(s.originator) || this.agentHashes.has(p.nh)) continue;
      if (seen.has(p.key) || (p.uid && seen.has(p.uid))) continue;
      seen.add(p.key);
      if (p.uid) seen.add(p.uid);
      typedAll.push(p);
    }
    // Imported history arrives in bursts: nobody types 8 prompts to one harness in one minute.
    const burst = new Counter();
    for (const p of typedAll) burst.add(p.h + '|' + Math.floor(p.t / 60));
    typedAll.sort((a, b) => a.t - b.t);
    const longSeen = new Set();
    const prompts = typedAll.filter(p => {
      if (burst.get(p.h + '|' + Math.floor(p.t / 60)) >= 8) return false;
      if (p.long) {
        if (longSeen.has(p.long)) return false;
        longSeen.add(p.long);
      }
      return true;
    });
    typedAll = null;

    // ---- time: minutes with any agent event. Imports touch many sessions of one harness in the same minute.
    const touch = new Counter();
    for (const s of S) for (const m of s.minutes) touch.add(s.harness + '|' + m);
    const minutesAll = new Set();
    let agentMinutes = 0, subSessions = 0;
    const buckets = new Map(), projMin = new Counter(), sessH = new Counter(), monthClient = new Map();
    const firstSeen = new Map(), lastSeen = new Map();
    S.forEach((s, idx) => {
      const mins = ['claude', 'codex'].includes(s.harness) ? [...s.minutes] : [...s.minutes].filter(m => touch.get(s.harness + '|' + m) < 12);
      if (!mins.length) return;
      sessH.add(s.harness);
      if (s.kind === 'subagent') subSessions++;
      for (const m of mins) minutesAll.add(m);
      agentMinutes += mins.length;
      projMin.add(proj(s.cwd), mins.length);
      for (const b of new Set(mins.map(m => Math.floor(m / 5)))) {
        let set = buckets.get(b);
        if (!set) buckets.set(b, set = new Set());
        set.add(idx);
      }
      const h = s.harness;
      firstSeen.set(h, Math.min(firstSeen.get(h) ?? mins[0], mins[0]));
      lastSeen.set(h, Math.max(lastSeen.get(h) ?? mins[mins.length - 1], mins[mins.length - 1]));
      if (s.kind === 'main') {
        const c = clientOf(s);
        if (!monthClient.has(c)) monthClient.set(c, new Array(12).fill(0));
        monthClient.get(c)[new Date(mins[0] * 60000).getMonth()]++;
      }
    });
    let peak = [0, new Set()];
    for (const kv of buckets) if (kv[1].size > peak[1].size) peak = kv;
    let concSum = 0;
    for (const v of buckets.values()) concSum += v.size;
    const dayM = new Counter();
    for (const m of [...minutesAll].sort((a, b) => a - b)) dayM.add(lday(m * 60));
    const days = [...dayM.keys()].sort();
    // Calendar days as integers (UTC-based arithmetic on dates only, so time zones can't shift them).
    const dayNum = d => { const [y, m, dd] = d.split('-').map(Number); return Date.UTC(y, m - 1, dd) / 864e5; };
    const isoOf = n => new Date(n * 864e5).toISOString().slice(0, 10);
    let run = 0, best = 0, prev = null, bestEnd = null;
    for (const d of days) {
      const n = dayNum(d);
      run = prev != null && n - prev === 1 ? run + 1 : 1;
      if (run > best) { best = run; bestEnd = d; }
      prev = n;
    }
    const todayNum = dayNum(lday(today.getTime() / 1000));
    const heat = [];
    const lastDay = Math.min(todayNum, dayNum(`${YEAR}-12-31`));
    for (let n = dayNum(`${YEAR}-01-01`); n <= lastDay; n++) heat.push(dayM.get(isoOf(n)) || 0);
    const hourP = new Array(24).fill(0), dowP = new Array(7).fill(0), dayP = new Counter();
    for (const p of prompts) {
      const d = new Date(p.t * 1000);
      hourP[d.getHours()]++;
      dowP[(d.getDay() + 6) % 7]++;
      dayP.add(lday(p.t));
    }

    // ---- prompt text
    const typed = prompts.filter(p => !p.slash);
    const lens = typed.length ? typed.map(p => p.words) : [0];
    const short = new Counter(), opening = new Counter();
    const sumOf = k => typed.reduce((a, p) => a + p[k], 0);
    for (const p of typed) {
      if (p.short != null) short.add(p.short);
      if (p.opener) opening.add(p.opener);
    }
    const sorted = [...lens].sort((a, b) => a - b), mid = sorted.length >> 1;
    const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;

    // ---- tools, commands, languages
    const names = new Set(S.map(s => proj(s.cwd)));
    const cmds = new Counter([...this.cmds].filter(([k]) => !NOT_COMMANDS.has(k) && !names.has(k)));
    const langs = new Counter();
    for (const [e, n] of this.exts) if (LANG[e]) langs.add(LANG[e], n);
    const effortRows = [...EFFORT_ORDER.filter(k => this.efforts.get(k)).map(k => [k, this.efforts.get(k)]),
      ...this.efforts.top().filter(([k]) => !EFFORT_ORDER.includes(k))];

    // ---- sessions and projects
    const tokProj = new Counter();
    for (const s of S) tokProj.add(proj(s.cwd), s.tok);
    const mains = S.filter(s => s.kind === 'main' && s.tok).sort((a, b) => b.tok - a.tok).slice(0, 5);
    const tracks = mains.map(s => ({
      title: (s.title || this.titles.get(s.id) || (s.firstPrompt || 'Untitled session').split('\n')[0]).slice(0, 70), proj: proj(s.cwd),
      tok: s.tok, cost: Math.round(s.cost), hours: Math.round(s.minutes.length / 6) / 10, prompts: s.nPrompts,
    }));
    const projPrompts = new Counter();
    for (const p of prompts) projPrompts.add(proj(S[p.s].cwd));
    const projects = projMin.top().filter(([k]) => !['home', 'temp', 'other'].includes(k)).slice(0, 6)
      .map(([k, v]) => ({ name: k, hours: Math.round(v / 60), tok: tokProj.get(k) || 0, prompts: projPrompts.get(k) || 0 }));
    const clientTotal = c => monthClient.get(c).reduce((a, b) => a + b, 0);
    const harness = this.tokHarness.top().map(([h, n]) => {
      const clients = [...new Set(S.filter(s => s.harness === h).map(clientOf))].filter(c => monthClient.has(c))
        .map(c => [c, clientTotal(c)]).sort((a, b) => b[1] - a[1]);
      const f = m => MON[new Date(m * 60000).getMonth()];
      let sub = firstSeen.has(h) ? `${f(firstSeen.get(h))} to ${f(lastSeen.get(h))}` : '';
      if (clients.length > 1 && !clients[0][0].startsWith(HN[h])) sub += ', mostly ' + clients[0][0];
      return { name: HN[h], tok: n, sessions: sessH.get(h) || 0, sub };
    });
    const eraNames = [...monthClient.keys()].map(c => [c, clientTotal(c)]).sort((a, b) => b[1] - a[1]).slice(0, 7).map(([c]) => c);

    const busiest = (c, fallback) => (c.size ? c.top(1)[0] : fallback);
    const first = typed[0], last = typed[typed.length - 1];
    return {
      name, year: YEAR, asOf: `${MON[today.getMonth()]} ${today.getDate()}`, sessionCount: S.length,
      tokens: {
        ...tok, cost: Math.round(costModel.total()), prov: Object.fromEntries(provTok),
        provCost: Object.fromEntries([...provCost].filter(([, v]) => v >= 1).map(([k, v]) => [k, Math.round(v)])),
        costMonth: costMonth.map(Math.round), busiest: tokDay.top(1)[0],
      },
      models: models.slice(0, 14), modelCount: models.length,
      prompts: {
        total: prompts.length, words: lens.reduce((a, b) => a + b, 0), median: Math.round(median), longest: Math.max(...lens),
        please: sumOf('please'), thanks: sumOf('thanks'), sorry: sumOf('sorry'), swears: sumOf('swears'), questions: sumOf('q'),
        short: short.top(10), openers: opening.top(3),
      },
      time: {
        hours: Math.round(minutesAll.size / 60), agentHours: Math.round(agentMinutes / 60), days: days.length, streak: best,
        streakStart: isoOf(dayNum(bestEnd) - best + 1), streakEnd: bestEnd, streakLive: dayNum(bestEnd) >= todayNum - 1,
        peak: peak[1].size, peakAt: peak[0] * 300, avgConc: Math.round(10 * concSum / Math.max(1, buckets.size)) / 10,
        hourPrompts: hourP, dowPrompts: dowP, busiestPrompts: busiest(dayP, [days[days.length - 1], 0]), busiestMinutes: busiest(dayM, [days[0], 0]), heat,
      },
      era: eraNames.map(c => [c, monthClient.get(c)]),
      harness, projects, tracks,
      langs: langs.top(8), cmds: cmds.top(10), cmdTotal: cmds.total(),
      gitSubs: this.subcmds.top(40).filter(([k]) => k.startsWith('git ') || k.startsWith('gh ')).slice(0, 8),
      misc: { subSessions, efforts: effortRows, interrupts: this.misc.get('interrupts') || 0, compactions: this.misc.get('compactions') || 0,
        web: this.misc.get('web') || 0, spawns: this.misc.get('spawns') || 0, files: this.misc.get('files') || 0 },
      t3: this.t3,
      first: first ? { t: first.t, h: HN[first.h], text: first.line } : null,
      last: last ? { t: last.t, h: HN[last.h], text: last.line } : null,
    };
  }
}

