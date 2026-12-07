import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RewardMap, buildMap, unlockOf } from '../reward-map.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** A tiny game: avatars that require() their pictures, titles in tiers, a badge catalog with a
 * hidden next-update list, missions and a test switch. */
async function project() {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const dir = await mkdtemp(path.join(root, '.cache', 'reward-test-'));
  const files = {
    'src/config/unlock.js': 'export const UNLOCK_ALL = true;\n',
    'src/assets.js': [
      "import { UNLOCK_ALL } from './config/unlock';",
      "const BG = require('../assets/bg.webp');",
      'export const AVATARS = [',
      "  { id: 'ali', label: 'Ali', unlock: { type: 'default' }, source: require('../assets/ali.webp') },",
      "  { id: 'robot', label: 'Robot', unlock: { type: 'stars', stars: 40 }, source: require('../assets/robot.webp') },",
      "  { id: 'eski', label: 'Eski', unlock: { type: 'shelf' }, source: require('../assets/eski.webp') },",
      '];',
    ].join('\n'),
    'src/config/titles.js': [
      "export const TIERS = [{ id: 'yeni', name: 'Yeni Dost', emoji: '🌱', titles: [{ id: 'dost', label: 'Dost' }] }, { id: 'usta', name: 'Usta', emoji: '🏆', titles: [{ id: 'usta', label: 'Rozet Ustası', unlock: { type: 'badge', badge: 'usta' } }, { id: 'kasif', label: 'Kâşif', unlock: { type: 'stars', stars: 5 } }] }];",
      'export const ALL = TIERS.flatMap(tier => tier.titles.map(title => ({ ...title, tierId: tier.id })));',
    ].join('\n'),
    'src/config/frames.js': "export const FRAMES = [{ id: 'raf', label: 'Raf', unlock: { type: 'series', series: 'hc' } }, { id: 'gok', label: 'Gök', unlock: { type: 'stars', stars: 10 } }];\n",
    'src/badges/catalog.js': [
      'export const NEXT_ON = false;',
      "export const RARITY = { normal: { label: 'Normal', points: 10, rank: 0 } };",
      "export const SERIES = [{ id: 'hc', name: 'Harf', short: 'HÇ', color: '#f00', reward: { frame: 'raf' } }];",
      "export const BADGES = [{ id: 'ilk', no: 1, series: 'hc', name: 'İlk', cond: 'İlk turu bitir', rarity: 'normal', metric: 'r', target: 1 }, { id: 'usta', no: 2, series: 'hc', name: 'Usta', cond: '10 rozet topla', rarity: 'normal', metric: 'badges', target: 10 }];",
      "const NEXT = [{ id: 'ilk', no: 1, series: 'hc', name: 'İlk', rarity: 'normal', tasks: [{ text: 'Harf almadan 10 soru bil', metric: 'x', target: 10 }] }];",
    ].join('\n'),
    'src/missions.js': "export const MISSIONS = [{ id: 'adim', title: 'İlk Adım', desc: 'Bir tur bitir', gameId: 'platform', metric: 'r', target: 1 }];\n",
  };
  for (const [rel, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), text);
  }
  const spec = {
    kinds: [
      { id: 'avatar', label: 'Avatar', file: 'src/assets.js', export: 'AVATARS', image: 'source' },
      { id: 'frame', label: 'Çerçeve', file: 'src/config/frames.js', export: 'FRAMES' },
      { id: 'title', label: 'Ünvan', file: 'src/config/titles.js', export: 'ALL', groupBy: 'tierId', groups: { export: 'TIERS' } },
    ],
    badges: { file: 'src/badges/catalog.js', badges: 'BADGES', series: 'SERIES', rarity: 'RARITY', next: 'NEXT', nextSwitch: 'NEXT_ON' },
    missions: { file: 'src/missions.js', export: 'MISSIONS' },
    switches: [{ file: 'src/config/unlock.js', export: 'UNLOCK_ALL', want: false, title: 'Hepsi açık' }, { file: 'src/config/unlock.js', export: 'GONE', want: false }],
  };
  return { dir, spec };
}

test('unlockOf keeps the four lock types and marks the rest unknown', () => {
  assert.deepEqual(unlockOf({}).type, 'default');
  assert.equal(unlockOf({ unlock: { type: 'stars', stars: '12' } }).stars, 12);
  assert.equal(unlockOf({ unlock: { type: 'series', series: 'hc' } }).series, 'hc');
  const odd = unlockOf({ unlock: { type: 'shelf' } });
  assert.equal(odd.type, 'unknown');
  assert.equal(odd.raw, 'shelf');
});

test('buildMap reads cosmetics, badges as tasks, missions and switches from the game code', async () => {
  const { dir, spec } = await project();
  try {
    const map = await buildMap(dir, spec);
    assert.deepEqual(map.errors.map(item => item.message.includes('GONE')), [true], 'a missing export is reported, not fatal');
    assert.deepEqual(map.kinds.map(kind => `${kind.id}:${kind.count}`), ['avatar:3', 'frame:2', 'title:3']);
    const robot = map.items.find(item => item.id === 'robot');
    assert.equal(robot.unlock.stars, 40);
    assert.equal(robot.image, path.join(dir, 'assets', 'robot.webp'), 'pictures required by the catalog become file paths');
    assert.equal(map.items.find(item => item.id === 'eski').unlock.type, 'unknown');
    const usta = map.items.find(item => item.kind === 'title' && item.id === 'usta');
    assert.deepEqual([usta.unlock.type, usta.unlock.badge, usta.groupLabel], ['badge', 'usta', 'Usta']);
    assert.equal(map.items.find(item => item.id === 'raf').unlock.series, 'hc');
    assert.deepEqual(map.badges.map(badge => badge.cond), ['İlk turu bitir', '10 rozet topla']);
    assert.equal(map.nextEnabled, false);
    assert.equal(map.nextBadges[0].tasks[0].text, 'Harf almadan 10 soru bil', 'non-exported next-update badges are read too');
    assert.equal(map.rarity.normal.points, 10);
    assert.deepEqual(map.missions.map(mission => [mission.title, mission.game, mission.reward]), [['İlk Adım', 'platform', false]]);
    assert.deepEqual(map.switches.map(item => [item.name, item.value, item.ready]), [['UNLOCK_ALL', 'true', false]]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('RewardMap says when a project has no map yet', async () => {
  const { dir } = await project();
  try {
    await mkdir(path.join(dir, 'workspace', 'proje'), { recursive: true });
    const map = new RewardMap({ repo: dir, projects: { card: async () => ({ folder: 'proje', project: { path: dir } }) } });
    assert.deepEqual(await map.get('proje'), { available: false });
  } finally { await rm(dir, { recursive: true, force: true }); }
});
