import { open, readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { say } from './util.mjs';
import { buildUnityCatalog, isUnityProject } from './asset-catalog-unity.mjs';

// The asset catalogue of an Expo / React Native project: every file under its `assets/` folder,
// grouped by the game it belongs to (a folder that matches `src/games/<id>`) and sorted into
// categories (badges, avatars, backgrounds, character poses, buttons, sounds, music…). The code
// is read to find where each file is used: the `require()` that bundles it, the registry key it
// sits under, and the screens that reach that registry through imports. Labels such as a badge's
// name or an avatar's unlock come from the object literal that names the file's key. Read-only and
// local; nothing here costs AI tokens.

export const CATALOG_KINDS = {
  image: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg'],
  audio: ['.wav', '.ogg', '.mp3', '.m4a', '.flac', '.aac'],
  video: ['.mp4', '.webm', '.mov'],
  model: ['.glb', '.gltf', '.fbx', '.obj'],
  font: ['.ttf', '.otf', '.woff', '.woff2'],
  data: ['.json', '.txt', '.csv'],
};
const KIND_OF = new Map(Object.entries(CATALOG_KINDS).flatMap(([kind, extensions]) => extensions.map(extension => [extension, kind])));
const CODE = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs']);
const SKIPPED = new Set(['node_modules', 'android', 'ios', 'build', 'dist', '__tests__', '__mocks__']);
export const CATALOG_LIMITS = { assets: 5000, code: 4000, codeBytes: 2 * 1024 * 1024, depth: 12, areas: 24, mentions: 12 };
// Property names that say "this is the file" rather than which thing it is; the line's id wins.
const GENERIC_KEYS = new Set(['source', 'src', 'image', 'img', 'icon', 'uri', 'file', 'sound', 'audio', 'bg', 'background', 'default', 'asset', 'texture', 'module', 'require']);
const LABEL_FIELDS = ['name', 'label', 'title', 'value', 'displayName'];
const DETAIL_FIELDS = ['cond', 'desc', 'description', 'subtitle', 'hint', 'text'];

const slash = value => value.split(path.sep).join('/');
const norm = value => value.toLowerCase().replace(/[^a-z0-9]/g, '');
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The project's bundled asset folder, or null when the project is not laid out like an Expo app. */
export async function catalogRoot(projectRoot) {
  const entries = await readdir(projectRoot, { withFileTypes: true }).catch(() => []);
  const names = new Set(entries.map(entry => entry.name));
  // Unity keeps its files under "Assets" too; its ProjectSettings folder tells it apart.
  if (names.has('ProjectSettings') || names.has('project.godot')) return null;
  const folder = entries.find(entry => entry.isDirectory() && entry.name === 'assets');
  if (!folder) return null;
  const hasCode = names.has('src') || names.has('app') || [...names].some(name => /^App\.(?:jsx?|tsx?)$/.test(name));
  return hasCode ? path.join(projectRoot, folder.name) : null;
}

/** The app's own name from app.json or app.config.js ("Örnek Oyun"), for the shared group's title. */
async function appName(projectRoot) {
  const json = await readFile(path.join(projectRoot, 'app.json'), 'utf8').then(JSON.parse).catch(() => null);
  const named = json?.expo?.name || json?.name;
  if (typeof named === 'string' && named.trim()) return named.trim();
  for (const file of ['app.config.js', 'app.config.ts']) {
    const text = await readFile(path.join(projectRoot, file), 'utf8').catch(() => '');
    const match = /\bname\s*:\s*(['"`])([^'"`\n]{1,60})\1/.exec(text);
    if (match) return match[2].trim();
  }
  return null;
}

async function walk(dir, visit, { depth = 0, limit = Infinity, count = { value: 0 } } = {}) {
  if (depth > CATALOG_LIMITS.depth || count.value >= limit) return;
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name.startsWith('.') || count.value >= limit) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (!SKIPPED.has(entry.name.toLowerCase())) await walk(full, visit, { depth: depth + 1, limit, count }); continue; }
    if (entry.isFile() && await visit(full, entry.name)) count.value++;
  }
}

/** Width and height from the first bytes of a PNG, JPEG-less WebP or GIF; null when unknown. */
export async function imageSize(file) {
  let handle;
  try {
    handle = await open(file, 'r');
    const head = Buffer.alloc(32);
    const { bytesRead } = await handle.read(head, 0, 32, 0);
    const bytes = head.subarray(0, bytesRead);
    if (bytes.length >= 24 && bytes.readUInt32BE(0) === 0x89504e47) return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
    if (bytes.length >= 10 && bytes.toString('latin1', 0, 3) === 'GIF') return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
    if (bytes.length >= 30 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') {
      const chunk = bytes.toString('latin1', 12, 16);
      if (chunk === 'VP8X') return { width: 1 + bytes.readUIntLE(24, 3), height: 1 + bytes.readUIntLE(27, 3) };
      if (chunk === 'VP8L') { const bits = bytes.readUInt32LE(21); return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }; }
      if (chunk === 'VP8 ') return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
    }
  } catch { /* unreadable: no size */ } finally { await handle?.close().catch(() => {}); }
  return null;
}

// ── Reading the code ──

/** Code files of the app: top-level entry files plus everything under src/ and app/. */
async function codeFiles(projectRoot) {
  const files = [];
  const add = async full => {
    if (!CODE.has(path.extname(full).toLowerCase())) return false;
    const info = await stat(full).catch(() => null);
    if (!info || info.size > CATALOG_LIMITS.codeBytes) return false;
    const text = await readFile(full, 'utf8').catch(() => '');
    files.push({ full, rel: slash(path.relative(projectRoot, full)), text, lines: text.split(/\r?\n/) });
    return true;
  };
  for (const entry of await readdir(projectRoot, { withFileTypes: true }).catch(() => [])) if (entry.isFile()) await add(path.join(projectRoot, entry.name));
  const count = { value: files.length };
  for (const folder of ['src', 'app']) await walk(path.join(projectRoot, folder), full => add(full), { limit: CATALOG_LIMITS.code, count });
  return files;
}

/** The top-level declaration a line belongs to (`export const BADGE_IMAGES = {` above it). */
function bindingAt(lines, index) {
  for (let at = index; at >= 0; at--) {
    const match = /^(?:export\s+(?:default\s+)?)?(?:const|let|var|function\*?|class)\s+([\w$]+)/.exec(lines[at]);
    if (match) return match[1];
    if (at < index && /^(?:export\s+default\b|module\.exports)/.test(lines[at])) return 'default';
  }
  return null;
}

/** The key a file sits under on its require line: `dedektif: require(…)`, `const X = require(…)` or the line's `id: '…'`. */
function keyOf(line, at) {
  const before = line.slice(0, at);
  const id = /\b(?:id|key)\s*:\s*['"]([^'"]+)['"]/.exec(line)?.[1];
  const property = /(['"]?)([\w$-]+)\1\s*:\s*$/.exec(before)?.[2];
  const constant = /(?:const|let|var)\s+([\w$]+)\s*=\s*$/.exec(before)?.[1];
  if (property && !GENERIC_KEYS.has(property)) return property;
  return id || constant || property || null;
}

function resolveModule(fromDir, specifier, byFull) {
  const base = path.resolve(fromDir, specifier);
  for (const candidate of [base, ...[...CODE].map(extension => base + extension), ...[...CODE].map(extension => path.join(base, 'index' + extension))]) {
    const found = byFull.get(candidate.toLowerCase());
    if (found) return found;
  }
  return null;
}

/** Uses of asset files and the import graph between code files. */
function readCode(projectRoot, files, assetsByFull) {
  const byFull = new Map(files.map(file => [file.full.toLowerCase(), file]));
  const uses = new Map(); // asset rel → [{ file, line, key, binding }]
  const importers = new Map(); // code rel → Set of code rels importing it
  const literal = /(['"`])((?:(?!\1)[^\\\n]|\\.)+)\1/g;
  for (const file of files) {
    const dir = path.dirname(file.full);
    const lines = file.lines;
    lines.forEach((line, index) => {
      if (/^\s*(?:\/\/|\*|\/\*)/.test(line)) return;
      for (const match of line.matchAll(literal)) {
        const value = match[2];
        if (value.includes('${')) continue;
        const extension = path.extname(value).toLowerCase();
        if (KIND_OF.has(extension)) {
          const candidates = [path.resolve(dir, value), path.resolve(projectRoot, value.replace(/^\.\//, ''))];
          const asset = candidates.map(candidate => assetsByFull.get(candidate.toLowerCase())).find(Boolean);
          if (!asset) continue;
          const at = line.lastIndexOf('require', match.index) >= 0 ? line.lastIndexOf('require', match.index) : match.index;
          const constant = /^\s*(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*=\s*require/.exec(line)?.[1];
          const list = uses.get(asset.rel) || [];
          list.push({ file: file.rel, line: index + 1, key: keyOf(line, at), binding: constant || bindingAt(lines, index) });
          uses.set(asset.rel, list);
        } else if (value.startsWith('.') && /\b(?:from|require|import)\b/.test(line)) {
          const target = resolveModule(dir, value, byFull);
          if (!target || target === file) continue;
          if (!importers.has(target.rel)) importers.set(target.rel, new Set());
          importers.get(target.rel).add(file.rel);
        }
      }
    });
  }
  return { uses, importers };
}

// ── Where a file is used ──

const SCREEN_FILE = /(?:Page|Screen|Modal|Overlay|Sheet|Dialog)(?:\.style)?\.[jt]sx?$/;
const APP_FILE = /^App\.[jt]sx?$/;
const CONFIG_FILE = /^app\.(?:config\.[jt]s|json)$/;
// App.js imports nearly everything, so it only counts as a place of use when it requires the file itself.
// A screen: a pages/ or screens/ file, a *Page / *Modal… file, or a file with its own X.style.js
// outside components/ (src/platform/PlatformHome.js beside PlatformHome.style.js).
export const isScreen = (rel, styled = new Set()) => /(?:^|\/)(?:pages|screens)\//i.test(rel) || SCREEN_FILE.test(rel) || (styled.has(rel) && !/(?:^|\/)components\//i.test(rel));

const words = new Map();
const wordPattern = word => { if (!words.has(word)) words.set(word, new RegExp(`(?<![\\w$])${escape(word)}(?![\\w$])`, 'g')); const pattern = words.get(word); pattern.lastIndex = 0; return pattern; };
const mentionsWord = (text, word) => wordPattern(word).test(text);
const mentionsAny = (text, list) => list.some(word => mentionsWord(text, word));
function mentionsKey(text, key) {
  const k = escape(key);
  return new RegExp(`['"\`]${k}['"\`]|\\.${k}(?![\\w$-])|(?<![\\w$-])${k}\\s*[:,}\\]]`).test(text);
}

const METHODS = new Set(['map', 'find', 'filter', 'forEach', 'some', 'every', 'reduce', 'slice', 'includes', 'indexOf', 'findIndex', 'length', 'flatMap', 'concat', 'at', 'keys', 'values', 'entries', 'sort', 'join']);
/** Whether code reads a registry by one of `names` dynamically, so it can show any entry
 * (EMIR_POSES[step.pose], PLATFORM_AVATARS.find(…), source={MEMOJIES}); reading only fixed keys
 * (IMAGES.armut) does not count. */
function readsDynamically(text, names) {
  for (const name of names) {
    for (const match of text.matchAll(wordPattern(name))) {
      const after = text.slice(match.index + name.length, match.index + name.length + 40);
      if (/^\s*:/.test(after) || /^\s*(?:,|\}\s*from)/.test(after) && /\bimport\b[^;]*$/.test(text.slice(Math.max(0, match.index - 200), match.index))) continue; // an import or an object key
      const property = /^\s*\??\.\s*([\w$]+)/.exec(after)?.[1];
      if (!property || METHODS.has(property)) return true;
    }
  }
  return false;
}

/** Every top-level name of a file that ends up holding `start`: declarations whose bodies use it,
 * then those that use them (helper → exported component), and `X.y = start` hand-overs. */
function carriers(file, start) {
  const names = new Set(start);
  for (let changed = true, rounds = 0; changed && rounds < 8; rounds++) {
    changed = false;
    file.lines.forEach((line, index) => {
      if (!mentionsAny(line, [...names])) return;
      if (/^\s*import\b/.test(line)) return;
      const handed = /^\s*([\w$]+)(?:\.[\w$]+|\[[^\]]+\])\s*=/.exec(line)?.[1];
      for (const name of [bindingAt(file.lines, index), handed]) if (name && name !== 'default' && !names.has(name)) { names.add(name); changed = true; }
    });
  }
  return [...names];
}

/** Screens a use reaches: the require's own file if it is a screen, else up the import graph,
 * following the names that carry the file (BADGE_IMAGES → Badge → RozetlerimPage). A step where
 * no name can be followed is "loose"; loose screens are kept only when nothing firmer is found. */
function areasOf(use, codeByRel, importers, styled) {
  if (isScreen(use.file, styled) || APP_FILE.test(use.file) || CONFIG_FILE.test(use.file)) return [use.file];
  const firm = new Set(), loose = new Set();
  const seen = new Set();
  const own = codeByRel.get(use.file);
  const start = use.binding && use.binding !== 'default' && own ? carriers(own, [use.binding]) : null;
  let level = [{ rel: use.file, words: start, key: use.key && use.key.length >= 2 && !GENERIC_KEYS.has(use.key) ? use.key : null, loose: false }];
  for (let depth = 0; level.length && depth < 6 && firm.size + loose.size < CATALOG_LIMITS.areas * 2; depth++) {
    const next = [];
    for (const { rel, words: names, key, loose: isLoose } of level) {
      const id = `${rel}|${names ? names.join(',') : '*'}`;
      if (seen.has(id)) continue;
      seen.add(id);
      let found = [...(importers.get(rel) || [])].filter(other => !APP_FILE.test(other));
      // A named value goes only where one of its names is written (or through an `export *` barrel).
      if (names) found = found.filter(other => { const text = codeByRel.get(other)?.text || ''; return mentionsAny(text, names) || /export\s*\*\s*from/.test(text); });
      // Code that names the key wins, plus screens that read the registry dynamically. When nothing
      // names the key, only dynamic readers can show it (IMAGES.VS that no screen reads is not "used").
      if (key) {
        const precise = found.filter(other => mentionsKey(codeByRel.get(other)?.text || '', key));
        const dynamic = found.filter(other => !precise.includes(other) && (!names || readsDynamically(codeByRel.get(other)?.text || '', names)));
        found = precise.length ? [...precise, ...dynamic.filter(other => isScreen(other, styled))] : dynamic;
      }
      for (const other of found) {
        if (isScreen(other, styled)) { (isLoose ? loose : firm).add(other); continue; }
        const file = codeByRel.get(other);
        const used = names && file ? names.filter(name => mentionsWord(file.text, name)) : [];
        const passed = used.length && file ? carriers(file, used).filter(name => !used.includes(name)) : [];
        next.push(passed.length ? { rel: other, words: passed, key: null, loose: isLoose } : { rel: other, words: null, key: null, loose: true });
      }
    }
    level = next;
  }
  return [...(firm.size ? firm : loose)].slice(0, CATALOG_LIMITS.areas);
}

// Common screen names in Turkish; a *Modal / *Overlay gets "penceresi" ("Ayarlar penceresi").
const SCREEN_WORDS = {
  Home: ['Home', 'Ana sayfa'], Game: ['Game', 'Oyun'], Play: ['Game', 'Oyun'], Result: ['Results', 'Sonuç'], Results: ['Results', 'Sonuç'], End: ['End', 'Oyun sonu'],
  Settings: ['Settings', 'Ayarlar'], Setting: ['Settings', 'Ayarlar'], ModeSettings: ['Mode settings', 'Mod ayarları'], Rules: ['Rules', 'Kurallar'],
  HowTo: ['How to play', 'Nasıl oynanır'], HowToGame: ['How to play', 'Nasıl oynanır'], Profile: ['Profile', 'Profil'], Countdown: ['Countdown', 'Geri sayım'],
  App: ['App start', 'Uygulama girişi'], Leaderboard: ['Leaderboard', 'Skor tablosu'], Scores: ['Scores', 'Skorlar'], Shop: ['Shop', 'Mağaza'],
  Achievements: ['Achievements', 'Başarılar'], CreateGame: ['Game setup', 'Oyun kurma'], GameMode: ['Game mode', 'Oyun modu'], Suggestion: ['Word suggestion', 'Kelime önerisi'],
  SurvivalResult: ['Survival result', 'Hayatta kalma sonucu'], SurvivalInfo: ['Survival info', 'Hayatta kalma bilgisi'], GameInfo: ['Game info', 'Oyun bilgisi'],
  BadgeWin: ['Badge won', 'Rozet kazanma'], Memoji: ['Avatar picker', 'Avatar seçimi'], Alert: ['Alert', 'Uyarı'], Entry: ['Entry', 'Giriş'], Menu: ['Menu', 'Menü'], SurvivalGame: ['Survival game', 'Hayatta kalma oyunu'], HosGeldin: ['Welcome', 'Hoş Geldin'],
  OyuncuProfili: ['Player profile', 'Oyuncu Profili'], PlatformHome: ['Platform home', 'Platform ana sayfası'], Rozetlerim: ['My badges', 'Rozetlerim'],
};
/** "src/games/harfcemberi/pages/HomePage.js" → "Ana sayfa"; unknown names are split at capitals. */
export function screenName(rel) {
  if (CONFIG_FILE.test(rel)) return say('App icon and splash', 'Uygulama simgesi ve açılış');
  const parts = rel.split('/');
  let stem = parts.at(-1).replace(/\.[^.]+$/, '').replace(/\.styles?$/, '');
  if (stem === 'index') stem = parts.at(-2) || stem;
  const popup = /(?:Modal|Overlay|Sheet|Dialog)$/.test(stem);
  const bare = stem.replace(/(?:Page|Screen|Modal|Overlay|Sheet|Dialog)$/, '') || stem;
  if (SCREEN_WORDS[bare]) { const [en, tr] = SCREEN_WORDS[bare]; return popup ? say(`${en} window`, `${tr} penceresi`) : say(en, tr); }
  return stem.replace(/([a-zçğıöşü])([A-ZÇĞİÖŞÜ])/g, '$1 $2').replace(/[-_]+/g, ' ');
}

/** The game (src/games/<id>) or part of the app a code file belongs to. */
function scopeOf(rel, games) {
  const match = /^src\/games\/([^/]+)\//.exec(rel);
  if (match) {
    const game = games.find(item => item.norm === norm(match[1]));
    return { scope: 'game', game: game?.id || match[1] };
  }
  if (rel.startsWith('src/platform/')) return { scope: 'platform', game: null };
  return { scope: 'app', game: null };
}

// ── What the code says about a file ──

const lineText = (text, at) => { const end = text.indexOf('\n', at); return text.slice(text.lastIndexOf('\n', at - 1) + 1, end < 0 ? text.length : end); };

/** The object literal around position `at` in `text` (bounded), or the line itself. */
function objectAround(text, at) {
  let depth = 0, start = -1;
  for (let index = at; index >= 0 && at - index < 1500; index--) {
    const char = text[index];
    if (char === '}') depth++;
    else if (char === '{') { if (depth === 0) { start = index; break; } depth--; }
  }
  if (start < 0) return lineText(text, at);
  depth = 0;
  for (let index = start; index < text.length && index - start < 2500; index++) {
    const char = text[index];
    if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return index - start < 1200 ? text.slice(start, index + 1) : lineText(text, at);
  }
  return lineText(text, at);
}

const field = (object, names) => {
  for (const name of names) {
    const match = new RegExp(`(?<![\\w$])${name}\\s*:\\s*(['"\`])((?:(?!\\1)[^\\\\]|\\\\.)*)\\1`).exec(object);
    if (match && match[2].trim()) return match[2].replace(/\\(['"`])/g, '$1').trim();
  }
  return null;
};

/** Objects in the code that name `term`: `id: 'term'` / `key: 'term'` define it, `'term': { … }` keys it,
 * any other `property: 'term'` refers to it (a badge's `avatar: 'Suheyl'`). Bare strings are ignored. */
function mentionsOf(term, literals, skip, accept = () => true) {
  const out = [];
  for (const { file, index, length } of literals.get(term) || []) {
    if (!accept(file)) continue;
    const before = /([\w$]+)\s*:\s*$/.exec(file.text.slice(Math.max(0, index - 48), index));
    const property = before?.[1] || null;
    const after = /^\s*:\s*\{/.exec(file.text.slice(index + length, index + length + 24));
    if (!property && !after) continue;
    const line = lineAt(file, index);
    if (skip.has(`${file.rel}:${line}`)) continue;
    const object = after ? objectAround(file.text, index + length + after[0].length) : objectAround(file.text, index);
    const stars = /\bstars\s*:\s*(\d+)/.exec(object)?.[1];
    const unlock = /\btype\s*:\s*['"]default['"]/.test(object) ? 'open' : stars ? Number(stars) : null;
    const defines = !!after || property === 'id' || property === 'key';
    out.push({ file: file.rel, line, property, label: field(object, LABEL_FIELDS), detail: field(object, DETAIL_FIELDS), color: /^#[0-9a-f]{3,8}$/i.test(field(object, ['color']) || '') ? field(object, ['color']) : null, gender: field(object, ['gender']), unlock, defines, section: defines ? sectionAt(file, line) : null });
    if (out.length >= CATALOG_LIMITS.mentions) break;
  }
  return out;
}

/** Every short quoted string in the code, by value, read once: term lookups are then a map hit. */
function indexLiterals(files) {
  const literals = new Map();
  for (const file of files) {
    for (const match of file.text.matchAll(/(['"])([^'"\\\n]{3,64})\1/g)) {
      const list = literals.get(match[2]);
      const entry = { file, index: match.index, length: match[0].length };
      if (list) { if (list.length < 64) list.push(entry); } else literals.set(match[2], [entry]);
    }
  }
  return literals;
}

/** 1-based line number of a position, from the file's line starts (computed once). */
/** The series a list entry sits under: the nearest `// ── Dostum Süheyl çizgi filmi — hepsi açık ──`
 * comment above it inside the same declaration ({ title, note, order }), or null. */
export function sectionAt(file, line) {
  for (let at = line - 2; at >= 0 && line - at < 400; at--) {
    const text = file.lines[at];
    const match = /^\s*\/\/\s*──\s*(.+?)\s*(?:──\s*)?$/.exec(text);
    if (match) {
      const [title, ...rest] = match[1].split(/\s+—\s+/);
      const note = rest.join(' — ').replace(/\s*\([^)]*\d{4}[^)]*\)/g, '').replace(/\s*──\s*$/, '').trim();
      return { title: title.trim(), note: note || null, order: at };
    }
    if (/^(?:export\s+)?(?:const|let|var|function)\b/.test(text)) return null;
  }
  return null;
}

function lineAt(file, index) {
  if (!file.starts) { file.starts = [0]; for (let at = file.text.indexOf('\n'); at >= 0; at = file.text.indexOf('\n', at + 1)) file.starts.push(at + 1); }
  let low = 0, high = file.starts.length - 1;
  while (low < high) { const middle = (low + high + 1) >> 1; if (file.starts[middle] <= index) low = middle; else high = middle - 1; }
  return low + 1;
}

// ── Sorting files into groups and categories ──

export const CATEGORY_ORDER = ['badges', 'badge-textures', 'avatars', 'characters', 'backgrounds', 'cards', 'logos', 'buttons', 'objects', 'emoji', 'icons', 'sounds', 'music', 'videos', 'models', 'fonts', 'data', 'sources'];

/** The category of one file: folder names first, then words in the file name, then its kind. */
export function categoryOf(rel, kind, characters) {
  const lower = rel.toLowerCase();
  const folders = lower.split('/').slice(0, -1);
  const stem = lower.split('/').at(-1).replace(/\.[^.]+$/, '');
  const inFolder = pattern => folders.some(name => pattern.test(name));
  if (inFolder(/^_?(?:source|sources|kaynak|raw|ham)$/)) return 'sources';
  if (kind === 'font' || inFolder(/^fonts?$/)) return 'fonts';
  if (kind === 'data') return 'data';
  if (kind === 'video') return 'videos';
  if (kind === 'model') return 'models';
  if (kind === 'audio') return inFolder(/^(?:backgrounds?|music|muzik|müzik|ezgiler?|bgm)$/) || /(?:^|[-_])(?:bgm|music|muzik)(?:$|[-_])/.test(stem) ? 'music' : 'sounds';
  const badgeIndex = folders.findIndex(name => /^(?:badges?|rozet(?:ler)?)$/.test(name));
  if (badgeIndex >= 0) return badgeIndex < folders.length - 1 ? 'badge-textures' : 'badges';
  if (inFolder(/^avatars?$/)) return 'avatars';
  if (inFolder(/^emojis?$/)) return 'emoji';
  if (inFolder(/^(?:splash|app-?icons?|icons?)$/) || /(?:^|[-_])(?:app-?icon|adaptive-icon|splash|favicon)/.test(stem)) return 'icons';
  if (/arkaplan|background|(?:^|[-_])bg(?:$|[-_\d])/.test(stem)) return 'backgrounds';
  if (characters.some(name => stem.startsWith(`${name}-`) || stem.endsWith(`-${name}`) || stem.includes(`-${name}-`) || folders.at(-1) === name) || /^karakter|^character/.test(stem)) return 'characters';
  if (/logo/.test(stem)) return 'logos';
  if (inFolder(/^cards?$/) || /(?:^|[-_])(?:card|kart)(?:$|[-_])|kart$|portrait/.test(stem)) return 'cards';
  if (/buton|button|btn/.test(stem)) return 'buttons';
  return 'objects';
}

/** Character names: avatar file names plus folders whose files repeat the folder name ("emir/emir-sus.webp"). */
function characterNames(rels) {
  const names = new Set();
  const byFolder = new Map();
  for (const rel of rels) {
    const parts = rel.toLowerCase().split('/');
    if (parts.some(part => /^avatars?$/.test(part))) names.add(parts.at(-1).replace(/\.[^.]+$/, '').toLowerCase());
    if (parts.length >= 2) { const folder = parts.at(-2); byFolder.set(folder, [...(byFolder.get(folder) || []), parts.at(-1)]); }
  }
  for (const [folder, files] of byFolder) if (folder.length >= 3 && files.filter(file => file.startsWith(`${folder}-`)).length >= 2) names.add(folder);
  return [...names].filter(name => name.length >= 3);
}

/** Games from src/games, with display names taken from the config object that names their id. */
async function readGames(projectRoot, literals) {
  const entries = await readdir(path.join(projectRoot, 'src', 'games'), { withFileTypes: true }).catch(() => []);
  const games = [];
  for (const entry of entries.filter(item => item.isDirectory() && !item.name.startsWith('.'))) {
    const definition = mentionsOf(entry.name, literals, new Set(), file => !file.rel.startsWith(`src/games/${entry.name}/`)).find(item => item.property === 'id' && item.label);
    games.push({ id: entry.name, norm: norm(entry.name), color: definition?.color || null, title: definition?.label || entry.name.replace(/[-_]+/g, ' ').replace(/\b\p{L}/gu, letter => letter.toLocaleUpperCase('tr')), order: definition ? definition.file + String(definition.line).padStart(6, '0') : `~${entry.name}` });
  }
  return games.sort((a, b) => a.order.localeCompare(b.order));
}

const prettify = stem => stem.replace(/[-_]+/g, ' ').replace(/([a-zçğıöşü])([A-ZÇĞİÖŞÜ])/g, '$1 $2').replace(/\s+/g, ' ').trim().replace(/^\p{L}/u, letter => letter.toLocaleUpperCase('tr'));

/** The whole catalogue of one project folder; `supported: false` when it has no Expo-style assets folder. */
export async function buildCatalog(projectRoot) {
  const root = await catalogRoot(projectRoot);
  if (!root) return { supported: false, items: [], groups: [] };
  const found = [];
  let truncated = false;
  await walk(root, async (full, name) => {
    const extension = path.extname(name).toLowerCase();
    const kind = KIND_OF.get(extension);
    if (!kind) return false;
    if (found.length >= CATALOG_LIMITS.assets) { truncated = true; return false; }
    found.push({ full, kind, extension });
    return true;
  });
  const items = [];
  for (const file of found) {
    const info = await stat(file.full).catch(() => null);
    if (!info) continue;
    const item = { path: slash(path.relative(projectRoot, file.full)), name: path.basename(file.full), kind: file.kind, ext: file.extension.slice(1), size: info.size, mtime: info.mtimeMs };
    if (file.kind === 'image') Object.assign(item, await imageSize(file.full) || {});
    items.push(item);
  }
  const assetsByFull = new Map(items.map(item => [path.join(projectRoot, item.path).toLowerCase(), { rel: item.path }]));
  const code = await codeFiles(projectRoot);
  const codeByRel = new Map(code.map(file => [file.rel, file]));
  const styled = new Set(code.flatMap(file => { const match = /^(.*)\.styles?(\.[jt]sx?)$/.exec(file.rel); return match ? [`${match[1]}${match[2]}`, `${match[1]}.jsx`, `${match[1]}.tsx`] : []; }));
  const { uses, importers } = readCode(projectRoot, code, assetsByFull);
  const literals = indexLiterals(code);
  const games = await readGames(projectRoot, literals);
  const characters = characterNames(items.map(item => item.path));
  const assetsRel = slash(path.relative(projectRoot, root));

  for (const item of items) {
    const stem = item.name.replace(/\.[^.]+$/, '');
    const direct = uses.get(item.path) || [];
    // Where it is bundled, and the screens that show it.
    const areas = new Map();
    // A screen's style file (AlertModal.style.js) counts as the screen itself.
    const screenFile = rel => { const plain = rel.replace(/.styles?(.[jt]sx?)$/, '$1'); return codeByRel.has(plain) ? plain : rel; };
    const addArea = rel => { const file = screenFile(rel); if (!areas.has(file)) areas.set(file, { file, screen: screenName(file), ...scopeOf(file, games) }); };
    for (const use of direct) for (const rel of areasOf(use, codeByRel, importers, styled)) addArea(rel);
    // What the code calls it: objects naming its key or file name.
    const terms = [...new Set([...direct.map(use => use.key).filter(key => key && key.length >= 3 && !GENERIC_KEYS.has(key)), stem.length >= 3 ? stem : null].filter(Boolean))];
    const lineOf = use => codeByRel.get(use.file)?.lines[use.line - 1] || '';
    // The require lines themselves are not mentions, unless the line also names the thing ({ id, label, source: require(…) }).
    const skip = new Set(direct.filter(use => !/\b(?:id|key)\s*:/.test(lineOf(use))).map(use => `${use.file}:${use.line}`));
    // A key that is not the file name ("asagi" for emir-asagi.webp) is only trusted inside the
    // game folder that loads the file; other games use the same word for their own poses.
    const homeOf = rel => /^src\/games\/([^/]+)\//.exec(rel)?.[1] || null;
    const mentions = terms.flatMap(term => {
      const homes = term === stem ? null : new Set(direct.filter(use => use.key === term).map(use => homeOf(use.file)));
      return mentionsOf(term, literals, skip, file => !homes || homes.has(null) || homes.has(homeOf(file.rel))).map(mention => ({ ...mention, term }));
    }).filter((mention, index, all) => all.findIndex(other => other.file === mention.file && other.line === mention.line) === index);
    const definition = mentions.find(mention => mention.defines && mention.label) || direct.map(use => { const line = lineOf(use); return { label: field(line, LABEL_FIELDS), detail: field(line, DETAIL_FIELDS), unlock: /\btype\s*:\s*['"]default['"]/.test(line) ? 'open' : Number(/\bstars\s*:\s*(\d+)/.exec(line)?.[1]) || null }; }).find(value => value.label);
    item.title = definition?.label || prettify(stem);
    if (definition?.detail) item.detail = definition.detail;
    if (definition?.unlock) item.unlock = definition.unlock;
    // The series it belongs to (avatars: Dostum Süheyl / Bizim Çocuklar) and who it is.
    const placed = mentions.find(mention => mention.defines && mention.section);
    if (placed) item.series = placed.section;
    const gender = mentions.find(mention => mention.defines && mention.gender)?.gender;
    if (gender) item.gender = gender;
    item.uses = direct.map(use => ({ file: use.file, line: use.line, key: use.key, ...scopeOf(use.file, games) }));
    item.mentions = mentions.map(mention => ({ file: mention.file, line: mention.line, property: mention.property, label: mention.label, detail: mention.detail, defines: mention.defines, ...scopeOf(mention.file, games) }));
    // A screen that names it (a music picker's { key: 'zindan' }) is a place of use too.
    for (const mention of mentions) if (isScreen(mention.file, styled)) addArea(mention.file);
    item.areas = [...areas.values()];
    item.used = direct.length > 0 || mentions.length > 0;
    item.bundled = direct.length > 0;
    // Group: the game whose folder it sits in, else the platform / shared files.
    const top = item.path.slice(assetsRel.length + 1).split('/')[0];
    const game = games.find(entry => entry.norm === norm(top));
    item.group = game ? game.id : 'platform';
    item.category = categoryOf(item.path.slice(assetsRel.length + 1), item.kind, characters);
  }

  // Short marks like the badge album's (HÇ, BB): the first letters of the title.
  const short = title => title.split(/\s+/).filter(word => /^\p{Lu}/u.test(word)).map(word => word[0]).join('').slice(0, 3) || title.slice(0, 2).toLocaleUpperCase('tr');
  const groups = [{ id: 'platform', title: await appName(projectRoot) || say('Platform and shared', 'Platform ve ortak'), kind: 'platform', color: null, short: 'TÇ' }, ...games.map(game => ({ id: game.id, title: game.title, kind: 'game', color: game.color, short: short(game.title) }))]
    .map(group => {
      const own = items.filter(item => item.group === group.id);
      const categories = CATEGORY_ORDER.filter(id => own.some(item => item.category === id)).map(id => ({ id, count: own.filter(item => item.category === id).length, unused: own.filter(item => item.category === id && !item.used).length }));
      // A cover: the game's card on the platform, else its logo or first background.
      const coverOf = predicate => items.find(item => item.kind === 'image' && predicate(item))?.path || null;
      const cover = group.kind === 'game'
        ? coverOf(item => item.category === 'cards' && norm(item.name).startsWith(norm(group.id))) || coverOf(item => item.group === group.id && item.category === 'logos') || coverOf(item => item.group === group.id && item.category === 'cards') || coverOf(item => item.group === group.id && item.category === 'backgrounds')
        : coverOf(item => item.group === 'platform' && item.category === 'logos' && !/white/i.test(item.name)) || coverOf(item => item.group === 'platform' && item.category === 'backgrounds');
      return { ...group, count: own.length, unused: own.filter(item => !item.used).length, cover, categories };
    }).filter(group => group.count > 0);
  return { supported: true, assetsRoot: assetsRel, groups, items, truncated };
}

export class AssetCatalog {
  constructor({ projects, files }) { Object.assign(this, { projects, files }); }

  /** The catalogue of a project card, each file with a URL on the content server. */
  async list(projectId) {
    const entity = await this.projects.card(projectId);
    const root = path.resolve(entity.project.path);
    const catalog = await isUnityProject(root) ? await buildUnityCatalog(root, { title: entity.title }) : await buildCatalog(root);
    if (!catalog.supported) return { root, ...catalog };
    const base = `${this.files.origin}/view/${this.files.grant(root)}/`;
    const url = rel => base + rel.split('/').map(encodeURIComponent).join('/');
    for (const item of catalog.items) { item.url = url(item.path); if (item.preview) item.previewUrl = url(item.preview); }
    return { root, ...catalog };
  }
}
