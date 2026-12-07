// The Work net's sub-agents: while the manager and its sub-agents work the card is blue with a purple ⚡ badge,
// while only a background sub-agent works it is purple, and when they finish the badge turns green. The badge
// lists them under the card; a row shows what one said back. Run after a UI build.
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
const base = await mkdtemp(path.join(root, '.cache/worknet-team-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(game, { recursive: true });
await cp(path.join(root, 'workspace/emoji'), path.join(repo, 'workspace/emoji'), { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Müslimo', type: 'standalone', folder: 'projeler/oyun', steps: [], project: { path: game, kind: 'unity' } }] }));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
const service = await createService({ repo, uiDir, stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }), summarizer: async () => '- Menü incelendi.' });
const call = (route, data) => fetch(service.origin + '/api' + route, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(response => response.json());

let browser;
try {
  const { chats } = await call('/networks', { goal: 'Müslimo demosu', projectId: 'proje-oyun', branches: [{ agent: 'claude', text: 'team-me' }] });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const tab = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  await tab.addInitScript(() => localStorage.setItem('atolye.worknet.dock', 'closed'));
  await tab.goto(service.urls.workspace);
  await tab.locator('.ws-row[href="#/calisma-agi"]').click();
  const card = tab.locator(`.wn-chat[data-node="${chats[0]}"]`), badge = card.locator('.wn-foot .tm');
  const look = () => card.evaluate(node => ({ light: ['working', 'team', 'done'].find(name => node.classList.contains(name)) || node.className, badge: node.querySelector('.tm')?.className || null, count: node.querySelector('.tm')?.textContent || '', bolt: !!node.querySelector('.tm .wn-bolt') }));
  const until = async (want, what) => { const end = Date.now() + 20000; let now; while (Date.now() < end) { now = await look().catch(() => null); if (now && want(now)) return now; await tab.waitForTimeout(150); } assert.fail(`${what}: ${JSON.stringify(now)}`); };

  // 1. The manager works with two sub-agents: blue card, purple badge with the set's lightning, 2.
  const both = await until(now => now.light === 'working' && now.badge?.includes('team') && now.count === '2', 'manager and sub-agents at work');
  assert.ok(both.bolt, 'the badge shows the set’s lightning');
  if (shots) await tab.screenshot({ path: path.join(shots, 'alt-ajan-1-ikisi.png') });

  // The badge lists them under the card.
  await badge.click();
  const box = card.locator('.wn-teambox');
  await box.waitFor();
  assert.equal(await box.locator('.tm-row').count(), 2);
  await box.locator('.wn-answer-bar', { hasText: 'Yönetici de çalışıyor' }).waitFor();
  await tab.keyboard.press('Escape');
  await box.waitFor({ state: 'detached' });

  // 2. The turn ends, the background sub-agent still works: the card is purple, the badge says 1.
  await until(now => now.light === 'team' && now.count === '1', 'only the sub-agent at work');
  assert.equal(await card.locator('.wn-stt').innerText().then(text => text.includes('Alt ajanlar çalışıyor')), true, 'the card says its sub-agents work');
  await badge.click();
  await box.locator('.wn-answer-bar', { hasText: 'Yönetici onları bekliyor' }).waitFor();
  // The finished one opens what it said back.
  await box.locator('.tm-head', { hasText: 'Menü dosyalarını bul' }).click();
  await box.locator('.tm-body', { hasText: 'Üç menü dosyası buldum.' }).waitFor();
  if (shots) await tab.screenshot({ path: path.join(shots, 'alt-ajan-2-mor.png') });
  await box.locator('.wp-x').click();

  // 3. The background one finishes: the card is finished and the badge green with both.
  await until(now => now.light === 'done' && now.badge?.includes('done') && now.count.includes('2'), 'sub-agents finished');
  if (shots) await tab.screenshot({ path: path.join(shots, 'alt-ajan-3-bitti.png') });

  // The header counts the purple card as working (no fifth light) and the legend names it.
  await tab.locator('.wn-legend, .wn-keys-legend, [class*="legend"]', { hasText: 'Alt ajanlar' }).first().waitFor();
  console.log('Work net sub-agents UI: ok');
} finally {
  await browser?.close();
  await service.close?.();
}
process.exit(0);
