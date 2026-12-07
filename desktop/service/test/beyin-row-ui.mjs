// The Beyin section of Chats in a real browser, with an isolated service and a fake Claude (no AI is called). Without a
// marked chat nothing changes. Marked, the Beyin chat leaves its project's list and sits between New chat / History and
// the filters, whatever filter is chosen: "Beyin" with its badge and a status line (ready with its last answer, its
// team at work, or its own questions waiting), the chat's own name in the tooltip. The icons-only list shows the
// picture with a status dot and number. A click opens it, and its menu is a chat's menu.
// Run after a UI build (npm run build, or ATOLYE_TEST_UI). BEYIN_ROW_SHOTS=<folder> saves the pictures.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { sleep } from '../util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache', 'beyin-row-ui-'));
const shots = process.env.BEYIN_ROW_SHOTS ? path.resolve(process.env.BEYIN_ROW_SHOTS) : null;
if (shots) await mkdir(shots, { recursive: true });
const repo = path.join(base, 'repo'), home = path.join(base, 'home');
await mkdir(path.join(repo, 'workspace'), { recursive: true });

let service, browser;
try {
  service = await createService({ repo, uiDir: process.env.ATOLYE_TEST_UI || path.join(root, 'dist'), mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = async (method, url, data) => {
    const response = await fetch(`${service.origin}/api${url}`, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
    assert.equal(response.ok, true, `${url}: ${response.status}`);
    return response.json();
  };
  const until = async (check, timeout = 8000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(50); } };
  const turn = async (id, text) => {
    const before = (await call('GET', `/gui/${id}`)).messages.length;
    await call('POST', `/gui/${id}/send`, { text });
    await until(async () => { const state = await call('GET', `/gui/${id}`); return !state.working && state.messages.length > before + 1; });
  };
  const brain = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Atölye beyni', cwd: repo });
  await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Sıradan sohbet', cwd: repo });
  const worker = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Kapı modeli', cwd: repo, openedBy: { id: brain.id, name: 'Atölye beyni' } });
  await turn(brain.id, 'echo:Hazırım.');

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 760 } })).newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  const sidebar = page.locator('.chat-sidebar').first();
  const section = sidebar.locator('.side-beyin');
  const status = section.locator('.side-beyin-text small');
  const shot = async name => { if (!shots) return; await page.mouse.move(900, 500); await page.waitForTimeout(150); await sidebar.screenshot({ path: path.join(shots, name) }); };
  const listRow = id => sidebar.locator(`.side-scroll .side-chat[data-chat-id="${id}"]`);

  // No chat is marked: no section, every chat in its project's list.
  await listRow(brain.id).waitFor();
  assert.equal(await section.count(), 0);
  await sidebar.locator('.side-scroll .side-chat').filter({ hasText: 'Sıradan sohbet' }).locator('.side-chat-open').click();

  // Marked: the chat leaves the list and the section shows "Beyin", its badge and when it last answered.
  await call('PATCH', `/sessions/${brain.id}`, { conductor: true });
  await section.waitFor();
  await listRow(brain.id).waitFor({ state: 'detached' });
  const row = section.locator(`.side-chat[data-chat-id="${brain.id}"]`);
  assert.equal(await row.evaluate(element => element.classList.contains('selected')), false);
  assert.equal(await row.locator('.side-beyin-text strong > span').first().innerText(), 'Beyin');
  assert.equal(await row.locator('.conductor-mark.lead').innerText(), 'Beyin');
  // Beyin's face in place of the agent's icon, idle.
  const face = row.locator('.side-beyin-face .beyin-face');
  assert.equal(await face.getAttribute('data-state'), 'idle');
  assert.equal(await row.locator('.side-agent').count(), 0);
  await until(async () => /^Hazır · son cevap \d\d:\d\d$/.test(await status.innerText()));
  const open = row.locator('.side-chat-open');
  assert.equal(await open.getAttribute('aria-label'), `Beyin · ${await status.innerText()}`, 'the badge is not read twice');
  assert.match(await open.getAttribute('title'), /^Beyin · Hazır · son cevap \d\d:\d\d\nSohbet: Atölye beyni\n/);
  // Between History and the filters, out of the scrolling list.
  const order = await sidebar.evaluate(element => [...element.children].map(child => child.className.split(' ')[0]));
  assert.ok(order.indexOf('side-nav') + 1 === order.indexOf('side-beyin') && order.indexOf('side-beyin') + 1 === order.indexOf('side-filters'), order.join(','));
  await shot('01-hazir.png');

  // Its team at work: a sub-agent and the chat it opened, each counted once.
  const live = service.sessions.items.get(brain.id);
  live.helpers = [{ id: 'h1', agentId: 'a1', kind: 'general-purpose', task: 'Kapı dokusu', prompt: 'Kapı dokusunu çiz', model: null, ranModel: null, background: true, state: 'working', startedAt: new Date().toISOString(), endedAt: null, result: '' }];
  live.backgroundTasks = 1; service.sessions.changed(live);
  await until(async () => (await status.innerText()) === '1 iş sürüyor');
  const opened = service.sessions.items.get(worker.id);
  Object.assign(opened, { status: 'running', activity: 'working' }); service.sessions.changed(opened);
  await until(async () => (await status.innerText()) === '2 iş sürüyor');
  assert.equal(await row.evaluate(element => element.classList.contains('working')), true);
  // Only its team works: no light flows across Beyin's face; when Beyin itself answers it does.
  assert.equal(await face.getAttribute('data-state'), 'idle');
  Object.assign(live, { activity: 'working' }); service.sessions.changed(live);
  await until(async () => (await face.getAttribute('data-state')) === 'working');
  assert.ok(await face.locator('.bf-flow').count() > 0);

  // Whatever the filter, the section stays.
  await sidebar.locator('.side-filter.working').click();
  await section.waitFor();
  assert.equal(await sidebar.locator(`.side-scroll .side-chat[data-chat-id="${worker.id}"]`).count(), 1, 'the opened chat is in the filter');
  await shot('02-calisiyor.png');
  await sidebar.locator('.side-filter.all').click();

  // Beyin's own questions: one request with two questions. The opened chat waiting too is not counted.
  Object.assign(opened, { activity: 'idle' }); live.helpers = []; live.backgroundTasks = 0; live.activity = 'idle'
  service.sessions.changed(opened); service.sessions.changed(live);
  await call('POST', `/gui/${brain.id}/send`, { text: 'ask-question' });
  await until(async () => (await status.innerText()) === 'Seni bekliyor · 2 soru');
  assert.equal(await row.locator('.side-beyin-count').innerText(), '2');
  assert.equal(await face.getAttribute('data-state'), 'waiting');
  await call('POST', `/gui/${worker.id}/send`, { text: 'ask-question' });
  await until(async () => service.sessions.items.get(worker.id).activity === 'waiting');
  await page.waitForTimeout(300);
  assert.equal(await status.innerText(), 'Seni bekliyor · 2 soru');
  await sidebar.locator('.side-filter.waiting').click();
  await section.waitFor();

  // A click opens it as any chat; the open Beyin is marked in its section.
  await open.click();
  await until(async () => row.evaluate(element => element.classList.contains('selected')));
  await shot('03-bekliyor-acik.png');
  await sidebar.locator('.side-filter.all').click();

  // Its menu is a chat's menu.
  await row.hover();
  await row.locator('.side-chat-more').click();
  const menu = row.locator('.side-menu');
  await menu.getByRole('menuitem', { name: 'Beyin işaretini kaldır' }).waitFor();
  assert.equal(await menu.getByRole('menuitem', { name: 'Sohbeti yeniden adlandır' }).count(), 1);
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });

  // Icons only: the picture, its dot and number under it, the line under the section and the tooltip.
  await sidebar.locator('.side-top .desk-icon').first().click();
  await page.locator('.chat-sidebar.compact').waitFor();
  assert.equal(await row.locator('.side-beyin-dot b').innerText(), '2');
  assert.equal(await row.locator('.side-beyin-text').isVisible(), false);
  assert.match(await open.getAttribute('title'), /^Beyin · Seni bekliyor · 2 soru/);
  await shot('04-dar-bekliyor.png');
  await sidebar.locator('.side-top .desk-icon').first().click();
  await page.locator('.chat-sidebar.compact').waitFor({ state: 'detached' });

  // The mark taken away: the chat goes back to its project's list.
  await call('PATCH', `/sessions/${brain.id}`, { conductor: false });
  await section.waitFor({ state: 'detached' });
  await listRow(brain.id).waitFor();

  assert.deepEqual(errors, []);
  console.log(`Beyin bölümü: OK${shots ? ` (${shots})` : ''}`);
} finally {
  await browser?.close();
  await service?.close();
}
