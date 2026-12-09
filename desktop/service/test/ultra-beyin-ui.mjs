// Beyin on Ultra Takip (TOA-184; new layout approved 2026-11-11, workspace/maketler/atolye/ultra-takip-yeni-duzen.html)
// in a real browser, with an isolated service and a fake Claude (no AI is called). The map is the only view (Project
// clusters went on 2026-11-24); the older "Beyin üst panelde" / "Beyin ağacı" pick is gone and a saved one falls back
// quietly. Beyin's chat stands on the right as the Chats screen's own chat (history, a picture in a message, a question
// with buttons pinned as "Senden beklenen", the message box); it opens, closes and keeps its width. The map has Beyin's
// node, short lines to the chats it opened, dashed ones to its sub-agents, and each chat's group badge. A sub-agent's own
// conversation opens read-only in the chat's place. Run after a UI build (npm run build, or ATOLYE_UI_DIR).
// ATOLYE_SHOTS=<folder> saves the mockup's pictures: serbest-tuval-1920/1280.png.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { chatPlaceKey } from '../chat-layout.mjs';
import { sleep } from '../util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache', 'ultra-beyin-ui-'));
const shots = process.env.ATOLYE_SHOTS ? path.resolve(process.env.ATOLYE_SHOTS) : null;
if (shots) await mkdir(shots, { recursive: true });
const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, name) }); };
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), kasaba = path.join(base, 'TevhidKasabasi'), studyo = path.join(base, 'Studyo');
for (const dir of [path.join(repo, 'workspace'), kasaba, studyo]) await mkdir(dir, { recursive: true });
const card = (id, title, folder) => ({ id, title, folder: id, category: 'Proje', status: 'active', created: '2026-11-01', updated: '2026-11-01', steps: [], project: { kind: 'game', path: folder } });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [card('proje-kasaba', 'Örnek Oyun', kasaba), card('proje-studyo', 'Atölye', studyo)] }));
// A picture Beyin puts in its message (a warm mosque reference, drawn here).
const picture = path.join(kasaba, 'mescit-referans.svg');
await writeFile(picture, `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="420" viewBox="0 0 960 420"><rect width="960" height="420" fill="#f6e8d4"/><rect x="250" y="190" width="460" height="190" fill="#efd9b8" stroke="#c9a77a" stroke-width="6"/><path d="M380 190a100 100 0 0 1 200 0Z" fill="#d9b37c"/><rect x="440" y="270" width="80" height="110" rx="40" fill="#8a5a33"/><rect x="700" y="90" width="34" height="290" fill="#e6cda6" stroke="#c9a77a" stroke-width="5"/><circle cx="717" cy="80" r="20" fill="#d9b37c"/><rect x="0" y="380" width="960" height="40" fill="#cfe0a8"/></svg>`);

const durum = ['Mescid grubundaki dört işi kontrol ettim. **Büyük mescit 3B modeli** ve **v10 ahşap kapı modeli** üzerinde çalışma sürüyor. v9’un Unity aktarımı tamamlandı.',
  'Yeni konseptte mevcut mescidin sıcak renklerini ve sade girişini koruyoruz. Konuştuğumuz referansı buraya da bırakıyorum.', `![Mescit · mevcut tasarım referansı](${picture.replace(/\\/g, '/')})`].join('\n\n');
const karar = ['**İki kararın bekliyor.** Yeni mescit konseptindeki giriş oranları için onayın gerekiyor. Arazi sohbetinde ise mescidin önündeki açık alanın genişliği soruluyor.',
  '- ✓ v9 Unity aktarımı tamam. Model yerinde ve malzemeler bağlı.', '- 🎨 Alt ajanım Sanat Yönetmeni, kapının ahşap tonunu mevcut mescit paletiyle karşılaştırıyor. Raporu bu konuşmaya gelecek.',
  '', 'Önce konsept kararını kapatalım. Onayın ardından 3B model sohbetine seçtiğin giriş oranlarını ileteceğim.'].join('\n');
const script = {
  'Mescit işlerinde son durum ne?': { say: durum },
  'Girişi koruyalım. Şu anda benden beklenen nedir?': { say: karar, ask: { questions: [{ question: 'Yeni mescit konseptinde mevcut giriş oranları korunsun mu?', header: 'Giriş', multiSelect: false, options: [{ label: 'Girişi koru', description: '' }, { label: 'Girişi genişlet', description: '' }] }] }, then: '✅ Tamam, {answer}: 3B model sohbetine iletiyorum.' },
};
const scriptFile = path.join(base, 'script.json');
await writeFile(scriptFile, JSON.stringify(script));
process.env.FAKE_CLAUDE_SCRIPT = scriptFile;

let service, browser;
try {
  service = await createService({ repo, uiDir, mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }), codexGuiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-codex.mjs')] }) });
  const call = async (method, url, data) => {
    const response = await fetch(`${service.origin}/api${url}`, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
    const value = await response.json();
    assert.equal(response.ok, true, `${url}: ${response.status} ${value.error || ''}`);
    return value;
  };
  const until = async (check, timeout = 10000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(50); } };
  const live = id => service.sessions.items.get(id);
  const set = (chat, values) => { Object.assign(live(chat.id), values); service.sessions.changed(live(chat.id)); };
  const make = (name, cwd, agent = 'claude') => service.sessions.create({ agent, view: 'gui', name, cwd });
  const ago = minutes => new Date(Date.now() - minutes * 60000).toISOString();
  const helper = (id, state, task, extra = {}) => ({ id, agentId: null, agent: null, kind: 'general-purpose', task, prompt: '', model: 'claude-opus-5-5', ranModel: null, background: true, state, startedAt: ago(state === 'working' ? 2 : 12), endedAt: state === 'working' ? null : ago(1), result: '', ...extra });
  const role = (id, state, task, file, extra) => helper(id, state, task, { prompt: `Read C:\\Users\\x\\beyin\\kalfalar\\${file}.md and do the work.`, ...extra });

  const beyin = await make('Beyin', repo);
  const opener = { id: beyin.id, name: 'Beyin' };
  const running = { open: true, status: 'running', hasConversation: true };
  const working = extra => ({ ...running, activity: 'working', lastInputAt: ago(6), runModel: 'claude-opus-5-5', ...extra });
  const waiting = extra => ({ ...running, activity: 'waiting', lastInputAt: ago(3), ...extra });
  const done = extra => ({ ...running, activity: 'idle', lastOutputAt: ago(30), updatedAt: ago(30), lastInputAt: ago(31), lastResultSeenAt: ago(1), completionVersion: 1, completionSeenVersion: 1, ...extra });
  const concept = await make('Yeni mescit konsepti', kasaba), big = await make('Büyük mescit 3B modeli', kasaba, 'codex'), door = await make('Mescit v10 ahşap kapı modeli', kasaba);
  const unity = await make('Mescit v9 Unity aktarımı', kasaba, 'codex'), land = await make('Mescit çevresi ve arazi', kasaba), notes = await make('Kasaba genel notları', kasaba);
  const ultraWork = await make('Ultra Takip yeni düzeni', studyo, 'codex'), usage = await make('Atölye kullanım notları', studyo);
  set(concept, waiting({ openedBy: opener, preview: 'Giriş oranları korunsun mu?' }));
  set(big, working({ openedBy: opener }));
  set(door, working({ helpers: [helper('d1', 'working', 'Ahşap doku', { model: 'claude-sonnet-5-5', background: false, startedAt: new Date().toISOString() })] }));
  set(unity, done());
  set(land, waiting({ preview: 'Önündeki açık alan ne kadar geniş olsun?' }));
  set(notes, done());
  set(ultraWork, working({ openedBy: opener }));
  set(usage, done());
  // The user's groups, as the chat list makes them (chat-layout.json).
  const town = chatPlaceKey(kasaba), studio = chatPlaceKey(studyo);
  const folder = (id, place, title, glyph, color) => ({ type: 'create', folder: { id, place, title, glyph, color } });
  const put = (chat, id) => ({ type: 'placeChat', chat: chat.id, folder: id, list: id });
  await call('POST', '/chat-layout', { changes: [folder('mescid', town, 'Mescid', 'mosque', '#e0b13a'), folder('arazi', town, 'Arazi', 'tree', '#4cb782'), folder('ultra', studio, 'Ultra Takip', 'folder', '#9aa3ad'),
    put(concept, 'mescid'), put(big, 'mescid'), put(door, 'mescid'), put(unity, 'mescid'), put(land, 'arazi'), put(ultraWork, 'ultra')] });
  const followed = [concept, big, door, unity, land, notes, ultraWork, usage];
  // An older saved Beyin layout ("Beyin ağacı", the panel folded) falls back to the new default without a word.
  await call('POST', '/settings', { theme: 'murdum-sarayi', appearance: 'gamer', colorScheme: 'dark', accentColor: '#ff5b6e', ultra: { chats: followed.map(chat => chat.id), view: 'free', beyin: 'tree', beyinOpen: false } });
  const saved = async () => (await call('GET', '/bootstrap')).settings.ultra;
  assert.equal('beyin' in await saved(), false, 'the old pick is not kept');
  assert.equal((await saved()).beyinChat, true);

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  await page.goto(`${service.urls.workspace}#/ultra-takip`);
  const node = id => page.locator(`.ut-node[data-chat-id="${id}"]`);
  const side = page.locator('#ultra-beyin-chat');
  const wires = page.locator('.ub-wires [data-wire]');

  // No Beyin yet: the map (the switch has only Harita and İşler, 2026-11-25), no Beyin chat, the pill where it was.
  await node(concept.id).waitFor();
  assert.equal(await page.locator('.ut-seg button').count(), 2);
  assert.equal(await page.locator('.ut-screen[data-beyin]').count(), 0);
  assert.equal(await page.locator('.ub-side, .ub-wires, .ub-toggle').count(), 0);
  assert.equal(await page.locator('.voice-nose').isVisible(), true);

  // Marked: the Beyin chat stands on the right; no other view, no "Beyin üst panelde".
  await call('PATCH', `/sessions/${beyin.id}`, { conductor: true });
  await side.waitFor();
  assert.equal(await page.locator('.ut-seg button').count(), 2);
  assert.equal(await page.getByText('Beyin üst panelde').count() + await page.getByText('Beyin ağacı').count(), 0);
  assert.equal(await page.locator('.voice-nose').isVisible(), false, 'the pill steps aside');
  assert.equal(await page.locator('.ub-toggle').getAttribute('aria-expanded'), 'true');
  assert.equal(await side.locator('.agent-chat').count(), 1, "the Chats screen's own chat");
  assert.equal(await node(beyin.id).count(), 0, 'Beyin is not a coordinator here');

  // A whole conversation: history, a picture in a message, a question with buttons pinned above the message box.
  const box = side.locator('textarea');
  await box.fill('Mescit işlerinde son durum ne?'); await box.press('Enter');
  await side.locator('.agent-markdown', { hasText: 'Mescid grubundaki dört işi' }).waitFor();
  await side.locator('.agent-messages img').first().waitFor();
  await until(async () => !(await call('GET', `/gui/${beyin.id}`)).working);
  await box.fill('Girişi koruyalım. Şu anda benden beklenen nedir?'); await box.press('Enter');
  const pinned = side.locator('.agent-pinned-ask');
  await pinned.locator('button', { hasText: 'Girişi koru' }).waitFor();
  assert.match(await pinned.locator(':scope > h3').innerText(), /Senden beklenen/);
  assert.equal(await side.locator('.agent-messages button', { hasText: 'Girişi koru' }).count(), 0, 'the question shows once, pinned');
  assert.match(await side.locator('.agent-messages').innerText(), /Mescit işlerinde son durum ne\?[\s\S]*Girişi koruyalım/, 'the history stays');
  assert.match(await side.locator('.ub-side-head').innerText(), /Beyin\s+Seni bekliyor/);

  // Beyin's sub-agent joins the map; Beyin's small face on the chats it opened.
  set(beyin, { helpers: [role('s1', 'working', 'Kapı paleti kontrolü', 'sanat-yonetmeni')] });
  assert.equal(await node(concept.id).locator('.ut-by-beyin .beyin-face').count(), 1, "Beyin's small face on its circle");
  assert.equal(await node(door.id).locator('.ut-by-beyin').count(), 0);
  assert.match(await page.locator('.ut-foot').innerText(), /8 sohbet · 2 proje[\s\S]*Beyin’in açtığı iş/);
  // The filters: Tümü, Çalışıyor, Senden beklenen, Bitti.
  assert.deepEqual((await page.locator('.ut-chip').allInnerTexts()).map(text => text.replace(/\s+/g, ' ')), ['Tümü 8', 'Çalışıyor 3', 'Senden beklenen 2', 'Bitti 3']);
  await page.locator('.ut-chip[data-filter="waiting"]').click();
  assert.equal(await page.locator('.ut-node[data-chat-id].dim').count(), 6);
  await page.locator('.ut-chip[data-filter="all"]').click();
  assert.equal(await page.locator('.ut-node[data-chat-id].dim').count(), 0);
  // Search: by a chat, a project or a group; the others fade.
  await page.getByRole('button', { name: 'Sohbet ara' }).click();
  await page.locator('.ut-search input').fill('arazi');
  const shownNames = () => page.locator('.ut-node[data-chat-id]:not(.dim) .ut-name').evaluateAll(items => items.map(item => item.getAttribute('title')));
  await until(async () => (await shownNames()).join('|') === 'Mescit çevresi ve arazi').catch(() => {});
  assert.deepEqual(await shownNames(), ['Mescit çevresi ve arazi']);
  await page.locator('.ut-search input').press('Escape');
  await until(async () => await page.locator('.ut-node[data-chat-id].dim').count() === 0).catch(() => {});
  assert.equal(await page.locator('.ut-node[data-chat-id].dim').count(), 0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(500);
  await until(async () => await pinned.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight) && await box.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight)).catch(() => {});
  assert.ok(await pinned.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight), '1280×800: the question stays in sight');
  assert.ok(await box.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight), '1280×800: the message box stays in sight');

  // The map: Beyin's node, short lines to the chats it opened, a dashed one to its sub-agent; group badges.
  await page.locator('.ut-free').waitFor();
  await page.locator('.ut-world [data-team-id="b:beyin"]').waitFor();
  await page.locator('.ut-world [data-team-id="b:s1"]').waitFor();
  // While Beyin or a sub-agent works only the glow moves: no state mark on the rim (2026-11-25).
  assert.equal(await page.locator('.ut-world [data-team-id="b:s1"]').getAttribute('data-state'), 'working');
  assert.equal(await page.locator('.ut-world [data-team-id="b:s1"] .ut-mark').count(), 0, 'no state mark on a sub-agent at work');
  await shot(page, 'beyin-calisiyor.png');
  await until(async () => (await wires.count()) === 4);
  assert.deepEqual((await wires.evaluateAll(items => items.map(item => item.dataset.wire))).sort(), [concept.id, big.id, ultraWork.id, 'b:s1'].sort());
  assert.equal(await page.locator('.ub-wires [data-wire="b:s1"] path.helper').count(), 1, 'dashed to the sub-agent');
  assert.equal(await node(concept.id).locator('.ut-group-badge').getAttribute('title'), 'Grup: Mescid');
  assert.equal(await node(land.id).locator('.ut-group-badge').getAttribute('title'), 'Grup: Arazi');
  assert.equal(await node(notes.id).locator('.ut-group-badge').count(), 0, 'no group, no badge');
  // The group's badge takes the top left; Beyin's face moves to the circle's left side and the two do not cover each other.
  const [badgeBox, faceBox] = await Promise.all([node(concept.id).locator('.ut-group-badge').boundingBox(), node(concept.id).locator('.ut-hub > .ut-by-beyin').boundingBox()]);
  assert.ok(badgeBox.y + badgeBox.height <= faceBox.y + 1, `the face sits under the group badge (${JSON.stringify({ badgeBox, faceBox })})`);
  assert.equal(await node(concept.id).locator('.ut-meta').count(), 0, 'only the work title is permanent');
  assert.equal(await node(concept.id).locator('.ut-text').getAttribute('title'), 'Örnek Oyun · Seni bekliyor');
  // A line ends at the circles' edges and is short: from Beyin's edge to the chat's.
  const ends = id => page.evaluate(id => {
    const path = document.querySelector(`.ub-wires [data-wire="${id}"] path`), svg = path.ownerSVGElement.getBoundingClientRect(), length = path.getTotalLength()
    const a = path.getPointAtLength(0), b = path.getPointAtLength(length)
    const hub = sel => { const r = document.querySelector(`${sel} .ut-hub`).getBoundingClientRect(); return { x: r.left + r.width / 2 - svg.left, y: r.top + r.height / 2 - svg.top, r: r.width / 2 } }
    const from = hub('[data-team-id="b:beyin"]'), to = hub(`[data-chat-id="${id}"]`)
    return { start: Math.hypot(a.x - from.x, a.y - from.y) - from.r, end: Math.hypot(b.x - to.x, b.y - to.y) - to.r }
  }, id);
  const onEdges = ({ start, end }) => start > 0 && start < 14 && end > 0 && end < 14;
  await until(async () => onEdges(await ends(concept.id)));
  // A chat Beyin opened opens a sub-chat of its own (open_chat): the sub-chat's line runs from that chat, not from Beyin.
  const sub = await make('Büyük mescit kubbe alt işi', kasaba);
  set(sub, working({ openedBy: { id: big.id, name: big.name, beyin: false } }));
  await node(sub.id).waitFor();
  await page.locator(`.ub-wires [data-wire="s:${sub.id}"] path.ub-wire.sub`).waitFor({ state: 'attached' });
  assert.equal(await page.locator(`.ub-wires [data-wire="${sub.id}"]`).count(), 0, 'no line from Beyin to the sub-chat');
  assert.equal(await node(sub.id).locator('.ut-by-beyin').count(), 0, "no Beyin face on another chat's sub-chat");
  const subGaps = () => page.evaluate(({ id, from }) => {
    const path = document.querySelector(`.ub-wires [data-wire="s:${id}"] path`), svg = path.ownerSVGElement.getBoundingClientRect(), length = path.getTotalLength()
    const a = path.getPointAtLength(0), b = path.getPointAtLength(length)
    const hub = chat => { const r = document.querySelector(`[data-chat-id="${chat}"] .ut-hub`).getBoundingClientRect(); return { x: r.left + r.width / 2 - svg.left, y: r.top + r.height / 2 - svg.top, r: r.width / 2 } }
    const start = hub(from), end = hub(id)
    return { start: Math.hypot(a.x - start.x, a.y - start.y) - start.r, end: Math.hypot(b.x - end.x, b.y - end.y) - end.r }
  }, { id: sub.id, from: big.id });
  await until(async () => onEdges(await subGaps()));
  assert.match(await page.locator('.ut-canvas-legend').innerText(), /Alt sohbet/, 'the key names the sub-chat line');
  await page.locator('[aria-label="Hepsini sığdır"]').click();
  await page.waitForTimeout(700);
  await page.mouse.move(700, 1000);
  if (shots) await page.screenshot({ path: path.join(shots, 'alt-sohbet-ip-beyin.png') });
  set(sub, { archived: true });
  await node(sub.id).waitFor({ state: 'detached' });
  await until(async () => (await wires.count()) === 4);
  await page.locator('[aria-label="Hepsini sığdır"]').click();
  await page.waitForTimeout(700);
  await page.mouse.move(640, 790);
  await shot(page, 'serbest-tuval-1280.png');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(300);
  await page.locator('[aria-label="Hepsini sığdır"]').click();
  await page.waitForTimeout(700);
  await page.mouse.move(700, 1000);
  await shot(page, 'serbest-tuval-1920.png');

  // The chat closes and opens again, remembered; its width is set on its edge and kept after a reload.
  await page.locator('.ub-toggle').click();
  await side.waitFor({ state: 'detached' });
  await until(async () => (await saved()).beyinChat === false);
  await page.reload();
  await page.locator('.ut-free').waitFor();
  assert.equal(await side.count(), 0, 'closed stays closed');
  await page.locator('.ub-toggle').click();
  await side.waitFor();
  await until(async () => (await saved()).beyinChat === true);
  const before = (await side.boundingBox()).width;
  const grip = await page.locator('.ub-split').boundingBox();
  await page.mouse.move(grip.x + 4, grip.y + 200);
  await page.mouse.down();
  await page.mouse.move(grip.x - 116, grip.y + 200, { steps: 5 });
  await page.mouse.up();
  await until(async () => Math.abs((await saved()).beyinWidth - (before + 120)) <= 2);
  await page.reload();
  await side.waitFor();
  assert.ok(Math.abs((await side.boundingBox()).width - (before + 120)) <= 2, 'the width is kept');
  // A click on Beyin's node keeps the canvas as it is and opens nothing else.
  const camera = await page.locator('.ut-world').getAttribute('style');
  await page.locator('[data-team-id="b:beyin"] .ut-hub').click();
  assert.equal(await page.locator('.ut-world').getAttribute('style'), camera, 'the canvas does not move');

  // Answering on the right: a button answers the pinned question and the reply follows in the same conversation.
  await pinned.locator('button', { hasText: 'Girişi koru' }).click();
  const submit = pinned.locator('.cf-btn.primary');
  if (await submit.count()) await submit.click();
  await side.locator('.agent-markdown', { hasText: '3B model sohbetine iletiyorum' }).waitFor();
  await pinned.waitFor({ state: 'detached' });
  assert.equal((await call('GET', `/gui/${beyin.id}`)).messages.some(message => message.permission?.status === 'pending'), false);
  // "Aa" makes the words larger.
  const size = () => side.locator('.agent-markdown').last().evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await side.getByRole('button', { name: 'Yazı boyutunu büyüt' }).click();
  assert.ok(await size() > normal, 'larger type');
  await side.getByRole('button', { name: 'Yazı boyutunu büyüt' }).click();

  // A sub-agent opens its own conversation, read-only, in the chat's place; one without a record opens the Beyin chat
  // where Beyin started it.
  process.env.CLAUDE_CONFIG_DIR = path.join(base, 'claude-config');
  const nativeId = live(beyin.id).nativeId;
  assert.ok(nativeId, 'the Beyin chat has its Claude Code id');
  const agents = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', repo.replace(/[^a-zA-Z0-9]/g, '-'), nativeId, 'subagents');
  await mkdir(agents, { recursive: true });
  const at = seconds => new Date(Date.now() - 60000 + seconds * 1000).toISOString();
  const jsonl = list => list.map(item => JSON.stringify({ isSidechain: true, ...item })).join('\n') + '\n';
  await writeFile(path.join(agents, 'agent-ax1.jsonl'), jsonl([
    { type: 'user', timestamp: at(0), message: { role: 'user', content: 'Mescit modelini ölç ve raporla.' } },
    { type: 'assistant', uuid: 'a1', timestamp: at(2), message: { model: 'claude-sonnet-5-5', content: [{ type: 'text', text: 'Ölçüme başlıyorum.' }, { type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'python olc.py', description: 'Üçgenleri say' } }] } },
    { type: 'user', timestamp: at(4), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: '11508' }] } },
    { type: 'assistant', uuid: 'a2', timestamp: at(6), message: { content: [{ type: 'text', text: '✅ Mescit 11.508 üçgen; bütçe içinde.' }] } },
  ]));
  const userAt = (await call('GET', `/gui/${beyin.id}`)).messages.find(message => message.role === 'user' && message.text?.startsWith('Girişi koruyalım')).at;
  set(beyin, { helpers: [...live(beyin.id).helpers, helper('x1', 'done', 'Mescit ölçüm işi', { agentId: 'ax1', endedAt: ago(1), result: '✅ Mescit 11.508 üçgen; bütçe içinde.' }), helper('x2', 'done', 'Kayıtsız eski iş', { agentId: 'gone1', startedAt: userAt, endedAt: ago(1) })] });
  const helperView = page.locator('#ultra-beyin-helper');
  const readView = async (label, open) => {
    await open();
    await helperView.locator('.ub-helper-report', { hasText: '11.508 üçgen' }).waitFor();
    assert.match(await helperView.locator('.ub-helper-task').innerText(), /Mescit modelini ölç/, `${label}: the task`);
    assert.match(await helperView.locator('.ub-helper-steps li.tool').first().innerText(), /Bash[\s\S]*Üçgenleri say/, `${label}: a tool step`);
    assert.equal(await helperView.locator('textarea, input').count(), 0, `${label}: read-only`);
    assert.equal(await side.locator('.agent-chat').count(), 0, `${label}: in the chat's place`);
    await page.keyboard.press('Escape');
    await helperView.waitFor({ state: 'detached' });
    await side.locator('.agent-chat').waitFor();
  };
  await page.locator('[data-team-id="b:x1"] .ut-hub').waitFor();
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.locator('[aria-label="Hepsini sığdır"]').click();
  await page.waitForTimeout(500);
  await readView('canvas node', () => page.locator('[data-team-id="b:x1"] .ut-hub').click());
  // No record: the Beyin chat opens with a note, where Beyin started it.
  await page.locator('[aria-label="Hepsini sığdır"]').click();
  await page.waitForTimeout(700);
  await page.locator('[data-team-id="b:x2"] .ut-hub').click();
  await side.locator('.ub-drawer-note', { hasText: 'Kayıtsız eski iş' }).waitFor();
  const focused = side.locator('.agent-focus');
  await focused.waitFor();
  assert.match(await focused.innerText(), /Girişi koruyalım/);
  assert.equal(await focused.evaluate(row => { const box = row.closest('.agent-messages').getBoundingClientRect(), r = row.getBoundingClientRect(); return r.top >= box.top - 1 && r.bottom <= box.bottom + 1; }), true, 'scrolled into sight');
  delete process.env.CLAUDE_CONFIG_DIR;

  // The link (2026-12-06): a click on Beyin's line to a chat offers "Bağı kopar"; a cut line is dotted and offers "Bağla".
  // The first point along a line that is not under something else (the summary dock, a node's text).
  const linePoint = id => page.evaluate(id => {
    const path = document.querySelector(`.ub-wires [data-link="${id}"]`)
    if (!path) return null
    const svg = path.ownerSVGElement.getBoundingClientRect(), length = path.getTotalLength()
    for (const part of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
      const at = path.getPointAtLength(length * part), x = svg.left + at.x, y = svg.top + at.y
      if (document.elementFromPoint(x, y)?.getAttribute('data-link') === id) return { x, y }
    }
    return null
  }, id);
  const clickLine = async id => { const point = await linePoint(id); assert.ok(point, 'the line can be clicked'); await page.mouse.click(point.x, point.y); };
  // On a wide screen, so the lines are not under the Beyin chat or the summary.
  await page.locator('[aria-label="Hepsini sığdır"]').click();
  await page.waitForTimeout(700);
  let cut = null;
  await until(async () => { for (const chat of [concept, big, ultraWork]) if (!cut && await linePoint(chat.id)) cut = chat; return !!cut; });
  assert.ok(cut, 'a line of Beyin is in the open');
  const linkMenu = page.locator('.ub-link-menu');
  await clickLine(cut.id);
  assert.match(await linkMenu.innerText(), /Beyin’e bağlı[\s\S]*Bağı kopar/);
  await linkMenu.locator('button', { hasText: 'Bağı kopar' }).click();
  await until(() => live(cut.id).beyinLink === false);
  await page.locator(`.ub-wires [data-wire="${cut.id}"] path.ub-wire.cut`).waitFor({ state: 'attached' });
  assert.equal(await linkMenu.count(), 0, 'the menu closes');
  await shot(page, 'bag-kopuk.png');
  await clickLine(cut.id);
  await linkMenu.locator('button', { hasText: 'Bağla' }).click();
  await until(() => live(cut.id).beyinLink === undefined);
  await page.locator(`.ub-wires [data-wire="${cut.id}"] path.ub-wire:not(.cut)`).first().waitFor({ state: 'attached' });
  await clickLine(cut.id);
  await page.keyboard.press('Escape');
  await linkMenu.waitFor({ state: 'detached' });
  assert.equal(await page.locator('.ub-wires [data-link="b:s1"]').count(), 0, 'a sub-agent line has no link menu');
  // A chat the user opened can be linked and still has a line after cutting it.
  const manualWire = page.locator(`.ub-wires [data-wire="${usage.id}"] path.ub-wire`);
  await call('PATCH', `/sessions/${usage.id}`, { beyinLink: true });
  await manualWire.waitFor({ state: 'attached' });
  await call('PATCH', `/sessions/${usage.id}`, { beyinLink: false });
  await page.locator(`.ub-wires [data-wire="${usage.id}"] path.ub-wire.cut`).waitFor({ state: 'attached' });

  // The mark taken away: Ultra Takip as before, the pill back.
  await call('PATCH', `/sessions/${beyin.id}`, { conductor: false });
  await page.locator('.ut-screen[data-beyin]').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.ub-side, .ub-wires').count(), 0);
  assert.equal(await page.locator('.voice-nose').isVisible(), true);

  assert.deepEqual(errors, []);
  console.log(`Ultra Takip Beyin: OK · the map, the chat on the right, lines on the canvas${shots ? ` (${shots})` : ''}`);
} finally {
  await browser?.close();
  await service?.close();
}
