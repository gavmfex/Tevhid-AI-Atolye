// Isolated native asset gallery checks. Optional real-data evidence never starts the installed app.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, cp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { parseRecords } from '../project-showcase.mjs';
import { prepareBuildings } from '../../../scripts/prepare-building-gallery.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/building-gallery-ui-'));
const folder = path.join(repo, 'workspace/projeler/oyun');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
for (const dir of ['binalar/gorseller', 'agaclar/gorseller']) await mkdir(path.join(folder, dir), { recursive: true });
await mkdir(path.join(repo, 'oyun'), { recursive: true });
const picture = (tur, src, ad) => ({ tur, src: `gorseller/${src}.png`, ad });
const assets = [
  { id: 'mescit', ad: 'Asıl mescit · eski sürüm ve uzun bina adı kesilmeden okunur', durum: 'onayli', unity: 'eski', kapak: 'gorseller/unity.png', model: 'triangle.gltf', gorseller: [picture('oyun', 'unity', 'Unity oyun kamerası'), picture('konsept', 'taslak', 'Taslak konsept'), picture('konsept', 'konsept', 'Onaylı konsept'), picture('detay', 'kapi', 'Kapı ve Kur’an rahlesi sembolü'), picture('aci', 'blender-oyun-kamerasi', 'Blender oyun kamerası')] },
  { id: 'manav', ad: 'Manav', durum: 'onayli', unity: 'aktarildi', kapakTuru: 'konsept', kapak: 'gorseller/konsept.png', gorseller: [picture('konsept', 'konsept', 'Onaylı manav konsepti')] },
  { id: 'fallback', ad: 'Ortak konseptli bina', durum: 'taslak', unity: 'yok', kapak: 'gorseller/unity.png', gorseller: [picture('', 'unity', 'Unity'), picture('aci', 'on-sag', 'Blender ön sağ'), picture('konsept', 'konsept', 'Ortak konsept')] },
  { id: 'empty', ad: 'Görselsiz bina', durum: 'fikir', unity: 'yok' },
];
for (const name of ['unity', 'taslak', 'konsept', 'kapi', 'blender-oyun-kamerasi', 'on-sag']) await writeFile(path.join(folder, `binalar/gorseller/${name}.png`), PNG);
await writeFile(path.join(folder, 'binalar/index.html'), '<title>Binalar</title>');
await writeFile(path.join(folder, 'binalar/veri.js'), `window.SAYFA=${JSON.stringify({ varliklar: assets })};`);
await writeFile(path.join(folder, 'agaclar/index.html'), '<title>Ağaçlar</title>');
await writeFile(path.join(folder, 'agaclar/gorseller/cam.png'), PNG);
await writeFile(path.join(folder, 'agaclar/veri.js'), `window.SAYFA={varliklar:[{id:'cam',ad:'Çam',kapak:'gorseller/cam.png',gorseller:[{src:'gorseller/cam.png',ad:'Çam'}]}]};`);
await writeFile(path.join(folder, 'varliklar.json'), JSON.stringify({ pages: [{ id: 'binalar', title: 'Binalar', category: 'buildings', page: 'binalar/index.html' }, { id: 'agaclar', title: 'Ağaçlar', category: 'trees', page: 'agaclar/index.html' }] }));
const binary = Buffer.alloc(42); new Float32Array(binary.buffer, binary.byteOffset, 9).set([0, 0, 0, 1, 0, 0, 0, 1, 0]); binary.writeUInt16LE(0, 36); binary.writeUInt16LE(1, 38); binary.writeUInt16LE(2, 40);
await writeFile(path.join(folder, 'binalar/triangle.gltf'), JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }], buffers: [{ byteLength: 42, uri: 'triangle.bin' }], bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 6 }], accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }, { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' }] }));
await writeFile(path.join(folder, 'binalar/triangle.bin'), binary);
const day = '2026-11-14';
const entity = { id: 'proje-oyun', title: 'Kasaba Oyunu', folder: 'projeler/oyun', category: 'game', created: day, updated: day, status: 'active', type: 'standalone', steps: [], project: { path: path.join(repo, 'oyun'), kind: 'unity' } };
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [entity] }));
const service = await createService({ repo, uiDir: path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist')) });
let browser;
let checks = 0;
try {
  await fetch(`${service.origin}/api/settings`, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ chatsDocked: false, theme: 'murdum-sarayi', appearance: 'gamer', colorScheme: 'dark', accentColor: '#853953' }) });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.setDefaultTimeout(15000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const open = async (query) => { await page.evaluate(hash => { location.hash = hash; }, `#/proje-oyun/varliklar?sayfa=${query}`); };
  await page.goto(service.urls.workspace);
  await open('binalar');
  const viewChoices = page.locator('.acd-views .acd-choice');
  const groups = page.locator('.acd-picture-groups');
  const media = page.locator('.acd-enlarge img');
  const compact = page.locator('.ph-view button').nth(1);
  await page.locator('.acd-selection .acd-choice').first().waitFor();
  await compact.click();
  await page.locator('.ph-building').first().waitFor();
  assert.equal(await page.locator('.ph-building').count(), 4);
  assert.match(await page.locator('.ph-building img').first().getAttribute('src'), /konsept\.png/);
  assert.match(await page.locator('.ph-building', { hasText: 'Ortak konseptli bina' }).locator('img').getAttribute('src'), /on-sag\.png/);
  assert.deepEqual(await page.locator('.ph-building-pic img').first().evaluate(node => ({ fit: getComputedStyle(node).objectFit, transform: getComputedStyle(node).transform, fill: getComputedStyle(node.parentElement).backgroundColor })), { fit: 'contain', transform: 'none', fill: 'rgb(252, 235, 221)' });
  const dimensions = await page.locator('.ph-building-pic').first().boundingBox();
  assert.ok(dimensions.width >= 260 && Math.abs(dimensions.width - dimensions.height) < 2);
  assert.equal(await page.locator('.ph-building-text>b').first().evaluate(node => node.scrollWidth <= node.clientWidth), true);
  assert.match(await page.locator('.ph-building').first().innerText(), /Onaylı[\s\S]*Eski sürüm/); checks++;
  await page.getByRole('button', { name: 'Vitrin', exact: true }).click();
  const larger = await page.locator('.ph-building-pic').first().boundingBox(); assert.ok(larger.width > dimensions.width); checks++;
  await compact.click();
  await page.locator('.ph-building').first().click();
  await media.waitFor();
  assert.equal(await groups.getByRole('button', { name: 'Konsept' }).getAttribute('aria-pressed'), 'true');
  assert.match(await media.getAttribute('src'), /konsept\.png/);
  assert.equal(await viewChoices.count(), 2); checks++;
  await groups.getByRole('button', { name: 'Oyundaki görünüm' }).click();
  assert.equal(await viewChoices.count(), 2);
  await page.getByRole('button', { name: 'Blender oyun kamerası', exact: true }).click();
  assert.match(await media.getAttribute('src'), /blender-oyun-kamerasi/);
  await groups.getByRole('button', { name: 'Detaylar' }).click();
  assert.equal(await viewChoices.count(), 1);
  assert.match(await media.getAttribute('src'), /kapi\.png/); checks++;
  await page.locator('.ph-stage-tabs button', { hasText: '3D' }).click();
  await page.locator('.ph-model canvas').waitFor();
  await groups.getByRole('button', { name: 'Konsept' }).click();
  await media.waitFor(); checks++;
  await open('binalar&varlik=manav');
  await page.locator('.ph-head h1', { hasText: 'Manav' }).waitFor();
  assert.equal(await viewChoices.count(), 1);
  assert.match(await media.getAttribute('src'), /konsept\.png/);
  await open('binalar&varlik=empty');
  await page.locator('.ph-head h1', { hasText: 'Görselsiz bina' }).waitFor();
  assert.equal(await viewChoices.count(), 0); checks++;
  await open('agaclar');
  await page.locator('.ph-tile', { hasText: 'Çam' }).waitFor();
  assert.equal(await page.locator('.ph-building').count(), 0);
  await page.setViewportSize({ width: 520, height: 860 });
  await open('binalar');
  await page.locator('.ph-building').first().waitFor();
  assert.equal(await page.locator('.ph-root').evaluate(node => node.scrollWidth <= node.clientWidth), true);
  await page.locator('.ph-building').first().click();
  await page.getByRole('button', { name: 'Görünüm listesini aç', exact: true }).click();
  await groups.getByRole('button', { name: 'Detaylar' }).click();
  assert.equal(await page.locator('.ph-root').evaluate(node => node.scrollWidth <= node.clientWidth), true); checks++;

  // Migration is opt-in. When both a legacy record and a grouped version contain media,
  // only the explicitly selected version views enter the gallery.
  const version = (id, ad, rol, image, etkin) => ({
    id, ad, kayit: id, rol, etkin, tarih: '2026-11-24', kapak: image.src,
    gorunum: [{ id: 'oyun', ...image }],
  });
  const kabuk = version('kabuk', 'v13 Alçak kabuk', 'asil', picture('oyun', 'unity', 'Unity oyun açısı'), true);
  kabuk.gorunum.push({ id: 'yakin', ...picture('yakin', 'kapi', 'Yakın görünüm') });
  const besik = version('besik', 'v13 Alçak beşik', 'secenek', picture('oyun', 'taslak', 'Alçak beşik oyun açısı'), false);
  const raw = [kabuk, besik].map(v => ({
    id: v.id, ad: v.ad, kapak: v.kapak, durum: 'onayli', unity: 'aktarildi',
    gorseller: [...v.gorunum, picture('aci', 'blender-oyun-kamerasi', 'Blender oyun kamerası')],
  }));
  const directory = [{ id: 'mescit', ad: 'Mescit', durum: 'Unity’de', asilSurumId: kabuk.id,
    kapak: kabuk.kapak, surum: [kabuk, besik], parca: [{ id: 'cati', ad: 'Çatı', surum: [kabuk, besik] }] }];
  await writeFile(path.join(folder, 'binalar/veri.js'), `window.SAYFA=${JSON.stringify({ varliklar: raw, bina: directory })};`);
  await open('binalar');
  await page.reload();
  const rowTo = (suffix) => page.locator(`.bl-card[data-destination$="${suffix}"]`);
  const openBuilding = page.getByRole('link', { name: 'Binayı aç', exact: true });
  const openVersion = page.getByRole('link', { name: 'Sürümü aç', exact: true });
  await rowTo('&bina=mescit').waitFor();
  assert.equal(await page.locator('.bl-building-list .bl-card').count(), 1);
  assert.match(await page.locator('.bl-stage img').getAttribute('src'), /unity\.png/);
  await page.locator('.bl-library .ph-summary a[href$="&unity=aktarildi"]').click();
  await openBuilding.click();
  await page.locator('.bl-library h1', { hasText: 'Mescit' }).waitFor();
  await page.keyboard.press('Escape');
  await page.waitForURL(url => url.hash.endsWith('?sayfa=binalar&unity=aktarildi'));
  assert.equal(await page.locator('.bl-card:focus').getAttribute('data-destination'), '#/proje-oyun/varliklar?sayfa=binalar&bina=mescit&unity=aktarildi');
  await page.locator('.bl-library .ph-summary a[href$="?sayfa=binalar"]').click();
  await openBuilding.click();
  assert.match(await rowTo('&surum=besik').innerText(), /Seçenek.*kapalı/is);
  await rowTo('&surum=besik').click();
  assert.match(await page.locator('.bl-stage img').getAttribute('src'), /taslak\.png/);
  assert.doesNotMatch(new URL(page.url()).hash, /surum=/);
  await rowTo('&surum=kabuk').click();
  await openVersion.click();
  await page.locator('.bl-view-list a').first().waitFor();
  assert.match(await page.locator('.bl-stage img').getAttribute('src'), /kapi\.png/);
  assert.equal(await page.locator('.bl-view-list a').count(), 2);
  assert.doesNotMatch(await page.locator('.bl-view-list').innerText(), /Blender/i);
  assert.match(await page.locator('.bl-facts').first().innerText(), /Tasarım onayı[\s\S]*Onaylı[\s\S]*Unity aktarımı[\s\S]*Unity’ye aktarıldı[\s\S]*Sahnede[\s\S]*Etkin/);
  await page.getByRole('button', { name: 'Görseli büyüt', exact: true }).click();
  await page.locator('dialog.image-viewer .mak-lightbox-stage img').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('dialog.image-viewer').waitFor({ state: 'hidden' });
  await page.locator('.bl-view-list a[href$="&gorunum=oyun"]').click();
  await page.reload();
  await page.locator('.bl-stage img').waitFor();
  assert.match(await page.locator('.bl-stage img').getAttribute('src'), /unity\.png/);
  await open('binalar&varlik=besik');
  await page.getByRole('heading', { name: besik.ad, exact: true }).waitFor();
  assert.match(await page.locator('.bl-stage img').getAttribute('src'), /taslak\.png/);
  await open('binalar&bina=mescit&parca=cati');
  await rowTo('&parca=cati&surum=besik').click();
  await openVersion.click();
  await page.locator('.bl-view-list a').first().waitFor();
  assert.match(await page.locator('.bl-stage img').getAttribute('src'), /taslak\.png/);
  await page.setViewportSize({ width: 620, height: 900 });
  assert.equal(await page.locator('.ph-root').evaluate(node => node.scrollWidth <= node.clientWidth), true);
  assert.equal(await page.locator('.bl-desk').evaluate(node => {
    const [selection, preview] = Array.from(node.children, pane => pane.getBoundingClientRect());
    return preview.top >= selection.bottom;
  }), true);
  checks++;

  // The Kasaba project has a dedicated Mescit presentation. Identical IDs in the
  // generic project above must still use the original gallery.
  const kasaba = 'proje-ornek-deneme-2';
  const kasabaUrl = service.urls.workspace + '#/' + kasaba;
  const oldModel = version('eski-model', '3 Kasım modeli', 'arsiv', picture('oyun', 'on-sag', 'Eski Unity çekimi'), false);
  const concept = { id: 'cizim', ...picture('konsept', 'konsept', 'Onaylı cephe çizimi') };
  const manav = version('manav', 'Manav asıl', 'asil', picture('oyun', 'taslak', 'Manav Unity'), true);
  raw.push({ id: oldModel.id, ad: oldModel.ad, model: 'triangle.gltf', gorseller: oldModel.gorunum },
    { id: manav.id, ad: manav.ad, kapak: manav.kapak, gorseller: manav.gorunum });
  kabuk.gorunum.push(concept);
  directory[0].surum.push(oldModel);
  directory.push({ id: 'manav', ad: 'Manav', asilSurumId: manav.id, kapak: manav.kapak, surum: [manav] });
  await writeFile(path.join(folder, 'binalar/veri.js'), `window.SAYFA=${JSON.stringify({ varliklar: raw, bina: directory })};`);
  await writeFile(path.join(folder, 'proje.json'), JSON.stringify({ shelf: [{ page: 'binalar', asset: kabuk.id }] }));
  await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [entity, { ...entity, id: kasaba, title: 'Örnek Oyun' }] }));
  await page.goto(kasabaUrl);
  await page.reload();
  await page.locator('.ph-shot').filter({ hasText: 'Mescit' }).click();
  const showcase = page.locator('.mosque-showcase');
  await showcase.locator('.mosque-primary img').waitFor();
  assert.match(await showcase.locator('.mosque-primary img').first().getAttribute('src'), /unity\.png/);
  assert.match(await showcase.locator('.mosque-near img').first().getAttribute('src'), /kapi\.png/);
  await showcase.locator('.mosque-near button').click();
  await showcase.locator('.mosque-primary img[src$="kapi.png"]').waitFor();
  await showcase.locator('.mosque-primary button').click();
  await page.locator('dialog.image-viewer .mak-lightbox-stage img[src$="kapi.png"]').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('dialog.image-viewer').waitFor({ state: 'hidden' });
  assert.equal(await showcase.locator('.mosque-model').count(), 0, 'the old model must not be shown as v13');
  await showcase.locator('.mosque-concepts').click();
  await showcase.locator('.bl-stage img[src*="konsept.png"]').waitFor();
  await page.goto(kasabaUrl + '/varliklar?sayfa=binalar&varlik=eski-model');
  await showcase.locator('.mosque-primary img').waitFor();
  assert.match(await showcase.locator('.mosque-primary img').first().getAttribute('src'), /on-sag\.png/);
  await showcase.locator('.mosque-model').click();
  await showcase.locator('.ph-model[aria-busy="false"] canvas, [role="alert"]').first().waitFor({ timeout: 45000 });
  assert.equal(await showcase.locator('[role="alert"]').count(), 0, await showcase.innerText());
  assert.match(await page.locator('.bl-library h1').innerText(), /3 Kasım modeli/);
  assert.match(new URL(page.url()).hash, /[&?]medya=model/);
  assert.doesNotMatch(new URL(page.url()).hash, /gorunum=/);
  await page.reload();
  await showcase.locator('.ph-model[aria-busy="false"] canvas').waitFor();
  await page.keyboard.press('Escape');
  await showcase.locator('.mosque-primary img[src$="on-sag.png"]').waitFor();
  await page.goto(kasabaUrl + '/varliklar?sayfa=binalar&bina=manav');
  await page.locator('.bl-stage img').waitFor();
  assert.equal(await showcase.count(), 0);
  assert.match(await page.locator('.bl-stage img').getAttribute('src'), /taslak\.png/);
  checks++;

  // Optional evidence: real records and copied pictures in a separate test workspace.
  if (process.env.ATOLYE_BUILDING_SOURCE && process.env.ATOLYE_EVIDENCE_DIR) {
    const original = path.resolve(process.env.ATOLYE_BUILDING_SOURCE);
    const evidenceFolder = path.join(repo, 'workspace/projeler/gercek/binalar');
    await mkdir(evidenceFolder, { recursive: true });
    const source = await readFile(original, 'utf8');
    if (parseRecords(source)?.buildings) {
      await captureDirectory(page, source, path.dirname(original));
    } else {
      const prepared = prepareBuildings(source);
      assert.deepEqual(prepared.missing, []);
      assert.ok(prepared.assets.every(asset => asset.kapakTuru === 'model' ? /blender-on-sag/.test(asset.kapak) : asset.gorseller.find(picture => picture.src === asset.kapak)?.tur === 'konsept'), 'each cover must identify its own concept or model revision');
      await writeFile(path.join(evidenceFolder, 'veri.js'), prepared.source);
      await cp(path.join(path.dirname(original), 'index.html'), path.join(evidenceFolder, 'index.html'));
      await cp(path.join(path.dirname(original), 'gorseller'), path.join(evidenceFolder, 'gorseller'), { recursive: true });
      await writeFile(path.join(path.dirname(evidenceFolder), 'varliklar.json'), JSON.stringify({ pages: [{ id: 'binalar', title: 'Binalar', category: 'buildings', description: 'Binaların konsept çizimleri, 3D modelleri, renkleri ve modelleme rehberi.', page: 'binalar/index.html' }] }));
      const realId = 'proje-gercek';
      await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [entity, { ...entity, id: realId, title: 'Örnek Oyun', folder: 'projeler/gercek' }] }));
      const shots = path.resolve(process.env.ATOLYE_EVIDENCE_DIR); await mkdir(shots, { recursive: true });
      for (const [width, height] of [[1920, 1080], [2560, 1440]]) {
        await page.setViewportSize({ width, height });
        for (const [name, id] of [['liste', null], ['mescit', 'mescit-asil-v11'], ['manav', 'manav']]) {
          await page.goto(`${service.urls.workspace}#/${realId}/varliklar?sayfa=binalar${id ? `&varlik=${id}` : ''}`);
          if (!id) await compact.click();
          await page.locator(id ? '.acd-enlarge img' : '.ph-building').first().waitFor();
          await page.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.querySelectorAll('.ph-building img,.acd-enlarge img,.acd-views img')].map(img => { img.loading = 'eager'; return img.decode(); })); });
          assert.equal(await page.locator('.ph-building img,.acd-enlarge img,.acd-views img').evaluateAll(images => images.every(img => img.naturalWidth > 0)), true, 'every evidence picture must load');
          if (id && await groups.count()) assert.equal(await groups.getByRole('button', { name: 'Konsept' }).getAttribute('aria-pressed'), 'true');
          assert.equal(await page.locator('.ph-root').evaluate(node => node.scrollWidth <= node.clientWidth), true);
          await page.screenshot({ path: path.join(shots, `${name}-${width}x${height}.png`) });
        }
      }
    }
    checks++;
  }
  assert.deepEqual(errors, []); checks++;
  console.log(`Building gallery UI: ${checks} scenarios passed.`);
} finally {
  await browser?.close();
  await service.close();
  // Remove only the generated test folder after resolving it inside this worktree's cache.
  const real = await import('node:fs/promises').then(fs => fs.realpath(repo));
  assert.ok(real.startsWith(path.join(root, '.cache') + path.sep));
  await rm(repo, { recursive: true, force: true });
}

async function captureDirectory(page, source, originalDir) {
  const project = 'proje-ornek-deneme-2';
  const target = path.join(repo, 'workspace/projeler/gercek/binalar');
  const output = path.resolve(process.env.ATOLYE_EVIDENCE_DIR);
  await mkdir(output, { recursive: true });
  await mkdir(target, { recursive: true });
  await writeFile(path.join(target, 'veri.js'), source);
  await cp(path.join(originalDir, 'index.html'), path.join(target, 'index.html'));
  await cp(path.join(originalDir, 'gorseller'), path.join(target, 'gorseller'), { recursive: true });
  await cp(path.join(originalDir, 'modeller'), path.join(target, 'modeller'), { recursive: true });
  await cp(path.join(originalDir, '../proje.json'), path.join(target, '../proje.json'));
  await writeFile(path.join(path.dirname(target), 'varliklar.json'), JSON.stringify({ pages: [{ id: 'binalar', title: 'Binalar', category: 'buildings', page: 'binalar/index.html' }] }));
  await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [entity, { ...entity, id: project, title: 'Örnek Oyun', folder: 'projeler/gercek' }] }));
  const url = service.urls.workspace + '#/' + project + '/varliklar?sayfa=binalar';
  await page.setViewportSize({ width: 1536, height: 1000 });
  const library = page.locator('.bl-library');
  async function shot(name) {
    await page.evaluate(() => document.fonts.ready);
    await library.locator('img:visible').evaluateAll(images => Promise.all(images.map(image => image.decode())));
    assert.equal(await library.evaluate(el => el.scrollWidth <= el.clientWidth), true);
    await page.screenshot({ path: path.join(output, name + '.png'), animations: 'disabled' });
  }
  const card = (end) => library.locator(`.bl-card[data-destination$="${end}"]`);
  await page.goto(url);
  await page.reload();
  await card('&bina=mescit').waitFor();
  assert.equal(await library.locator('.bl-card').count(), 5);
  assert.equal(await page.locator('.ws-project a[href$="/varliklar"] .ws-count').innerText(), '5');
  if (!process.env.ATOLYE_MOSQUE_QA) await shot('01-binalar');
  await card('&bina=mescit').click();
  await library.locator('.bl-stage img').waitFor();
  await library.getByRole('link', { name: 'Binayı aç', exact: true }).click();
  await card('&parca=cati').waitFor();
  const mosque = library.locator('.mosque-showcase');
  const raw = parseRecords(source);
  const building = raw.buildings.find(b => b.id === 'mescit');
  const current = building.surum.find(v => v.id === building.asilSurumId);
  const unity = current.gorunum.find(v => v.tur === 'oyun'), near = current.gorunum.find(v => v.tur === 'yakin');
  assert.match(unity.ad, /Unity/i);
  assert.match(near.ad, /Unity/i);
  await mosque.locator(`.mosque-primary img[src$="${unity.src}"]`).waitFor();
  await mosque.locator(`.mosque-near img[src$="${near.src}"]`).waitFor();
  assert.equal(await library.locator('details.bl-archive').evaluate(el => el.open), false);
  assert.equal(await library.locator('details.bl-archive .bl-card[data-destination]').count(), 6);
  assert.match(await card('&surum=mescit-v13-alcak-besik').innerText(), /kapalı/i);
  await shot(process.env.ATOLYE_MOSQUE_QA ? '01-mescit-unity' : '02-mescit');
  await library.locator('details.bl-archive > summary').click();
  await library.locator('details.bl-archive .bl-card[data-destination]').first().click();
  assert.equal(await library.locator('details.bl-archive').evaluate(el => el.open), true);
  await card('&surum=mescit-asil-v13-alcak-kabuk').click();
  assert.equal(await library.locator('details.bl-archive').evaluate(el => el.open), true);
  await library.getByRole('link', { name: 'Sürümü aç', exact: true }).click();
  await mosque.locator(`.mosque-primary img[src$="${unity.src}"]`).waitFor();
  await page.goto(url + '&bina=mescit&surum=' + current.id + '&gorunum=' + near.id);
  await mosque.locator(`.bl-stage img[src$="${near.src}"]`).waitFor();
  if (!process.env.ATOLYE_MOSQUE_QA) await shot('03-surum');
  await page.goto(service.urls.workspace + '#/' + project);
  await page.locator('.ph-shot').filter({ hasText: 'Mescit' }).click();
  await mosque.locator(`.mosque-primary img[src$="${unity.src}"]`).waitFor();
  await mosque.locator('.mosque-concepts').click();
  const concept = await mosque.locator('.bl-stage img').first().getAttribute('src');
  assert.ok(concept && ![unity.src, near.src].some(src => concept.endsWith(src)), 'concept artwork must be distinct from the two Unity views');
  const modelPath = raw.assets.find(a => a.id === current.kayit)?.model;
  if (modelPath) {
    const mediaResponses = [];
    const collect = res => { if (res.url().includes('/modeller/')) mediaResponses.push(res); };
    page.on('response', collect);
    try {
      await mosque.locator('.mosque-model').click();
      const canvas = mosque.locator('.ph-model[aria-busy="false"] canvas');
      await canvas.waitFor({ timeout: 45000 });
      assert.match(new URL(page.url()).hash, /[&?]medya=model/);
      assert.doesNotMatch(new URL(page.url()).hash, /gorunum=/);
      await page.reload();
      await canvas.waitFor({ timeout: 45000 });
      await library.locator('[aria-current="page"]').filter({hasText:'3D model'}).first().waitFor();
      await canvas.scrollIntoViewIfNeeded();
      assert.ok(mediaResponses.some(r => decodeURI(new URL(r.url()).pathname).endsWith(modelPath) && r.ok()), 'model bytes loaded');
      assert.deepEqual(mediaResponses.filter(r => !r.ok()).map(r => r.url()), [], 'all requested model resources loaded');
      if (process.env.ATOLYE_MOSQUE_QA) await shot('02-mescit-model');
      const bounds = await canvas.boundingBox();
      const before = await canvas.screenshot();
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      await page.mouse.down();
      await page.mouse.move(bounds.x + bounds.width * 0.72, bounds.y + bounds.height * 0.55, { steps: 12 });
      await page.mouse.up();
      assert.notDeepEqual(await canvas.screenshot(), before, 'dragging rotates the visible model');
      await page.goBack();
      await mosque.locator('.mosque-concepts[aria-pressed="true"]').waitFor();
      assert.equal(await mosque.locator('.bl-stage img').first().getAttribute('src'), concept);
    } finally { page.off('response', collect); }
  } else assert.equal(await mosque.locator('.mosque-model').count(), 0);
  for (const other of raw.buildings.filter(b => b.id !== 'mescit')) {
    await page.goto(url + '&bina=' + other.id);
    await library.getByRole('heading', { name: other.ad, exact: true }).first().waitFor();
    assert.equal(await mosque.count(), 0);
    await library.locator('.bl-preview').waitFor();
  }
  await page.goto(url + '&bina=mescit&parca=cati');
  await card('&surum=cati-kabuk-v13').waitFor();
  if (!process.env.ATOLYE_MOSQUE_QA) await shot('04-parca');
  // The project's own HTML page and the legacy links both reach the current native content.
  await page.goto(url + '&html=1');
  await page.frameLocator('iframe.report-frame').getByText('Atölye’de Binalar’ı aç').click();
  await card('&bina=mescit').waitFor();
  await page.goto(url + '&varlik=mescit');
  await library.locator('.bl-stage img').waitFor();
  assert.doesNotMatch(await library.locator('h1').innerText(), /v13/);
}
