import assert from 'node:assert/strict';
import test from 'node:test';
import { conceptCover, initialPicture, pictureGroup } from '../../../src/desktop/assetPictures.ts';
import { prepareBuildings } from '../../../scripts/prepare-building-gallery.mjs';

const image = (kind, src, name = '') => ({ kind, src, name });
test('explicit groups take precedence, including a concept drawing of a door', () => {
  for (const kind of ['konsept', 'oyun', 'detay']) assert.equal(pictureGroup(image(kind, 'kapi-konsept.png')), kind);
});
test('legacy and untyped pictures infer concepts, close-ups and game views', () => {
  for (const [picture, kind] of [
    [image('', 'mescit-konsept.png'), 'konsept'], [image('onayli', 'a.png', 'Onaylı konsept'), 'konsept'],
    [image('yakin', 'a.png'), 'detay'], [image('', 'kapi.png'), 'detay'], [image('oyun', 'kapi.png'), 'oyun'],
    [image('', 'a.png', 'Kur’an rahlesi sembolü, yakın'), 'detay'], [image('aci', 'oyun-kamerasi.png'), 'oyun'],
    [image('aci', 'on-sag.png', 'Kapı ve lamba, ön sağ'), 'oyun'], [image('referans', 'a.png'), 'konsept'],
    [image('referans', 'ref07.png', 'Fırça deseni kaynağı'), 'detay'],
    [image('', 'a.png'), 'oyun'],
  ]) assert.equal(pictureGroup(picture), kind, JSON.stringify(picture));
});
test('concept cover and approved concept beat the first game image without reordering records', () => {
  const pictures = [image('oyun', 'unity.png'), image('konsept', 'draft.png'), image('konsept', 'approved.png', 'Onaylı konsept')];
  assert.equal(initialPicture({ pictures, cover: 'unity.png' }), 2);
  assert.equal(conceptCover({ pictures, cover: 'draft.png' }), 'draft.png');
  assert.equal(pictures[0].src, 'unity.png');
  assert.equal(initialPicture({ pictures: [image('referans', 'reference.png'), image('konsept', 'concept.png')], cover: null }), 1);
});
test('without concepts prefer front-right, then recorded cover; empty records stay safe', () => {
  const pictures = [image('oyun', 'unity.png'), image('aci', 'blender-on-sag.png')];
  assert.equal(conceptCover({ pictures, cover: 'unity.png' }), 'blender-on-sag.png');
  assert.equal(initialPicture({ pictures: [pictures[0]], cover: 'unity.png' }), 0);
  assert.equal(conceptCover({ pictures: [], cover: 'cover.png' }), 'cover.png');
  assert.equal(conceptCover({ pictures: [], cover: null }), null);
});
test('shared concepts use a revision model while an explicit concept owner keeps its concept', () => {
  const revision = { pictures: [image('konsept', 'shared.png'), image('oyun', 'blender-on-sag.png')], cover: 'shared.png' };
  const owner = { pictures: [image('konsept', 'shared.png')], cover: 'shared.png', coverMode: 'konsept' };
  assert.equal(conceptCover(revision, [revision, owner]), 'blender-on-sag.png');
  assert.equal(conceptCover(owner, [revision, owner]), 'shared.png');
  assert.equal(initialPicture(revision), 0, 'the detail still opens the concept');
  assert.equal(conceptCover({ ...revision, coverMode: 'model' }), 'blender-on-sag.png');
});
test('building covers reject distant Unity images and part close-ups', () => {
  assert.equal(conceptCover({ pictures: [image('oyun', 'unity-oyun-kamerasi.png')], cover: 'unity-oyun-kamerasi.png' }), null);
  const asset = { pictures: [image('detay', 'blender-kapi.png'), image('oyun', 'blender-on-sag.png')], cover: 'unity.png', coverMode: 'model' };
  assert.equal(conceptCover(asset), 'blender-on-sag.png');
  assert.equal(conceptCover({ ...asset, pictures: [asset.pictures[0]] }), null);
});
test('building preparation preserves unrelated fields and normalizes the legacy data without changing input', () => {
  const source = `window.SAYFA={renk:'#ff0',varliklar:[{id:'bufe',notlar:[['tamam','Kalsın']],kapak:'unity.png',gorseller:[{tur:'oyun',src:'unity.png'},{tur:'onayli',src:'gorseller/bufe-seviye1.png'}]},{id:'mescit',gorseller:[{tur:'yakin',src:'kapi.png'}]}]}`;
  const prepared = prepareBuildings(source);
  assert.equal(prepared.assets[0].kapak, 'gorseller/bufe-seviye1.png');
  assert.deepEqual(JSON.parse(JSON.stringify(prepared.assets[0].notlar)), [['tamam', 'Kalsın']]);
  assert.equal(prepared.assets[1].gorseller[0].tur, 'detay');
  assert.deepEqual(prepared.missing, ['mescit']);
  assert.equal(prepareBuildings(prepared.source).source, prepared.source);
});
