// Asset chain panel in a real browser: latest, approved and in-game versions, broken links, recording
// a version from the form, approving it and a file that goes missing. Run after a UI build
// (npm run build, or ATOLYE_UI_DIR). Files are small fixtures; nothing outside the test folder changes.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, cp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
const shots = process.env.ATOLYE_EVIDENCE_DIR ? path.resolve(process.env.ATOLYE_EVIDENCE_DIR) : null;
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/assets-ui-'));
const game = path.join(repo, 'oyun');
for (const dir of ['workspace/projeler/oyun', 'oyun/ProjectSettings', 'oyun/Assets/Modeller', 'oyun/Assets/Prefabs', 'oyun/Blender', 'oyun/Kanit']) await mkdir(path.join(repo, dir), { recursive: true });
await writeFile(path.join(repo, 'workspace/projeler/oyun/ozet.md'), '# Gökyüzü Oyunu\n');
await writeFile(path.join(game, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: 6000.0.1f1\n');

function glb(scale) {
  const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, scale }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }], materials: [{}],
    accessors: [{ bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] }, { bufferView: 0, componentType: 5123, count: 3600, type: 'SCALAR' }],
    bufferViews: [{ buffer: 0, byteLength: 96 }], buffers: [{ byteLength: 96 }], skins: [{ joints: [0] }] };
  let text = Buffer.from(JSON.stringify(json)); text = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 0x20)]);
  const bin = Buffer.alloc(96), header = Buffer.alloc(12); header.write('glTF', 0, 'latin1'); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 16 + text.length + bin.length, 8);
  const chunk = (data, type) => { const head = Buffer.alloc(8); head.writeUInt32LE(data.length, 0); head.writeUInt32LE(type, 4); return Buffer.concat([head, data]); };
  return Buffer.concat([header, chunk(text, 0x4e4f534a), chunk(bin, 0x004e4942)]);
}
await writeFile(path.join(game, 'Blender/arachne.blend'), 'BLENDER-v402');
await writeFile(path.join(game, 'Assets/Modeller/arachne.glb'), glb([1, 1.8, 1]));
await writeFile(path.join(game, 'Assets/Modeller/arachne_v2.glb'), glb([1, 3.2, 1]));
await writeFile(path.join(game, 'Assets/Modeller/arachne.glb.meta'), 'guid: 11111111111111111111111111111111\n');
await writeFile(path.join(game, 'Assets/Prefabs/Arachne.prefab'), 'm_Mesh: {guid: 11111111111111111111111111111111}\nm_Script: {guid: 22222222222222222222222222222222}\n');
const day = new Date().toISOString().slice(0, 10);
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Gökyüzü Oyunu', description: 'Unity projesi', folder: 'projeler/oyun', category: 'game', created: day, updated: day, status: 'active', type: 'standalone', steps: [{ name: 'Proje özeti', path: 'ozet.md' }], project: { path: game, kind: 'unity', version: '6000.0.1f1' } }] }, null, 2));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
const service = await createService({ repo, uiDir });
const call = (pathname, body) => fetch(`${service.origin}/api/projects/proje-oyun/assets${pathname}`, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(response => response.json());

let browser;
try {
  // The register as an agent or earlier session would have left it.
  await call('', { name: 'Arachne', kind: 'character', budget: { triangles: 5000, heightMax: 2.5, rig: true } });
  await call('/arachne/versions', { stage: 'source', path: 'Blender/arachne.blend' });
  await call('/arachne/versions', { stage: 'export', path: 'Assets/Modeller/arachne.glb', from: 'source-1' });
  await call('/arachne/approve', { stage: 'export', version: 'export-1' });
  await call('/arachne/versions', { stage: 'export', path: 'Assets/Modeller/arachne_v2.glb', from: 'source-1' });
  await call('/arachne/versions', { stage: 'prefab', path: 'Assets/Prefabs/Arachne.prefab', from: 'export-1' });
  await call('/arachne/in-game', { version: 'prefab-1' });

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await fetch(`${service.origin}/api/settings`, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ chatsDocked: false }) });
  // The Assets row opens the Assets screen; a Unity project is catalogued like an Expo app,
  // and files no build scene reaches (the models here) sit only on the Unused page.
  await page.goto(service.urls.workspace + '#/proje-oyun');
  await page.locator('.work-sidebar .ws-project .ws-row', { hasText: 'Varlıklar' }).click();
  await page.locator('.ph-tile', { hasText: 'Oyun dosyaları' }).click();
  await page.getByRole('tab', { name: 'Oyun ve kategoriye göre', selected: true }).waitFor();
  await page.locator('.as-tile', { hasText: 'Kullanılmayanlar' }).click();
  await page.locator('.as-sec', { hasText: '3B modeller' }).waitFor();
  assert.equal(await page.locator('.as-tile', { hasText: '3B modeller' }).count(), 0);
  await page.getByRole('tab', { name: 'Sürüm zinciri' }).click();
  const panel = page.locator('.assets-panel');
  await panel.getByText('1 varlık dikkat istiyor').waitFor();
  const row = panel.locator('[data-asset="arachne"]');
  const cell = index => row.locator('.asset-cell').nth(index);
  assert.equal(await cell(0).innerText(), '—', 'No concept yet.');
  assert.match(await cell(2).innerText(), /v2[\s\S]*1 ⚠[\s\S]*✓ v1[\s\S]*daha yeni/, 'Latest v2 with a budget finding, approved v1, newer than approved.');
  assert.match(await cell(3).innerText(), /v1[\s\S]*1 ⚠[\s\S]*🎮 v1/, 'Prefab with a broken reference, used in the game.');
  if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, 'varlik-zinciri.png') }); }

  await row.click();
  const detail = page.getByRole('dialog', { name: 'Arachne' });
  const v2 = detail.locator('[data-version="export-2"]');
  assert.match(await v2.innerText(), /yükseklik 3\.2 m, beklenen 0–2\.5 m/);
  assert.match(await v2.innerText(), /1\.200 üçgen · 1\.00 × 3\.20 × 1\.00 m/);
  assert.match(await detail.locator('[data-version="prefab-1"]').innerText(), /1 kopuk referans/);
  assert.match(await detail.locator('[data-version="export-1"]').innerText(), /sizin onayınız/);
  assert.match(await v2.innerText(), /kaynağı Blender kaynağı v1/);

  // Record a proof image from the form, then approve it.
  await writeFile(path.join(game, 'Kanit/oyunda.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 5, 0, 0, 0, 2, 0xd0, 8, 2, 0, 0, 0]));
  await detail.getByLabel('Aşama').selectOption('evidence');
  await detail.getByLabel('Dosya', { exact: true }).fill('Kanit/oyunda.png');
  await detail.getByLabel('Üretildiği sürüm').selectOption('prefab-1');
  await detail.getByLabel('Not', { exact: true }).fill('Editörde Play modunda');
  await detail.getByRole('button', { name: 'Kaydet', exact: true }).click();
  const proof = detail.locator('[data-version="evidence-1"]');
  await proof.waitFor();
  assert.match(await proof.innerText(), /1280×720 px/); assert.match(await proof.innerText(), /kaynağı Unity prefab v1 · Editörde Play modunda/);
  await proof.getByRole('button', { name: 'Bu sürümü onayla' }).click();
  await proof.getByText('sizin onayınız').waitFor();
  if (shots) await page.screenshot({ path: path.join(shots, 'varlik-ayrintisi.png') });

  // Approval does not move to a newer version, and a missing file is visible at once.
  await detail.locator('[data-version="export-2"]').getByRole('button', { name: 'Bu sürümü onayla' }).waitFor();
  await rm(path.join(game, 'Assets/Prefabs/Arachne.prefab'));
  await detail.getByRole('button', { name: 'Kapat' }).click();
  await page.reload();
  await page.getByRole('tab', { name: 'Sürüm zinciri' }).click();
  assert.match(await cell(3).innerText(), /dosya yok/);
  const register = JSON.parse(await readFile(path.join(repo, 'workspace/projeler/oyun/varliklar.json'), 'utf8')).assets[0];
  assert.deepEqual(Object.keys(register.approved).sort(), ['evidence', 'export']); assert.equal(register.approved.export.version, 'export-1');

  await page.setViewportSize({ width: 420, height: 860 });
  await row.click();
  assert.equal(await page.locator('.asset-stages').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length), 1);
  if (shots) await page.screenshot({ path: path.join(shots, 'varlik-dar.png') });
  assert.deepEqual(errors, []);
  console.log('Assets UI checks passed.');
} catch (error) {
  console.error(error); process.exitCode = 1
} finally {
  await browser?.close();
  await service.close();
  await rm(repo, { recursive: true, force: true });
}
