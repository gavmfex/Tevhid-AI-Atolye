// The Work net's keys: ? lists the keys; the arrows move between the cards and Enter opens one; a row of the
// list under the pointer lights its card up; there is no Today window any more. Run after a UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
const shots = process.env.ATOLYE_EVIDENCE_DIR ? path.resolve(process.env.ATOLYE_EVIDENCE_DIR) : null;
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/worknet-keys-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(game, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Müslimo', type: 'standalone', folder: 'projeler/oyun', steps: [], project: { path: game, kind: 'unity' } }] }));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
const service = await createService({ repo, uiDir, stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }), summarizer: async () => '- Ana menü ekranı hazırlandı.' });
const call = (route, data) => fetch(service.origin + '/api' + route, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(response => response.json());

let browser;
try {
  const { chats } = await call('/networks', { goal: 'Müslimo demosu', projectId: 'proje-oyun', branches: [
    { agent: 'claude', text: 'Ana menü ekranını oluştur' }, { agent: 'claude', text: 'Envanter ekranını oluştur' },
  ] });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const tab = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  await tab.addInitScript(() => localStorage.setItem('atolye.worknet.dock', 'closed'));
  await tab.goto(service.urls.workspace);
  await tab.locator('.ws-row[href="#/calisma-agi"]').click();
  await tab.locator('.wn-root').waitFor();
  assert.equal(await tab.locator('.wn-helper').count(), 0, 'no sub-agent cards');

  // A list row under the pointer lights its card up.
  if (!(await tab.locator('.wn-side').count())) await tab.locator('.wn-side-toggle').click();
  await tab.locator('.wn-crow').first().hover();
  await tab.locator('.wn-chat.hl').waitFor();
  await tab.mouse.move(800, 600);
  await tab.waitForFunction(() => !document.querySelector('.wn-chat.hl'));

  // No Today: neither a header button nor the T key opens it.
  assert.equal(await tab.locator('.wn-head .wn-btn', { hasText: 'Bugün' }).count(), 0);
  await tab.evaluate(() => document.activeElement?.blur?.());
  await tab.keyboard.press('t');
  assert.equal(await tab.locator('.wn-modal').count(), 0);

  // ?: the keys.
  await tab.keyboard.press('?');
  await tab.locator('.wn-keys kbd').first().waitFor();
  if (shots) await tab.screenshot({ path: path.join(shots, 'calisma-agi-kisayollar.png') });
  await tab.keyboard.press('Escape');
  await tab.locator('.wn-keys').waitFor({ state: 'detached' });

  // Arrows: the project card first, then right to a chat, down to the next one; Enter opens it.
  await tab.evaluate(() => document.activeElement?.blur?.());
  await tab.keyboard.press('ArrowRight');
  assert.equal(await tab.evaluate(() => document.activeElement?.closest('[data-node]')?.dataset.node), 'root');
  await tab.keyboard.press('ArrowRight');
  const first = await tab.evaluate(() => document.activeElement?.closest('[data-node]')?.dataset.node);
  assert.ok(chats.includes(first), 'a chat card has the focus');
  await tab.keyboard.press('ArrowDown');
  const second = await tab.evaluate(() => document.activeElement?.closest('[data-node]')?.dataset.node);
  assert.ok(chats.includes(second) && second !== first, 'down to the other chat');
  await tab.keyboard.press('Enter');
  await tab.locator(`[data-node="${second}"].sel`).waitFor();
  console.log('Work net keys UI: ok');
} finally {
  await browser?.close();
  await service.close();
}
