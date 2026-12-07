// Task context package in a real browser: defaults, suggestions that stay unticked, refused secret
// files, size estimates, the exact preview and delivery to the chosen chat only. Run after a UI build
// (npm run build, or ATOLYE_UI_DIR). Chats are fakes; no AI is called.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, cp, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
const shots = process.env.ATOLYE_EVIDENCE_DIR ? path.resolve(process.env.ATOLYE_EVIDENCE_DIR) : null;
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/context-ui-'));
const game = path.join(repo, 'oyun');
for (const dir of ['workspace/gorev', 'workspace/projeler/oyun', 'oyun/Assets', 'oyun/ProjectSettings', 'oyun/.atolye/bilgi', 'oyun/.atolye/devir']) await mkdir(path.join(repo, dir), { recursive: true });
await writeFile(path.join(repo, 'workspace/gorev/notlar.md'), '# Zıplama hissi\n');
await writeFile(path.join(repo, 'workspace/projeler/oyun/ozet.md'), '# Oyun\n');
await writeFile(path.join(game, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: 6000.0.1f1\n');
await writeFile(path.join(game, 'Assets/Player.cs'), 'class Player {\n  string api_key = "abcdef123456";\n  float jumpForce = 7f;\n}\n');
await writeFile(path.join(game, '.env'), 'OPENAI_API_KEY=sk-gercekanahtar1234567890\n');
await writeFile(path.join(game, '.atolye/bilgi/zıplama-kararları.md'), '# Zıplama kararları\n\nZıplama kuvveti 7.\n');
await writeFile(path.join(game, '.atolye/bilgi/ses-ayarlari.md'), '# Ses\n\nMüzik %60.\n');
await writeFile(path.join(game, '.atolye/devir/2026-10-05-1200-ziplama.md'), '# Devir notu\n');
const day = new Date().toISOString().slice(0, 10);
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [
  { id: 'proje-oyun', title: 'Oyun', description: '', folder: 'projeler/oyun', category: 'game', created: day, updated: day, status: 'active', type: 'standalone', steps: [{ name: 'Proje özeti', path: 'ozet.md' }], project: { path: game, kind: 'unity', version: '6000.0.1f1' } },
  { id: 'ziplama', title: 'Zıplama hissi', description: '', folder: 'gorev', category: 'task', created: day, updated: day, status: 'active', steps: [{ name: 'Notlar', path: 'notlar.md' }],
    task: { state: 'working', goal: 'Karakter zıplama tuşuna gecikmesiz tepki versin.', criteria: [{ text: 'Space ile zıplar', done: false }], reference: '', owner: '', kind: 'game', projectId: 'proje-oyun', files: ['Assets/Player.cs', '.env'], chats: [{ id: 'claude', name: 'Kod sohbeti', agent: 'claude' }], evidence: [], feedback: [], approval: null, history: [] } },
] }, null, 2));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
const service = await createService({ repo, uiDir });
const writes = {};
for (const agent of ['claude', 'codex']) {
  const session = service.sessions.make({ id: agent, name: agent === 'claude' ? 'Kod sohbeti' : 'Başka sohbet', agent, cwd: game, status: 'running', open: true, pinned: false, createdAt: new Date().toISOString(), cols: 90, rows: 30 });
  service.sessions.items.set(agent, session); await service.sessions.hydrate(session);
  writes[agent] = []; session.process = { write: data => writes[agent].push(data), resize() {}, kill() {}, onExit: () => ({ dispose() {} }) };
}

let browser;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const calls = []; page.on('request', request => calls.push(new URL(request.url()).pathname));
  await fetch(`${service.origin}/api/settings`, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ chatsDocked: false }) });
  await page.goto(service.urls.workspace + '#/ziplama');
  await page.locator('.task-panel').getByRole('button', { name: 'Bağlam paketi' }).click();
  const dialog = page.getByRole('dialog', { name: 'Bağlam paketi' });
  const row = text => dialog.locator('.context-groups li', { hasText: text });
  await row('Zıplama hissi').waitFor();
  assert.deepEqual(await dialog.locator('.context-groups input:checked').count(), 1, 'Only the task is ticked.');
  assert.equal(await row('zıplama-kararları.md').locator('.asset-badge').innerText(), 'ilgili görünüyor');
  assert.equal(await row('ses-ayarlari.md').locator('.asset-badge').count(), 0);
  assert.equal(await row('.env').locator('input').isDisabled(), true);
  assert.match(await row('.env').innerText(), /dışarıda: anahtar ya da şifre içerebilir/);
  const total = async () => Number(/~(\d+)/.exec(await dialog.locator('.context-total').innerText())[1]);
  const before = await total();
  await row('Player.cs').locator('input').check();
  await row('Player.cs').getByLabel('Assets/Player.cs nasıl eklensin').selectOption('content');
  await row('zıplama-kararları.md').locator('input').check();
  await page.waitForTimeout(600);
  assert.ok(await total() > before, 'The size grows with the selection.');
  const shown = await total();
  assert.equal(await dialog.getByLabel('Sohbet', { exact: true }).inputValue(), 'claude', 'The task’s linked chat is suggested.');
  if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, 'baglam-secim.png') }); }

  await dialog.getByRole('button', { name: 'Önizleme' }).click();
  const text = await dialog.locator('.context-text').innerText();
  assert.match(text, /^# Bağlam paketi: Zıplama hissi[\s\S]*## Görev: Zıplama hissi[\s\S]*## Dosya: Assets\/Player\.cs[\s\S]*api_key = \[gizli değer çıkarıldı\][\s\S]*## Proje kararı: zıplama-kararları\.md/);
  assert.doesNotMatch(text, /Müzik|sk-gercek|Devir notu/);
  assert.match(await dialog.locator('.annotator-targets').innerText(), /1 gizli değer çıkarıldı/);
  assert.equal(Number(/~(\d+)/.exec(await dialog.locator('.annotator-targets').innerText())[1]), shown, 'The size shown before the preview is the real size.');
  assert.equal(writes.claude.length + writes.codex.length, 0, 'The preview sends nothing.');
  if (shots) await page.screenshot({ path: path.join(shots, 'baglam-onizleme.png') });
  await dialog.getByRole('button', { name: 'Sohbete ekle' }).click();
  await dialog.waitFor({ state: 'detached' });
  const delivered = writes.claude.join('').replace(/^\x1b\[200~|\x1b\[201~$/g, '');
  assert.equal(delivered.trim(), text.trim(), 'The chat got the previewed text.');
  assert.deepEqual(writes.codex, []);

  // File mode on a narrow window.
  await page.setViewportSize({ width: 420, height: 860 });
  await page.locator('.task-panel').getByRole('button', { name: 'Bağlam paketi' }).click();
  await row('Zıplama hissi').waitFor();
  await dialog.getByLabel('Gönderim biçimi').selectOption('file');
  await dialog.getByLabel('Sohbet', { exact: true }).selectOption('');
  await dialog.getByRole('button', { name: 'Önizleme' }).click();
  const file = await dialog.locator('.annotator-targets dd').nth(2).innerText();
  assert.match(file, /\.atolye[\\/]baglam[\\/]ziplama-[a-f0-9]{16}\.md$/);
  if (shots) await page.screenshot({ path: path.join(shots, 'baglam-dar.png') });
  await dialog.getByRole('button', { name: 'Dosyayı kaydet' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.match(await readFile(file, 'utf8'), /## Görev: Zıplama hissi/);
  assert.equal(writes.claude.length, 1, 'Saving only does not message a chat.');

  assert.ok(!calls.some(call => /coordinator|\/gui\/.+\/send/.test(call)), 'No AI call.');
  assert.deepEqual(errors, []);
  console.log('Context package UI checks passed.');
} catch (error) {
  console.error(error); process.exitCode = 1
} finally {
  await browser?.close();
  await service.close();
}
