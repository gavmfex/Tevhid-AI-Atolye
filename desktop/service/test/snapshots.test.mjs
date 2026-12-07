import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Snapshots, KEEP_TURNS } from '../snapshots.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const folder = async () => { await mkdir(path.join(root, '.cache'), { recursive: true }); return mkdtemp(path.join(root, '.cache', 'snap-test-')); };
const exists = file => stat(file).then(() => true, () => false);

async function setup() {
  const dir = await folder();
  const project = path.join(dir, 'Örnek Oyun');
  await mkdir(path.join(project, 'Assets', 'Scripts'), { recursive: true });
  await mkdir(path.join(project, 'Library'), { recursive: true });
  await writeFile(path.join(project, 'Assets', 'Scripts', 'Player.cs'), 'class Player {}\n');
  await writeFile(path.join(project, 'Assets', 'Scripts', 'Old.cs'), 'class Old {}\n');
  await writeFile(path.join(project, 'Library', 'cache.bin'), 'generated');
  const snapshots = new Snapshots({ stateDir: path.join(dir, 'state'), projects: async () => [{ id: 'proje-tevhid', path: project, title: 'Örnek Oyun' }], home: path.join(dir, 'home') });
  return { dir, project, snapshots };
}

test('a turn is recorded and undone file by file, and the undo can be reversed', async () => {
  const { project, snapshots } = await setup();
  const session = { id: 's1', agent: 'claude', name: 'Kod', cwd: path.join(project, 'Assets'), status: 'running' };
  await snapshots.sessionSeen(session);
  await snapshots.turnStarted(session);
  await writeFile(path.join(project, 'Assets', 'Scripts', 'Player.cs'), 'class Player { int hp; }\n');
  await rm(path.join(project, 'Assets', 'Scripts', 'Old.cs'));
  await mkdir(path.join(project, 'Assets', 'Enemies'));
  await writeFile(path.join(project, 'Assets', 'Enemies', 'Enemy.cs'), 'class Enemy {}\n');
  await writeFile(path.join(project, 'Library', 'cache.bin'), 'regenerated');
  const entry = await snapshots.turnEnded(session);
  assert.ok(entry);
  assert.deepEqual(entry.files.map(file => `${file.status} ${file.path}`).sort(), ['A Assets/Enemies/Enemy.cs', 'D Assets/Scripts/Old.cs', 'M Assets/Scripts/Player.cs']);

  const listed = await snapshots.list(session);
  assert.equal(listed.project.title, 'Örnek Oyun');
  assert.deepEqual(listed.entries[0].counts, { added: 1, modified: 1, deleted: 1 });

  // You edit another file by hand after the turn; the undo must keep it.
  await writeFile(path.join(project, 'Assets', 'Notes.txt'), 'mine\n');
  const preview = await snapshots.undo(session, entry.id, { dryRun: true });
  assert.deepEqual(preview, { files: 3, skipped: [] });
  const undone = await snapshots.undo(session, entry.id);
  assert.deepEqual(undone, { restored: 2, deleted: 1, skipped: [] });
  assert.equal(await readFile(path.join(project, 'Assets', 'Scripts', 'Player.cs'), 'utf8'), 'class Player {}\n');
  assert.equal(await readFile(path.join(project, 'Assets', 'Scripts', 'Old.cs'), 'utf8'), 'class Old {}\n');
  assert.equal(await exists(path.join(project, 'Assets', 'Enemies')), false, 'the empty folder goes too, so Unity makes no new .meta');
  assert.equal(await readFile(path.join(project, 'Assets', 'Notes.txt'), 'utf8'), 'mine\n');
  assert.equal(await readFile(path.join(project, 'Library', 'cache.bin'), 'utf8'), 'regenerated');
  await assert.rejects(snapshots.undo(session, entry.id), /already undone|zaten geri/);

  const redone = await snapshots.redo(session, entry.id);
  assert.deepEqual(redone, { restored: 2, deleted: 1, skipped: [] });
  assert.equal(await readFile(path.join(project, 'Assets', 'Scripts', 'Player.cs'), 'utf8'), 'class Player { int hp; }\n');
  assert.equal(await exists(path.join(project, 'Assets', 'Scripts', 'Old.cs')), false);
  assert.equal(await readFile(path.join(project, 'Assets', 'Enemies', 'Enemy.cs'), 'utf8'), 'class Enemy {}\n');
});

test('a file changed again after the turn is left alone and reported', async () => {
  const { project, snapshots } = await setup();
  const session = { id: 's2', agent: 'codex', cwd: project, status: 'running' };
  await snapshots.turnStarted(session);
  await writeFile(path.join(project, 'Assets', 'Scripts', 'Player.cs'), 'agent\n');
  await writeFile(path.join(project, 'Assets', 'Scripts', 'Old.cs'), 'agent old\n');
  const entry = await snapshots.turnEnded(session);
  await writeFile(path.join(project, 'Assets', 'Scripts', 'Player.cs'), 'you, later\n');
  const result = await snapshots.undo(session, entry.id);
  assert.deepEqual(result.skipped, ['Assets/Scripts/Player.cs']);
  assert.equal(await readFile(path.join(project, 'Assets', 'Scripts', 'Player.cs'), 'utf8'), 'you, later\n');
  assert.equal(await readFile(path.join(project, 'Assets', 'Scripts', 'Old.cs'), 'utf8'), 'class Old {}\n');
});

test('turns without file changes, chats outside projects and broad folders record nothing', async () => {
  const { dir, project, snapshots } = await setup();
  const session = { id: 's3', agent: 'claude', cwd: project, status: 'running' };
  await snapshots.turnStarted(session);
  assert.equal(await snapshots.turnEnded(session), null);
  const outside = { id: 's4', agent: 'claude', cwd: dir, status: 'running' };
  await snapshots.turnStarted(outside);
  assert.equal(await snapshots.turnEnded(outside), null);
  assert.deepEqual(await snapshots.list(outside), { project: null, entries: [] });
  const home = new Snapshots({ stateDir: path.join(dir, 'state2'), projects: async () => [{ id: 'proje-home', path: dir }], home: dir });
  assert.equal(await home.projectFor(path.join(dir, 'x')), null);
});

test('a turn whose start was missed uses the last checkpoint and is marked approximate', async () => {
  const { project, snapshots } = await setup();
  const session = { id: 's5', agent: 'claude', cwd: project, status: 'running' };
  await snapshots.sessionSeen(session);
  await writeFile(path.join(project, 'Assets', 'New.cs'), 'x\n');
  const entry = await snapshots.turnEnded(session);
  assert.equal(entry.approximate, true);
  assert.deepEqual(entry.files, [{ status: 'A', path: 'Assets/New.cs' }]);
});

test('two chats working in one project at the same time are flagged', async () => {
  const { project, snapshots } = await setup();
  const a = { id: 'a', agent: 'claude', cwd: project, status: 'running' }, b = { id: 'b', agent: 'codex', cwd: project, status: 'running' };
  await snapshots.turnStarted(a);
  await snapshots.turnStarted(b);
  await writeFile(path.join(project, 'Assets', 'A.cs'), 'a\n');
  const entry = await snapshots.turnEnded(a);
  assert.deepEqual(entry.overlap, ['b']);
  assert.equal((await snapshots.list(a)).entries[0].overlap, true);
});

test('only the latest turns of a chat are kept', async () => {
  const { project, snapshots } = await setup();
  const session = { id: 's6', agent: 'claude', cwd: project, status: 'running' };
  const { store } = await snapshots.storeFor(session);
  await store.init();
  const old = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000).toISOString();
  store.data.entries = Array.from({ length: KEEP_TURNS + 3 }, (_, index) => ({ id: `e${index}`, sessionId: 's6', endedAt: index === 0 ? old : new Date(Date.now() - (KEEP_TURNS + 3 - index) * 1000).toISOString(), files: [], overlap: [] }));
  const dropped = await store.run(() => store.prune());
  assert.equal(dropped, 3);
  assert.equal(store.data.entries.length, KEEP_TURNS);
  assert.equal(store.data.entries[0].id, 'e3');
});

// PNG-like bytes with a NUL, so git treats them as binary like a real image.
const png = color => Buffer.concat([Buffer.from('89504e470d0a1a0a00', 'hex'), Buffer.from(color)]);

async function twoTurns() {
  const setupResult = await setup();
  const { project, snapshots } = setupResult;
  const session = { id: 'c1', agent: 'claude', name: 'Kod', cwd: project, status: 'running' };
  await writeFile(path.join(project, 'Assets', 'icon.png'), png('red'));
  await writeFile(path.join(project, 'Assets', 'icon.png.meta'), 'guid: 1\n');
  await snapshots.sessionSeen(session);
  await snapshots.turnStarted(session);
  await writeFile(path.join(project, 'Assets', 'Scripts', 'Player.cs'), 'class Player {\n  int hp;\n}\n');
  await writeFile(path.join(project, 'Assets', 'Scripts', 'Enemy.cs'), 'class Enemy {}\n');
  await writeFile(path.join(project, 'Assets', 'Scripts', 'Enemy.cs.meta'), 'guid: 2\n');
  const first = await snapshots.turnEnded(session);
  await snapshots.turnStarted(session);
  await writeFile(path.join(project, 'Assets', 'Scripts', 'Player.cs'), 'class Player {\n  int hp;\n  int mp;\n}\n');
  await writeFile(path.join(project, 'Assets', 'icon.png'), png('blue'));
  await rm(path.join(project, 'Assets', 'Scripts', 'Old.cs'));
  const second = await snapshots.turnEnded(session);
  return { ...setupResult, session, first, second };
}

test('the chat view lists each file once, from before its first turn to after its last', async () => {
  const { snapshots, session, first } = await twoTurns();
  const all = await snapshots.changes(session);
  assert.deepEqual(all.files.map(file => `${file.status} ${file.path} +${file.added} -${file.deleted}${file.binary ? ' bin' : ''}`), [
    'M Assets/icon.png +0 -0 bin', 'A Assets/Scripts/Enemy.cs +1 -0', 'A Assets/Scripts/Enemy.cs.meta +1 -0', 'D Assets/Scripts/Old.cs +0 -1', 'M Assets/Scripts/Player.cs +4 -1',
  ]);
  assert.equal(all.files.find(file => file.path === 'Assets/icon.png').image, true);
  assert.equal(all.turns.length, 2);
  const one = await snapshots.changes(session, first.id);
  assert.deepEqual(one.files.map(file => file.path), ['Assets/Scripts/Enemy.cs', 'Assets/Scripts/Enemy.cs.meta', 'Assets/Scripts/Player.cs']);

  const diff = await snapshots.fileDiff(session, 'all', 'Assets/Scripts/Player.cs');
  assert.match(diff.patch, /^@@/);
  assert.match(diff.patch, /^\+ {2}int mp;$/m);
  assert.doesNotMatch(diff.patch, /^diff --git/m);
  const image = await snapshots.fileDiff(session, 'all', 'Assets/icon.png');
  assert.equal(image.binary, true);
  assert.deepEqual(image.size, { before: 12, after: 13 });
  assert.deepEqual((await snapshots.blob(session, 'all', 'Assets/icon.png', 'before')).buffer, png('red'));
  assert.deepEqual((await snapshots.blob(session, 'all', 'Assets/icon.png', 'after')).buffer, png('blue'));
  await assert.rejects(snapshots.blob(session, 'all', 'Assets/Scripts/Player.cs', 'after'), /images|görsel/i);
  await assert.rejects(snapshots.fileDiff(session, 'all', 'Assets/../secret.txt'), /not among|arasında değil/);
});

test('a single file and its .meta go back, can be brought back, and a later edit is protected', async () => {
  const { project, snapshots, session } = await twoTurns();
  const enemy = path.join(project, 'Assets', 'Scripts', 'Enemy.cs');
  const reverted = await snapshots.revertFiles(session, 'all', ['Assets/Scripts/Enemy.cs', 'Assets/Scripts/Enemy.cs.meta']);
  assert.deepEqual(reverted, { restored: 0, deleted: 2, conflicts: [] });
  assert.equal(await exists(enemy), false);
  assert.equal(await readFile(path.join(project, 'Assets', 'Scripts', 'Player.cs'), 'utf8'), 'class Player {\n  int hp;\n  int mp;\n}\n', 'other files stay');
  const listed = await snapshots.changes(session);
  assert.equal(listed.files.find(file => file.path === 'Assets/Scripts/Enemy.cs').review, 'reverted');
  assert.deepEqual(await snapshots.restoreFiles(session, ['Assets/Scripts/Enemy.cs', 'Assets/Scripts/Enemy.cs.meta']), { restored: 2, deleted: 0 });
  assert.equal(await readFile(enemy, 'utf8'), 'class Enemy {}\n');

  await writeFile(path.join(project, 'Assets', 'Scripts', 'Player.cs'), 'you changed it\n');
  const blocked = await snapshots.revertFiles(session, 'all', ['Assets/Scripts/Player.cs']);
  assert.deepEqual(blocked, { restored: 0, deleted: 0, conflicts: ['Assets/Scripts/Player.cs'] });
  assert.equal(await readFile(path.join(project, 'Assets', 'Scripts', 'Player.cs'), 'utf8'), 'you changed it\n');
  const forced = await snapshots.revertFiles(session, 'all', ['Assets/Scripts/Player.cs'], { force: true });
  assert.equal(forced.restored, 1);
  assert.equal(await readFile(path.join(project, 'Assets', 'Scripts', 'Player.cs'), 'utf8'), 'class Player {}\n');
  await snapshots.restoreFiles(session, ['Assets/Scripts/Player.cs']);
  assert.equal(await readFile(path.join(project, 'Assets', 'Scripts', 'Player.cs'), 'utf8'), 'you changed it\n', 'bringing back returns your edit');
});

test('"reviewed" marks change nothing on disk and lapse when a later turn edits the file', async () => {
  const { project, snapshots, session } = await twoTurns();
  await snapshots.acceptFiles(session, ['Assets/Scripts/Player.cs']);
  assert.equal((await snapshots.changes(session)).files.find(file => file.path === 'Assets/Scripts/Player.cs').review, 'accepted');
  assert.equal(await readFile(path.join(project, 'Assets', 'Scripts', 'Player.cs'), 'utf8'), 'class Player {\n  int hp;\n  int mp;\n}\n');
  await snapshots.turnStarted(session);
  await writeFile(path.join(project, 'Assets', 'Scripts', 'Player.cs'), 'third turn\n');
  await snapshots.turnEnded(session);
  assert.equal((await snapshots.changes(session)).files.find(file => file.path === 'Assets/Scripts/Player.cs').review, null);
  await snapshots.acceptFiles(session, ['Assets/Scripts/Player.cs']);
  await snapshots.acceptFiles(session, ['Assets/Scripts/Player.cs'], false);
  assert.equal((await snapshots.changes(session)).files.find(file => file.path === 'Assets/Scripts/Player.cs').review, null);
});

test('an undone turn drops out of the chat view and its own view allows no file actions', async () => {
  const { snapshots, session, second } = await twoTurns();
  await snapshots.undo(session, second.id);
  const all = await snapshots.changes(session);
  assert.deepEqual(all.files.map(file => file.path), ['Assets/Scripts/Enemy.cs', 'Assets/Scripts/Enemy.cs.meta', 'Assets/Scripts/Player.cs']);
  assert.equal((await snapshots.changes(session, second.id)).undone, true);
  await assert.rejects(snapshots.revertFiles(session, second.id, ['Assets/icon.png']), /already undone|zaten geri/);
});
