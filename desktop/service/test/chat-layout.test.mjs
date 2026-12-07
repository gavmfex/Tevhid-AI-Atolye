import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ChatLayouts } from '../chat-layout.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
async function fresh() {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache/chat-layout-'));
  return new ChatLayouts(base).init();
}
const folder = (id, title = id) => ({ id, title, place: 'c:/games/oyun', glyph: 'label:bug', color: '#f28c28' });
const create = id => ({ type: 'create', folder: folder(id) });

test('groups, appearance, membership and manual order survive a new service instance', async () => {
  const store = await fresh();
  await store.change([create('first'), create('second'),
    { type: 'placeChat', chat: 'chat-a', folder: 'first', list: 'first', ids: ['chat-b', 'chat-a'] },
    { type: 'placeChat', chat: 'chat-b', folder: 'first', list: 'first' },
    { type: 'moveFolder', from: 'second', to: 'first' },
    { type: 'update', id: 'first', patch: { title: 'Karakterler' } },
  ]);
  const reopened = await new ChatLayouts(path.dirname(store.file)).init();
  assert.deepEqual(reopened.snapshot(), store.snapshot());
  assert.equal(reopened.snapshot().layout.folders[1].glyph, 'label:bug', 'renaming retains appearance');
  assert.equal(reopened.snapshot().layout.folders[1].color, '#f28c28');
  assert.deepEqual(reopened.snapshot().layout.homes, { 'chat-a': 'first', 'chat-b': 'first' });
  assert.deepEqual(reopened.snapshot().layout.order.first, ['chat-a']);
  await reopened.change([{ type: 'update', id: 'first', patch: { glyph: null, color: null, emoji: '🕌' } }]);
  const saved = JSON.parse(await readFile(store.file, 'utf8'));
  assert.equal(saved.layout.folders[1].emoji, '🕌');
  assert.equal(saved.layout.folders[1].glyph, undefined);
});

test('simultaneous window edits merge; deleting a group preserves the chats outside it', async () => {
  const store = await fresh();
  await Promise.all([store.change([create('left')]), store.change([create('right')])]);
  assert.deepEqual(store.snapshot().layout.folders.map(item => item.id), ['left', 'right']);
  await store.change([{ type: 'placeChat', chat: 'a', folder: 'left', list: 'left' }]);
  await Promise.all([
    store.change([{ type: 'update', id: 'left', patch: { title: 'Sol' } }]),
    store.change([{ type: 'update', id: 'right', patch: { title: 'Sağ' } }]),
  ]);
  assert.deepEqual(store.snapshot().layout.folders.map(item => item.title), ['Sol', 'Sağ']);
  await store.change([{ type: 'remove', id: 'left' }]);
  assert.equal(store.snapshot().layout.homes.a, undefined);
  assert.equal(store.snapshot().layout.folders[0].id, 'right');
});

test('legacy browser groups import once, and a stale cache cannot resurrect deleted groups', async () => {
  const store = await fresh(), legacy = { folders: [folder('legacy')], homes: { a: 'legacy' }, order: { legacy: ['a'] } };
  await store.change([{ type: 'import', layout: legacy }]);
  await store.change([{ type: 'remove', id: 'legacy' }]);
  const reopened = await new ChatLayouts(path.dirname(store.file)).init();
  await reopened.change([{ type: 'import', layout: legacy }]);
  assert.deepEqual(reopened.snapshot().layout, { folders: [], homes: {}, order: {} });
  assert.equal(reopened.snapshot().initialized, true);
});

test('a failed disk write does not acknowledge an unsaved change, and the next write can recover', async () => {
  const store = await fresh(), file = store.file;
  await store.change([create('kept')]);
  const before = store.snapshot();
  const blocked = path.join(path.dirname(file), 'blocked');
  await writeFile(blocked, 'file, not a directory');
  store.file = path.join(blocked, 'chat-layout.json');
  await assert.rejects(store.change([create('pending')]));
  assert.deepEqual(store.snapshot(), before);
  store.file = file;
  await store.change([create('pending')]);
  assert.deepEqual(store.snapshot().layout.folders.map(item => item.id), ['kept', 'pending']);
});

test('empty groups go on their own: a fresh group waits for a chat, a group whose last chat left goes, and a start sweeps', async () => {
  const store = await fresh(), alive = new Set(['a', 'b']), swept = [];
  store.members = () => alive; store.onSweep = folders => swept.push(...folders.map(item => item.id));
  // A group the user just made, still empty, stays; so does one holding a chat.
  await store.change([create('new'), create('full'), { type: 'placeChat', chat: 'a', folder: 'full', list: 'full' }]);
  assert.deepEqual(store.snapshot().layout.folders.map(item => item.id), ['new', 'full']);
  // Moving the last chat out removes the group in the same write.
  await store.change([{ type: 'placeChat', chat: 'b', folder: 'new', list: 'new' }]);
  await store.change([{ type: 'placeChat', chat: 'b', folder: null, list: 'c:/games/oyun' }]);
  assert.deepEqual(store.snapshot().layout.folders.map(item => item.id), ['full']);
  // Its last chat deleted or archived: the service sweeps.
  alive.delete('a');
  const revision = store.snapshot().revision;
  await store.sweep();
  assert.deepEqual(store.snapshot().layout.folders, []);
  assert.equal(store.snapshot().layout.homes.a, undefined);
  assert.deepEqual(swept, ['new', 'full']);
  await store.sweep();
  assert.equal(store.snapshot().revision, revision + 1, 'a sweep with nothing to remove does not write');
  // Undo brings the group back; it waits until the next start, which sweeps it.
  await store.change([create('full')]);
  await store.sweep();
  assert.deepEqual(store.snapshot().layout.folders.map(item => item.id), ['full']);
  const reopened = await new ChatLayouts(path.dirname(store.file)).init();
  reopened.members = () => alive;
  await reopened.sweep();
  assert.deepEqual(reopened.snapshot().layout.folders, []);
});

test('without a members list nothing is swept', async () => {
  const store = await fresh();
  await store.change([create('a')]);
  const reopened = await new ChatLayouts(path.dirname(store.file)).init();
  await reopened.sweep();
  assert.deepEqual(reopened.snapshot().layout.folders.map(item => item.id), ['a']);
});
