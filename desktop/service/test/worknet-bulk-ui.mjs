// The whole Work net screen: a chat sent from an issue shows the issue's key and deleting it offers to mark
// the issue done; the ⏱ button in the header opens the screen's working time, cost and tokens (there is no
// Bulk menu any more); a new chat can start a chain from a template whose later steps wait. Run after a UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const shots = process.env.ATOLYE_EVIDENCE_DIR ? path.resolve(process.env.ATOLYE_EVIDENCE_DIR) : null;
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/worknet-bulk-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(game, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Müslimo', type: 'standalone', folder: 'projeler/oyun', steps: [], project: { path: game, kind: 'unity' } }] }));
const service = await createService({ repo, uiDir: path.join(root, 'dist'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
const call = (route, data) => fetch(service.origin + '/api' + route, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(response => response.json());
const until = async check => { const end = Date.now() + 8000; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await new Promise(resolve => setTimeout(resolve, 25)); } };

let browser;
try {
  // Texts avoid tool words (menü, sahne…): a finished turn would try to grab that tool's screen.
  // Two chats that finish at once ('look-at:' makes the fake agent answer without asking), the second a step after the first.
  const done = await call('/networks', { projectId: 'proje-oyun', goal: 'Notlar', branches: [{ agent: 'claude', text: 'look-at:bir.png' }, { agent: 'claude', text: 'look-at:iki.png', after: true }] });
  const [one, two] = done.chats.map(id => service.sessions.get(id));
  await until(() => one.spend?.turns && two.spend?.turns);
  // A chat sent from an issue waits for a permission.
  const issue = await call('/issues', { title: 'Kayıt sistemi', projectId: 'proje-oyun', assignee: 'agent:claude' });
  const sent = service.sessions.get((await call(`/issues/${issue.id}/send`, {})).chat);
  await until(() => sent.activity === 'waiting');

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const tab = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  await tab.goto(service.urls.workspace);
  await tab.locator('.ws-row[href="#/calisma-agi"]').click();
  await tab.locator('.wn-root').waitFor();
  await tab.locator(`[data-node="${two.id}"]`).waitFor();

  // The issue's key in its chat's card tip (not on its foot); the screen's time and cost in the header.
  await tab.locator(`[data-node="${sent.id}"] .wn-card[title*="TOA-1"]`).waitFor();
  assert.equal(await tab.locator(`[data-node="${sent.id}"] .wn-foot .iss`).count(), 0);
  assert.equal(await tab.locator('.wn-head .wn-btn', { hasText: 'Toplu' }).count(), 0);
  await tab.locator('.wn-head .wn-spend').click();
  assert.match(await tab.locator('.wn-spend-pop .wn-spend-total').textContent(), /token/);
  assert.equal(await tab.locator('.wn-spend-pop .wn-spend-row').count(), 2);
  if (shots) await tab.screenshot({ path: path.join(shots, 'calisma-agi-harcama.png') });
  await tab.locator('.wn-head .wn-spend').click();
  await tab.locator('.wn-spend-pop').waitFor({ state: 'detached' });

  // A chain from a template: three chats, the later two waiting for the one before.
  await tab.locator('.wn-head .wn-btn.primary', { hasText: 'Yeni sohbet' }).click();
  await tab.locator('.wn-templates button', { hasText: 'Yap, dene, gözden geçir' }).click();
  await tab.locator('.wn-drawer textarea').first().fill('Kayıt ekranını bitir');
  if (shots) await tab.screenshot({ path: path.join(shots, 'calisma-agi-kalip.png') });
  const before = new Set(service.sessions.list().map(chat => chat.id));
  await tab.locator('.wn-drawer .wn-btn.primary', { hasText: 'Zinciri başlat (3 adım)' }).click();
  const fresh = () => service.sessions.list().filter(chat => !before.has(chat.id));
  // The steps are made one after another: wait until the last one is in place.
  await until(() => fresh().length === 3 && fresh().filter(chat => chat.queued).length === 2);
  const chain = fresh().sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  assert.deepEqual(chain.map(chat => !!chat.queued), [false, true, true]);
  await tab.locator('.wn-chat.queued').first().waitFor();

  // Deleting the issue's chat offers to mark the issue done.
  await tab.locator(`[data-node="${sent.id}"] .wn-card`).hover();
  await tab.locator(`[data-node="${sent.id}"] .wn-acts button.del`).click();
  const box = tab.locator('.wn-modal .wn-check-row', { hasText: 'TOA-1 görevini de bitti olarak işaretle' });
  await box.waitFor();
  assert.equal(await box.locator('input').isChecked(), true);
  await tab.locator('.wn-modal .wn-btn.primary').click();
  await until(async () => (await call('/issues')).issues.find(item => item.id === issue.id).status === 'done');
  console.log('Work net bulk UI: ok');
} finally {
  await browser?.close();
  await service.close();
}
