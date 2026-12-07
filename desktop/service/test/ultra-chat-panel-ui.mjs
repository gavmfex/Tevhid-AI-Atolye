// The chat panel on Ultra Takip (2026-11-20, the user's correction of workspace/maketler/atolye/ultra-sohbet-paneli.html:
// no chat list here) in a real browser, with an isolated service and a fake Claude (no AI is called). A chat's circle
// on the map opens that chat big beside the view, as Beyin's node does: a real chat that
// sends. "Sola al / Sağa al" moves it and is kept in the settings; "Küçült" makes it a small window, "Büyüt" brings it
// back; Beyin's node opens Beyin's chat in the same panel. "Yeni sohbet" on the top bar opens the new-chat screen in
// that panel; the chat it starts is followed and opens big there. Run after a UI build (npm run build).
// ATOLYE_SHOTS=<folder> saves ultra-acilis-harita.png, harita-dugum-sag.png, harita-dugum-sol.png, yeni-sohbet-ekrani.png,
// yeni-sohbet-acildi.png and yeni-sohbet-haritada.png.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { sleep } from '../util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache', 'ultra-chat-panel-ui-'));
const shots = process.env.ATOLYE_SHOTS ? path.resolve(process.env.ATOLYE_SHOTS) : null;
if (shots) await mkdir(shots, { recursive: true });
const shot = async (page, name) => { if (shots) { await page.waitForTimeout(500); await page.screenshot({ path: path.join(shots, name) }); } };
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), kasaba = path.join(base, 'kasaba');
for (const dir of [path.join(repo, 'workspace'), path.join(repo, 'beyin'), kasaba]) await mkdir(dir, { recursive: true });
const card = (id, title, folder) => ({ id, title, folder: id, category: 'Proje', status: 'active', created: '2026-11-01', updated: '2026-11-01', steps: [], project: { kind: 'game', path: folder } });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [card('proje-kasaba', 'Örnek Oyun', kasaba)] }));
const scriptFile = path.join(base, 'script.json');
await writeFile(scriptFile, JSON.stringify({ 'Manav binasının son durumunu kısaca göster.': { say: 'Manav için optimizasyon ve görünüm önerileri hazır.' } }));
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
// The fake Claude finishes messages containing "read-two" without a permission prompt.
const beyinPicture = path.join(repo, 'beyin-read-two.png');
await writeFile(beyinPicture, Buffer.from(png, 'base64'));
process.env.FAKE_CLAUDE_SCRIPT = scriptFile;

let service, browser;
try {
  service = await createService({ repo, uiDir: path.join(root, 'dist'), mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = async (method, url, data) => {
    const response = await fetch(`${service.origin}/api${url}`, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
    const value = await response.json();
    assert.equal(response.ok, true, `${url}: ${response.status} ${value.error || ''}`);
    return value;
  };
  const until = async (check, timeout = 10000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(60); } };
  const live = id => service.sessions.items.get(id);
  const make = (name, cwd) => service.sessions.create({ agent: 'claude', view: 'gui', name, cwd });
  const beyin = await make('Beyin', repo);
  const manav = await make('Manav binası optimizasyon ve görünüm önerileri', kasaba);
  const meyve = await make('Manav meyveleri hızlı yol', kasaba);
  Object.assign(live(meyve.id), { open: true, status: 'running', activity: 'working', hasConversation: true, runModel: 'claude-opus-5-5', lastInputAt: new Date(Date.now() - 4 * 60000).toISOString() });
  service.sessions.changed(live(meyve.id));
  await call('PATCH', `/sessions/${beyin.id}`, { conductor: true });
  await call('POST', '/settings', { colorScheme: 'dark', ultra: { chats: [manav.id, meyve.id], view: 'masa', desk: true, beyinChat: false } }); // a stored Masa (removed 2026-11-23) opens the map
  const saved = async () => (await call('GET', '/bootstrap')).settings.ultra;
  assert.equal((await saved()).chatSide, 'right');

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  await page.goto(`${service.urls.workspace}#/ultra-takip`);

  // The map: no chat list; a chat's circle opens the chat big on the right, a real chat that sends.
  const node = id => page.locator(`.ut-world .ut-node[data-chat-id="${id}"]`);
  await node(manav.id).waitFor();
  await node(meyve.id).locator('.ut-agent-badge[title="Claude Opus"]').waitFor();
  await page.locator('.ut-summary .ut-sum-text small').filter({ hasText: /^Opus$/ }).waitFor();
  assert.equal(await page.locator('.ut-screen').getAttribute('data-view'), 'free');
  assert.equal(await page.locator('.mc-desk').count(), 0, 'no Masa');
  assert.deepEqual(await page.locator('.ut-seg button').allInnerTexts(), ['Harita', 'İşler'], 'the map and İşler only (2026-11-25)');
  assert.equal(await page.locator('.ut-screen .chat-sidebar').count(), 0, 'no chat list on Ultra Takip');
  await shot(page, 'ultra-acilis-harita.png');
  await page.waitForTimeout(400);
  const big = page.locator('#ultra-chat-side');
  const beforeDrop = (await call('GET', '/bootstrap')).selectedId;
  const mapUrl = page.url();
  const manavNode = node(manav.id);
  const sent = card => card.getByRole('status').getByText('Gönderildi', { exact: true });
  // Explorer drops into the Workshop window arrive as browser files, without paths.
  const accepted = await manavNode.locator('.ut-hub').evaluate((element, png) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(png), char => char.charCodeAt(0))], 'manav-read-two.png', { type: 'image/png' }));
    const over = element.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data }));
    const drop = element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
    return !over && !drop;
  }, png);
  assert.equal(accepted, true, 'the card accepts the image drop');
  await sent(manavNode).waitFor();
  assert.equal(await node(meyve.id).getByText('Gönderildi', { exact: true }).count(), 0);
  assert.equal(page.url(), mapUrl);
  assert.equal(await big.count(), 0, 'the drop leaves the panel closed');
  assert.equal((await call('GET', '/bootstrap')).selectedId, beforeDrop);
  const manavMessages = (await call('GET', `/gui/${manav.id}`)).messages;
  assert.equal(manavMessages.filter(message => message.role === 'user' && message.text.includes('manav-read-two-')).length, 1);
  await sent(manavNode).waitFor({ state: 'detached' });
  await until(async () => !(await call('GET', `/gui/${manav.id}`)).working);

  await manavNode.locator('.ut-hub').click();
  await big.waitFor();
  assert.equal(await big.getAttribute('data-chat'), manav.id);
  assert.equal(await page.locator('.ut-panel, #ultra-chat-mini').count(), 0, 'straight to the big panel');
  const xOf = async locator => (await locator.boundingBox()).x;
  assert.ok(await xOf(big) > await xOf(page.locator('.ut-overview')), 'on the right of the map');
  // A path dragged inside the Workshop can go to Beyin while a different chat stays open.
  const beyinNode = page.locator('.ut-world [data-team-id="b:beyin"]');
  await beyinNode.locator('.ut-hub').evaluate((element, file) => {
    const data = new DataTransfer();
    data.setData('application/x-atolye-paths', JSON.stringify([file]));
    element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
  }, beyinPicture);
  await sent(beyinNode).waitFor();
  const beyinMessages = (await call('GET', `/gui/${beyin.id}`)).messages;
  assert.equal(beyinMessages.filter(message => message.role === 'user' && message.text.includes('beyin-read-two.png')).length, 1);
  assert.equal(await big.getAttribute('data-chat'), manav.id, 'the already open chat stays open');
  assert.equal(page.url(), mapUrl);
  const box = big.locator('textarea');
  await box.fill('Manav binasının son durumunu kısaca göster.'); await box.press('Enter');
  await big.locator('.agent-markdown', { hasText: 'Manav için optimizasyon' }).waitFor();
  await until(async () => !(await call('GET', `/gui/${manav.id}`)).working);
  await shot(page, 'harita-dugum-sag.png');

  // Sola al: the panel moves to the left of the map, and the side is kept.
  await big.locator('.uc-flip').click();
  await page.locator('#ultra-chat-side.left').waitFor();
  await until(async () => (await saved()).chatSide === 'left');
  assert.ok(await xOf(big) < await xOf(page.locator('.ut-overview')), 'on the left of the map');
  await shot(page, 'harita-dugum-sol.png');
  await page.reload();
  await node(meyve.id).waitFor();
  await page.waitForTimeout(400);
  await node(meyve.id).locator('.ut-hub').click();
  await page.locator('#ultra-chat-side.left').waitFor();
  assert.equal(await big.getAttribute('data-chat'), meyve.id, 'another circle, the same panel, the kept side');
  await big.locator('.uc-flip').click();
  await until(async () => (await saved()).chatSide === 'right');

  // Küçült makes it a small window over the map; Büyüt brings it back.
  await big.locator('.uc-shrink').click();
  const mini = page.locator('#ultra-chat-mini');
  await mini.waitFor();
  await big.waitFor({ state: 'detached' });
  await mini.locator('.uc-grow').click();
  await big.waitFor();
  await mini.waitFor({ state: 'detached' });

  // Beyin's node opens Beyin's chat in the same panel.
  await node(manav.id).waitFor();
  await page.locator('.ut-world [data-team-id="b:beyin"] .ut-hub').click();
  await page.locator('#ultra-beyin-chat').waitFor();
  await big.waitFor({ state: 'detached' });
  await until(async () => (await saved()).beyinChat === true);

  // Yeni sohbet: the new-chat screen takes the panel's place; its first message starts a chat that is followed and opens big.
  await page.locator('.ut-new').click();
  const start = page.locator('#ultra-chat-start');
  await start.waitFor();
  await big.waitFor({ state: 'detached' });
  await start.getByRole('radio', { name: /Claude Code/ }).click();
  await start.locator('.cs-views').getByRole('radio', { name: 'Sohbet', exact: true }).click();
  const modelPicker = start.locator('.ac-pill[title="Model"]');
  await modelPicker.click();
  await start.getByRole('button', { name: 'Opus 8.8', exact: true }).click();
  assert.equal((await modelPicker.innerText()).trim(), 'Opus 8.8');
  await start.getByLabel('İlk mesaj').fill('Çeşme için üç fikir ver');
  await shot(page, 'yeni-sohbet-ekrani.png');
  const before = new Set(service.sessions.items.keys());
  await page.keyboard.press('Enter');
  await start.waitFor({ state: 'detached' });
  await big.waitFor();
  const created = [...service.sessions.items.values()].find(item => !before.has(item.id));
  assert.ok(created, 'a chat was started');
  assert.equal(created.model, 'claude-opus-8-8', 'the selected version is used for the chat');
  await big.locator('.ac-pill[title^="Model ·"]').filter({ hasText: /^Opus 8\.8$/ }).waitFor();
  await big.locator('.ac-pill[title^="Model ·"]').click();
  for (const name of ['Opus 9.9', 'Haiku 9.0', 'Opus 8.8']) {
    await big.locator('.ac-pop[role="menu"] .ac-item > span').getByText(name, { exact: true }).waitFor();
  }
  await big.locator('.ac-pop[role="menu"] .ac-item small').getByText('· Opus 9.9', { exact: true }).waitFor();
  await big.locator('.ac-pill[title^="Model ·"]').click();
  assert.equal(await big.getAttribute('data-chat'), created.id);
  assert.ok(page.url().includes('#/ultra-takip'), 'the screen stays on Ultra Takip');
  await big.locator('.agent-row.user', { hasText: 'Çeşme için üç fikir ver' }).waitFor();
  await until(async () => (await saved()).chats.includes(created.id));
  await shot(page, 'yeni-sohbet-acildi.png');
  // The button closes the screen it opened; what was typed waits for the next time.
  await page.locator('.ut-new').click();
  await start.getByLabel('İlk mesaj').fill('yarım kalan');
  await page.locator('.ut-new').click();
  await start.waitFor({ state: 'detached' });
  await page.locator('.ut-new').click();
  assert.equal(await start.getByLabel('İlk mesaj').inputValue(), 'yarım kalan');
  await start.locator('.cs-close').click();
  await start.waitFor({ state: 'detached' });
  // The started chat stands on the map with the others.
  await node(created.id).waitFor();
  await shot(page, 'yeni-sohbet-haritada.png');

  // A terminal chat still has a shared read state, including in Ultra's small window
  // where there is no terminal stream subscription. Keep the Chats list open elsewhere.
  await big.locator('.uc-close').click();
  const terminal = service.sessions.make({
    id: 'ultra-terminal', name: 'Terminal sonucu', agent: 'codex', view: 'terminal', cwd: repo,
    open: true, status: 'running', hasConversation: true, createdAt: new Date().toISOString(), cols: 80, rows: 25,
  });
  service.sessions.items.set(terminal.id, terminal);
  service.sessions.changed(terminal);
  await call('POST', '/settings', { ultra: { chats: [...(await saved()).chats, terminal.id] } });
  const terminalNode = node(terminal.id);
  await terminalNode.waitFor();

  const chats = await page.context().newPage();
  await chats.goto(`${service.urls.workspace}#/sohbetler`);
  // Projects are one counted line until opened (concept C, 2026-11-28): open them all to reach the rows.
  const unfold = async () => { while (await chats.locator('.side-project.folded').count()) await chats.locator('.side-project.folded > h3 .side-group-toggle').first().click(); };
  await chats.locator('.side-project').first().waitFor();
  await unfold();
  await chats.locator(`.side-chat[data-chat-id="${manav.id}"] .side-chat-open`).click();
  await unfold();
  const listRow = chats.locator(`.side-chat[data-chat-id="${terminal.id}"]`);
  const listDot = listRow.locator('.session-unread');
  await listRow.waitFor();
  await page.bringToFront();
  const navBadge = page.locator('.ws-row[href="#/sohbetler"] .ws-badge');
  const waitingCount = async () => Number((await navBadge.allTextContents())[0] || 0);
  const beforeResult = await waitingCount();
  const complete = id => service.sessions.nativeEvent(terminal, { kind: 'turn-completed', id, preview: 'Terminal işi bitti.' });
  complete('result-in-big-panel');
  await terminalNode.locator('.ut-dot').waitFor();
  await listDot.waitFor();
  await until(async () => await waitingCount() === beforeResult + 1);

  await terminalNode.locator('.ut-hub').click();
  await big.waitFor();
  await terminalNode.locator('.ut-dot').waitFor({ state: 'detached' });
  await listDot.waitFor({ state: 'detached' });
  await until(async () => await waitingCount() === beforeResult);
  assert.equal(terminal.unread, false);

  await big.locator('.uc-shrink').click();
  await mini.waitFor();
  await big.waitFor({ state: 'detached' });
  complete('result-in-mini-panel');
  await until(() => !terminal.unread);
  await terminalNode.locator('.ut-dot').waitFor({ state: 'detached' });
  await listDot.waitFor({ state: 'detached' });
  await until(async () => await waitingCount() === beforeResult);
  assert.deepEqual(errors, []);
  console.log(`Ultra Takip chat panel: OK · image drops send in place, click opens the chat${shots ? ` (${shots})` : ''}`);
} finally {
  await browser?.close();
  await service?.close();
}
