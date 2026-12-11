// Ultra Takip in a real browser with an isolated service and fake chats: following a chat, the map (the free canvas
// with bubbles and sub-agents), the marks, a chat opened big beside it (reading a result, answering a question), moving
// the screen and an icon, places kept, and the light rest. No AI is called.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache', 'ultra-ui-'));
const shots = process.env.ATOLYE_SHOTS || base;
await mkdir(shots, { recursive: true });
const repo = path.join(base, 'repo'), home = path.join(base, 'home');
const kasaba = path.join(base, 'kasaba'), cocuk = path.join(base, 'cocuk');
await mkdir(path.join(repo, 'workspace'), { recursive: true });
await mkdir(kasaba, { recursive: true }); await mkdir(cocuk, { recursive: true });
const card = (id, title, folder) => ({ id, title, folder: id, category: 'Proje', status: 'active', created: '2026-11-01', updated: '2026-11-01', steps: [], project: { kind: 'game', path: folder } });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [card('proje-kasaba', 'Örnek Oyun', kasaba), card('proje-cocuk', 'Örnek Oyun', cocuk)] }));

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
  const helper = (id, state, task, model = 'claude-sonnet-5-5') => ({ id, agentId: null, agent: null, kind: 'general-purpose', task, prompt: '', model, ranModel: null, background: false, state, startedAt: new Date(Date.now() + 1000).toISOString(), endedAt: null, result: '' });

  const mescit = await make('Mescit 3D modeli', kasaba);
  const manav = await make('Manav dokuları', kasaba, 'codex');
  const anim = await make('Karakter animasyonları', kasaba);
  const anasayfa = await make('Ana sayfa ekranı', cocuk);
  await make('Takip edilmeyen sohbet', cocuk);

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  await page.goto(`${service.urls.workspace}#/ultra-takip`);

  // Nobody followed yet: the empty screen says what to do, and the left bar has the screen.
  await page.locator('.ut-empty').waitFor();
  // Masa is gone (2026-11-23): the screen opens on the map, and a stored Masa opens the map too. The switch beside the
  // title has Harita and İşler since 2026-11-25 (İşler itself: ultra-isler-ui.mjs).
  const shownView = () => page.locator('.ut-screen').getAttribute('data-view');
  assert.equal(await shownView(), 'free', 'the map is the view');
  assert.deepEqual(await page.locator('.ut-seg button').allInnerTexts(), ['Harita', 'İşler'], 'the map and İşler only');
  assert.equal(await page.locator('.ut-seg button[data-view="free"]').getAttribute('aria-pressed'), 'true');
  await call('POST', '/settings', { ultra: { view: 'masa', desk: true } });
  assert.equal((await call('GET', '/bootstrap')).settings.ultra.view, 'free', 'a stored Masa becomes the map');
  assert.equal('desk' in (await call('GET', '/bootstrap')).settings.ultra, false, 'the trial setting is dropped');
  await page.reload();
  await page.locator('.ut-empty').waitFor();
  assert.equal(await shownView(), 'free');
  assert.equal(await page.locator('.mc-desk, .mc-overview, .mc-go').count(), 0, 'no Masa');
  assert.equal(await page.getByText('Masa', { exact: true }).count(), 0, 'no Masa button');
  // Project clusters are gone too (2026-11-24): a stored one opens the map.
  await call('POST', '/settings', { ultra: { view: 'clusters', desk: false } });
  assert.equal((await call('GET', '/bootstrap')).settings.ultra.view, 'free', 'stored clusters become the map');
  assert.equal(await shownView(), 'free');
  assert.equal(await page.locator('.ws-row.active').count(), 1, 'the left bar marks the screen');
  await page.screenshot({ path: path.join(shots, 'ultra-bos.png') });

  // A chat is added from the screen; the list shows the chats not followed yet, those at work first, each with
  // where it stands.
  set(mescit, { activity: 'working', lastInputAt: new Date().toISOString(), hasConversation: true });
  await page.locator('[data-ut-add]').click();
  await page.locator('.ut-add').waitFor();
  assert.equal(await page.locator('.ut-pick').count(), 5);
  await page.locator('.ut-pick[data-state="working"]').waitFor();
  assert.match(await page.locator('.ut-pick').first().innerText(), /Mescit 3D modeli\s+Çalışıyor · şimdi · Örnek Oyun/);
  assert.match(await page.locator('.ut-pick').nth(1).innerText(), /Henüz başlamadı/);
  await page.screenshot({ path: path.join(shots, 'ultra-ekle.png') });
  await page.locator('.ut-add-search').fill('mescit');
  assert.equal(await page.locator('.ut-pick').count(), 1);
  await page.locator('.ut-pick').click();
  await page.locator(`.ut-node[data-chat-id="${mescit.id}"]`).waitFor();
  assert.equal(await page.locator('.ut-empty').count(), 0);

  // From the Chats section: the button on an open chat's top bar adds it and takes it out again.
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  const row = name => page.locator('.side-chat').filter({ hasText: name });
  // Projects are one counted line until opened (concept C, 2026-11-28): open them all to reach the rows.
  const unfold = async () => { await page.locator('.side-project').first().waitFor(); while (await page.locator('.side-project.folded').count()) await page.locator('.side-project.folded > h3 .side-group-toggle').first().click(); };
  await unfold();
  await row('Takip edilmeyen sohbet').locator('.side-chat-open').click();
  const follow = page.locator('.chat-context .ut-follow');
  await follow.waitFor();
  assert.equal(await follow.getAttribute('aria-pressed'), 'false');
  await follow.click();
  await page.locator('.chat-context .ut-follow.on').waitFor();
  await page.waitForFunction(async () => true);
  const followed = async () => (await call('GET', '/bootstrap')).settings.ultra.chats.length;
  await page.waitForTimeout(300);
  assert.equal(await followed(), 2, 'added from the top bar');
  await page.screenshot({ path: path.join(shots, 'ultra-sohbet-dugmesi.png') });
  await follow.click();
  await page.locator('.chat-context .ut-follow:not(.on)').waitFor();
  await page.waitForTimeout(300);
  assert.equal(await followed(), 1, 'and taken out again');

  // And from the chat list's own menu.
  await unfold();
  await row('Manav dokuları').click({ button: 'right' });
  await page.locator('.side-menu [role=menuitem]', { hasText: 'Komuta Merkezi’ne ekle' }).click();
  for (const name of ['Karakter animasyonları', 'Ana sayfa ekranı']) {
    await row(name).click({ button: 'right' });
    await page.locator('.side-menu [role=menuitem]', { hasText: 'Komuta Merkezi’ne ekle' }).click();
  }
  await row('Manav dokuları').click({ button: 'right' });
  assert.equal(await page.locator('.side-menu [role=menuitem]', { hasText: 'Komuta Merkezi’nden çıkar' }).count(), 1, 'an added chat offers leaving');
  await page.keyboard.press('Escape');
  await page.goto(`${service.urls.workspace}#/ultra-takip`);

  // The map: every followed chat a circle, with the job guessed from the name.
  await page.locator('.ut-free').waitFor();
  await page.locator('.ut-world .ut-node').first().waitFor();
  assert.equal(await page.locator('.ut-node').count(), 4);
  const icons = await page.locator('.ut-hub > svg').count();
  assert.equal(icons, 4, 'every coordinator has its symbol');

  // Working with sub-agents: they hang under its circle.
  set(mescit, { activity: 'working', lastInputAt: new Date().toISOString(), runModel: 'claude-opus-5-5', helpers: [helper('h1', 'working', 'Modelleme'), helper('h2', 'done', 'Doku taraması', 'claude-haiku-5-5'), helper('h3', 'working', 'Unity aktarımı')] });
  const node = id => page.locator(`.ut-node[data-chat-id="${id}"]`);
  await page.waitForFunction(id => document.querySelectorAll(`.ut-node[data-chat-id="${id}"] .ut-sat`).length === 3, mescit.id);
  assert.equal(await node(mescit.id).getAttribute('data-state'), 'working');

  // A message from a coordinator still at work comes into its bubble. The chat keeps "working" while a sub-agent runs.
  set(anasayfa, { helpers: [helper('c1', 'working', 'Testler')], lastInputAt: new Date().toISOString() });
  await call('POST', `/gui/${anasayfa.id}/send`, { text: 'echo:Kart düzeni bitti, başlıklar yazılıyor.' });
  await node(anasayfa.id).locator('.ut-bubble', { hasText: 'Kart düzeni bitti' }).waitFor();
  assert.equal(await node(anasayfa.id).getAttribute('data-state'), 'working', 'sub-agents still at work: not finished');
  await page.screenshot({ path: path.join(shots, 'ultra-harita.png') });
  // Motion stays with the D design (2026-11-24): a chat at work glows; an idle one stands still. Since 2026-11-25 a
  // chat at work has no state mark on its rim (its glow and bubble already move) and the result dot does not pulse.
  // Checked in the default look and in the user's dark Mercan.
  const motion = id => node(id).evaluate(item => {
    const halo = item.querySelector('.ut-halo'), run = item.querySelector('.ut-mark.run'), dot = item.querySelector('.ut-dot')
    const style = halo && getComputedStyle(halo), ping = dot && getComputedStyle(dot, '::after')
    return { halo: style && style.display !== 'none' ? style.animationName : 'none', state: style?.animationPlayState, run: Boolean(run), ping: ping && ping.content !== 'none' ? ping.animationName : 'none' }
  })
  const idle = manav
  const checkMotion = async look => {
    const on = await motion(mescit.id), off = await motion(idle.id)
    assert.equal(on.halo, 'ut-halo', `${look}: a chat at work glows (${JSON.stringify(on)})`)
    assert.equal(on.state, 'running', `${look}: its glow runs`)
    assert.equal(on.run, false, `${look}: no state mark on a chat at work`)
    assert.equal(await node(idle.id).getAttribute('data-state') === 'working', false)
    assert.equal(off.halo, 'none', `${look}: an idle chat stands still (${JSON.stringify(off)})`)
    assert.equal(off.ping, 'none', `${look}: no pulse on an idle chat`)
  }
  const shoot = async name => { const box = await node(mescit.id).locator('.ut-hub-wrap').boundingBox(); await page.waitForTimeout(1200); await page.screenshot({ path: path.join(shots, name), clip: { x: box.x - 40, y: box.y - 40, width: box.width + 80, height: box.height + 150 } }) }
  const looks = await page.evaluate(() => ({ appearance: document.documentElement.dataset.appearance, scheme: document.documentElement.dataset.scheme }))
  await page.evaluate(() => { document.documentElement.dataset.appearance = 'mercan'; document.documentElement.dataset.scheme = 'dark' })
  await shoot('ultra-calisan-dugum-mercan.png')
  await checkMotion('mercan')
  await page.evaluate(({ appearance, scheme }) => {
    const html = document.documentElement
    if (appearance === undefined) delete html.dataset.appearance; else html.dataset.appearance = appearance
    if (scheme === undefined) delete html.dataset.scheme; else html.dataset.scheme = scheme
  }, looks)
  await shoot('ultra-calisan-dugum.png')
  await checkMotion('default')

  // A message missed: off this screen it leaves a mark, and hovering clears it.
  await page.evaluate(() => { window.location.hash = '#/etiketler' });
  await page.waitForFunction(() => !document.querySelector('.ut-screen'));
  await call('POST', `/gui/${anasayfa.id}/send`, { text: 'echo:Metinler bitti, 8 başlık sadeleşti.' });
  await new Promise(resolve => setTimeout(resolve, 2200));
  await page.evaluate(() => { window.location.hash = '#/ultra-takip' });
  await node(anasayfa.id).locator('.ut-mark-msg').waitFor();
  await node(anasayfa.id).locator('.ut-hub').hover();
  await node(anasayfa.id).locator('.ut-mark-msg').waitFor({ state: 'detached' });
  await node(anasayfa.id).locator('.ut-bubble', { hasText: 'Metinler bitti' }).waitFor();
  await page.mouse.move(5, 500);

  // The last message of finished work: a red dot and "Yeni sonuç" that stay until it is read; it counts as waiting
  // for the user ("Senden beklenen").
  set(anasayfa, { helpers: [] });
  await call('POST', `/gui/${manav.id}/send`, { text: 'echo:## ✅ Yapılanlar\nÜç seviyenin dokuları bitti.\n\n## 👉 Senden beklenen\nOyunda dene.' });
  await node(manav.id).locator('.ut-dot').waitFor();
  assert.equal(await node(manav.id).getAttribute('data-state'), 'final');
  await node(manav.id).locator('.ut-bubble.final').waitFor();
  const chip = state => page.locator(`.ut-chip[data-filter="${state}"]`);
  await page.waitForFunction(() => /Senden beklenen\s*[1-9]/.test(document.querySelector('.ut-chip[data-filter="waiting"]')?.textContent || ''));
  await page.waitForTimeout(2500);
  assert.equal(await node(manav.id).locator('.ut-dot').count(), 1, 'the dot of a result stays');
  assert.equal(await node(manav.id).locator('.ut-dot').evaluate(dot => getComputedStyle(dot, '::after').content), 'none', 'the dot of a result stands still');
  assert.ok(await page.locator('.ws-row .ws-badge').count() >= 1, 'the left bar counts it');

  // The unread dot and the review label sit on different edges of the circle.
  const result = node(manav.id);
  const badge = result.locator('.ut-status');
  assert.equal(await badge.count(), 0, 'a result without a status has no badge');
  assert.equal(await result.locator('.ut-mark.ok').count(), 0, 'the finished tick is gone');
  await call('PATCH', `/sessions/${manav.id}`, { mark: 'red' });
  await call('PATCH', `/sessions/${manav.id}`, { tag: 'blue', enabled: true });
  await call('POST', '/settings', { chatTags: { listNames: true, marks: { red: { name: 'Düzeltilecek' } } } });
  await badge.getByText('Düzeltilecek').waitFor();
  await result.locator('.ut-tags [data-tag="m:blue"]').waitFor();
  assert.equal(await result.locator('.ut-tags [data-tag="m:red"]').count(), 0, 'the review label appears only on the circle');
  assert.equal(await page.locator('.ut-tagbar [data-tag-filter="m:red"]').count(), 1, 'the review label can still be filtered');
  const dot = result.locator('.ut-dot');
  const assertOnRim = async (item, lower) => {
    const [hub, box] = await Promise.all([result.locator('.ut-hub').boundingBox(), item.boundingBox()]);
    const dx = box.x + box.width / 2 - (hub.x + hub.width / 2);
    const dy = box.y + box.height / 2 - (hub.y + hub.height / 2);
    assert.ok(dx > 0 && (lower ? dy > 0 : dy < 0), 'the mark sits on the intended side');
    assert.ok(Math.abs(Math.hypot(dx, dy) - hub.width / 2) < 4, 'the mark touches the rim');
  };
  await assertOnRim(dot, false);
  await assertOnRim(badge, true);
  const [labelBox, nextAgent] = await Promise.all([badge.boundingBox(), node(anim.id).locator('.ut-agent-badge').boundingBox()]);
  assert.ok(labelBox.x + labelBox.width < nextAgent.x, 'the label leaves room for the next chat’s agent badge');
  const badgeShots = process.env.ATOLYE_ROZET_SHOTS;
  if (badgeShots) {
    await mkdir(badgeShots, { recursive: true });
    await page.screenshot({ path: path.join(badgeShots, 'ultra-rozet-isimler-acik.png'), animations: 'disabled' });
  }
  await call('POST', '/settings', { chatTags: { listNames: false } });
  await result.locator('.ut-status:not(.named)').waitFor();
  assert.equal(await badge.locator('span').count(), 0);
  assert.equal(await badge.getAttribute('title'), 'Düzeltilecek', 'the icon still has the label name on hover');
  assert.equal(await dot.count(), 1);
  await assertOnRim(badge, true);
  if (badgeShots) await page.screenshot({ path: path.join(badgeShots, 'ultra-rozet-isimler-kapali.png'), animations: 'disabled' });
  await call('POST', '/settings', { chatTags: { listNames: true } });

  // Opening it big beside the map reads it: the dot goes, "Bitti" stays, the whole message shows.
  const side = page.locator('#ultra-chat-side');
  await node(manav.id).locator('.ut-hub').click();
  await side.waitFor();
  await side.getByText('Oyunda dene').first().waitFor();
  await node(manav.id).locator('.ut-dot').waitFor({ state: 'detached' });
  await page.waitForFunction(id => document.querySelector(`.ut-node[data-chat-id="${id}"]`)?.dataset.state === 'done', manav.id);
  assert.equal(live(manav.id).unread, false, 'read in Chats too');
  await badge.getByText('Düzeltilecek').waitFor();
  await call('PATCH', `/sessions/${manav.id}`, { mark: null });
  await badge.waitFor({ state: 'detached' });
  await call('PATCH', `/sessions/${manav.id}`, { tag: 'blue', enabled: false });
  await page.screenshot({ path: path.join(shots, 'ultra-sonuc.png') });
  await side.locator('.uc-close').click();
  await side.waitFor({ state: 'detached' });

  // A question: the circle waits, and the question is answered in the chat opened beside the map.
  await call('POST', `/gui/${anim.id}/send`, { text: 'ask-question' });
  await page.waitForFunction(id => document.querySelector(`.ut-node[data-chat-id="${id}"]`)?.dataset.state === 'waiting', anim.id);
  await node(anim.id).locator('.ut-bubble.ask').waitFor();
  await page.screenshot({ path: path.join(shots, 'ultra-soru.png') });
  await node(anim.id).locator('.ut-hub').click();
  await side.locator('.cf-chip', { hasText: 'Unity' }).waitFor();
  // A single choice goes on to the next question by itself.
  await side.locator('.cf-chip', { hasText: 'Unity' }).click();
  await side.locator('.cf-chip', { hasText: 'Android' }).click();
  await side.locator('.cf-btn.primary').click();
  await page.waitForFunction(id => document.querySelector(`.ut-node[data-chat-id="${id}"]`)?.dataset.state !== 'waiting', anim.id);
  await side.locator('.uc-close').click();
  await side.waitFor({ state: 'detached' });

  // The status buttons fade the rest.
  await chip('working').click();
  assert.ok(await page.locator('.ut-node.dim').count() > 0);
  await chip('working').click();
  assert.equal(await page.locator('.ut-node.dim').count(), 0);
  // Approved D concept: only the bold work title below the round hub. The project
  // remains in its tooltip; helpers keep their model indicators, finished ones dim.
  assert.equal(await page.locator('.ut-world .ut-node').count(), 4);
  assert.equal(await page.locator('.ut-job-node .ut-meta').count(), 0, 'no secondary text below the work title');
  assert.deepEqual(await page.locator('.ut-world .ut-job-node .ut-text').evaluateAll(items => items.map(item => item.title.split(' · ')[0]).sort()), ['Örnek Oyun', 'Örnek Oyun', 'Örnek Oyun', 'Örnek Oyun'].sort());
  assert.ok(await node(mescit.id).locator('.ut-name').evaluate(item => Number(getComputedStyle(item).fontWeight) >= 700), 'work title has priority');
  // A sub-agent without a model of its own shows its chat's; one running Codex from a Claude chat's shell shows Codex,
  // not the chat's Fable (2026-11-23).
  set(mescit, { activity: 'working', lastInputAt: new Date().toISOString(), runModel: 'claude-fable-5-2', helpers: [helper('h1', 'working', 'Modelleme'), helper('h2', 'done', 'Doku taraması', 'claude-haiku-5-5'), helper('h3', 'working', 'Unity aktarımı'), helper('h4', 'working', 'Kontrol', null), { ...helper('h5', 'working', 'Codex ile konsept', null), agent: 'codex', kind: 'Codex' }] });
  await page.waitForFunction(id => document.querySelectorAll(`.ut-node[data-chat-id="${id}"] .ut-sat`).length === 5, mescit.id);
  assert.equal(await node(mescit.id).locator('.ut-sat.off').count(), 1);
  assert.deepEqual(await node(mescit.id).locator('.ut-sat-m').allInnerTexts(), ['Sonnet', 'Haiku', 'Sonnet', 'Fable', 'Codex']);
  assert.doesNotMatch(await node(mescit.id).locator('.ut-sat').nth(4).getAttribute('title'), /Fable/, 'a Codex sub-agent is not given its chat’s model');
  // A chat's helper of the other agent (run_helper, 2026-11-24) is a small helper node under it, never a chat circle of its own.
  assert.equal(await page.locator('.ut-world .ut-node').count(), 4, 'the Codex helper is no chat of its own');
  assert.match(await node(mescit.id).locator('.ut-sat').nth(4).getAttribute('title'), /Codex ile konsept/);
  set(mescit, { runModel: 'claude-opus-5-5', helpers: [helper('h1', 'working', 'Modelleme'), helper('h2', 'done', 'Doku taraması', 'claude-haiku-5-5'), helper('h3', 'working', 'Unity aktarımı')] });
  await page.waitForFunction(id => document.querySelectorAll(`.ut-node[data-chat-id="${id}"] .ut-sat`).length === 3, mescit.id);
  // A bubble shows what a chat at work says, then goes.
  await call('POST', `/gui/${mescit.id}/send`, { text: 'echo:Gövde bitti, kubbe sırada.' });
  await node(mescit.id).locator('.ut-bubble.live', { hasText: 'Gövde bitti' }).waitFor();
  await node(mescit.id).locator('.ut-bubble.live').waitFor({ state: 'detached', timeout: 12000 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(shots, 'ultra-tuval.png') });
  const saved = async () => (await call('GET', '/bootstrap')).settings.ultra;
  assert.equal((await saved()).view, 'free');
  assert.equal(Object.keys((await saved()).places).length, 4);

  // Moving an icon keeps its place and opens nothing; a click opens the chat.
  const hub = await node(manav.id).locator('.ut-hub').boundingBox();
  const before = (await saved()).places[manav.id];
  await page.mouse.move(hub.x + 40, hub.y + 40);
  await page.mouse.down();
  await page.mouse.move(hub.x + 100, hub.y + 77, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  const after = (await saved()).places[manav.id];
  assert.ok(after.x !== before.x || after.y !== before.y, 'the icon moved');
  assert.equal(after.x % 12, 0, 'on the grid');
  assert.equal(await side.count(), 0, 'moving does not open the chat');
  // A click opens the chat itself big on the right (2026-11-20), as Beyin's node does.
  await node(manav.id).locator('.ut-hub').click();
  await side.waitFor();
  await side.locator('.uc-close').click();
  await side.waitFor({ state: 'detached' });

  // Dropped on another icon it slides off it.
  const a = await node(anim.id).locator('.ut-hub').boundingBox(), b = await node(mescit.id).locator('.ut-hub').boundingBox();
  await page.mouse.move(a.x + 40, a.y + 40);
  await page.mouse.down();
  await page.mouse.move(b.x + 46, b.y + 46, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  const places = (await saved()).places, one = places[anim.id], two = places[mescit.id];
  assert.ok(Math.abs(one.x - two.x) >= 196 || Math.abs(one.y - two.y) >= 150, 'icons do not sit on each other');

  // Moving the screen: the wheel zooms around the pointer, dragging empty space moves it.
  const zoomText = () => page.locator('.ut-zoom span').innerText();
  const start = await zoomText();
  const anchor = await node(anasayfa.id).locator('.ut-hub').boundingBox();
  const center = { x: anchor.x + anchor.width / 2, y: anchor.y + anchor.height / 2 };
  await page.mouse.move(center.x, center.y);
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(150);
  assert.notEqual(await zoomText(), start, 'the wheel zooms');
  const moved = await node(anasayfa.id).locator('.ut-hub').boundingBox();
  assert.ok(Math.hypot(moved.x + moved.width / 2 - center.x, moved.y + moved.height / 2 - center.y) < 3, 'the point under the pointer stays');
  const stage = await page.locator('.ut-free').boundingBox();
  const grab = { x: stage.x + stage.width / 2, y: stage.y + stage.height - 70 };
  const worldBefore = await page.locator('.ut-world').evaluate(element => element.style.transform);
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x - 40, grab.y - 20, { steps: 3 });
  await page.mouse.up();
  assert.notEqual(await page.locator('.ut-world').evaluate(element => element.style.transform), worldBefore, 'dragging moves the screen');

  // Work off screen: finished or waiting work becomes an arrow on the edge, and the arrow goes there.
  const edgeIcons = [[mescit, 'sound'], [manav, 'gamepad'], [anim, 'video'], [anasayfa, 'book']];
  await call('POST', '/settings', { ultra: { icons: Object.fromEntries(edgeIcons.map(([chat, icon]) => [chat.id, icon])) } });
  await node(anim.id).locator('.ut-hub > svg[data-ultra-job-icon="video"]').waitFor();
  await call('POST', `/gui/${anim.id}/send`, { text: 'echo:Yürüyüş bitti.' });
  await node(anim.id).locator('.ut-dot').waitFor();
  await page.mouse.move(stage.x + 400, stage.y + 300);
  for (let index = 0; index < 8; index++) await page.mouse.wheel(0, -300);
  await page.waitForTimeout(150);
  const far = { x: stage.x + 200, y: stage.y + stage.height - 60 };
  await page.mouse.move(far.x, far.y);
  await page.mouse.down();
  await page.mouse.move(far.x - 1400, far.y - 1000, { steps: 4 });
  await page.mouse.up();
  await page.locator('.ut-edge').first().waitFor();
  await page.screenshot({ path: path.join(shots, 'ultra-kenar-oku.png') });
  // Lights rest where they cannot be seen.
  await page.waitForFunction(() => document.querySelectorAll('.ut-node[data-off]').length > 0);
  assert.equal(await page.locator('.ut-node[data-off] .ut-halo').first().evaluate(element => getComputedStyle(element).animationPlayState), 'paused');
  const offWork = await page.locator('.ut-edge').first().getAttribute('title');
  const edge = page.locator('.ut-edge').and(page.getByTitle(offWork, { exact: true }));
  const expectedIcon = edgeIcons.find(([chat]) => chat.name === offWork)?.[1];
  assert.ok(expectedIcon, 'the off-screen chat has a manual icon choice');
  assert.equal(await edge.locator('svg[data-ultra-job-icon]').getAttribute('data-ultra-job-icon'), expectedIcon);
  await edge.click();
  await page.waitForTimeout(700);
  const inView = await page.evaluate(name => { const hub = document.querySelector(`.ut-node:has(.ut-name[title="${name}"]) .ut-hub`).getBoundingClientRect(), area = document.querySelector('.ut-free').getBoundingClientRect(); return hub.left >= area.left && hub.right <= area.right && hub.top >= area.top && hub.bottom <= area.bottom }, offWork);
  assert.equal(inView, true, 'the arrow brings the work into view');

  // The small map moves the screen; "fit" shows everything.
  const worldNow = await page.locator('.ut-world').evaluate(element => element.style.transform);
  const map = await page.locator('.ut-minimap').boundingBox();
  await page.mouse.click(map.x + 20, map.y + 20);
  assert.notEqual(await page.locator('.ut-world').evaluate(element => element.style.transform), worldNow, 'the map moves the screen');
  await page.locator('[aria-label="Hepsini sığdır"]').click();
  await page.waitForTimeout(600);
  const allIn = await page.evaluate(() => { const area = document.querySelector('.ut-free').getBoundingClientRect(); return [...document.querySelectorAll('.ut-hub')].every(item => { const hub = item.getBoundingClientRect(); return hub.left >= area.left && hub.right <= area.right && hub.top >= area.top && hub.bottom <= area.bottom }) });
  assert.equal(allIn, true);

  // Places and the view survive a reload.
  const kept = (await saved()).places;
  await page.reload();
  await page.locator('.ut-free').waitFor();
  await page.locator('.ut-world .ut-node').first().waitFor();
  assert.deepEqual((await saved()).places, kept);
  assert.equal(await node(anim.id).evaluate((element, x) => element.style.left === `${x}px`, kept[anim.id].x), true, 'drawn where it was left');
  // A sub-chat (opened by another chat with open_chat, the user 2026-11-24) stands beside its opener with a line to it,
  // no Beyin needed; its own sub-chat hangs on it the same way. Moving the opener takes them along; the chat list puts
  // them under it, indented. With the opener gone it stays free, without a line.
  await page.locator('[aria-label="Hepsini sığdır"]').click();
  await page.waitForTimeout(600);
  const now = () => new Date().toISOString();
  const sub = await make('Mescit kubbe alt işi', kasaba), deep = await make('Kubbe doku alt işi', kasaba);
  set(sub, { open: true, status: 'running', hasConversation: true, activity: 'working', lastInputAt: now(), openedBy: { id: mescit.id, name: mescit.name, beyin: false } });
  set(deep, { open: true, status: 'running', hasConversation: true, activity: 'working', lastInputAt: now(), openedBy: { id: sub.id, name: sub.name, beyin: false } });
  await node(sub.id).waitFor(); await node(deep.id).waitFor();
  const wire = id => page.locator(`.ub-wires [data-wire="s:${id}"] path.ub-wire.sub`);
  await wire(sub.id).waitFor({ state: 'attached' }); await wire(deep.id).waitFor({ state: 'attached' });
  const subEnds = (id, from) => page.evaluate(({ id, from }) => {
    const path = document.querySelector(`.ub-wires [data-wire="s:${id}"] path`), svg = path.ownerSVGElement.getBoundingClientRect(), length = path.getTotalLength()
    const a = path.getPointAtLength(0), b = path.getPointAtLength(length)
    const hub = chat => { const r = document.querySelector(`[data-chat-id="${chat}"] .ut-hub`).getBoundingClientRect(); return { x: r.left + r.width / 2 - svg.left, y: r.top + r.height / 2 - svg.top, r: r.width / 2 } }
    const start = hub(from), end = hub(id)
    return { start: Math.hypot(a.x - start.x, a.y - start.y) - start.r, end: Math.hypot(b.x - end.x, b.y - end.y) - end.r }
  }, { id, from });
  for (const [id, from] of [[sub.id, mescit.id], [deep.id, sub.id]]) {
    const gaps = await subEnds(id, from);
    assert.ok(gaps.start > 0 && gaps.start < 14 && gaps.end > 0 && gaps.end < 14, `the sub-chat's line runs from its opener's edge to its own (${JSON.stringify(gaps)})`);
  }
  const placesNow = (await saved()).places, gap = (a, b) => Math.hypot(placesNow[a].x - placesNow[b].x, placesNow[a].y - placesNow[b].y);
  assert.ok(gap(mescit.id, `b:${sub.id}`) < 420, `the sub-chat stands beside its opener (${gap(mescit.id, `b:${sub.id}`)})`);
  assert.ok(gap(`b:${sub.id}`, `b:${deep.id}`) < 420, 'the chain goes on beside it');
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(shots, 'ultra-alt-sohbet-ip.png') });
  // Dragging the opener takes its sub-chats along, by as much as it moved.
  const opener = await node(mescit.id).locator('.ut-hub').boundingBox(), was = (await saved()).places;
  await page.mouse.move(opener.x + opener.width / 2, opener.y + opener.height / 2);
  await page.mouse.down();
  await page.mouse.move(opener.x + opener.width / 2 + 90, opener.y + opener.height / 2 + 48, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  const went = (await saved()).places, by = key => ({ x: went[key].x - was[key].x, y: went[key].y - was[key].y });
  assert.ok(by(mescit.id).x || by(mescit.id).y, 'the opener moved');
  assert.deepEqual(by(`b:${sub.id}`), by(mescit.id), 'its sub-chat moved with it');
  assert.deepEqual(by(`b:${deep.id}`), by(mescit.id), 'and the next one down');
  // The chat list: each under its opener, indented one step more.
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  await unfold();
  await row('Mescit kubbe alt işi').waitFor();
  const listed = await page.locator('.side-chat').evaluateAll(items => items.map(item => ({ id: item.dataset.chatId, depth: Number(item.dataset.subDepth || 0) })));
  const at = id => listed.findIndex(item => item.id === id);
  assert.equal(at(sub.id), at(mescit.id) + 1, 'the sub-chat comes right under its opener');
  assert.equal(at(deep.id), at(sub.id) + 1);
  assert.deepEqual([listed[at(mescit.id)].depth, listed[at(sub.id)].depth, listed[at(deep.id)].depth], [0, 1, 2]);
  assert.ok(await row('Kubbe doku alt işi').evaluate(item => parseFloat(getComputedStyle(item).marginLeft)) > await row('Mescit kubbe alt işi').evaluate(item => parseFloat(getComputedStyle(item).marginLeft)), 'indented one step more');
  await page.locator('.chat-sidebar').screenshot({ path: path.join(shots, 'ultra-alt-sohbet-liste.png') });
  await page.goto(`${service.urls.workspace}#/ultra-takip`);
  await node(sub.id).waitFor();
  // The opener archived: the sub-chat stays where it stood, free, and only its own sub-chat's line is left.
  set(mescit, { archived: true });
  await node(mescit.id).waitFor({ state: 'detached' });
  await wire(sub.id).waitFor({ state: 'detached' });
  assert.equal(await node(sub.id).count(), 1, 'the sub-chat stays on the map');
  await wire(deep.id).waitFor({ state: 'attached' });
  assert.equal(await page.locator('[data-team-id="b:beyin"]').count(), 0, 'no Beyin to join it to');
  set(mescit, { archived: false });
  await node(mescit.id).waitFor();
  await wire(sub.id).waitFor({ state: 'attached' });

  // Stopping following (the circle's menu) leaves the chat.
  await node(mescit.id).locator('.ut-hub').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Takipten çıkar (sohbet silinmez)' }).click();
  await node(mescit.id).waitFor({ state: 'detached' });
  assert.ok(service.sessions.items.has(mescit.id), 'the chat stays');

  // The Home page offers the screen.
  await page.evaluate(() => { window.location.hash = '' });
  await page.locator('.hs-root').getByText('Komuta Merkezi', { exact: true }).waitFor();
  await page.screenshot({ path: path.join(shots, 'ultra-ana-sayfa.png') });

  assert.deepEqual(errors, []);
  console.log('Ultra Takip: OK');
} finally {
  await browser?.close();
  await service?.close();
}
