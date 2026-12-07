// Production recipe on a task in a real browser: choosing a recipe, the user's role per step, the
// exact prompt preview, paid consent, delivery to the chosen chat only, reading the manifest and
// approving outputs that become the next step's inputs. Run after a UI build (npm run build, or
// ATOLYE_UI_DIR). Chats are fakes; no AI is called and nothing paid starts.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, cp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
const shots = process.env.ATOLYE_EVIDENCE_DIR ? path.resolve(process.env.ATOLYE_EVIDENCE_DIR) : null;
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/production-ui-'));
const game = path.join(repo, 'oyun');
for (const dir of ['workspace/gorev', 'workspace/projeler/oyun', 'oyun/ProjectSettings', 'oyun/Efekt']) await mkdir(path.join(repo, dir), { recursive: true });
await writeFile(path.join(repo, 'workspace/gorev/notlar.md'), '# Ateş topu\n');
await writeFile(path.join(repo, 'workspace/projeler/oyun/ozet.md'), '# Oyun\n');
await writeFile(path.join(game, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: 6000.0.1f1\n');
const day = new Date().toISOString().slice(0, 10);
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [
  { id: 'proje-oyun', title: 'Oyun', description: '', folder: 'projeler/oyun', category: 'game', created: day, updated: day, status: 'active', type: 'standalone', steps: [{ name: 'Proje özeti', path: 'ozet.md' }], project: { path: game, kind: 'unity', version: '6000.0.1f1' } },
  { id: 'ates-topu', title: 'Ateş topu efekti', description: '', folder: 'gorev', category: 'task', created: day, updated: day, status: 'active', steps: [{ name: 'Notlar', path: 'notlar.md' }],
    task: { state: 'ready', goal: 'Büyücünün ateş topu okunaklı olsun.', criteria: [], reference: '', owner: '', kind: 'game', projectId: 'proje-oyun', files: [], chats: [], evidence: [], feedback: [], approval: null, history: [] } },
] }, null, 2));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
const service = await createService({ repo, uiDir });
const writes = {};
for (const agent of ['claude', 'codex']) {
  const session = service.sessions.make({ id: agent, name: agent === 'claude' ? 'Efekt sohbeti' : 'Başka sohbet', agent, cwd: game, status: 'running', open: true, pinned: false, createdAt: new Date().toISOString(), cols: 90, rows: 30 });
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
  await page.goto(service.urls.workspace + '#/ates-topu');
  const section = page.locator('.production');
  await section.getByLabel('Tarif').selectOption('effect');
  assert.match(await section.locator('.production-outline').innerText(), /Efekt referansı ve hareket çalışması · game-vfx-workflow · ücretli olabilir[\s\S]*Oyunda inceleme · gameplay-visual-review/);
  await section.getByRole('button', { name: 'Bu tarifi kullan' }).click();
  const first = section.locator('[data-step="reference"]');
  await first.waitFor();
  assert.equal(await first.getByRole('button', { name: 'Başlat…' }).isDisabled(), true, 'No role, no start.');
  assert.equal(await first.getByLabel('Efekt referansı ve hareket çalışması için rol').inputValue(), '', 'No role is preselected.');
  await first.getByLabel('Efekt referansı ve hareket çalışması için rol').selectOption('tasarim');
  await first.getByRole('button', { name: 'Başlat…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Adımı başlat' });
  await dialog.locator('.context-text', { hasText: 'game-vfx-workflow' }).waitFor();
  const prompt = await dialog.locator('.context-text').innerText();
  assert.match(prompt, /Görev: Ateş topu efekti · Efekt tarifi · Adım 1\/3[\s\S]*Görevin amacı: Büyücünün ateş topu okunaklı olsun\.[\s\S]*ücretli üretim içerebilir[\s\S]*\.atolye[\\/]uretim[\\/][a-f0-9]{8}[\\/]reference\.json/);
  assert.equal(await dialog.getByRole('button', { name: 'Sohbete ekle' }).isDisabled(), true, 'Paid step: consent first.');
  await dialog.getByLabel('Sohbet', { exact: true }).selectOption('claude');
  await dialog.getByLabel('Bu adım ücretli üretim başlatabilir. Bu çalıştırma için izin veriyorum.').check();
  if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, 'uretim-istem.png') }); }
  await dialog.getByRole('button', { name: 'Sohbete ekle' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(writes.claude.join('').replace(/^\x1b\[200~|\x1b\[201~$/g, '').trim(), prompt.trim());
  assert.deepEqual(writes.codex, []);
  await first.locator('.build-chip', { hasText: 'Çalışılıyor' }).waitFor();

  // The agent's manifest, read on request.
  const production = (await (await fetch(`${service.origin}/api/workspace/cards/ates-topu/production`, { headers: { Authorization: `Bearer ${service.token}` } })).json()).production;
  for (const name of ['ates-a.png', 'ates-b.png']) await writeFile(path.join(game, 'Efekt', name), name);
  await writeFile(production.steps[0].manifest, JSON.stringify({ outputs: ['Efekt/ates-a.png', 'Efekt/ates-b.png'], jobs: [{ provider: 'fal', id: 'req-42', status: 'done' }], status: 'done', note: 'İki renk denemesi' }));
  await first.getByRole('button', { name: 'Bildirimi oku' }).click();
  await first.locator('.build-chip', { hasText: 'Çıktılar incelemede' }).waitFor();
  assert.match(await first.innerText(), /Ücretli işler: fal · req-42 \(done\)/);
  await first.locator('.production-review label', { hasText: 'ates-b.png' }).locator('input').check();
  await first.getByRole('button', { name: 'Seçilenleri onayla' }).click();
  await first.locator('.build-chip', { hasText: 'Onaylandı' }).waitFor();
  const second = section.locator('[data-step="engine"]');
  await second.getByText('Girdiler: ates-b.png').waitFor();
  assert.doesNotMatch(await second.innerText(), /ates-a\.png/);
  if (shots) await page.screenshot({ path: path.join(shots, 'uretim-adimlar.png') });

  await page.setViewportSize({ width: 420, height: 860 });
  await second.scrollIntoViewIfNeeded();
  const box = await second.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 420);
  if (shots) await page.screenshot({ path: path.join(shots, 'uretim-dar.png') });
  assert.ok(!calls.some(call => /coordinator|\/gui\/.+\/send/.test(call)), 'No AI call.');
  assert.deepEqual(errors, []);
  console.log('Production UI checks passed.');
} catch (error) {
  console.error(error); process.exitCode = 1
} finally {
  await browser?.close();
  await service.close();
}
