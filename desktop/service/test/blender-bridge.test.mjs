import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AssetFindings } from '../asset-findings.mjs';
import { BlenderBridge, TARGET } from '../blender-bridge.mjs';

test('a Unity game lists its Blender exports with their findings and copies the chosen ones into Assets', async () => {
  const stateDir = await mkdtemp(path.join(os.tmpdir(), 'kopru-state-'));
  const game = await mkdtemp(path.join(os.tmpdir(), 'kopru-oyun-'));
  const exports = await mkdtemp(path.join(os.tmpdir(), 'kopru-blender-'));
  await mkdir(path.join(game, 'ProjectSettings'), { recursive: true });
  // A glTF over the triangle limit, and an FBX inside a subfolder.
  await writeFile(path.join(exports, 'ev.gltf'), JSON.stringify({ accessors: [{ count: 90000 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 0 }] }] }));
  await mkdir(path.join(exports, 'karakter'), { recursive: true });
  await writeFile(path.join(exports, 'karakter', 'emir.fbx'), 'Kaydara FBX Binary  ');
  await writeFile(path.join(exports, 'notlar.txt'), 'model değil');
  const findings = new AssetFindings({ stateDir });
  const projects = { card: async id => { if (id !== 'oyun') throw Object.assign(new Error('yok'), { status: 404 }); return { project: { path: game } }; } };
  const bridge = new BlenderBridge({ stateDir, projects, findings: (id, root, items) => findings.apply(id, root, items) });

  assert.deepEqual(await bridge.list('oyun'), { source: '', target: TARGET, files: [] });
  await assert.rejects(bridge.setSource('oyun', path.join(game, 'Assets', 'x')), error => error.status === 404);
  await mkdir(path.join(game, 'Assets', 'Modeller'), { recursive: true });
  await assert.rejects(bridge.setSource('oyun', path.join(game, 'Assets', 'Modeller')), error => error.status === 400, 'not inside the game\'s Assets');
  const listed = await bridge.setSource('oyun', exports);
  assert.deepEqual(listed.files.map(file => file.name).sort(), ['ev.gltf', 'karakter/emir.fbx']);
  assert.match(listed.files.find(file => file.name === 'ev.gltf').findings.join(), /30000/);
  assert.ok(listed.files.every(file => !file.imported));

  const brought = await bridge.bring('oyun', ['karakter/emir.fbx']);
  assert.deepEqual(brought, { copied: [`${TARGET}/emir.fbx`] });
  assert.ok(await stat(path.join(game, ...TARGET.split('/'), 'emir.fbx')));
  assert.equal((await bridge.list('oyun')).files.find(file => file.name === 'karakter/emir.fbx').imported, true);
  await assert.rejects(bridge.bring('oyun', ['../kopru-oyun/x.fbx']), error => error.status === 400);
  await assert.rejects(bridge.bring('oyun', ['notlar.txt']), error => error.status === 400);

  // Not a Unity game: refused.
  const expo = await mkdtemp(path.join(os.tmpdir(), 'kopru-expo-'));
  const other = new BlenderBridge({ stateDir, projects: { card: async () => ({ project: { path: expo } }) }, findings: async () => {} });
  await assert.rejects(other.list('expo'), error => error.status === 400);
});
