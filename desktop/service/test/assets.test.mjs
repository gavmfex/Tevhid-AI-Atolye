import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, rm, utimes } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { checkGltf, budgetFindings, imageSize } from '../asset-checks.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** A small valid GLB: one cube-sized mesh (12 triangles), a scaled and moved node, an embedded 512×256 PNG and an external texture. */
function glb({ skin = false, missing = 'dokular/eksik.png', scale = [1, 2, 1] } = {}) {
  const png = Buffer.alloc(33); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png); png.writeUInt32BE(13, 8); png.write('IHDR', 12, 'latin1'); png.writeUInt32BE(512, 16); png.writeUInt32BE(256, 20);
  const bin = Buffer.alloc(Math.ceil((72 + 96 + png.length) / 4) * 4); png.copy(bin, 168);
  const json = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }],
    nodes: [{ children: [1], translation: [5, 0, 0] }, { mesh: 0, scale }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ name: 'Gövde' }, { name: 'Göz' }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] }, { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 96 }, { buffer: 0, byteOffset: 96, byteLength: 72 }, { buffer: 0, byteOffset: 168, byteLength: png.length }],
    buffers: [{ byteLength: bin.length }],
    images: [{ bufferView: 2, mimeType: 'image/png' }, ...(missing ? [{ uri: missing }] : [])],
    ...(skin ? { skins: [{ joints: [1] }] } : {}),
  };
  let text = Buffer.from(JSON.stringify(json)); text = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 0x20)]);
  const header = Buffer.alloc(12); header.write('glTF', 0, 'latin1'); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + text.length + 8 + bin.length, 8);
  const chunk = (data, type) => { const head = Buffer.alloc(8); head.writeUInt32LE(data.length, 0); head.writeUInt32LE(type, 4); return Buffer.concat([head, data]); };
  return Buffer.concat([header, chunk(text, 0x4e4f534a), chunk(bin, 0x004e4942)]);
}

test('asset checks measure files and compare only with budgets the user set', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const folder = await mkdtemp(path.join(root, '.cache', 'asset-checks-'));
  await writeFile(path.join(folder, 'model.glb'), glb());
  const check = await checkGltf(path.join(folder, 'model.glb'));
  assert.equal(check.triangles, 12); assert.equal(check.materials, 2); assert.equal(check.largestTexture, 512); assert.equal(check.rig, false);
  assert.deepEqual(check.size, [1, 2, 1], 'Node scale is applied.');
  assert.deepEqual(check.missingFiles, ['dokular/eksik.png']);
  assert.deepEqual(budgetFindings({ ...check, missingFiles: [] }, {}), [], 'No budget, no findings: no arbitrary polygon limit.');
  const over = budgetFindings(check, { triangles: 10, textureSize: 256, heightMax: 1.8, rig: true });
  assert.equal(over.length, 5); assert.match(over.join(' | '), /12 üçgen, bütçe 10|12 triangles/);
  await writeFile(path.join(folder, 'rigli.glb'), glb({ skin: true, missing: null }));
  const rigged = await checkGltf(path.join(folder, 'rigli.glb'));
  assert.equal(rigged.rig, true); assert.deepEqual(rigged.missingFiles, []);
  assert.deepEqual(imageSize(Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 64, 0, 128, 3])), { width: 128, height: 64 });
});

test('asset versions keep a traceable chain; approval stays with its version and file', async () => {
  const repo = await mkdtemp(path.join(root, '.cache', 'assets-test-'));
  const game = path.join(repo, 'oyun');
  for (const dir of ['workspace/projeler/oyun', 'ui', 'oyun/Assets/Modeller', 'oyun/Blender', 'oyun/Assets/Prefabs']) await mkdir(path.join(repo, dir), { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Oyun', folder: 'projeler/oyun', steps: [], status: 'active', project: { path: game, kind: 'unity', version: '6000.0.1f1' } }] }));
  await writeFile(path.join(repo, 'workspace', 'konsept.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 4, 0, 0, 0, 4, 0, 8, 2, 0, 0, 0]));
  await writeFile(path.join(game, 'Blender', 'arachne.blend'), 'BLENDER-v402 içerik');
  await writeFile(path.join(game, 'Assets', 'Modeller', 'arachne.glb'), glb({ skin: true, missing: null }));
  await writeFile(path.join(game, 'Assets', 'Modeller', 'arachne.glb.meta'), 'fileFormatVersion: 2\nguid: 11111111111111111111111111111111\n');
  await writeFile(path.join(game, 'Assets', 'Prefabs', 'Arachne.prefab'), '--- !u!1001\n  m_Mesh: {fileID: 4300000, guid: 11111111111111111111111111111111, type: 3}\n  m_Script: {fileID: 11500000, guid: 22222222222222222222222222222222, type: 3}\n  m_Shader: {fileID: 46, guid: 0000000000000000f000000000000000, type: 0}\n');
  const service = await createService({ repo, uiDir: path.join(repo, 'ui') });
  const call = async (pathname, body, method = 'POST') => {
    const response = await fetch(service.origin + '/api' + pathname, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  };
  const base = '/projects/proje-oyun/assets';
  const list = async () => (await call(base, null, 'GET')).data.assets.find(item => item.id === 'arachne');
  try {
    const made = await call(base, { name: 'Arachne', kind: 'character', budget: { triangles: 20000, heightMin: 1.5, heightMax: 2.5, rig: true, nonsense: 5 } });
    assert.equal(made.status, 201); assert.equal(made.data.id, 'arachne'); assert.deepEqual(made.data.budget, { triangles: 20000, heightMin: 1.5, heightMax: 2.5, rig: true });

    const concept = await call(`${base}/arachne/versions`, { stage: 'concept', path: path.join(repo, 'workspace', 'konsept.png'), note: 'Onaylanan konsept', tool: ' fal.ai ', job: 'req-123', prompt: 'Örümcek kadın, sevimli' });
    assert.deepEqual([concept.data.tool, concept.data.job, concept.data.prompt], ['fal.ai', 'req-123', 'Örümcek kadın, sevimli'], 'where it came from is kept');
    assert.equal(concept.status, 201); assert.equal(concept.data.id, 'concept-1'); assert.deepEqual([concept.data.check.width, concept.data.check.height], [1024, 1024]);
    const source = await call(`${base}/arachne/versions`, { stage: 'source', path: 'Blender/arachne.blend', from: 'concept-1' });
    assert.equal(source.data.path, 'Blender/arachne.blend', 'Paths inside the project stay relative.'); assert.equal(source.data.check.valid, true);
    const exported = await call(`${base}/arachne/versions`, { stage: 'export', path: 'Assets/Modeller/arachne.glb', from: 'source-1' });
    assert.equal(exported.data.check.triangles, 12); assert.equal(exported.data.check.rig, true); assert.match(exported.data.sha256, /^[a-f0-9]{64}$/);
    const prefab = await call(`${base}/arachne/versions`, { stage: 'prefab', path: 'Assets/Prefabs/Arachne.prefab', from: 'export-1' });
    assert.equal(prefab.data.check.references, 2); assert.deepEqual(prefab.data.check.brokenReferences, ['22222222222222222222222222222222']);
    assert.equal((await call(`${base}/arachne/versions`, { stage: 'source', path: 'Blender/arachne.blend', from: 'export-1' })).status, 400, 'Links point to earlier stages only.');
    assert.equal((await call(`${base}/arachne/versions`, { stage: 'export', path: 'C:/Windows/win.ini' })).status, 400, 'Files outside the project and Workshop are refused.');
    assert.equal((await call(`${base}/arachne/versions`, { stage: 'export', path: 'Assets/yok.glb' })).status, 404);

    await call(`${base}/arachne/approve`, { stage: 'export', version: 'export-1' });
    await call(`${base}/arachne/in-game`, { version: 'prefab-1' });
    assert.equal((await call(`${base}/arachne/in-game`, { version: 'concept-1' })).status, 400);
    let asset = await list();
    assert.deepEqual(asset.status.export, { latest: 'export-1', approved: 'export-1', approvalValid: true, newerThanApproved: false });
    assert.equal(asset.inGameState, 'ok'); assert.equal(asset.noSource, false);
    assert.deepEqual(asset.versions.find(item => item.id === 'export-1').findings, [], 'Within the budget: 12 triangles, 2 m tall, rigged.');
    assert.match(asset.versions.find(item => item.id === 'prefab-1').findings.join(), /1 kopuk referans|1 broken/);

    // A new export is not approved by itself.
    await writeFile(path.join(game, 'Assets', 'Modeller', 'arachne_v2.glb'), glb({ skin: true, missing: null, scale: [1, 1.8, 1] }));
    await call(`${base}/arachne/versions`, { stage: 'export', path: 'Assets/Modeller/arachne_v2.glb', from: 'source-1' });
    asset = await list();
    assert.deepEqual(asset.status.export, { latest: 'export-2', approved: 'export-1', approvalValid: true, newerThanApproved: true });

    // Overwriting the approved file invalidates the approval and the in-game record follows its file.
    await writeFile(path.join(game, 'Assets', 'Modeller', 'arachne.glb'), glb({ skin: false, missing: null }));
    await utimes(path.join(game, 'Assets', 'Modeller', 'arachne.glb'), new Date(), new Date(Date.now() + 5000));
    asset = await list();
    assert.equal(asset.versions.find(item => item.id === 'export-1').state, 'changed');
    assert.equal(asset.status.export.approvalValid, false);
    assert.equal((await call(`${base}/arachne/approve`, { stage: 'export', version: 'export-1' })).status, 400, 'A changed file cannot be approved as that version.');

    // A missing file is a visible broken link; the register never deletes files.
    await rm(path.join(game, 'Assets', 'Prefabs', 'Arachne.prefab'));
    asset = await list();
    assert.equal(asset.versions.find(item => item.id === 'prefab-1').state, 'missing'); assert.equal(asset.inGameState, 'missing');
    await rm(path.join(game, 'Blender', 'arachne.blend'));
    assert.equal((await list()).noSource, true, 'An export without an editable source is flagged.');

    await call(`${base}/arachne/approve`, { stage: 'export', approved: false });
    assert.equal((await list()).status.export.approved, null);
    const stored = JSON.parse(await readFile(path.join(repo, 'workspace', 'projeler', 'oyun', 'varliklar.json'), 'utf8'));
    assert.equal(stored.assets[0].versions.length, 5); assert.equal(stored.assets[0].versions[0].state, undefined, 'Live state is not written to the register.');
  } finally { await service.close(); }
});
