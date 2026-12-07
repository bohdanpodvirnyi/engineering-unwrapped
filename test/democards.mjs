// Saves a few demo cards through the real "Save image" button (Chrome).
import { chromium } from 'playwright-core';
const out = process.argv[2];
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
await p.goto('http://127.0.0.1:8787/wrapped.html?demo');
await p.waitForSelector('.card');
await p.click('#play');
for (const i of [2, 6, 10, 13]) {
  await p.evaluate(i => document.querySelectorAll('#progress button')[i].click(), i);
  await p.waitForTimeout(700);
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#save-png')]);
  await dl.saveAs(`${out}/${dl.suggestedFilename()}`);
  console.log(dl.suggestedFilename());
}
await b.close();
