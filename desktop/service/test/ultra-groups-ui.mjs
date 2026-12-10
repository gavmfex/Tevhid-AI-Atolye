// Ultra Takip's chat groups on the map (2026-11-11/12; Project clusters went on 2026-11-24): the chat list's own groups
// (chat-layout.json) as a badge on each chat's circle, following a move at once, "Grupla" frames, and the Beyin chat on
// the right beside them. No AI is called.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { chatPlaceKey } from '../chat-layout.mjs';
import { sleep } from '../util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache', 'ultra-groups-ui-'));
const shots = process.env.ATOLYE_SHOTS || base;
await mkdir(shots, { recursive: true });
const repo = path.join(base, 'repo'), home = path.join(base, 'home');
const kasaba = path.join(base, 'TevhidKasabasi'), cocuk = path.join(base, 'TevhidCocuk');
await mkdir(path.join(repo, 'workspace'), { recursive: true });
await mkdir(kasaba, { recursive: true }); await mkdir(cocuk, { recursive: true });
const card = (id, title, folder) => ({ id, title, folder: id, category: 'Proje', status: 'active', created: '2026-11-01', updated: '2026-11-01', steps: [], project: { kind: 'game', path: folder } });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [card('proje-kasaba', 'Örnek Kasaba', kasaba), card('proje-cocuk', 'Örnek Çocuk', cocuk)] }));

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
  const set = (chat, values) => { Object.assign(live(chat.id), values); service.sessions.changed(live(chat.id)); };
  const now = new Date().toISOString();

  const beyin = await make('Beyin', repo);
  const concept = await make('Yeni mescit konsepti', kasaba), model = await make('Mescid · 3B model', kasaba, 'codex'), unity = await make('Mescid · Unity sahnesi', kasaba);
  const avlu = await make('Mescid avlusu', kasaba), cam = await make('Çam ağaçları', kasaba, 'codex');
  const manavKonsept = await make('Manav · konsept çizimi', kasaba), manavModel = await make('Manav · 3B model', kasaba, 'codex');
  const notes = await make('Kasaba · genel notlar', kasaba), oyun = await make('Ana sayfa ekranı', cocuk);
  for (const chat of [concept, model, cam, manavModel]) set(chat, { activity: 'working', lastInputAt: now, hasConversation: true });
  set(avlu, { activity: 'waiting', lastInputAt: now, hasConversation: true });
  for (const chat of [unity, manavKonsept, notes, oyun]) set(chat, { activity: 'idle', hasConversation: true, lastResultSeenAt: now, completionVersion: 1, completionSeenVersion: 1 });

  // The user's groups, as the chat list makes them.
  const place = chatPlaceKey(kasaba);
  const folder = (id, title, glyph, color) => ({ type: 'create', folder: { id, place, title, glyph, color } });
  const put = (chat, id) => ({ type: 'placeChat', chat: chat.id, folder: id, list: id });
  await call('POST', '/chat-layout', { changes: [folder('mescid', 'Mescid', 'mosque', '#e0b13a'), folder('arazi', 'Arazi', 'tree', '#4cb782'), folder('manav', 'Manav', 'label:shop', '#ddbb85'), folder('bos', 'Boş grup', 'folder', '#9aa3ad'),
    put(concept, 'mescid'), put(model, 'mescid'), put(unity, 'mescid'), put(avlu, 'arazi'), put(cam, 'arazi'), put(manavKonsept, 'manav'), put(manavModel, 'manav')] });
  const followed = [concept, model, unity, avlu, cam, manavKonsept, manavModel, notes, oyun].map(chat => chat.id);
  await call('POST', '/settings', { ultra: { chats: followed, view: 'free', beyin: 'tree', beyinChat: false } });
  // Beyin is marked, its chat closed: its node stands on the map with the others.
  await call('PATCH', `/sessions/${beyin.id}`, { conductor: true });

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await context.newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  // The chat list's groups are loaded before the map first places its chats.
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  // Projects are one line until opened (concept C, 2026-11-28); the Kasaba project stays open from here on.
  const kasabaLine = page.locator('.side-project').filter({ has: page.locator('.side-group-toggle', { hasText: 'Örnek Kasaba' }) });
  if (await kasabaLine.evaluate(element => element.classList.contains('folded'))) await kasabaLine.locator('> h3 .side-group-toggle').click();
  await page.locator('.side-folder').first().waitFor();
  await page.evaluate(() => { window.location.hash = '#/ultra-takip' });

  // The map: every followed chat is a node of its own; a chat in a group has its badge.
  await page.locator('.ut-world .ut-node').first().waitFor();
  await page.waitForTimeout(500);
  for (const id of followed) assert.equal(await page.locator(`.ut-world .ut-node[data-chat-id="${id}"]`).count(), 1, id);
  const states = id => page.locator('.ut-world .ut-node[data-chat-id]').evaluateAll((items, id) => items.filter(item => item.querySelector(`.ut-group-badge`)?.getAttribute('title') === id).map(item => item.dataset.state).sort(), id);
  assert.deepEqual(await states('Grup: Mescid'), ['done', 'working', 'working']);
  assert.deepEqual(await states('Grup: Arazi'), ['waiting', 'working']);
  assert.equal(await page.locator(`[data-chat-id="${manavModel.id}"] .ut-group-badge`).getAttribute('title'), 'Grup: Manav');
  assert.equal(await page.locator(`[data-chat-id="${notes.id}"] .ut-group-badge`).count(), 0);
  await page.screenshot({ path: path.join(shots, 'ultra-gruplar-1920x1080.png') });
  // 2026-11-12, the user: "dairenin etrafında grubun ikonu olmalı". The badge sits on the circle's top left (the state
  // on the top right, the agent on the bottom left), as big as the agent badge, the group's glyph in its colour.
  const boxOf = (chat, selector) => page.locator(`.ut-world [data-chat-id="${chat.id}"] ${selector}`).boundingBox();
  const [hub, badge, agent] = await Promise.all(['.ut-hub', '.ut-group-badge', '.ut-agent-badge'].map(selector => boxOf(concept, selector)));
  // A chat at work has no state mark since 2026-11-25 (90e06b3): the waiting one, also in a group, shows where it sits.
  const [waitHub, state] = await Promise.all(['.ut-hub', '.ut-mark.q'].map(selector => boxOf(avlu, selector)));
  const middle = item => ({ x: item.x + item.width / 2, y: item.y + item.height / 2 });
  assert.ok(middle(badge).x < middle(hub).x - 20 && middle(badge).y < middle(hub).y - 20, `group badge on the top left ${JSON.stringify({ hub, badge })}`);
  assert.ok(middle(state).x > middle(waitHub).x && middle(state).y < middle(waitHub).y && middle(agent).y > middle(hub).y, 'state and agent keep their places');
  assert.equal(Math.round(badge.width), Math.round(agent.width), 'as big as the agent badge');
  const look = chat => page.locator(`.ut-world [data-chat-id="${chat.id}"] .ut-group-badge .ws-mark`).evaluate(mark => ({ glyph: mark.dataset.glyph, colour: getComputedStyle(mark).getPropertyValue('--glyph').trim() }));
  assert.deepEqual(await look(concept), { glyph: 'mosque', colour: '#e0b13a' });
  // A group without its own symbol shows the one its name suggests (group-look.mjs), as the chat list does.
  await call('POST', '/chat-layout', { changes: [{ type: 'create', folder: { id: 'ses', place: chatPlaceKey(cocuk), title: 'Ses' } }, put(oyun, 'ses')] });
  await page.locator(`.ut-world [data-chat-id="${oyun.id}"] .ut-group-badge`).waitFor();
  assert.deepEqual(await look(oyun), { glyph: 'speaker', colour: '#3fa7c9' });
  assert.equal(await page.locator(`.ut-world [data-chat-id="${oyun.id}"] .ut-group-badge`).getAttribute('title'), 'Grup: Ses', 'its name on hover');

  // By default there are no frames: every node is free on its own, its group told by its badge (2026-11-12, the user:
  // "birbirlerine yakın olsalar yeterli").
  const toggle = page.locator('.ut-zoom .ut-group-toggle');
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  assert.equal(await page.locator('.ut-world .ut-gframe').count(), 0);

  // Archived chats never show on the canvas.
  await service.sessions.archive(unity.id, true);
  await page.locator(`.ut-world [data-chat-id="${unity.id}"]`).waitFor({ state: 'detached' });
  await service.sessions.archive(unity.id, false);
  await page.locator(`.ut-world [data-chat-id="${unity.id}"]`).waitFor();

  // A chat followed for the first time lands beside its group's chats.
  const yeni = await make('Arazi · yol taslağı', kasaba);
  set(yeni, { activity: 'working', lastInputAt: now, hasConversation: true });
  await call('POST', '/chat-layout', { changes: [put(yeni, 'arazi')] });
  // The screen hears of the new group member before it is followed (the layout comes by its own event).
  await page.waitForTimeout(600);
  await call('POST', '/settings', { ultra: { chats: [...followed, yeni.id] } });
  await page.locator(`.ut-world [data-chat-id="${yeni.id}"]`).waitFor();
  await page.waitForTimeout(400);
  const centre = async chat => middle(await boxOf(chat, '.ut-hub'));
  const gap = async (a, b) => { const [p, q] = await Promise.all([centre(a), centre(b)]); return Math.hypot(p.x - q.x, p.y - q.y); };
  assert.ok(Math.min(await gap(yeni, avlu), await gap(yeni, cam)) < Math.min(await gap(yeni, concept), await gap(yeni, manavModel), await gap(yeni, model)), 'nearest to its own group');
  await page.screenshot({ path: path.join(shots, 'ultra-serbest-varsayilan.png') });

  // "Grupla": each group's chats in a frame with its badge and name; a chat outside groups has none around it.
  await toggle.click();
  await page.locator('.ut-world .ut-gframe').first().waitFor();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  const frame = id => page.locator(`.ut-world .ut-gframe[data-folder="${id}"]`);
  assert.deepEqual((await page.locator('.ut-world .ut-gframe').evaluateAll(items => items.map(item => item.dataset.folder))).sort(), ['arazi', 'manav', 'mescid', 'ses']);
  assert.equal(await frame('ses').locator('.ut-gframe-head .ws-mark').getAttribute('data-glyph'), 'speaker', 'Ses gets the sound icon from its name');
  assert.match(await frame('mescid').locator('.ut-gframe-head').innerText(), /Mescid\s+3/);
  const inside = async (chat, id) => { const [a, b] = await Promise.all([boxOf(chat, '.ut-hub'), frame(id).boundingBox()]); return a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height; };
  for (const [chat, id] of [[concept, 'mescid'], [model, 'mescid'], [unity, 'mescid'], [avlu, 'arazi'], [cam, 'arazi']]) assert.ok(await inside(chat, id), `${chat.name} in ${id}`);
  const frames = await page.locator('.ut-world .ut-gframe').evaluateAll(items => items.map(item => item.getBoundingClientRect()).map(({ left, top, right, bottom }) => ({ left, top, right, bottom })));
  for (const [index, a] of frames.entries()) for (const b of frames.slice(index + 1)) assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, `frames placed the first time do not cover each other ${JSON.stringify([a, b])}`);
  const loose = await boxOf(notes, '.ut-hub');
  assert.ok(frames.every(b => loose.x + loose.width <= b.left || b.right <= loose.x || loose.y + loose.height <= b.top || b.bottom <= loose.y), 'a chat outside groups stands outside the frames');

  // Dragging a group's head moves all its chats, and the places the user gives are kept.
  const before = await Promise.all([avlu, cam, yeni].map(centre));
  const head = await frame('arazi').locator('.ut-gframe-head').boundingBox();
  await page.mouse.move(head.x + 20, head.y + head.height / 2);
  await page.mouse.down();
  await page.mouse.move(head.x - 60, head.y + 60, { steps: 6 });
  await page.mouse.move(head.x - 180, head.y + 140, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  const after = await Promise.all([avlu, cam, yeni].map(centre));
  const moved = await page.locator('.ut-world .ut-gframe').evaluateAll(items => items.map(item => item.getBoundingClientRect()).map(({ left, top, right, bottom }) => ({ left, top, right, bottom })));
  for (const [index, a] of moved.entries()) for (const b of moved.slice(index + 1)) assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, `a dropped group slides off the others ${JSON.stringify([a, b])}`);
  const looseNow = await boxOf(notes, '.ut-hub');
  assert.ok(moved.every(b => looseNow.x + looseNow.width <= b.left || b.right <= looseNow.x || looseNow.y + looseNow.height <= b.top || b.bottom <= looseNow.y), 'and off the chats outside groups');
  for (const [index, place] of after.entries()) assert.ok(Math.hypot(place.x - before[index].x, place.y - before[index].y) > 100, `moved with its group ${JSON.stringify([before[index], place])}`);
  await page.reload();
  await page.locator(`.ut-world [data-chat-id="${yeni.id}"]`).waitFor();
  await page.waitForTimeout(500);
  const again = await Promise.all([avlu, cam, yeni].map(centre));
  for (const [index, place] of again.entries()) assert.ok(Math.abs(place.x - after[index].x) < 2 && Math.abs(place.y - after[index].y) < 2, `kept after reload ${JSON.stringify([after[index], place])}`);
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true', 'the choice is kept');
  await page.screenshot({ path: path.join(shots, 'ultra-serbest-grupla.png') });
  // Off again: the frames go, every node stays where it is and moves on its own.
  await toggle.click();
  await page.locator('.ut-world .ut-gframe').first().waitFor({ state: 'detached' });
  const free = await Promise.all([avlu, cam, yeni].map(centre));
  for (const [index, place] of free.entries()) assert.ok(Math.abs(place.x - again[index].x) < 2 && Math.abs(place.y - again[index].y) < 2, 'nodes stay put');
  // The D circles (2026-11-24) are larger and this row now sits under the footer: pan the map up from an empty spot first.
  const empty = await page.evaluate(() => { for (let y = 160; y < 700; y += 30) for (let x = 300; x < 1600; x += 40) { const item = document.elementFromPoint(x, y); if (item?.matches('.ut-free, .ut-grid, .ut-world')) return { x, y } } return null });
  await page.mouse.move(empty.x, empty.y); await page.mouse.down(); await page.mouse.move(empty.x, empty.y - 300, { steps: 6 }); await page.mouse.up();
  await page.waitForTimeout(300);
  for (const [index, place] of (await Promise.all([avlu, cam, yeni].map(centre))).entries()) free[index] = place;
  const camHub = await boxOf(cam, '.ut-hub');
  await page.mouse.move(camHub.x + camHub.width / 2, camHub.y + camHub.height / 2);
  await page.mouse.down();
  await page.mouse.move(camHub.x + 60, camHub.y + 200, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  const single = await Promise.all([avlu, cam].map(centre));
  assert.ok(Math.hypot(single[1].x - free[1].x, single[1].y - free[1].y) > 60 && Math.hypot(single[0].x - free[0].x, single[0].y - free[0].y) < 2, `a node moves alone ${JSON.stringify({ free, single })}`);

  // The chat list shows the same icon for the Ses group.
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  const cocukLine = page.locator('.side-project').filter({ has: page.locator('.side-group-toggle', { hasText: 'Örnek Çocuk' }) });
  if (await cocukLine.evaluate(element => element.classList.contains('folded'))) await cocukLine.locator('> h3 .side-group-toggle').click();
  const sesFolder = page.locator('.side-folder').filter({ has: page.locator('.side-group-toggle', { hasText: 'Ses' }) });
  await sesFolder.locator('.ws-mark[data-glyph="speaker"]').waitFor();
  await page.screenshot({ path: path.join(shots, 'sohbet-listesi-ses-grubu.png') });
  await page.goto(`${service.urls.workspace}#/ultra-takip`);
  await page.locator('.ut-free').waitFor();

  // A chat moved in the list (or by Beyin) moves here at once: its badge follows.
  await call('POST', '/chat-layout', { changes: [{ type: 'placeChat', chat: notes.id, folder: 'manav', list: 'manav' }] });
  await page.locator(`.ut-world [data-chat-id="${notes.id}"] .ut-group-badge[title="Grup: Manav"]`).waitFor();
  await call('POST', '/chat-layout', { changes: [{ type: 'placeChat', chat: notes.id, folder: null, list: place }] });
  await page.locator(`.ut-world [data-chat-id="${notes.id}"] .ut-group-badge`).waitFor({ state: 'detached' });

  // The Beyin chat opens on the right beside the map, the groups' badges stay; it closes again.
  await page.locator('.ub-toggle').click();
  const side = page.locator('#ultra-beyin-chat');
  await side.waitFor();
  assert.equal(await page.locator('.ut-screen').getAttribute('data-beyin'), '');
  assert.equal(await page.locator(`.ut-world [data-chat-id="${concept.id}"] .ut-group-badge`).getAttribute('title'), 'Grup: Mescid');
  await side.getByRole('button', { name: 'Beyin sohbetini kapat' }).click();
  await side.waitFor({ state: 'detached' });

  assert.deepEqual(errors, []);
  console.log(`Ultra Takip groups UI passed: group badges on the map, live moves, frames and the Beyin chat (${shots})`);
} finally {
  await browser?.close();
  await service?.close();
}
