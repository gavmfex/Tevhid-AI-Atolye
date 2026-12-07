// Workshop notices in the Beyin chat ("[Atölye bildirimi]", beyin-notify.mjs) in a real browser, with a fake Claude.
// Since 2026-12-06 they stay in the background (the user: "diğer sohbetlerden gelen mesajları ve senin onlara
// gönderdiklerini görmek istemiyorum"): a notice waiting while Beyin works shows nothing, a delivered notice and its turn
// show nothing when Beyin's last words start with [sessiz], and only those last words (no tool cards, no notice line)
// when Beyin has something to say. A quiet turn raises no "finished" notification. The Workshop's chat tool cards
// (mcp__atolye__…) never show in the Beyin chat; other tool cards do.
// BEYIN_NOTICE_SHOTS=<folder> keeps screenshots; ATOLYE_TEST_UI points at another UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { beyinNotice } from '../beyin-notify.mjs';
import { sleep } from '../util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/beyin-notice-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(game, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
const picture = path.join(game, 'mescit.png');
await writeFile(picture, 'png');
const shots = process.env.BEYIN_NOTICE_SHOTS;
let step = 0;
const shot = async (page, name) => { if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${String(++step).padStart(2, '0')}-${name}.png`) }); } };

let service, browser;
try {
  service = await createService({ repo, uiDir: process.env.ATOLYE_TEST_UI || path.join(root, 'dist'), mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const worker = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Mescit modeli', cwd: game });
  const detached = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Ayrılan görevli', cwd: game });
  const beyin = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Beyin', cwd: game });
  await service.sessions.setConductor(beyin.id, true);
  await service.sessions.setBeyinLink(detached.id, true);
  const done = beyinNotice('done', worker, picture), asked = beyinNotice('question', worker), again = beyinNotice('done', worker);
  // Beyin's replies: the two notices that waited together arrive as one message.
  const script = path.join(base, 'script.json');
  await writeFile(script, JSON.stringify({
    [`${done}\n${asked}`]: { tools: ['mcp__atolye__read_chat', 'mcp__atolye__answer_question'], say: '[sessiz] Görevli sürüyor.' },
    [again]: { tools: ['mcp__atolye__read_chat'], say: 'Mescit modeli hazır, uygun mu?' },
    'Sohbetleri listele': { tools: ['mcp__atolye__list_chats', 'Read'], say: 'İki sohbet var.' },
  }));
  process.env.FAKE_CLAUDE_SCRIPT = script;
  const notify = text => service.sessions.input(beyin.id, text, { coordinator: true, submit: true, notice: true });
  const state = () => service.sessions.gui.state(service.sessions.get(beyin.id));
  const until = async (check, timeout = 10000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(50); } };
  // "Finished" notifications of the Beyin chat (sound, toast): only for turns that show something.
  const finished = [];
  service.sessions.on('notice', notice => { if (notice.sessionId === beyin.id && notice.kind === 'turn-completed') finished.push(notice.text); });

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 860 } })).newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  await page.evaluate(id => localStorage.setItem('atolye.selectedChat', id), beyin.id);
  await page.reload();
  const box = page.locator('.ac-input-row textarea'), messages = page.locator('.agent-messages');
  await box.waitFor();

  // Beyin works: notices wait in the background, no grey line, no queue card.
  await box.fill('Bir dosya yaz'); await box.press('Enter');
  await page.locator('.agent-permission').waitFor();
  await notify(done);
  await notify(asked);
  await notify(beyinNotice('done', detached));
  await service.sessions.setBeyinLink(detached.id, false);
  assert.deepEqual((await state()).queue.filter(item => item.notice).map(item => item.text), [`${done}\n${asked}`], 'Cutting the link drops only that chat’s queued notice.');
  assert.equal(await page.locator('.cf-notice-wait, .cf-queue').count(), 0, 'Nothing of a waiting notice shows.');
  await shot(page, 'bildirim-arkada-bekliyor');

  // After the turn the notices reach Beyin; it answers [sessiz]: nothing of that turn shows, no "finished" notification.
  await page.locator('.agent-permission button.allow').click();
  await until(async () => { const now = await state(); return !now.working && !now.queue.length && now.messages.some(item => item.notice) && now.messages.at(-1).role === 'assistant'; });
  await page.locator('.agent-row.assistant', { hasText: 'Dosya hazır.' }).waitFor();
  await sleep(300);
  const text = await messages.innerText();
  assert.doesNotMatch(text, /Atölye bildirimi|Bitti · |Soru bekliyor|sessiz|Görevli sürüyor/, 'Neither the notice nor the quiet turn shows.');
  assert.equal(await page.locator('.cf-notice-line, .agent-working').count(), 0);
  assert.equal(finished.length, 1, 'Only the user\'s turn says it finished.');
  assert.deepEqual(await service.sessions.gui.recap(service.sessions.get(beyin.id), { since: Date.parse((await state()).messages.find(item => item.notice).at) }), { text: null }, 'The recap also skips the quiet turn.');
  await shot(page, 'sessiz-tur');

  // A notice Beyin has something to say about: only its last words, no tool card, no notice line.
  await notify(again);
  const answer = page.locator('.agent-row.assistant', { hasText: 'Mescit modeli hazır, uygun mu?' });
  await answer.waitFor();
  await until(async () => !(await state()).working);
  assert.equal(await answer.locator('.agent-tool').count(), 0, 'Its tool cards stay hidden.');
  assert.doesNotMatch(await messages.innerText(), /Atölye bildirimi|MCP · atolye/);
  await until(() => finished.length === 2);
  await shot(page, 'beyin-konusuyor');

  // A turn of the user's: the Workshop tool card is hidden, another tool's card shows.
  await box.fill('Sohbetleri listele'); await box.press('Enter');
  const listed = page.locator('.agent-row.assistant', { hasText: 'İki sohbet var.' });
  await listed.waitFor();
  assert.doesNotMatch(await messages.innerText(), /MCP · atolye/);
  assert.ok(await page.locator('.agent-messages .agent-tool').count() >= 1, 'The Read card shows.');
  assert.deepEqual(errors, []);
  console.log('Beyin notice UI passed.');
} finally {
  delete process.env.FAKE_CLAUDE_SCRIPT;
  await browser?.close();
  await service?.close();
}
