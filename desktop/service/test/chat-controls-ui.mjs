// A visual chat used the way Claude Code is: Esc stops, Ctrl+O changes the view, ↑ brings back sent
// messages, @ offers files, Ctrl+F finds, the name above renames, and the rewind menu takes a message's
// file changes back. Fake Claude Code, a home of its own. CHAT_CONTROLS_SHOTS=<folder> keeps screenshots;
// ATOLYE_TEST_UI points at another UI build.
import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { access, mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

// Chats are picked from the side list (the tab row became the open chat's strip, 2026-11-03); a narrow window opens the list first.
const openSideChat = async (page, id) => { const row = page.locator(`.side-chat[data-chat-id="${id}"] .side-chat-open`); await page.locator('.chat-headline').waitFor(); if (!await row.isVisible()) await page.locator('.side-reopen').click(); await row.click(); };

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/chat-controls-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(game, 'Assets'), { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
await writeFile(path.join(game, 'Assets/HeroController.cs'), 'class HeroController {}');
const exists = file => access(file).then(() => true, () => false);
const shots = process.env.CHAT_CONTROLS_SHOTS;
let step = 0;
const shot = async (page, name) => { if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${String(++step).padStart(2, '0')}-${name}.png`) }); } };

let service, browser;
try {
  service = await createService({ repo, uiDir: process.env.ATOLYE_TEST_UI || path.join(root, 'dist'), mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const chat = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Zıplama', cwd: game });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 860 } })).newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  const box = page.locator('.ac-input-row textarea');
  const send = async (text, answer) => { await box.fill(text); await box.press('Enter'); await page.locator('.agent-markdown').filter({ hasText: answer }).waitFor() };
  await send('write-file:yeni.txt', 'Dosyayı yazdım');
  await send('read-two', 'Zıplama kodunu buldum');
  assert.ok(await exists(path.join(game, 'yeni.txt')));

  // Normal: the two steps fold into one line; Ctrl+O goes to Thinking, then Verbose opens every step.
  await page.locator('.agent-tool-group').filter({ hasText: '2 adım' }).waitFor();
  await box.press('Control+o');
  await page.locator('.agent-flash').filter({ hasText: 'Görünüm: Düşünme' }).waitFor();
  await box.press('Control+o');
  await page.locator('.agent-flash').filter({ hasText: 'Görünüm: Ayrıntılı' }).waitFor();
  assert.equal(await page.locator('.agent-tool-group').count(), 0);
  assert.ok(await page.locator('.agent-tool-details').count() >= 2, 'every step is open');
  await shot(page, 'ayrintili-gorunum');
  await box.press('Control+o');

  // ↑ brings back what was sent, newest first; ↓ returns to the empty box.
  await box.fill(''); await box.press('ArrowUp');
  assert.equal(await box.inputValue(), 'read-two');
  await box.press('ArrowUp');
  assert.equal(await box.inputValue(), 'write-file:yeni.txt');
  await box.press('ArrowDown'); await box.press('ArrowDown');
  assert.equal(await box.inputValue(), '');

  // @ offers the chat folder's files; Enter puts the path in.
  await box.pressSequentially('şuna bak @Hero');
  await page.locator('.ac-mention').getByRole('option', { name: /HeroController\.cs/ }).waitFor();
  await shot(page, 'at-dosya');
  await box.press('Enter');
  assert.equal(await box.inputValue(), 'şuna bak @Assets/HeroController.cs ');
  await box.fill('');

  // Ctrl+F finds in the conversation.
  await box.press('Control+f');
  await page.getByRole('textbox', { name: 'Bu sohbette ara' }).fill('zıplama');
  await page.locator('.agent-find-count').filter({ hasText: /^1\/1$/ }).waitFor();
  await shot(page, 'arama');
  await page.getByRole('textbox', { name: 'Bu sohbette ara' }).press('Escape');
  assert.equal(await page.locator('.agent-find').count(), 0);

  // The chat menu above the chat renames it in place.
  await page.locator('.chat-title-caret').click();
  await page.locator('.chat-title-menu').getByRole('menuitem', { name: 'Sohbeti yeniden adlandır' }).click();
  await page.locator('.chat-title-input').fill('Zıplama kodu');
  await page.locator('.chat-title-input').press('Enter');
  await page.locator('.chat-headline-name').filter({ hasText: 'Zıplama kodu' }).waitFor();
  assert.equal(service.sessions.get(chat.id).name, 'Zıplama kodu');

  // Rewind from a message: the preview counts its file, "Restore code" takes it back and keeps the chat.
  const first = page.locator('.agent-row.user').filter({ hasText: 'write-file:yeni.txt' });
  await first.hover();
  await first.getByRole('button', { name: 'Geri sar' }).click();
  await page.locator('.agent-rewind-files').filter({ hasText: '1 dosya bu mesajdan önceki hâline döner' }).waitFor();
  await shot(page, 'geri-sar');
  await page.locator('.agent-rewind-actions').getByRole('button', { name: /Yalnız kodu geri al/ }).click();
  await page.locator('.agent-flash').filter({ hasText: 'dosya geri alındı' }).waitFor();
  assert.equal(await exists(path.join(game, 'yeni.txt')), false);
  assert.equal(await page.locator('.agent-row.user').count(), 2, 'the conversation stays');

  // Esc twice in the empty box opens the list of messages to go back to; Esc closes it.
  await box.focus(); await box.press('Escape'); await box.press('Escape');
  await page.locator('.agent-rewind-list').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.agent-rewind').waitFor({ state: 'detached' });

  // Esc stops the agent while it works.
  await box.fill('interrupt-me'); await box.press('Enter');
  await page.locator('.ac-send.stop').waitFor();
  // The counter belongs to the running turn, including when opened in another view.
  const running = service.sessions.gui.chat(service.sessions.get(chat.id));
  running.turnStarted = Date.now() - 125000;
  service.sessions.gui.emitState(service.sessions.get(chat.id), running);
  const seconds = async () => {
    const match = /· (\d+):(\d+)/.exec(await page.locator('.agent-working').innerText());
    return match ? Number(match[1]) * 60 + Number(match[2]) : -1;
  };
  await expect.poll(seconds).toBeGreaterThanOrEqual(125);
  await page.reload();
  await expect.poll(seconds).toBeGreaterThanOrEqual(125);
  // UI-only updates also work while the existing service keeps active agents alive.
  running.messages.findLast(message => message.role === 'user').at = new Date(running.turnStarted).toISOString();
  const stateRoute = `**/api/gui/${chat.id}`;
  await page.route(stateRoute, async route => {
    const response = await route.fetch();
    const state = await response.json(); delete state.turnStarted;
    await route.fulfill({ response, json: state });
  });
  await page.reload();
  await expect.poll(seconds).toBeGreaterThanOrEqual(125);
  await page.unroute(stateRoute);
  const other = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Diğer sohbet', cwd: game, focus: false });
  await openSideChat(page, other.id);
  await page.locator('.agent-empty').waitFor();
  await openSideChat(page, chat.id);
  await expect.poll(seconds).toBeGreaterThanOrEqual(125);
  // A new start must also replace the counter without a working=false render in between.
  running.turnStarted = Date.now();
  service.sessions.gui.emitState(service.sessions.get(chat.id), running);
  await expect.poll(seconds).toBeLessThan(5);
  await box.press('Escape');
  await page.locator('.ac-send.stop').waitFor({ state: 'detached' });
  await box.fill('interrupt-me'); await box.press('Enter');
  await page.locator('.ac-send.stop').waitFor();
  assert.ok(await seconds() < 5, 'A real new turn starts its own counter.');
  await box.press('Escape');
  await page.locator('.ac-send.stop').waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  console.log('Chat controls UI passed.');
} finally {
  await browser?.close();
  await service?.close();
}
