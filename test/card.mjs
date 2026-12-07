// Screenshots one live demo card in Chrome: node card.mjs out.png <index>
import { chromium } from 'playwright-core';
const [out, index] = [process.argv[2], +process.argv[3]];
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1400, height: 1000 } });
await p.goto('http://127.0.0.1:8787/wrapped.html?demo');
await p.waitForTimeout(1500);
const el = (await p.$$('.card'))[index];
await el.scrollIntoViewIfNeeded();
await p.waitForTimeout(1500);
await el.screenshot({ path: out });
await b.close();
