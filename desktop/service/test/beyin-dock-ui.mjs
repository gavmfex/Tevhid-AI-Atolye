// The Beyin box in a real browser, with an isolated service and a fake Claude (no AI is called). Without a marked Beyin
// chat it says so and offers to mark one. Marked, it shows that chat's own history (days, an answered question, older
// days a step at a time), sends what is written there, answers Beyin's questions with buttons, lists what waits for
// the user with Beyin's own question under it, and while it is closed shows Beyin speaking up on its own as a balloon
// that is answered without opening the box. While Beyin works, and while its team (sub-agents) does, the pill and the
// header show it as the Chats list does, also with the box closed. "Open in the full chat" opens the chat itself.
// Run after a UI build (npm run build, or ATOLYE_UI_DIR). ATOLYE_SHOTS=<folder> saves the pictures of layout B
// (05-B-1, 06-B-2, 07-B-3, named as the mockup's), of the unmarked box and of the working states (10-…).
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { sleep } from '../util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache', 'beyin-dock-ui-'));
const shots = process.env.ATOLYE_SHOTS ? path.resolve(process.env.ATOLYE_SHOTS) : null;
if (shots) await mkdir(shots, { recursive: true });
const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, name) }); };
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'repo', 'oyun');
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });

/** A small solid-colour PNG for the game's asset folder (the Varlıklar picture's background). */
function png([r, g, b]) {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = data => { let c = 0xffffffff; for (const byte of data) c = table[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); data.copy(out, 8); out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length); return out; };
  const size = 64, header = Buffer.alloc(13); header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 2;
  const rows = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) rows.set([r, g, b], y * (size * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

for (const dir of ['workspace/projeler/ornek-oyun', 'workspace/planlar/ornek-oyun', 'oyun/ProjectSettings', 'oyun/Assets/Binalar', 'inbox']) await mkdir(path.join(repo, dir), { recursive: true });
await writeFile(path.join(game, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: 6000.0.1f1\n');
for (const [name, color] of [['Mescit_v2', [118, 96, 82]], ['Oyuncu_evi', [96, 110, 128]], ['Cam_agaci', [70, 112, 80]], ['Mese', [92, 120, 70]]]) await writeFile(path.join(game, 'Assets/Binalar', `${name}.png`), png(color));
const today = new Date().toISOString().slice(0, 10);
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'ornek-oyun', title: 'Örnek Oyun', description: 'Oyun', folder: 'projeler/ornek-oyun', category: 'game', created: today, updated: today, status: 'active', type: 'standalone', steps: [], project: { path: game, kind: 'unity', version: '6000.0.1f1' } }] }));
await writeFile(path.join(repo, 'workspace/planlar/ornek-oyun/plan.json'), JSON.stringify({ version: 1, title: 'Örnek Oyun', emoji: '🏘️', color: '#f5b54a', summary: '3–8 yaş için reklamsız mini oyunlar', project: 'ornek-oyun', road: { current: 'cam', stops: [{ id: 'arazi', title: 'Arazi', done: true }, { id: 'cam', title: 'Çam ağaçları', done: false }, { id: 'mescit', title: 'Mescit_v2', done: false }, { id: 'tasarim', title: 'Oyun tasarımı B1–B14', done: false }] }, notes: [], sections: [] }));

// Replies by the message's words (fake-claude.mjs FAKE_CLAUDE_SCRIPT), so the pictures show a real conversation.
const stuckQuestion = { questions: [{ question: 'Durdurayım mı, sana mı bağlayayım?', header: 'Arazi Ustası', multiSelect: false, options: [{ label: 'Durdur', description: 'Ustayı durdururum' }, { label: 'Sohbetine bağla', description: 'Ustanın sohbetini açarım' }] }] };
const script = {
  'Nerede kalmıştık?': { say: '📊 **Durum:** arazi tamam, çam ağaçları düzeltiliyor.\n\n✅ Kayıt, Takip ve Paket Kalfaları kuruldu.\n\n⏳ Sohbet araçları kurulum bekliyor.', ask: { questions: [{ question: 'Çam ağaçlarına devam ettireyim mi?', header: 'Çam ağaçları', multiSelect: false, options: [{ label: 'Evet', description: 'Usta devam etsin' }, { label: 'Hayır', description: 'Usta dursun' }] }] }, then: '✅ Çam ağaçları ustasına iletildi.' },
  "Arazi Ustası'na göz kulak ol.": { say: "Tamam, Arazi Ustası'nı izliyorum.", later: { after: 700, say: '⚠️ **Arazi Ustası** 20 dakikadır aynı hatada.', ask: stuckQuestion, then: 'Tamam: {answer}. Seçmeden hiçbir şeyi durdurmadım.' } },
  "Arazi'ye yeniden bak.": { say: 'Bakıyorum.', later: { after: 700, say: '⚠️ **Arazi Ustası** yine takıldı.', ask: { questions: [{ question: 'Şimdi durdurayım mı?', header: 'Arazi Ustası', multiSelect: false, options: [{ label: 'Durdur', description: '' }, { label: 'Bekle', description: '' }] }] }, then: '✅ Arazi Ustası durduruldu.' } },
  'Hangi ağaç?': { say: `🌲 Sıradaki ağaç için bir tür seçelim.

${path.join(game, 'Assets', 'Binalar', 'Mese.png')}`, ask: { questions: [{ question: 'Hangi ağacı yapalım?', header: 'Ağaç', multiSelect: false, options: [{ label: 'Çam (Önerilen)', description: '' }, { label: 'Meşe', description: '' }] }] }, then: 'Tamam: {answer}.' },
  'Devam edelim.': { say: '✅ Kaldığım yerden sürüyorum.' },
  'Kod hazır mı?': { say: "Kod hazır, testler geçti. Yerel kurulum için Atölye'nin yeniden başlaması gerekiyor; izin verirsen başlatırım.\n\n👉 Senden beklenen: Yeniden başlatma iznin bekleniyor" },
  'Bitti mi?': { say: '✅ Yapılanlar: Dış düğme eklendi.\n\n👉 Senden beklenen: Yerel kurulumu dene, sonucu söyle' },
  'Düzeldi mi?': { say: '✅ Yapılanlar: Belge açma düğmesi düzeldi.' },
  'Devam et.': { say: '⏳ Kalanlar: Dalları sadeleştiriyorum.' },
};
const scriptFile = path.join(base, 'script.json');
await writeFile(scriptFile, JSON.stringify(script));
process.env.FAKE_CLAUDE_SCRIPT = scriptFile;

/** Beyin's history before today: two days ago, and yesterday's question answered "Evet" at 18:40. */
const at = (daysAgo, hours, minutes) => { const date = new Date(); date.setDate(date.getDate() - daysAgo); date.setHours(hours, minutes, 0, 0); return date.toISOString(); };
const history = [
  { id: randomUUID(), at: at(2, 10, 12), role: 'user', text: 'Kalfaları kuralım mı?' },
  { id: randomUUID(), at: at(2, 10, 13), role: 'assistant', blocks: [{ type: 'text', text: '✅ Kayıt Kalfası hazır. Takip ve Paket Kalfası sırada.' }], seconds: 41 },
  { id: randomUUID(), at: at(1, 18, 39), role: 'user', text: 'Arazi rengi olmuş, onaylıyorum.' },
  { id: randomUUID(), at: at(1, 18, 39), role: 'assistant', blocks: [{ type: 'thinking', text: 'Kaydedeyim.' }, { type: 'text', text: '✅ Kaydettim: arazi rengi onaylandı. Kararlara ekleyeyim mi?' }, { type: 'tool', id: 'ask-old', name: 'AskUserQuestion', input: {}, done: true }] },
  { id: randomUUID(), at: at(1, 18, 39), role: 'permission', permission: { requestId: 'req-old', toolName: 'AskUserQuestion', input: { questions: [{ question: 'Kararlara ekleyeyim mi?', header: 'Karar', multiSelect: false, options: [{ label: 'Evet', description: '' }, { label: 'Hayır', description: '' }] }] }, description: '', status: 'answered', canRemember: false, answers: { 'Kararlara ekleyeyim mi?': ['Evet'] } } },
  { id: randomUUID(), at: at(1, 18, 40), role: 'assistant', blocks: [{ type: 'tool', id: 'edit-old', name: 'Edit', input: { file_path: 'kararlar.md' }, done: true }], seconds: 64 },
];

// The same Workshop folder each time: a restart (installing an update) starts the service again on it.
const start = () => createService({ repo, uiDir, mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
let service, browser;
try {
  service = await start();
  const call = async (method, url, data) => {
    const response = await fetch(`${service.origin}/api${url}`, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
    const value = await response.json();
    assert.equal(response.ok, true, `${url}: ${response.status} ${value.error || ''}`);
    return value;
  };
  const until = async (check, timeout = 10000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(50); } };
  const idle = id => until(async () => !(await call('GET', `/gui/${id}`)).working);
  const chat = async name => service.sessions.create({ agent: 'claude', view: 'gui', name, cwd: repo });

  const beyin = await chat('Beyin');
  // The chat's saved conversation, as the Workshop keeps it, before anything opens the chat.
  const guiFolder = path.join(await realpath(repo), '.atolye-durum', 'gui');
  await mkdir(guiFolder, { recursive: true });
  await writeFile(path.join(guiFolder, `${beyin.id}.json`), JSON.stringify({ messages: history, modelName: 'claude-opus-test', queue: [], tasks: [] }));
  const arazi = await chat('Arazi Ustası');
  const yetki = await chat('Beyin sohbetine Atölye yetkisi');
  const dosya = await chat('Dosya paneli dış düğmesi');
  const cam = await chat('Çam ağaçları düzeltme');
  const belge = await chat('Belgeyi açma düğmesi hatası');
  for (const [item, text] of [[yetki, 'Kod hazır mı?'], [belge, 'Düzeldi mi?'], [cam, 'Devam et.'], [dosya, 'Bitti mi?']]) { await call('POST', `/gui/${item.id}/send`, { text }); await idle(item.id); }
  // The fake's own turn asks to write a file: the chat waits for the user.
  await call('POST', `/gui/${arazi.id}/send`, { text: 'Sahneyi kaydet.' });
  await until(() => service.sessions.items.get(arazi.id).activity === 'waiting');
  // The user's look: Mürdüm Sarayı, Oyuncu, dark, accent #ff5b6e (the mockup's colours).
  await call('POST', '/settings', { theme: 'murdum-sarayi', appearance: 'gamer', colorScheme: 'dark', accentColor: '#ff5b6e', chatStyle: 'akis' });

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await (await browser.newContext({ viewport: { width: 1000, height: 720 }, deviceScaleFactor: 1.5 })).newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  const nose = page.locator('.voice-nose'), panel = page.locator('.voice-panel'), balloon = page.locator('.beyin-balloon');
  const tab = name => panel.locator('.voice-tabs button', { hasText: name });
  const row = id => page.locator(`.side-chat[data-chat-id="${id}"]`);
  await row(yetki.id).locator('.side-chat-open').click();
  await nose.waitFor();

  // No Beyin chat yet: the box says so and offers the chat named Beyin; the other tabs work as before.
  await nose.click();
  await panel.waitFor();
  assert.match(await panel.locator('header').innerText(), /Beyin sohbeti seçilmedi/);
  const unmarked = panel.locator('.beyin-unmarked');
  assert.match(await unmarked.innerText(), /Beyin diye işaretlediğin Claude veya Codex sohbetiyle konuşur/);
  assert.equal(await unmarked.getByRole('button').count(), 2, 'only the chat named Beyin is offered, and the way to Chats');
  assert.equal(await panel.locator('input').isDisabled(), true, 'nothing to write to yet');
  await page.waitForTimeout(300);
  await shot(page, '00-isaretsiz.png');
  await tab('Günlük').click();
  await panel.getByRole('button', { name: 'Bugünü yaz' }).waitFor();
  await tab('Senden beklenen').click();
  await panel.locator('.beyin-exp').first().waitFor();
  await tab('Sohbet').click();
  await unmarked.getByRole('button', { name: '“Beyin” sohbetini Beyin yap' }).click();
  await until(() => service.sessions.items.get(beyin.id).conductor === true);

  // Marked: the box shows that chat's own history, the last two days of it, with yesterday's answered question.
  const flow = panel.locator('.beyin-flow');
  await flow.getByText('Arazi rengi olmuş, onaylıyorum.').waitFor();
  assert.match(await panel.locator('header').innerText(), /Hazır/);
  const yesterday = flow.locator('.beyin-row.bot', { hasText: 'Kaydettim' });
  assert.match(await yesterday.innerText(), /Evet dedin · 18:40/);
  assert.equal((await flow.locator('.beyin-sep').allInnerTexts()).pop(), 'Dün');
  await flow.getByText('Kalfaları kuralım mı?').waitFor();
  assert.equal(await flow.locator('.beyin-older').count(), 0, 'nothing older than two days yet');

  // Written to Beyin while the box is closed, Beyin answers with a question: it waits as a balloon until the box opens.
  await panel.getByRole('button', { name: 'Kapat' }).click();
  await call('POST', `/gui/${beyin.id}/send`, { text: 'Nerede kalmıştık?' });
  await balloon.getByRole('button', { name: 'Evet' }).waitFor();
  assert.match(await balloon.innerText(), /Beyin soruyor · \d\d:\d\d/, 'an answer to the user, not Beyin speaking up on its own');

  // B-1: today and yesterday, two days back behind "Daha eski konuşmalar"; the answer buttons are in the bubble.
  await nose.click();
  const question = flow.locator('.beyin-row.bot', { hasText: 'Çam ağaçlarına devam ettireyim mi?' });
  await question.getByRole('button', { name: 'Evet' }).waitFor();
  assert.equal(await balloon.count(), 0, 'the open box takes over from the balloon');
  assert.deepEqual(await question.locator('.beyin-btn').allInnerTexts(), ['Evet', 'Hayır', 'Sonra']);
  assert.match(await question.locator('.beyin-btn.pri').innerText(), /Evet/);
  assert.deepEqual(await flow.locator('.beyin-sep').allInnerTexts(), ['Dün', 'Bugün']);
  assert.equal(await flow.getByText('Kalfaları kuralım mı?').count(), 0, 'older days wait');
  await flow.locator('.beyin-older').waitFor();
  assert.match(await panel.locator('header').innerText(), /Hazır/, 'a question leaves Beyin ready, as in the mockup');
  await page.waitForTimeout(300);
  await shot(page, '05-B-1-sohbetler-acik.png');
  await question.getByRole('button', { name: 'Evet' }).click();
  await flow.getByText('✅ Çam ağaçları ustasına iletildi.').waitFor();
  assert.match(await question.innerText(), /Evet dedin · \d\d:\d\d/);
  // Read in the box counts as read, as in the full chat.
  await until(() => service.sessions.items.get(beyin.id).unread === false);

  // B-3: closed, on another screen. Beyin starts a turn by itself and asks: a balloon with its buttons above the pill.
  await panel.getByRole('button', { name: 'Kapat' }).click();
  await panel.waitFor({ state: 'detached' });
  await page.evaluate(() => { location.hash = '#/ornek-oyun/varliklar' });

  // Beyin at work, as the Chats list tells it (the chat's activity): light flows across the closed pill's face (human to
  // AI side) and it glows, and says so; the open header says "Çalışıyor" instead of "Hazır". It follows live.
  const live = service.sessions.items.get(beyin.id), face = nose.locator('.beyin-face'), team = nose.locator('.voice-team');
  const status = panel.locator('.voice-status');
  assert.equal(live.status, 'running');
  // Beyin's face, not the placeholder: the half human, half AI drawing, the chip at the pill's 44 px, idle at rest.
  assert.equal(await face.evaluate(element => element.tagName.toLowerCase()), 'svg');
  assert.equal(await face.getAttribute('data-state'), 'idle');
  assert.equal(await face.locator('.bf-core').count(), 1, 'the chip is drawn at 44 px');
  assert.equal(await face.locator('.bf-flow').count(), 0);
  assert.equal(await face.evaluate(element => getComputedStyle(element).animationName), 'none');
  live.activity = 'working'; service.sessions.changed(live);
  await page.locator('.voice-nose.working').waitFor();
  assert.equal(await face.getAttribute('data-state'), 'working');
  assert.equal(await face.evaluate(element => getComputedStyle(element).animationName), 'bf-glow');
  assert.ok(await face.locator('.bf-flow').count() >= 3, 'light flows on each bridge');
  assert.equal(await face.locator('.bf-flow').first().evaluate(element => getComputedStyle(element).animationName), 'bf-flow');
  assert.equal(await nose.locator('.voice-label').innerText(), 'Çalışıyor');
  assert.equal(await team.count(), 0, 'no team at work yet');
  await page.waitForTimeout(400);
  await shot(page, '10-hap-calisiyor.png');
  await nose.click();
  assert.equal(await status.innerText(), 'Çalışıyor');
  await page.waitForTimeout(300);
  await shot(page, '10-baslik-calisiyor.png');
  await nose.click();
  await panel.waitFor({ state: 'detached' });

  // Its own turn over, two sub-agents still at work: their count blinks on the face in their agent's colour,
  // like the Chats list's sub-agent dot, and the pill and header say how many; a finished one is not counted.
  const helper = (id, task, state = 'working') => ({ id, agentId: id, kind: 'general-purpose', task, prompt: task, model: null, ranModel: null, background: true, state, startedAt: new Date().toISOString(), endedAt: null, result: '' });
  Object.assign(live, { activity: 'idle', backgroundTasks: 2, helpers: [helper('h-0', 'Usta: arazi', 'done'), helper('h-1', 'Usta: çam ağaçları'), helper('h-2', 'Usta: mescit')] });
  service.sessions.changed(live);
  await team.waitFor();
  assert.equal(await team.innerText(), '2');
  assert.equal(await team.getAttribute('data-agent'), 'claude');
  assert.equal(await team.evaluate(element => getComputedStyle(element).animationName), 'voice-team-blink');
  assert.equal(await page.locator('.voice-nose.working').count(), 0, 'Beyin itself is not working');
  assert.equal(await face.getAttribute('data-state'), 'idle', 'no light flows for its team alone');
  // Yellow only for Beyin's own question or permission: the chat's activity alone does not make the face wait.
  live.activity = 'waiting'; service.sessions.changed(live);
  await page.waitForTimeout(300);
  assert.equal(await face.getAttribute('data-state'), 'idle');
  live.activity = 'idle'; service.sessions.changed(live);
  assert.equal(await nose.locator('.voice-label').innerText(), '2 iş sürüyor');
  // A long-work chat Beyin opened (open_chat) counts too while it works, once; one waiting for the user and a chat
  // Beyin did not open do not.
  const usta = service.sessions.items.get((await chat('Mescit Ustası')).id), asking = service.sessions.items.get((await chat('Kapı Ustası')).id);
  const other = service.sessions.items.get(cam.id), before = new Map([usta, asking, other].map(item => [item.id, { status: item.status, open: item.open, activity: item.activity, openedBy: item.openedBy }]));
  Object.assign(usta, { status: 'running', open: true, activity: 'working', openedBy: { id: beyin.id, name: 'Beyin' } });
  Object.assign(asking, { status: 'running', open: true, activity: 'waiting', openedBy: { id: beyin.id, name: 'Beyin' } });
  Object.assign(other, { status: 'running', open: true, activity: 'working' });
  for (const item of [usta, asking, other]) service.sessions.changed(item);
  await team.filter({ hasText: '3' }).waitFor();
  assert.equal(await nose.locator('.voice-label').innerText(), '3 iş sürüyor');
  await page.waitForTimeout(400);
  await shot(page, '10-hap-alt-ajanlar.png');
  await nose.click();
  assert.equal(await status.innerText(), '3 iş sürüyor');
  assert.equal(await team.innerText(), '3', 'the count stays on the pill while the box is open');
  await page.waitForTimeout(300);
  await shot(page, '10-baslik-ekip.png');
  // Beyin works again while its team does: both, live in the open box.
  live.activity = 'working'; service.sessions.changed(live);
  await status.filter({ hasText: 'Çalışıyor · 3 iş' }).waitFor();
  await page.locator('.voice-nose.working').waitFor();
  await page.waitForTimeout(300);
  await shot(page, '10-baslik-calisiyor-ekip.png');
  // The long-work chat finishes: one less, live.
  usta.activity = 'idle'; service.sessions.changed(usta);
  await status.filter({ hasText: 'Çalışıyor · 2 iş' }).waitFor();
  assert.equal(await team.innerText(), '2');
  // Everything done: ready again, no count.
  Object.assign(live, { activity: 'idle', backgroundTasks: 0, helpers: live.helpers.map(item => ({ ...item, state: 'done' })) });
  service.sessions.changed(live);
  await status.filter({ hasText: 'Hazır' }).waitFor();
  assert.equal(await team.count(), 0);
  assert.equal(await page.locator('.voice-nose.working').count(), 0);
  await nose.click();
  await panel.waitFor({ state: 'detached' });
  for (const item of [usta, asking, other]) { Object.assign(item, before.get(item.id)); service.sessions.changed(item); }

  await call('POST', `/gui/${beyin.id}/send`, { text: "Arazi Ustası'na göz kulak ol." });
  await balloon.getByRole('button', { name: 'Durdur' }).waitFor();
  assert.match(await balloon.innerText(), /Beyin söz aldı · \d\d:\d\d/);
  assert.match(await balloon.innerText(), /20 dakikadır aynı hatada[\s\S]*Durdurayım mı, sana mı bağlayayım\?/);
  assert.deepEqual(await balloon.locator('.beyin-btn').allInnerTexts(), ['Durdur', 'Sohbetine bağla', 'Sonra']);
  assert.equal(await nose.locator('.voice-count').innerText(), '3', 'Arazi waits, two answers leave something to the user');
  await nose.locator('.voice-attention').waitFor();
  assert.equal(await nose.locator('.voice-label').innerText(), 'Beyin');
  // Beyin waits on its own question: its face turns yellow and breathes.
  await nose.locator('.beyin-face[data-state="waiting"]').waitFor();
  assert.equal(await nose.locator('.beyin-face').evaluate(element => getComputedStyle(element.querySelector('.bf-body')).animationName), 'bf-breathe');
  await page.waitForTimeout(400);
  await shot(page, '07-B-3-varliklar-balon.png');

  // × puts the balloon away; the question stays under "Senden beklenen" (B-2).
  await balloon.getByRole('button', { name: 'Kapat' }).click();
  await balloon.waitFor({ state: 'detached' });
  await page.evaluate(() => { location.hash = '#/plan-agi/ornek-oyun/yol' });
  await page.waitForTimeout(600);
  await nose.click();
  await tab('Senden beklenen').click();
  const list = panel.locator('.beyin-exp-list');
  await list.locator('.beyin-sep', { hasText: "Beyin'in sorduğu" }).waitFor();
  assert.equal(await tab('Senden beklenen').locator('span').innerText(), '4', "the three lines and Beyin's own question");
  const rows = await list.locator('.beyin-exp').allInnerTexts();
  assert.equal(rows.length, 3);
  assert.match(rows[0], /Arazi Ustası/);
  assert.ok(rows.some(text => /Dosya paneli dış düğmesi[\s\S]*Yerel kurulumu dene, sonucu söyle/.test(text)) && rows.some(text => /Beyin sohbetine Atölye yetkisi[\s\S]*Yeniden başlatma iznin bekleniyor/.test(text)));
  const asked = list.locator('.beyin-q');
  assert.deepEqual(await asked.locator('.beyin-btn').allInnerTexts(), ['Durdur', 'Sohbetine bağla', 'Sonra']);
  assert.equal(await list.locator('.beyin-q.self').count(), 1);
  assert.match(await asked.locator('.bt-src').innerText(), /^Beyin · \d\d:\d\d$/, 'no finished work to go back to');
  await page.waitForTimeout(300);
  await shot(page, '06-B-2-plan-agi-senden-beklenen.png');
  // "Sonra" tells Beyin the user decides later; Beyin is not left waiting and nothing is stopped.
  await asked.getByRole('button', { name: 'Sonra' }).click();
  await list.locator('.beyin-sep', { hasText: "Beyin'in sorduğu" }).waitFor({ state: 'detached' });
  await tab('Sohbet').click();
  await flow.getByText('Tamam: Sonra. Seçmeden hiçbir şeyi durdurmadım.').waitFor();
  assert.match(await flow.locator('.beyin-row.bot', { hasText: '20 dakikadır' }).innerText(), /Sonra dedin/);
  assert.equal(await flow.locator('.beyin-self-tag').count(), 1, 'the turn Beyin started by itself says so');

  // The balloon is answered without opening the box; the answer Beyin then gives comes up in it, × reads it.
  await panel.getByRole('button', { name: 'Kapat' }).click();
  await call('POST', `/gui/${beyin.id}/send`, { text: "Arazi'ye yeniden bak." });
  await balloon.getByRole('button', { name: 'Durdur' }).click();
  await balloon.getByText('✅ Arazi Ustası durduruldu.').waitFor();
  assert.equal(await balloon.locator('.beyin-btn').count(), 0);
  await balloon.getByRole('button', { name: 'Kapat' }).click();
  await balloon.waitFor({ state: 'detached' });
  await until(() => service.sessions.items.get(beyin.id).unread === false);

  // A permission Beyin asks for is answered in the box too; older days come a step at a time.
  await nose.click();
  await panel.locator('input').fill('Merhaba');
  await panel.getByRole('button', { name: "Beyin'e gönder" }).click();
  // The fake's own turn: "Tamam, yazıyorum.", then it asks to write a file.
  const permission = flow.locator('.beyin-row.bot', { hasText: 'Tamam, yazıyorum.' });
  assert.match(await permission.locator('.beyin-words').last().innerText(), /Beyin izin istiyor: Write · merhaba.txt/);
  await permission.getByRole('button', { name: 'İzin ver' }).click();
  await flow.getByText('Dosya hazır.').waitFor();
  assert.match(await permission.innerText(), /İzin verdin/);
  // While Beyin waits on its question, what is written in the box answers it; the recommended choice is filled, without its mark.
  await panel.locator('input').fill('Hangi ağaç?');
  await panel.locator('input').press('Enter');
  const tree = flow.locator('.beyin-row.bot', { hasText: 'Hangi ağacı yapalım?' });
  await tree.getByRole('button', { name: 'Çam' }).waitFor();
  assert.deepEqual(await tree.locator('.beyin-btn').allInnerTexts(), ['Çam', 'Meşe', 'Sonra']);
  assert.equal(await tree.locator('.beyin-btn.pri').innerText(), 'Çam');
  // The picture written before the question shows in the same bubble, above the choices (2026-12-08).
  await tree.locator('.beyin-pic img').waitFor();
  await shot(page, '11-soru-gorselli.png');
  await panel.locator('input').fill('Önce çınar');
  await panel.locator('input').press('Enter');
  await flow.getByText('Tamam: Önce çınar.').waitFor();
  assert.match(await tree.innerText(), /Önce çınar dedin/);
  assert.equal(await flow.locator('.beyin-row.user', { hasText: 'Önce çınar' }).count(), 0, 'an answer, not a message waiting behind the question');
  await flow.locator('.beyin-older').click();
  await flow.getByText('Kalfaları kuralım mı?').waitFor();

  // "Tam sohbette aç" opens the Beyin chat itself, where the same conversation goes on.
  await panel.getByRole('button', { name: 'Tam sohbette aç' }).click();
  await panel.waitFor({ state: 'detached' });
  await until(() => page.evaluate(() => location.hash.startsWith('#/sohbetler')));
  await row(beyin.id).and(page.locator('.selected')).waitFor();

  // A restart, as installing an update does, while Beyin waits on a question: the mark stays, the box shows the same
  // history, the question is no longer waiting, and the chat goes on with the next message.
  await call('POST', `/gui/${beyin.id}/send`, { text: 'Hangi ağaç?' });
  await until(async () => (await call('GET', `/gui/${beyin.id}`)).messages.some(message => message.permission?.status === 'pending'));
  await service.close();
  service = await start();
  assert.equal(service.sessions.items.get(beyin.id).conductor, true, 'the mark stays');
  await page.goto(`${service.urls.workspace}#/plan-agi/ornek-oyun/yol`);
  await nose.click();
  await flow.getByText('Arazi rengi olmuş, onaylıyorum.').waitFor();
  const left = flow.locator('.beyin-row.bot', { hasText: 'Hangi ağacı yapalım?' }).last();
  await left.getByText('Artık beklemiyor').waitFor();
  assert.equal(await left.locator('.beyin-btn').count(), 0);
  await panel.locator('input').fill('Devam edelim.');
  await panel.locator('input').press('Enter');
  await flow.getByText('✅ Kaldığım yerden sürüyorum.').waitFor();
  await panel.getByRole('button', { name: 'Kapat' }).click();

  // Taking the mark away: the box says so again.
  await call('PATCH', `/sessions/${beyin.id}`, { conductor: false });
  await nose.click();
  await panel.locator('.beyin-unmarked').waitFor();

  assert.deepEqual(errors, []);
  console.log(`Beyin box UI checks passed.${shots ? ` Pictures: ${shots}` : ''}`);
} catch (error) {
  console.error(error); process.exitCode = 1;
} finally {
  await browser?.close();
  await service?.close();
}
