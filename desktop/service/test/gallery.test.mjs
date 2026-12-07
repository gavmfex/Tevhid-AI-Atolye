import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { scanGallery, contains } from '../gallery.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** A GLB whose JSON names `clips` animations; the binary chunk is padding the scanner must not read. */
function glb(clips = []) {
  const json = { asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes: [{ name: 'kutu' }], animations: clips.map(name => ({ name, channels: [], samplers: [] })) };
  let text = Buffer.from(JSON.stringify(json)); text = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 0x20)]);
  const bin = Buffer.alloc(64), header = Buffer.alloc(12); header.write('glTF', 0, 'latin1'); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + text.length + 8 + bin.length, 8);
  const chunk = (data, type) => { const head = Buffer.alloc(8); head.writeUInt32LE(data.length, 0); head.writeUInt32LE(type, 4); return Buffer.concat([head, data]); };
  return Buffer.concat([header, chunk(text, 0x4e4f534a), chunk(bin, 0x004e4942)]);
}

async function project() {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'gallery-test-'));
  const game = path.join(repo, 'oyun');
  for (const dir of ['ui', 'workspace/projeler/oyun', 'oyun/Assets/Sanat', 'oyun/Assets/Sesler', 'oyun/Assets/Modeller', 'oyun/Library/Cache', 'oyun/Temp', 'oyun/node_modules/x', 'oyun/.git', 'oyun/Builds']) await mkdir(path.join(repo, dir), { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Oyun', folder: 'projeler/oyun', steps: [], status: 'active', project: { path: game, kind: 'unity', version: '6000.0.1f1' } }] }));
  await writeFile(path.join(game, 'Assets/Sanat/kahraman.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  await writeFile(path.join(game, 'Assets/Sanat/kahraman.png.meta'), 'guid: 1\n');
  await writeFile(path.join(game, 'Assets/Sesler/zipla.wav'), 'RIFF');
  await writeFile(path.join(game, 'Assets/Sesler/tanitim.mp4'), 'mp4');
  await writeFile(path.join(game, 'Assets/Modeller/kutu.glb'), glb(['Dön', 'Zıpla']));
  await writeFile(path.join(game, 'Assets/Modeller/sabit.glb'), glb());
  await writeFile(path.join(game, 'Assets/Modeller/ev.fbx'), Buffer.concat([Buffer.from('Kaydara FBX Binary  \0'), Buffer.alloc(2 * 1024 * 1024 - 26), Buffer.from('AnimationCurve'), Buffer.alloc(100)]));
  await writeFile(path.join(game, 'Assets/Modeller/tas.fbx'), 'Kaydara FBX Binary  \0 Geometry Model');
  await writeFile(path.join(game, 'Assets/Modeller/kahraman@Kos.fbx'), 'Kaydara FBX Binary  \0');
  for (const skipped of ['Library/Cache/onbellek.png', 'Temp/gecici.png', 'node_modules/x/ikon.png', '.git/logo.png', 'Builds/oyun.mp4']) await writeFile(path.join(game, skipped), 'x');
  return { repo, game };
}

test('the gallery walks media files, skips engine caches and marks animated models from headers', async () => {
  const { repo, game } = await project();
  try {
    const { files, truncated } = await scanGallery(game);
    assert.equal(truncated, false);
    const byPath = Object.fromEntries(files.map(file => [file.path, file]));
    assert.deepEqual(Object.keys(byPath).sort(), ['Assets/Modeller/ev.fbx', 'Assets/Modeller/kahraman@Kos.fbx', 'Assets/Modeller/kutu.glb', 'Assets/Modeller/sabit.glb', 'Assets/Modeller/tas.fbx', 'Assets/Sanat/kahraman.png', 'Assets/Sesler/tanitim.mp4', 'Assets/Sesler/zipla.wav']);
    assert.equal(byPath['Assets/Sanat/kahraman.png'].kind, 'image');
    assert.equal(byPath['Assets/Sesler/zipla.wav'].kind, 'audio');
    assert.equal(byPath['Assets/Sesler/tanitim.mp4'].kind, 'video');
    assert.deepEqual(byPath['Assets/Modeller/kutu.glb'].clips, ['Dön', 'Zıpla']);
    assert.equal(byPath['Assets/Modeller/kutu.glb'].animated, true);
    assert.equal(byPath['Assets/Modeller/sabit.glb'].animated, false);
    // The marker straddles a 1 MiB read boundary; the search still finds it.
    assert.equal(byPath['Assets/Modeller/ev.fbx'].animated, true);
    assert.equal(byPath['Assets/Modeller/tas.fbx'].animated, false);
    assert.equal(byPath['Assets/Modeller/kahraman@Kos.fbx'].animated, true);
    assert.equal(await contains(path.join(game, 'Assets/Modeller/tas.fbx'), Buffer.from('AnimationCurve')), false);
    const limited = await scanGallery(game, { files: 2, folders: 100, depth: 8, gltfJson: 1024 * 1024, fbxScan: 1024 });
    assert.equal(limited.files.length, 2); assert.equal(limited.truncated, true);

    const service = await createService({ repo, uiDir: path.join(repo, 'ui') });
    try {
      const response = await fetch(`${service.origin}/api/projects/proje-oyun/gallery`, { headers: { Authorization: `Bearer ${service.token}` } });
      assert.equal(response.status, 200);
      const value = await response.json();
      assert.equal(value.files.length, 8);
      const model = value.files.find(file => file.path === 'Assets/Modeller/kahraman@Kos.fbx');
      assert.match(model.url, /\/view\/[\w-]+\/Assets\/Modeller\/kahraman%40Kos\.fbx$/);
      const served = await fetch(value.files.find(file => file.path === 'Assets/Sesler/zipla.wav').url);
      assert.equal(served.status, 200); assert.equal(await served.text(), 'RIFF');
      const unauthorised = await fetch(`${service.origin}/api/projects/proje-oyun/gallery`);
      assert.equal(unauthorised.status, 401);
    } finally { await service.close(); }
  } finally { await rm(repo, { recursive: true, force: true }); }
});

test('chosen asset files are deleted for good with their Unity .meta; paths outside the project are refused', async () => {
  const { repo, game } = await project();
  try {
    await writeFile(path.join(repo, 'disarida.png'), 'x');
    const service = await createService({ repo, uiDir: path.join(repo, 'ui') });
    try {
      const remove = paths => fetch(`${service.origin}/api/projects/proje-oyun/files/delete`, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ paths }) });
      const response = await remove(['Assets/Sanat/kahraman.png', 'Assets/Sesler/tanitim.mp4', '../disarida.png', '.git/logo.png', 'Assets/Sanat', 'Assets/yok.png']);
      assert.equal(response.status, 200);
      const value = await response.json();
      assert.deepEqual(value.deleted, ['Assets/Sanat/kahraman.png', 'Assets/Sesler/tanitim.mp4']);
      assert.deepEqual(value.failed.map(item => item.path), ['../disarida.png', '.git/logo.png', 'Assets/Sanat', 'Assets/yok.png']);
      for (const gone of ['Assets/Sanat/kahraman.png', 'Assets/Sanat/kahraman.png.meta', 'Assets/Sesler/tanitim.mp4']) await assert.rejects(stat(path.join(game, gone)));
      for (const kept of ['Assets/Sesler/zipla.wav', '.git/logo.png']) await stat(path.join(game, kept));
      await stat(path.join(repo, 'disarida.png'));
      assert.equal((await remove([])).status, 400);
    } finally { await service.close(); }
  } finally { await rm(repo, { recursive: true, force: true }); }
});
