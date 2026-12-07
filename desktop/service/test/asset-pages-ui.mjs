// Asset pages on the Assets screen in a real browser: a page folder found on its own, opened inside
// Assets, edited, a new page added from the starter, the order changed and a page removed with its
// folder. Run after a UI build (npm run build, or ATOLYE_UI_DIR). Everything stays in the test folder.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, cp, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
const shots = process.env.ATOLYE_EVIDENCE_DIR ? path.resolve(process.env.ATOLYE_EVIDENCE_DIR) : null;
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/asset-pages-ui-'));
const game = path.join(repo, 'oyun');
const folder = path.join(repo, 'workspace/projeler/oyun');
for (const dir of ['workspace/projeler/oyun/isimlikler/img', 'workspace/_shared', 'oyun/ProjectSettings', 'oyun/Assets']) await mkdir(path.join(repo, dir), { recursive: true });
await writeFile(path.join(folder, 'ozet.md'), '# Gökyüzü Oyunu\n');
await writeFile(path.join(folder, 'isimlikler/index.html'), '<!doctype html><title>İsimlikler · Gökyüzü Oyunu</title><meta name="description" content="Adın etrafındaki plakalar."><h1>İsimlik listesi</h1>');
await writeFile(path.join(repo, 'workspace/_shared/report.css'), 'body{}');
await writeFile(path.join(game, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: 6000.0.1f1\n');
const day = new Date().toISOString().slice(0, 10);
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Gökyüzü Oyunu', description: 'Unity projesi', folder: 'projeler/oyun', category: 'game', created: day, updated: day, status: 'active', type: 'standalone', steps: [{ name: 'Proje özeti', path: 'ozet.md' }], project: { path: game, kind: 'unity', version: '6000.0.1f1' } }] }, null, 2));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
const service = await createService({ repo, uiDir });

let browser;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await fetch(`${service.origin}/api/settings`, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ chatsDocked: false }) });
  await page.goto(service.urls.workspace);
  await page.evaluate(() => { location.hash = '#/proje-oyun/varliklar?dosyalar=1' });

  // Found on its own: the folder's index.html, its title without the project's name, its kind.
  const block = page.locator('.ap-block');
  await block.getByText('Varlık sayfaları').waitFor();
  const tile = block.locator('.as-tile', { hasText: 'İsimlikler' });
  await tile.waitFor();
  assert.match(await tile.innerText(), /Adın etrafındaki plakalar\.[\s\S]*Yeni bulundu/);
  if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, 'varlik-sayfalari.png') }); }

  // Opened inside Assets, the page itself in a frame; Esc goes back.
  await tile.click();
  await page.locator('.ap-head h1', { hasText: 'İsimlikler' }).waitFor();
  await page.locator('.as-embed iframe').waitFor();
  await page.frameLocator('.as-embed iframe').getByText('İsimlik listesi').waitFor();
  if (shots) await page.screenshot({ path: path.join(shots, 'varlik-sayfasi-acik.png') });

  // Edit: the name and description are kept in varliklar.json.
  await page.locator('.ap-head').getByRole('button', { name: 'Düzenle', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Varlık sayfasını düzenle' });
  await editor.getByLabel('Açıklama').fill('Oyuncunun adının etrafındaki 14 isimlik.');
  await editor.getByRole('button', { name: 'Kaydet' }).click();
  await editor.waitFor({ state: 'detached' });
  await page.locator('.ap-head p', { hasText: '14 isimlik' }).waitFor();
  let saved = JSON.parse(await readFile(path.join(folder, 'varliklar.json'), 'utf8'));
  assert.equal(saved.pages[0].description, 'Oyuncunun adının etrafındaki 14 isimlik.');
  await page.keyboard.press('Escape');
  await block.waitFor();

  // Add: a new folder with the starter page, listed after İsimlikler.
  await block.locator('.as-tile.ap-add').click();
  const adder = page.getByRole('dialog', { name: 'Yeni varlık sayfası' });
  await adder.getByLabel('Tür').selectOption('avatars');
  await adder.getByPlaceholder('ör. Avatarlar').fill('Avatarlar');
  await adder.getByRole('button', { name: 'Sayfa ekle' }).click();
  await adder.waitFor({ state: 'detached' });
  await block.locator('.as-tile', { hasText: 'Avatarlar' }).waitFor();
  assert.match(await readFile(path.join(folder, 'avatarlar/index.html'), 'utf8'), /<title>Avatarlar · Gökyüzü Oyunu<\/title>/);
  saved = JSON.parse(await readFile(path.join(folder, 'varliklar.json'), 'utf8'));
  assert.deepEqual(saved.pages.map(item => [item.id, item.icon]), [['isimlikler', '\u{1FAAA}'], ['avatarlar', '\u{1F642}']]);
  await block.locator('.as-tile', { hasText: 'Avatarlar' }).click();
  await page.frameLocator('.as-embed iframe').getByText('Bu sayfa henüz boş.', { exact: false }).waitFor();
  await page.locator('.ap-view .as-back').click();

  // Order: dragging Avatarlar before İsimlikler.
  await block.locator('.ap-tile-wrap', { hasText: 'Avatarlar' }).dragTo(block.locator('.ap-tile-wrap', { hasText: 'İsimlikler' }));
  await page.waitForFunction(() => document.querySelector('.ap-block .ap-tile-wrap')?.textContent?.includes('Avatarlar'));
  for (let tries = 0; tries < 20 && JSON.parse(await readFile(path.join(folder, 'varliklar.json'), 'utf8')).pages[0].id !== 'avatarlar'; tries++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(JSON.parse(await readFile(path.join(folder, 'varliklar.json'), 'utf8')).pages[0].id, 'avatarlar');

  // Remove with its folder: off the list, folder in the Workshop's bin.
  await block.locator('.as-tile', { hasText: 'Avatarlar' }).click();
  await page.locator('.ap-head').getByRole('button', { name: 'Kaldır', exact: true }).click();
  const remover = page.getByRole('dialog', { name: '“Avatarlar” kaldırılsın mı?' });
  await remover.getByRole('checkbox').check();
  await remover.getByRole('button', { name: 'Kaldır ve klasörü sil' }).click();
  await remover.waitFor({ state: 'detached' });
  await block.locator('.as-tile', { hasText: 'İsimlikler' }).waitFor();
  assert.equal(await block.locator('.as-tile', { hasText: 'Avatarlar' }).count(), 0);
  await assert.rejects(stat(path.join(folder, 'avatarlar')));

  // Narrow window: the page header wraps, the buttons stay reachable.
  await page.setViewportSize({ width: 520, height: 860 });
  await block.locator('.as-tile', { hasText: 'İsimlikler' }).click();
  await page.locator('.ap-head').getByRole('button', { name: 'Düzenle', exact: true }).waitFor();
  if (shots) await page.screenshot({ path: path.join(shots, 'varlik-sayfasi-dar.png') });
  assert.deepEqual(errors, []);
  console.log('Asset pages UI checks passed.');
} catch (error) {
  console.error(error); process.exitCode = 1;
} finally {
  await browser?.close();
  await service.close();
  await rm(repo, { recursive: true, force: true });
}
