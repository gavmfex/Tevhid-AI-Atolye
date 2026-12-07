// Maketler: the left bar's Maketler row (wide and icons-only) opens the Mockups screen; a group linked to an app folder opens on its newest
// mockups and its screens by category; a mockup runs inside the Workshop, ← → step through the category,
// and a mockup an AI saves into the group appears on its own. Run after a UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { access, mkdtemp, mkdir, writeFile, cp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
const shots = process.env.ATOLYE_EVIDENCE_DIR ? path.resolve(process.env.ATOLYE_EVIDENCE_DIR) : null;
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/mockups-ui-'));
const repo = path.join(base, 'repo'), app = path.join(base, 'app');
await mkdir(path.join(repo, 'workspace', 'maketler', 'uygulama'), { recursive: true });
await mkdir(path.join(app, '.git'), { recursive: true }); await mkdir(path.join(app, 'assets'), { recursive: true });
const docs = path.join(app, 'docs', 'ui-ornekleri');
await mkdir(docs, { recursive: true });
await writeFile(path.join(app, 'assets', 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><circle cx="40" cy="40" r="36" fill="#f59e0b"/></svg>');
const page = (title, color) => `<!doctype html><title>${title}</title><body style="margin:0;display:grid;place-items:center;height:100vh;background:${color};font:700 28px sans-serif;color:#fff"><div><img id="logo" src="../../assets/logo.svg"><h1 id="t">${title}</h1></div></body>`;
for (const [file, title, color] of [
  ['anasayfa-kart-alternatifleri.html', 'Ana sayfa kartları', '#1e3a8a'], ['anasayfa-ust-butonlar.html', 'Ana sayfa üst butonlar', '#1e40af'],
  ['anlat-oyun-ekrani.html', 'Anlat oyun ekranı', '#7c2d12'], ['anlat-sonuc-ekrani.html', 'Anlat sonuç ekranı', '#9a3412'], ['anlat-mod-secim.html', 'Anlat mod seçimi', '#c2410c'],
  ['rozet-kademeler.html', 'Rozet kademeleri', '#14532d'], ['rozet-seri-secici.html', 'Rozet seri seçici', '#166534'],
  ['ayarlar-kart-duzeni.html', 'Ayarlar kartı', '#334155'], ['skorlar-kart-duzeni.html', 'Skorlar kartı', '#3f3f46'],
]) await writeFile(path.join(docs, file), page(title, color));
await writeFile(path.join(repo, 'workspace', 'maketler', 'uygulama', 'maket.json'), JSON.stringify({ title: 'Örnek Oyun', emoji: '🧒', project: 'proje-oyun', source: docs, categories: { anlat: 'Anlat' } }));
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [] }));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
const service = await createService({ repo, uiDir });

let browser;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const tab = await browser.newPage({ viewport: { width: 1400, height: 880 } });
  await tab.goto(service.urls.workspace);
  await tab.locator('.ws-row[href="#/maketler"]').waitFor();
  // Maketler stands in the left bar's main list, after Ultra Takip and before Etiketler.
  const rows = await tab.locator('.work-sidebar .ws-scroll .ws-block').first().locator('a.ws-row').evaluateAll(list => list.map(item => item.getAttribute('href')));
  assert.ok(rows.indexOf('#/maketler') > rows.indexOf('#/ultra-takip') && rows.indexOf('#/maketler') < rows.indexOf('#/etiketler'), rows.join(' '));
  const row = tab.locator('.ws-row[href="#/maketler"]');
  assert.equal(await row.getAttribute('title'), 'Maketler');
  await row.click();
  await tab.locator('.pt-tile[href="#/maketler/uygulama"]').waitFor();
  assert.equal(await row.getAttribute('aria-current'), 'page');
  assert.match(await row.getAttribute('class'), /(^| )active( |$)/);
  if (shots) await tab.locator('.work-sidebar').screenshot({ path: path.join(shots, 'kenar-cubugu-maketler-genis.png') });
  // The icons-only bar keeps it: the icon alone, its name as the hover text, still marked and still opening the screen.
  await tab.locator('.ws-head-btn[aria-pressed="false"]').last().click();
  await tab.locator('.work-sidebar.ws-narrow').waitFor();
  assert.equal(await row.locator('svg').count(), 1);
  assert.equal(await row.locator('span').isVisible(), false);
  assert.equal(await row.getAttribute('title'), 'Maketler');
  assert.equal(await row.getAttribute('aria-current'), 'page');
  await row.hover();
  if (shots) await tab.locator('.work-sidebar').screenshot({ path: path.join(shots, 'kenar-cubugu-maketler-dar.png') });
  await tab.evaluate(() => { location.hash = '#/' });
  await row.click();
  await tab.waitForFunction(() => location.hash === '#/maketler');
  // A project's own Mockups tab belongs to its Varlıklar, so the general row is not marked there.
  await tab.evaluate(() => { location.hash = '#/maketler?proje=proje-oyun' });
  await tab.waitForFunction(() => !document.querySelector('.ws-row[href="#/maketler"]')?.classList.contains('active'));
  await tab.locator('.ws-head-btn[aria-pressed="true"]').last().click();
  await tab.locator('.work-sidebar:not(.ws-narrow)').waitFor();
  await row.click();
  await tab.locator('.pt-tile[href="#/maketler/uygulama"]').waitFor();
  assert.match(await tab.locator('.pt-tile[href="#/maketler/uygulama"]').textContent(), /9 maket/);
  if (shots) await tab.screenshot({ path: path.join(shots, 'maketler-1-gruplar.png') });

  await tab.locator('.pt-tile[href="#/maketler/uygulama"]').click();
  await tab.locator('.mk-section').first().waitFor();
  const categories = await tab.locator('.mk-section').nth(1).locator('.pt-tile strong').allTextContents();
  assert.deepEqual(categories, ['Anasayfa', 'Anlat', 'Rozet', 'Diğer']);
  if (shots) await tab.screenshot({ path: path.join(shots, 'maketler-2-grup.png') });

  await tab.locator('.pt-tile', { hasText: 'Anlat' }).last().click();
  await tab.waitForFunction(() => location.hash === '#/maketler/uygulama?k=anlat');
  assert.equal(await tab.locator('.pt-tile').count(), 3);
  await tab.locator('.pt-tile', { hasText: 'Anlat oyun ekranı' }).click();
  const frame = tab.frameLocator('.pt-device iframe');
  assert.equal(await frame.locator('#t').textContent(), 'Anlat oyun ekranı');
  // The app's own ../../assets link resolves (the app folder is served from its repository).
  await tab.waitForFunction(() => { const doc = document.querySelector('.pt-device iframe')?.contentDocument; const img = doc?.querySelector('#logo'); return !img || (img.complete && img.naturalWidth > 0); });
  assert.match(await tab.locator('.mk-step span').textContent(), /\/ 3/);
  if (shots) await tab.screenshot({ path: path.join(shots, 'maketler-3-maket.png') });

  const before = await tab.locator('.mk-current').textContent();
  await tab.evaluate(() => document.activeElement?.blur());
  await tab.keyboard.press('ArrowRight');
  await tab.waitForFunction(text => document.querySelector('.mk-current')?.textContent !== text, before);
  await tab.locator('.pt-seg button', { hasText: 'Telefon' }).click();
  if (shots) await tab.screenshot({ path: path.join(shots, 'maketler-4-telefon.png') });

  // A mockup an AI saves in the group's folder shows up by itself, marked new.
  await writeFile(path.join(repo, 'workspace', 'maketler', 'uygulama', 'anlat-yeni-oneri.html'), page('Anlat yeni öneri', '#581c87'));
  await tab.locator('.mk-list a', { hasText: 'Anlat yeni öneri' }).waitFor({ timeout: 8000 });
  assert.equal(await tab.locator('.mk-list a', { hasText: 'Anlat yeni öneri' }).locator('.mk-new').count(), 1);

  // The trash button asks once more, then removes the mockup from the app's own folder too.
  await tab.locator('.mk-list a', { hasText: 'Anlat sonuç ekranı' }).click();
  await tab.waitForFunction(() => document.querySelector('.mk-current')?.textContent === 'Anlat sonuç ekranı');
  await tab.locator('.mk-remove').click();
  assert.match(await tab.locator('.mk-remove').textContent(), /tekrar tıkla/);
  if (shots) await tab.screenshot({ path: path.join(shots, 'maketler-5-sil.png') });
  await tab.locator('.mk-remove').click();
  await tab.locator('.pt-flash', { hasText: 'silindi' }).waitFor();
  assert.equal(await tab.locator('.mk-list a', { hasText: 'Anlat sonuç ekranı' }).count(), 0);
  assert.equal(await access(path.join(docs, 'anlat-sonuc-ekrani.html')).then(() => true, () => false), false);

  await tab.keyboard.press('Escape');
  await tab.waitForFunction(() => location.hash === '#/maketler/uygulama?k=anlat');
  console.log('mockups UI ok');
} finally { await browser?.close(); await service.close(); }
