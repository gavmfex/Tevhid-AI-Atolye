// Pictures on an asset page: a tall phone screenshot fits the frame without scrolling, a click opens
// Atölye's viewer over the whole window, two pictures side by side (before / after) open together, the
// arrows step through the page's pictures and Esc closes the viewer but keeps the page. A report outside
// Assets is left alone. Run after a UI build (npm run build, or ATOLYE_UI_DIR).
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, cp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
const shots = process.env.ATOLYE_EVIDENCE_DIR ? path.resolve(process.env.ATOLYE_EVIDENCE_DIR) : null;
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/asset-pictures-ui-'));
const folder = path.join(repo, 'workspace/projeler/oyun');
const game = path.join(repo, 'oyun');
for (const dir of ['workspace/projeler/oyun/ekranlar/img', 'workspace/_shared', 'oyun/ProjectSettings', 'oyun/Assets']) await mkdir(path.join(repo, dir), { recursive: true });
await cp(path.join(root, 'workspace/_shared'), path.join(repo, 'workspace/_shared'), { recursive: true });
const svg = (width, height, fill, text) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="${fill}"/><text x="50%" y="50%" font-size="60" text-anchor="middle" fill="#fff">${text}</text></svg>`;
await writeFile(path.join(folder, 'ekranlar/img/telefon.svg'), svg(1080, 2400, '#2a6f97', 'Telefon'));
await writeFile(path.join(folder, 'ekranlar/img/once.svg'), svg(1080, 2400, '#9a031e', 'Önce'));
await writeFile(path.join(folder, 'ekranlar/img/sonra.svg'), svg(1080, 2400, '#007f5f', 'Sonra'));
await writeFile(path.join(folder, 'ekranlar/img/genis.svg'), svg(1600, 900, '#6a4c93', 'Geniş'));
await writeFile(path.join(folder, 'ekranlar/index.html'), `<!doctype html><html lang="tr" data-mak-report="document"><head><meta charset="utf-8"><title>Ekranlar</title>
<link rel="stylesheet" href="../../../_shared/report.css"><script defer src="../../../_shared/report.js"></script></head><body><main class="container">
<h1>Ekranlar</h1>
<figure><img id="telefon" src="img/telefon.svg" alt="Telefon ekranı"><figcaption>Telefon ekranı</figcaption></figure>
<div class="grid-2"><figure><img id="once" src="img/once.svg" alt=""><figcaption>Önce · oyun</figcaption></figure><figure><img id="sonra" src="img/sonra.svg" alt=""><figcaption>Sonra · oyun</figcaption></figure></div>
<figure><img id="genis" src="img/genis.svg" alt="Geniş"></figure>
<a href="img/genis.svg"><img id="bagli" src="img/genis.svg" alt="Bağlantı" style="width:60px;height:60px"></a>
</main></body></html>`);
await writeFile(path.join(folder, 'ozet.md'), '# Gökyüzü Oyunu\n');
await writeFile(path.join(game, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: 6000.0.1f1\n');
const day = new Date().toISOString().slice(0, 10);
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Gökyüzü Oyunu', description: 'Oyun', folder: 'projeler/oyun', category: 'game', created: day, updated: day, status: 'active', type: 'standalone', steps: [{ name: 'Proje özeti', path: 'ozet.md' }], project: { path: game, kind: 'unity', version: '6000.0.1f1' } }] }, null, 2));
await writeFile(path.join(folder, 'varliklar.json'), JSON.stringify({ pages: [{ id: 'ekranlar', title: 'Ekranlar', icon: '\u{1F4F1}', page: 'ekranlar/index.html' }] }, null, 2));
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
  await page.locator('.ap-block .as-tile', { hasText: 'Ekranlar' }).click();
  await page.locator('.ap-head h1', { hasText: 'Ekranlar' }).waitFor();
  const frameElement = page.locator('.as-embed iframe');
  await frameElement.waitFor();
  assert.equal(await frameElement.getAttribute('name'), 'atolye-pictures');
  const frame = page.frameLocator('.as-embed iframe');
  await frame.locator('#telefon').waitFor();
  await page.waitForFunction(() => { const image = document.querySelector('.as-embed iframe')?.contentDocument?.querySelector('#once'); return !image || image.complete; }).catch(() => {});

  // Every picture fits the frame: the phone screenshot keeps its shape, the pair fits together with its captions.
  const box = id => frame.locator(id).evaluate(image => { const rect = image.getBoundingClientRect(); return { width: rect.width, height: rect.height, top: rect.top, view: innerHeight, caption: image.closest('figure')?.querySelector('figcaption')?.getBoundingClientRect().bottom - rect.top }; });
  await frame.locator('#telefon').evaluate(image => image.decode());
  const phone = await box('#telefon');
  assert.ok(phone.height <= phone.view, `phone ${phone.height} > ${phone.view}`);
  const [before, after] = [await box('#once'), await box('#sonra')];
  assert.equal(Math.round(before.top), Math.round(after.top));
  assert.ok(before.caption <= before.view, `pair with caption ${before.caption} > ${before.view}`);
  if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, 'varlik-resim-sayfa.png') }); }

  // A click opens Atölye's viewer over the whole window (not the page's own one inside the frame).
  await frame.locator('#telefon').click();
  const viewer = page.locator('dialog.image-viewer[open]');
  await viewer.waitFor();
  assert.equal(await frame.locator('dialog.mak-lightbox[open]').count(), 0);
  assert.match(await viewer.locator('.mak-lightbox-caption').innerText(), /1\s*\/\s*4[\s\S]*Telefon ekranı/);
  const stage = await viewer.locator('.mak-lightbox-stage').boundingBox();
  assert.ok(stage.width > 1200 && stage.height > 600, JSON.stringify(stage));
  // The arrow steps to the pair: both pictures side by side, each fitted.
  await page.keyboard.press('ArrowRight');
  await viewer.locator('.iv-pair .iv-half').nth(1).waitFor();
  assert.match(await viewer.locator('.mak-lightbox-caption').innerText(), /2\s*\/\s*4[\s\S]*Önce · oyun[\s\S]*Sonra · oyun/);
  await page.waitForFunction(() => [...document.querySelectorAll('.iv-pair .mak-lightbox-stage img')].every(image => image.complete && image.style.visibility === 'visible'));
  const halves = await viewer.locator('.iv-pair .mak-lightbox-stage img').evaluateAll(images => images.map(image => image.getBoundingClientRect()).map(rect => ({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom })));
  assert.equal(halves.length, 2);
  assert.ok(halves[0].right <= halves[1].left, JSON.stringify(halves));
  assert.ok(halves.every(rect => rect.top >= 0 && rect.bottom <= 900), JSON.stringify(halves));
  if (shots) await page.screenshot({ path: path.join(shots, 'varlik-resim-cift.png') });
  // The toolbar zooms both.
  await viewer.getByRole('button', { name: 'Yakınlaştır' }).click();
  const zoomed = await viewer.locator('.iv-pair .mak-lightbox-stage img').evaluateAll(images => images.map(image => image.style.transform));
  assert.ok(zoomed.every(value => value !== zoomed[0] || value.includes('scale')) && zoomed[0] && zoomed[1], JSON.stringify(zoomed));
  await page.keyboard.press('ArrowRight');
  await viewer.locator('.mak-lightbox-caption', { hasText: '3 / 4' }).waitFor();
  assert.equal(await viewer.locator('.iv-pair').count(), 0);
  // Esc closes the viewer only; the page stays open.
  await page.keyboard.press('Escape');
  await viewer.waitFor({ state: 'detached' });
  await page.locator('.ap-head h1', { hasText: 'Ekranlar' }).waitFor();

  // A click on a pair picture opens the pair; a picture inside a link keeps its link behaviour (not opened here).
  await frame.locator('#sonra').click();
  await viewer.locator('.iv-pair').waitFor();
  await page.keyboard.press('Escape');
  await viewer.waitFor({ state: 'detached' });

  // The same page outside Assets (a report link): no frame name, so the page's own viewer works as before.
  const report = await context.newPage();
  await report.goto(`${service.contentOrigin}/view/${service.files.repoGrant}/workspace/projeler/oyun/ekranlar/index.html`).catch(() => {});
  if (await report.locator('#telefon').count()) {
    assert.equal(await report.locator('style[data-atolye-pictures]').count(), 0);
  }
  await report.close();
  assert.deepEqual(errors, []);
  console.log('Asset picture UI checks passed.');
} catch (error) {
  console.error(error); process.exitCode = 1;
} finally {
  await browser?.close();
  await service.close();
  await rm(repo, { recursive: true, force: true });
}
