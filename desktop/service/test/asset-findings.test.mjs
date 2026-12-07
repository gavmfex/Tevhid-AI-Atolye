import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AssetFindings, DEFAULT_LIMITS, NEW_MODELS_PER_LOOK } from '../asset-findings.mjs';

test('files over the project limits and models missing textures get findings; the limits are the user\'s', async () => {
  const stateDir = await mkdtemp(path.join(os.tmpdir(), 'asset-findings-'));
  const root = await mkdtemp(path.join(os.tmpdir(), 'asset-findings-game-'));
  await mkdir(path.join(root, 'assets', 'models'), { recursive: true });
  // A glTF with 30 000 triangles that points at a texture that is not there.
  await writeFile(path.join(root, 'assets', 'models', 'ev.gltf'), JSON.stringify({
    accessors: [{ count: 90000 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 0 }] }], images: [{ uri: 'ev-doku.png' }], buffers: [],
  }));
  const items = () => [
    { path: 'assets/images/arka.png', kind: 'image', size: 2 * 1024 * 1024, width: 4096, height: 2048 },
    { path: 'assets/images/ikon.png', kind: 'image', size: 2000, width: 128, height: 128 },
    { path: 'assets/sounds/muzik.mp3', kind: 'audio', size: 5 * 1024 * 1024 },
    { path: 'assets/models/ev.gltf', kind: 'model', size: 500 },
  ];
  const findings = new AssetFindings({ stateDir });
  const list = items();
  assert.deepEqual(await findings.apply('oyun', root, list), DEFAULT_LIMITS);
  const by = file => list.find(item => item.path === file).findings || [];
  assert.equal(by('assets/images/arka.png').length, 2, 'too large on both counts');
  assert.deepEqual(by('assets/images/ikon.png'), []);
  assert.equal(by('assets/sounds/muzik.mp3').length, 1);
  const model = by('assets/models/ev.gltf').join(' | ');
  assert.match(model, /30000/); assert.match(model, /ev-doku\.png/);

  // Raised limits clear the picture and the sound; bad values fall back to the default.
  assert.deepEqual(await findings.setLimits('oyun', { imageSide: 4096, imageKb: 4096, audioKb: 8192, modelTriangles: 'çok', textureSide: -1 }), { ...DEFAULT_LIMITS, imageSide: 4096, imageKb: 4096, audioKb: 8192 });
  const again = items();
  await findings.apply('oyun', root, again);
  assert.equal(again.filter(item => item.findings).map(item => item.path).join(), 'assets/models/ev.gltf');
  await assert.rejects(findings.limits('../x'), error => error.status === 400);
});

test('a big game is measured over a few looks: only so many new models are opened each time', async () => {
  const stateDir = await mkdtemp(path.join(os.tmpdir(), 'asset-findings-cap-'));
  const root = await mkdtemp(path.join(os.tmpdir(), 'asset-findings-many-'));
  const heavy = JSON.stringify({ accessors: [{ count: 90000 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 0 }] }] });
  const count = NEW_MODELS_PER_LOOK + 5;
  for (let index = 0; index < count; index++) await writeFile(path.join(root, `m${index}.gltf`), heavy);
  const items = () => Array.from({ length: count }, (_, index) => ({ path: `m${index}.gltf`, kind: 'model', size: heavy.length }));
  const findings = new AssetFindings({ stateDir });
  const first = items(); await findings.apply('oyun', root, first);
  assert.equal(first.filter(item => item.findings).length, NEW_MODELS_PER_LOOK);
  const second = items(); await findings.apply('oyun', root, second);
  assert.equal(second.filter(item => item.findings).length, count, 'the rest are read on the next look; the kept ones stay');
});
