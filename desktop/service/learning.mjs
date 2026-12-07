import { EventEmitter } from 'node:events';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, readdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { Brain } from './brain.mjs';
import { readJson, saveJson, say, within } from './util.mjs';

/**
 * Self-improving skills: lessons an agent proposes for the Workshop's shared skills
 * (.agents/skills/<name>/SKILL.md) or a project's Brain files (.atolye/bilgi/*.md and the scoped
 * rules in .atolye/kurallar/*.md), and the user's work profile (context/calisma-sekli.md, proposed by
 * the work journal in journal.mjs), reviewed and applied by the user. No AI is called here: a
 * proposal is a JSON file an agent wrote during a turn the user started, dropped in
 * <root>/.atolye/oneriler/. Applying writes one file and logs the text it replaced, so "Undo"
 * puts it back.
 *
 * Adapted from Genex Desktop (MIT, (c) 2026 genex.games): the bounded anchored edits from
 * src/shared/skill-edits.ts, the "one file a suggestion may write" and rebase-or-refuse rules from
 * src/main/self-changes.ts (proposalTarget, rebaseProposal), the path check from
 * src/shared/self-change-files.ts, and the line diff from src/renderer/edit-diff.ts.
 */

export const PROPOSAL_FOLDER = '.atolye/oneriler';
export const PROFILE_FILE = 'context/calisma-sekli.md';
const ARCHIVE = '.arsiv';
const STATE_FILE = 'learning.json';
const LOG_LIMIT = 100;
const MAX_TEXT = 400 * 1024;
const MAX_PROPOSAL_BYTES = 512 * 1024;
const SCAN_MS = 15000;
const RECENT_DAYS = 7;
export const SKILL_SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/i;
const FILE_NAME = /^[a-z0-9][a-z0-9._-]{0,80}\.md$/i;
const PROPOSAL_ID = /^[\w.-]{1,100}$/;

// ── Anchored edits (Genex skill-edits.ts) ───────────────────────────────────────────────────
export const EDIT_OPS = ['append', 'insert_after', 'replace', 'delete'];
const PROTECTED_MARKER = '<!-- SLOW_UPDATE -->';
const ANCHORED = new Set(['insert_after', 'replace', 'delete']);

function protectedSpan(text) {
  const start = text.indexOf(PROTECTED_MARKER);
  if (start < 0) return null;
  const end = text.indexOf(PROTECTED_MARKER, start + PROTECTED_MARKER.length);
  return end < 0 ? { start, end: text.length } : { start, end: end + PROTECTED_MARKER.length };
}
const overlaps = (index, length, span) => !!span && index >= 0 && index < span.end && index + length > span.start;

function applyOne(text, edit, span) {
  const op = edit.op;
  // An empty anchor matches at offset 0 and would land above the front matter.
  const anchor = typeof edit.anchor === 'string' ? edit.anchor : undefined;
  if (ANCHORED.has(op) && !anchor?.trim()) return { ok: false, reason: `${op} needs an anchor` };
  if (op === 'append') return edit.text ? { ok: true, text: `${text.replace(/\s*$/, '')}\n${edit.text}\n` } : { ok: false, reason: 'append needs text' };
  if (!ANCHORED.has(op)) return { ok: false, reason: `unknown op: ${String(op)}` };
  const index = text.indexOf(anchor);
  if (index < 0) return { ok: false, reason: `anchor not found: ${anchor.slice(0, 80)}` };
  if (op === 'insert_after') {
    const at = index + anchor.length;
    if (overlaps(at, 0, span)) return { ok: false, reason: 'anchor is inside a protected region' };
    return { ok: true, text: `${text.slice(0, at)}\n${edit.text ?? ''}${text.slice(at)}` };
  }
  if (overlaps(index, anchor.length, span)) return { ok: false, reason: `cannot ${op} inside a protected region` };
  return { ok: true, text: text.slice(0, index) + (op === 'replace' ? String(edit.text ?? '') : '') + text.slice(index + anchor.length) };
}

/** Applies the edits in order; each lands whole or is rejected with a reason. */
export function applyEdits(text, edits) {
  let out = text;
  const applied = [], rejected = [];
  for (const value of edits) {
    const edit = value && typeof value === 'object' ? value : {};
    const result = applyOne(out, edit, protectedSpan(out));
    if (result.ok) { out = result.text; applied.push(edit); } else rejected.push({ edit, reason: result.reason });
  }
  return { text: out, applied, rejected };
}

// ── Which file a proposal may write (Genex proposalTarget / isWorkspaceRelative) ─────────────
/**
 * The root-relative file a proposal may write, or an error. The Workshop root accepts its shared
 * skills (a Claude copy is mapped to its maintained source); every root accepts its Brain detail
 * files and scoped rules. Nothing with `..`, an absolute path or an empty segment.
 */
export function proposalTarget(value, { workshop = false } = {}) {
  let file = typeof value === 'string' ? value.trim().replaceAll('\\', '/').replace(/^\.\//, '') : '';
  if (!file || file.startsWith('/') || /^[a-z]:/i.test(file) || file.split('/').some(part => part === '..' || part === '.' || part === '')) throw refused(say('This proposal names a file outside the allowed folders.', 'Bu öneri izin verilen klasörlerin dışında bir dosya gösteriyor.'));
  if (workshop && file === PROFILE_FILE) return file;
  if (workshop && file.startsWith('.claude/skills/')) file = `.agents/skills/${file.slice('.claude/skills/'.length)}`;
  const parts = file.split('/');
  const skill = workshop && parts[0] === '.agents' && parts[1] === 'skills' && SKILL_SLUG.test(parts[2] || '')
    && ((parts.length === 4 && FILE_NAME.test(parts[3])) || (parts.length === 5 && parts[3] === 'references' && FILE_NAME.test(parts[4])));
  const brain = parts.length === 3 && parts[0] === '.atolye' && ['bilgi', 'kurallar'].includes(parts[1]) && FILE_NAME.test(parts[2]);
  if (!skill && !brain) throw refused(workshop
    ? say('A proposal may change only .agents/skills/<name>/SKILL.md, .atolye/bilgi/*.md or .atolye/kurallar/*.md.', 'Öneri yalnızca .agents/skills/<ad>/SKILL.md, .atolye/bilgi/*.md ya da .atolye/kurallar/*.md dosyalarını değiştirebilir.')
    : say('A project proposal may change only .atolye/bilgi/*.md or .atolye/kurallar/*.md.', 'Proje önerisi yalnızca .atolye/bilgi/*.md ya da .atolye/kurallar/*.md dosyalarını değiştirebilir.'));
  return file;
}
export const kindOf = file => file === PROFILE_FILE ? 'profile' : file.startsWith('.agents/skills/') ? 'skill' : file.startsWith('.atolye/kurallar/') ? 'rule' : 'brain';

class Refused extends Error { constructor(message) { super(message); this.status = 409; } }
const refused = message => new Refused(message);
export { Refused };

const lf = text => String(text ?? '').replace(/^﻿/, '').replace(/\r\n/g, '\n');
export const hashText = text => createHash('sha256').update(lf(text)).digest('hex').slice(0, 16);
const clip = (value, limit) => { const line = String(value ?? '').replace(/\s+/g, ' ').trim(); return line.length > limit ? line.slice(0, limit - 1) + '…' : line; };

/** A proposal file as stored, every field checked: an agent wrote it, so nothing is trusted. */
export function normalizeProposal(raw, { id, workshop, fallbackAt }) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw refused(say('This proposal is damaged. Discard it.', 'Bu öneri bozuk. Atın.'));
  const target = proposalTarget(raw.target ?? raw.file, { workshop });
  const edits = Array.isArray(raw.edits) ? raw.edits.slice(0, 30).filter(edit => edit && typeof edit === 'object').map(edit => ({ op: String(edit.op || ''), ...(typeof edit.anchor === 'string' ? { anchor: lf(edit.anchor).slice(0, 20000) } : {}), ...(edit.text != null ? { text: lf(edit.text).slice(0, 40000) } : {}) })) : [];
  const proposedText = typeof raw.proposedText === 'string' ? lf(raw.proposedText) : null;
  if (proposedText != null && proposedText.length > MAX_TEXT) throw refused(say('This proposal is too large.', 'Bu öneri çok büyük.'));
  if (!edits.length && proposedText == null) throw refused(say('This proposal has no edits. Discard it.', 'Bu önerinin değişikliği yok. Atın.'));
  const at = typeof raw.createdAt === 'string' && !Number.isNaN(Date.parse(raw.createdAt)) ? new Date(raw.createdAt).toISOString() : fallbackAt;
  return {
    id, target, kind: kindOf(target), title: clip(raw.title, 140) || path.posix.basename(target), rationale: clip(raw.rationale, 1200),
    chat: clip(raw.chat ?? raw.sourceChat ?? raw.sessionId, 120) || null, createdAt: at, edits, proposedText,
    currentText: typeof raw.currentText === 'string' ? lf(raw.currentText) : null,
  };
}

/**
 * The text a proposal leaves in its file today (Genex rebaseProposal). Whole text lands only on the
 * text it was written for; otherwise its own edits are replayed on today's text — every one of
 * them, or it is refused. Edits-only proposals are replayed the same way.
 */
export function rebase(proposal, current, base) {
  current = lf(current);
  const written = proposal.currentText ?? base;
  if (proposal.proposedText != null && written != null && lf(written) === current) return proposal.proposedText;
  if (proposal.edits.length) {
    if (proposal.proposedText != null && written != null) {
      // The edits must be the ones that made the whole text, or they describe some other change.
      const original = applyEdits(lf(written), proposal.edits);
      if (original.text !== proposal.proposedText) throw refused(say('This proposal’s edits do not match its text. Discard it.', 'Bu önerinin düzenlemeleri metniyle uyuşmuyor. Atın.'));
    }
    const replay = applyEdits(current, proposal.edits);
    if (replay.rejected.length === 0) return replay.text;
    throw refused(say(`The file changed after this proposal and it no longer fits (${replay.rejected[0].reason}). Discard it or edit it by hand.`, `Dosya bu öneriden sonra değişti ve öneri artık oturmuyor (${replay.rejected[0].reason}). Atın ya da elle düzenleyin.`));
  }
  if (written == null && proposal.proposedText != null) throw refused(say('This proposal does not say which text it was written for. Edit it by hand or discard it.', 'Bu öneri hangi metne göre yazıldığını söylemiyor. Elle düzenleyin ya da atın.'));
  throw refused(say('The file changed after this proposal was written. Discard it; the agent can propose again.', 'Dosya bu öneri yazıldıktan sonra değişti. Atın; ajan yeniden önerebilir.'));
}

// ── Line diff (Genex edit-diff.ts), with line numbers like the Changes view ─────────────────
const MAX_CELLS = 4_000_000;
export function lineDiff(before, after, context = 3) {
  const a = lf(before) ? lf(before).split('\n') : [], b = lf(after) ? lf(after).split('\n') : [];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const lines = [];
  let oldNo = 1, newNo = 1;
  const ctx = text => lines.push({ tone: 'ctx', text, old: oldNo++, new: newNo++ });
  const del = text => lines.push({ tone: 'del', text, old: oldNo++ });
  const add = text => lines.push({ tone: 'add', text, new: newNo++ });
  a.slice(0, start).forEach(ctx);
  const midA = a.slice(start, endA), midB = b.slice(start, endB);
  if (midA.length * midB.length > MAX_CELLS) { midA.forEach(del); midB.forEach(add); } else {
    const width = midB.length + 1, table = new Uint32Array((midA.length + 1) * width);
    for (let i = midA.length - 1; i >= 0; i--) for (let j = midB.length - 1; j >= 0; j--) table[i * width + j] = midA[i] === midB[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    let i = 0, j = 0;
    while (i < midA.length && j < midB.length) {
      if (midA[i] === midB[j]) { ctx(midA[i]); i++; j++; } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) del(midA[i++]); else add(midB[j++]);
    }
    midA.slice(i).forEach(del); midB.slice(j).forEach(add);
  }
  a.slice(endA).forEach(ctx);
  const changed = lines.map(line => line.tone !== 'ctx');
  const near = index => changed.slice(Math.max(0, index - context), index + context + 1).some(Boolean);
  const out = [];
  lines.forEach((line, index) => { if (near(index)) out.push(line); else if (out.at(-1)?.tone !== 'gap') out.push({ tone: 'gap', text: '' }); });
  return out;
}

// ── Files ───────────────────────────────────────────────────────────────────────────────────
const readText = file => readFile(file, 'utf8').then(text => text, () => null);
const exists = file => stat(file).then(() => true, () => false);
const eolOf = text => /\r\n/.test(text) ? '\r\n' : '\n';
const listMd = async folder => (await readdir(folder, { withFileTypes: true }).catch(() => [])).filter(entry => entry.isFile() && FILE_NAME.test(entry.name)).map(entry => entry.name).sort();
const git = (folder, args) => new Promise(resolve => {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[key];
  execFile('git', ['-c', 'core.quotepath=false', '-C', folder, ...args], { env, windowsHide: true, timeout: 6000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => resolve(error ? null : stdout));
});

/** The absolute file a root-relative target names, refusing links that leave the root. */
export async function resolveTarget(root, file) {
  const realRoot = await realpath(root);
  const absolute = path.resolve(realRoot, ...file.split('/'));
  if (!within(realRoot, absolute) || absolute === realRoot) throw refused(say('Path is outside this location', 'Yol bu konumun dışında'));
  // Every existing step must stay inside: a junction under .atolye or .agents could point anywhere.
  let probe = absolute;
  while (!(await exists(probe)) && probe !== realRoot) probe = path.dirname(probe);
  if (!within(realRoot, await realpath(probe))) throw refused(say('Link leaves this location', 'Bağlantı bu konumun dışına çıkıyor'));
  return absolute;
}

export class Learning extends EventEmitter {
  /**
   * `projects()` returns the included project cards as { id, title, path } (the Workshop's own
   * card included or not; it is matched to the repo and treated as the Workshop root).
   */
  constructor({ repo, stateDir, projects = async () => [], scanMs = SCAN_MS, now = () => new Date() }) {
    super();
    Object.assign(this, { repo, projects, scanMs, now, file: path.join(stateDir, STATE_FILE), state: null, writes: Promise.resolve(), timer: null, gitCache: new Map(), scanning: null });
  }

  async init() {
    const saved = await readJson(this.file, null);
    this.baseline = !saved;
    this.state = { seen: {}, log: [], ...(saved && typeof saved === 'object' ? saved : {}) };
    if (!Array.isArray(this.state.log)) this.state.log = [];
    if (!this.state.seen || typeof this.state.seen !== 'object') this.state.seen = {};
    if (!this.state.writes || typeof this.state.writes !== 'object') this.state.writes = {};
    return this;
  }
  start() { if (!this.timer && this.scanMs > 0) { this.timer = setInterval(() => void this.scan().catch(() => {}), this.scanMs); this.timer.unref?.(); void this.scan().catch(() => {}); } return this; }
  close() { clearInterval(this.timer); this.timer = null; }
  save() { const value = this.state; this.writes = this.writes.catch(() => {}).then(() => saveJson(this.file, value)); return this.writes; }

  async roots() {
    const repoKey = path.resolve(this.repo).toLowerCase();
    const list = (await this.projects()).filter(item => item?.path && path.resolve(item.path).toLowerCase() !== repoKey);
    return [{ id: 'workshop', title: say('Workshop', 'Stüdyo'), path: this.repo, workshop: true }, ...list.map(item => ({ id: String(item.id), title: String(item.title || path.basename(item.path)), path: item.path, workshop: false }))];
  }
  async root(id) {
    const root = (await this.roots()).find(item => item.id === id);
    if (!root) throw Object.assign(new Error(say('Unknown project.', 'Bilinmeyen proje.')), { status: 404 });
    return root;
  }

  /** Every proposal waiting in one root's folder; damaged files are listed with their error. */
  async proposals(root) {
    const folder = path.join(root.path, ...PROPOSAL_FOLDER.split('/'));
    const names = (await readdir(folder, { withFileTypes: true }).catch(() => [])).filter(entry => entry.isFile() && entry.name.endsWith('.json') && PROPOSAL_ID.test(entry.name.slice(0, -5))).map(entry => entry.name);
    const items = [];
    for (const name of names.sort()) {
      const id = name.slice(0, -5), file = path.join(folder, name);
      const info = await stat(file).catch(() => null);
      if (!info) continue;
      const key = `${root.id}:${id}`;
      try {
        if (info.size > MAX_PROPOSAL_BYTES) throw refused(say('This proposal is too large.', 'Bu öneri çok büyük.'));
        const raw = JSON.parse((await readFile(file, 'utf8')).replace(/^﻿/, ''));
        items.push({ ...normalizeProposal(raw, { id, workshop: root.workshop, fallbackAt: info.mtime.toISOString() }), key, root: root.id, rootTitle: root.title, error: null });
      } catch (error) {
        items.push({ id, key, root: root.id, rootTitle: root.title, target: null, kind: null, title: name, rationale: '', chat: null, createdAt: info.mtime.toISOString(), edits: [], proposedText: null, currentText: null, error: error instanceof SyntaxError ? say('This proposal is not valid JSON. Discard it.', 'Bu öneri geçerli JSON değil. Atın.') : error.message });
      }
    }
    return items;
  }

  /**
   * Looks for proposals the user has not heard about. The first look ever only learns what is
   * already there; afterwards each new file emits 'proposal' once (the bell), and whole-text
   * proposals that do not say what they were written against keep today's text as their base.
   */
  async scan() {
    if (this.scanning) return this.scanning;
    this.scanning = (async () => {
      const fresh = [];
      let changed = false;
      const present = new Set();
      for (const root of await this.roots()) {
        for (const item of await this.proposals(root)) {
          present.add(item.key);
          if (this.state.seen[item.key]) continue;
          const seen = { at: this.now().toISOString() };
          if (!item.error && item.proposedText != null && item.currentText == null) {
            const current = await readText(await resolveTarget(root.path, item.target).catch(() => '')).catch(() => null);
            if (current != null && current.length <= MAX_TEXT) seen.base = lf(current);
          }
          this.state.seen[item.key] = seen;
          changed = true;
          if (!this.baseline) fresh.push(item);
        }
      }
      for (const key of Object.keys(this.state.seen)) if (!present.has(key)) { delete this.state.seen[key]; changed = true; }
      this.baseline = false;
      if (changed) { await this.save(); this.emit('changed'); }
      for (const item of fresh) this.emit('proposal', item);
      return fresh;
    })().finally(() => { this.scanning = null; });
    return this.scanning;
  }

  /** Changed or new files under the learnable folders of a git work tree (cached briefly). */
  async dirty(root) {
    const cached = this.gitCache.get(root.path);
    if (cached && Date.now() - cached.at < 30000) return cached.files;
    const out = await git(root.path, ['ls-files', '-m', '-o', '--exclude-standard', '--', ...(root.workshop ? ['.agents/skills'] : []), '.atolye/bilgi', '.atolye/kurallar']);
    const files = new Set(out ? out.split('\n').map(line => line.trim().replaceAll('\\', '/')).filter(Boolean) : []);
    this.gitCache.set(root.path, { at: Date.now(), files });
    return files;
  }

  /** The learnable files of one root, newest change first within each kind. */
  async files(root) {
    const out = [];
    const add = async (file, name) => {
      const info = await stat(path.join(root.path, ...file.split('/'))).catch(() => null);
      if (info?.isFile()) out.push({ root: root.id, path: file, name, kind: kindOf(file), size: info.size, modified: info.mtime.toISOString() });
    };
    if (root.workshop) {
      await add(PROFILE_FILE, say('Work profile', 'Çalışma şeklim'));
      const skills = await readdir(path.join(root.path, '.agents', 'skills'), { withFileTypes: true }).catch(() => []);
      for (const entry of skills.filter(item => item.isDirectory() && SKILL_SLUG.test(item.name)).sort((a, b) => a.name.localeCompare(b.name))) await add(`.agents/skills/${entry.name}/SKILL.md`, entry.name);
    }
    const realRoot = await realpath(root.path).catch(() => null);
    for (const folder of ['bilgi', 'kurallar']) {
      // A folder that is a link to somewhere else is not this project's Brain.
      const real = await realpath(path.join(root.path, '.atolye', folder)).catch(() => null);
      if (!realRoot || !real || !within(realRoot, real)) continue;
      for (const name of await listMd(real)) await add(`.atolye/${folder}/${name}`, name.slice(0, -3));
    }
    return out;
  }

  /** Everything the panel shows: roots, files with their status, waiting proposals and the log. */
  async overview() {
    await this.scan().catch(() => {});
    const roots = await this.roots();
    const now = this.now().getTime();
    const files = [], proposals = [], edits = [];
    for (const root of roots) {
      const [list, waiting, dirty] = await Promise.all([this.files(root), this.proposals(root), this.dirty(root)]);
      proposals.push(...waiting.map(({ edits: _e, proposedText: _p, currentText: _c, ...item }) => ({ ...item, edits: _e.length })));
      for (const file of list) {
        const pending = waiting.filter(item => item.target === file.path).length;
        const applied = this.state.log.find(entry => entry.root === root.id && entry.path === file.path && !entry.undoneAt);
        let state = 'unchanged', at = null;
        const recent = now - Date.parse(file.modified) < RECENT_DAYS * 86400000;
        // The Workshop's own last write (an apply or an undo) is not someone else's edit.
        const written = this.state.writes[`${root.id}:${file.path}`];
        const ours = !!written && Math.abs(Date.parse(written) - Date.parse(file.modified)) < 5000;
        if (applied && (ours || !recent)) { state = 'updated'; at = applied.at; }
        else if (ours) state = 'unchanged';
        else if (recent || dirty.has(file.path)) { state = 'edited'; at = file.modified; edits.push({ root: root.id, rootTitle: root.title, path: file.path, name: file.name, at: file.modified, git: dirty.has(file.path) }); }
        files.push({ ...file, rootTitle: root.title, state, at, proposals: pending, git: dirty.has(file.path) });
      }
    }
    edits.sort((a, b) => b.at.localeCompare(a.at));
    return {
      roots: roots.map(({ id, title, path: folder, workshop }) => ({ id, title, path: folder, workshop })), files,
      proposals: proposals.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      log: this.state.log.map(({ before: _b, after: _a, ...entry }) => entry), edits: edits.slice(0, 20),
    };
  }

  /** One learnable file's text, for the card. */
  async read(rootId, file) {
    const root = await this.root(rootId);
    const target = proposalTarget(file, { workshop: root.workshop });
    const text = await readText(await resolveTarget(root.path, target));
    if (text == null) throw Object.assign(new Error(say('File not found.', 'Dosya bulunamadı.')), { status: 404 });
    return { root: root.id, path: target, text: lf(text).slice(0, MAX_TEXT), hash: hashText(text), truncated: text.length > MAX_TEXT };
  }

  async proposal(rootId, id) {
    if (!PROPOSAL_ID.test(String(id))) throw Object.assign(new Error(say('Unknown proposal.', 'Bilinmeyen öneri.')), { status: 404 });
    const root = await this.root(rootId);
    const item = (await this.proposals(root)).find(entry => entry.id === id);
    if (!item) throw Object.assign(new Error(say('This proposal is gone.', 'Bu öneri artık yok.')), { status: 404 });
    return { root, item };
  }

  /** A proposal with today's file text, the text it would leave and the diff — or why it no longer fits. */
  async preview(rootId, id) {
    const { root, item } = await this.proposal(rootId, id);
    const { edits, proposedText: _p, currentText: _c, ...summary } = item;
    if (item.error) return { ...summary, edits: edits.length, fits: false, problem: item.error, current: null, result: null, diff: [] };
    const absolute = await resolveTarget(root.path, item.target);
    const raw = await readText(absolute);
    if (raw == null) return { ...summary, edits: edits.length, fits: false, problem: say('The file this proposal changes does not exist.', 'Bu önerinin değiştirdiği dosya yok.'), current: null, result: null, diff: [] };
    const current = lf(raw);
    try {
      const result = rebase(item, current, this.state.seen[item.key]?.base);
      return { ...summary, edits: edits.length, fits: true, problem: null, current, hash: hashText(current), result, diff: lineDiff(current, result) };
    } catch (error) {
      return { ...summary, edits: edits.length, fits: false, problem: error.message, current, hash: hashText(current), result: null, diff: [] };
    }
  }

  /** Writes `text` over the file (keeping its line endings) and copies a shared skill to Claude's copy. */
  async write(root, file, text, eol) {
    const absolute = await resolveTarget(root.path, file);
    await writeFile(absolute, eol === '\r\n' ? text.replace(/\n/g, '\r\n') : text);
    if (root.workshop && file.startsWith('.agents/skills/')) {
      // The same copy `npm run skills:sync` makes, for this one file only (scripts/sync-skills.mjs).
      const copy = path.join(root.path, '.claude', 'skills', ...file.slice('.agents/skills/'.length).split('/'));
      await mkdir(path.dirname(copy), { recursive: true });
      await copyFile(absolute, copy);
    }
    // A scoped rule also lives in .claude/rules and in the guide's list for Codex.
    if (!root.workshop && file.startsWith('.atolye/kurallar/')) await new Brain(root.path).writeRules().catch(() => {});
    this.gitCache.delete(root.path);
    this.state.writes[`${root.id}:${file}`] = (await stat(absolute)).mtime.toISOString();
  }

  async archive(root, id, status) {
    const folder = path.join(root.path, ...PROPOSAL_FOLDER.split('/'));
    const archive = path.join(folder, ARCHIVE);
    await mkdir(archive, { recursive: true });
    if (!(await exists(path.join(folder, '.gitignore')))) await writeFile(path.join(folder, '.gitignore'), '*\n').catch(() => {});
    let target = path.join(archive, `${id}.${status}.json`);
    for (let n = 2; await exists(target); n++) target = path.join(archive, `${id}.${status}-${n}.json`);
    await rename(path.join(folder, `${id}.json`), target);
    delete this.state.seen[`${root.id}:${id}`];
  }

  /**
   * Applies a proposal. `text` is the user's own edit of the result, which lands only on the text
   * it was edited against (`hash`); otherwise the proposal is rebased on today's file or refused.
   */
  async apply(rootId, id, { text, hash } = {}) {
    const { root, item } = await this.proposal(rootId, id);
    if (item.error) throw refused(item.error);
    const absolute = await resolveTarget(root.path, item.target);
    const raw = await readText(absolute);
    if (raw == null) throw refused(say('The file this proposal changes does not exist.', 'Bu önerinin değiştirdiği dosya yok.'));
    const current = lf(raw);
    let result;
    if (typeof text === 'string') {
      if (hash !== hashText(current)) throw refused(say('The file changed while you were editing. Reopen the proposal and edit again.', 'Siz düzenlerken dosya değişti. Öneriyi yeniden açıp tekrar düzenleyin.'));
      result = lf(text);
    } else result = rebase(item, current, this.state.seen[item.key]?.base);
    if (result.length > MAX_TEXT) throw refused(say('The result is too large.', 'Sonuç çok büyük.'));
    if (result === current) throw refused(say('This proposal changes nothing in the file. Discard it.', 'Bu öneri dosyada hiçbir şeyi değiştirmiyor. Atın.'));
    await this.write(root, item.target, result, eolOf(raw));
    const entry = { id: randomUUID(), at: this.now().toISOString(), root: root.id, rootTitle: root.title, path: item.target, kind: item.kind, title: item.title, rationale: item.rationale, chat: item.chat, proposal: item.id, edited: typeof text === 'string', added: 0, removed: 0, before: current, after: result, undoneAt: null };
    for (const line of lineDiff(current, result, 0)) { if (line.tone === 'add') entry.added++; if (line.tone === 'del') entry.removed++; }
    this.state.log = [entry, ...this.state.log].slice(0, LOG_LIMIT);
    await this.archive(root, item.id, 'uygulandi');
    await this.save();
    this.emit('changed');
    const { before: _b, after: _a, ...summary } = entry;
    return summary;
  }

  async discard(rootId, id) {
    if (!PROPOSAL_ID.test(String(id))) throw Object.assign(new Error(say('Unknown proposal.', 'Bilinmeyen öneri.')), { status: 404 });
    const root = await this.root(rootId);
    if (!(await exists(path.join(root.path, ...PROPOSAL_FOLDER.split('/'), `${id}.json`)))) throw Object.assign(new Error(say('This proposal is gone.', 'Bu öneri artık yok.')), { status: 404 });
    await this.archive(root, id, 'atildi');
    await this.save();
    this.emit('changed');
    return { discarded: id };
  }

  /** The diff an applied change made, for the log. */
  change(entryId) {
    const entry = this.state.log.find(item => item.id === entryId);
    if (!entry) throw Object.assign(new Error(say('Unknown change.', 'Bilinmeyen değişiklik.')), { status: 404 });
    const { before, after, ...summary } = entry;
    return { ...summary, diff: lineDiff(before, after) };
  }

  /**
   * Puts back the text an applied change replaced. A file edited again since is left alone unless
   * `force`: undoing would also remove those later edits.
   */
  async undo(entryId, { force = false } = {}) {
    const entry = this.state.log.find(item => item.id === entryId);
    if (!entry) throw Object.assign(new Error(say('Unknown change.', 'Bilinmeyen değişiklik.')), { status: 404 });
    if (entry.undoneAt) throw refused(say('This change is already undone.', 'Bu değişiklik zaten geri alındı.'));
    const root = await this.root(entry.root);
    const file = proposalTarget(entry.path, { workshop: root.workshop });
    const absolute = await resolveTarget(root.path, file);
    const raw = await readText(absolute);
    if (raw != null && lf(raw) !== entry.after && !force) return { undone: false, conflict: true };
    await this.write(root, file, entry.before, raw == null ? '\n' : eolOf(raw));
    entry.undoneAt = this.now().toISOString();
    await this.save();
    this.emit('changed');
    return { undone: true, conflict: false };
  }

  /**
   * The message "Learn from this chat" puts in the composer (never sent by the Workshop). It names
   * the folder for the chat's project and the Workshop's shared skills, and the one-file contract.
   */
  async prompt({ cwd, sessionId }) {
    const roots = await this.roots();
    const key = cwd ? path.resolve(cwd).toLowerCase() : '';
    const project = roots.filter(root => !root.workshop && (key === path.resolve(root.path).toLowerCase() || key.startsWith(path.resolve(root.path).toLowerCase() + path.sep))).sort((a, b) => b.path.length - a.path.length)[0];
    const folder = root => path.join(root.path, ...PROPOSAL_FOLDER.split('/'));
    const where = project
      ? say(`Project Brain files (\`.atolye/bilgi/*.md\`, \`.atolye/kurallar/*.md\`) → \`${folder(project)}\`; shared skills (\`.agents/skills/<name>/SKILL.md\`) → \`${folder(roots[0])}\`.`, `Proje Beyni dosyaları (\`.atolye/bilgi/*.md\`, \`.atolye/kurallar/*.md\`) → \`${folder(project)}\`; paylaşılan beceriler (\`.agents/skills/<ad>/SKILL.md\`) → \`${folder(roots[0])}\`.`)
      : say(`Shared skills (\`.agents/skills/<name>/SKILL.md\`) → \`${folder(roots[0])}\`.`, `Paylaşılan beceriler (\`.agents/skills/<ad>/SKILL.md\`) → \`${folder(roots[0])}\`.`);
    const shape = `{"target":"…","title":"…","rationale":"…","edits":[{"op":"replace|insert_after|append|delete","anchor":"…","text":"…"}],"chat":"${sessionId || ''}","createdAt":"<ISO>"}`;
    return say(
      `Is there a lasting lesson in this chat that would help next time? If so, do not edit the file yourself; write one proposal file \`<short-name>.json\`: ${shape}. \`anchor\` is exact existing text. Folders: ${where} If there is no lesson, just say so.`,
      `Bu sohbette bir dahaki sefere işe yarayacak kalıcı bir ders var mı? Varsa dosyayı kendin değiştirme; tek bir öneri dosyası yaz, \`<kisa-ad>.json\`: ${shape}. \`anchor\` dosyadaki birebir metindir. Klasörler: ${where} Ders yoksa yalnızca bunu söyle.`,
    );
  }

  /** Routes under /api/learning; returns true when it answered. */
  async handle(method, url, data, response, json) {
    const route = url.pathname.slice('/api/learning'.length), query = url.searchParams;
    if (method === 'GET' && route === '') { json(response, 200, await this.overview()); return true; }
    if (method === 'GET' && route === '/file') { json(response, 200, await this.read(query.get('root') || '', query.get('path') || '')); return true; }
    if (method === 'GET' && route === '/proposal') { json(response, 200, await this.preview(query.get('root') || '', query.get('id') || '')); return true; }
    if (method === 'GET' && route === '/change') { json(response, 200, this.change(query.get('id') || '')); return true; }
    if (method === 'POST' && route === '/apply') { json(response, 200, await this.apply(String(data.root || ''), String(data.id || ''), { text: typeof data.text === 'string' ? data.text : undefined, hash: data.hash })); return true; }
    if (method === 'POST' && route === '/discard') { json(response, 200, await this.discard(String(data.root || ''), String(data.id || ''))); return true; }
    if (method === 'POST' && route === '/undo') { json(response, 200, await this.undo(String(data.id || ''), { force: data.force === true })); return true; }
    if (method === 'POST' && route === '/prompt') { json(response, 200, { text: await this.prompt({ cwd: typeof data.cwd === 'string' ? data.cwd : '', sessionId: typeof data.sessionId === 'string' ? data.sessionId : '' }) }); return true; }
    return false;
  }
}
