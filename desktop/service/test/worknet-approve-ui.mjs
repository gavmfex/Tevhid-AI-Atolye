// The Work net's green flag: an approved card leaves the canvas and its result the notifications; the header's
// "Approved (N)" button brings the approved cards back and hides them again. Run after a UI build.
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
const base = await mkdtemp(path.join(root, '.cache/worknet-approve-ui-'));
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

  // The first chat finishes: its result waits in the notifications.
  const ask = async () => (await call(`/gui/${chats[0]}`)).messages.find(message => message.permission?.status === 'pending');
  for (const end = Date.now() + 8000; !(await ask()) && Date.now() < end;) await tab.waitForTimeout(50);
  await call(`/gui/${chats[0]}/permission`, { requestId: (await ask()).permission.requestId, decision: 'allow' });
  const note = tab.locator(`.wp-pill.done[data-result="${chats[0]}"]`);
  await note.waitFor();
  assert.equal(await tab.locator('.wn-head .wn-btn', { hasText: 'Onaylananlar' }).count(), 0, 'nothing approved yet');

  // The green flag on its card: the card and its notification go away; the other chat stays.
  const card = tab.locator(`[data-node="${chats[0]}"]`);
  await card.locator('.wn-card').hover();
  await card.locator('.mark-btn').first().click();
  await card.waitFor({ state: 'detached' });
  await note.waitFor({ state: 'detached' });
  await tab.locator(`[data-node="${chats[1]}"]`).waitFor();
  const toggle = tab.locator('.wn-head .wn-btn', { hasText: 'Onaylananlar (1)' });
  await toggle.waitFor();

  // The button brings the approved card back, with its flag, and hides it again.
  await toggle.click();
  await card.waitFor();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  if (shots) await tab.screenshot({ path: path.join(shots, 'calisma-agi-onaylananlar.png') });
  await toggle.click();
  await card.waitFor({ state: 'detached' });
  assert.equal(await note.count(), 0, 'the approved result does not come back to the notifications');
  console.log('Work net approve UI: ok');
} finally {
  await browser?.close();
  await service.close();
}
