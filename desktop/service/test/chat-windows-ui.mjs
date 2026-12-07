// One chat in a window of its own: dragged out of the list (or by its top bar), or by button, menu and Ctrl+Shift+D. The
// Workshop keeps it only as a row that brings the window, the window holds that chat alone, and closing it puts the chat
// back. Fake Claude Code, a home of its own. CHAT_WINDOWS_SHOTS=<folder> keeps screenshots; ATOLYE_TEST_UI points at
// another UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/chat-windows-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(game, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
const shots = process.env.CHAT_WINDOWS_SHOTS;
let step = 0;
const shot = async (page, name) => { if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${String(++step).padStart(2, '0')}-${name}.png`) }); } };

const events = [];
let service, browser;
try {
  service = await createService({ repo, uiDir: process.env.ATOLYE_TEST_UI || path.join(root, 'dist'), native: event => events.push(event), mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const first = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Birinci', cwd: game });
  const second = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'İkinci', cwd: game });
  const third = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Üçüncü', cwd: game });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1300, height: 820 } });
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  const row = name => page.locator('.side-chat').filter({ hasText: name });
  const shown = name => page.locator('.chat-headline-name').filter({ hasText: name });
  const opened = id => events.filter(event => event.type === 'chat-window' && event.action === 'open' && event.id === id);
  const until = async check => { for (const end = Date.now() + 8000; !(await check()); await page.waitForTimeout(50)) if (Date.now() > end) throw new Error(`Never happened: ${check}`); };
  const settings = async () => (await (await fetch(`${service.origin}/api/bootstrap`, { headers: { Authorization: `Bearer ${service.token}` } })).json()).settings;
  await row('Birinci').click();
  await shown('Birinci').waitFor();

  // A drag's end outside the window opens that chat alone, where it was dropped; the Workshop shows another chat.
  const dragEnd = (selector, clientX, clientY, dropEffect = 'none') => page.locator(selector).evaluate((element, [x, y, effect]) => {
    const dataTransfer = new DataTransfer();
    element.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer, clientX: 100, clientY: 100 }));
    dataTransfer.dropEffect = effect;
    element.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer, clientX: x, clientY: y }));
  }, [clientX, clientY, dropEffect]);
  const rowOf = id => `.side-chat[data-chat-id="${id}"] .side-chat-open`;
  // Let go inside the window nothing opens.
  await dragEnd(rowOf(second.id), 400, 300);
  await page.waitForTimeout(200);
  assert.equal(opened(second.id).length, 0, 'a drag let go inside the window opens nothing');

  await dragEnd(rowOf(first.id), -40, 300);
  await until(() => opened(first.id).length === 1);
  assert.equal(opened(first.id)[0].atCursor, true, 'a dropped chat opens where it was dropped');
  assert.match(opened(first.id)[0].url, new RegExp(`surface=chat&chat=${first.id}&token=`));
  assert.deepEqual((await settings()).chatWindows, [first.id]);
  await page.locator(`.side-chat[data-chat-id="${first.id}"] .side-chat-out`).waitFor();
  await until(async () => (await page.locator('.chat-headline-name').textContent()) !== 'Birinci');
  await shot(page, 'liste-ve-kalan-sohbet');

  // The chat's own window: that chat and its controls; no list and no other chats.
  const solo = await context.newPage();
  solo.setDefaultTimeout(10000); solo.on('pageerror', error => errors.push(error.message));
  await solo.setViewportSize({ width: 820, height: 760 });
  await solo.goto(opened(first.id)[0].url);
  await solo.locator('.chats-surface.solo .chat-pane.primary').waitFor();
  assert.equal(await solo.locator('.chat-headline-name').textContent(), 'Birinci');
  assert.equal(await solo.locator('.chat-sidebar').count(), 0);
  assert.equal(await solo.locator('.chats-header').count(), 0);
  await until(() => events.some(event => event.type === 'window' && event.action === 'title' && event.window === `chat-${first.id}` && event.value === 'Birinci'));
  await until(() => events.some(event => event.type === 'window' && event.action === 'zoom' && event.window === `chat-${first.id}`));
  await shot(solo, 'kendi-penceresi');

  // Picking another chat in the Workshop leaves the window alone, and it works: a message gets its answer.
  await row('Üçüncü').click();
  await shown('Üçüncü').waitFor();
  await solo.waitForTimeout(200);
  assert.equal(await solo.locator('.chat-headline-name').textContent(), 'Birinci');
  await solo.locator('.chat-pane.primary textarea').first().fill('echo:penceremde çalışıyorum');
  await solo.locator('.chat-pane.primary textarea').first().press('Enter');
  await solo.locator('.agent-markdown').filter({ hasText: 'penceremde çalışıyorum' }).waitFor();
  assert.equal((await settings()).selectedId, third.id, 'working in the window does not change the picked chat');

  // A rename reaches the window's title.
  await fetch(`${service.origin}/api/sessions/${first.id}`, { method: 'PATCH', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Birinci yeni' }) });
  await until(() => events.some(event => event.type === 'window' && event.action === 'title' && event.value === 'Birinci yeni'));

  // Its row brings the window and does not show the chat in the Workshop too.
  events.length = 0;
  await row('Birinci yeni').click();
  await until(() => events.some(event => event.type === 'window' && event.action === 'show' && event.window === `chat-${first.id}`));
  await page.waitForTimeout(150);
  await shown('Üçüncü').waitFor();
  assert.equal((await settings()).selectedId, third.id);
  // So does a request from anywhere else, such as a toast.
  events.length = 0;
  await fetch(`${service.origin}/api/sessions/${first.id}/focus`, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: '{}' });
  assert.ok(events.some(event => event.type === 'window' && event.action === 'show' && event.window === `chat-${first.id}`));

  // Closing the window puts the chat back in the Workshop, still open.
  service.nativeMessage({ type: 'chat-window-closed', id: first.id });
  await page.locator(`.side-chat[data-chat-id="${first.id}"] .side-chat-out`).waitFor({ state: 'detached' });
  await row('Birinci yeni').click();
  await shown('Birinci yeni').waitFor();
  assert.equal(service.sessions.items.get(first.id).open, true);
  await solo.close();

  // The top bar's button, then the same chat by its top bar: already out, it only comes forward.
  events.length = 0;
  await page.getByRole('button', { name: 'Bu sohbeti kendi penceresinde aç' }).click();
  await until(() => opened(first.id).length === 1);
  assert.equal(opened(first.id)[0].atCursor, false);
  await until(async () => (await page.locator('.chat-headline-name').textContent()) !== 'Birinci yeni');

  // Bringing it back from the window (Ctrl+Shift+D) closes the window and shows the chat in the Workshop.
  const again = await context.newPage();
  again.setDefaultTimeout(10000); again.on('pageerror', error => errors.push(error.message));
  await again.goto(opened(first.id)[0].url);
  await again.locator('.chats-surface.solo .chat-pane.primary').waitFor();
  events.length = 0;
  await again.keyboard.press('Control+Shift+D');
  await until(() => events.some(event => event.type === 'chat-window' && event.action === 'close' && event.id === first.id));
  await shown('Birinci yeni').waitFor();
  assert.deepEqual((await settings()).chatWindows, []);
  await again.close();

  // Ctrl+Shift+D opens the chat in view; the list's menu opens another.
  events.length = 0;
  await page.keyboard.press('Control+Shift+D');
  await until(() => opened(first.id).length === 1);
  await row('İkinci').click({ button: 'right' });
  await row('İkinci').getByRole('menuitem', { name: 'Kendi penceresinde aç' }).click();
  await until(() => opened(second.id).length === 1);
  assert.deepEqual((await settings()).chatWindows, [first.id, second.id]);
  await shot(page, 'iki-pencere');

  // The other all-together window is still only a setting, and the top bar no longer offers it.
  assert.equal(await page.getByRole('button', { name: 'Sohbetleri ayrı pencereye taşı' }).count(), 0);

  // Closing a chat from its window closes the window; so does deleting it.
  events.length = 0;
  await fetch(`${service.origin}/api/sessions/${first.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${service.token}` } });
  await until(() => events.some(event => event.type === 'chat-window' && event.action === 'close' && event.id === first.id));
  await fetch(`${service.origin}/api/sessions/${second.id}/delete`, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: '{}' });
  await until(() => events.some(event => event.type === 'chat-window' && event.action === 'close' && event.id === second.id));
  await until(async () => (await settings()).chatWindows.length === 0);
  assert.deepEqual(errors, []);
  console.log('Chat windows UI passed.');
} finally {
  await browser?.close();
  await service?.close();
}
