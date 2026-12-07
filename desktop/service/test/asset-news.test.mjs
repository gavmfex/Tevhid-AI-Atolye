import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AssetNews } from '../asset-news.mjs';

const item = (file, mtime, size = 10) => ({ path: file, mtime, size });

test('the first look takes the baseline; later new, changed and gone files are listed with their chat and to-do item', async () => {
  const stateDir = await mkdtemp(path.join(os.tmpdir(), 'asset-news-'));
  const authors = new Map([['Assets/hero.png', { chat: 'c1', name: 'Kahraman çizimi', agent: 'claude', at: '2026-10-24T09:00:00.000Z' }]]);
  const news = new AssetNews({ stateDir, authors: async () => authors, itemOfChat: chat => chat === 'c1' ? 'TOA-4 Kahraman' : '' });
  const first = await news.of('oyun', [item('Assets/a.png', 1000), item('Assets/b.wav', 1000)]);
  assert.deepEqual([first.added, first.changed, first.removed, first.total], [[], [], [], 0], 'nothing is new on the first look');

  const later = await news.of('oyun', [item('Assets/a.png', 2000.4), item('Assets/hero.png', 3000), item('Assets/c.png', 1500)]);
  assert.deepEqual(later.added.map(entry => entry.path), ['Assets/hero.png', 'Assets/c.png'], 'newest first');
  assert.deepEqual(later.added[0].by, { chat: 'c1', name: 'Kahraman çizimi', agent: 'claude', at: '2026-10-24T09:00:00.000Z', item: 'TOA-4 Kahraman' });
  assert.equal(later.added[1].by, undefined, 'a file no chat wrote has no author');
  assert.deepEqual(later.changed.map(entry => entry.path), ['Assets/a.png']);
  assert.deepEqual(later.removed, ['Assets/b.wav']);
  assert.equal(later.total, 4);
  assert.equal(later.since, first.since);

  // "Seen" makes the current files the baseline.
  await news.seen('oyun', [item('Assets/a.png', 2000.4), item('Assets/hero.png', 3000), item('Assets/c.png', 1500)]);
  const quiet = await news.of('oyun', [item('Assets/a.png', 2000.4), item('Assets/hero.png', 3000), item('Assets/c.png', 1500)]);
  assert.equal(quiet.total, 0);
  await assert.rejects(news.of('../kaçak', []), error => error.status === 400);
});
