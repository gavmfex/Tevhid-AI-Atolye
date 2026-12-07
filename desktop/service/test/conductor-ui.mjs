// The Beyin chat in a real browser with an isolated service and fake chats: the user marks a chat from its menu,
// the mark shows in the list, the chat opens a worker with its tools and follows it, and the worker shows
// "Beyin açtı" in Chats and in Ultra Takip. No AI is called.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { sleep } from '../util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache', 'conductor-ui-'));
const shots = process.env.ATOLYE_SHOTS || base;
await mkdir(shots, { recursive: true });
const repo = path.join(base, 'repo'), home = path.join(base, 'home');
await mkdir(path.join(repo, 'workspace'), { recursive: true });

let service, browser;
try {
  service = await createService({ repo, uiDir: path.join(root, 'dist'), mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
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
  const brain = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Beyin', cwd: repo });
  await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Sıradan sohbet', cwd: repo });
  const shell = await service.sessions.create({ agent: 'codex', view: 'gui', name: 'Codex sohbeti', cwd: repo });

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  // The worker's row says "Beyin açtı": the Beyin chat's own row is found by its ID.
  const row = name => ['Beyin', 'Codex sohbeti'].includes(name) ? page.locator(`.side-chat[data-chat-id="${name === 'Beyin' ? brain.id : shell.id}"]`) : page.locator('.side-chat').filter({ hasText: name });
  const menu = async name => { await row(name).hover(); await row(name).locator('.side-chat-more').click(); return page.locator('.side-menu') };

  // Both visual agents offer the Beyin mark.
  let items = await menu('Codex sohbeti');
  await items.getByRole('menuitem', { name: 'Beyin sohbeti yap' }).click();
  await row('Codex sohbeti').locator('.conductor-mark.lead').waitFor();
  assert.equal(service.sessions.get(shell.id).conductor, true);
  items = await menu('Codex sohbeti');
  await row('Codex sohbeti').locator('.side-chat-more').click({ force: true });
  await page.locator('.side-menu').waitFor({ state: 'detached' });
  items = await menu('Beyin');
  await items.getByRole('menuitem', { name: 'Beyin sohbeti yap' }).click();
  await row('Beyin').locator('.conductor-mark.lead').waitFor();
  assert.equal(service.sessions.items.get(brain.id).conductor, true);
  assert.equal(await row('Sıradan sohbet').locator('.conductor-mark').count(), 0);
  assert.equal(await row('Codex sohbeti').locator('.conductor-mark').count(), 0);

  // Beyin opens a worker with its own tool, gives it its first message and adds it to Ultra Takip.
  await turn(brain.id, 'beyin:open_chat {"agent":"claude","name":"Kapı modeli","model":"sonnet"}');
  const worker = [...service.sessions.items.values()].find(item => item.openedBy?.id === brain.id);
  assert.ok(worker, 'the worker was opened');
  await turn(brain.id, `beyin:send_to_chat {"id":"${worker.id}","text":"echo:Kapı modeline başladım."}`);
  await turn(brain.id, `beyin:follow_chat {"id":"${worker.id}"}`);
  await row('Kapı modeli').locator('.conductor-mark.by').waitFor();
  assert.equal(await row('Kapı modeli').locator('.conductor-mark.by').innerText(), 'Beyin açtı');
  assert.equal(await row('Kapı modeli').locator('.conductor-mark.by').getAttribute('title'), 'Beyin adlı Beyin sohbeti açtı');
  // A worker opens no visible chat (2026-11-24, "kendisi yönetsin, altında görünsün"): its helper runs under it instead.
  const chatsBefore = await page.locator('.side-chat').count();
  await turn(worker.id, `beyin:run_helper ${JSON.stringify({ agent: 'claude', name: 'Kapı betiği', task: 'Kapı betiğini yaz' })}`);
  const helped = service.sessions.items.get(worker.id).helpers.find(item => item.task === 'Kapı betiği');
  assert.ok(helped && helped.state === 'done' && /Kapı betiğini yaz/.test(helped.result), 'the helper answered on the worker’s cards');
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.side-chat').count(), chatsBefore, 'no new chat in the list');
  assert.equal([...service.sessions.items.values()].filter(item => item.openedBy?.id === worker.id).length, 0);
  // A sub-chat a worker opened before this still says "Alt sohbet" and who opened it.
  const sub = await service.sessions.create({ agent: 'codex', view: 'gui', name: 'Kapı konsepti', cwd: repo, openedBy: { id: worker.id, name: worker.name, beyin: false } });
  await row('Kapı konsepti').locator('.conductor-mark.by.sub').waitFor();
  assert.equal(await row('Kapı konsepti').locator('.conductor-mark.by.sub').innerText(), 'Alt sohbet');
  assert.equal(await row('Kapı konsepti').locator('.conductor-mark.by.sub').getAttribute('title'), 'Kapı modeli sohbeti açtı');
  // Groups (2026-11-11): a chat Beyin opens in a group, and one it moves, show in that group of the list at once.
  const folder = title => page.locator('.side-folder').filter({ has: page.locator('.side-group-toggle', { hasText: title }) })
  await turn(brain.id, `beyin:open_chat ${JSON.stringify({ agent: 'claude', name: 'Mescid konsepti', cwd: repo, group: 'Mescid' })}`);
  await folder('Mescid').locator('.side-chat', { hasText: 'Mescid konsepti' }).waitFor();
  await turn(brain.id, `beyin:set_chat_group {"id":"${worker.id}","group":"mescid"}`);
  await folder('Mescid').locator('.side-chat', { hasText: 'Kapı modeli' }).waitFor();
  assert.equal(await page.locator('.side-folder').count(), 1, 'the same name is the same group');
  await turn(brain.id, `beyin:set_chat_group {"id":"${worker.id}","group":""}`);
  await folder('Mescid').locator('.side-chat', { hasText: 'Kapı modeli' }).waitFor({ state: 'detached' });
  await row('Kapı modeli').waitFor();
  await row('Beyin').locator('.side-chat-open').click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(shots, 'beyin-sohbetler.png') });

  // Ultra Takip shows the worker with Beyin's small face after its name (the new layout, 2026-11-11).
  await page.goto(`${service.urls.workspace}#/ultra-takip`);
  const node = page.locator(`.ut-node[data-chat-id="${worker.id}"]`);
  await node.waitFor();
  assert.equal(await node.locator('.ut-by-beyin').getAttribute('title'), 'Beyin açtı');
  // The worker's sub-chat stands beside the worker, not with Beyin's face.
  const subNode = page.locator(`.ut-node[data-chat-id="${sub.id}"]`);
  await subNode.waitFor();
  assert.equal(await subNode.locator('.ut-by-beyin').count(), 0);
  const [at, near] = [await node.boundingBox(), await subNode.boundingBox()];
  assert.ok(Math.hypot(at.x - near.x, at.y - near.y) < 700, 'the sub-chat is placed beside its opener');
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(shots, 'beyin-ultra-takip.png') });

  // Taking the mark away from the menu.
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  items = await menu('Beyin');
  await items.getByRole('menuitem', { name: 'Beyin işaretini kaldır' }).click();
  await row('Beyin').locator('.conductor-mark').waitFor({ state: 'detached' });
  assert.equal(service.sessions.items.get(brain.id).conductor, false);
  assert.ok(shell);

  assert.deepEqual(errors, []);
  console.log(`Beyin sohbeti: OK (${shots})`);
} finally {
  await browser?.close();
  await service?.close();
}
