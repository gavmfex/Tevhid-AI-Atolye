// The labels a chat can carry beyond its review state and the Important and Reference flags: their groups
// (Priority, Area, Kind, Topic, Note and the user's own), and how the Chats screen shows them. All of it
// lives in settings.chatTags; a chat keeps only the ids (session.labels). Names are stored in the language
// of the first run, since the user edits them. Nothing here is chosen by an AI.
import { say } from './util.mjs';

export const TOP_VIEWS = ['icons', 'agent', 'strip', 'inline'];
export const LIST_VIEWS = ['off', 'lines', 'chips'];
export const LABEL_COLORS = ['red', 'orange', 'yellow', 'lime', 'green', 'cyan', 'blue', 'reference', 'purple', 'pink', 'muted'];
const MARK_IDS = ['green', 'yellow', 'red', 'cyan', 'blocked', 'dropped', 'blue', 'reference'];
const BUILT_IN_GROUPS = ['priority', 'area', 'kind', 'topic', 'note'];
const MAX_GROUPS = 24, MAX_LABELS = 200, MAX_VIEWS = 24, MAX_CUSTOM_MARKS = 40;

// The user's own review states (ms-) and flags (mf-): the id says which, so a chat restored before the settings
// are read keeps them. They look like the built-in ones and carry no to-do action.
export const isCustomStatus = value => typeof value === 'string' && /^ms-[\w-]{1,44}$/.test(value);
export const isCustomFlag = value => typeof value === 'string' && /^mf-[\w-]{1,44}$/.test(value);
export const knownCustomMark = (value, tags) => tags.customMarks.some(item => item.id === value);

const defaultGroups = () => [
  { id: 'priority', name: say('Priority', 'Öncelik'), glyph: 'high', multi: false, builtin: true },
  { id: 'area', name: say('Area', 'Alan'), glyph: 'box', multi: false, builtin: true },
  { id: 'kind', name: say('Kind of work', 'İş türü'), glyph: 'feature', multi: false, builtin: true },
  { id: 'topic', name: say('Topic', 'Konu'), glyph: 'topic', multi: true, builtin: true },
  { id: 'note', name: say('Note', 'Not'), glyph: 'decision', multi: true, builtin: true },
];
const label = (id, group, en, tr, glyph, color) => ({ id, group, name: say(en, tr), glyph, color });
const defaultLabels = () => [
  label('urgent', 'priority', 'Urgent', 'Acil', 'urgent', 'red'),
  label('high', 'priority', 'High', 'Yüksek', 'high', 'orange'),
  label('low', 'priority', 'Low', 'Düşük', 'low', 'muted'),
  label('concept', 'area', 'Concept', 'Konsept', 'pencil', 'orange'),
  label('model', 'area', '3D model', '3D Model', 'box', 'blue'),
  label('material', 'area', 'Material', 'Malzeme', 'swatch', 'pink'),
  label('animation', 'area', 'Animation', 'Animasyon', 'bone', 'purple'),
  label('level', 'area', 'Level', 'Seviye', 'terrain', 'lime'),
  label('ui', 'area', 'Interface', 'Arayüz', 'layout', 'cyan'),
  label('vfx', 'area', 'Effect', 'Efekt', 'sparkle', 'yellow'),
  label('audio', 'area', 'Sound', 'Ses', 'sound', 'pink'),
  label('gameplay', 'area', 'Gameplay', 'Oynanış', 'gamepad', 'blue'),
  label('content', 'area', 'Content', 'İçerik', 'book', 'lime'),
  label('infra', 'area', 'Infrastructure', 'Altyapı', 'wrench', 'muted'),
  label('release', 'area', 'Release', 'Yayın', 'package', 'orange'),
  label('feature', 'kind', 'Feature', 'Özellik', 'feature', 'blue'),
  label('improvement', 'kind', 'Improvement', 'İyileştirme', 'improve', 'green'),
  label('bug', 'kind', 'Bug', 'Hata', 'bug', 'red'),
  label('research', 'kind', 'Research', 'Araştırma', 'research', 'reference'),
  label('planning', 'kind', 'Planning', 'Planlama', 'plan', 'muted'),
  label('decision', 'note', 'Decision', 'Karar', 'decision', 'purple'),
  label('reuse', 'note', 'Reuse', 'Yeniden kullan', 'reuse', 'cyan'),
];
const defaultViews = () => [
  { id: 'mine', name: say('Looking at me', 'Bana bakan'), filters: { status: ['red', 'cyan', 'blocked'] } },
  { id: 'urgent', name: say('Urgent today', 'Bugün acil'), filters: { priority: ['urgent', 'high'] } },
  { id: 'art', name: say('Art work', 'Sanat işleri'), filters: { area: ['concept', 'model', 'material'] } },
];

const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const idOf = value => typeof value === 'string' && /^[\w-]{1,48}$/.test(value) ? value : '';
const glyphOf = (value, fallback) => typeof value === 'string' && /^[a-z][a-z0-9-]{0,24}$/i.test(value) ? value : fallback;

/** Any saved or sent value becomes a valid set; a value that was never saved gets the starting labels. */
export function normalizeChatTags(input) {
  const saved = input && typeof input === 'object' ? input : {};
  const seenGroups = new Set();
  const groups = [];
  for (const item of Array.isArray(saved.groups) ? saved.groups : defaultGroups()) {
    const id = idOf(item?.id), name = text(item?.name, 24);
    if (!id || !name || seenGroups.has(id) || groups.length >= MAX_GROUPS) continue;
    seenGroups.add(id);
    const builtin = BUILT_IN_GROUPS.includes(id);
    groups.push({ id, name, glyph: glyphOf(item.glyph, 'tag'), multi: id === 'topic' ? true : item.multi === true, ...(builtin ? { builtin: true } : {}), ...(item.off === true ? { off: true } : {}) });
  }
  // The five starting groups can be switched off but never removed.
  for (const item of defaultGroups()) if (!seenGroups.has(item.id)) { seenGroups.add(item.id); groups.push(item); }
  const seenLabels = new Set();
  const labels = [];
  for (const item of Array.isArray(saved.labels) ? saved.labels : defaultLabels()) {
    const id = idOf(item?.id), name = text(item?.name, 32);
    if (!id || !name || seenLabels.has(id) || !seenGroups.has(item.group) || labels.length >= MAX_LABELS) continue;
    seenLabels.add(id);
    const project = text(item.project, 500);
    labels.push({ id, group: item.group, name, glyph: glyphOf(item.glyph, 'tag'), color: LABEL_COLORS.includes(item.color) ? item.color : 'muted', ...(project ? { project } : {}), ...(item.archived === true ? { archived: true } : {}) });
  }
  const views = [];
  for (const item of Array.isArray(saved.views) ? saved.views : defaultViews()) {
    const id = idOf(item?.id), name = text(item?.name, 32);
    if (!id || !name || views.some(view => view.id === id) || views.length >= MAX_VIEWS) continue;
    const filters = {};
    for (const [key, values] of Object.entries(item.filters && typeof item.filters === 'object' ? item.filters : {})) {
      if (!Array.isArray(values)) continue;
      const list = [...new Set(values.filter(value => typeof value === 'string'))].slice(0, 40);
      if (list.length) filters[key.slice(0, 48)] = list;
    }
    views.push({ id, name, filters });
  }
  // Appearance is separate from review/flag IDs and cannot change their behavior.
  const marks = {};
  for (const id of MARK_IDS) {
    const item = saved.marks?.[id];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const style = {}, name = text(item.name, 32), glyph = glyphOf(item.glyph, '');
    if (name) style.name = name;
    if (glyph) style.glyph = glyph;
    if (LABEL_COLORS.includes(item.color)) style.color = item.color;
    if (Object.keys(style).length) marks[id] = style;
  }
  const customMarks = [];
  for (const item of Array.isArray(saved.customMarks) ? saved.customMarks : []) {
    const id = item?.id, name = text(item?.name, 32);
    if (!(isCustomStatus(id) || isCustomFlag(id)) || !name || customMarks.some(mark => mark.id === id) || customMarks.length >= MAX_CUSTOM_MARKS) continue;
    customMarks.push({ id, name, glyph: glyphOf(item.glyph, 'tag'), color: LABEL_COLORS.includes(item.color) ? item.color : 'muted', ...(item.archived === true ? { archived: true } : {}) });
  }
  const listGroups = Array.isArray(saved.listGroups) ? [...new Set(saved.listGroups)].filter(id => seenGroups.has(id)) : BUILT_IN_GROUPS;
  return {
    top: TOP_VIEWS.includes(saved.top) ? saved.top : 'agent',
    list: LIST_VIEWS.includes(saved.list) ? saved.list : 'off',
    topNames: saved.topNames !== false,
    topCompact: saved.topCompact === true,
    topGroups: Array.isArray(saved.topGroups) ? [...new Set(saved.topGroups)].filter(id => seenGroups.has(id)) : groups.map(group => group.id),
    listNames: saved.listNames !== false,
    listGroups, groups, labels, views, marks, customMarks,
  };
}

/** Known labels only; a group that takes one label keeps the last one chosen. */
export function validChatLabels(values, tags) {
  if (!Array.isArray(values)) return [];
  const known = new Map(tags.labels.map(item => [item.id, item]));
  const multi = new Set(tags.groups.filter(item => item.multi).map(item => item.id));
  const out = [];
  for (const id of new Set(values)) {
    const item = known.get(id);
    if (!item) continue;
    if (!multi.has(item.group)) for (let at = out.length - 1; at >= 0; at--) if (known.get(out[at]).group === item.group) out.splice(at, 1);
    out.push(id);
  }
  return out;
}

const removedLabels = (before, after) => {
  const kept = new Set([...after.labels, ...after.customMarks].map(item => item.id));
  return [...before.labels, ...before.customMarks].map(item => item.id).filter(id => !kept.has(id));
};
/** What a save changes: the merged set and the labels that left it, which chats and views must forget. */
export function mergeChatTags(current, patch) {
  const next = normalizeChatTags({ ...current, ...patch });
  // Newly created groups start visible, while explicitly hidden groups stay hidden.
  if (!Array.isArray(patch.topGroups)) for (const group of next.groups) {
    if (!current.groups.some(item => item.id === group.id) && !next.topGroups.includes(group.id)) next.topGroups.push(group.id);
  }
  const removed = removedLabels(current, next);
  if (removed.length) for (const view of next.views) for (const key of Object.keys(view.filters)) {
    view.filters[key] = view.filters[key].filter(id => !removed.includes(id));
    if (!view.filters[key].length) delete view.filters[key];
  }
  return { next, removed };
}

const PRIORITY_LABELS = { 1: 'urgent', 2: 'high', 4: 'low' };
const ALIASES = { optimizasyon: 'improvement', optimization: 'improvement', 'tasarım': 'ui', design: 'ui', sanat: 'concept', art: 'concept' };
/** A chat started from a to-do item carries what the user already chose on it: its priority and matching labels. */
export function labelsFromIssue(issue, issueLabels, tags) {
  const found = [];
  const has = id => tags.labels.some(item => item.id === id && !item.archived);
  const priority = PRIORITY_LABELS[issue.priority];
  if (priority && has(priority)) found.push(priority);
  for (const id of issue.labels || []) {
    const name = issueLabels.find(item => item.id === id)?.name?.toLocaleLowerCase('tr');
    if (!name) continue;
    const match = tags.labels.find(item => !item.archived && item.name.toLocaleLowerCase('tr') === name)?.id || (has(ALIASES[name]) ? ALIASES[name] : '');
    if (match) found.push(match);
  }
  return validChatLabels(found, tags);
}
