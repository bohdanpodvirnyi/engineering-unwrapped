// Visual checks: every card (grid), the demo, the saved standalone file, and phone width.
// Usage: node shots.mjs <outdir> <data.json> [saved.html]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const [out, dataFile, savedHtml] = process.argv.slice(2);
const D = fs.readFileSync(dataFile, 'utf8');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];
const open = async (url, viewport, data) => {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  page.on('pageerror', e => errors.push(url + ': ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(url + ': ' + m.text()); });
  if (data) await page.addInitScript(d => sessionStorage.setItem('unwrapped-2026', d), data);
  await page.goto(url);
  await page.waitForTimeout(1200);
  return page;
};
let p = await open('http://127.0.0.1:8787/wrapped.html#all', { width: 1400, height: 900 }, D);
await p.screenshot({ path: `${out}/grid.png`, fullPage: true });
p = await open('http://127.0.0.1:8787/wrapped.html?demo#all', { width: 1400, height: 900 });
await p.screenshot({ path: `${out}/demo-grid.png`, fullPage: true });
if (savedHtml) {
  p = await open('file://' + savedHtml, { width: 1000, height: 900 });
  console.log('saved file cards:', await p.locator('.card').count());
}
p = await open('http://127.0.0.1:8787/', { width: 390, height: 844 });
await p.screenshot({ path: `${out}/phone-landing.png`, fullPage: true });
console.log('phone overflow:', await p.evaluate(() => document.documentElement.scrollWidth > innerWidth));
p = await open('http://127.0.0.1:8787/wrapped.html?demo', { width: 390, height: 844 });
await p.screenshot({ path: `${out}/phone-deck.png` });
console.log(errors.join('\n') || 'no errors');
await browser.close();
