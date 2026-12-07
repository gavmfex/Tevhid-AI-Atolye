// Manual project-group ordering stays stable through activity and reloads. Uses an isolated fake agent.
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
  await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Workshop chat', cwd: repo });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 860 } })).newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/sohbetler`);

  const labels = page.locator('.side-group-toggle > span:not(.ws-mark)');
  await labels.nth(1).waitFor();
  const initial = await labels.allTextContents();
  assert.equal(initial.length, 2);
  const sections = page.locator('.side-section').filter({ has: page.locator('.side-group-toggle') });
  await sections.nth(1).locator('h3').hover();
  await sections.nth(1).locator('.side-group-move').first().click();
  assert.deepEqual(await labels.allTextContents(), [...initial].reverse());
  await page.reload(); await labels.nth(1).waitFor();
  assert.deepEqual(await labels.allTextContents(), [...initial].reverse(), 'order survives reload');
  const gameSection = sections.filter({ has: page.locator('.side-group-toggle', { hasText: 'Oyun' }) });
  const beforeClick = await gameSection.locator('.side-chat-name').allTextContents();
  // Closing/reopening an old chat must only select it, never change its recency.
  await service.sessions.remove(first.id);
  await gameSection.locator('.side-chat').filter({ hasText: 'Birinci' }).locator('.side-agent.idle').waitFor();
  const stamp = service.sessions.get(first.id).updatedAt;
  await gameSection.locator('.side-chat-open').filter({ hasText: 'Birinci' }).click();
  await gameSection.locator('.side-chat.selected').filter({ hasText: 'Birinci' }).waitFor();
  assert.deepEqual(await gameSection.locator('.side-chat-name').allTextContents(), beforeClick, 'click keeps chat order');
  assert.equal(service.sessions.get(first.id).updatedAt, stamp, 'resume preserves activity timestamp');
  service.sessions.nativeEvent(service.sessions.get(first.id), { kind: 'turn-started' });
  await gameSection.locator('.side-chat-name').first().filter({ hasText: 'Birinci' }).waitFor();
  assert.deepEqual(await labels.allTextContents(), [...initial].reverse(), 'activity leaves groups in place');
  await sections.nth(0).locator('.side-group-drag').dragTo(sections.nth(1).locator('h3'));
  assert.deepEqual(await labels.allTextContents(), initial, 'drag reorders groups');
  await page.reload(); await labels.nth(1).waitFor();
  assert.deepEqual(await labels.allTextContents(), initial, 'drag order survives reload');
  if (shots) await shot(page, 'group-order');
  assert.deepEqual(errors, []);
  console.log('Group ordering UI passed: buttons, drag, persistence, activity and chat order.');
} finally {
  await browser?.close();
  await service?.close();
}
