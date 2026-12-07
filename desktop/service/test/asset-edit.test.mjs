import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Gallery } from '../gallery.mjs';

async function make() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'asset-edit-'));
  await mkdir(path.join(root, 'Assets', 'Karakterler'), { recursive: true });
  await writeFile(path.join(root, 'Assets', 'Karakterler', 'cocuk.fbx'), 'model');
  await writeFile(path.join(root, 'Assets', 'Karakterler', 'cocuk.fbx.meta'), 'guid: 1');
  await writeFile(path.join(root, 'Assets', 'kedi.png'), 'kedi');
  const gallery = new Gallery({ projects: { card: async () => ({ project: { path: root } }) }, files: {} });
  return { root, gallery };
}

test('renaming or moving an asset takes its Unity .meta and its review state along', async () => {
  const { root, gallery } = await make();
  await gallery.setState('p', 'Assets/Karakterler/cocuk.fbx', 'review', 'arkadas-a');
  assert.equal((await gallery.states('p'))['Assets/Karakterler/cocuk.fbx'].by, 'arkadas-a');
  const moved = await gallery.rename('p', 'Assets/Karakterler/cocuk.fbx', 'Assets/Oyuncu/ana-karakter.fbx');
  assert.equal(moved.path, 'Assets/Oyuncu/ana-karakter.fbx');
  assert.equal(await readFile(path.join(root, 'Assets', 'Oyuncu', 'ana-karakter.fbx'), 'utf8'), 'model');
  assert.equal(await readFile(path.join(root, 'Assets', 'Oyuncu', 'ana-karakter.fbx.meta'), 'utf8'), 'guid: 1');
  const states = await gallery.states('p');
  assert.equal(states['Assets/Oyuncu/ana-karakter.fbx'].state, 'review');
  assert.equal(states['Assets/Karakterler/cocuk.fbx'], undefined);
  // The state file sits in the game folder, so it reaches the team with the work.
  assert.ok(JSON.parse(await readFile(path.join(root, '.atolye', 'varlik-durumu.json'), 'utf8')));
});

test('renaming refuses paths outside the project, another extension and an existing name', async () => {
  const { gallery } = await make();
  await assert.rejects(gallery.rename('p', 'Assets/kedi.png', '../kedi.png'));
  await assert.rejects(gallery.rename('p', 'Assets/kedi.png', 'Assets/.gizli/kedi.png'));
  await assert.rejects(gallery.rename('p', 'Assets/kedi.png', 'Assets/kedi.jpg'), /uzantı|extension/i);
  await assert.rejects(gallery.rename('p', 'Assets/kedi.png', 'Assets/Karakterler/cocuk.fbx'));
  await assert.rejects(gallery.setState('p', 'Assets/kedi.png', 'bitti'));
});
