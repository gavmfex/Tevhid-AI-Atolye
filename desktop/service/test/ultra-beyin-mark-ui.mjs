// "Beyin sohbeti yap" on Ultra Takip (the user, 2026-11-24): a visual Claude chat's right-click menu on the map and
// its open chat panel mark it as Beyin with the Chats menu's own mark (PATCH conductor), and Beyin's chat on the
// right turns to it at once. Codex offers the same mark. Real browser, isolated service, fake Claude (no AI is
// called). Run after a UI build (npm run build).
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { sleep } from '../util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache', 'ultra-beyin-mark-ui-'));
const shots = process.env.ATOLYE_SHOTS || base;
await mkdir(shots, { recursive: true });
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), kasaba = path.join(base, 'TevhidKasabasi');
await mkdir(path.join(repo, 'workspace'), { recursive: true });
await mkdir(kasaba, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'proje-kasaba', title: 'Örnek Oyun', folder: 'proje-kasaba', category: 'Proje', status: 'active', created: '2026-11-01', updated: '2026-11-01', steps: [], project: { kind: 'game', path: kasaba } }] }));

let service, browser;
try {
  service = await createService({ repo, uiDir: path.join(root, 'dist'), mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = async (method, url, data) => {
    const response = await fetch(`${service.origin}/api${url}`, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
    assert.equal(response.ok, true, `${url}: ${response.status}`);
    return response.json();
  };
  const until = async (check, timeout = 8000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(50); } };
  const make = (name, cwd, agent = 'claude') => service.sessions.create({ agent, view: 'gui', name, cwd });
  const live = id => service.sessions.items.get(id);
  const openWorker = async (opener, name, beyin = true) => {
    const chat = await service.sessions.create({ agent: 'codex', view: 'gui', name, cwd: kasaba, openedBy: { id: opener.id, name: opener.name, beyin } });
    const item = live(chat.id);
    Object.assign(item, { activity: 'working', hasConversation: true });
    service.sessions.changed(item);
    return chat;
  };

  const old = await make('Beyin · eski', repo), fresh = await make('Yeni Beyin', kasaba), door = await make('Kapı modeli', kasaba), codex = await make('Codex konsepti', kasaba, 'codex');
  await call('PATCH', `/sessions/${old.id}`, { conductor: true });
  const worker = await openWorker(old, 'İlk Beyin işi');
  const sub = await openWorker(worker, 'Normal alt sohbet', false);
  await call('POST', '/settings', { ultra: { chats: [old, fresh, door, codex].map(chat => chat.id), view: 'free', beyinChat: false } });

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await (await browser.newContext({ viewport: { width: 1600, height: 960 } })).newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  await page.goto(`${service.urls.workspace}#/ultra-takip`);

  const node = chat => page.locator(`.ut-node[data-chat-id="${chat.id}"]`);
  const menu = page.locator('.ut-menu');
  const side = page.locator('#ultra-beyin-chat');
  const mark = 'Beyin sohbeti yap';
  const wire = (chat, prefix = '') => page.locator(`.ub-wires [data-wire="${prefix}${chat.id}"] path.ub-wire`);
  const attached = { state: 'attached' };
  await wire(worker).waitFor(attached);
  await wire(sub, 's:').waitFor(attached);

  // A Codex chat offers the same Beyin action on the map.
  await node(codex).locator('.ut-hub').click({ button: 'right' });
  await menu.waitFor();
  await menu.getByRole('menuitem', { name: mark }).click();
  await until(() => live(codex.id).conductor === true && live(old.id).conductor === false);
  await page.locator(`#ultra-beyin-chat[data-chat="${codex.id}"]`).waitFor();
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });

  // The new chat's menu on the map: one click makes it Beyin, and Beyin's chat opens on the right with it.
  await node(fresh).locator('.ut-hub').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: mark }).click();
  await menu.waitFor({ state: 'detached' });
  await until(() => live(fresh.id).conductor === true && live(old.id).conductor === false);
  await page.locator(`#ultra-beyin-chat[data-chat="${fresh.id}"]`).waitFor();
  await node(fresh).waitFor({ state: 'detached' });
  await wire(worker).waitFor(attached);
  await node(worker).locator('.ut-by-beyin').waitFor();
  await wire(sub, 's:').waitFor(attached);
  assert.equal(await wire(sub).count(), 0, 'the normal sub-chat still connects to its own opener');
  await page.screenshot({ path: path.join(shots, '01-haritadan-beyin.png') });

  // The old Beyin is a plain chat on the map again and offers the mark; the panel of an open chat has the button.
  await node(old).locator('.ut-hub').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: mark }).waitFor();
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });
  const archivedWork = await openWorker(fresh, 'Arşivlenen Beyin işi');
  await wire(archivedWork).waitFor(attached);
  await call('PATCH', `/sessions/${fresh.id}`, { archived: true });
  await side.waitFor({ state: 'detached' });
  await wire(archivedWork).waitFor({ state: 'detached' });

  await node(door).locator('.ut-hub').click();
  const panel = page.locator(`.uc-side[data-chat="${door.id}"]`);
  await panel.waitFor();
  await panel.locator('.uc-make-beyin').click();
  await until(() => live(door.id).conductor === true && live(fresh.id).conductor === false);
  await page.locator(`#ultra-beyin-chat[data-chat="${door.id}"]`).waitFor();
  await panel.waitFor({ state: 'detached' });
  assert.equal(await side.count(), 1);
  await wire(worker).waitFor(attached);
  await wire(archivedWork).waitFor(attached);
  await page.screenshot({ path: path.join(shots, '02-panelden-beyin.png') });

  const deletedWork = await openWorker(door, 'Silinen Beyin işi');
  await wire(deletedWork).waitFor(attached);
  await call('POST', `/sessions/${door.id}/delete`, {});
  await wire(deletedWork).waitFor({ state: 'detached' });
  await call('PATCH', `/sessions/${old.id}`, { conductor: true });
  await page.locator(`#ultra-beyin-chat[data-chat="${old.id}"]`).waitFor();
  for (const job of [worker, archivedWork, deletedWork]) await wire(job).waitFor(attached);
  await wire(sub, 's:').waitFor(attached);
  assert.equal(live(deletedWork.id).openedBy.id, door.id, 'the chat still records its original opener');

  // A Codex chat's open panel offers the same button too.
  await node(codex).locator('.ut-hub').click();
  await page.locator(`.uc-side[data-chat="${codex.id}"]`).waitFor();
  await page.locator(`.uc-side[data-chat="${codex.id}"] .uc-make-beyin`).click();
  await until(() => live(codex.id).conductor === true && live(old.id).conductor === false);
  await page.locator(`#ultra-beyin-chat[data-chat="${codex.id}"]`).waitFor();
  await call('PATCH', `/sessions/${old.id}`, { conductor: true });
  await page.locator(`#ultra-beyin-chat[data-chat="${old.id}"]`).waitFor();

  // Beyin's own circle (2026-11-25): no state mark while it works, a red dot that stands still once it has finished.
  const beyinNode = page.locator('.ut-world [data-team-id="b:beyin"]');
  const beyinShot = async name => { await page.locator('[aria-label="Hepsini sığdır"]').click(); await page.waitForTimeout(700); const box = await beyinNode.locator('.ut-hub').boundingBox(); await page.screenshot({ path: path.join(shots, name), clip: { x: box.x - 60, y: box.y - 60, width: box.width + 120, height: box.height + 140 } }) };
  const setOld = values => { Object.assign(live(old.id), values); service.sessions.changed(live(old.id)); };
  setOld({ open: true, status: 'running', activity: 'working', unread: false });
  await until(async () => await beyinNode.getAttribute('data-state') === 'working');
  assert.equal(await beyinNode.locator('.ut-hub > :is(.ut-mark, .ut-dot)').count(), 0, 'no state mark on Beyin at work');
  await beyinShot('03-beyin-calisiyor.png');
  setOld({ activity: 'idle', unread: true });
  const beyinDot = beyinNode.locator('.ut-hub > .ut-dot');
  await until(async () => (await beyinDot.evaluate(dot => getComputedStyle(dot, '::after').content)) === 'none');
  await beyinShot('04-beyin-bitti.png');

  assert.deepEqual(errors, []);
  console.log('ultra beyin mark ui ok');
} finally {
  await browser?.close();
  await service?.close();
}
