import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AssetPages, guessKind, pageInfo, slug } from '../asset-pages.mjs';

async function setup(entities = []) {
  const repo = await mkdtemp(path.join(os.tmpdir(), 'varlik-sayfalari-'));
  const folder = path.join(repo, 'workspace', 'projeler', 'oyun');
  await mkdir(path.join(folder, 'isimlikler', 'img'), { recursive: true });
  await writeFile(path.join(folder, 'isimlikler', 'index.html'), '<title>İsimlikler · Oyun</title><meta name="description" content="Adın etrafındaki plakalar.">');
  await writeFile(path.join(folder, 'isimlikler', 'img', 'onizleme-1.png'), 'x');
  await mkdir(path.join(folder, 'rozetlerim'), { recursive: true });
  await writeFile(path.join(folder, 'rozetlerim', 'index.html'), '<title>Rozetlerim</title>');
  await mkdir(path.join(folder, 'notlar'), { recursive: true });
  await writeFile(path.join(folder, 'notlar', 'oku.md'), '# not');
  const entity = { id: 'proje-oyun', title: 'Oyun', folder: 'projeler/oyun' };
  const pages = new AssetPages({ repo, projects: { card: async () => entity }, workspace: { registry: async () => ({ entities }) }, trash: path.join(repo, 'cop') });
  return { repo, folder, pages, done: () => rm(repo, { recursive: true, force: true }) };
}

test('folder names and page titles say what a page holds', () => {
  assert.deepEqual(guessKind('isimlikler'), { category: 'nameplates', icon: '\u{1FAAA}' });
  assert.equal(guessKind('Avatarlar').category, 'avatars');
  assert.equal(guessKind('notlar').category, '');
  assert.equal(slug('Çerçeveler ve Ünvanlar'), 'cerceveler-ve-unvanlar');
  assert.deepEqual(pageInfo('<title>Ünvanlar · Örnek Oyun</title><meta name="description" content="Plakalar &amp; süsler">', 'Örnek Oyun'), { title: 'Ünvanlar', description: 'Plakalar & süsler' });
});

test('pages with an index.html are found on their own, with a cover and a kind', async () => {
  const { pages, done } = await setup();
  try {
    const list = await pages.list('proje-oyun');
    assert.equal(list.base, 'projeler/oyun');
    assert.deepEqual(list.pages.map(page => [page.id, page.title, page.category, page.found]), [['isimlikler', 'İsimlikler', 'nameplates', true], ['rozetlerim', 'Rozetlerim', 'badges', true]]);
    assert.equal(list.pages[0].cover, 'isimlikler/img/onizleme-1.png');
    assert.equal(list.pages[0].description, 'Adın etrafındaki plakalar.');
  } finally { await done(); }
});

test('a page is added, edited, reordered and removed; varliklar.json keeps the list', async () => {
  const { folder, pages, repo, done } = await setup();
  try {
    let list = await pages.save('proje-oyun', { create: true, title: 'Avatarlar', description: 'Profil resimleri', icon: '\u{1F642}', category: 'avatars' });
    assert.equal(list.saved, 'avatarlar');
    const html = await readFile(path.join(folder, 'avatarlar', 'index.html'), 'utf8');
    assert.match(html, /<title>Avatarlar · Oyun<\/title>/);
    assert.match(html, /\.\.\/\.\.\/\.\.\/_shared\/report\.css/);
    assert.equal(list.pages.find(page => page.id === 'avatarlar').found, false);
    await assert.rejects(pages.save('proje-oyun', { create: true, title: 'Avatarlar' }), /zaten var|already exists/);

    list = await pages.save('proje-oyun', { id: 'isimlikler', title: 'İsimlikler', description: 'Yeni açıklama', icon: '\u{1FAAA}', category: 'nameplates', cover: 'isimlikler/img/onizleme-1.png' });
    const saved = JSON.parse(await readFile(path.join(folder, 'varliklar.json'), 'utf8'));
    assert.deepEqual(saved.pages.map(page => page.id), ['isimlikler', 'rozetlerim', 'avatarlar']);
    assert.equal(saved.pages[0].description, 'Yeni açıklama');
    await assert.rejects(pages.save('proje-oyun', { id: 'isimlikler', title: 'x', cover: '../../../disari.png' }), /resim|picture/);

    list = await pages.order('proje-oyun', ['avatarlar', 'isimlikler']);
    assert.deepEqual(list.pages.map(page => page.id), ['avatarlar', 'isimlikler', 'rozetlerim']);

    // Removing only hides a found page; it is not found again.
    list = await pages.remove('proje-oyun', 'rozetlerim');
    assert.deepEqual(list.pages.map(page => page.id), ['avatarlar', 'isimlikler']);
    assert.ok(await stat(path.join(folder, 'rozetlerim', 'index.html')));
    // With files, the folder goes to the bin.
    list = await pages.remove('proje-oyun', 'avatarlar', { files: true });
    assert.deepEqual(list.pages.map(page => page.id), ['isimlikler']);
    await assert.rejects(stat(path.join(folder, 'avatarlar')));
    assert.ok(await stat(path.join(repo, 'cop')));

    // An existing HTML file can be added back.
    list = await pages.save('proje-oyun', { title: 'Rozetlerim', page: 'rozetlerim/index.html', category: 'badges' });
    assert.deepEqual(list.pages.map(page => page.id), ['isimlikler', 'rozetlerim']);
    await assert.rejects(pages.save('proje-oyun', { title: 'Not', page: 'notlar/oku.md' }), /HTML/);
  } finally { await done(); }
});

test('a page keeps its own data file in its folder', async () => {
  const { folder, pages, done } = await setup();
  try {
    await pages.saveData('proje-oyun', 'rozetlerim', 'mor.json', { a: 1 });
    assert.deepEqual(JSON.parse(await readFile(path.join(folder, 'rozetlerim', 'mor.json'), 'utf8')), { a: 1 });
    await assert.rejects(pages.saveData('proje-oyun', 'rozetlerim', '../x.json', {}));
  } finally { await done(); }
});

test('cards moved into Assets earlier join the list once', async () => {
  const { pages, done } = await setup([{ id: 'oyun-rozetlerim', title: 'Rozetlerim', parent: 'proje-oyun', assetCategory: 'badges', folder: 'projeler/oyun/rozetlerim', steps: [{ name: 'Rozetlerim', path: 'index.html' }], status: 'active' }]);
  try {
    const list = await pages.list('proje-oyun');
    assert.deepEqual(list.pages.map(page => page.id), ['oyun-rozetlerim', 'isimlikler']);
  } finally { await done(); }
});

test('saving the page list keeps the asset register in the same file', async () => {
  const { folder, pages, done } = await setup();
  try {
    await writeFile(path.join(folder, 'varliklar.json'), JSON.stringify({ pages: [], hidden: [], assets: [{ id: 'suheyl', name: 'Süheyl', versions: [] }] }));
    await pages.order('proje-oyun', ['rozetlerim', 'isimlikler']);
    const saved = JSON.parse(await readFile(path.join(folder, 'varliklar.json'), 'utf8'));
    assert.deepEqual(saved.assets.map(asset => asset.id), ['suheyl']);
    assert.deepEqual(saved.pages.map(page => page.id), ['rozetlerim', 'isimlikler']);
  } finally { await done(); }
});
