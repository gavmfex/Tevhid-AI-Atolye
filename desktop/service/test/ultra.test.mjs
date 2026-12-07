import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeUltra } from '../ultra.mjs';

test('an empty or broken value gives the empty record on the map', () => {
  const empty = { chats: [], left: [], view: 'free', places: {}, order: [], icons: {}, beyinChat: true, beyinWidth: 0, framed: false, chatSide: 'right' };
  assert.deepEqual(normalizeUltra(undefined), empty);
  assert.deepEqual(normalizeUltra('text'), empty);
  assert.deepEqual(normalizeUltra({ chats: 'a', view: 'other', places: 3, order: {}, icons: [] }), empty);
});

test('only the followed chats keep a place and an icon', () => {
  const value = normalizeUltra({ chats: ['a', 'b', 'a'], view: 'free', places: { a: { x: 10.4, y: -3.6 }, gone: { x: 1, y: 1 } }, icons: { b: 'box', gone: 'code' } });
  assert.deepEqual(value.chats, ['a', 'b']);
  assert.equal(value.view, 'free');
  assert.deepEqual(value.places, { a: { x: 10, y: -4 } });
  assert.deepEqual(value.icons, { b: 'box' });
});

test('a bad id, place or icon is left out', () => {
  const value = normalizeUltra({ chats: ['ok', '../bad', 7], places: { ok: { x: 'a', y: 2 } }, icons: { ok: '<img>' } });
  assert.deepEqual(value.chats, ['ok']);
  assert.deepEqual(value.places, {});
  assert.deepEqual(value.icons, {});
  assert.deepEqual(normalizeUltra({ chats: ['ok'], places: { ok: { x: 1e9, y: 0 } } }).places, {});
});

test('the cluster order keeps its first copies and a limit', () => {
  assert.deepEqual(normalizeUltra({ order: ['c:/a', 'c:/b', 'c:/a', '', 5] }).order, ['c:/a', 'c:/b']);
  assert.equal(normalizeUltra({ order: Array.from({ length: 300 }, (_, index) => `k${index}`) }).order.length, 200);
});

test('the Beyin chat on the right, its width and the places of its team on the free canvas are kept (TOA-184)', () => {
  const value = normalizeUltra({ chats: ['a'], beyinChat: false, beyinWidth: 612.4, places: { 'b:beyin': { x: 4.2, y: 8 }, 'b:toolu_1': { x: 1, y: 2 }, 'b:../x': { x: 1, y: 1 }, 'b:far': { x: 1e9, y: 0 } } });
  assert.equal(value.beyinChat, false);
  assert.equal(value.beyinWidth, 612);
  assert.deepEqual(value.places, { 'b:beyin': { x: 4, y: 8 }, 'b:toolu_1': { x: 1, y: 2 } });
  // The older Beyin layouts ("Beyin üst panelde", "Beyin ağacı") fall away quietly; the chat on the right is open.
  const old = normalizeUltra({ beyin: 'tree', beyinOpen: false });
  assert.equal('beyin' in old || 'beyinOpen' in old, false);
  assert.equal(old.beyinChat, true);
  assert.equal(normalizeUltra({ beyinWidth: 50 }).beyinWidth, 360);
  assert.equal(normalizeUltra({ beyinWidth: 'x' }).beyinWidth, 0);
  // "Grupla" on the free canvas (2026-11-12): off unless chosen.
  assert.equal(normalizeUltra({ framed: true }).framed, true);
  assert.equal(normalizeUltra({ framed: 'yes' }).framed, false);
  const many = Object.fromEntries(Array.from({ length: 60 }, (_, index) => [`b:n${index}`, { x: index, y: 0 }]));
  const kept = Object.keys(normalizeUltra({ places: many }).places);
  assert.equal(kept.length, 40);
  assert.equal(kept.at(-1), 'b:n59', 'the newest places stay');
});

test('Masa and Project clusters are gone: a stored one opens the map, the trial setting is dropped (2026-11-23, 2026-11-24)', () => {
  assert.equal(normalizeUltra({}).view, 'free');
  assert.equal(normalizeUltra({ view: 'masa' }).view, 'free');
  assert.equal(normalizeUltra({ view: 'masa', desk: true }).view, 'free');
  assert.equal(normalizeUltra({ view: 'clusters', desk: true }).view, 'free', 'the trial showed Masa there');
  assert.equal('desk' in normalizeUltra({ desk: false }), false);
  assert.equal(normalizeUltra({ view: 'clusters', desk: false }).view, 'free', 'Project clusters went on 2026-11-24');
});

test('İşler is the other view; anything else opens the map (2026-11-25)', async () => {
  const { applyUltra } = await import('../ultra.mjs');
  assert.equal(normalizeUltra({ view: 'jobs' }).view, 'jobs');
  assert.equal(normalizeUltra({ view: 'JOBS' }).view, 'free');
  assert.equal(normalizeUltra({ view: 'list' }).view, 'free');
  const stored = applyUltra({ chats: ['a'] }, { view: 'jobs' });
  assert.equal(stored.view, 'jobs');
  assert.equal(applyUltra(stored, { follow: ['b'] }).view, 'jobs', 'following a chat keeps the view');
  assert.equal(applyUltra(stored, { view: 'free' }).view, 'free');
});

test('the big chat panel stands on the right unless set to the left (2026-11-20)', () => {
  assert.equal(normalizeUltra({}).chatSide, 'right');
  assert.equal(normalizeUltra({ chatSide: 'left' }).chatSide, 'left');
  assert.equal(normalizeUltra({ chatSide: 'middle' }).chatSide, 'right');
});

test('the chats the user took out stay out; a followed one is not listed as taken out, the newest chats are kept (2026-11-23)', () => {
  const value = normalizeUltra({ chats: ['a', 'b'], left: ['b', 'c', 'c', '../x'] });
  assert.deepEqual(value.left, ['c']);
  assert.deepEqual(normalizeUltra({ left: 'c' }).left, []);
  const many = normalizeUltra({ chats: Array.from({ length: 250 }, (_, index) => `s${index}`) }).chats;
  assert.equal(many.length, 200);
  assert.equal(many.at(-1), 's249', 'a new chat is not dropped when the list is full');
});

test('following changes by id on the stored list, so an older list from a window drops nothing (U1)', async () => {
  const { applyUltra } = await import('../ultra.mjs');
  // A is followed; the service follows B (Beyin opened it); a window that has not seen B yet adds C.
  let stored = applyUltra({ chats: ['a'] }, { follow: ['b'] });
  stored = applyUltra(stored, { follow: ['c'] });
  assert.deepEqual(stored.chats, ['a', 'b', 'c']);
  stored = applyUltra(stored, { unfollow: ['a'] });
  assert.deepEqual(stored.chats, ['b', 'c']);
  assert.deepEqual(stored.left, ['a']);
  stored = applyUltra(stored, { drop: ['b'], follow: ['a'] });
  assert.deepEqual(stored.chats, ['c', 'a']);
  assert.deepEqual(stored.left, [], 'following again takes it off the taken-out list');
  // Other fields still replace their value; a full list still works for older callers.
  assert.equal(applyUltra(stored, { chatSide: 'left' }).chatSide, 'left');
  assert.deepEqual(applyUltra(stored, { chats: ['x'] }).chats, ['x']);
  assert.equal('follow' in applyUltra(stored, { follow: ['../bad'] }), false);
  assert.deepEqual(applyUltra(stored, { follow: ['../bad'] }).chats, ['c', 'a']);
});

test('team places sent with the shown nodes last keep every shown node under the limit (U2)', () => {
  // As ultra.ts placesKeeping orders them: places of nodes gone from the map first, the map's own last.
  const gone = Array.from({ length: 30 }, (_, index) => [`b:old${index}`, { x: index, y: 0 }]);
  const shown = Array.from({ length: 40 }, (_, index) => [`b:on${index}`, { x: index, y: 1 }]);
  const kept = Object.keys(normalizeUltra({ places: Object.fromEntries([...gone, ...shown]) }).places);
  assert.equal(kept.length, 40);
  assert.ok(shown.every(([key]) => kept.includes(key)));
});
