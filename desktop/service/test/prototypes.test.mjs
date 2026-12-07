import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import os from 'node:os';
import path from 'node:path';
import { Prototypes, buildLabel, planSummary, prototypePrompt, prototypeSlug } from '../prototypes.mjs';

const make = async () => {
  const repo = await mkdtemp(path.join(os.tmpdir(), 'prototypes-'));
  return { repo, prototypes: await new Prototypes({ repo }).init() };
};

test('a new prototype gets a folder, a plan template and a unique id', async () => {
  const { repo, prototypes } = await make();
  try {
    const a = await prototypes.create({ title: '  Müslimo   Koşu ', emoji: '🏃' });
    const b = await prototypes.create({ title: 'Müslimo Koşu' });
    assert.equal(a.id, 'muslimo-kosu'); assert.equal(b.id, 'muslimo-kosu-2');
    assert.equal(a.title, 'Müslimo Koşu'); assert.equal(a.emoji, '🏃'); assert.equal(b.emoji, '🧪');
    assert.match(await readFile(path.join(repo, 'workspace', 'prototipler', 'muslimo-kosu', 'plan.md'), 'utf8'), /^# Müslimo Koşu\n\n## Fikir/);
    assert.deepEqual(a.builds, []);
    await assert.rejects(prototypes.create({ title: '  ' }));
    const { items } = await prototypes.list();
    assert.deepEqual(items.map(item => item.id).sort(), ['muslimo-kosu', 'muslimo-kosu-2']);
    assert.equal(items[0].plan, undefined, 'the list leaves plans out');
  } finally { prototypes.close(); }
});

test('builds are the HTML files and folder index pages, the main one first, with labels', async () => {
  const { repo, prototypes } = await make();
  try {
    const { id } = await prototypes.create({ title: 'Deneme' });
    const folder = path.join(repo, 'workspace', 'prototipler', id);
    await writeFile(path.join(folder, 'muslimo-demo-3d.html'), '<p>3d</p>');
    await writeFile(path.join(folder, 'index.html'), '<p>ana</p>');
    await writeFile(path.join(folder, 'notlar.txt'), 'x');
    await mkdir(path.join(folder, 'v2')); await writeFile(path.join(folder, 'v2', 'index.html'), '<p>v2</p>');
    await mkdir(path.join(folder, 'node_modules')); await writeFile(path.join(folder, 'node_modules', 'index.html'), '');
    let item = await prototypes.get(id);
    assert.deepEqual(item.builds.map(build => build.file), ['index.html', 'muslimo-demo-3d.html', 'v2/index.html']);
    assert.deepEqual(item.builds.map(build => build.label), ['Ana sürüm', 'Muslimo demo 3d', 'V2']);
    item = await prototypes.update(id, { main: 'muslimo-demo-3d.html', labels: { 'muslimo-demo-3d.html': '3D' }, title: 'Yeni ad' });
    assert.equal(item.builds[0].file, 'muslimo-demo-3d.html'); assert.equal(item.builds[0].label, '3D'); assert.equal(item.title, 'Yeni ad');
  } finally { prototypes.close(); }
});

test('a prototype can belong to a project card, and be taken out of it again', async () => {
  const { repo, prototypes } = await make();
  try {
    const free = await prototypes.create({ title: 'Serbest' });
    const linked = await prototypes.create({ title: 'Bağlı', project: 'proje-ornek-deneme' });
    assert.equal(free.project, null); assert.equal(linked.project, 'proje-ornek-deneme');
    const file = path.join(repo, 'workspace', 'prototipler', linked.id, 'prototip.json');
    assert.equal(JSON.parse(await readFile(file, 'utf8')).project, 'proje-ornek-deneme');
    assert.equal((await prototypes.update(free.id, { project: 'proje-atolye' })).project, 'proje-atolye');
    await assert.rejects(prototypes.update(free.id, { project: '../disari' }), /Bilinmeyen proje/);
    const { items } = await prototypes.list();
    assert.deepEqual(items.map(item => [item.id, item.project]).sort(), [['bagli', 'proje-ornek-deneme'], ['serbest', 'proje-atolye']]);
    assert.equal((await prototypes.update(linked.id, { project: null })).project, null);
    assert.equal('project' in JSON.parse(await readFile(file, 'utf8')), false, 'unlinking drops the field');
    assert.equal((await prototypes.update(free.id, { title: 'Yeni ad' })).project, 'proje-atolye', 'other edits keep the project');
  } finally { prototypes.close(); }
});

test('plans save, uploads stay inside the folder, deletes go to the trash', async () => {
  const { repo, prototypes } = await make();
  try {
    const { id } = await prototypes.create({ title: 'Zıpla' });
    await prototypes.savePlan(id, '# Zıpla\r\n\r\n## Fikir\r\nTek tuşla zıpla.\r\n');
    assert.equal((await prototypes.get(id)).summary, 'Tek tuşla zıpla.');
    await assert.rejects(prototypes.savePlan(id, 'x'.repeat(201 * 1024)));
    const uploaded = await prototypes.upload(id, '..\\..\\oyun.html', Readable.from([Buffer.from('<p>oyun</p>')]));
    assert.equal(uploaded.file, 'oyun.html');
    await assert.rejects(prototypes.upload(id, 'plan.md', Readable.from([Buffer.from('x')])));
    await assert.rejects(prototypes.upload(id, 'virus.exe', Readable.from([Buffer.from('x')])));
    assert.deepEqual((await prototypes.get(id)).builds.map(build => build.file), ['oyun.html']);
    const trash = path.join(repo, '.atolye-durum', 'prototip-cop');
    assert.deepEqual((await prototypes.remove(id, 'oyun.html', trash)).builds, []);
    await prototypes.remove(id, null, trash);
    assert.equal((await readdir(trash)).length, 2);
    await assert.rejects(prototypes.get(id), /artık yok/);
    await assert.rejects(prototypes.get('../disari'), /Bilinmeyen/);
  } finally { prototypes.close(); }
});

test('a rewritten build is reported once per prototype', async () => {
  const { repo, prototypes } = await make();
  try {
    const { id } = await prototypes.create({ title: 'İzle' });
    await new Promise(resolve => setTimeout(resolve, 500));
    const changed = new Promise(resolve => prototypes.once('changed', resolve));
    await writeFile(path.join(repo, 'workspace', 'prototipler', id, 'index.html'), '<p>1</p>');
    await writeFile(path.join(repo, 'workspace', 'prototipler', id, 'index.html'), '<p>2</p>');
    const event = await changed;
    assert.equal(event.id, id);
    assert.deepEqual(event.files, ['index.html']);
  } finally { prototypes.close(); }
});

test('helpers: slugs, labels, plan summary and the agent prompt', () => {
  assert.equal(prototypeSlug('Işık Avcısı!'), 'isik-avcisi');
  assert.equal(buildLabel('index.html'), 'Ana sürüm');
  assert.equal(buildLabel('oyun_v2.html'), 'Oyun v2');
  assert.equal(planSummary('# A\n\n## Fikir\nOyun tek cümlede ne?\n'), '');
  assert.equal(planSummary('# A\n\n## Fikir\n\n## Çekirdek döngü\n'), '');
  const prompt = prototypePrompt({ title: 'Zıpla', folder: 'C:\\x\\zipla', plan: '# Zıpla\n' });
  assert.match(prompt, /Klasör: C:\\x\\zipla/);
  assert.match(prompt, /index\.html/);
  assert.match(prompt, /--- plan\.md ---\n# Zıpla/);
});

test('a build is shared as one HTML file with the files it loads inside', async () => {
  const { repo, prototypes } = await make();
  try {
    const { id } = await prototypes.create({ title: 'Müslimo Koşu' });
    const folder = path.join(repo, 'workspace', 'prototipler', id);
    await mkdir(path.join(folder, 'img'), { recursive: true });
    await writeFile(path.join(folder, 'img', 'araba.svg'), '<svg/>');
    await writeFile(path.join(folder, 'oyun.js'), 'const ARABA = "img/araba.svg";');
    await writeFile(path.join(folder, 'index.html'), '<html><head><script src="oyun.js"></script></head><body></body></html>');
    const out = path.join(repo, 'indirilenler');
    const shared = await prototypes.share(id, null, out);
    assert.equal(shared.path, path.join(out, 'muslimo-kosu.html'));
    const html = await readFile(shared.path, 'utf8');
    assert.ok(html.includes('<script>const ARABA = "img/araba.svg";</script>'));
    assert.ok(html.includes(`"workspace/prototipler/${id}/img/araba.svg":"data:image/svg+xml;base64,`));
    const empty = await prototypes.create({ title: 'Boş' });
    await assert.rejects(prototypes.share(empty.id, null, out), /henüz bir sürümü yok/);
  } finally { prototypes.close(); }
});
