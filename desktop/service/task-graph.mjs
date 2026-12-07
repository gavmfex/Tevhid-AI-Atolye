import { stat } from 'node:fs/promises';
import path from 'node:path';
import { GALLERY_KINDS } from './gallery.mjs';
import { say } from './util.mjs';

// The task graph: one task on one canvas. What the user asked (and the files that came with it) on
// the left, one node per linked chat (a "part") in the middle, the latest build on the right. Every
// fact already exists (task card, chat sessions, turn checkpoints, build runs), so drawing it costs
// no AI tokens. The layout follows Genex Desktop's Builds graph (MIT, see THIRD_PARTY_NOTICES.md):
// fixed-size picture nodes, a bus into every row and one out to the build, an eye at each input.

/** Fixed frame sizes in canvas pixels: no state changes a node's size. */
export const GRAPH = { pad: 24, requestW: 184, requestH: 112, assetsW: 184, assetsH: 96, assetsGap: 34, busGap: 22, partW: 164, partH: 112, labelH: 22, rowGap: 22, buildW: 184, buildH: 112, corner: 10 };
const BUS_X = GRAPH.pad + GRAPH.requestW + GRAPH.busGap;
const PART_X = BUS_X + GRAPH.busGap;
const OUT_BUS = PART_X + GRAPH.partW + GRAPH.busGap;
const BUILD_X = OUT_BUS + GRAPH.busGap;
const ASSETS_SHOWN = 3;
const EVENTS = 8;
const MEDIA = new Map(Object.entries(GALLERY_KINDS).flatMap(([kind, extensions]) => extensions.map(extension => [extension, kind])));
export const mediaKind = file => MEDIA.get(path.extname(String(file)).toLowerCase()) || null;
const latest = items => items.reduce((best, item) => !best || String(item.at) > String(best.at) ? item : best, null);

/** A chat's name without the card title and role the Workshop adds to it; the role when nothing else is left. */
export function partTitle(name, { cardTitle = '', roleName = '', fallback = '' } = {}) {
  let text = String(name || '').trim();
  for (const cut of [roleName, cardTitle].filter(Boolean)) {
    if (text.endsWith(` · ${cut}`)) text = text.slice(0, -(cut.length + 3)).trim();
    if (text.startsWith(`${cut} · `)) text = text.slice(cut.length + 3).trim();
  }
  return !text || text === cardTitle || text === roleName ? roleName || fallback || text || cardTitle : text;
}

/** Every file the part's kept turns changed is marked "reviewed" in its Changes view. */
const reviewed = part => part.review?.total > 0 && part.review.accepted >= part.review.total;

/**
 * Where a part stands. A turn that changed files and was not undone is "kept". Kept work is done
 * once its files were all marked reviewed (Changes view) or the task itself was verified.
 */
export function partState(part, taskState) {
  const { session, turns = [] } = part;
  if (!session) return 'missing';
  if (session.activity === 'working') return 'working';
  if (session.activity === 'waiting' || session.attention) return 'waiting';
  if (turns[0]?.undone) return 'undone';
  if (!turns.some(turn => !turn.undone)) return session.hasConversation ? 'quiet' : 'idle';
  return reviewed(part) || ['verified', 'approved'].includes(taskState) ? 'done' : 'review';
}

/**
 * The review gate at a part's input: passed once its files were reviewed or the task was verified;
 * "changes" when the user asked for changes after the last kept turn (marked feedback), undid one
 * of its files, or the turn itself.
 */
export function partGate(part, state, task) {
  const kept = part.turns?.find(turn => !turn.undone);
  const asked = (task.feedback || []).filter(item => item.chat === part.chat.id).map(item => item.at).sort().at(-1);
  if (state === 'undone' || part.review?.reverted > 0 || (asked && (!kept || asked > kept.endedAt))) return 'changes';
  if (kept && (reviewed(part) || ['verified', 'approved'].includes(task.state))) return 'passed';
  return 'pending';
}

/** The latest build of the task's project, and whether parts changed after it started. */
export function buildState(build, parts) {
  if (!build?.project) return 'noproject';
  const run = build.run;
  if (!run) return 'none';
  if (run.state === 'running') return 'running';
  if (run.state === 'failed') return 'failed';
  if (run.state === 'cancelled') return 'cancelled';
  const newer = parts.some(part => (part.turns || []).some(turn => !turn.undone && turn.endedAt > run.startedAt));
  return newer ? 'stale' : 'ready';
}

/** What happened last, newest first: turns, undos, task moves, feedback, evidence and builds. */
export function graphEvents(task, parts, build) {
  const events = [];
  for (const part of parts) {
    if (part.state === 'working') events.push({ kind: 'working', at: part.session?.lastInputAt || part.turns?.[0]?.endedAt || '', part: part.title });
    for (const turn of part.turns || []) {
      events.push({ kind: 'turn', at: turn.endedAt, part: part.title, files: turn.total ?? turn.files?.length ?? 0 });
      if (turn.undone) events.push({ kind: 'undone', at: turn.undone.at, part: part.title });
    }
  }
  for (const move of task.history || []) events.push({ kind: 'state', at: move.at, to: move.to, by: move.by });
  for (const item of task.feedback || []) events.push({ kind: 'feedback', at: item.at, part: parts.find(part => part.chat.id === item.chat)?.title || '' });
  for (const item of task.evidence || []) events.push({ kind: 'evidence', at: item.at, text: item.text });
  if (build?.run) events.push({ kind: 'build', at: build.run.endedAt || build.run.startedAt, state: build.run.state, stage: build.run.stage });
  // Work in hand is the news while it lasts, whatever else happened since it began.
  return events.filter(event => event.at || event.kind === 'working').sort((a, b) => Number(b.kind === 'working') - Number(a.kind === 'working') || String(b.at).localeCompare(String(a.at))).slice(0, EVENTS);
}

/** From the bus at `fromY` up or down to a row at `toY`, then right into it (Genex `bend`). */
function bend(x, fromY, toY, toX, r) {
  if (fromY === toY) return `M${x} ${fromY} H${toX}`;
  const dir = toY > fromY ? 1 : -1;
  return `M${x} ${fromY} V${toY - dir * r} Q${x} ${toY} ${x + r} ${toY} H${toX}`;
}

/** Along a row to the out bus at `x`, down or up to `midY`, then right into the build (Genex `join`). */
function join(x, fromY, midY, toX, r) {
  if (fromY === midY) return `H${toX}`;
  const dir = midY > fromY ? 1 : -1;
  return `H${x - r} Q${x} ${fromY} ${x} ${fromY + dir * r} V${midY - dir * r} Q${x} ${midY} ${x + r} ${midY} H${toX}`;
}

/**
 * The whole graph of one task, laid out. `parts` are the task's linked chats with their session
 * (null when the chat no longer exists), turns (newest first, as Snapshots lists them), picture and
 * the media they delivered; `build` is the task project's latest run; `assets` the task's own files.
 * A task without chats still gets one empty slot, so the canvas always reads request → part → build.
 */
export function taskGraph({ card, parts: input = [], build = null, assets = [] }) {
  const task = card.task;
  const G = GRAPH;
  const parts = input.map(part => {
    const roleName = part.session?.roleName || '';
    const agent = part.session?.agent || part.chat.agent || '';
    const title = partTitle(part.session?.name || part.chat.name, { cardTitle: card.title, roleName, fallback: agent });
    const turns = part.turns || [];
    const shaped = { ...part, title, roleName, agent, turns };
    shaped.state = partState(shaped, task.state);
    shaped.gate = partGate(shaped, shaped.state, task);
    return shaped;
  });
  const builtState = buildState(build, parts);

  // Rows: a label over each part, the parts stacked; the request and the build sit on their middle.
  const rows = parts.length ? parts : [null];
  const rowH = G.labelH + G.partH;
  const lines = rows.map((_, index) => index * (rowH + G.rowGap) + G.labelH + G.partH / 2);
  const rowsMid = (lines[0] + lines.at(-1)) / 2;
  const top = G.pad + Math.max(0, G.requestH / 2 - rowsMid);
  const midY = top + rowsMid;
  const nodes = [], edges = [], gates = [];

  const done = task.criteria.filter(item => item.done).length;
  nodes.push({ id: 'request', type: 'request', x: G.pad, y: midY - G.requestH / 2, w: G.requestW, h: G.requestH, goal: task.goal, criteria: { done, total: task.criteria.length } });

  // The task's own files and the media the parts delivered, newest delivery first.
  const delivered = [];
  for (const part of parts) for (const item of part.delivered || []) if (!delivered.some(other => other.path === item.path)) delivered.push({ ...item, part: part.chat.id });
  delivered.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const items = [...delivered.map(item => ({ ...item, from: 'part' })), ...assets.filter(item => !delivered.some(other => other.path === item.path)).map(item => ({ ...item, from: 'task' }))].slice(0, 40);
  const assetsTop = midY + G.requestH / 2 + G.assetsGap;
  nodes.push({ id: 'assets', type: 'assets', x: G.pad, y: assetsTop, w: G.assetsW, h: G.assetsH, count: items.length, delivered: delivered.length, thumbs: items.filter(item => item.url && item.kind === 'image').slice(0, ASSETS_SHOWN).map(item => item.url), items });
  edges.push({ id: 'assets', d: `M${G.pad + G.requestW / 2} ${midY + G.requestH / 2} V${assetsTop}`, kind: 'dotted' });

  const buildNode = { id: 'build', type: 'build', x: BUILD_X, y: midY - G.buildH / 2, w: G.buildW, h: G.buildH, state: builtState, project: build?.project || null, run: build?.run ? { id: build.run.id, state: build.run.state, stage: build.run.stage, startedAt: build.run.startedAt, endedAt: build.run.endedAt, error: build.run.error || null, source: build.run.source?.label || null, artifact: build.run.artifact?.path || null } : null, picture: build?.picture || null };
  edges.push({ id: 'start', d: `M${G.pad + G.requestW} ${midY} H${BUS_X}`, kind: 'solid' });
  rows.forEach((part, index) => {
    const y = top + index * (rowH + G.rowGap);
    const cy = lines[index] + top;
    const node = part
      ? { id: `part:${part.chat.id}`, type: 'part', chatId: part.chat.id, sessionId: part.session?.id || null, open: part.session?.open !== false && !!part.session, title: part.title, roleName: part.roleName, agent: part.agent, state: part.state, gate: part.gate, tries: part.turns.length, kept: part.turns.filter(turn => !turn.undone).length, review: part.review || null, picture: part.picture || null, turns: part.turns.slice(0, 6).map(turn => ({ id: turn.id, endedAt: turn.endedAt, total: turn.total ?? turn.files?.length ?? 0, undone: !!turn.undone })) }
      : { id: 'slot', type: 'slot', state: 'empty', gate: 'pending' };
    nodes.push({ ...node, x: PART_X, y: y + G.labelH, w: G.partW, h: G.partH, label: { x: PART_X, y, w: G.partW + G.busGap, h: G.labelH } });
    const kept = part && part.turns.some(turn => !turn.undone);
    edges.push({ id: `in:${node.id}`, d: bend(BUS_X, midY, cy, PART_X, G.corner), kind: part?.state === 'working' ? 'live' : kept ? 'solid' : 'dotted' });
    edges.push({ id: `out:${node.id}`, d: `M${PART_X + G.partW} ${cy} ${join(OUT_BUS, cy, midY, BUILD_X, G.corner)}`, kind: !kept ? 'dotted' : builtState === 'ready' ? 'solid' : 'pending' });
    gates.push({ target: node.id, state: node.gate, x: PART_X, y: cy });
  });
  // Solid lines are drawn last, so where lines share a bus the settled one shows (as in Genex).
  edges.sort((a, b) => Number(a.kind === 'solid') - Number(b.kind === 'solid'));
  gates.push({ target: 'build', state: builtState === 'ready' ? 'passed' : ['stale', 'failed'].includes(builtState) ? 'changes' : 'pending', x: BUILD_X, y: midY });
  nodes.push(buildNode);

  const right = BUILD_X + G.buildW + G.pad;
  const bottom = Math.max(...nodes.map(node => node.y + node.h)) + G.pad;
  const since = [...(task.history || [])].reverse().find(move => move.to === task.state)?.at || null;
  return {
    id: card.id, title: card.title, state: task.state, kind: task.kind, projectId: task.projectId || null, approval: task.approval || null, evidence: (task.evidence || []).length,
    status: { state: parts.some(part => part.state === 'working') ? 'working' : task.state, since, build: builtState },
    events: graphEvents(task, parts, build), nodes, edges, gates, width: right, height: bottom,
  };
}

const existing = file => stat(file).then(info => info.isFile(), () => false);
const withTimeout = (promise, ms) => Promise.race([promise, new Promise(resolve => setTimeout(resolve, ms).unref?.())]);

/** Gathers the facts for one task's graph from the services that already keep them (files only, no AI). */
export class TaskGraphs {
  constructor({ workspace, sessions, snapshots, builds, projects, files, repo }) { Object.assign(this, { workspace, sessions, snapshots, builds, projects, files, repo }); }

  /**
   * A chat's recorded turns, newest first, and how many of its kept files carry a "reviewed" or
   * "undone" mark from the Changes view (a mark counts while the file is as it was marked). A project
   * still taking its first checkpoint answers with none.
   */
  async turns(session) {
    const { project, store } = await this.snapshots.storeFor(session).catch(() => ({}));
    if (!store) return { project: null, turns: [], review: null };
    if (!store.data) await withTimeout(store.run(() => store.init()), 2500).catch(() => {});
    const own = (store.data?.entries || []).filter(entry => entry.sessionId === session.id);
    const heads = new Map();
    for (const entry of own.filter(item => !item.undone).sort((a, b) => a.endedAt.localeCompare(b.endedAt))) for (const file of entry.files) heads.set(file.path, entry.after);
    const marks = store.data?.review?.[session.id] || {};
    const marked = state => [...heads].filter(([file, head]) => marks[file]?.state === state && marks[file].head === head).length;
    return { project, turns: own.reverse().map(entry => this.snapshots.publicEntry(entry)), review: { total: heads.size, accepted: marked('accepted'), reverted: marked('reverted') } };
  }

  /** A content URL for an existing file, or null. */
  async url(file) { return file && await existing(file) ? this.files.url(file) : null; }

  async part(chat, card) {
    const raw = this.sessions.items.get(chat.id);
    const session = raw ? { id: raw.id, name: raw.name, agent: raw.agent, activity: raw.activity, attention: !!raw.attention, open: raw.open !== false, roleName: raw.roleName || '', hasConversation: !!raw.hasConversation, lastInputAt: raw.lastInputAt || null } : null;
    const { project, turns, review } = raw ? await this.turns(raw) : { project: null, turns: [], review: null };
    const root = project?.path || raw?.cwd || null;
    // The newest image a kept turn added or changed (as it is on disk now), else the newest marked screenshot sent to this chat.
    const delivered = [];
    for (const turn of turns.filter(item => !item.undone)) for (const file of turn.files) {
      const kind = file.status !== 'D' && mediaKind(file.path);
      if (!kind || !root || delivered.some(item => item.relative === file.path) || delivered.length >= 24) continue;
      const full = path.join(root, file.path);
      // Only what is still on disk: a later turn may have moved or removed it.
      const url = kind === 'image' ? await this.url(full) : null;
      if (url || (kind !== 'image' && await existing(full))) delivered.push({ name: path.basename(file.path), relative: file.path, path: full, kind, at: turn.endedAt, url });
    }
    let picture = delivered.find(item => item.url)?.url || null;
    if (!picture) for (const item of [...(card.task.feedback || [])].reverse().filter(entry => entry.chat === chat.id)) if ((picture = await this.url(path.resolve(this.repo, item.source)))) break;
    return { chat, session, turns, review, picture, delivered };
  }

  async graph(cardId) {
    const card = (await this.workspace.registry()).entities.find(item => item.id === cardId);
    if (!card) throw Object.assign(new Error(say('Workspace card was not found.', 'Kart bulunamadı.')), { status: 404 });
    if (!card.task) throw Object.assign(new Error(say('This card has no task.', 'Bu kartta görev yok.')), { status: 400 });
    const task = card.task;
    const projectCard = task.projectId ? (await this.projects.included().catch(() => [])).find(item => item.id === task.projectId) : null;
    const base = projectCard?.project.path || this.repo;
    const parts = await Promise.all((task.chats || []).map(chat => this.part(chat, card)));
    const run = projectCard ? (await this.builds.list(projectCard.id).catch(() => []))[0] || null : null;
    const evidence = [...(task.evidence || [])].reverse().find(item => ['image', 'build'].includes(item.kind) && item.path && mediaKind(item.path) === 'image');
    const resolve = file => path.isAbsolute(file) ? file : path.join(base, file);
    const picture = await this.url(run?.screenshot) || (evidence ? await this.url(resolve(evidence.path)) : null);
    const own = [task.reference, ...(task.files || [])].filter(file => file && !/^https?:\/\//i.test(file));
    const assets = await Promise.all([...new Set(own)].slice(0, 30).map(async file => {
      const full = resolve(file), kind = mediaKind(file) || 'file';
      return { name: path.basename(file), path: full, kind, exists: await existing(full), url: kind === 'image' ? await this.url(full) : null };
    }));
    return taskGraph({ card, parts, build: { project: projectCard ? { id: projectCard.id, title: projectCard.title } : null, run, picture }, assets });
  }
}
