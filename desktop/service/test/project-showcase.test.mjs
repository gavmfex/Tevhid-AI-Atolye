import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { prepareBuildings } from '../../../scripts/prepare-building-gallery.mjs';
import { AssetPages } from '../asset-pages.mjs';
import { parseRecords, ProjectShowcase } from '../project-showcase.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function setup() {
  const repo = await mkdtemp(path.join(os.tmpdir(), 'proje-vitrin-'));
  const folder = path.join(repo, 'workspace', 'projeler', 'oyun');
  await mkdir(path.join(folder, 'binalar'), { recursive: true });
  await mkdir(path.join(folder, 'rozetler'), { recursive: true });
  await writeFile(path.join(folder, 'binalar', 'index.html'), '<title>Binalar</title>');
  await writeFile(path.join(folder, 'binalar', 'veri.js'), `// a comment stays possible\nwindow.BINALAR = { renk: '#FB923C', varliklar: [{ id: 'mescit', ad: 'Mescit', durum: 'onayli', unity: 'aktarildi', kapakTuru: 'model', kisa: [['22.536', 'üçgen']], butce: [{ ad: 'Bina', ucgen: 9, sinir: 10 }, { ad: 'Sınırsız', ucgen: 1 }], gorseller: [{ tur: 'onayli', src: 'a.webp', ad: 'Ön' }] }] };`);
  await writeFile(path.join(folder, 'rozetler', 'index.html'), '<title>Rozetler</title>');
  const projects = { card: async () => ({ id: 'proje-oyun', title: 'Oyun', folder: 'projeler/oyun' }) };
  const workspace = { registry: async () => ({ entities: [] }) };
  const pages = new AssetPages({ repo, projects, workspace, trash: path.join(repo, 'cop') });
  return { repo, folder, showcase: new ProjectShowcase({ pages }) };
}

test('records come from any window.* page in veri.js; anything else is not read as data', () => {
  assert.equal(parseRecords("window.X = { varliklar: [{ id: 'a' }] }").assets[0].id, 'a');
  assert.equal(parseRecords('window.X = { baska: 1 }'), null);
  assert.equal(parseRecords('require("fs")'), null);
  assert.equal(parseRecords('while (true) {}'), null);
});

test('a page with records is drawn by the Workshop, a page without stays its own HTML', async () => {
  const { repo, showcase } = await setup();
  try {
    const { pages } = await showcase.records('proje-oyun');
    const buildings = pages.find(page => page.id === 'binalar'), badges = pages.find(page => page.id === 'rozetler');
    assert.equal(buildings.native, true);
    assert.equal(buildings.color, '#FB923C');
    assert.equal(buildings.assets[0].name, 'Mescit');
    assert.equal(buildings.assets[0].coverMode, 'model');
    assert.deepEqual(buildings.assets[0].stats, [['22.536', 'üçgen']]);
    assert.equal(buildings.assets[0].budget.length, 1, 'a budget line without a limit is not drawn');
    assert.equal(badges.native, false);
  } finally { await rm(repo, { recursive: true, force: true }); }
});

test('a marked directory counts buildings and exposes only their recorded views', async () => {
  const { repo, folder, showcase } = await setup();
  try {
    const game = { id: 'game', ad: 'Unity', src: 'gorseller/game.webp', tur: 'oyun' };
    const version = { id: 'current', ad: 'Asıl', kayit: 'roof', rol: 'asil', etkin: true, kapak: game.src,
      gorunum: [game, { ...game, id: 'raw', src: 'gorseller/blender.webp' }, { ...game, id: 'bad', src: '../other.webp' }] };
    const directory = { id: 'house', ad: 'Ev', durum: 'Unity’de', asilSurumId: version.id, surum: [version],
      parca: [{ id: 'roof', ad: 'Çatı', surum: [{ ...version, id: 'old', rol: 'secenek', etkin: false, ucgen: 12 }] }] };
    const data = { varliklar: [{ id: 'roof', kapak: game.src, durum: 'onayli', unity: 'aktarildi' }], bina: [directory] };
    const file = path.join(folder, 'binalar', 'veri.js');
    const source = 'window.SAYFA = ' + JSON.stringify(data);
    assert.equal(prepareBuildings(source).source, source, 'explicit building covers and archived records stay untouched');
    await writeFile(file, source);
    await showcase.addAsset('proje-oyun', { page: 'binalar', name: 'Pending', fileName: 'pending.png' }, PNG);
    const page = (await showcase.records('proje-oyun')).pages.find(p => p.id === 'binalar');
    assert.equal(page.assets.length, 2);
    assert.equal(page.buildings.length, 1);
    const [building] = page.buildings;
    assert.equal(building.cover, game.src);
    assert.equal(building.mainVersionId, version.id);
    assert.equal(building.parts[0].versions[0].active, false);
    assert.equal(building.parts[0].versions[0].triangles, 12);
    assert.deepEqual(building.versions[0].views.map(v => v.id), ['game']);
    const { pages } = await showcase.pages.list('proje-oyun');
    assert.equal(pages.find(p => p.id === 'binalar').summary.total, 1);
    await writeFile(file, 'window.SAYFA = { varliklar: [], bina: [] };');
    assert.deepEqual((await showcase.records('proje-oyun')).pages.find(p => p.id === 'binalar').buildings, []);
  } finally { await rm(repo, { recursive: true, force: true }); }
});

test('an added file is copied beside its kind and waits as a new record; veri.js stays untouched', async () => {
  const { repo, folder, showcase } = await setup();
  try {
    const before = await readFile(path.join(folder, 'binalar', 'veri.js'), 'utf8');
    const added = await showcase.addAsset('proje-oyun', { page: 'binalar', name: 'Spor salonu', fileName: 'salon.png', measuring: true }, PNG);
    assert.equal(added.asset, 'spor-salonu');
    assert.equal(await readFile(path.join(folder, 'binalar', 'veri.js'), 'utf8'), before);
    const again = await showcase.addAsset('proje-oyun', { page: 'binalar', name: 'Spor salonu', fileName: 'salon.png' }, PNG);
    assert.equal(again.asset, 'spor-salonu-2');
    const { pages } = await showcase.records('proje-oyun');
    const list = pages.find(page => page.id === 'binalar').assets;
    assert.deepEqual(list.map(item => item.id), ['spor-salonu-2', 'spor-salonu', 'mescit']);
    assert.equal(list[1].status, 'olculuyor');
    assert.ok(list[1].cover.startsWith('gorseller/'));
    assert.equal(list[1].pictures.length, 1);
    await assert.rejects(showcase.addAsset('proje-oyun', { page: 'binalar', fileName: 'kod.exe' }, PNG), /görsel|picture/i);
    await assert.rejects(showcase.addAsset('proje-oyun', { page: 'binalar', fileName: 'sahte.png' }, Buffer.from('metin')), /görsel|picture/i);
    await assert.rejects(showcase.addAsset('proje-oyun', { page: 'yok', fileName: 'a.png' }, PNG), /Bilinmeyen|Unknown/);
    const fresh = await showcase.addAsset('proje-oyun', { type: 'Karakterler', name: 'Süheyl', fileName: 'a.glb' }, Buffer.from('glTF'));
    const made = (await showcase.records('proje-oyun')).pages.find(page => page.id === fresh.page);
    assert.equal(made.title, 'Karakterler');
    assert.equal(made.native, true);
    assert.ok(made.assets[0].model.startsWith('modeller/'));
  } finally { await rm(repo, { recursive: true, force: true }); }
});

test('the introduction is saved in the card; a cover must be a picture inside it', async () => {
  const { repo, folder, showcase } = await setup();
  try {
    assert.deepEqual((await showcase.read('proje-oyun')).facts, []);
    await showcase.save('proje-oyun', { tagline: ' Kısa   tanıtım ', about: 'Uzun\n\nyazı', facts: ['3D', ' ', 'Mobil'] });
    const saved = JSON.parse(await readFile(path.join(folder, 'proje.json'), 'utf8'));
    assert.equal(saved.tagline, 'Kısa tanıtım');
    assert.equal(saved.about, 'Uzun\n\nyazı');
    assert.deepEqual(saved.facts, ['3D', 'Mobil']);
    const covered = await showcase.putCover('proje-oyun', PNG);
    assert.match(covered.cover, /^gorsel\/kapak-\d+\.png$/);
    assert.equal(covered.tagline, 'Kısa tanıtım');
    await assert.rejects(showcase.putCover('proje-oyun', Buffer.from('<svg></svg>')), /Kapak|cover/i);
    await assert.rejects(showcase.save('proje-oyun', { cover: '../../gizli.png' }));
  } finally { await rm(repo, { recursive: true, force: true }); }
});
