// Fixed asset navigation: scrolling a long list or opening details must not move scene controls.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, cp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/asset-navigator-ui-'));
const folder = path.join(repo, 'workspace/projeler/oyun');
await mkdir(path.join(folder, 'hikaye/gorseller'), { recursive: true });
await mkdir(path.join(repo, 'oyun'), { recursive: true });
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
await writeFile(path.join(folder, 'hikaye/gorseller/test.png'), PNG);
await writeFile(path.join(folder, 'hikaye/index.html'), '<title>Hikâye</title>');
for (const [name, width, height] of [['wide',1600,400],['square',1000,1000],['tall',500,1800]]) await writeFile(path.join(folder, `hikaye/gorseller/${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#264a68"/><rect x="0" y="0" width="100%" height="12" fill="#ff6447"/><rect x="0" y="${height-12}" width="100%" height="12" fill="#54b79e"/></svg>`);
const shapes = ['wide.svg','square.svg','tall.svg','test.png'];
const pictures = Array.from({ length: 40 }, (_, index) => ({ tur: 'konsept', src: `gorseller/${shapes[index % shapes.length]}`, ad: `Kare ${index + 1} · ${index < 20 ? 'Başlangıç' : 'Sonuç'} · Robot ${index + 1} görevini yapar` }));
const source = `window.SAYFA = ${JSON.stringify({ varliklar: [
  { id: 'story', ad: 'Giriş hikâyesi', tur: 'Storyboard', gorseller: pictures, kisa: [['40', 'kare']], notlar: [['tamam', 'Hazır.']], renkler: [{ hex: '#ff6447', ad: 'Turuncu' }] },
  { id: 'reference', ad: 'Karakterler', tur: 'Referans', gorseller: [{ tur: 'referans', src: 'gorseller/test.png', ad: 'Bipo' }] },
  { id: 'empty', ad: 'Henüz görselsiz', tur: 'Yeni kayıt' },
] })};`;
await writeFile(path.join(folder, 'hikaye/veri.js'), source);
await writeFile(path.join(folder, 'varliklar.json'), JSON.stringify({ pages: [{ id: 'hikaye', title: 'Hikâye ve storyboard', page: 'hikaye/index.html' }] }));
const entity = { id: 'proje-oyun', title: 'Protocol Zero', folder: 'projeler/oyun', category: 'game', created: '2026-11-30', updated: '2026-11-30', type: 'standalone', status: 'active', steps: [], project: { path: path.join(repo, 'oyun'), kind: 'unity' } };
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [entity] }));
const service = await createService({ repo, uiDir: path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist')) });
let browser;
try {
  await fetch(`${service.origin}/api/settings`, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ chatsDocked: false, appearance: 'mercan', colorScheme: 'dark' }) });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 } });
  page.setDefaultTimeout(15000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const open = id => page.goto(service.urls.workspace + '#/proje-oyun/varliklar?sayfa=hikaye&varlik=' + id);
  await open('story');
  const list = page.locator('.avn-list'), heading = page.locator('.avn-toolbar h2');
  await heading.getByText('Kare 1 · Başlangıç', { exact: true }).waitFor();
  assert.equal(await list.locator('.acd-choice').count(), 40);
  const assertFit = async () => {
    await page.locator('.acd-enlarge img').evaluate(image => image.decode());
    const fits = await page.locator('.acd-enlarge img').evaluate(image => {
      const imageBounds = image.getBoundingClientRect(), bounds = image.closest('button').getBoundingClientRect(), style = getComputedStyle(image);
      return imageBounds.left >= bounds.left - 1 && imageBounds.top >= bounds.top - 1 && imageBounds.right <= bounds.right + 1 && imageBounds.bottom <= bounds.bottom + 1 && style.objectFit === 'contain';
    });
    assert.equal(fits, true, 'every image must fit inside the visible preview without clipping');
  };
  for (let index=0; index<3; index++) { await list.locator('.acd-choice').nth(index).click(); await assertFit(); }
  await list.locator('.acd-choice').first().click();
  assert.equal(await page.locator('.avn-info').count(), 0);
  const controls = await page.locator('.avn-paging').boundingBox();
  await list.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await page.getByRole('button', { name: 'Sonraki görünüm', exact: true }).click();
  assert.equal(await heading.innerText(), 'Kare 2 · Başlangıç');
  assert.deepEqual(await page.locator('.avn-paging').boundingBox(), controls);
  await page.keyboard.press('ArrowRight');
  assert.equal(await heading.innerText(), 'Kare 3 · Başlangıç');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await heading.innerText(), 'Kare 2 · Başlangıç');
  await page.locator('.avn-footer button').click();
  assert.equal(await page.locator('.avn-info .ph-stats strong').innerText(), '40');
  await page.locator('.avn-info').evaluate(node => { node.scrollTop = node.scrollHeight; });
  assert.deepEqual(await page.locator('.avn-paging').boundingBox(), controls);
  await page.getByRole('button', { name: 'Kayıt bilgilerini kapat', exact: true }).click();
  assert.equal(await heading.innerText(), 'Kare 2 · Başlangıç');
  await page.getByRole('button', { name: 'Sonuç 20', exact: true }).click();
  assert.equal(await list.locator('.acd-choice').count(), 20);
  assert.equal(await heading.innerText(), 'Kare 21 · Sonuç');
  assert.equal(await page.getByRole('button', { name: 'Önceki görünüm', exact: true }).isDisabled(), true);
  await page.getByRole('button', { name: 'Tümü 40', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Görünümlerde ara', exact: true }).fill('robot 40');
  assert.equal(await list.locator('.acd-choice').count(), 1);
  assert.equal(await heading.innerText(), 'Kare 40 · Sonuç');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await heading.innerText(), 'Kare 40 · Sonuç', 'arrow key in the search input must keep editing text');
  await page.getByRole('searchbox', { name: 'Görünümlerde ara', exact: true }).fill('eşleşmeyen sözcük');
  await page.getByText('Aramaya uygun görünüm yok', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Sonraki görünüm', exact: true }).isDisabled(), true);
  await page.getByRole('button', { name: 'Süzgeçleri temizle', exact: true }).click();
  assert.equal(await list.locator('.acd-choice').count(), 40);
  await page.getByRole('button', { name: 'Görseli büyüt', exact: true }).click();
  await page.getByRole('dialog').waitFor(); await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.match(await page.locator('.avn-image-tools a[download]').getAttribute('href'), /test\.png/);
  assert.equal(await page.locator('.ph-root').evaluate(node => node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight + 1), true);
  await page.locator('.avn-records').getByRole('link', { name: 'Karakterler', exact: true }).click();
  await heading.getByText('Bipo', { exact: true }).waitFor();
  await page.locator('.avn-records').getByRole('link', { name: 'Henüz görselsiz', exact: true }).click();
  await page.locator('.avn-viewer').getByText('Henüz görsel kaydı yok.', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Sonraki görünüm', exact: true }).isDisabled(), true);
  await open('story'); await heading.getByText('Kare 1 · Başlangıç', { exact: true }).waitFor();
  await page.setViewportSize({ width: 520, height: 860 });
  await page.getByRole('button', { name: 'Görünüm listesini aç', exact: true }).click();
  await list.locator('.acd-choice').nth(35).click();
  assert.equal(await heading.innerText(), 'Kare 36 · Sonuç');
  assert.equal(await page.locator('.avn-nav').isVisible(), false);
  await page.getByRole('button', { name: 'Sonraki görünüm', exact: true }).click();
  assert.equal(await heading.innerText(), 'Kare 37 · Sonuç');
  await page.locator('.avn-footer button').click();
  assert.equal(await page.locator('.avn-info').isVisible(), true);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.avn-info').count(), 0);
  assert.match(page.url(), /varlik=story/);
  assert.equal(await page.locator('.ph-root').evaluate(node => node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight + 1), true);
  assert.equal(await readFile(path.join(folder, 'hikaye/veri.js'), 'utf8'), source, 'navigation must not change records');
  if (process.env.ATOLYE_ASSET_NAV_SOURCE) {
    await cp(path.join(process.env.ATOLYE_ASSET_NAV_SOURCE, 'hikaye'), path.join(folder, 'real'), { recursive: true });
    await writeFile(path.join(folder, 'varliklar.json'), JSON.stringify({ pages: [{ id: 'real', title: 'Hikâye ve storyboard', page: 'real/index.html' }] }));
    await page.setViewportSize({ width: 1600, height: 1000 });
    await page.goto(service.urls.workspace + '#/proje-oyun/varliklar?sayfa=real&varlik=giris-hikayesi');
    await page.locator('.avn-list .acd-choice').nth(1).click();
    await page.locator('.acd-enlarge img').evaluate(image => image.decode());
    const output = path.join(process.env.ATOLYE_ASSET_NAV_SOURCE, '../../../.cache/asset-navigator-qa');
    await mkdir(output, { recursive: true });
    await page.screenshot({ path: path.join(output, 'uygulanan-hikaye.png') });
    await page.locator('.avn-footer button').click();
    await page.screenshot({ path: path.join(output, 'kayit-paneli.png') });
    await page.getByRole('button', { name: 'Kayıt bilgilerini kapat', exact: true }).click();
    await page.locator('.avn-records a').first().click();
    assert.equal(await page.locator('.avn-list .acd-choice').count(), 30);
    await page.getByRole('searchbox', { name: 'Görünümlerde ara', exact: true }).fill('mühendis');
    assert.equal(await page.locator('.avn-list .acd-choice').count(), 2);
    await page.getByRole('searchbox', { name: 'Görünümlerde ara', exact: true }).fill('');
    for (const id of ['animasyon-paketi', 'giris-hikayesi']) {
      await page.goto(service.urls.workspace + '#/proje-oyun/varliklar?sayfa=real&varlik=' + id);
      await page.locator('.avn-list .acd-choice').first().waitFor();
      const count=await page.locator('.avn-list .acd-choice').count();
      for (let index=0; index<count; index++) { await page.locator('.avn-list .acd-choice').nth(index).click(); await assertFit(); }
    }
    await page.goto(service.urls.workspace + '#/proje-oyun/varliklar?sayfa=real&varlik=animasyon-paketi');
    await page.locator('.avn-list .acd-choice').first().waitFor();
    for (const viewport of [{width:1920,height:1080},{width:1366,height:768},{width:900,height:620}]) { await page.setViewportSize(viewport); await assertFit(); }
    await page.setViewportSize({width:1600,height:1000});
    await page.locator('.avn-list').evaluate(node=>node.scrollTop=node.scrollHeight);
    const dockSpace=await page.locator('.avn-nav').evaluate(node=>parseFloat(getComputedStyle(node).paddingBottom));
    assert.ok(dockSpace>=80,'the compact list reserves clearance for the floating Beyin control');
    const last=await page.locator('.avn-list .acd-choice').last().boundingBox();
    const nav=await page.locator('.avn-nav').boundingBox();
    assert.ok(last.y+last.height<=nav.y+nav.height-dockSpace+2,'last item stays above Beyin');
    const listBounds=await page.locator('.avn-list').boundingBox();
    const beyin=await page.locator('.voice-controls').boundingBox();
    if(beyin) assert.ok(listBounds.y+listBounds.height<=beyin.y,'no visible list row can sit behind Beyin while scrolling');
    assert.ok((await page.locator('.avn-list .acd-choice').first().boundingBox()).height<=48,'list stays compact');
    await page.locator('.avn-list .acd-choice').first().click();
    await assertFit();
    await page.screenshot({path:path.join(output,'tum-gorsel-sigdirma.png')});
    await page.getByRole('button',{name:'Görseli büyüt',exact:true}).click();
    await page.locator('dialog.image-viewer .mak-lightbox-stage img').evaluate(image=>image.decode());
    await page.screenshot({path:path.join(output,'ortak-gorsel-gosterici.png')});
    await page.keyboard.press('Escape');
    console.log('Real Protocol Zero: all 51 images fit, compact list clears Beyin, shared viewer opens');
  }
  assert.deepEqual(errors, []);
  console.log('Fixed asset navigator UI: ok');
} finally { await browser?.close(); await service.close?.(); }
process.exit(0);
