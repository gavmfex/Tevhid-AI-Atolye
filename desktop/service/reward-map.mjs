import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { loadModule } from './engine-room.mjs';
import { say } from './util.mjs';

// The Reward Map (Ödül Haritası) of a game project: what the player unlocks and how — by stars,
// by tasks (each badge in the catalog is a task: "do X" → that badge, a finished series → its
// frame and nameplate) and the Görevler screen. workspace/<card folder>/odul-haritasi/odul.json
// only says WHERE the catalogs live; every value shown is read from the game's own modules on
// each visit, so a new avatar, threshold or task appears by itself. No AI, no tokens.

export const MAP_FILE = path.join('odul-haritasi', 'odul.json');
// Drawn pictures of code-drawn items (frames, plates…) as <kind>-<id>.png, written by the card's own tool.
export const PREVIEW_DIR = path.join('odul-haritasi', 'img');
const UNLOCK_TYPES = new Set(['default', 'stars', 'series', 'badge']);

const git = (folder, args) => new Promise(resolve => {
  execFile('git', ['-C', folder, ...args], { windowsHide: true, timeout: 15000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } }, (error, stdout) => resolve(error ? null : stdout));
});
const str = value => typeof value === 'string' ? value : value === null || value === undefined ? null : String(value);
const num = value => Number.isFinite(Number(value)) ? Number(value) : null;

export async function readMapFile(folder) {
  const file = path.join(folder, MAP_FILE);
  const text = await readFile(file, 'utf8').catch(() => null);
  if (text === null) return null;
  try { return { file, spec: JSON.parse(text) }; } catch (error) { throw new Error(say(`odul.json is not valid JSON: ${error.message}`, `odul.json bozuk: ${error.message}`)); }
}

/** An item's lock as plain data; an unknown type stays visible as 'unknown' (the game treats it as locked). */
export function unlockOf(item) {
  const rule = item?.unlock && typeof item.unlock === 'object' ? item.unlock : { type: 'default' };
  const type = UNLOCK_TYPES.has(rule.type) ? rule.type : 'unknown';
  return { type, stars: type === 'stars' ? Math.max(0, num(rule.stars) ?? 0) : null, series: str(rule.series), badge: str(rule.badge), label: str(rule.label), raw: type === 'unknown' ? str(rule.type) : null };
}

const assetPath = value => value && typeof value === 'object' && typeof value.__asset === 'string' ? value.__asset : null;

/** Everything the page shows, read from the game code as it is now; `previews` is the card's picture folder. */
export async function buildMap(root, spec, previews = null) {
  const errors = [];
  const drawn = new Set(previews ? await readdir(previews).catch(() => []) : []);
  const cache = new Map();
  const load = (rel, options = {}) => {
    const key = `${rel}|${(options.expose || []).join()}|${!!options.assets}`;
    if (!cache.has(key)) cache.set(key, loadModule(root, rel, options));
    return cache.get(key);
  };
  const read = async (source, rel, name, options) => {
    try {
      const module = await load(rel, options);
      const exported = name in module ? module[name] : module[`__${name}`];
      if (exported === undefined) throw new Error(say(`${name} is no longer exported`, `${name} artık dışa aktarılmıyor`));
      return exported;
    } catch (error) { errors.push({ source, file: rel, message: error.message }); return undefined; }
  };

  const kinds = [];
  const items = [];
  for (const kind of spec.kinds || []) {
    const list = await read(kind.id, kind.file, kind.export, { assets: !!kind.image });
    const groups = kind.groups ? await read(kind.id, kind.groups.file || kind.file, kind.groups.export, { assets: !!kind.image }) : null;
    const groupLabel = new Map(Array.isArray(groups) ? groups.map(group => [str(group[kind.groups.id || 'id']), { label: str(group[kind.groups.label || 'name']), emoji: str(group[kind.groups.emoji || 'emoji']) }]) : []);
    const own = Array.isArray(list) ? list.filter(item => item && typeof item === 'object') : [];
    kinds.push({ id: kind.id, label: kind.label || kind.id, emoji: kind.emoji || '🎁', file: kind.file, count: own.length });
    for (const item of own) {
      const group = kind.groupBy ? str(item[kind.groupBy]) : null;
      items.push({
        kind: kind.id, id: str(item.id), label: str(item.label ?? item.name ?? item.id), unlock: unlockOf(item),
        image: kind.image ? assetPath(item[kind.image]) : null,
        preview: drawn.has(`${kind.id}-${str(item.id)}.png`) ? path.join(previews, `${kind.id}-${str(item.id)}.png`) : null,
        group, groupLabel: group ? groupLabel.get(group)?.label || group : null, groupEmoji: group ? groupLabel.get(group)?.emoji || null : null,
      });
    }
  }

  // Badges: every badge is a task (cond, or several tasks) that the badge catalog rewards.
  let series = []; let badges = []; let nextBadges = []; let nextEnabled = null; let rarity = {};
  if (spec.badges) {
    const b = spec.badges;
    const expose = [b.next].filter(Boolean);
    const rawRarity = b.rarity ? await read('badges', b.file, b.rarity, { expose }) : null;
    rarity = rawRarity && typeof rawRarity === 'object' ? Object.fromEntries(Object.entries(rawRarity).map(([id, value]) => [id, { label: str(value?.label) || id, points: num(value?.points), rank: num(value?.rank) }])) : {};
    const plainBadge = badge => ({
      id: str(badge.id), no: num(badge.no), series: str(badge.series), name: str(badge.name), cond: str(badge.cond), rarity: str(badge.rarity),
      preview: drawn.has(`badge-${str(badge.id)}.png`) ? path.join(previews, `badge-${str(badge.id)}.png`) : null,
      metric: str(badge.metric), target: num(badge.target), season: str(badge.season), avatar: str(badge.avatar),
      tasks: Array.isArray(badge.tasks) ? badge.tasks.map(task => ({ text: str(task?.text), metric: str(task?.metric), target: num(task?.target) })) : null,
    });
    const rawSeries = await read('badges', b.file, b.series, { expose });
    series = Array.isArray(rawSeries) ? rawSeries.map(item => ({ id: str(item.id), name: str(item.name), short: str(item.short), color: str(item.color), reward: item.reward && typeof item.reward === 'object' ? Object.fromEntries(Object.entries(item.reward).map(([key, value]) => [key, str(value)])) : null })) : [];
    const rawBadges = await read('badges', b.file, b.badges, { expose });
    badges = Array.isArray(rawBadges) ? rawBadges.filter(Boolean).map(plainBadge) : [];
    if (b.next) {
      const rawNext = await read('badges', b.file, b.next, { expose });
      nextBadges = Array.isArray(rawNext) ? rawNext.filter(Boolean).map(plainBadge) : [];
    }
    if (b.nextSwitch) { const value = await read('badges', b.file, b.nextSwitch, { expose }); nextEnabled = typeof value === 'boolean' ? value : null; }
  }

  let missions = [];
  if (spec.missions) {
    const raw = await read('missions', spec.missions.file, spec.missions.export);
    missions = Array.isArray(raw) ? raw.filter(Boolean).map(item => ({ id: str(item.id), title: str(item.title), desc: str(item.desc), game: str(item.gameId), metric: str(item.metric), target: num(item.target), reward: item.reward !== undefined })) : [];
  }

  const switches = [];
  for (const entry of spec.switches || []) {
    const value = await read('switches', entry.file, entry.export);
    if (value === undefined) continue;
    switches.push({ title: entry.title || entry.export, note: entry.note || null, file: entry.file, name: entry.export, value: str(value), want: str(entry.want ?? false), ready: str(value) === str(entry.want ?? false) });
  }

  return {
    available: true,
    written: spec.written || null,
    head: (await git(root, ['rev-parse', '--short', 'HEAD']))?.trim() || null,
    starsPerGame: num(spec.starsPerGame) || 1,
    games: spec.games || {},
    addHint: spec.addHint || null,
    kinds, items, series, badges, nextBadges, nextEnabled, rarity, missions, switches, errors,
  };
}

export class RewardMap {
  constructor({ projects, repo }) { Object.assign(this, { projects, repo }); }

  async get(projectId) {
    const entity = await this.projects.card(projectId);
    const folder = path.join(this.repo, 'workspace', entity.folder);
    const loaded = await readMapFile(folder);
    if (!loaded) return { available: false };
    return buildMap(path.resolve(entity.project.path), loaded.spec, path.join(folder, PREVIEW_DIR));
  }
}
