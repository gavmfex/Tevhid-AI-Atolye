import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCatalog, categoryOf, imageSize, screenName } from '../asset-catalog.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

// A 2×3 PNG header is enough for the size reader.
const png = (width, height) => { const buffer = Buffer.alloc(33); buffer.writeUInt32BE(0x89504e47, 0); buffer.writeUInt32BE(0x0d0a1a0a, 4); buffer.writeUInt32BE(13, 8); buffer.write('IHDR', 12, 'latin1'); buffer.writeUInt32BE(width, 16); buffer.writeUInt32BE(height, 20); return buffer; };

/** A small Expo app: a platform with badges and avatars, and two games with their own art. */
async function app() {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const dir = await mkdtemp(path.join(root, '.cache', 'catalog-test-'));
  const files = {
    'App.js': "import PlatformHome from './src/platform/PlatformHome';\nconst LOGO = require('./assets/platform/logo.png');\n",
    'app.config.js': "module.exports = { icon: './assets/splash/app-icon.png' };\n",
    'src/platform/PlatformHome.js': "import { getHomeBackground } from './assets';\nexport default function PlatformHome() { return getHomeBackground(); }\n",
    'src/platform/PlatformHome.style.js': 'export default {};\n',
    'src/platform/assets.js': [
      "const HOME_BACKGROUND = require('../../assets/platform/anasayfa-arkaplan.png');",
      'export function getHomeBackground() { return HOME_BACKGROUND; }',
      'export const PLATFORM_AVATARS = [',
      '  // ── Dostum Süheyl çizgi filmi — hepsi açık (2026-09-28) ──',
      "  { id: 'Suheyl', label: 'Süheyl', gender: 'erkek', unlock: { type: 'default' }, source: require('../../assets/shared/avatars/Suheyl.png') },",
      '  // ── Bizim Çocuklar çizgi filmi — hepsi kilitli',
      "  { id: 'Emir', label: 'Emir', gender: 'erkek', unlock: { type: 'stars', stars: 20 }, source: require('../../assets/shared/avatars/Emir.png') },",
      '];',
    ].join('\n'),
    'src/platform/badges/catalog.js': [
      'export const BADGES = [',
      "  { id: 'harf-avcisi', name: 'Harf Avcısı', cond: \"Harf Çemberi'nde 50 harf bil\" },",
      "  { id: 'dostlar', name: 'Dostlar', cond: '3 gün oyna', avatar: 'Suheyl' },",
      '];',
    ].join('\n'),
    'src/platform/badges/art/images.js': [
      'export const BADGE_IMAGES = {',
      "  'harf-avcisi': require('../../../../assets/platform/badges/harf-avcisi.png'),",
      '};',
    ].join('\n'),
    'src/platform/badges/Badge.js': "import { BADGE_IMAGES } from './art/images';\nfunction art(id) { return BADGE_IMAGES[id]; }\nexport default function Badge({ id }) { return art(id); }\n",
    'src/platform/RozetlerimPage.js': "import Badge from './badges/Badge';\nimport { PLATFORM_AVATARS } from './assets';\nexport default () => [Badge, PLATFORM_AVATARS];\n",
    'src/platform/config/platformConfig.js': [
      'export const GAMES = [',
      "  { id: 'harfcemberi', name: 'Harf Çemberi' },",
      "  { id: 'anlat-bakalim', name: 'Anlat Bakalım' },",
      '];',
    ].join('\n'),
    'src/games/harfcemberi/config/esmaPoses.js': "export const ESMA_POSES = {\n  asagi: require('../../../../assets/harf-cemberi/images/esma/esma-asagi.png'),\n  davet: require('../../../../assets/harf-cemberi/images/esma/esma-davet.png'),\n};\n",
    'src/games/harfcemberi/pages/GamePage.js': "import { ESMA_POSES } from '../config/esmaPoses';\nconst step = { pose: 'asagi' };\nexport default () => ESMA_POSES[step.pose];\n",
    'src/games/harfcemberi/pages/HomePage.js': "const BG = require('../../../../assets/harf-cemberi/images/home-bg.png');\nconst SOUND = require('../../../../assets/harf-cemberi/sounds/dogru.mp3');\nexport default () => [BG, SOUND];\n",
    'src/games/anlat-bakalim/pages/GamePage/GamePage.js': "const step = { pose: 'asagi' };\nconst MUSIC = [{ key: 'zindan', value: 'Zindan' }];\nexport default () => [step, MUSIC];\n",
  };
  for (const [name, text] of Object.entries(files)) { await mkdir(path.dirname(path.join(dir, name)), { recursive: true }); await writeFile(path.join(dir, name), text); }
  const images = ['platform/logo.png', 'platform/kullanilmayan-logo.png', 'platform/anasayfa-arkaplan.png', 'platform/badges/harf-avcisi.png', 'platform/badges/platin/velvet.png', 'shared/avatars/Suheyl.png', 'shared/avatars/Emir.png', 'splash/app-icon.png', 'harf-cemberi/images/esma/esma-asagi.png', 'harf-cemberi/images/esma/esma-davet.png', 'harf-cemberi/images/home-bg.png', 'anlat-bakalim/images/emir/emir-sus.png', 'anlat-bakalim/images/emir/emir-davet.png'];
  for (const name of images) { await mkdir(path.dirname(path.join(dir, 'assets', name)), { recursive: true }); await writeFile(path.join(dir, 'assets', name), png(320, 256)); }
  for (const name of ['harf-cemberi/sounds/dogru.mp3', 'shared/sounds/backgrounds/zindan.mp3']) { await mkdir(path.dirname(path.join(dir, 'assets', name)), { recursive: true }); await writeFile(path.join(dir, 'assets', name), 'ID3'); }
  await mkdir(path.join(dir, 'node_modules/x/assets'), { recursive: true });
  await writeFile(path.join(dir, 'node_modules/x/assets/ikon.png'), png(1, 1));
  return dir;
}

test('the catalogue groups an Expo app by game and category and finds the screens that use each file', async () => {
  const dir = await app();
  try {
    const catalog = await buildCatalog(dir);
    assert.equal(catalog.supported, true);
    assert.deepEqual(catalog.groups.map(group => [group.id, group.title]), [['platform', 'Platform ve ortak'], ['harfcemberi', 'Harf Çemberi'], ['anlat-bakalim', 'Anlat Bakalım']]);
    const item = rel => catalog.items.find(entry => entry.path === `assets/${rel}`);
    assert.equal(catalog.items.length, 15, 'node_modules is not part of the app');

    const badge = item('platform/badges/harf-avcisi.png');
    assert.equal(badge.category, 'badges');
    assert.equal(badge.title, 'Harf Avcısı');
    assert.equal(badge.detail, "Harf Çemberi'nde 50 harf bil");
    assert.equal(badge.width, 320);
    assert.deepEqual(badge.areas.map(area => area.file), ['src/platform/RozetlerimPage.js'], 'followed through the Badge component and its helper');
    assert.equal(item('platform/badges/platin/velvet.png').category, 'badge-textures');

    const avatar = item('shared/avatars/Suheyl.png');
    assert.equal(avatar.category, 'avatars');
    assert.equal(avatar.title, 'Süheyl');
    assert.equal(avatar.unlock, 'open');
    assert.equal(item('shared/avatars/Emir.png').unlock, 20);
    assert.deepEqual(avatar.series, { title: 'Dostum Süheyl çizgi filmi', note: 'hepsi açık', order: 3 }, 'the series comment above the entry');
    assert.equal(item('shared/avatars/Emir.png').series.title, 'Bizim Çocuklar çizgi filmi');
    assert.equal(avatar.gender, 'erkek');
    assert.ok(avatar.mentions.some(mention => mention.property === 'avatar' && mention.label === 'Dostlar'), 'the badge that shows the avatar is listed');

    assert.equal(item('platform/anasayfa-arkaplan.png').category, 'backgrounds');
    assert.deepEqual(item('platform/anasayfa-arkaplan.png').areas.map(area => area.screen), ['Platform ana sayfası'], 'a file with its own style file is a screen');
    assert.equal(item('splash/app-icon.png').category, 'icons');
    assert.deepEqual(item('splash/app-icon.png').areas.map(area => area.file), ['app.config.js']);

    const pose = item('harf-cemberi/images/esma/esma-asagi.png');
    assert.equal(pose.group, 'harfcemberi');
    assert.equal(pose.category, 'characters');
    assert.deepEqual(pose.areas.map(area => [area.game, area.screen]), [['harfcemberi', 'Oyun']], "another game's pose: 'asagi' does not count");
    assert.equal(item('anlat-bakalim/images/emir/emir-sus.png').category, 'characters');
    assert.equal(item('harf-cemberi/images/home-bg.png').category, 'backgrounds');
    assert.equal(item('harf-cemberi/sounds/dogru.mp3').category, 'sounds');

    const music = item('shared/sounds/backgrounds/zindan.mp3');
    assert.equal(music.category, 'music');
    assert.equal(music.bundled, false);
    assert.equal(music.used, true, 'named by key in a screen');
    assert.deepEqual(music.areas.map(area => area.game), ['anlat-bakalim']);

    const unused = item('platform/kullanilmayan-logo.png');
    assert.equal(unused.used, false);
    assert.equal(unused.category, 'logos');
    assert.equal(catalog.groups[0].unused, 2, 'the unused logo and the unlinked badge texture');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('projects without an Expo assets folder are not catalogued', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const dir = await mkdtemp(path.join(root, '.cache', 'catalog-unity-'));
  try {
    await mkdir(path.join(dir, 'Assets'), { recursive: true });
    await mkdir(path.join(dir, 'ProjectSettings'), { recursive: true });
    assert.equal((await buildCatalog(dir)).supported, false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('categories, screen names and image sizes', async () => {
  assert.equal(categoryOf('helal-ve-temiz/images/oynabuton.webp', 'image', []), 'buttons');
  assert.equal(categoryOf('helal-ve-temiz/images/elma.webp', 'image', []), 'objects');
  assert.equal(categoryOf('harf-cemberi/assets/images/game-bg-3.webp', 'image', []), 'backgrounds');
  assert.equal(categoryOf('fonts/FredokaTR-OFL.txt', 'data', []), 'fonts');
  assert.equal(categoryOf('splash/_source/app-icon-source.png', 'image', []), 'sources');
  assert.equal(screenName('src/games/x/components/SettingModal/SettingModal.js'), 'Ayarlar penceresi');
  assert.equal(screenName('src/games/x/pages/HomePage/HomePage.style.js'), 'Ana sayfa');
  assert.equal(screenName('src/games/x/pages/TreasurePage.js'), 'Treasure Page');
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const dir = await mkdtemp(path.join(root, '.cache', 'catalog-size-'));
  try {
    await writeFile(path.join(dir, 'a.png'), png(64, 32));
    const webp = Buffer.alloc(30); webp.write('RIFF', 0, 'latin1'); webp.write('WEBP', 8, 'latin1'); webp.write('VP8X', 12, 'latin1'); webp.writeUIntLE(799, 24, 3); webp.writeUIntLE(1099, 27, 3);
    await writeFile(path.join(dir, 'b.webp'), webp);
    assert.deepEqual(await imageSize(path.join(dir, 'a.png')), { width: 64, height: 32 });
    assert.deepEqual(await imageSize(path.join(dir, 'b.webp')), { width: 800, height: 1100 });
  } finally { await rm(dir, { recursive: true, force: true }); }
});
