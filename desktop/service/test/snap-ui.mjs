// Screenshot destination in a real browser: Ctrl+Shift+S outside a message box asks where the image goes,
// with the last used chat suggested; Enter sends the request there; a request starts a new chat at once while
// the user stays on their screen; a copied image is offered. Run after a UI build (npm run build, or ATOLYE_UI_DIR).
// The screen capture, clipboard and chats are fakes; no AI is called.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, mkdir, writeFile, cp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4b40000000049454e44ae426082', 'hex');
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/snap-ui-'));
for (const dir of ['workspace', 'inbox']) await mkdir(path.join(repo, dir), { recursive: true });
const gameFolder = path.join(repo, 'oyunlar/kasaba');
await mkdir(gameFolder, { recursive: true });
await mkdir(path.join(repo, 'workspace/kasaba'), { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'kasaba', kind: 'project', title: 'Kasaba Oyunu', folder: 'kasaba', status: 'active', project: { path: gameFolder, kind: 'unity' } }] }));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });

class FakeKeys extends EventEmitter {
  constructor() { super(); this.state = { hotkey: true, clipboard: true }; }
  start() {} stop() {} hotkey() {}
  async saveClipboard(file) { await writeFile(file, PNG); return file; }
}
const keys = new FakeKeys();
let shots = 0;
const here = path.dirname(fileURLToPath(import.meta.url));
const scratchDir = path.join(repo, 'projesiz');
await mkdir(scratchDir, { recursive: true });
const service = await createService({ repo, uiDir, scratchDir, screenKeys: keys, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }),
  regionCapture: async () => { const file = path.join(repo, 'inbox', `alan-${++shots}.png`); await writeFile(file, PNG); return { path: file, name: path.basename(file) }; } });
const writes = {};
for (const agent of ['claude', 'codex']) {
  const session = service.sessions.make({ id: agent, name: agent === 'claude' ? 'Arayüz sohbeti' : 'Başka sohbet', agent, cwd: agent === 'codex' ? gameFolder : repo, status: 'running', open: true, pinned: false, cols: 90, rows: 32, createdAt: new Date().toISOString() });
  service.sessions.items.set(agent, session); await service.sessions.hydrate(session);
  writes[agent] = []; session.process = { write: data => writes[agent].push(data), resize() {}, kill() {}, onExit: () => ({ dispose() {} }) };
}
const freeChat = service.sessions.make({ id: 'free', name: 'Projesiz sohbet', agent: 'claude', cwd: scratchDir, status: 'running', open: true, pinned: false, cols: 90, rows: 32, createdAt: new Date(Date.now() - 60000).toISOString() });
service.sessions.items.set('free', freeChat); await service.sessions.hydrate(freeChat);
freeChat.process = { write() {}, resize() {}, kill() {}, onExit: () => ({ dispose() {} }) };

let browser;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => { errors.push(error.message); if (process.env.SNAP_DEBUG) console.log(error.stack) });
  // The user last typed in the second chat.
  await page.addInitScript(() => localStorage.setItem('atolye.snap.lastChat', 'codex'));
  // From Ultra Takip: sending never moves the user to the Chats screen (user, 2026-11-25).
  await page.goto(`${service.urls.workspace}#/ultra-takip`);
  await page.locator('.desktop-root').waitFor();

  await page.keyboard.press('Control+Shift+S');
  let picker = page.getByRole('dialog', { name: 'Ekran görüntüsü nereye gitsin?' });
  await picker.locator('.snap-picker-shot img').waitFor();
  assert.equal(await picker.getByRole('radio', { checked: true }).innerText().then(text => text.includes('Başka sohbet')), true, 'the last used chat is suggested');
  // One list, the last used first, each chat naming its project; the filters narrow it and what they hide gets nothing.
  const filters = picker.getByRole('group', { name: 'Projeye göre süz' });
  await filters.getByRole('button', { name: /Kasaba Oyunu/ }).waitFor();
  assert.equal(await picker.getByRole('radio').count(), 3, 'every open chat is in one list');
  assert.match(await picker.getByRole('radio').first().innerText(), /Başka sohbet[\s\S]*Kasaba Oyunu/, 'the last used chat leads and names its project');
  assert.match(await filters.getByRole('button').last().innerText(), /Projesiz/, 'chats without a project have their own filter, last');
  await filters.getByRole('button', { name: /Projesiz/ }).click();
  assert.equal(await picker.getByRole('radio').count(), 1);
  assert.match(await picker.getByRole('radio', { checked: true }).innerText(), /Projesiz sohbet/, 'the filter leaves its own chat chosen');
  await filters.getByRole('button', { name: /Tümü/ }).click();
  assert.match(await picker.getByRole('radio', { checked: true }).innerText(), /Başka sohbet/, 'the whole list brings the choice back');
  const searchBox = picker.getByLabel('Sohbetlerde ara');
  await searchBox.fill('arayüz');
  assert.match(await picker.getByRole('radio', { checked: true }).innerText(), /Arayüz sohbeti/, 'a search finds a chat by name');
  await searchBox.fill('kasaba');
  assert.match(await picker.getByRole('radio', { checked: true }).innerText(), /Başka sohbet/, 'and by project');
  await searchBox.fill('hiçbiri');
  assert.equal(await picker.getByText('Sohbet bulunamadı').count(), 1);
  assert.ok(await picker.getByRole('button', { name: /^Gönder/ }).isDisabled(), 'nothing goes to a chat that is not shown');
  await searchBox.fill('');
  assert.ok(await picker.getByRole('button', { name: /^Gönder/ }).isEnabled(), 'the image can go without a request');
  await picker.getByLabel('Ne yapılsın?').fill('Bunu düzelt');
  await page.keyboard.press('Enter');
  await picker.waitFor({ state: 'detached' });
  const deadline = Date.now() + 5000;
  while (!writes.codex.join('').includes('alan-1.png') && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
  assert.ok(writes.codex.join('').includes('alan-1.png') && writes.codex.join('').includes('Bunu düzelt'), 'the request and the path went into the chosen chat');
  assert.ok(!writes.claude.join('').includes('alan-1.png'), 'and nowhere else');
  const sentNote = page.locator('.screen-snap-note', { hasText: 'Başka sohbet' });
  await sentNote.waitFor();
  await new Promise(resolve => setTimeout(resolve, 400));
  assert.ok(page.url().endsWith('#/ultra-takip'), 'sending to an open chat leaves the user on Ultra Takip');
  assert.equal(await sentNote.getByRole('button', { name: 'Sohbete git' }).count(), 1, 'the note offers to go to the chat');

  // A new chat with a request, sent at once while the user stays where they were.
  const before = new Set(service.sessions.items.keys());
  const selected = (await (await fetch(`${service.origin}/api/bootstrap`, { headers: { Authorization: `Bearer ${service.token}` } })).json()).selectedId;
  await page.keyboard.press('Control+Shift+S');
  picker = page.getByRole('dialog', { name: 'Ekran görüntüsü nereye gitsin?' });
  await picker.locator('.snap-picker-shot img').waitFor();
  await picker.getByLabel('Ne yapılsın?').fill('Bu düğmeyi büyüt');
  await picker.getByRole('tab', { name: /Yeni sohbet/ }).click();
  await picker.getByRole('button', { name: /Claude/ }).click();
  await picker.getByRole('button', { name: 'Opus 8.8' }).click();
  await picker.getByRole('button', { name: 'İzinleri atla' }).click();
  assert.equal(await picker.getByRole('switch').count(), 0, 'no remembered "go to the chat" switch');
  await picker.getByRole('button', { name: /Başlat ve gönder/ }).click();
  await picker.waitFor({ state: 'detached' });
  const created = [...service.sessions.items.values()].find(item => !before.has(item.id));
  assert.ok(created, 'a new chat was opened');
  assert.ok(created.model && created.model !== 'auto', 'on the chosen model');
  assert.ok(created.bypass && created.permissionMode === 'bypassPermissions', 'with the chosen permission mode');
  const end = Date.now() + 8000;
  const sent = async () => JSON.stringify((await (await fetch(`${service.origin}/api/gui/${created.id}`, { headers: { Authorization: `Bearer ${service.token}` } })).json()).messages || []);
  while (!(await sent()).includes('Bu düğmeyi büyüt') && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok((await sent()).includes('Bu düğmeyi büyüt') && (await sent()).includes('alan-2.png'), 'the request and the image started the chat');
  assert.equal((await (await fetch(`${service.origin}/api/bootstrap`, { headers: { Authorization: `Bearer ${service.token}` } })).json()).selectedId, selected, 'and not shown');
  assert.ok(page.url().endsWith('#/ultra-takip'), 'a new chat started from here does not move the user either');
  // Only the note's "Go to chat" opens the Chats screen, on that chat.
  await page.locator('.screen-snap-note').getByRole('button', { name: 'Sohbete git' }).click();
  await page.waitForFunction(() => location.hash.startsWith('#/sohbetler'));
  const shownEnd = Date.now() + 5000;
  while ((await (await fetch(`${service.origin}/api/bootstrap`, { headers: { Authorization: `Bearer ${service.token}` } })).json()).selectedId !== created.id && Date.now() < shownEnd) await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal((await (await fetch(`${service.origin}/api/bootstrap`, { headers: { Authorization: `Bearer ${service.token}` } })).json()).selectedId, created.id, 'Go to chat shows that chat');

  // A copied image is offered while the window has focus.
  keys.emit('clipboard', { seq: 42 });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const offer = page.locator('.clipboard-offer');
  if (await page.evaluate(() => document.hasFocus())) {
    await offer.getByRole('button', { name: 'Sohbete ekle' }).click();
    await page.getByRole('dialog', { name: 'Ekran görüntüsü nereye gitsin?' }).locator('.snap-picker-shot img').waitFor();
  }
  // A visual chat: the image waits in its message box and can be marked up there.
  const gui = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Görsel sohbet', cwd: repo });
  const image = path.join(repo, 'inbox', 'gorsel.png'); await writeFile(image, PNG);
  await fetch(`${service.origin}/api/settings`, { method: "POST", headers: { Authorization: `Bearer ${service.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ chatsDocked: false }) });
  await page.goto(`${service.urls.chats}`);
  await fetch(`${service.origin}/api/sessions/${gui.id}/attach`, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ paths: [image] }) });
  // Sent before the chat is shown: it waits until the message box opens.
  await page.locator('.chat-tabs-row').getByText('Görsel sohbet').click();
  await page.locator('.ac-attachment.image img').waitFor();
  await page.locator('.ac-attachment .ac-mark').click();
  const marker = page.getByRole('dialog', { name: 'Ekran görüntüsünü işaretle' });
  await marker.locator('.annotator-frame svg').waitFor();
  await marker.getByRole('button', { name: /Bitti/ }).click();
  await marker.waitFor({ state: 'detached' });
  assert.match(await page.locator('.ac-attachment').getAttribute('title'), /isaretli/, 'the marked copy took its place');
  assert.deepEqual(errors, []);
  console.log('Screenshot destination UI checks passed.');
} catch (error) {
  console.error(error); process.exitCode = 1;
} finally {
  await browser?.close();
  await service.close();
}
