// Emojiler: the left bar opens the emoji sets; a set shows its emojis as a grid; an emoji's colour
// and picture change and reset; a new emoji is added; and a chat reply shows the set's pictures in
// place of its emojis (not inside code), while copying still gives the ordinary emojis. Run after a UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
const shots = process.env.ATOLYE_EVIDENCE_DIR ? path.resolve(process.env.ATOLYE_EVIDENCE_DIR) : null;
if (shots) await mkdir(shots, { recursive: true });
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/emoji-ui-'));
const repo = path.join(base, 'repo');
await cp(path.join(root, 'workspace', 'emoji'), path.join(repo, 'workspace', 'emoji'), { recursive: true });
// The steps below edit the Atölye set, so it is the active one here.
await writeFile(path.join(repo, 'workspace/emoji/emoji.json'), JSON.stringify({ active: 'atolye' }));
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [] }));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
const service = await createService({ repo, uiDir, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
const call = (pathname, body) => fetch(`${service.origin}/api${pathname}`, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(response => response.json());
const setJson = () => readFile(path.join(repo, 'workspace/emoji/atolye/set.json'), 'utf8').then(JSON.parse);
const until = async (check, timeout = 8000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await new Promise(resolve => setTimeout(resolve, 50)); } };
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 3 20 6v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6Z" fill="#000"/></svg>';

let browser, page, chats;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  page = await browser.newPage({ viewport: { width: 1320, height: 860 } });
  await page.goto(service.urls.workspace);
  await page.locator('.ws-row[href="#/emojiler"]').click();
  const tile = page.locator('.em-tile[href="#/emojiler/atolye"]');
  await tile.waitFor();
  assert.match(await tile.textContent(), /Atölye.*43 emoji.*Aktif/);
  assert.equal(await page.locator('.ws-row[href="#/emojiler"]').getAttribute('aria-current'), 'page');
  if (shots) await page.screenshot({ path: path.join(shots, 'emojiler-1-setler.png') });

  await tile.click();
  await page.locator('.em-cell').first().waitFor();
  assert.equal(await page.locator('.em-cell').count(), 43);

  // The tinted picture is a mask loaded from the file server: it draws a shape, not a blank or a full square.
  const art = page.locator('.em-cell').first().locator('.em-art');
  const clip = await art.boundingBox(), shot = () => page.screenshot({ clip });
  const drawn = await shot();
  await art.evaluate(node => { node.style.visibility = 'hidden' });
  const blank = await shot();
  const mask = await art.evaluate(node => { const value = node.style.getPropertyValue('--emoji-mask'); node.style.visibility = ''; node.style.setProperty('--emoji-mask', 'none'); return value });
  const square = await shot();
  await art.evaluate((node, value) => { node.style.setProperty('--emoji-mask', value) }, mask);
  assert.ok(!drawn.equals(blank) && !drawn.equals(square), 'the emoji mask loads');
  if (shots) await page.screenshot({ path: path.join(shots, 'emojiler-2-atolye-seti.png') });

  // One emoji: colour, new picture, reset.
  await page.locator('.em-cell', { hasText: '✅' }).click();
  const dialog = page.locator('.em-dialog');
  await dialog.waitFor();
  await dialog.locator('.em-colors button', { hasText: 'Kırmızı' }).click();
  await until(async () => (await setJson()).emojis['✅'].color === 'red');
  if (shots) await page.screenshot({ path: path.join(shots, 'emojiler-3-emoji.png') });
  await dialog.locator('input[type=file]').setInputFiles({ name: 'tamam.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
  await until(async () => (await setJson()).originals?.['✅']?.file === 'yapildi.svg');
  assert.match((await setJson()).emojis['✅'].file, /^tamam-[0-9a-f]{6}\.svg$/);
  await dialog.locator('button', { hasText: 'Aslına döndür' }).click();
  await until(async () => { const value = await setJson(); return value.emojis['✅'].file === 'yapildi.svg' && !value.originals; });
  await dialog.locator('.desk-icon[aria-label="Kapat"]').click();

  // A new emoji.
  await page.locator('.pt-tool', { hasText: 'Emoji ekle' }).click();
  const add = page.locator('.em-dialog');
  await add.locator('.em-emoji-input').fill('🛡️');
  await add.locator('input[type=file]').setInputFiles({ name: 'kalkan.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
  await add.locator('.em-colors button', { hasText: 'Mavi' }).click();
  await add.locator('button.desk-primary').click();
  await until(async () => (await page.locator('.em-cell').count()) === 44);
  assert.equal((await setJson()).emojis['🛡'].color, 'blue');

  // A chat reply: the set's pictures replace the emojis, not inside code; 🐽 has no picture.
  const chat = await call('/sessions', { agent: 'claude', name: 'Emoji', cwd: repo });
  await call(`/gui/${chat.id}/send`, { text: 'echo:## 📌 Konu\n\n✅ Yapıldı, 🛡️ korundu, 🐽 kaldı ve `⏳ kod` aynen kalır.\n\n⚠️ Dikkat' });
  chats = await browser.newPage({ viewport: { width: 900, height: 700 } });
  // Chats open beside the Work net.
  await chats.goto(`${service.urls.workspace}#/calisma-agi`);
  await call(`/sessions/${chat.id}/focus`, {});
  const reply = chats.locator('.agent-row.assistant .agent-markdown').last();
  await reply.locator('.app-emoji').nth(3).waitFor();
  assert.deepEqual(await reply.locator('.app-emoji').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label'))), ['📌', '✅', '🛡️', '⚠️']);
  assert.equal(await reply.locator('code .app-emoji').count(), 0);
  const copied = await reply.evaluate(node => { const range = document.createRange(); range.selectNodeContents(node); const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range); return selection.toString(); });
  assert.match(copied, /📌 Konu\s+✅ Yapıldı, 🛡️ korundu, 🐽 kaldı ve ⏳ kod aynen kalır\.\s+⚠️ Dikkat/);
  if (shots) await chats.screenshot({ path: path.join(shots, 'emojiler-4-sohbet.png') });

  // Turning sets off shows ordinary emojis in the open chat.
  await call('/emoji/active', { id: null });
  await until(async () => (await reply.locator('.app-emoji').count()) === 0);
  console.log('emoji UI: ok');
} catch (error) {
  if (shots && page) await page.screenshot({ path: path.join(shots, 'emojiler-failed.png') });
  if (shots && chats) { await chats.screenshot({ path: path.join(shots, 'emojiler-failed-sohbet.png') }); console.error((await chats.locator('.agent-row.assistant').last().innerHTML().catch(() => '')).slice(0, 3000)); }
  throw error;
} finally {
  await browser?.close();
  await service.close();
  await rm(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}
