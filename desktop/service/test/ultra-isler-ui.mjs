// Ultra Takip's İşler view (2026-11-25, ultra-takip-is-etiketi-gorunumu-v2.html) in a real browser with an isolated
// service and fake chats: the switch beside the title, the choice kept over a reload, the chats by project as job
// labels, the map's state marks (none while working, "?" waiting, the still red dot for a new result), the sub-agents
// under a label, the filters shared with the map, and a click opening the chat as on the map. No AI is called.
// ATOLYE_ISLER_SHOTS=<folder> keeps the screenshots in the dark, light and Mercan looks.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache', 'ultra-isler-ui-'));
const shots = process.env.ATOLYE_ISLER_SHOTS || base;
await mkdir(shots, { recursive: true });
const repo = path.join(base, 'repo'), home = path.join(base, 'home');
const kasaba = path.join(base, 'kasaba'), cocuk = path.join(base, 'cocuk');
await mkdir(path.join(repo, 'workspace'), { recursive: true });
await mkdir(kasaba, { recursive: true }); await mkdir(cocuk, { recursive: true });
const card = (id, title, folder) => ({ id, title, folder: id, category: 'Proje', status: 'active', created: '2026-11-01', updated: '2026-11-01', steps: [], project: { kind: 'game', path: folder } });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [card('proje-kasaba', 'Örnek Kasaba', kasaba), card('proje-cocuk', 'Örnek Çocuk', cocuk)] }));

let service, browser;
try {
  service = await createService({ repo, uiDir: path.join(root, 'dist'), mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }), codexGuiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-codex.mjs')] }) });
  const call = async (method, url, data) => {
    const response = await fetch(`${service.origin}/api${url}`, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
    assert.equal(response.ok, true, `${url}: ${response.status}`);
    return response.json();
  };
  const make = (name, cwd, agent = 'claude') => service.sessions.create({ agent, view: 'gui', name, cwd });
  const live = id => service.sessions.items.get(id);
  const set = (chat, values) => { Object.assign(live(chat.id), values); service.sessions.changed(live(chat.id)); };
  const now = new Date().toISOString(), later = new Date(Date.now() + 1000).toISOString();
  const helper = (id, state, task, model, agent = null) => ({ id, agentId: null, agent, kind: 'general-purpose', task, prompt: '', model, ranModel: null, background: false, state, startedAt: later, endedAt: null, result: '' });

  const mescit = await make('Mescit 3D modeli', kasaba);
  const manav = await make('Manav dokuları', kasaba, 'codex');
  const anim = await make('Karakter animasyonları', kasaba);
  const anasayfa = await make('Ana sayfa ekranı', cocuk, 'codex');
  const menu = await make('Oyun menüsü', cocuk);
  set(mescit, { activity: 'working', lastInputAt: now, hasConversation: true, runModel: 'claude-opus-5-5', helpers: [helper('h1', 'working', 'Modelleme', 'claude-sonnet-5-5'), helper('h2', 'done', 'Doku taraması', 'gpt-6.2', 'codex')] });
  set(manav, { activity: 'waiting', lastInputAt: now, hasConversation: true });
  set(anim, { activity: 'idle', hasConversation: true, unread: true, completionVersion: 1, lastOutputAt: now, preview: 'Yürüyüş animasyonu bitti.' });
  set(anasayfa, { activity: 'working', lastInputAt: now, hasConversation: true });
  set(menu, { activity: 'idle', hasConversation: true, lastResultSeenAt: now, completionVersion: 1, completionSeenVersion: 1 });
  const followed = [mescit, manav, anim, anasayfa, menu].map(chat => chat.id);
  await call('POST', '/settings', { appearance: 'gamer', colorScheme: 'dark', ultra: { chats: followed, view: 'free', beyinChat: false } });

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  await page.goto(`${service.urls.workspace}#/ultra-takip`);
  await page.locator('.ut-world .ut-node').first().waitFor();

  // The switch beside the title: Harita is on; a filter picked on the map stays when the view changes.
  const screen = page.locator('.ut-screen'), seg = view => page.locator(`.ut-seg button[data-view="${view}"]`);
  assert.equal(await screen.getAttribute('data-view'), 'free');
  assert.deepEqual(await page.locator('.ut-seg button').allInnerTexts(), ['Harita', 'İşler']);
  assert.equal(await seg('free').getAttribute('aria-pressed'), 'true');
  const chip = key => page.locator(`.ut-chip[data-filter="${key}"]`);
  await chip('working').click();
  await seg('jobs').click();
  await page.locator('.uj-list').waitFor();
  assert.equal(await screen.getAttribute('data-view'), 'jobs');
  assert.equal(await seg('jobs').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.ut-world').count(), 0, 'the map gives way');
  const stored = async () => (await call('GET', '/bootstrap')).settings.ultra.view;
  for (let tries = 0; await stored() !== 'jobs' && tries < 40; tries++) await page.waitForTimeout(50);
  assert.equal(await stored(), 'jobs', 'the choice is kept with the Ultra settings');

  // The filter is the map's: only the chats at work are listed, and its chip stays pressed.
  const row = id => page.locator(`.uj-row[data-chat-id="${id}"]`);
  assert.equal(await chip('working').getAttribute('aria-pressed'), 'true');
  assert.deepEqual((await page.locator('.uj-row').evaluateAll(items => items.map(item => item.dataset.chatId))).sort(), [mescit.id, anasayfa.id].sort());
  await chip('waiting').click();
  assert.deepEqual(await page.locator('.uj-row').evaluateAll(items => items.map(item => item.dataset.chatId)).then(ids => ids.sort()), [manav.id, anim.id].sort(), 'Senden beklenen: the question and the new result');
  await chip('all').click();
  assert.equal(await page.locator('.uj-row').count(), 5);
  // Back on the map with a filter, and the same filter in İşler again.
  await chip('done').click();
  await seg('free').click();
  await page.locator('.ut-world .ut-node').first().waitFor();
  assert.equal(await chip('done').getAttribute('aria-pressed'), 'true', 'the map keeps the filter picked in İşler');
  await seg('jobs').click();
  await page.locator('.uj-row').first().waitFor();
  assert.deepEqual(await page.locator('.uj-row').evaluateAll(items => items.map(item => item.dataset.chatId)), [menu.id]);
  await chip('all').click();

  // The choice survives a reload.
  await page.reload();
  await page.locator('.uj-list').waitFor();
  assert.equal(await screen.getAttribute('data-view'), 'jobs', 'İşler opens again after a reload');
  assert.equal(await page.locator('.ut-world').count(), 0);

  // By project, with the map's project names; each chat its job's symbol and its label with the agent inside.
  const projects = await page.locator('.uj-project').evaluateAll(items => items.map(item => ({ title: item.querySelector('h2').firstChild?.nextSibling?.textContent || '', rows: [...item.querySelectorAll('.uj-row')].map(row => row.dataset.chatId) })));
  assert.deepEqual(projects.map(item => item.title).sort(), ['Örnek Kasaba', 'Örnek Çocuk'].sort());
  assert.deepEqual(projects.find(item => item.title === 'Örnek Kasaba').rows.sort(), [mescit.id, manav.id, anim.id].sort());
  assert.deepEqual(projects.find(item => item.title === 'Örnek Çocuk').rows.sort(), [anasayfa.id, menu.id].sort());
  assert.match(await page.locator('.uj-project h2').first().innerText(), /\d sohbet/);
  assert.equal(await row(mescit.id).locator('.uj-icon svg').count(), 1, 'the job symbol');
  assert.equal(await row(mescit.id).locator('.uj-pill .uj-name').innerText(), 'Mescit 3D modeli');
  assert.equal(await row(manav.id).locator('.uj-pill .uj-agent svg[data-agent="codex"]').count(), 1, 'the agent in the label');

  // The marks of the map: a chat at work has none, only its glow; a question "?"; a new result the red dot, still.
  const marks = id => row(id).evaluate(item => {
    const halo = getComputedStyle(item.querySelector('.ut-halo')), dot = item.querySelector('.ut-dot')
    return { marks: [...item.querySelectorAll('.uj-pill :is(.ut-mark, .ut-dot)')].map(mark => mark.className), halo: halo.display === 'none' ? 'none' : halo.animationName, dot: dot ? getComputedStyle(dot).animationName : null, dotColour: dot ? getComputedStyle(dot).backgroundColor : null }
  });
  const working = await marks(mescit.id);
  assert.deepEqual(working.marks, [], 'no state mark on a chat at work');
  assert.equal(working.halo, 'ut-halo', 'a chat at work glows');
  assert.equal(await row(mescit.id).getAttribute('data-state'), 'working');
  const waiting = await marks(manav.id);
  assert.deepEqual(waiting.marks, ['ut-mark q']);
  assert.equal(await row(manav.id).locator('.ut-mark.q').innerText(), '?');
  const result = await marks(anim.id);
  assert.deepEqual(result.marks, ['ut-dot'], 'a new result: the red dot');
  assert.equal(result.dot, 'none', 'the dot stands still');
  assert.equal(result.halo, 'none', 'a finished chat does not glow');
  assert.deepEqual((await marks(menu.id)).marks, [], 'read and finished: no mark');
  // The sub-agents hang under the label, joined by thin threads.
  assert.equal(await row(mescit.id).locator('.uj-subs .ut-sat').count(), 2);
  assert.equal(await row(mescit.id).locator('.uj-subs .ut-fan .ut-wire').count(), 2);
  assert.equal(await row(menu.id).locator('.uj-subs').count(), 0);
  const pill = await row(mescit.id).locator('.uj-pill').boundingBox(), subs = await row(mescit.id).locator('.uj-subs .ut-sats').boundingBox();
  assert.ok(Math.abs((pill.x + pill.width / 2) - (subs.x + subs.width / 2)) < 3, 'the sub-agents hang under the middle of the label');
  assert.ok(subs.y > pill.y + pill.height, 'under the label');

  // Screenshots in the dark, light and Mercan looks; the label's colours come from the theme.
  const look = async (appearance, colorScheme, name) => {
    await call('POST', '/settings', { appearance, colorScheme });
    await page.waitForFunction(({ appearance, colorScheme }) => document.documentElement.dataset.appearance === appearance && document.documentElement.dataset.scheme === colorScheme, { appearance, colorScheme });
    await page.waitForTimeout(1300);
    await page.screenshot({ path: path.join(shots, name) });
    return row(manav.id).locator('.uj-pill').evaluate(item => getComputedStyle(item).borderTopColor);
  };
  const dark = await look('gamer', 'dark', 'isler-koyu.png');
  const light = await look('gamer', 'light', 'isler-acik.png');
  assert.notEqual(dark, light, 'the label follows the scheme');
  await look('mercan', 'dark', 'isler-mercan-koyu.png');
  await look('mercan', 'light', 'isler-mercan-acik.png');
  await call('POST', '/settings', { appearance: 'gamer', colorScheme: 'dark' });

  // A click on a label opens the chat big beside the view, as a click on its circle does on the map; the result is read.
  await row(anim.id).locator('.uj-pill').click();
  await page.locator(`#ultra-chat-side[data-chat="${anim.id}"]`).waitFor();
  for (let tries = 0; live(anim.id).unread && tries < 60; tries++) await page.waitForTimeout(50);
  assert.equal(live(anim.id).unread, false, 'opening it reads the result, as on the map');
  await page.locator(`.uj-row[data-chat-id="${anim.id}"] .ut-dot`).waitFor({ state: 'detached' });
  await page.screenshot({ path: path.join(shots, 'isler-sohbet-acik.png') });
  // The symbol opens it too; a right click opens the chat's menu as on the map.
  await page.locator('#ultra-chat-side .uc-close').click();
  await page.locator('#ultra-chat-side').waitFor({ state: 'detached' });
  await row(menu.id).locator('.uj-icon').click();
  await page.locator(`#ultra-chat-side[data-chat="${menu.id}"]`).waitFor();
  await row(manav.id).locator('.uj-pill').click({ button: 'right' });
  await page.locator(`.ut-menu[data-ultra-menu="${manav.id}"]`).waitFor();
  await page.keyboard.press('Escape');

  // Back to the map: the choice is kept again, and the map is as it was.
  await seg('free').click();
  await page.locator('.ut-world .ut-node').first().waitFor();
  for (let tries = 0; await stored() !== 'free' && tries < 40; tries++) await page.waitForTimeout(50);
  assert.equal(await stored(), 'free');
  assert.equal(await page.locator('.ut-world .ut-node[data-chat-id]').count(), 5);

  assert.deepEqual(errors, []);
  console.log(`Ultra Takip İşler UI: OK (${shots})`);
} finally {
  await browser?.close();
  await service?.close();
}
