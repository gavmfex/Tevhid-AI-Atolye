import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_CATEGORIES, SoundLibrary, readIndex } from '../sounds.mjs';

test('readIndex keeps known fields, defaults categories and adds a heading for an unknown category', () => {
  const index = readIndex({ sesler: [
    { id: 'a', ad: 'Boykot', dosya: 'darbe-ve-kirilma/a.wav', kategori: 'darbe-ve-kirilma', durum: 'onaylı', oyunlar: [{ oyun: 'Helal ve Temiz', yer: 'boykot' }],
      kaynak: { site: 'Zapsplat', baglanti: 'javascript:alert(1)', kimlik: 96254 }, atif: { gerekli: true }, sure: 0.6 },
    { ad: 'Garip', dosya: 'yeni/b.mp3', kategori: 'yeni', durum: 'bilinmiyor' },
    { ad: 'Dosyasız' },
  ] });
  assert.equal(index.categories.length, DEFAULT_CATEGORIES.length + 1);
  assert.equal(index.categories.at(-1).id, 'yeni');
  assert.equal(index.sounds.length, 2);
  const [first, second] = index.sounds;
  assert.equal(first.state, 'onaylı');
  assert.deepEqual(first.games, [{ game: 'Helal ve Temiz', place: 'boykot' }]);
  assert.equal(first.source.link, '', 'only http(s) links are kept');
  assert.equal(first.source.number, '96254');
  assert.deepEqual(first.attribution, { required: true, added: false, text: '' });
  assert.equal(second.state, 'indirildi', 'an unknown state reads as downloaded');
  assert.equal(second.id, 'ses-2');
});

test('list resolves files inside the library only and marks missing ones', async () => {
  const repo = await mkdtemp(path.join(os.tmpdir(), 'atolye-sounds-'));
  try {
    const library = new SoundLibrary({ repo, viewUrl: file => `view:${path.basename(file)}` });
    const empty = await library.list();
    assert.equal(empty.exists, false);
    assert.equal(empty.sounds.length, 0);
    const root = path.join(repo, 'ses-kutuphanesi');
    await mkdir(path.join(root, 'agiz-ve-pop', 'ozgun'), { recursive: true });
    await writeFile(path.join(root, 'agiz-ve-pop', 'pop.wav'), 'RIFF');
    await writeFile(path.join(root, 'agiz-ve-pop', 'ozgun', 'pop.mp3'), 'ID3');
    await writeFile(path.join(root, 'sesler.json'), JSON.stringify({
      kategoriler: [{ id: 'agiz-ve-pop', ad: 'Ağız ve pop', renk: '#e879f9' }],
      disArsivler: [{ ad: 'Sonniss', yol: 'C:\\Ses\\Sonniss' }],
      sesler: [
        { id: 'pop', ad: 'Pop', dosya: 'agiz-ve-pop/pop.wav', ozgunDosya: 'agiz-ve-pop/ozgun/pop.mp3', kategori: 'agiz-ve-pop', durum: 'onaylı' },
        { id: 'yok', ad: 'Yok', dosya: 'agiz-ve-pop/yok.wav', kategori: 'agiz-ve-pop' },
        { id: 'disari', ad: 'Dışarı', dosya: '../gizli.wav', kategori: 'agiz-ve-pop' },
      ],
    }));
    const data = await library.list();
    assert.equal(data.exists, true);
    assert.deepEqual(data.categories.map(item => item.id), ['agiz-ve-pop']);
    assert.equal(data.archives[0].name, 'Sonniss');
    const byId = Object.fromEntries(data.sounds.map(item => [item.id, item]));
    assert.equal(byId.pop.url, 'view:pop.wav');
    assert.equal(byId.pop.originalUrl, 'view:pop.mp3');
    assert.equal(byId.pop.missing, false);
    assert.equal(byId.yok.missing, true);
    assert.equal(byId.yok.url, '');
    assert.equal(byId.disari.missing, true, 'a path outside the library is not served');
    assert.equal(byId.disari.url, '');
    await writeFile(path.join(root, 'sesler.json'), '{ bozuk');
    assert.match((await library.list()).error, /sesler\.json/);
    library.close();
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});
