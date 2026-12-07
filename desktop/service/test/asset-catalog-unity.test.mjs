import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildUnityCatalog, isUnityProject, unityCategoryOf } from '../asset-catalog-unity.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const png = (width, height) => { const buffer = Buffer.alloc(33); buffer.writeUInt32BE(0x89504e47, 0); buffer.writeUInt32BE(0x0d0a1a0a, 4); buffer.writeUInt32BE(13, 8); buffer.write('IHDR', 12, 'latin1'); buffer.writeUInt32BE(width, 16); buffer.writeUInt32BE(height, 20); return buffer; };
const guid = n => String(n).padStart(32, 'a');
const so = (name, className, body) => `%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n--- !u!114 &11400000\nMonoBehaviour:\n  m_Script: {fileID: 11500000, guid: ${guid(99)}, type: 3}\n  m_Name: ${name}\n  m_EditorClassIdentifier: Game.Runtime::Game.Data.${className}\n${body}\n`;
const scene = refs => `%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n--- !u!1 &1\nGameObject:\n  m_Name: Root\n${refs.map(([key, id]) => `  ${key}: {fileID: 21300000, guid: ${id}, type: 3}`).join('\n')}\n`;

/** A small Unity town: a mascot in the town scene, a building and a mini game, a test scene and loose files. */
async function town() {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const dir = await mkdtemp(path.join(root, '.cache', 'catalog-unity-'));
  const files = {
    'ProjectSettings/ProjectSettings.asset': `%YAML 1.1\nPlayerSettings:\n  productName: "Kasaba \\xC7ocuk"\n  m_BuildTargetIcons:\n  - m_Icon: {fileID: 2800000, guid: ${guid(6)}, type: 3}\n`,
    'ProjectSettings/EditorBuildSettings.asset': '%YAML 1.1\nEditorBuildSettings:\n  m_Scenes:\n  - enabled: 1\n    path: Assets/_Project/Scenes/Town.unity\n    guid: x\n  - enabled: 1\n    path: Assets/_Project/Scenes/Football.unity\n    guid: y\n',
    'Assets/_Project/Art/Mascots/mascot-findik.png': png(30, 40),
    'Assets/_Project/Art/Mascots/mascot-findik.png.meta': `fileFormatVersion: 2\nguid: ${guid(1)}\n`,
    'Assets/_Project/Art/TownV2/prop-oven.png': png(8, 8),
    'Assets/_Project/Art/TownV2/prop-oven.png.meta': `fileFormatVersion: 2\nguid: ${guid(2)}\n`,
    'Assets/_Project/Art/TownV2/path-end-n.png': png(8, 4),
    'Assets/_Project/Art/TownV2/path-end-n.png.meta': `fileFormatVersion: 2\nguid: ${guid(3)}\n`,
    'Assets/_Project/Art/TownV2/kayip-fence-left.png': png(8, 4),
    'Assets/_Project/Art/TownV2/kayip-fence-left.png.meta': `fileFormatVersion: 2\nguid: ${guid(4)}\n`,
    'Assets/_Project/Art/TownV2/pieces.json': '{ "pieces": [ { "name": "end", "file": "path-end-n.png" } ] }',
    'Assets/_Project/Art/AppIcon/app-icon-1024.png': png(16, 16),
    'Assets/_Project/Art/AppIcon/app-icon-1024.png.meta': `fileFormatVersion: 2\nguid: ${guid(6)}\n`,
    'Assets/_Project/ScriptableObjects/Buildings/Building_bakery.asset': so('Building_bakery', 'BuildingDef', '  Id: bakery\n  NameKey: building.bakery.name\n  Price: 500\n  Tab: 0\n  RequiredStars: 12\n  Color: {r: 1, g: 0.5, b: 0, a: 1}\n  Sprite: {fileID: 0}'),
    'Assets/_Project/ScriptableObjects/Buildings/Building_bakery.asset.meta': `guid: ${guid(10)}\n`,
    'Assets/_Project/ScriptableObjects/MiniGames/MiniGame_Football.asset': so('MiniGame_Football', 'MiniGameDef', '  Id: futbol\n  NameKey: game.football.name\n  Category: 1\n  SceneName: Football\n  Levels:\n  - Complexity: 1\n    SpeedMultiplier: 1\n  - Complexity: 2\n    SpeedMultiplier: 1'),
    'Assets/_Project/ScriptableObjects/MiniGames/MiniGame_Football.asset.meta': `guid: ${guid(11)}\n`,
    'Assets/_Project/ScriptableObjects/Regions/Region_spor.asset': so('Region_spor', 'RegionDef', '  Id: spor\n  NameKey: region.spor\n  XpRequired: 300\n  MiniGameIds:\n  - futbol'),
    'Assets/_Project/ScriptableObjects/Regions/Region_spor.asset.meta': `guid: ${guid(12)}\n`,
    // A catalogue every scene loads must not make the football game show up in the town.
    'Assets/_Project/ScriptableObjects/MiniGameCatalog.asset': so('MiniGameCatalog', 'MiniGameCatalog', `  Games:\n  - {fileID: 11400000, guid: ${guid(11)}, type: 2}`),
    'Assets/_Project/ScriptableObjects/MiniGameCatalog.asset.meta': `guid: ${guid(13)}\n`,
    'Assets/_Project/Scenes/Town.unity': scene([['m_Sprite', guid(1)], ['Building', guid(10)], ['Region', guid(12)], ['Catalog', guid(13)]]),
    'Assets/_Project/Scenes/Town.unity.meta': `guid: ${guid(20)}\n`,
    'Assets/_Project/Scenes/Football.unity': scene([['Definition', guid(11)], ['Catalog', guid(13)]]),
    'Assets/_Project/Scenes/Football.unity.meta': `guid: ${guid(21)}\n`,
    'Assets/_Project/Scenes/__IsoPilot.unity': scene([['m_Sprite', guid(2)]]),
    'Assets/_Project/Scenes/__IsoPilot.unity.meta': `guid: ${guid(22)}\n`,
    'Assets/_Project/Scripts/Core/Loc.cs': [
      'static class Loc {',
      '  // Meydan maskotları Fındık ve Puf.',
      '  static void Fill() {',
      '    Add("building.bakery.name", "Fırın", "Bakery");',
      '    Add("game.football.name", "Futbol", "Soccer");',
      '    Add("region.spor", "Spor Sahası", "Sports Field");',
      '    Add("category.sports", "Spor", "Sports");',
      '  }',
      '}',
    ].join('\n'),
    'Assets/TextMesh Pro/Fonts/LiberationSans.ttf': 'x',
  };
  for (const [rel, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), content);
  }
  return dir;
}

test('a Unity project is catalogued from its scenes, ScriptableObjects and string table', async () => {
  const dir = await town();
  try {
    assert.equal(await isUnityProject(dir), true);
    const catalog = await buildUnityCatalog(dir, { title: 'Örnek Oyun' });
    assert.equal(catalog.supported, true);
    assert.equal(catalog.engine, 'unity');
    assert.equal(catalog.gameCount, 1);
    assert.deepEqual(catalog.groups.map(group => [group.id, group.title]), [['platform', 'Örnek Oyun']]);
    const item = rel => catalog.items.find(entry => entry.path === `Assets/_Project/${rel}`);
    assert.ok(!catalog.items.some(entry => entry.path.includes('TextMesh Pro')), 'third-party folders are left out');

    const mascot = item('Art/Mascots/mascot-findik.png');
    assert.equal(mascot.category, 'mascots');
    assert.equal(mascot.title, 'Fındık', 'Turkish letters come back from the code');
    assert.deepEqual([mascot.width, mascot.height], [30, 40]);
    assert.deepEqual(mascot.areas.map(area => [area.screen, area.owner]), [['Kasaba', 'Kasaba']]);
    assert.equal(mascot.uses[0].key, 'Sprite');

    const bakery = item('ScriptableObjects/Buildings/Building_bakery.asset');
    assert.equal(bakery.category, 'buildings');
    assert.equal(bakery.title, 'Fırın');
    assert.equal(bakery.unlock, 12);
    assert.equal(bakery.detail, '500 altın');
    assert.equal(bakery.color, '#ff8000');
    assert.equal(bakery.series.title, 'Binalar');
    assert.equal(bakery.mentions[0].defines, true);
    assert.equal(bakery.art, 'none', 'an empty Sprite field: the game paints a placeholder');

    const football = item('ScriptableObjects/MiniGames/MiniGame_Football.asset');
    assert.equal(football.category, 'minigames');
    assert.equal(football.title, 'Futbol');
    assert.equal(football.tag, 'Spor');
    assert.match(football.detail, /2 seviye/);
    assert.deepEqual(football.series, { title: 'Spor Sahası', note: '300 XP ile açılır', order: 0 });
    assert.deepEqual(football.areas.map(area => area.screen), ['Futbol'], 'the catalogue in the town scene does not count');
    assert.equal(item('ScriptableObjects/Regions/Region_spor.asset').detail, '300 XP ile açılır · Futbol');
    assert.equal(item('ScriptableObjects/MiniGameCatalog.asset').category, 'settings');

    // Lights: a test scene only (amber), a data file only (blue), nothing (red), the app icon (green).
    const oven = item('Art/TownV2/prop-oven.png');
    assert.deepEqual([oven.category, oven.bundled, oven.areas.length], ['props', true, 0]);
    const tile = item('Art/TownV2/path-end-n.png');
    assert.deepEqual([tile.category, tile.used, tile.bundled], ['tiles', true, false]);
    assert.equal(tile.mentions[0].property, 'file');
    const fence = item('Art/TownV2/kayip-fence-left.png');
    assert.deepEqual([fence.category, fence.used], ['fences', false]);
    const icon = item('Art/AppIcon/app-icon-1024.png');
    assert.deepEqual([icon.category, icon.areas[0].screen], ['icons', 'Uygulama simgesi ve açılış']);
    assert.equal(catalog.groups[0].cover, icon.path);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a work scene counts as the game and only mini game scenes of the build still count', async () => {
  const dir = await town();
  try {
    await mkdir(path.join(dir, '.atolye'), { recursive: true });
    await writeFile(path.join(dir, '.atolye', 'varliklar.json'), JSON.stringify({ workScenes: ['Assets/_Project/Scenes/__IsoPilot.unity'], buildScenes: 'games' }));
    const catalog = await buildUnityCatalog(dir, { title: 'Örnek Oyun' });
    const item = rel => catalog.items.find(entry => entry.path === `Assets/_Project/${rel}`);
    assert.deepEqual(item('Art/TownV2/prop-oven.png').areas.map(area => area.owner), ['Geliştirmede (henüz derlenmedi)']);
    assert.deepEqual(item('Art/Mascots/mascot-findik.png').areas, [], 'the old town scene is left out of use');
    assert.deepEqual(item('ScriptableObjects/MiniGames/MiniGame_Football.asset').areas.map(area => area.screen), ['Futbol']);
    // Card counters agree with the unused list: a file no counted scene reaches.
    const unused = catalog.items.filter(entry => !entry.areas.length).length;
    assert.equal(catalog.groups.find(group => group.id === 'platform').unused + (catalog.groups.find(group => group.id === 'futbol')?.unused || 0), unused);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('Unity categories', () => {
  assert.equal(unityCategoryOf('_Project/Art/TownV2/Pilot3D/garden-plate-golf-a.png', 'image'), 'tiles');
  assert.equal(unityCategoryOf('_Project/Art/TownV2/tennis-fence-back.png', 'image'), 'fences');
  assert.equal(unityCategoryOf('_Project/Art/TownV2/mescid.png', 'image'), 'building-art');
  assert.equal(unityCategoryOf('_Project/Art/TownV2/Pilot3D/sports-plot.png', 'image'), 'tiles');
  assert.equal(unityCategoryOf('_Project/Audio/click.wav', 'audio'), 'sounds');
});
