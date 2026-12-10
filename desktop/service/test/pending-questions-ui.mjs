// Bekleyen sorular (2026-12-09) in a real browser, with an isolated service and a fake Claude (no AI is called): a chat
// posts a question without waiting (post_question) and another opens a question panel; both show on Ultra Takip's
// right with the chat's name and above their own chat. A click on a choice answers: the asking chat gets
// "Cevap · <başlık>: <seçim>" and the question leaves both lists. Run after a UI build (npm run build).
// ATOLYE_SHOTS=<folder> saves kapali.png, acik-liste.png, genislemis-soru.png, gorsel-buyuk.png, sohbet-ustu-serit.png and sohbet-ustu-serit-acik.png.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { sleep } from '../util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache', 'pending-questions-ui-'));
const shots = process.env.ATOLYE_SHOTS ? path.resolve(process.env.ATOLYE_SHOTS) : null;
if (shots) await mkdir(shots, { recursive: true });
const shot = async (page, name) => { if (shots) { await page.waitForTimeout(500); await page.screenshot({ path: path.join(shots, name) }); } };
const repo = path.join(base, 'repo'), home = path.join(base, 'home');
await mkdir(path.join(repo, 'workspace'), { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [] }));
const picture = path.join(repo, 'cati-secenekleri.png');
await copyFile(path.join(here, '../../../src-tauri/icons/128x128.png'), picture);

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
  const make = name => service.sessions.create({ agent: 'claude', view: 'gui', name, cwd: repo });
  const cami = await make('Cami modeli');
  const arayuz = await make('Arayüz düzeltme');
  const post = async (chat, args) => { await call('POST', `/gui/${chat.id}/send`, { text: `beyin:post_question ${JSON.stringify(args)}` }); await until(async () => !(await call('GET', `/gui/${chat.id}`)).working); };
  await post(cami, { header: 'Kubbe rengi', question: 'Kubbe için hangi renk tonu?', options: [{ label: 'Turkuaz', description: 'Paletteki ana ton' }, { label: 'Lacivert' }, { label: 'Altın' }], recommended: 'Turkuaz', images: [picture] });
  await post(cami, { header: 'Minare', question: 'Minare sayısı kaç olsun? (birden fazla seçilebilir)', options: [{ label: 'Bir' }, { label: 'İki' }], multiSelect: true });
  await call('POST', `/gui/${arayuz.id}/send`, { text: 'ask-question' });
  await until(async () => (await call('GET', '/pending-questions')).questions.length === 3);
  await call('POST', '/settings', { colorScheme: 'dark', ultra: { chats: [cami.id, arayuz.id], beyinChat: false } });

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(10000);

  // Ultra Takip: closed it is a narrow tab with the count; open, one line per question with the chat's name.
  await page.goto(`${service.urls.workspace}#/ultra-takip`);
  const ultra = page.locator('aside.pq-ultra');
  await ultra.locator('.pq-tab').waitFor();
  assert.equal(await ultra.locator('.pq-tab .pq-count').innerText(), '3');
  assert.ok((await ultra.boundingBox()).width <= 40, 'Closed, it takes no room.');
  await shot(page, 'kapali.png');
  await ultra.locator('.pq-tab').click();
  await ultra.locator('.pq-row').nth(2).waitFor();
  assert.equal(await ultra.locator('.pq-detail').count(), 0, 'Lines only until one is clicked.');
  assert.match(await ultra.locator('.pq-row[data-kind="panel"] .pq-from').innerText(), /Arayüz düzeltme/);
  await shot(page, 'acik-liste.png');
  const kubbe = ultra.locator('.pq-row').filter({ hasText: 'Kubbe rengi' });
  await kubbe.locator('.pq-line').click();
  await kubbe.locator('.pq-detail').waitFor();
  assert.match(await kubbe.locator('.pq-option.recommended').innerText(), /Turkuaz\s*Önerilen\s*Paletteki ana ton/, 'Opened, the choices show their lines.');
  await kubbe.locator('.pq-images img').evaluate(image => image.complete || new Promise(resolve => { image.onload = resolve; }));
  assert.ok(await kubbe.locator('.pq-images img').evaluate(image => image.naturalWidth > 0), 'The picture loads.');
  await shot(page, 'genislemis-soru.png');
  await kubbe.locator('.pq-images button').click();
  await page.locator('.pq-lightbox img').waitFor();
  await shot(page, 'gorsel-buyuk.png');
  await page.locator('.pq-lightbox').click();
  // "Sohbette aç" opens the asking chat beside the map.
  await kubbe.getByRole('button', { name: 'Sohbette aç' }).click();
  await page.locator('#ultra-chat-side .agent-focus').waitFor();
  // Reloaded, the column stays open.
  await page.reload();
  await page.locator('aside.pq-ultra .pq-ultra-head').waitFor();

  // Above the chat: one thin line; open, only this chat's posted questions (its own panel stays in the flow).
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  await page.locator('.side-chat-open').filter({ hasText: 'Arayüz düzeltme' }).click();
  const strip = page.locator('.agent-chat .pq-strip');
  await strip.waitFor();
  await strip.locator('.pq-strip-head').click();
  await strip.locator('.pq-panel-note').waitFor();
  assert.equal(await strip.locator('.pq-row').count(), 0, 'A panel only counts here.');
  await strip.locator('.pq-strip-head').click();
  await page.locator('.side-chat-open').filter({ hasText: 'Cami modeli' }).click();
  await strip.locator('.pq-strip-head').waitFor();
  assert.equal(await strip.locator('.pq-rows').count(), 0, 'Closed, it is one line.');
  assert.ok((await strip.boundingBox()).height < 40);
  assert.match(await strip.locator('.pq-strip-head').innerText(), /Bekleyen sorular\s*2/);
  await shot(page, 'sohbet-ustu-serit.png');
  await strip.locator('.pq-strip-head').click();
  await strip.locator('.pq-row').nth(1).waitFor();
  await shot(page, 'sohbet-ustu-serit-acik.png');

  // One click on a single choice answers it; the chat gets the answer as a message and the question leaves.
  const kubbeRow = strip.locator('.pq-row').filter({ hasText: 'Kubbe rengi' });
  await kubbeRow.locator('.pq-line').click();
  await kubbeRow.getByRole('button', { name: /Lacivert/ }).click();
  await until(async () => (await call('GET', `/gui/${cami.id}`)).messages.some(message => message.role === 'user' && message.text === 'Cevap · Kubbe rengi: Lacivert'));
  await until(async () => await strip.locator('.pq-row').count() === 1);
  // A multi choice waits for "Cevabı gönder".
  const minare = strip.locator('.pq-row').filter({ hasText: 'Minare' });
  await minare.locator('.pq-line').click();
  await minare.getByRole('button', { name: /^Bir/ }).click();
  await minare.getByRole('button', { name: /^İki/ }).click();
  await minare.getByRole('button', { name: 'Cevabı gönder' }).click();
  // The chat is busy with the first answer, so this one waits in its queue, as any message does.
  await until(async () => { const state = await call('GET', `/gui/${cami.id}`); return [...state.messages, ...(state.queue || [])].some(item => item.text === 'Cevap · Minare: Bir, İki'); });
  await strip.waitFor({ state: 'detached' });
  assert.equal((await call('GET', '/pending-questions')).questions.length, 1, 'The panel of the other chat still waits.');
  assert.deepEqual(errors, []);
  console.log('pending-questions-ui: ok');
} finally {
  await browser?.close();
  await service?.close();
}
