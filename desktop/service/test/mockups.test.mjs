import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import os from 'node:os';
import path from 'node:path';
import { Mockups, mockupCategory, mockupLabel, pageTitle } from '../mockups.mjs';

const make = async () => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'mockups-'));
  const repo = path.join(base, 'repo');
  await mkdir(repo, { recursive: true });
  return { base, repo, mockups: await new Mockups({ repo, viewUrl: (root, relative) => `view:${root}|${relative}` }).init() };
};

test('names, categories and titles come from the file', () => {
  assert.equal(mockupLabel('anasayfa-kart-alternatifleri.html'), 'Anasayfa kart alternatifleri');
  assert.equal(mockupLabel('koleksiyon/index.html'), 'Koleksiyon');
  assert.equal(mockupCategory('anlat-oyun-ekrani.html'), 'anlat');
  assert.equal(mockupCategory('Rozet_Taso.html'), 'rozet');
  assert.equal(pageTitle('<html><head><title>Lider Tablosu &mdash; &amp; İsim</title>'), 'Lider Tablosu &mdash; & İsim');
  assert.equal(pageTitle('<p>no title</p>'), null);
});

test('a group lists its own mockups and, in place, those of a linked app folder', async () => {
  const { base, repo, mockups } = await make();
  try {
    const app = path.join(base, 'app');
    await mkdir(path.join(app, '.git'), { recursive: true });
    const docs = path.join(app, 'docs', 'ui-ornekleri');
    await mkdir(path.join(docs, 'muslimo'), { recursive: true });
    await mkdir(path.join(docs, 'koleksiyon'), { recursive: true });
    await writeFile(path.join(docs, 'anlat-oyun-ekrani.html'), '<title>Anlat — oyun</title><img src="../../assets/a.png">');
    await writeFile(path.join(docs, '_taslak.html'), '');
    await writeFile(path.join(docs, 'muslimo', 'robot.svg'), '<svg/>');
    await writeFile(path.join(docs, 'koleksiyon', 'index.html'), '<p>k</p>');

    await assert.rejects(mockups.create({ title: 'X', source: path.join(base, 'yok') }), /bulunamadı/);
    const created = await mockups.create({ title: 'Örnek Oyun', emoji: '🧒', project: 'proje-ornek-oyun', source: docs });
    assert.equal(created.id, 'ornek-oyun');
    await writeFile(path.join(repo, 'workspace', 'maketler', 'ornek-oyun', 'anlat-sonuc.html'), '<p>yerel</p>');

    const group = await mockups.get('ornek-oyun');
    assert.equal(group.project, 'proje-ornek-oyun');
    assert.equal(group.sourceFolder, docs);
    const byKey = Object.fromEntries(group.items.map(item => [item.key, item]));
    assert.deepEqual(Object.keys(byKey).sort(), ['@anlat-oyun-ekrani.html', '@koleksiyon/index.html', 'anlat-sonuc.html']);
    assert.equal(byKey['@anlat-oyun-ekrani.html'].title, 'Anlat — oyun');
    assert.equal(byKey['anlat-sonuc.html'].title, 'Anlat sonuc');
    // An app's mockups are served from its repository, so ../../assets links still resolve.
    assert.equal(byKey['@anlat-oyun-ekrani.html'].url, `view:${app}|docs/ui-ornekleri/anlat-oyun-ekrani.html`);
    assert.equal(byKey['anlat-sonuc.html'].url, `view:${repo}|workspace/maketler/ornek-oyun/anlat-sonuc.html`);
    assert.equal((await mockups.list()).groups[0].count, 3);

    // Removing moves the mockup to the trash folder with a note of where it was; a linked app's
    // mockup leaves the app folder too, but a folder mockup there takes only its page along.
    const trash = path.join(base, 'cop');
    const after = await mockups.remove('ornek-oyun', 'anlat-sonuc.html', trash);
    assert.equal(after.count, 2);
    const linked = await mockups.remove('ornek-oyun', '@anlat-oyun-ekrani.html', trash);
    assert.deepEqual(linked.items.map(item => item.key), ['@koleksiyon/index.html']);
    assert.deepEqual((await readdir(docs)).sort(), ['_taslak.html', 'koleksiyon', 'muslimo']);
    await mockups.remove('ornek-oyun', '@koleksiyon/index.html', trash);
    assert.deepEqual(await readdir(path.join(docs, 'koleksiyon')), []);
    const moved = (await readdir(trash)).sort();
    assert.equal(moved.length, 6, moved.join());
    assert.ok(moved.some(name => /^ornek-oyun-.*-anlat-oyun-ekrani\.html$/.test(name)), moved.join());
    assert.ok(moved.some(name => /^ornek-oyun-.*-koleksiyon-index\.html$/.test(name)), moved.join());
    const note = JSON.parse(await readFile(path.join(trash, moved.find(name => /anlat-oyun-ekrani\.html\.json$/.test(name))), 'utf8'));
    assert.equal(note.from, path.join(docs, 'anlat-oyun-ekrani.html'));

    const unlinked = await mockups.update('ornek-oyun', { source: null, project: null, title: 'ÖO' });
    assert.deepEqual([unlinked.title, unlinked.project, unlinked.source, unlinked.count], ['ÖO', null, null, 0]);
    await assert.rejects(mockups.get('../x'), /Bilinmeyen/);
  } finally { mockups.close(); }
});

test('a dropped file lands in the group folder; settings files and odd names are refused', async () => {
  const { repo, mockups } = await make();
  try {
    await mockups.create({ title: 'Atölye' });
    assert.deepEqual(await mockups.upload('atolye', 'tema-dili.html', Readable.from(['<title>Tema</title>'])), { file: 'tema-dili.html', size: 19 });
    await assert.rejects(mockups.upload('atolye', 'maket.json', Readable.from(['{}'])));
    await assert.rejects(mockups.upload('atolye', 'virus.exe', Readable.from(['x'])));
    assert.deepEqual((await readdir(path.join(repo, 'workspace', 'maketler', 'atolye'))).sort(), ['maket.json', 'tema-dili.html']);
    assert.equal((await mockups.get('atolye')).items[0].title, 'Tema');
  } finally { mockups.close(); }
});

test('a mockup an AI saves is reported once for its group, also from a linked app folder', async () => {
  const { base, repo, mockups } = await make();
  try {
    const app = path.join(base, 'app-docs');
    await mkdir(app, { recursive: true });
    await mockups.create({ title: 'Uygulama', source: app });
    const events = [];
    mockups.on('changed', event => events.push(event));
    const files = () => events.filter(event => event.id === 'uygulama').flatMap(event => event.files);
    // macOS starts a watcher a moment late and misses what is written before (more so under a full
    // test run): write a probe into both folders until both are heard, then the files themselves.
    const until = async (done, ms = 10000) => { for (const end = Date.now() + ms; !done() && Date.now() < end;) await new Promise(resolve => setTimeout(resolve, 100)); };
    for (const end = Date.now() + 10000; !(files().includes('deneme.html') && files().includes('@deneme.html')) && Date.now() < end;) {
      await writeFile(path.join(repo, 'workspace', 'maketler', 'uygulama', 'deneme.html'), String(Date.now()));
      await writeFile(path.join(app, 'deneme.html'), String(Date.now()));
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    await until(() => !mockups.pending.size);
    events.length = 0;
    await writeFile(path.join(repo, 'workspace', 'maketler', 'uygulama', 'yeni.html'), '<p>1</p>');
    await writeFile(path.join(app, 'anasayfa.html'), '<p>2</p>');
    await until(() => files().includes('yeni.html') && files().includes('@anasayfa.html'));
    assert.ok(files().includes('yeni.html'), JSON.stringify(events));
    assert.ok(files().includes('@anasayfa.html'), JSON.stringify(events));
  } finally { mockups.close(); }
});

test('a mockup is shared as one HTML file with its pictures, fonts and scripts inside', async () => {
  const { base, repo, mockups } = await make();
  try {
    const app = path.join(base, 'app');
    const docs = path.join(app, 'docs', 'ui');
    await mkdir(path.join(app, '.git'), { recursive: true });
    await mkdir(path.join(app, 'assets', 'avatars'), { recursive: true });
    await mkdir(path.join(docs, 'rozet'), { recursive: true });
    await writeFile(path.join(app, 'assets', 'logo.png'), 'LOGO');
    await writeFile(path.join(app, 'assets', 'avatars', 'ali.webp'), 'ALI');
    await writeFile(path.join(app, 'assets', 'font.woff2'), 'FONT');
    await writeFile(path.join(app, '.env'), 'SECRET=1');
    await writeFile(path.join(docs, 'rozet', 'taso.js'), 'window.taso = "</script>";');
    await writeFile(path.join(docs, 'rozet-maketi.html'), [
      '<!doctype html><html><head><title>Rozet</title><style>@font-face{src:url(../../assets/font.woff2)}</style>',
      '<script src="rozet/taso.js"></script></head><body><img src="../../assets/logo.png">',
      '<script>const SRC = id => `../../assets/avatars/${id}.webp`; fetch("../../.env");</script></body></html>',
    ].join(''));
    await mockups.create({ title: 'Uygulama', source: docs });

    const out = path.join(base, 'indirilenler');
    const shared = await mockups.share('uygulama', '@rozet-maketi.html', out);
    assert.equal(shared.path, path.join(out, 'rozet-maketi.html'));
    assert.deepEqual(shared.missing, []);
    const html = await readFile(shared.path, 'utf8');
    assert.ok(html.startsWith('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport"'), html.slice(0, 120));
    assert.ok(html.includes(`<img src="data:image/png;base64,${Buffer.from('LOGO').toString('base64')}">`));
    assert.ok(html.includes(`url("data:font/woff2;base64,${Buffer.from('FONT').toString('base64')}")`));
    assert.ok(html.includes('"assets/avatars/ali.webp":"data:image/webp;base64,'), 'a folder a script picks from travels inside');
    assert.ok(html.includes('<script>window.taso = "<\\/script>";</script>') && !html.includes('src="rozet/taso.js"'));
    assert.ok(!html.includes(Buffer.from('SECRET=1').toString('base64')), 'private files stay out');
    assert.equal((await mockups.share('uygulama', '@rozet-maketi.html', out)).path, path.join(out, 'rozet-maketi-2.html'));
    await assert.rejects(mockups.share('uygulama', '@yok.html', out), /Bilinmeyen maket/);
  } finally { mockups.close(); }
});

test('written files lead to the mockups they belong to, in the group and in a linked app folder', async () => {
  const { base, repo, mockups } = await make();
  try {
    const docs = path.join(base, 'app', 'docs');
    await mkdir(path.join(docs, 'koleksiyon'), { recursive: true });
    await writeFile(path.join(docs, 'koleksiyon', 'index.html'), '<title>Koleksiyon</title>');
    await writeFile(path.join(docs, 'koleksiyon', 'app.js'), '');
    const group = await mockups.create({ title: 'Oyun', source: docs });
    await writeFile(path.join(group.folder, 'anasayfa-menu.html'), '<title>Ana menü</title>');
    const found = await mockups.locate([path.join(group.folder, 'anasayfa-menu.html'), path.join(docs, 'koleksiyon', 'app.js'), path.join(repo, 'README.md'), 'relative.html']);
    assert.deepEqual(found.map(item => [item.group, item.key, item.title, item.groupTitle]).sort(), [['oyun', '@koleksiyon/index.html', 'Koleksiyon', 'Oyun'], ['oyun', 'anasayfa-menu.html', 'Ana menü', 'Oyun']]);
    assert.deepEqual(await mockups.locate([path.join(repo, 'src', 'a.html')]), []);
  } finally { mockups.close(); }
});
