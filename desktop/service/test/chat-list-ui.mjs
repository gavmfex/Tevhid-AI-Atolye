// The chat list as in Claude Code: archiving takes a chat out of the list and History keeps it; Ctrl+click opens
// a chat beside the one in view; a new chat in a Git folder can start in a separate copy (worktree) on a new
// branch. Fake Claude Code, a home of its own. CHAT_LIST_SHOTS=<folder> keeps screenshots;
// ATOLYE_TEST_UI points at another UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/chat-list-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(game, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: game, windowsHide: true, stdio: 'pipe' }).toString().trim();
git('init', '-b', 'main'); await writeFile(path.join(game, 'Hero.cs'), 'class Hero {}\n'); git('add', '.'); git('commit', '-m', 'ilk');
const shots = process.env.CHAT_LIST_SHOTS;
let step = 0;
const shot = async (page, name) => { if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${String(++step).padStart(2, '0')}-${name}.png`) }); } };

let service, browser;
try {
  service = await createService({ repo, uiDir: process.env.ATOLYE_TEST_UI || path.join(root, 'dist'), mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const first = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Birinci', cwd: game });
  await service.sessions.create({ agent: 'claude', view: 'gui', name: 'İkinci', cwd: game });
  await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Eski iş', cwd: game });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 860 } })).newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  const row = name => page.locator('.side-chat').filter({ hasText: name });

  // Archive: the chat leaves the list; History keeps it, and taking it out puts it back.
  await row('Eski iş').hover();
  assert.equal(await row('Eski iş').getByRole('button', { name: 'Eski iş sohbetini arşivle' }).count(), 0);
  await row('Eski iş').click({ button: 'right' });
  await row('Eski iş').getByRole('menuitem', { name: /Arşivle/ }).click();
  await row('Eski iş').waitFor({ state: 'detached' });
  await page.locator('.side-nav-item').filter({ hasText: 'Geçmiş' }).click();
  await page.locator('.history-filters button').filter({ hasText: /^Arşiv$/ }).click();
  const archived = page.locator('.history-item').filter({ hasText: 'Eski iş' });
  await archived.waitFor();
  await shot(page, 'arsiv');
  await archived.getByRole('button', { name: 'Eski iş sohbetini arşivden çıkar' }).click();
  await page.locator('.history-item').filter({ hasText: 'Eski iş' }).waitFor({ state: 'detached' });
  await page.locator('.chat-history [aria-label="Geçmişi kapat"]').click();
  await row('Eski iş').waitFor();

  // Double click or F2 in the list renames a chat in place; Enter saves, Esc leaves the name as it was.
  const nameBox = page.locator('.side-chat.renaming input');
  const nameOf = id => service.sessions.list().find(item => item.id === id).name;
  await row('Birinci').locator('.side-chat-open').dblclick();
  await nameBox.fill('Birinci yeni');
  await nameBox.press('Enter');
  await row('Birinci yeni').waitFor();
  assert.equal(nameOf(first.id), 'Birinci yeni');
  await row('Birinci yeni').locator('.side-chat-open').focus();
  await page.keyboard.press('F2');
  await nameBox.fill('Vazgeçildi');
  await nameBox.press('Escape');
  await row('Birinci yeni').waitFor();
  assert.equal(nameOf(first.id), 'Birinci yeni');
  await row('Birinci yeni').locator('.side-chat-open').focus();
  await page.keyboard.press('F2');
  await nameBox.fill('Birinci');
  await nameBox.press('Enter');
  await row('Birinci').waitFor();
  // A chat other than the one in view: the name box stays open though the chat opens with the first click.
  await row('İkinci').locator('.side-chat-open').dblclick();
  await page.locator('.chat-headline-name').filter({ hasText: 'İkinci' }).waitFor();
  await page.waitForTimeout(400);
  assert.equal(await nameBox.inputValue(), 'İkinci');
  await nameBox.press('Escape');
  // A closed chat (archiving closed this one) takes a moment to open again; the name box survives that too.
  assert.equal(service.sessions.list().find(item => item.name === 'Eski iş').open, false);
  await row('Eski iş').locator('.side-chat-open').dblclick();
  await page.locator('.chat-headline-name').filter({ hasText: 'Eski iş' }).waitFor();
  await page.waitForTimeout(400);
  assert.equal(await nameBox.inputValue(), 'Eski iş');
  await nameBox.press('Escape');
  // F2 from the message box renames the chat in view.
  await row('İkinci').click();
  await page.locator('.chat-headline-name').filter({ hasText: 'İkinci' }).waitFor();
  await page.locator('.chat-pane.primary textarea').first().focus();
  await page.keyboard.press('F2');
  const headlineBox = page.locator('.chat-headline-input');
  assert.equal(await headlineBox.inputValue(), 'İkinci');
  await headlineBox.press('Escape');
  await page.locator('.chat-headline-name').waitFor();

  // Ctrl+click opens a chat beside the one in view.
  await row('Birinci').click();
  await page.locator('.chat-headline-name').filter({ hasText: 'Birinci' }).waitFor();
  await row('İkinci').click({ modifiers: ['Control'] });
  await page.locator('.chat-pane.secondary').waitFor();
  assert.equal(await page.locator('.chat-pane-header select').inputValue(), service.sessions.list().find(item => item.name === 'İkinci').id);
  // Both chats stay marked in the list; the pane in use is bright, the other faded.
  const listed = name => page.locator('.side-chat').filter({ hasText: name }).first();
  await listed('İkinci').and(page.locator('.selected:not(.faded)')).waitFor();
  await listed('Birinci').and(page.locator('.selected.faded')).waitFor();
  await page.locator('.chat-pane.primary').click({ position: { x: 40, y: 40 } });
  await listed('Birinci').and(page.locator('.selected:not(.faded)')).waitFor();
  await listed('İkinci').and(page.locator('.selected.faded')).waitFor();
  await page.locator('.chat-pane.secondary.faded').waitFor();
  assert.equal(await page.locator('.chat-pane.primary.faded').count(), 0);
  await page.locator('.chat-headline-name').filter({ hasText: 'Birinci' }).waitFor();
  await page.getByRole('button', { name: 'Yan yana görünüm', exact: true }).click();
  await page.locator('.chat-pane.secondary').waitFor({ state: 'detached' });

  // A new chat in the Git folder starts in a separate copy on a new branch.
  await page.keyboard.press('Control+Shift+T');
  await page.locator('.cs-agents').getByRole('radio', { name: 'Claude Code' }).click();
  const branch = page.locator('.cs-branch');
  await branch.filter({ hasText: 'main' }).waitFor();
  await branch.click();
  await page.locator('.cs-branches').getByRole('menuitemradio', { name: 'main', exact: true }).click();
  await branch.filter({ hasText: 'Yeni kopya · main dalından' }).waitFor();
  await shot(page, 'ayri-kopya');
  await page.locator('.cs-composer textarea').fill('echo:kopyada çalışıyorum');
  await page.locator('.cs-composer textarea').press('Enter');
  await page.locator('.agent-markdown').filter({ hasText: 'kopyada çalışıyorum' }).waitFor();
  const made = service.sessions.list().find(item => item.id !== first.id && item.cwd.includes('worktrees'));
  assert.ok(made, 'the chat works in the copy');
  assert.equal(made.cwd, path.join(game, '.claude', 'worktrees', 'echo-kopyada-calisiyorum'));
  assert.equal(execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: made.cwd, windowsHide: true }).toString().trim(), 'atolye/echo-kopyada-calisiyorum');
  assert.deepEqual(errors, []);
  console.log('Chat list UI passed.');
} finally {
  await browser?.close();
  await service?.close();
}
