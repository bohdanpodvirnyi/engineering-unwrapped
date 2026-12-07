// Tests the Chrome folder-picker path: a stubbed showDirectoryPicker returns OPFS folders shaped like ~/.codex and ~/.claude.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const [codexFile, claudeFile] = process.argv.slice(2);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.goto('http://127.0.0.1:8787/');
await page.evaluate(async ({ cx, cl }) => {
  const root = await navigator.storage.getDirectory();
  const put = async (path, text) => {
    const parts = path.split('/');
    let d = root;
    for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
    const w = await (await d.getFileHandle(parts.at(-1), { create: true })).createWritable();
    await w.write(text); await w.close();
  };
  await put('.codex/sessions/2026/12/01/rollout-2026-12-01T10-00-00-test.jsonl', cx);
  await put('.codex/sessions/2025/12/01/rollout-2025-12-01T10-00-00-old.jsonl', cx); // other year: folder skipped
  await put('.codex/cache/rollout-junk.jsonl', cx); // not a session folder: skipped
  await put('.claude/projects/-Users-test-app/abc.jsonl', cl);
  await put('.claude/plugins/x/y.jsonl', cl); // skipped
  const picks = [await root.getDirectoryHandle('.codex'), await root.getDirectoryHandle('.claude'), await root.getDirectoryHandle('.codex')];
  window.showDirectoryPicker = async () => picks.shift();
  navigator.clipboard.writeText = () => Promise.reject(new Error('off')); // only the result message shows
}, { cx: fs.readFileSync(codexFile, 'utf8'), cl: fs.readFileSync(claudeFile, 'utf8') });
for (const label of ['.codex', '.claude', '.codex again']) {
  await page.click('button[data-tool="codex"]');
  await page.waitForFunction(() => !document.querySelector('#toast').hidden);
  console.log(label, '->', await page.textContent('#toast'));
  await page.evaluate(() => { document.querySelector('#toast').hidden = true; });
}
console.log(await page.textContent('#go-note'));
await page.fill('#name', 'Test');
await page.click('#go');
await page.waitForURL('**/wrapped.html', { timeout: 60000 });
const D = await page.evaluate(() => JSON.parse(sessionStorage.getItem('unwrapped-2026')));
console.log('sessions', D.sessionCount, 'harness', D.harness.map(h => h.name).join(', '), 'cards', await page.locator('.card').count());
console.log(errors.join('\n') || 'no errors');
await browser.close();
