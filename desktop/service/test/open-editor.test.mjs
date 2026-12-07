import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openInEditor } from '../open-editor.mjs';

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'atolye-open-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const calls = [];
  const launch = async (file, args) => { calls.push({ file, args }); };
  const options = { editor: async () => ({ file: 'Code.exe', name: 'VS Code' }), blender: async () => 'Blender.exe' };
  const make = async name => { const file = path.join(root, name); await writeFile(file, 'fixture'); return file; };
  return { root, calls, launch, options, make };
}

test('Blender files and backups open in Blender with the complete Unicode path, never Code', async t => {
  const f = await fixture(t);
  f.options.editor = async () => { throw new Error('Must not search for a code editor'); };
  for (const name of ['Çocuk modeli.blend', 'Yedek.BLEND1', 'Karakter.blend2']) {
    const file = await f.make(name);
    assert.deepEqual(await openInEditor(file, 42, f.launch, f.options), { opened: 'Blender' });
    assert.deepEqual(f.calls.at(-1), { file: 'Blender.exe', args: [file] });
  }
});

test('media, documents, models, unknown files and folders use Windows, even with a line number', async t => {
  const f = await fixture(t);
  f.options.editor = async () => { throw new Error('Must not search for a code editor'); };
  for (const name of ['resim.png', 'çizim.svg', 'ses.wav', 'video.mp4', 'rapor.pdf', 'belge.docx', 'tablo.xlsx', 'model.fbx', 'model.glb', 'model.obj', 'sahne.unity', 'çizim.psd', 'arşiv.zip', 'bilinmeyen.xyz']) {
    const file = await f.make(name);
    await openInEditor(file, 12, f.launch, f.options);
    assert.deepEqual(f.calls.at(-1), { file: 'explorer.exe', args: [file] });
  }
  const folder = path.join(f.root, 'Assets'); await mkdir(folder);
  await openInEditor(folder, null, f.launch, f.options);
  assert.deepEqual(f.calls.at(-1), { file: 'explorer.exe', args: [folder] });
});

test('source files keep editor line navigation; a missing editor uses Windows', async t => {
  const f = await fixture(t);
  for (const name of ['Hero.cs', 'ayar.json', 'betik.py', 'notlar.md', '.env.local']) {
    const file = await f.make(name);
    assert.deepEqual(await openInEditor(file, 42, f.launch, f.options), { opened: 'VS Code' });
    assert.deepEqual(f.calls.at(-1), { file: 'Code.exe', args: ['-g', `${file}:42`] });
  }
  const file = await f.make('diger.ts');
  await openInEditor(file, -3, f.launch, f.options);
  assert.deepEqual(f.calls.at(-1).args, [file]);
  f.options.editor = async () => null;
  await openInEditor(file, 1, f.launch, f.options);
  assert.deepEqual(f.calls.at(-1), { file: 'explorer.exe', args: [file] });
});

test('missing Blender uses the file association; invalid targets and launch failures surface', async t => {
  const f = await fixture(t);
  const file = await f.make('model.blend');
  f.options.blender = async () => null;
  await openInEditor(file, null, f.launch, f.options);
  assert.deepEqual(f.calls.at(-1), { file: 'explorer.exe', args: [file] });
  await assert.rejects(openInEditor('', null, f.launch, f.options));
  await assert.rejects(openInEditor(path.join(f.root, 'missing.blend'), null, f.launch, f.options), { code: 'ENOENT' });
  await assert.rejects(openInEditor(file, null, async () => { throw new Error('Launch failed'); }, f.options), /Launch failed/);
});
