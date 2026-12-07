// Screenshots for a design review: the landing page (desktop and phone) and every demo card.
// Usage: node look.mjs <outdir>   (server must be running on 127.0.0.1:8787)
import { chromium } from 'playwright-core';
const out = process.argv[2];
const b = await chromium.launch({ channel: 'chrome' });
let p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto('http://127.0.0.1:8787/');
await p.waitForTimeout(1200);
await p.screenshot({ path: `${out}/landing.png`, fullPage: true });
p = await b.newPage({ viewport: { width: 390, height: 844 } });
await p.goto('http://127.0.0.1:8787/');
await p.waitForTimeout(1200);
await p.screenshot({ path: `${out}/landing-phone.png`, fullPage: true });
p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto('http://127.0.0.1:8787/wrapped.html?demo');
await p.waitForTimeout(1500);
await p.screenshot({ path: `${out}/deck.png` });
const n = await p.locator('.card').count();
for (let i = 0; i < n; i++) {
  const el = p.locator('.card').nth(i);
  await el.scrollIntoViewIfNeeded();
  await p.waitForTimeout(900);
  await el.screenshot({ path: `${out}/card-${String(i + 1).padStart(2, '0')}.png` });
}
console.log(n, 'cards');
await b.close();
