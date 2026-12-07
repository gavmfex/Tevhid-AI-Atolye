import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Plans } from '../plans.mjs';
import { AssetPages } from '../asset-pages.mjs';
import { Assets } from '../assets.mjs';
import { Sessions } from '../sessions.mjs';

// Data-loss guards found in the 2026-11-25 review (G1–G5): concurrent saves, shared files, unreadable lists, moves cut short.

const exists = file => access(file).then(() => true, () => false);
const temp = prefix => mkdtemp(path.join(os.tmpdir(), prefix));

test('G1 · two saves of one plan rev: one is kept, the other is refused instead of both "succeeding"', async () => {
  const repo = await temp('plan-yaris-');
  try {
    const plans = new Plans({ repo });
    await mkdir(plans.root, { recursive: true });
    const doc = await plans.create({ title: 'Oyun' });
    const one = structuredClone(doc.plan); one.summary = 'birinci pencere';
    const two = structuredClone(doc.plan); two.summary = 'ikinci pencere';
    const results = await Promise.allSettled([plans.save(doc.id, { plan: one, rev: doc.rev }), plans.save(doc.id, { plan: two, rev: doc.rev })]);
    const kept = results.filter(item => item.status === 'fulfilled');
    assert.equal(kept.length, 1, 'only one save of the same rev goes through');
    assert.equal(results.find(item => item.status === 'rejected').reason.status, 409);
    const after = await plans.read(doc.id);
    assert.equal(after.rev, kept[0].value.rev, 'the rev read belongs to the content read');
    assert.equal(after.plan.summary, results[0].status === 'fulfilled' ? 'birinci pencere' : 'ikinci pencere');
  } finally { await rm(repo, { recursive: true, force: true }); }
});

async function project() {
  const repo = await temp('varlik-veri-');
  const folder = path.join(repo, 'workspace', 'projeler', 'oyun');
  const entity = { id: 'proje-oyun', title: 'Oyun', folder: 'projeler/oyun', project: { path: repo } };
  const projects = { card: async () => entity };
  const pages = new AssetPages({ repo, projects, workspace: { registry: async () => ({ entities: [] }) }, trash: path.join(repo, 'cop') });
  return { repo, folder, pages, assets: new Assets({ repo, projects }), done: () => rm(repo, { recursive: true, force: true }) };
}

test('G2 · deleting a page folder under a shared parent moves only that page’s own folder', async () => {
  const { repo, folder, pages, done } = await project();
  try {
    for (const name of ['mescit', 'okul', 'ortak']) { await mkdir(path.join(folder, 'binalar', name), { recursive: true }); await writeFile(path.join(folder, 'binalar', name, 'index.html'), `<title>${name}</title>`); }
    await writeFile(path.join(folder, 'binalar', 'ortak', 'alt.html'), '<title>alt</title>');
    await pages.save('proje-oyun', { title: 'Mescit', page: 'binalar/mescit/index.html' });
    await pages.save('proje-oyun', { title: 'Okul', page: 'binalar/okul/index.html' });
    const list = await pages.remove('proje-oyun', 'binalar', { files: true });
    assert.deepEqual(list.pages.filter(page => !page.found).map(page => page.title), ['Okul']);
    assert.equal(await exists(path.join(folder, 'binalar', 'mescit')), false, 'the removed page’s folder went to the bin');
    assert.ok(await exists(path.join(folder, 'binalar', 'okul', 'index.html')), 'the sister page keeps its files');
    const bin = await readdir(path.join(repo, 'cop'));
    assert.ok(bin.some(name => name.endsWith('-binalar-mescit')) && bin.some(name => name.endsWith('-binalar-mescit.json')));
    // Two pages in one folder: the folder is not taken from under the other one.
    await pages.save('proje-oyun', { title: 'Ortak', page: 'binalar/ortak/index.html' });
    const other = await pages.save('proje-oyun', { title: 'Alt', page: 'binalar/ortak/alt.html' });
    const shared = other.pages.find(page => page.title === 'Ortak');
    await assert.rejects(pages.remove('proje-oyun', shared.id, { files: true }), error => error.status === 409 && /Alt/.test(error.message));
    assert.ok(await exists(path.join(folder, 'binalar', 'ortak', 'alt.html')));
  } finally { await done(); }
});

test('G3 · a register change and a page change on varliklar.json at the same time both stay', async () => {
  const { folder, pages, assets, done } = await project();
  try {
    await mkdir(path.join(folder, 'rozetler'), { recursive: true });
    await writeFile(path.join(folder, 'rozetler', 'index.html'), '<title>Rozetler</title>');
    await assets.create('proje-oyun', { name: 'Cami' });
    // The register change holds the file while a page is saved: without one queue the page save lands in
    // between and the register's write (from what it read before) takes it back.
    let release; const gate = new Promise(resolve => { release = resolve; });
    const slow = assets.change('proje-oyun', async register => { await gate; register.assets[0].name = 'Büyük Cami'; });
    await new Promise(resolve => setTimeout(resolve, 20));
    const page = pages.save('proje-oyun', { title: 'Rozetlerim', page: 'rozetler/index.html' });
    await new Promise(resolve => setTimeout(resolve, 20));
    release();
    await Promise.all([slow, page]);
    const saved = JSON.parse(await readFile(path.join(folder, 'varliklar.json'), 'utf8'));
    assert.equal(saved.assets[0].name, 'Büyük Cami');
    assert.ok(saved.pages.some(item => item.title === 'Rozetlerim'));
    // An unreadable file is left alone, not replaced by an empty register.
    await writeFile(path.join(folder, 'varliklar.json'), '{ bozuk');
    await assert.rejects(assets.create('proje-oyun', { name: 'Okul' }));
    await assert.rejects(pages.save('proje-oyun', { title: 'Yeni', page: 'rozetler/index.html' }));
    assert.equal(await readFile(path.join(folder, 'varliklar.json'), 'utf8'), '{ bozuk');
  } finally { await done(); }
});

const chat = (sessions, id, repo) => sessions.items.set(id, sessions.make({ id, name: `Sohbet ${id}`, agent: 'claude', view: 'gui', cwd: repo, open: false, createdAt: new Date().toISOString() }));

test('G4 · an unreadable chat list is kept aside, never replaced by an empty one; odd entries do not stop start-up', async () => {
  const repo = await temp('oturum-dizini-');
  const stateDir = path.join(repo, 'state');
  try {
    await mkdir(stateDir, { recursive: true });
    await writeFile(path.join(stateDir, 'sessions.json'), '[{"id":"a1","name":"Eski sohbet"');
    const sessions = new Sessions(repo, stateDir);
    const errors = []; sessions.on('service-error', error => errors.push(error.message));
    await sessions.init();
    chat(sessions, 'b1', repo);
    await sessions.persist();
    await sessions.close();
    const backups = (await readdir(stateDir)).filter(name => name.startsWith('sessions-bozuk-'));
    assert.equal(backups.length, 1);
    assert.equal(await readFile(path.join(stateDir, backups[0]), 'utf8'), '[{"id":"a1","name":"Eski sohbet"', 'the only copy of the old list survives');
    assert.match(errors[0], /sessions\.json/);
    for (const value of ['null', '{"id":"x"}', '[null, 3, {"name":"kimliksiz"}, {"id":"c1","agent":"claude","view":"gui","cwd":"."}]']) {
      await writeFile(path.join(stateDir, 'sessions.json'), value);
      const again = new Sessions(repo, stateDir);
      again.on('service-error', () => {});
      await again.init();
      assert.deepEqual(again.list().map(item => item.id), value.includes('c1') ? ['c1'] : []);
      await again.close();
    }
  } finally { await rm(repo, { recursive: true, force: true }); }
});

test('G5 · a chat moving to or from the trash is never in neither list when the service stops between writes', async () => {
  const repo = await temp('cop-tasima-');
  const stateDir = path.join(repo, 'state');
  try {
    const sessions = await new Sessions(repo, stateDir).init();
    chat(sessions, 'c1', repo); chat(sessions, 'c2', repo);
    await sessions.persist();
    const real = sessions.saveFile;
    // The service stops right after its first write.
    const stopAfterFirst = () => { let writes = 0; sessions.saveFile = async (file, value) => { if (writes++ >= 1) throw new Error('durdu'); return real(file, value); }; };
    const onDisk = async () => {
      const reloaded = await new Sessions(repo, stateDir).init();
      const found = { list: reloaded.list().map(item => item.id), trash: reloaded.trashList().map(item => item.id) };
      await reloaded.close();
      return found;
    };
    stopAfterFirst();
    await sessions.delete('c1').catch(() => {});
    let found = await onDisk();
    assert.ok(found.list.includes('c1') || found.trash.includes('c1'), 'the deleted chat is still somewhere');
    sessions.saveFile = real; await sessions.persist();
    found = await onDisk();
    assert.deepEqual([found.list, found.trash], [['c2'], ['c1']]);
    stopAfterFirst();
    await sessions.restoreTrash(['c1']).catch(() => {});
    found = await onDisk();
    assert.ok(found.list.includes('c1') || found.trash.includes('c1'), 'the restored chat is still somewhere');
    sessions.saveFile = real; await sessions.persist();
    found = await onDisk();
    assert.deepEqual([found.list.sort(), found.trash], [['c1', 'c2'], []]);
    await sessions.close();
  } finally { await rm(repo, { recursive: true, force: true }); }
});
