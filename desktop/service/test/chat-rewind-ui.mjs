// Going back in a visual chat as in Claude Code: Stop before any answer puts the prompt back in the
// message box, ↑ takes back a stopped prompt, and Edit / Send again under a sent message rewind to it.
// Fake Claude, own home. CHAT_REWIND_SHOTS=<folder> keeps screenshots; ATOLYE_TEST_UI points at another UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/chat-rewind-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home');
await mkdir(path.join(repo, 'workspace'), { recursive: true });
const shots = process.env.CHAT_REWIND_SHOTS;
let step = 0;
const shot = async (page, name) => { if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${String(++step).padStart(2, '0')}-${name}.png`) }); } };

let service, browser;
try {
  service = await createService({ repo, uiDir: process.env.ATOLYE_TEST_UI || path.join(root, 'dist'), mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = (route, data) => fetch(service.origin + '/api' + route, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(response => response.json());
  const chat = await call('/sessions', { agent: 'claude', name: 'Geri sarma', cwd: repo });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await (await browser.newContext({ viewport: { width: 1200, height: 820 } })).newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  const box = page.locator(`[data-composer="${chat.id}"] textarea`);
  const bubbles = page.locator('.agent-row.user .agent-bubble');
  const stop = page.locator(`[data-composer="${chat.id}"] .ac-send.stop`);
  const idle = () => stop.waitFor({ state: 'detached' });
  const say = async text => { await box.fill(text); await box.press('Enter'); await idle(); };
  const texts = () => bubbles.allInnerTexts();
  await box.waitFor();
  await say('echo:Merhaba');
  await page.getByText('Merhaba', { exact: true }).waitFor();

  // Stop before any answer: the prompt leaves the chat and is back in the message box.
  await box.fill('interrupt-me'); await box.press('Enter');
  await stop.click();
  await page.waitForFunction(element => element.value === 'interrupt-me', await box.elementHandle());
  assert.deepEqual(await texts(), ['echo:Merhaba']);
  await shot(page, 'durdurunca-kutuya-dondu');

  // Stopped mid-answer: the note stays, the box offers ↑, and ↑ takes the prompt back.
  await box.fill('interrupt-later'); await box.press('Enter');
  await page.getByText('Yarım yanıt').waitFor();
  await stop.click();
  await page.getByText('Tur durduruldu.').waitFor();
  assert.match(await box.getAttribute('placeholder'), /↑ durdurulan mesajı geri getirir/);
  await shot(page, 'yarida-durdurulunca');
  await box.press('ArrowUp');
  await page.waitForFunction(element => element.value === 'interrupt-later', await box.elementHandle());
  await page.getByText('Yarım yanıt').waitFor({ state: 'detached' });
  assert.deepEqual(await texts(), ['echo:Merhaba']);
  await box.fill('');

  // Edit: the bubble becomes a text box; sending it puts the new text in place of the old.
  await say('echo:İkinci');
  const first = page.locator('.agent-row.user').filter({ hasText: 'echo:Merhaba' });
  await first.hover();
  await shot(page, 'mesaj-dugmeleri');
  await first.getByRole('button', { name: 'Düzenle' }).click();
  const editor = page.locator('.agent-bubble.editing textarea');
  assert.equal(await editor.inputValue(), 'echo:Merhaba');
  await editor.fill('echo:Selam');
  await shot(page, 'duzenleme');
  // Going back past a later message asks first; declining changes nothing and keeps the edit open.
  page.once('dialog', dialog => dialog.dismiss());
  await editor.press('Enter');
  assert.equal(await editor.inputValue(), 'echo:Selam');
  assert.equal(await bubbles.filter({ hasText: 'echo:İkinci' }).count(), 1);
  page.once('dialog', dialog => { assert.match(dialog.message(), /sonraki konuşma silinecek/); void dialog.accept(); });
  await page.locator('.agent-edit-actions').getByRole('button', { name: 'Gönder' }).click();
  await page.getByText('Selam', { exact: true }).waitFor();
  await idle();
  assert.deepEqual(await texts(), ['echo:Selam']);
  assert.equal(await page.getByText('İkinci', { exact: true }).count(), 0);
  await shot(page, 'duzenlendi');

  // Send again on the last message runs it again from there, without asking.
  const only = page.locator('.agent-row.user').filter({ hasText: 'echo:Selam' });
  await only.hover();
  await only.getByRole('button', { name: 'Tekrar gönder' }).click();
  await idle();
  assert.deepEqual(await texts(), ['echo:Selam']);
  assert.equal(await page.getByText('Selam', { exact: true }).count(), 1, 'One answer: the old one left with the message.');
  assert.deepEqual(errors, []);
  console.log('chat-rewind-ui: ok');
} finally { await browser?.close(); await service?.close(); }
