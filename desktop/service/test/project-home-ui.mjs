// Home's project shelf, the project's own screen and its assets: what the Workshop draws from veri.js,
// the file added from the screen, the empty states and the left bar's project block. Run after a UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, cp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/project-home-ui-'));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const folder = path.join(repo, 'workspace/projeler/oyun');
for (const dir of ['binalar/gorseller', 'rozetler', 'oyun', 'bos']) await mkdir(path.join(folder, dir), { recursive: true });
await mkdir(path.join(repo, 'oyun'), { recursive: true }); await mkdir(path.join(repo, 'bos'), { recursive: true }); await mkdir(path.join(repo, 'workspace/projeler/bos'), { recursive: true });
await writeFile(path.join(folder, 'ozet.md'), '# Oyun\n'); await writeFile(path.join(repo, 'workspace/projeler/bos/ozet.md'), '# Boş\n');
await writeFile(path.join(folder, 'binalar/gorseller/mescit.png'), PNG);
await writeFile(path.join(folder, 'binalar/index.html'), '<title>Binalar</title>');
await writeFile(path.join(folder, 'binalar/veri.js'), `window.SAYFA = { renk: '#FB923C', varliklar: [
  { id: 'mescit', ad: 'Mescit', tur: 'Bina', durum: 'onayli', unity: 'aktarildi', plan: 'kasaba/bina/mescit-kart', kapak: 'gorseller/mescit.png', ozet: 'Kısa özet.', kisa: [['22.536', 'üçgen']], gorseller: [{ tur: 'onayli', src: 'gorseller/mescit.png', ad: 'Ön' }], renkler: [{ hex: '#DED4C6', ad: 'Duvar' }], notlar: [['tamam', 'Hazır.']] },
  { id: 'manav', ad: 'Manav', tur: 'Bina', durum: 'onayli', unity: 'eski' },
] };`);
await writeFile(path.join(folder, 'rozetler/index.html'), '<title>Rozetler</title><p>Elle yapılmış sayfa</p>');
await writeFile(path.join(folder, 'proje.json'), JSON.stringify({ tagline: 'Sıcak bir kasaba oyunu.', about: 'Oyuncu kasabasını kurar.', facts: ['3D', 'Mobil'] }));
await mkdir(path.join(repo, 'workspace/planlar/kasaba'), { recursive: true });
await writeFile(path.join(repo, 'workspace/planlar/kasaba/plan.json'), JSON.stringify({ version: 1, title: 'Kasaba', emoji: '🗺️', color: '#f97316', project: 'proje-oyun', sections: [
  { id: 'pano', title: 'Plan Ağı', emoji: '🗺️', kind: 'board', board: { items: [{ id: 'f1', type: 'frame', x: 0, y: 0, w: 100, h: 100, z: 0, text: '1 · Başlangıç' }, { id: 'n1', type: 'note', x: 1, y: 1, w: 10, h: 10, z: 1, text: 'İlk not' }], links: [], background: 'dots', snap: true } },
  { id: 'yol', title: 'Yol', emoji: '🧭', kind: 'doc', text: '### FAZ A — Vizyon\n- [x] **A1. Fikir**\n- [ ] **A2. Evren**\n' },
  { id: 'bina', title: 'Binalar', emoji: '🏠', kind: 'cards', fields: [], levelColumns: [], cards: [{ id: 'mescit-kart', title: 'Mescit', values: {} }] },
] }));
const day = new Date().toISOString().slice(0, 10);
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [
  { id: 'proje-oyun', title: 'Kasaba Oyunu', description: '', folder: 'projeler/oyun', category: 'game', created: day, updated: day, status: 'active', type: 'standalone', steps: [{ name: 'Özet', path: 'ozet.md' }], project: { path: path.join(repo, 'oyun'), kind: 'unity', version: '6000' } },
  { id: 'proje-bos', title: 'Boş Proje', description: '', folder: 'projeler/bos', category: 'game', created: day, updated: day, status: 'active', type: 'standalone', steps: [{ name: 'Özet', path: 'ozet.md' }], project: { path: path.join(repo, 'bos'), kind: 'node' } },
] }));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
const service = await createService({ repo, uiDir });

let browser;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  await fetch(service.origin + '/api/readiness/seen', { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: '{}' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(service.urls.workspace);

  // Home: one icon per project; the name is there only on hover, a click goes into the project.
  const tile = page.locator('.hs-pj', { hasText: 'Kasaba Oyunu' });
  await tile.waitFor();
  assert.equal(await page.locator('.hs-pj').count(), 3, 'two projects and New project');
  assert.equal(await tile.locator('.hs-pj-name').evaluate(node => getComputedStyle(node).opacity), '0');
  await tile.hover();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.hs-pj:hover .hs-pj-name')).opacity === '1');
  assert.equal(await page.locator('.hs-tile', { hasText: 'Varlıklar' }).count(), 0, 'project sections left the quick access');
  // The command bar reaches assets by name.
  await page.locator('.hs-command-box input').fill('mescit');
  await page.locator('.hs-results button', { hasText: 'Mescit · Kasaba Oyunu · Binalar' }).click();
  await page.locator('.ph-head h1', { hasText: 'Mescit' }).waitFor();
  await page.evaluate(() => { location.hash = '#/proje-oyun' });

  // The project's own page, from proje.json and its records; every section in one block on the left.
  await page.locator('.ph-hero h1', { hasText: 'Kasaba Oyunu' }).waitFor();
  await page.locator('.ph-tagline', { hasText: 'Sıcak bir kasaba' }).waitFor();
  await page.locator('.ph-pills span', { hasText: 'Mobil' }).waitFor();
  assert.equal(await page.locator('.ph-pills span').count(), 2, await page.locator('.ph-hero').innerText());
  assert.deepEqual(await page.locator('.ws-project .ws-row span').allTextContents(), ['Genel bakış', 'Varlıklar', 'Plan Ağı', 'Yapılacaklar', 'Sohbetler']);
  await page.locator('.ph-next', { hasText: 'Sıradaki karar: A2. Evren' }).waitFor();
  await page.locator('.ph-next', { hasText: '1 varlığın Unity sürümü eski' }).waitFor();

  // Assets: kinds with counts; a page with records is drawn here, one without opens as its own HTML.
  await page.locator('.ws-project .ws-row', { hasText: 'Varlıklar' }).click();
  const category = name => page.locator('.acd-categories button', { hasText: name });
  const preview = page.locator('.acd-preview');
  await category('Binalar').waitFor();
  assert.equal(await category('Binalar').getAttribute('aria-pressed'), 'true');
  assert.match(await preview.locator('img').getAttribute('src'), /mescit\.png$/);
  await page.locator('.ph-summary a', { hasText: 'Eski sürüm' }).click();
  await page.locator('.ph-tile', { hasText: 'Manav' }).waitFor();
  assert.equal(await page.locator('.ph-tile', { hasText: 'Mescit' }).count(), 0);
  await page.locator('.ph-summary a').getByText('Tümü').click();
  await category('Rozetler').click();
  assert.equal(await page.evaluate(() => location.hash), '#/proje-oyun/varliklar');
  assert.equal(await preview.locator('h2').textContent(), 'Rozetler');
  await preview.locator('a').click();

  await page.locator('.ap-view').waitFor();
  await page.locator('.ph-trail a', { hasText: 'Varlıklar' }).click();
  await category('Rozetler').waitFor();
  assert.equal(await category('Rozetler').getAttribute('aria-pressed'), 'true');
  await category('Binalar').click();
  await preview.locator('a').click();
  await page.locator('.acd-selection button', { hasText: 'Manav' }).click();
  assert.equal(await preview.locator('h2').textContent(), 'Manav');
  await page.locator('.acd-selection button', { hasText: 'Mescit' }).click();
  await preview.locator('a').click();

  // One asset, drawn from its record; the plan card and the way back.
  await page.getByRole('button', { name: 'Görseli büyüt' }).click();
  await page.getByRole('dialog', { name: 'Görsel önizleme', exact: true }).locator('.mak-lightbox-stage img[alt="Ön"]').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal(new URL(page.url()).hash, '#/proje-oyun/varliklar?sayfa=binalar&varlik=mescit', 'closing the image must retain the asset route');
  await page.locator('.avn-footer').getByRole('button', { name: 'Kayıt bilgileri', exact: true }).click();
  await page.locator('.ph-stats strong', { hasText: '22.536' }).waitFor();
  await page.locator('.ph-swatch', { hasText: 'Duvar' }).waitFor();
  assert.equal(await page.locator('.ph-stage-tabs button', { hasText: '3D' }).isDisabled(), true);
  assert.equal(await page.locator('.ph-side-actions a', { hasText: 'Plan kartı' }).getAttribute('href'), '#/plan-agi/kasaba/bina/mescit-kart');
  await page.keyboard.press('Escape');
  await page.locator('.avn-info').waitFor({ state: 'hidden' });
  assert.match(new URL(page.url()).hash, /varlik=mescit$/);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => location.hash === '#/proje-oyun/varliklar?sayfa=binalar');

  assert.equal(await page.locator('.acd-selection button', { hasText: 'Mescit' }).getAttribute('aria-pressed'), 'true');

  // A file dropped on the screen is copied beside its kind and shows at once.
  await page.locator('.ph-head .ph-primary', { hasText: 'Varlık ekle' }).click();
  await page.locator('.ph-drop input').setInputFiles({ name: 'spor_salonu.png', mimeType: 'image/png', buffer: PNG });
  assert.equal(await page.locator('.ph-form input[type=text]').first().inputValue(), 'spor salonu');
  await page.locator('.ph-check input').uncheck();
  await page.locator('.ph-dialog footer .ph-primary').click();
  await page.locator('.ph-head h1', { hasText: 'spor salonu' }).waitFor();
  const added = JSON.parse(await readFile(path.join(folder, 'binalar/yeni-varliklar.json'), 'utf8'));
  assert.equal(added.assets[0].durum, 'taslak');
  assert.match(await readFile(path.join(folder, 'binalar/veri.js'), 'utf8'), /^window\.SAYFA/);

  // The plan at a glance; opening it whole keeps the left bar on the project.
  await page.locator('.ws-project .ws-row', { hasText: 'Plan Ağı' }).click();
  await page.locator('.ph-phase', { hasText: 'A · Vizyon' }).waitFor();
  await page.locator('.ph-node-note', { hasText: 'İlk not' }).waitFor();
  await page.locator('.ph-tile[href$="sayfa=binalar"], .ph-tile[href="#/plan-agi/kasaba/bina"]').first().click();
  await page.locator('.pl-section-head h2', { hasText: 'Binalar' }).waitFor();
  await page.locator('.ws-project .ws-row.active', { hasText: 'Plan Ağı' }).waitFor();

  // Editing writes proje.json and changes the page at once.
  await page.evaluate(() => { location.hash = '#/proje-oyun' });
  await page.locator('.ph-actions .ph-ghost', { hasText: 'Düzenle' }).click();
  await page.locator('.ph-dialog input[type=text]').first().fill('Yeni tanıtım.');
  await page.locator('.ph-dialog footer .ph-primary').click();
  await page.locator('.ph-tagline', { hasText: 'Yeni tanıtım.' }).waitFor();
  assert.equal(JSON.parse(await readFile(path.join(folder, 'proje.json'), 'utf8')).tagline, 'Yeni tanıtım.');

  // A project with nothing yet says what to do first, on each screen.
  await page.evaluate(() => { location.hash = '#/proje-bos' });
  await page.locator('.ph-stub', { hasText: 'Bu proje ne, kimin için?' }).waitFor();
  await page.locator('.ph-next', { hasText: 'Bu projenin planı yok' }).waitFor();
  await page.evaluate(() => { location.hash = '#/proje-bos/varliklar' });
  await page.locator('.ph-empty', { hasText: 'Boş Proje için henüz varlık yok' }).waitFor();
  await page.evaluate(() => { location.hash = '#/proje-bos/plan' });
  await page.locator('.ph-empty', { hasText: 'Boş Proje için henüz plan yok' }).waitFor();
  assert.deepEqual(errors, []);
  console.log('Project screens UI: ok');
} finally {
  await browser?.close();
  await service.close?.();
}
process.exit(0);
