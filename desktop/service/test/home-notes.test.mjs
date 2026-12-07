import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HomeNotes, normalizeNotes } from '../home-notes.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
async function fresh() {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  return new HomeNotes(await mkdtemp(path.join(root, '.cache/home-notes-'))).init();
}
const note = (id, extra = {}) => ({ id, text: 'Arazi renklerini dene', color: 'mavi', x: .2, y: .4, rotate: 1.5, at: '2026-11-06T08:00:00.000Z', ...extra });

test('notes survive a new service instance, in the order they were saved', async () => {
  const store = await fresh();
  await store.save([note('a'), note('b', { color: 'pembe' })]);
  const reopened = await new HomeNotes(path.dirname(store.file)).init();
  assert.deepEqual(reopened.snapshot().notes.map(item => [item.id, item.color]), [['a', 'mavi'], ['b', 'pembe']]);
});

test('unusable values are corrected and empty or repeated notes dropped', () => {
  const [kept, ...rest] = normalizeNotes([note('a', { x: 4, y: -1, rotate: 40, color: 'siyah', at: 'dün' }), note('b', { text: '   ' }), note('a'), null, { text: 'kimliksiz' }]);
  assert.deepEqual(rest, []);
  assert.equal(kept.x, 1); assert.equal(kept.y, 0); assert.equal(kept.rotate, 3); assert.equal(kept.color, 'sari');
  assert.ok(!Number.isNaN(Date.parse(kept.at)));
  assert.throws(() => normalizeNotes('not'), { status: 400 });
});

test('a failed save does not change the board and the next save still works', async () => {
  const store = await fresh();
  await store.save([note('a')]);
  await assert.rejects(store.save('bozuk'), { status: 400 });
  assert.equal(store.snapshot().notes.length, 1);
  await store.save([]);
  assert.equal(store.snapshot().notes.length, 0);
});
