// Build and run panel in a real browser: recipe, a successful run with its screenshot and task
// evidence, a failed run with a short summary and an on-demand log, and physical-device consent.
// Run after a UI build (npm run build, or ATOLYE_UI_DIR). Devices are fakes; nothing is installed.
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
const repo = await mkdtemp(path.join(root, '.cache/builds-ui-'));
const game = path.join(repo, 'oyun');
for (const dir of ['workspace/projeler/oyun', 'workspace/gorev', 'oyun/ProjectSettings', 'inbox']) await mkdir(path.join(repo, dir), { recursive: true });
await writeFile(path.join(repo, 'workspace/projeler/oyun/ozet.md'), '# Gökyüzü Oyunu\n\nProje özeti.\n');
await writeFile(path.join(repo, 'workspace/gorev/notlar.md'), '# Zıplama\n');
await writeFile(path.join(game, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: 6000.0.1f1\n');
await writeFile(path.join(game, 'mode.txt'), 'ok');
await writeFile(path.join(game, 'build.cjs'), `const fs = require('fs'); const mode = fs.readFileSync('mode.txt', 'utf8').trim();
for (let i = 1; i <= 40; i++) console.log('Derleme satırı ' + i);
if (mode === 'fail') { console.log('Assets/Player.cs(12,5): error CS0103: The name speed does not exist'); console.log('Build failed'); process.exit(2); }
fs.mkdirSync('Builds', { recursive: true }); fs.writeFileSync('Builds/oyun.apk', 'apk ' + Date.now());
`);
const day = new Date().toISOString().slice(0, 10);
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [
  { id: 'proje-oyun', title: 'Gökyüzü Oyunu', description: 'Unity projesi', folder: 'projeler/oyun', category: 'game', created: day, updated: day, status: 'active', type: 'standalone', steps: [{ name: 'Proje özeti', path: 'ozet.md' }], project: { path: game, kind: 'unity', version: '6000.0.1f1' } },
  { id: 'ziplama', title: 'Zıplama', description: '', folder: 'gorev', category: 'task', created: day, updated: day, status: 'active', steps: [{ name: 'Notlar', path: 'notlar.md' }],
    task: { state: 'review', goal: 'Tek tuşla zıplasın', criteria: [], reference: '', owner: '', kind: 'game', projectId: 'proje-oyun', files: [], chats: [], evidence: [], feedback: [], approval: null, history: [] } },
] }, null, 2));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
const screenshot = path.join(repo, 'inbox', 'cihaz.png');
const installs = [];
const devices = [{ serial: 'emulator-5554', state: 'device', model: 'Pixel 7', emulator: true }, { serial: 'R5CT1234', state: 'device', model: 'Galaxy A54', emulator: false }];
const buildDevice = {
  devices: async () => devices,
  install: async (serial, file) => { installs.push(serial); return { installed: true, package: 'com.tevhid.oyun', file }; },
  snapshot: async () => ({ path: screenshot }),
};
const service = await createService({ repo, uiDir, buildDevice });

let browser;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage(); page.setDefaultTimeout(15000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(service.urls.workspace);
  // A phone-shaped test screenshot drawn by the browser.
  const png = await page.evaluate(() => { const canvas = document.createElement('canvas'); canvas.width = 540; canvas.height = 1170; const context = canvas.getContext('2d'); context.fillStyle = '#1b2a4a'; context.fillRect(0, 0, 540, 1170); context.fillStyle = '#f39c12'; context.fillRect(170, 500, 200, 120); context.fillStyle = '#fff'; context.font = '48px sans-serif'; context.fillText('OYNA', 210, 575); return canvas.toDataURL('image/png').split(',')[1]; });
  await writeFile(screenshot, Buffer.from(png, 'base64'));
  await page.route('**/api/screens', route => route.fulfill({ json: { windows: [], android: devices, avds: [], tools: {} } }));
  await fetch(`${service.origin}/api/settings`, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ chatsDocked: false }) });
  await page.goto(service.urls.workspace + '#/proje-oyun');
  const panel = page.locator('.build-panel');
  await panel.waitFor();

  // Recipe.
  await panel.getByRole('button', { name: 'Tarif ekle' }).click();
  const dialog = page.locator('.recipe-dialog');
  await dialog.getByLabel('Derleme komutu').fill('node build.cjs');
  await dialog.getByLabel('Çıktı dosyası').fill('Builds/oyun.apk');
  await dialog.getByLabel('Çalıştırma yeri').selectOption('android');
  await dialog.getByLabel('Ekran görüntüsü gecikmesi (saniye)').fill('0');
  await dialog.getByRole('button', { name: 'Kaydet' }).click();
  await dialog.waitFor({ state: 'detached' });
  await panel.getByRole('button', { name: 'Tarif', exact: true }).waitFor();

  // Successful run on the emulator.
  await panel.locator('.build-actions').getByRole('button', { name: 'Derle ve çalıştır' }).click();
  await panel.locator('.build-chip.succeeded').first().waitFor();
  assert.deepEqual(installs, ['emulator-5554']);
  assert.equal(await panel.locator('.build-stages li.done').count(), 5);
  assert.match(await panel.locator('.build-facts').innerText(), /oyun\.apk · .* · bu çalıştırmada üretildi/);
  assert.match(await panel.locator('.build-facts').innerText(), /Pixel 7 · emülatör · com\.tevhid\.oyun/);
  await panel.locator('.build-shot img').waitFor();
  assert.equal(await panel.locator('.build-log').count(), 0, 'The log stays closed by default.');
  await panel.getByRole('button', { name: 'Göreve kanıt olarak ekle' }).click();
  await panel.getByLabel('Göreve kanıt olarak ekle').selectOption('ziplama');
  await panel.getByText('"Zıplama" görevine eklendi.').waitFor();
  const registry = JSON.parse(await readFile(path.join(repo, 'workspace/workspace.json'), 'utf8'));
  const evidence = registry.entities.find(item => item.id === 'ziplama').task.evidence[0];
  const runs = await (await fetch(`${service.origin}/api/projects/proje-oyun/builds`, { headers: { Authorization: `Bearer ${service.token}` } })).json();
  assert.equal(evidence.kind, 'build'); assert.equal(evidence.build, runs[0].id); assert.equal(evidence.source, runs[0].source.label); assert.equal(evidence.path, screenshot);
  assert.equal(registry.entities.find(item => item.id === 'ziplama').task.state, 'review', 'Evidence does not verify or approve on its own.');
  if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, 'derleme-basarili.png') }); }

  // Failed run: stage, short summary, log only on request; nothing installed.
  await writeFile(path.join(game, 'mode.txt'), 'fail');
  await panel.locator('.build-actions').getByRole('button', { name: 'Derle ve çalıştır' }).click();
  await panel.locator('.build-chip.failed').first().waitFor();
  assert.deepEqual(installs, ['emulator-5554']);
  assert.match(await panel.locator('.build-error').innerText(), /çıkış kodu 2/);
  assert.equal(await panel.locator('.build-summary').innerText(), 'Assets/Player.cs(12,5): error CS0103: The name speed does not exist\nBuild failed');
  assert.equal(await panel.locator('.build-stages li.failed').innerText(), 'Derleme');
  assert.equal(await panel.locator('.build-log').count(), 0);
  assert.equal(await panel.getByRole('button', { name: 'Göreve kanıt olarak ekle' }).count(), 0, 'A failed run cannot become evidence.');
  await panel.getByRole('button', { name: 'Günlüğü göster' }).click();
  await panel.locator('.build-log', { hasText: 'Derleme satırı 40' }).waitFor();
  if (shots) await page.screenshot({ path: path.join(shots, 'derleme-basarisiz.png') });
  await panel.getByRole('button', { name: 'Günlüğü gizle' }).click();

  // A physical device needs the consent box for this run.
  await writeFile(path.join(game, 'mode.txt'), 'ok');
  await panel.getByLabel('Cihaz').selectOption('R5CT1234');
  const retry = panel.locator('.build-actions').getByRole('button', { name: 'Yeniden dene' });
  assert.equal(await retry.isDisabled(), true, 'No consent, no run.');
  await panel.getByLabel('Bu çalıştırma için uygulamayı bu gerçek cihaza kur ve aç').check();
  await retry.click();
  await panel.locator('.build-chip.succeeded').first().waitFor();
  assert.deepEqual(installs, ['emulator-5554', 'R5CT1234']);
  assert.equal(await panel.getByLabel('Bu çalıştırma için uygulamayı bu gerçek cihaza kur ve aç').isChecked(), false, 'Consent is not kept for the next run.');

  await page.setViewportSize({ width: 420, height: 860 });
  await panel.locator('.build-shot img').waitFor();
  const box = await panel.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 420);
  if (shots) await page.screenshot({ path: path.join(shots, 'derleme-dar.png'), fullPage: false });
  assert.deepEqual(errors, []);
  console.log('Build panel UI checks passed.');
} catch (error) {
  console.error(error); process.exitCode = 1
} finally {
  await browser?.close();
  await service.close();
}
