// Chats that branch off, as in Claude Code: a message forks into a new chat with its text waiting in the box,
// Alt+Enter starts unrelated work in a chat of its own, and a conversation started in a terminal continues here
// from History. Fake Claude Code, a home of its own. CHAT_FORK_SHOTS=<folder> keeps screenshots;
// ATOLYE_TEST_UI points at another UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/chat-fork-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(game, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
// A conversation started in a terminal, in Claude Code's own folder.
const outside = path.join(home, '.claude', 'projects', 'C--Oyun');
await mkdir(outside, { recursive: true });
await writeFile(path.join(outside, '11111111-2222-4333-8444-555555555555.jsonl'), [
  { type: 'user', uuid: 'u1', cwd: game, timestamp: new Date().toISOString(), message: { role: 'user', content: 'Zıplamayı düzelt' } },
  { type: 'assistant', uuid: 'a1', message: { id: 'm1', content: [{ type: 'text', text: 'Terminalde düzelttim.' }] } },
].map(line => JSON.stringify(line)).join('\n') + '\n');
const shots = process.env.CHAT_FORK_SHOTS;
let step = 0;
const shot = async (page, name) => { if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${String(++step).padStart(2, '0')}-${name}.png`) }); } };

let service, browser;
try {
  service = await createService({ repo, uiDir: process.env.ATOLYE_TEST_UI || path.join(root, 'dist'), mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Ana', cwd: game });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 860 } })).newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  const box = page.locator('.chat-pane.primary .ac-input-row textarea');
  const send = async (text, answer) => { await box.fill(text); await box.press('Enter'); await page.locator('.chat-pane.primary .agent-markdown').filter({ hasText: answer }).waitFor() };
  await send('echo:birinci cevap', 'birinci cevap');
  await send('echo:ikinci cevap', 'ikinci cevap');

  // Fork from the second message: a new chat with the first turn, the second request waiting in its box.
  const second = page.locator('.agent-row.user').filter({ hasText: 'echo:ikinci cevap' });
  await second.hover();
  await second.getByRole('button', { name: 'Buradan çatalla' }).click();
  await page.locator('.side-chat').filter({ hasText: 'Ana · çatal' }).waitFor();
  await page.locator('.chat-headline-name').filter({ hasText: 'Ana · çatal' }).waitFor();
  await page.waitForFunction(() => document.querySelector('.chat-pane.primary .ac-input-row textarea')?.value === 'echo:ikinci cevap');
  assert.equal(await page.locator('.chat-pane.primary .agent-markdown').filter({ hasText: 'ikinci cevap' }).count(), 0);
  await page.locator('.chat-pane.primary .agent-markdown').filter({ hasText: 'birinci cevap' }).waitFor();
  assert.equal(await page.locator('.chat-headline .chat-title').count(), 1, 'one chat menu above the chat after switching');
  await shot(page, 'catal');
  await box.press('Enter');
  await page.locator('.chat-pane.primary .agent-markdown').filter({ hasText: 'ikinci cevap' }).waitFor();

  // Alt+Enter: unrelated work starts a chat of its own; this one stays in view.
  const tabs = await page.locator('.side-chat').count();
  await box.fill('echo:yan iş bitti'); await box.press('Alt+Enter');
  await page.locator('.agent-flash').filter({ hasText: 'Yeni sohbette başladı' }).waitFor();
  await page.waitForFunction(count => document.querySelectorAll('.side-chat').length === count + 1, tabs);
  await page.locator('.chat-headline-name').filter({ hasText: 'Ana · çatal' }).waitFor();
  assert.equal(await box.inputValue(), '');

  // The new chat screen lists it under the place too, without copying an id.
  await page.keyboard.press('Control+Shift+T');
  await page.locator('.cs-agents').getByRole('radio', { name: 'Claude Code' }).click();
  await page.locator('.cs-link', { hasText: 'Bir CLI sohbetini sürdür' }).click();
  await page.locator('.cs-outside button').filter({ hasText: 'Zıplamayı düzelt' }).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.chat-start').waitFor({ state: 'detached' });

  // History → Started elsewhere: the terminal conversation continues here with its messages.
  await page.locator('.side-nav-item').filter({ hasText: 'Geçmiş' }).click();
  await page.locator('.history-filters button').filter({ hasText: 'Dışarıda başlayan' }).click();
  await page.locator('.history-item').filter({ hasText: 'Zıplamayı düzelt' }).waitFor();
  await shot(page, 'disarida-baslayan');
  await page.locator('.history-item').filter({ hasText: 'Zıplamayı düzelt' }).locator('.history-open').click();
  await page.locator('.chat-pane.primary .agent-markdown').filter({ hasText: 'Terminalde düzelttim.' }).waitFor();
  await shot(page, 'devam');
  assert.deepEqual(errors, []);
  console.log('Chat fork UI passed.');
} finally {
  await browser?.close();
  await service?.close();
}
