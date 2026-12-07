import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { CATALOG_KINDS, CATALOG_LIMITS, categoryOf, imageSize } from './asset-catalog.mjs';
import { say } from './util.mjs';

// The asset catalogue of a Unity project, in the same shape as the Expo one so the Assets screen
// draws it the same way. Files under Assets/ are read with their .meta GUIDs; scenes, prefabs and
// ScriptableObjects that name a GUID are the places of use, and a scene in the build settings is a
// screen. The project's own ScriptableObjects (buildings, mini games, regions…) are catalogued
// too, named through the string table their NameKey points to. Read-only and local; no AI tokens.

// Built on first use: asset-catalog.mjs imports this module, so its exports are not ready at load time.
let kinds = null;
const kindOf = extension => (kinds ||= new Map(Object.entries(CATALOG_KINDS).flatMap(([kind, extensions]) => extensions.map(value => [value, kind])))).get(extension);
// Text YAML files that can point at other files by GUID.
const REFERRERS = new Set(['.unity', '.prefab', '.asset', '.mat', '.controller', '.overridecontroller', '.anim', '.spriteatlas', '.spriteatlasv2', '.playable', '.mixer', '.lighting']);
// Third-party and recovery folders: not the game's own assets.
const SKIPPED = /^(?:textmesh pro|plugins|_recovery|samples|thirdparty|third party|asset store|editor default resources)$/i;
const YAML_BYTES = 24 * 1024 * 1024;

const slash = value => value.split(path.sep).join('/');
const norm = value => String(value).toLowerCase().replace(/[^a-z0-9]/g, '');
const prettify = stem => stem.replace(/[-_]+/g, ' ').replace(/([a-zçğıöşü])([A-ZÇĞİÖŞÜ])/g, '$1 $2').replace(/\s+/g, ' ').trim().replace(/^\p{L}/u, letter => letter.toLocaleUpperCase('tr'));

/** Whether a folder is a Unity project (Assets/ beside ProjectSettings/). */
export async function isUnityProject(projectRoot) {
  const entries = await readdir(projectRoot, { withFileTypes: true }).catch(() => []);
  return entries.some(entry => entry.isDirectory() && entry.name === 'ProjectSettings') && entries.some(entry => entry.isDirectory() && entry.name === 'Assets');
}

async function walk(dir, visit, depth = 0) {
  if (depth > CATALOG_LIMITS.depth) return;
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name.endsWith('~')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (!SKIPPED.test(entry.name)) await walk(full, visit, depth + 1); continue; }
    if (entry.isFile()) await visit(full, entry.name);
  }
}

/** Which scenes count as the game, from the project's .atolye/varliklar.json:
 * { "workScenes": ["Assets/.../__IsoPilot3D.unity"], "buildScenes": "games" }. Work scenes are built in but not
 * ticked for the build yet; their files count as in use. buildScenes says which ticked scenes still count:
 * "all" (default), "games" (only mini game scenes; the town is being remade in a work scene) or "none". */
async function sceneConfig(projectRoot) {
  const config = await readFile(path.join(projectRoot, '.atolye', 'varliklar.json'), 'utf8').then(JSON.parse).catch(() => null);
  return {
    work: Array.isArray(config?.workScenes) ? config.workScenes.filter(value => typeof value === 'string') : [],
    build: ['all', 'games', 'none'].includes(config?.buildScenes) ? config.buildScenes : 'all',
  };
}

/** Scenes ticked in File › Build Settings, in order. */
async function buildScenes(projectRoot) {
  const text = await readFile(path.join(projectRoot, 'ProjectSettings', 'EditorBuildSettings.asset'), 'utf8').catch(() => '');
  return [...text.matchAll(/-\s+enabled:\s*1\s*\n\s*path:\s*(.+)/g)].map(match => match[1].trim());
}

/** The product name from ProjectSettings ("\xD6rnek Oyun" is YAML-escaped). */
async function productName(projectRoot) {
  const text = await readFile(path.join(projectRoot, 'ProjectSettings', 'ProjectSettings.asset'), 'utf8').catch(() => '');
  const raw = /^\s*productName:\s*(.+)$/m.exec(text)?.[1]?.trim();
  if (!raw) return null;
  if (!raw.startsWith('"')) return raw;
  return raw.slice(1, -1).replace(/\\x([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))).replace(/\\u([0-9a-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))).replace(/\\(.)/g, '$1');
}

/** A ScriptableObject's fields: `Key: value` lines at the MonoBehaviour's top level, plus string lists. */
function soFields(text) {
  const fields = {};
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const match = /^ {2}([\w]+):\s?(.*)$/.exec(lines[index]);
    if (!match) continue;
    const [, key, value] = match;
    if (value === '') {
      const list = [];
      // One entry per "  - " line; deeper lines are the rest of an entry ("    SpeedMultiplier: 1").
      while (index + 1 < lines.length && /^ {2}(?:- | {2})/.test(lines[index + 1])) { const line = lines[++index]; if (/^ {2}- /.test(line)) list.push(line.replace(/^ {2}- /, '').trim()); }
      fields[key] = list;
    } else fields[key] = value.trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return fields;
}

const hex = channel => Math.round(Math.max(0, Math.min(1, Number(channel) || 0)) * 255).toString(16).padStart(2, '0');
/** "{r: 0.98, g: 0.525, b: 0.412, a: 1}" → "#fa8669". */
function colorOf(value) {
  const match = /r:\s*([\d.]+),\s*g:\s*([\d.]+),\s*b:\s*([\d.]+)/.exec(value || '');
  return match ? `#${hex(match[1])}${hex(match[2])}${hex(match[3])}` : null;
}

/** Localised strings: `Add("building.bakery.name", "Fırın", "Bakery")`-style lines in the code, key → { text, file, line }. */
function stringTable(code) {
  const table = new Map();
  for (const file of code) {
    file.lines.forEach((line, index) => {
      const match = /"([\w.-]+\.[\w.-]+)"\s*,\s*"((?:[^"\\]|\\.)+)"/.exec(line);
      if (match && !table.has(match[1])) table.set(match[1], { text: match[2].replace(/\\(.)/g, '$1'), file: file.rel, line: index + 1 });
    });
  }
  return table;
}

const FOLD = { ç: 'c', ğ: 'g', ı: 'i', i̇: 'i', ö: 'o', ş: 's', ü: 'u' };
const fold = word => word.toLocaleLowerCase('tr').replace(/[çğıöşü]/g, letter => FOLD[letter]);
/** Turkish spellings the code uses ("Fındık", "Mırmır"), by their ASCII form, so file names written
 * without the letters ("mascot-findik") get them back in titles. */
function turkishWords(code) {
  const counts = new Map();
  for (const file of code) for (const match of file.text.matchAll(/\p{L}{3,}/gu)) {
    const word = match[0];
    if (!/[çğıöşüÇĞİÖŞÜ]/.test(word)) continue;
    const key = fold(word);
    const entry = counts.get(key) || new Map();
    entry.set(word.toLocaleLowerCase('tr'), (entry.get(word.toLocaleLowerCase('tr')) || 0) + 1);
    counts.set(key, entry);
  }
  return new Map([...counts].map(([key, spellings]) => [key, [...spellings].sort((a, b) => b[1] - a[1])[0][0]]));
}

// Categories of the project's ScriptableObjects, by their class.
const SO_CATEGORY = [[/Building/i, 'buildings'], [/MiniGame(?!Catalog)/i, 'minigames'], [/Region/i, 'regions']];
const MINIGAME_CATEGORIES = [['Puzzle', 'category.puzzle', '#A78BFA'], ['Sports', 'category.sports', '#34D399'], ['Business', 'category.business', '#F59E0B'], ['Action', 'category.action', '#F43F5E'], ['Art', 'category.art', '#F472B6'], ['TwoPlayer', 'category.twoplayer', '#60A5FA']];
const BUILDING_TABS = [say('Buildings', 'Binalar'), say('Nature', 'Doğa'), say('Decor', 'Süsleme')];

/** The category of one image, sound or data file in a Unity project. */
export function unityCategoryOf(rel, kind) {
  const lower = rel.toLowerCase();
  const folders = lower.split('/').slice(0, -1);
  const stem = lower.split('/').at(-1).replace(/\.[^.]+$/, '');
  const inFolder = pattern => folders.some(name => pattern.test(name));
  if (kind === 'image') {
    if (inFolder(/^(?:mascots?|maskot(?:lar)?|characters?|karakter(?:ler)?)$/) || /^mascot[-_]/.test(stem)) return 'mascots';
    if (inFolder(/^(?:app-?icons?|icons?|splash)$/) || /(?:^|[-_])app-?icon/.test(stem)) return 'icons';
    if (/(?:^|[-_])fences?(?:$|[-_])|(?:^|[-_])cit(?:$|[-_])/.test(stem)) return 'fences';
    if (inFolder(/^props?$/) || /^prop[-_]/.test(stem)) return 'props';
    if (inFolder(/^(?:tiles?|ground|zemin)$/) || /^(?:path|road|track|garden-plate|plaza|plot|grass|tile|pavement)(?:$|[-_])|[-_](?:plot|tile)$/.test(stem)) return 'tiles';
    if (inFolder(/^(?:buildings?|binalar|town\w*|kasaba\w*)$/)) return 'building-art';
  }
  return categoryOf(rel, kind, []);
}

/** Display names for scenes that are not mini games. */
const SCENE_WORDS = {
  Boot: ['Startup', 'Açılış'], Town: ['Town', 'Kasaba'], AgeGate: ['Age gate', 'Yaş seçimi'], Menu: ['Menu', 'Menü'], Main: ['Main', 'Ana sahne'],
  TownV2Preview: ['Town V2 preview', 'Kasaba V2 önizleme'], TownV2PreviewIso: ['Town V2 iso preview', 'Kasaba V2 iso önizleme'], SampleScene: ['Sample scene', 'Örnek sahne'],
};

/** The whole catalogue of a Unity project, shaped like buildCatalog's. */
export async function buildUnityCatalog(projectRoot, { title } = {}) {
  const assetsDir = path.join(projectRoot, 'Assets');
  const media = [], referrers = [], code = [], objects = [];
  const guidOf = new Map(); // guid → rel
  let truncated = false;
  await walk(assetsDir, async (full, name) => {
    const extension = path.extname(name).toLowerCase();
    const rel = slash(path.relative(projectRoot, full));
    if (extension === '.meta') {
      const text = await readFile(full, 'utf8').catch(() => '');
      const guid = /^guid:\s*([0-9a-f]{32})/m.exec(text)?.[1];
      if (guid) guidOf.set(guid, rel.slice(0, -5));
      return;
    }
    if (extension === '.cs') {
      if (code.length >= CATALOG_LIMITS.code) return;
      const info = await stat(full).catch(() => null);
      if (!info || info.size > CATALOG_LIMITS.codeBytes) return;
      const text = await readFile(full, 'utf8').catch(() => '');
      code.push({ rel, text, lines: text.split(/\r?\n/) });
      return;
    }
    if (REFERRERS.has(extension)) {
      const info = await stat(full).catch(() => null);
      if (info && info.size <= YAML_BYTES) referrers.push({ rel, full, extension, size: info.size, mtime: info.mtimeMs });
    }
    const kind = kindOf(extension);
    if (kind) {
      if (media.length >= CATALOG_LIMITS.assets) { truncated = true; return; }
      media.push({ rel, full, kind, extension });
    }
  });

  for (const entry of await readdir(path.join(projectRoot, 'ProjectSettings'), { withFileTypes: true }).catch(() => [])) {
    if (!entry.isFile() || !entry.name.endsWith('.asset')) continue;
    const full = path.join(projectRoot, 'ProjectSettings', entry.name);
    const info = await stat(full).catch(() => null);
    if (info && info.size <= YAML_BYTES) referrers.push({ rel: `ProjectSettings/${entry.name}`, full, extension: '.asset', size: info.size, mtime: info.mtimeMs });
  }

  // Who points at whom: target rel → [{ file, line, key }], one entry per referring file.
  const refs = new Map();
  const yaml = new Map();
  for (const referrer of referrers) {
    const text = await readFile(referrer.full, 'utf8').catch(() => '');
    if (!text.startsWith('%YAML')) continue;
    yaml.set(referrer.rel, text);
    const seen = new Set();
    const lines = text.split('\n');
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      if (!line.includes('guid:')) continue;
      for (const match of line.matchAll(/guid:\s*([0-9a-f]{32})/g)) {
        const target = guidOf.get(match[1]);
        if (!target || target === referrer.rel || seen.has(target)) continue;
        if (/^\s*m_Script:/.test(line)) continue;
        seen.add(target);
        const key = /^\s*-?\s*([\w]+):/.exec(line)?.[1]?.replace(/^m_/, '') || null;
        const list = refs.get(target) || [];
        list.push({ file: referrer.rel, line: index + 1, key });
        refs.set(target, list);
      }
    }
  }

  // The project's own ScriptableObjects (a class from its code, not a Unity package).
  for (const [rel, text] of yaml) {
    if (!rel.endsWith('.asset')) continue;
    const identifier = /^\s*m_EditorClassIdentifier:\s*(\S+)/m.exec(text)?.[1] || '';
    if (!identifier.includes('::') || /^Unity[.\w]*::/.test(identifier)) continue;
    const className = identifier.split('::').pop().split('.').pop();
    objects.push({ rel, text, className, fields: soFields(text) });
  }

  const strings = stringTable(code);
  const words = turkishWords(code);
  const turkish = title => title.split(' ').map(word => { const found = words.get(fold(word)); return found ? (/^\p{Lu}/u.test(word) ? found.replace(/^\p{L}/u, letter => letter.toLocaleUpperCase('tr')) : found) : word; }).join(' ');
  const tr = key => (key && strings.get(key)?.text) || null;
  const build = await buildScenes(projectRoot);
  const inBuild = new Set(build);
  const scenesConfig = await sceneConfig(projectRoot);
  const inWork = new Set(scenesConfig.work);

  // Mini games and regions, from their definitions.
  const games = objects.filter(object => /MiniGame/i.test(object.className) && !/Catalog/i.test(object.className) && object.fields.Id).map(object => {
    const category = MINIGAME_CATEGORIES[Number(object.fields.Category) || 0] || MINIGAME_CATEGORIES[0];
    return { id: object.fields.Id, scene: object.fields.SceneName || '', title: tr(object.fields.NameKey) || prettify(object.fields.Id), category: tr(category[1]) || category[0], color: category[2], rel: object.rel };
  });
  const regions = objects.filter(object => /Region/i.test(object.className) && object.fields.Id).map((object, index) => ({ id: object.fields.Id, title: tr(object.fields.NameKey) || prettify(object.fields.Id), xp: Number(object.fields.XpRequired) || 0, games: Array.isArray(object.fields.MiniGameIds) ? object.fields.MiniGameIds : [], index, rel: object.rel }))
    .sort((a, b) => a.xp - b.xp || a.index - b.index);
  const gameOfScene = new Map(games.filter(game => game.scene).map(game => [norm(game.scene), game]));
  const regionOfGame = new Map(regions.flatMap(region => region.games.map(id => [id, region])));

  const sceneOf = rel => {
    const stem = rel.split('/').at(-1).replace(/\.unity$/, '');
    const game = gameOfScene.get(norm(stem));
    const counted = inBuild.has(rel) && (scenesConfig.build === 'all' || (scenesConfig.build === 'games' && !!game));
    const work = !counted && inWork.has(rel);
    const built = counted || work;
    const words = SCENE_WORDS[stem];
    const screen = game ? game.title : words ? say(...words) : prettify(stem.replace(/^_+/, ''));
    const owner = !built ? (inBuild.has(rel) ? say('Old scenes (left out of use)', 'Eski sahneler (kullanım dışı)') : say('Test scenes (not in the build)', 'Deneme sahneleri (derlemede yok)')) : work ? say('In development (not built yet)', 'Geliştirmede (henüz derlenmedi)') : game ? say('Mini games', 'Mini oyunlar') : say('Town', 'Kasaba');
    return { file: rel, screen, owner, built, scope: game ? 'game' : built ? 'platform' : 'app', game: game ? game.id : null };
  };

  const settingsArea = rel => ({ file: rel, screen: /ProjectSettings\.asset$/.test(rel) ? say('App icon and splash', 'Uygulama simgesi ve açılış') : prettify(rel.split('/').at(-1).replace(/\.asset$/, '')), owner: say('App', 'Uygulama'), built: true, scope: 'app', game: null });

  /** Scenes that reach a file: directly, or through the prefabs and assets that hold it. A path through
   * another ScriptableObject (a catalogue every scene loads) is loose and only counts when nothing firmer does. */
  const scenesOf = rel => {
    const firm = new Map(), loose = new Map();
    const seen = new Set([rel]);
    let level = [{ rel, loose: false }];
    for (let depth = 0; level.length && depth < 5; depth++) {
      const next = [];
      for (const target of level) for (const ref of refs.get(target.rel) || []) {
        if (seen.has(ref.file)) continue;
        seen.add(ref.file);
        const place = ref.file.endsWith('.unity') ? sceneOf(ref.file) : ref.file.startsWith('ProjectSettings/') ? settingsArea(ref.file) : null;
        if (place) (target.loose ? loose : firm).set(ref.file, place);
        else next.push({ rel: ref.file, loose: target.loose || ref.file.endsWith('.asset') });
      }
      level = next;
    }
    return [...(firm.size ? firm : loose).values()];
  };

  // Every quoted string in the code and the data files, by its last path part ("…/Circle128.png" → circle128.png).
  const literals = new Map();
  const jsonFiles = media.filter(file => file.kind === 'data' && file.extension === '.json');
  const texts = [...code, ...await Promise.all(jsonFiles.map(async file => { const text = await readFile(file.full, 'utf8').catch(() => ''); return { rel: file.rel, text, lines: text.split(/\r?\n/) }; }))];
  for (const file of texts) {
    file.lines.forEach((line, index) => {
      if (/^\s*\/\//.test(line)) return;
      for (const match of line.matchAll(/"([^"\\\n]{3,160})"/g)) {
        const last = match[1].split('/').at(-1).toLowerCase();
        const list = literals.get(last) || [];
        if (list.length < 24 && !list.some(entry => entry.file === file.rel && entry.line === index + 1)) list.push({ file: file.rel, line: index + 1, property: /"?([\w$]+)"?\s*[:=]\s*$/.exec(line.slice(0, match.index))?.[1] || null });
        literals.set(last, list);
      }
    });
  }
  const placeOf = rel => {
    const game = games.find(entry => rel.split('/').some(part => norm(part) === norm(entry.scene) || norm(part) === norm(entry.id)));
    return game ? { scope: 'game', game: game.id } : { scope: 'platform', game: null };
  };

  // Files moved out of Assets into an archive folder keep their GUIDs, so a definition that still
  // points at one can say where its picture went.
  const archived = new Map();
  for (const entry of await readdir(projectRoot, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory() || !/archive|ar[sş]iv|yedek|backup/i.test(entry.name)) continue;
    await walk(path.join(projectRoot, entry.name), async full => {
      if (!full.endsWith('.meta')) return;
      const id = /^guid:\s*([0-9a-f]{32})/m.exec(await readFile(full, 'utf8').catch(() => ''))?.[1];
      if (id) archived.set(id, slash(path.relative(projectRoot, full)).slice(0, -5));
    });
  }

  const items = [];
  const addItem = async (rel, full, kind, extension) => {
    const info = await stat(full).catch(() => null);
    if (!info) return null;
    const item = { path: rel, name: path.basename(rel), kind, ext: extension.slice(1), size: info.size, mtime: info.mtimeMs };
    if (kind === 'image') Object.assign(item, await imageSize(full) || {});
    items.push(item);
    return item;
  };
  const usesOf = rel => (refs.get(rel) || []).map(ref => ({ file: ref.file, line: ref.line, key: ref.key, ...(ref.file.endsWith('.unity') ? { scope: sceneOf(ref.file).scope, game: sceneOf(ref.file).game } : placeOf(ref.file)) }));
  const finish = (item, areas) => {
    const built = areas.filter(area => area.built);
    item.areas = built.map(({ built: _, ...area }) => area);
    item.bundled = item.uses.length > 0 || /(?:^|\/)Resources\//.test(item.path);
    item.used = item.bundled || item.mentions.length > 0;
    // A file only one mini game's scenes use belongs to that game; everything else is the town's.
    const own = new Set(built.map(area => area.game));
    const folderGame = placeOf(item.path).game;
    item.group = folderGame || (own.size === 1 && [...own][0]) || 'platform';
  };

  for (const file of media) {
    const item = await addItem(file.rel, file.full, file.kind, file.extension);
    if (!item) continue;
    const stem = item.name.replace(/\.[^.]+$/, '');
    item.title = turkish(prettify(stem.replace(/^(?:mascot|maskot|prop|building|bina)[-_]/i, '')));
    item.uses = usesOf(item.path);
    const named = [...(literals.get(item.name.toLowerCase()) || []), ...(stem.length >= 4 ? literals.get(stem.toLowerCase()) || [] : [])];
    item.mentions = named.filter((entry, index) => entry.file !== item.path && named.findIndex(other => other.file === entry.file && other.line === entry.line) === index).slice(0, CATALOG_LIMITS.mentions)
      .map(entry => ({ file: entry.file, line: entry.line, property: entry.property, label: null, detail: null, defines: false, ...placeOf(entry.file) }));
    item.category = unityCategoryOf(item.path.replace(/^Assets\//, ''), item.kind);
    finish(item, scenesOf(item.path));
  }

  for (const object of objects) {
    const full = path.join(projectRoot, object.rel);
    const item = await addItem(object.rel, full, 'data', '.asset');
    if (!item) continue;
    const { fields } = object;
    const named = strings.get(fields.NameKey || '');
    item.title = named?.text || prettify(String(fields.m_Name || item.name.replace(/\.asset$/, '')).replace(/^(?:Building|MiniGame|Region|Difficulty)_/, ''));
    item.category = SO_CATEGORY.find(([pattern]) => pattern.test(object.className))?.[1] || 'settings';
    item.uses = usesOf(item.path);
    item.mentions = named ? [{ file: named.file, line: named.line, property: null, label: named.text, detail: null, defines: true, ...placeOf(named.file) }] : [];
    item.className = object.className;
    const color = colorOf(fields.Color);
    if (color) item.color = color;
    // The first picture it points at (a building's Sprite) stands in for it.
    const picture = [...object.text.matchAll(/guid:\s*([0-9a-f]{32})/g)].map(match => guidOf.get(match[1])).find(rel => rel && kindOf(path.extname(rel).toLowerCase()) === 'image');
    if (picture) item.preview = picture;
    else {
      // A picture field left empty (the game paints a placeholder) or pointing at a file that is gone.
      const fields = [...object.text.matchAll(/^ {2}\w*(?:Sprite|Icon|Image|Texture|Picture)\w*:\s*\{fileID:\s*-?\d+(?:,\s*guid:\s*([0-9a-f]{32}))?/gim)];
      const lost = fields.map(match => match[1]).find(id => id && !guidOf.has(id));
      if (lost) { item.art = 'missing'; if (archived.has(lost)) item.archived = item.preview = archived.get(lost); }
      else if (fields.length) item.art = 'none';
    }
    if (item.category === 'buildings') {
      const tab = Number(fields.Tab) || 0;
      item.series = { title: BUILDING_TABS[tab] || BUILDING_TABS[0], note: null, order: tab };
      const stars = Number(fields.RequiredStars) || 0;
      item.unlock = stars > 0 ? stars : 'open';
      if (fields.Price) item.detail = say(`${fields.Price} gold`, `${fields.Price} altın`);
    } else if (item.category === 'minigames') {
      const game = games.find(entry => entry.rel === object.rel);
      const region = regionOfGame.get(fields.Id);
      item.series = region ? { title: region.title, note: region.xp ? say(`Opens at ${region.xp} XP`, `${region.xp} XP ile açılır`) : say('Open from the start', 'Baştan açık'), order: regions.indexOf(region) } : { title: say('Not in a region', 'Bölgesi yok'), note: say('No region lists this game', 'Hiçbir bölge bu oyunu listelemiyor'), order: 999 };
      const levels = Array.isArray(fields.Levels) ? fields.Levels.length : 0;
      item.tag = game?.category || null;
      item.detail = [game?.category, fields.SceneName ? say(`${fields.SceneName} scene`, `${fields.SceneName} sahnesi`) : null, levels ? say(`${levels} levels`, `${levels} seviye`) : null].filter(Boolean).join(' · ');
    } else if (item.category === 'regions') {
      const region = regions.find(entry => entry.rel === object.rel);
      const names = (region?.games || []).map(id => games.find(game => game.id === id)?.title || id);
      item.detail = [region?.xp ? say(`Opens at ${region.xp} XP`, `${region.xp} XP ile açılır`) : say('Open from the start', 'Baştan açık'), names.length ? names.join(', ') : null].filter(Boolean).join(' · ');
      item.order = region ? regions.indexOf(region) : 999;
    } else {
      item.detail = prettify(object.className);
    }
    finish(item, scenesOf(item.path));
    // Definitions are the town's catalogue, whatever scene opens them.
    item.group = 'platform';
  }
  // A picture a definition points at is called by that definition's name (building-house.png → Küçük Ev).
  for (const definition of items) {
    const picture = definition.preview && items.find(item => item.path === definition.preview && item.kind === 'image');
    if (picture) picture.title = definition.title;
  }
  items.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  const CATEGORY_ORDER = ['buildings', 'minigames', 'regions', 'mascots', 'building-art', 'props', 'fences', 'tiles', 'characters', 'backgrounds', 'cards', 'logos', 'buttons', 'objects', 'emoji', 'icons', 'sounds', 'music', 'videos', 'models', 'fonts', 'data', 'settings', 'sources'];
  const initials = text => text.split(/\s+/).filter(word => /^\p{Lu}/u.test(word)).map(word => word[0]).join('').slice(0, 3) || text.slice(0, 2).toLocaleUpperCase('tr');
  const name = title || await productName(projectRoot) || path.basename(projectRoot);
  const groups = [{ id: 'platform', title: name, kind: 'platform', color: null, short: initials(name) }, ...games.map(game => ({ id: game.id, title: game.title, kind: 'game', color: game.color, short: initials(game.title) }))]
    .map(group => {
      const own = items.filter(item => item.group === group.id);
      const categories = CATEGORY_ORDER.filter(id => own.some(item => item.category === id)).map(id => ({ id, count: own.filter(item => item.category === id).length, unused: own.filter(item => item.category === id && !item.areas.length).length }));
      const picture = predicate => own.find(item => item.kind === 'image' && predicate(item))?.path || null;
      const cover = picture(item => item.category === 'icons') || picture(item => item.category === 'building-art') || picture(item => item.category === 'mascots') || picture(() => true);
      return { ...group, count: own.length, unused: own.filter(item => !item.areas.length).length, cover, categories };
    }).filter(group => group.count > 0);
  return { supported: true, engine: 'unity', assetsRoot: 'Assets', groups, items, truncated, gameCount: games.length };
}
