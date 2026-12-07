"""Writes web/demo.json: a made-up year for the demo page. No real data goes in here."""
import json, math, random
from datetime import date, datetime, timedelta

random.seed(2026)
Y = 2026
ts = lambda m, d, h=12: datetime(Y, m, d, h).timestamp()

# daily active minutes: ramps up through the year, weekends lighter, a 47-day streak in autumn
heat = []
d = date(Y, 1, 1)
while d.year == Y:
    n = d.timetuple().tm_yday
    base = 60 + 200 * (n / 365) + 60 * math.sin(n / 30)
    if d.weekday() >= 5:
        base *= 0.45
    v = max(0, int(random.gauss(base, base * 0.5)))
    if random.random() < 0.16 and not (date(Y, 9, 8) <= d <= date(Y, 10, 24)):
        v = 0
    if date(Y, 9, 8) <= d <= date(Y, 10, 24):
        v = max(v, 25)
    heat.append(v)
    d += timedelta(days=1)
days = sum(1 for v in heat if v)
hours = round(sum(heat) / 60)
hour_prompts = [int(220 * max(0.02, math.exp(-((h - 15) % 24 - 0) ** 2 / 40) + 0.55 * math.exp(-((h - 22) % 24) ** 2 / 8) + 0.2 * math.exp(-((h - 10)) ** 2 / 6))) for h in range(24)]
dow = [690, 742, 711, 655, 588, 301, 225]

months = lambda *v: list(v)
D = dict(
    name='Sam', year=Y, asOf='Dec 31', sessionCount=1846,
    tokens=dict(total=9_412_880_114, output=41_903_220, input=318_442_907, cache=9_052_533_987, cost=6812,
                prov={'Anthropic': 5_120_004_311, 'OpenAI': 3_870_115_640, 'Google': 422_760_163},
                provCost={'Anthropic': 3954, 'OpenAI': 2519, 'Google': 339},
                costMonth=months(88, 141, 203, 260, 344, 402, 455, 590, 731, 1016, 1209, 1373), busiest=['2026-10-14', 141_220_908]),
    models=[
        dict(name='Claude Opus 5.5', tok=3_402_118_090, cost=2611, first=ts(9, 2), last=ts(12, 30), prov='Anthropic'),
        dict(name='GPT-5.5', tok=2_311_640_220, cost=1502, first=ts(4, 22), last=ts(12, 29), prov='OpenAI'),
        dict(name='Claude Sonnet 5.5', tok=1_208_552_031, cost=744, first=ts(9, 2), last=ts(12, 31), prov='Anthropic'),
        dict(name='GPT-5.4', tok=904_330_118, cost=611, first=ts(2, 3), last=ts(6, 19), prov='OpenAI'),
        dict(name='Claude Opus 4.6', tok=509_334_190, cost=599, first=ts(1, 2), last=ts(9, 10), prov='Anthropic'),
        dict(name='Gemini 3 Pro', tok=422_760_163, cost=339, first=ts(3, 11), last=ts(11, 20), prov='Google'),
        dict(name='GPT-5.3-Codex', tok=398_120_502, cost=244, first=ts(1, 10), last=ts(4, 2), prov='OpenAI'),
        dict(name='Claude Haiku 4.5', tok=156_024_800, cost=36, first=ts(1, 4), last=ts(12, 18), prov='Anthropic'),
        dict(name='GPT-5.3-Codex-Spark', tok=100_000_000, cost=21, first=ts(2, 20), last=ts(5, 1), prov='OpenAI'),
    ], modelCount=11,
    prompts=dict(total=3912, words=61_840, median=9, longest=812, please=203, thanks=144, sorry=12, swears=58, questions=771,
                 short=[['continue', 188], ['yes', 141], ['ship it', 96], ['run the tests', 64], ['commit', 57], ['looks good', 44],
                        ['why?', 38], ['try again', 31], ['ok do it', 28], ['revert that', 19]],
                 openers=[['can', 402], ['lets', 377], ['why', 141]]),
    time=dict(hours=hours, agentHours=round(hours * 2.3), days=days, streak=47, streakStart='2026-09-08', streakEnd='2026-10-24', streakLive=False,
              peak=9, peakAt=ts(10, 14, 15), avgConc=1.9, hourPrompts=hour_prompts, dowPrompts=dow,
              busiestPrompts=['2026-10-14', 61], busiestMinutes=['2026-11-19', max(heat)], heat=heat),
    era=[['Claude Code', months(40, 52, 61, 58, 44, 39, 50, 71, 102, 98, 117, 120)],
         ['Codex CLI', months(18, 30, 41, 66, 71, 63, 42, 31, 22, 15, 9, 6)],
         ['T3 Code', months(0, 0, 0, 0, 0, 0, 0, 0, 12, 58, 77, 81)],
         ['Pi', months(0, 0, 9, 22, 31, 18, 7, 3, 0, 0, 0, 0)]],
    harness=[dict(name='Claude Code', tok=5_120_004_311, sessions=1102, sub='Jan to Dec'),
             dict(name='Codex', tok=3_870_115_640, sessions=611, sub='Jan to Dec'),
             dict(name='Pi', tok=422_760_163, sessions=133, sub='Mar to Aug')],
    projects=[dict(name='orbit-api', hours=212, tok=3_301_200_444, prompts=1190), dict(name='orbit-web', hours=141, tok=2_014_331_002, prompts=804),
              dict(name='pocket-ledger', hours=88, tok=1_190_552_310, prompts=512), dict(name='dotfiles', hours=31, tok=301_004_552, prompts=233),
              dict(name='trail-maps', hours=26, tok=288_101_337, prompts=170), dict(name='blog', hours=12, tok=90_440_118, prompts=96)],
    tracks=[dict(title='Migrate billing to usage-based plans', proj='orbit-api', tok=402_331_118, cost=301, hours=14.2, prompts=88),
            dict(title='Offline sync for the mobile app', proj='pocket-ledger', tok=288_004_510, cost=219, hours=11.5, prompts=61),
            dict(title='Rewrite the search ranking', proj='orbit-api', tok=231_560_201, cost=176, hours=9.1, prompts=47),
            dict(title='Design system tokens and dark mode', proj='orbit-web', tok=190_334_002, cost=141, hours=7.8, prompts=52),
            dict(title='Trail elevation charts', proj='trail-maps', tok=120_118_909, cost=88, hours=5.2, prompts=33)],
    langs=[['TypeScript', 18_204], ['Python', 6_102], ['Markdown', 3_311], ['SQL', 1_820], ['Swift', 1_204], ['YAML', 880], ['Shell', 640], ['CSS', 512]],
    cmds=[['rg', 61_204], ['sed', 52_118], ['git', 44_210], ['cat', 21_004], ['pnpm', 18_330], ['python3', 12_118], ['ls', 9_802],
          ['pytest', 7_440], ['gh', 5_120], ['jq', 3_004]], cmdTotal=251_330,
    gitSubs=[['git diff', 12_004], ['git status', 10_220], ['git log', 6_118], ['gh pr', 3_302], ['git add', 2_904], ['git commit', 2_411], ['git show', 1_920], ['gh run', 802]],
    misc=dict(subSessions=402, efforts=[['low', 1_204], ['medium', 6_118], ['high', 4_022], ['xhigh', 880]], interrupts=311, compactions=1_204,
              web=902, spawns=388, files=6_640),
    t3=dict(threads=228, sub=96, worktrees=171, human=640, mobile=58, first=ts(9, 3, 10), providers=[['claudeAgent', 131], ['codex', 97]]),
    first=dict(t=ts(1, 2, 10), h='Claude Code', text='set up a fresh repo for the orbit api with ruff, pytest and a Makefile'),
    last=dict(t=ts(12, 31, 23), h='Claude Code', text='write the release notes for 2.0 and then we are done for the year'),
)
out = __file__.replace('test/make_demo.py', 'web/demo.json')
json.dump(D, open(out, 'w'), separators=(',', ':'))
print('wrote', out, len(heat), 'days', hours, 'hours', days, 'active days')
