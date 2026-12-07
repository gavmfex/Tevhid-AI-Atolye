// Task board and task panel in a real browser. Run after a UI build (npm run build, or set
// ATOLYE_UI_DIR to another vite outDir). Isolated repository and a fake chat; no agent login,
// live conversation or production setting is touched. ATOLYE_EVIDENCE_DIR keeps the screenshots.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, cp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
const shots = process.env.ATOLYE_EVIDENCE_DIR ? path.resolve(process.env.ATOLYE_EVIDENCE_DIR) : null;
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/tasks-ui-'));
const game = path.join(repo, 'oyun');
for (const dir of ['workspace/eski', 'workspace/projeler/oyun', 'oyun/Assets', 'oyun/ProjectSettings']) await mkdir(path.join(repo, dir), { recursive: true });
await writeFile(path.join(repo, 'workspace/eski/rapor.html'), '<h1>Eski rapor</h1>');
await writeFile(path.join(repo, 'workspace/projeler/oyun/ozet.md'), '# Gökyüzü Oyunu\n');
await writeFile(path.join(game, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: 6000.0.1f1\n');
await writeFile(path.join(game, 'Assets/Player.cs'), '// oyuncu\n');
const day = new Date().toISOString().slice(0, 10);
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [
  { id: 'eski', title: 'Eski kart', description: 'Görevsiz kart', folder: 'eski', category: 'research', created: day, updated: day, status: 'active', steps: [{ name: 'Rapor', path: 'rapor.html' }], extra: 'kalsın' },
  { id: 'proje-oyun', title: 'Gökyüzü Oyunu', description: 'Unity projesi', folder: 'projeler/oyun', category: 'game', created: day, updated: day, status: 'active', type: 'standalone', steps: [{ name: 'Proje özeti', path: 'ozet.md' }], project: { path: game, kind: 'unity', version: '6000.0.1f1' } },
] }, null, 2));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
const service = await createService({ repo, uiDir });
const session = service.sessions.make({ id: 'claude', name: 'Zıplama sohbeti', agent: 'claude', cwd: game, status: 'running', open: true, pinned: false, createdAt: new Date().toISOString(), cols: 90, rows: 30 });
service.sessions.items.set('claude', session); await service.sessions.hydrate(session);
session.process = { write() {}, resize() {}, kill() {} };
const registry = async () => JSON.parse(await readFile(path.join(repo, 'workspace/workspace.json'), 'utf8'));
const saved = async () => (await registry()).entities.find(item => item.task);

let browser;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const calls = []; page.on('request', request => { if (/\/api\/(coordinator|gui\/[\w-]+\/send|sessions\/[\w-]+\/input)/.test(request.url())) calls.push(request.url()); });
  await page.goto(service.urls.workspace + '#/kartlar');
  await page.getByRole('heading', { name: 'Eski kart' }).waitFor();
  assert.equal(await page.locator('.task-board').count(), 0, 'No board until there is a task.');

  // Create: title, goal, criteria, owner role and project.
  await page.getByRole('button', { name: '+ Yeni görev' }).first().click();
  const dialog = page.locator('.task-dialog');
  await dialog.getByLabel('Başlık').fill('Zıplama hissi');
  await dialog.getByLabel('Amaç').fill('Karakter tek tuşla, gecikmesiz zıplasın.');
  await dialog.getByLabel('Kabul ölçütleri').fill('Space ile zıplar\nAnimasyon oynar');
  await dialog.getByLabel('Sorumlu rol').selectOption('kod');
  await dialog.getByLabel('Çalışma yeri').selectOption('proje-oyun');
  await dialog.getByLabel('İlgili dosyalar').fill('Assets/Player.cs');
  await dialog.getByRole('button', { name: 'Görevi oluştur' }).click();
  const panel = page.locator('.task-panel');
  await panel.waitFor();
  assert.match(page.url(), /#\/ziplama-hissi$/);
  assert.equal(await panel.locator('.task-steps li.current').innerText(), 'Hazır');
  let task = (await saved()).task;
  assert.equal(task.kind, 'game'); assert.equal(task.projectId, 'proje-oyun'); assert.equal(task.owner, 'kod');
  assert.deepEqual(task.criteria, [{ text: 'Space ile zıplar', done: false }, { text: 'Animasyon oynar', done: false }]);
  assert.equal(await panel.locator('.task-facts').getByText('Kod ve Unity').count(), 1);

  // Link the open chat; its turns move the task, but finishing only reaches review.
  await panel.getByRole('button', { name: 'Açık bir sohbeti bağla' }).click();
  await panel.getByLabel('Açık bir sohbeti bağla').selectOption('claude');
  await panel.locator('.task-chat').getByText('Zıplama sohbeti').waitFor();
  service.sessions.nativeEvent(session, { kind: 'turn-started' });
  await panel.locator('.task-steps li.current', { hasText: 'Çalışılıyor' }).waitFor();
  service.sessions.nativeEvent(session, { kind: 'turn-completed', id: 'tur-1', text: 'bitti' });
  await panel.locator('.task-steps li.current', { hasText: 'Kontrol bekliyor' }).waitFor();
  task = (await saved()).task;
  assert.equal(task.approval, null); assert.deepEqual(task.history.map(item => item.by), ['chat', 'chat']);
  assert.equal(await panel.getByRole('button', { name: 'Oyunda doğrulandı' }).count(), 0, 'Verification waits for evidence.');
  assert.equal(await panel.getByRole('button', { name: 'Onayla' }).isDisabled(), true);

  // Criteria, evidence, verification and the user's own approval.
  await panel.getByText('Space ile zıplar').click();
  await page.waitForFunction(async () => true);
  await panel.getByLabel('Neyi kontrol ettiniz?').fill('Editörde Play: Space ile zıpladı, animasyon oynadı');
  await panel.getByLabel('Dosya (isteğe bağlı)').fill('Assets/Player.cs');
  await panel.getByRole('button', { name: 'Ekle', exact: true }).click();
  await panel.locator('.task-evidence li', { hasText: 'Editörde Play' }).waitFor();
  await panel.getByRole('button', { name: 'Oyunda doğrulandı' }).click();
  await panel.locator('.task-steps li.current', { hasText: 'Oyunda doğrulandı' }).waitFor();
  task = (await saved()).task;
  assert.equal(task.state, 'verified'); assert.equal(task.approval, null, 'Evidence and verification do not approve.');
  assert.equal(task.criteria[0].done, true);
  if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, 'gorev-paneli-genis.png') }); }
  await panel.getByRole('button', { name: 'Onayla' }).click();
  await panel.getByRole('button', { name: 'Onayı geri al' }).waitFor();
  task = (await saved()).task;
  assert.equal(task.state, 'approved'); assert.equal(task.approval.by, 'user');

  // Opening the linked file and the chat.
  await panel.locator('.task-files').getByRole('button', { name: 'Assets/Player.cs' }).click();
  await page.waitForFunction(() => true);

  // Board: the task sits in its column; the old card is still an ordinary card.
  await page.goto(service.urls.workspace + '#/kartlar');
  await page.locator('.task-column.approved .task-tile', { hasText: 'Zıplama hissi' }).waitFor();
  assert.equal(await page.locator('.task-column.approved .task-approved').count(), 1);
  await page.getByRole('heading', { name: 'Eski kart' }).waitFor();
  assert.equal((await registry()).entities.find(item => item.id === 'eski').extra, 'kalsın');
  if (shots) await page.screenshot({ path: path.join(shots, 'gorev-panosu-genis.png') });

  // Small screen (home, where no chat panel opens): the board wraps, the panel stays usable.
  await page.setViewportSize({ width: 420, height: 860 });
  await page.goto(service.urls.workspace + '#/kartlar');
  await page.locator('.task-tile').first().waitFor();
  const tile = await page.locator('.task-tile').first().boundingBox();
  assert.ok(tile && tile.x >= 0 && tile.x + tile.width <= 420, 'The task is visible without scrolling sideways.');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'No sideways scroll on the home page.');
  for (const name of ['+ Yeni görev', '+ Yeni kart']) { const button = await page.getByRole('button', { name }).first().boundingBox(); assert.ok(button && button.x + button.width <= 420 - 24, `${name} stays on screen.`); } // no right rail since layout B; keep the page gutter
  if (shots) await page.screenshot({ path: path.join(shots, 'gorev-panosu-dar.png') });
  await page.locator('.task-tile').first().click();
  await panel.waitFor();
  const box = await panel.boundingBox();
  assert.ok(box && box.width <= 420, 'The panel fits the narrow window.');
  assert.equal(await panel.locator('.task-body').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length), 1);
  if (shots) await page.screenshot({ path: path.join(shots, 'gorev-paneli-dar.png') });

  assert.deepEqual(calls, [], 'No AI call or chat input was made.');
  assert.deepEqual(errors, []);
  console.log('Task board UI checks passed.');
} finally {
  await browser?.close();
  await service.close();
}
