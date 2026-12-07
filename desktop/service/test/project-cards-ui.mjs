// Cards that belong to a project (`parent`): there is no Cards tab; a project without an Engine Room opens
// on its Assets screen (its sections are tabs in the project bar) with its cards on top. They are hidden from the home grid (search still finds them),
// link back to the project and can be added from the project bar. Run after a UI build.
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
const repo = await mkdtemp(path.join(root, '.cache/project-cards-ui-'));
const game = path.join(repo, 'oyun');
for (const dir of ['workspace/projeler/oyun/rozetler', 'workspace/maketler/oyun-maket', 'oyun']) await mkdir(path.join(repo, dir), { recursive: true });
await writeFile(path.join(repo, 'workspace/projeler/oyun/ozet.md'), '# Oyun\n');
await writeFile(path.join(repo, 'workspace/projeler/oyun/rozetler/index.html'), '<!doctype html><title>Rozetler</title><h1 id="r">Rozet sayfası</h1>');
// A mockup group linked to the project (maket.json "project"): it shows under the project's Mockups tab.
await writeFile(path.join(repo, 'workspace/maketler/oyun-maket/maket.json'), JSON.stringify({ title: 'Oyun ekranları', emoji: '🎮', project: 'proje-oyun' }));
await writeFile(path.join(repo, 'workspace/maketler/oyun-maket/anasayfa-deneme.html'), '<!doctype html><title>Ana sayfa denemesi</title><h1>Deneme</h1>');
const day = new Date().toISOString().slice(0, 10), old = '2020-01-01';
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [
  { id: 'proje-oyun', title: 'Oyun', description: 'Expo projesi', folder: 'projeler/oyun', category: 'game', created: day, updated: day, status: 'active', type: 'standalone', steps: [{ name: 'Proje özeti', path: 'ozet.md' }], project: { path: game, kind: 'expo', version: '54.0.0' } },
  // Old date on purpose: a project's card must not drop into the archive by age.
  { id: 'oyun-rozetler', title: 'Rozetlerim', description: 'Bütün rozetler', folder: 'projeler/oyun/rozetler', category: 'game', created: old, updated: old, status: 'active', type: 'standalone', steps: [{ name: 'Rozetlerim', path: 'index.html' }], parent: 'proje-oyun' },
] }, null, 2));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
const service = await createService({ repo, uiDir });

let browser;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await page.goto(service.urls.workspace + '#/kartlar');
  // Layout B: the home lists projects as compact tiles; a project's sections are tabs on its page.
  const tile = page.locator('.project-tile[href="#/proje-oyun"]');
  await tile.waitFor();
  assert.equal(await page.locator('.entity-card[data-entity="oyun-rozetler"]').count(), 0, 'project card is not on the home grid');
  assert.match(await tile.locator('small').textContent(), /1 kart/);

  // A project opens on its own front page; its files and its cards are in Assets, its summary among the tools.
  await tile.click();
  await page.locator('.ph-hero').waitFor();
  await page.evaluate(() => { location.hash = '#/proje-oyun/varliklar?dosyalar=1' });
  const card = page.locator('.project-shelf .entity-card[data-entity="oyun-rozetler"]');
  await card.waitFor();
  const assetTabs = page.locator('.asset-tabs .project-tab');
  await page.locator('.asset-tabs .project-tab.active', { hasText: 'Oyun dosyaları' }).waitFor();
  // Motor Odası shows only for a project that has one; no Claude/Codex/Task buttons on the project page.
  assert.deepEqual(await page.locator('.ws-project .ws-row span').allTextContents(), ['Genel bakış', 'Varlıklar', 'Plan Ağı', 'Yapılacaklar', 'Sohbetler']);
  // Prototypes, mockups, screenshots and emojis are Varlıklar's own tabs (2026-10-29).
  assert.deepEqual(await assetTabs.locator('span').allTextContents(), ['Oyun dosyaları', 'Prototipler', 'Maketler', 'Ekran görüntüleri', 'Emojiler']);
  assert.equal(await page.locator('.project-bar .project-work, .project-bar .role-menu').count(), 0);
  assert.equal(await page.locator('.work-sidebar .ws-label', { hasText: 'Bölümler' }).count(), 0, 'no Sections block in the left bar');
  assert.equal(await page.locator('.step-tab').count(), 0, 'no tabs in the top bar');
  if (shots) await page.screenshot({ path: path.join(shots, 'proje-kartlari.png') });
  await page.evaluate(() => { location.hash = '#/proje-oyun' });
  await page.locator('.ph-more', { hasText: 'Teknik özet' }).click();
  await page.locator('.markdown-document').waitFor();
  await page.evaluate(() => { location.hash = '#/proje-oyun/motor' });
  await page.locator('.engine-room').getByText('henüz Motor Odası yok', { exact: false }).waitFor();
  await page.evaluate(() => { location.hash = '#/proje-oyun/odul' });
  await page.locator('.reward-map').getByText('henüz Ödül Haritası yok', { exact: false }).waitFor();
  await assetTabs.filter({ hasText: 'Oyun dosyaları' }).click();

  await page.evaluate(() => { location.hash = '#/proje-oyun/varliklar?dosyalar=1' });
  await card.click();
  await page.waitForFunction(() => location.hash.includes('oyun-rozetler'));
  await page.frameLocator('iframe.report-frame').locator('#r').waitFor();
  const back = page.locator('.parent-bar .parent-link');
  assert.match(await back.textContent(), /Oyun/);
  if (shots) await page.screenshot({ path: path.join(shots, 'proje-karti-acik.png') });
  await back.click();
  await card.waitFor();

  // A card added from the project page belongs to the project and lives in its folder.
  await page.locator('.project-new-card').click();
  await page.locator('.card-dialog input').first().fill('Avatarlar');
  await page.locator('.card-dialog .desk-primary').click();
  await page.waitForFunction(() => location.hash.includes('avatarlar'));
  const made = JSON.parse(await readFile(path.join(repo, 'workspace/workspace.json'), 'utf8')).entities.find(item => item.title === 'Avatarlar');
  assert.equal(made.parent, 'proje-oyun');
  assert.equal(made.folder, 'projeler/oyun/avatarlar');
  await page.locator('.parent-bar .parent-link').click();
  await page.locator('.project-shelf .entity-card').nth(1).waitFor();

  // Mockups are an Assets tab: a single linked group opens straight on it, still under the project's bar.
  await page.evaluate(() => { location.hash = '#/proje-oyun/varliklar' });
  await page.evaluate(() => { location.hash = '#/proje-oyun/varliklar?dosyalar=1' });
  await assetTabs.filter({ hasText: 'Maketler' }).click();
  await page.waitForFunction(() => location.hash === '#/maketler/oyun-maket');
  await page.locator('.project-bar').waitFor();
  await page.locator('.asset-tabs .project-tab.active', { hasText: 'Maketler' }).waitFor();
  await page.locator('.pt-tile', { hasText: 'Ana sayfa denemesi' }).waitFor();
  if (shots) await page.screenshot({ path: path.join(shots, 'proje-maketler.png') });
  // The project's own Prototypes list, also an Assets tab.
  await assetTabs.filter({ hasText: 'Prototipler' }).click();
  await page.waitForFunction(() => location.hash === '#/prototipler?proje=proje-oyun');
  await page.locator('.asset-tabs .project-tab.active', { hasText: 'Prototipler' }).waitFor();
  console.log('project cards ui: ok');
} finally {
  await browser?.close();
  await service.close();
  await rm(repo, { recursive: true, force: true });
}
