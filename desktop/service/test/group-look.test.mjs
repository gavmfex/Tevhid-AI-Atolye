// A chat group's icon from its name (group-look.mjs): what the chat list, Ultra Takip and Beyin's tools use.
import test from 'node:test';
import assert from 'node:assert/strict';
import { groupLook } from '../group-look.mjs';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ChatLayouts } from '../chat-layout.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('a group name picks a fitting icon and colour', () => {
  assert.deepEqual(groupLook('Ses'), { glyph: 'speaker', color: '#3fa7c9' });
  assert.equal(groupLook('Sesler ve müzik')?.glyph, 'speaker');
  assert.equal(groupLook('Ultra Takip')?.glyph, 'radar');
  assert.equal(groupLook('Arazi')?.glyph, 'tree');
  assert.equal(groupLook('Mescid')?.glyph, 'mosque');
  assert.equal(groupLook('MESCİT')?.glyph, 'mosque', 'Turkish capitals');
  assert.equal(groupLook('Mescid · 3B model')?.glyph, 'mosque', 'the first rule that matches wins');
  assert.equal(groupLook('Karakterler')?.glyph, 'child');
});

test('a name that says nothing keeps the plain folder', () => {
  for (const name of ['Manav', 'Yeni grup', '', null, undefined, '···']) assert.equal(groupLook(name), null, String(name));
});

test('every suggested icon exists in the project glyphs', async () => {
  const source = await readFile(path.join(root, 'src/desktop/projectGlyphs.tsx'), 'utf8');
  const PROJECT_GLYPH_IDS = [...source.matchAll(/^  ([a-z]+): \{ label:/gm)].map(match => match[1]);
  assert.ok(PROJECT_GLYPH_IDS.includes('speaker') && PROJECT_GLYPH_IDS.includes('radar'));
  for (const name of ['Ses', 'Ultra Takip', 'Arazi', 'Mescid', 'Kasaba', 'Karakter', 'Konsept', 'Model', 'Kod', 'Oyun', 'Plan', 'Yayın', 'Atölye'])
    assert.ok(PROJECT_GLYPH_IDS.includes(groupLook(name).glyph), name);
});

test("a group Beyin's tools make keeps the look its name suggests; the user's own look is never changed", async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const layouts = await new ChatLayouts(await mkdtemp(path.join(root, '.cache/group-look-'))).init();
  const place = 'c:/games/oyun';
  await layouts.change([{ type: 'create', folder: { id: 'mine', place, title: 'Ses efektleri', glyph: 'star', color: '#a371f7' } }, { type: 'create', folder: { id: 'plain', place, title: 'Ultra Takip' } }]);
  await layouts.change([{ type: 'groupChat', chat: 'a', place, title: 'Ses' }, { type: 'groupChat', chat: 'b', place, title: 'Manav' }, { type: 'groupChat', chat: 'c', place, title: 'Ses efektleri' }, { type: 'groupChat', chat: 'd', place, title: 'Ultra Takip' }]);
  const look = Object.fromEntries(layouts.snapshot().layout.folders.map(item => [item.title, [item.glyph, item.color]]));
  assert.deepEqual(look, { 'Ses efektleri': ['star', '#a371f7'], 'Ultra Takip': [undefined, undefined], Ses: ['speaker', '#3fa7c9'], Manav: [undefined, undefined] });
});
