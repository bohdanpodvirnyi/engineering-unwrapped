// End-to-end in a real browser: add folders through the folder input, unwrap, save a card image.
// Usage: node e2e.mjs <outdir> <folder>...   (server must be running on 127.0.0.1:8787)
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const [out, ...folders] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, acceptDownloads: true });
const logs = [];
page.on('console', m => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', e => logs.push(`[pageerror] ${e.message}`));
await page.goto('http://127.0.0.1:8787/');
await page.screenshot({ path: `${out}/1-landing.png` });
for (const f of folders) {
  const t = Date.now();
  await page.setInputFiles('#folder-input', f);
  await page.waitForFunction(() => !document.querySelector('#drop').classList.contains('busy') && !document.querySelector('#toast').hidden, null, { timeout: 600000 });
  console.log(`added ${f} in ${Date.now() - t} ms:`, await page.textContent('#toast'));
  await page.evaluate(() => { document.querySelector('#toast').hidden = true; });
}
await page.fill('#name', 'Tester');
await page.locator('#make').screenshot({ path: `${out}/2-ready.png` });
console.log(await page.textContent('#go-note'));
const t0 = Date.now();
await page.click('#go');
await page.waitForTimeout(4000);
await page.locator('#run').screenshot({ path: `${out}/3-running.png`, timeout: 2000 }).catch(() => console.log('finished before the progress screenshot'));
await page.waitForURL('**/wrapped.html', { timeout: 900000 });
console.log(`unwrapped in ${(Date.now() - t0) / 1000} s`);
await page.waitForSelector('.card');
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/4-deck.png` });
const n = await page.locator('.card').count();
const D = await page.evaluate(() => JSON.parse(sessionStorage.getItem('unwrapped-2026')));
fs.writeFileSync(`${out}/data.json`, JSON.stringify(D, null, 1));
console.log(`${n} cards; tokens ${D.tokens.total}, prompts ${D.prompts.total}, t3 ${!!D.t3}`);
const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('#save-png')]);
await dl.saveAs(`${out}/5-card-${dl.suggestedFilename()}`);
console.log('saved image', dl.suggestedFilename());
const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('#save-html')]);
await dl2.saveAs(`${out}/unwrapped-2026.html`);
console.log('saved html', fs.statSync(`${out}/unwrapped-2026.html`).size, 'bytes');
console.log(logs.filter(l => !l.includes('[log]')).join('\n') || 'no console errors');
await browser.close();
