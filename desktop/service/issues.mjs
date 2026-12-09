import { EventEmitter } from 'node:events';
import path from 'node:path';
import { watch } from 'node:fs';
import { mkdir, readdir, readFile, rename, stat, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { readJson, saveJson, say } from './util.mjs';

// The to-do list (Yapılacaklar; its items are "iş"): Linear-style issues with a status, a priority, labels, a project and an
// assignee — one of the Workshop's roles or a plain agent. "Send" opens a chat with that AI in the
// project folder and gives it the issue as its prompt; the linked chat then moves the issue along
// (a turn starting = in progress, a finished turn = in review). Only the user marks an issue done.
// Kept in the state folder, no AI involved; nothing is added to any chat unless the user sends it.
// The inbox (inbox/gorevler/*.json) lets an AI in any chat add an issue: the file is turned into an
// issue and removed, whether the Workshop was open or not when it was written. What an AI files on its own
// (work left over, an idea) arrives as a suggestion (`suggested`): it waits in its own group until the user
// accepts it into the list or throws it away. Only a file marked `requested` (the user asked for it in the
// chat) becomes a plain issue at once.
// `plain` is the same work told to the user in everyday words, since the description is written for an agent: the
// agent that files a suggestion writes it, and a small AI call (`plainer`) fills in a suggestion that came without one.
// Editing the title or description of a suggestion clears the note, so it is written again from the new text.
// Relations: `parentId` makes an issue a sub-issue of another (no loops), `blockedBy` lists the issues
// it waits for (no loops either). Unknown ids are dropped; deleting an issue unlinks it and restoring
// it links it back. Issues saved before relations existed simply have none.
// The list is the record, the work net is where the work is run (decided 2026-10-13, knowledge/atolye-uyum.md):
// a finished turn means "waiting for approval" (in_review), approving the chat on the net (its green mark)
// makes the issue done and "come back" puts it back to do. A chat approved without an issue gets a done one of
// its own (`fromApproval`), so the record stays after the chat is deleted (2026-10-15). `keep` is chosen before sending: what of the result
// is written back to the issue (`outcome`): the agent's short note, the picture the net already took and the
// agent's own cost estimate. Nothing extra is asked of any AI for it; all of it is already there.
// The queue (issue-queue.mjs) sends ticked issues one by one while the user is away; one it could not
// finish goes back to do with `stuck` ({ at, reason }) on it until it is sent again.
// Beyin (the chat the user marks, conductor.mjs) may read the list and move an issue's status, and leave a short
// note (`notes`: [{ at, by, text }], newest last) that the detail panel shows read-only. It never deletes (2026-11-10).

export const ISSUE_STATES = ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled'];
export const PRIORITIES = [0, 1, 2, 3, 4]; // none, urgent, high, medium, low
export const LABEL_COLORS = ['#eb5757', '#f2994a', '#f2c94c', '#4cb782', '#26b5ce', '#5e6ad2', '#bb87fc', '#95a2b3'];
export const DEFAULT_LABELS = [
  { id: 'hata', name: 'Hata', color: '#eb5757' },
  { id: 'ozellik', name: 'Özellik', color: '#bb87fc' },
  { id: 'iyilestirme', name: 'İyileştirme', color: '#4ea7fc' },
  { id: 'tasarim', name: 'Tasarım', color: '#f2994a' },
  { id: 'sanat', name: 'Sanat', color: '#4cb782' },
];
const PREFIX = 'TOA';
const TRASH_DAYS = 30;
const ACTIVITY = 60;
const NOTES = 50;

const clean = (value, limit) => typeof value === 'string' ? value.replace(/\r/g, '').trim().slice(0, limit) : undefined;
const line = (value, limit) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : undefined;
const fail = (english, turkish, status = 400) => { throw Object.assign(new Error(say(english, turkish)), { status }); };
const slug = text => String(text).toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'etiket';

/** How a sent chat runs (`run`), chosen with the AI: its permission mode and thinking level; '' = the chat's own
 *  default. A mode the AI does not have is left out when sending; the queue always skips permissions. */
export const RUN_MODES = { claude: ['auto', 'default', 'acceptEdits', 'plan', 'bypassPermissions'], codex: ['auto', 'read-only', 'full-access'] };
const RUN_EFFORTS = ['auto', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const anyMode = mode => Object.values(RUN_MODES).some(list => list.includes(mode));

/** "role:<id>", "agent:claude" or "agent:codex"; empty = nobody. */
export function parseAssignee(value) {
  if (!value) return null;
  const match = /^(role|agent):([\w.-]{1,40})$/.exec(String(value));
  if (!match || (match[1] === 'agent' && !['claude', 'codex'].includes(match[2]))) fail('Unknown assignee.', 'Bilinmeyen atanan.');
  return { kind: match[1], id: match[2] };
}

/** The user-editable fields of a patch, validated; undefined fields are left unchanged. */
export function issueFields(patch = {}, labels = []) {
  const fields = {};
  const title = line(patch.title, 200);
  if (title !== undefined) { if (!title) fail('Write a title.', 'Bir başlık yazın.'); fields.title = title; }
  const description = clean(patch.description, 20000);
  if (description !== undefined) fields.description = description;
  const plain = line(patch.plain, 1000);
  if (plain !== undefined) fields.plain = plain;
  if (patch.status !== undefined) { if (!ISSUE_STATES.includes(patch.status)) fail('Unknown status.', 'Bilinmeyen durum.'); fields.status = patch.status; }
  if (patch.priority !== undefined) { if (!PRIORITIES.includes(patch.priority)) fail('Unknown priority.', 'Bilinmeyen öncelik.'); fields.priority = patch.priority; }
  if (patch.projectId !== undefined) {
    const id = line(patch.projectId, 80) || '';
    if (id && !/^[\w.-]+$/.test(id)) fail('Unknown project.', 'Bilinmeyen proje.');
    fields.projectId = id;
  }
  if (patch.assignee !== undefined) { parseAssignee(patch.assignee); fields.assignee = patch.assignee || ''; }
  if (patch.labels !== undefined) {
    if (!Array.isArray(patch.labels)) fail('Send a list of labels.', 'Etiketleri liste olarak gönderin.');
    const known = new Set(labels.map(item => item.id));
    fields.labels = [...new Set(patch.labels.filter(id => known.has(id)))].slice(0, 10);
  }
  if (patch.parentId !== undefined) {
    const id = line(patch.parentId ?? '', 40) || '';
    if (id && !/^[\w-]+$/.test(id)) fail('Unknown parent issue.', 'Bilinmeyen üst iş.');
    fields.parentId = id;
  }
  if (patch.blockedBy !== undefined) {
    if (!Array.isArray(patch.blockedBy)) fail('Send a list of issues.', 'İşleri liste olarak gönderin.');
    fields.blockedBy = [...new Set(patch.blockedBy.map(id => String(id)).filter(id => /^[\w-]{1,40}$/.test(id)))].slice(0, 30);
  }
  if (patch.keep !== undefined) {
    const keep = patch.keep && typeof patch.keep === 'object' ? patch.keep : {};
    fields.keep = { note: keep.note === true, image: keep.image === true, cost: keep.cost === true };
  }
  if (patch.run !== undefined) {
    const run = patch.run && typeof patch.run === 'object' ? patch.run : {};
    fields.run = { mode: anyMode(run.mode) ? run.mode : '', effort: RUN_EFFORTS.includes(run.effort) ? run.effort : '' };
  }
  if (patch.suggested !== undefined) fields.suggested = patch.suggested === true;
  if (patch.sortOrder !== undefined) { if (!Number.isFinite(patch.sortOrder)) fail('Bad order.', 'Geçersiz sıra.'); fields.sortOrder = patch.sortOrder; }
  return fields;
}

const NOTE_MARK = 'Sonuç:';

/** The prompt a chat receives: the issue itself, a line on work left over and, when the user asked for a note,
 *  how to end the answer. Kept short: every word here is paid for in every chat sent from an issue.
 *  `unattended`: sent by the queue while the user is away, so the agent decides alone and checks its own work. */
export function issuePrompt(issue, labels = [], { unattended = false } = {}) {
  const names = issue.labels.map(id => labels.find(item => item.id === id)?.name).filter(Boolean);
  const key = `${PREFIX}-${issue.number}`;
  // The user decides what is filed: an agent asks first, unless nobody is there to answer (the queue).
  const leftover = unattended ? 'gorev-ekle ile' : 'önce bana sor; onay verirsem gorev-ekle ile';
  const tail = [`Bitiremediğin ya da sonraya kalan iş olursa ${leftover} ${key} işinin alt işi olarak öneri şeklinde ekle ("requested" yazma).`];
  if (unattended) tail.push('Kullanıcı bilgisayar başında değil, bu iş Yapılacaklar sırasından geldi. Soru sorma, onay ya da plan onayı bekleme: belirsiz yerde en makul seçimi yap ve notunda söyle. İş bitince son kontrolleri kendin yap (ilgili testleri çalıştır, değişikliği dene, gerekiyorsa ekran görüntüsü al). Commit etme ve uygulamayı yeniden başlatma; değişikliklerini Atölye yönetir.');
  if (issue.keep?.note || unattended) tail.push(`İş bitince cevabını "${NOTE_MARK}" ile başlayan 2-3 cümlelik sade bir notla bitir: ne yapıldı, ne kaldı, neye bakılmalı.`);
  const head = [`# ${key}: ${issue.title}`, ...(names.length ? [`Etiketler: ${names.join(', ')}`] : []), '', issue.description || ''].join('\n').trim();
  return [head, '---', ...tail].join('\n\n');
}

/** The note for the issue from the agent's last answer: what follows its "Sonuç:", else its last paragraph. */
export function outcomeNote(text) {
  const plain = String(text || '').replace(/\r/g, '');
  const at = plain.lastIndexOf(NOTE_MARK);
  const part = at >= 0 ? plain.slice(at + NOTE_MARK.length) : plain.trim().split(/\n\s*\n/).pop() || '';
  const note = part.replace(/\*\*|__|`/g, '').replace(/^[#>\s-]+/gm, '').replace(/[ \t]+/g, ' ').trim();
  return note.length > 600 ? `${note.slice(0, 598).replace(/\s+\S*$/, '')}…` : note;
}
const wantsOutcome = keep => !!(keep && (keep.note || keep.image || keep.cost));

const INBOX_SETTLE_MS = 5000;
// Saved lists: the to-do screen's tabs, filter fields and time windows ('' = any time).
const MAX_LISTS = 20;
const LIST_VIEWS = ['all', 'active', 'backlog', 'recent'];
const LIST_FIELDS = ['status', 'priority', 'assignee', 'labels', 'project'];
const LIST_WHEN = ['', 'today', 'week'];

/** True when following `next` from `start` reaches `target` (linking would make a loop). */
function reaches(start, target, next) {
  const seen = new Set();
  const stack = [start];
  while (stack.length) {
    const id = stack.pop();
    if (id === target) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...next(id));
  }
  return false;
}

export class Issues extends EventEmitter {
  /** inboxDir: drop folder for issues written by AIs; projectFor(path) → project id or ''; plainer(text) → a plain note or null. */
  constructor({ stateDir, inboxDir = null, projectFor = async () => '', plainer = null, now = () => new Date() }) {
    super();
    Object.assign(this, { now, inboxDir, projectFor, plainer, plainTried: new Set(), plains: Promise.resolve(), file: path.join(stateDir, 'issues.json'), data: { next: 1, issues: [], labels: DEFAULT_LABELS, lists: [] }, writes: Promise.resolve(), imports: Promise.resolve() });
  }
  async init() {
    const saved = await readJson(this.file, null);
    if (saved && Array.isArray(saved.issues)) this.data = { next: Number(saved.next) || 1, issues: saved.issues, labels: Array.isArray(saved.labels) ? saved.labels : DEFAULT_LABELS, lists: Array.isArray(saved.lists) ? saved.lists : [] };
    // Deleted issues stay in the trash for a month, so a mistaken delete can be undone.
    const cutoff = this.now().getTime() - TRASH_DAYS * 86400000;
    this.data.issues = this.data.issues.filter(item => !item.deletedAt || Date.parse(item.deletedAt) > cutoff);
    this.tidy();
    if (this.inboxDir) {
      await mkdir(this.inboxDir, { recursive: true }).catch(() => {});
      await this.importInbox();
      try {
        this.watcher = watch(this.inboxDir, () => { clearTimeout(this.inboxTimer); this.inboxTimer = setTimeout(() => this.importInbox(), 300); });
        this.watcher.on('error', () => { this.watcher?.close(); this.watcher = null; });
      } catch { /* No watching: files are still picked up at the next start. */ }
    }
    this.fillPlain();
    return this;
  }
  close() { this.watcher?.close(); this.watcher = null; clearTimeout(this.inboxTimer); clearTimeout(this.retryTimer); }
  /** Turns every *.json in the inbox into an issue. A half-written file is retried; a broken one is set aside. */
  importInbox() {
    this.imports = this.imports.then(async () => {
      const names = (await readdir(this.inboxDir).catch(() => [])).filter(name => name.toLowerCase().endsWith('.json'));
      let retry = false;
      for (const name of names) {
        const file = path.join(this.inboxDir, name);
        let item;
        try { item = JSON.parse((await readFile(file, 'utf8')).replace(/^﻿/, '')); } catch {
          const info = await stat(file).catch(() => null);
          if (!info) continue;
          if (Date.now() - info.mtimeMs < INBOX_SETTLE_MS) { retry = true; continue; }
          await rename(file, file + '.hatali').catch(() => {});
          continue;
        }
        try {
          this.create(await this.inboxFields(item), 'inbox');
          await unlink(file).catch(() => {});
        } catch { await rename(file, file + '.hatali').catch(() => {}); }
      }
      if (retry) { clearTimeout(this.retryTimer); this.retryTimer = setTimeout(() => this.importInbox(), INBOX_SETTLE_MS); }
    }).catch(() => {});
    return this.imports;
  }
  /** An inbox file: { title, description?, plain?, projectPath? | projectId?, labels?: ids or names, priority?, status?, requested? }. */
  async inboxFields(item = {}) {
    const byName = new Map(this.data.labels.map(label => [label.name.toLocaleLowerCase('tr'), label.id]));
    const labels = (Array.isArray(item.labels) ? item.labels : []).map(value => String(value)).map(value => byName.get(value.toLocaleLowerCase('tr')) || value);
    const projectId = item.projectId || (item.projectPath ? await this.projectFor(String(item.projectPath)).catch(() => '') : '');
    const status = ['backlog', 'todo'].includes(item.status) ? item.status : undefined;
    // A sub-issue: "parent" is the parent's key ("TOA-12"), number or id; an unknown one leaves it on its own.
    const parentKey = String(item.parent ?? item.parentId ?? '').trim();
    const number = /^(?:[a-z]+-)?(\d+)$/i.exec(parentKey)?.[1];
    const parent = parentKey ? this.data.issues.find(other => !other.deletedAt && (other.id === parentKey || (number && other.number === Number(number)))) : null;
    return { title: item.title, description: item.description, plain: item.plain, labels, priority: PRIORITIES.includes(item.priority) ? item.priority : undefined, status, projectId: projectId || parent?.projectId || undefined, parentId: parent?.id, suggested: item.requested !== true };
  }
  /** Old issues get empty relations; links to issues that are gone (or in the trash) are dropped. */
  tidy() {
    const live = new Set(this.data.issues.filter(item => !item.deletedAt).map(item => item.id));
    for (const issue of this.data.issues) {
      issue.parentId = typeof issue.parentId === 'string' && live.has(issue.parentId) && issue.parentId !== issue.id ? issue.parentId : '';
      issue.blockedBy = Array.isArray(issue.blockedBy) ? [...new Set(issue.blockedBy.filter(id => live.has(id) && id !== issue.id))] : [];
    }
    // A parent loop written by hand: the first issue found in it lets go of its parent.
    for (const issue of this.data.issues) if (issue.parentId && this.parentReaches(issue.parentId, issue.id)) issue.parentId = '';
  }
  live(id) { return this.data.issues.find(item => item.id === id && !item.deletedAt); }
  parentReaches(start, target) { return reaches(start, target, id => [this.live(id)?.parentId].filter(Boolean)); }
  waitReaches(start, target) { return reaches(start, target, id => this.live(id)?.blockedBy || []); }
  /** Checks parentId and blockedBy against the other issues: unknown ids are dropped, loops refused. */
  relate(issue, fields) {
    if (fields.parentId !== undefined) {
      const id = fields.parentId;
      if (id && id === issue.id) fail('An issue cannot be its own parent.', 'Bir iş kendi üst işi olamaz.');
      if (!id || !this.live(id)) fields.parentId = '';
      else if (this.parentReaches(id, issue.id)) fail('That would make a loop: the parent is already under this issue.', 'Bu bir döngü olur: seçilen üst iş zaten bu işin altında.');
    }
    if (fields.blockedBy !== undefined) {
      const ids = fields.blockedBy.filter(id => id !== issue.id && this.live(id));
      for (const id of ids) if (this.waitReaches(id, issue.id)) fail('That would make a loop: that issue already waits for this one.', 'Bu bir döngü olur: o iş zaten bunu bekliyor.');
      fields.blockedBy = ids;
    }
    return fields;
  }
  list() { return { prefix: PREFIX, issues: this.data.issues.filter(item => !item.deletedAt), labels: this.data.labels, lists: this.data.lists }; }
  get(id) {
    const issue = this.data.issues.find(item => item.id === id && !item.deletedAt);
    if (!issue) fail('That issue was not found.', 'Bu iş bulunamadı.', 404);
    return issue;
  }
  changed() {
    this.writes = this.writes.then(() => saveJson(this.file, this.data)).catch(() => {});
    this.emit('changed', this.list());
    this.fillPlain();
    return this.writes;
  }
  /** Suggestions without a plain note get one, one at a time. One that fails is not tried again until the app restarts or its text changes. */
  fillPlain() {
    if (!this.plainer) return this.plains;
    this.plains = this.plains.then(async () => {
      for (;;) {
        const issue = this.data.issues.find(item => !item.deletedAt && item.suggested && !item.plain && !this.plainTried.has(item.id));
        if (!issue) return;
        this.plainTried.add(issue.id);
        const source = `${issue.title}\n\n${issue.description}`.trim();
        const note = line(await Promise.resolve(this.plainer(source)).catch(() => null), 1000);
        // Edited or filled in meanwhile: this note no longer belongs to the issue.
        if (!note || issue.deletedAt || issue.plain || source !== `${issue.title}\n\n${issue.description}`.trim()) continue;
        issue.plain = note;
        this.changed();
      }
    }).catch(() => {});
    return this.plains;
  }
  log(issue, entry) {
    issue.activity = [...(issue.activity || []), { at: this.now().toISOString(), ...entry }].slice(-ACTIVITY);
  }
  /** Applies validated fields and records what changed in the issue's activity. */
  apply(issue, fields, by = 'user') {
    const at = this.now().toISOString(), previous = issue.status;
    for (const [key, value] of Object.entries(fields)) {
      const before = issue[key];
      if (JSON.stringify(before) === JSON.stringify(value)) continue;
      issue[key] = value;
      if (['status', 'priority', 'assignee', 'projectId'].includes(key)) this.log(issue, { kind: key, from: before ?? null, to: value, by });
      if (key === 'labels') this.log(issue, { kind: 'labels', to: value, by });
      if (key === 'title' && before) this.log(issue, { kind: 'title', from: before, to: value, by });
      if (key === 'parentId') this.log(issue, { kind: 'parent', from: before || null, to: value || null, by });
      if (key === 'blockedBy') this.log(issue, { kind: 'blockedBy', to: value, by });
      if (key === 'suggested' && before === true && !value) this.log(issue, { kind: 'accepted', by });
      if ((key === 'title' || key === 'description') && issue.suggested && fields.plain === undefined) { delete issue.plain; this.plainTried.delete(issue.id); }
    }
    if (fields.status) issue.completedAt = ['done', 'canceled'].includes(issue.status) ? (issue.completedAt || at) : null;
    issue.updatedAt = at;
    // Done or reopened: the service takes its chats off the work net, or puts them back.
    if (fields.status && (issue.status === 'done') !== (previous === 'done')) this.emit(issue.status === 'done' ? 'finished' : 'reopened', issue);
  }
  create(patch = {}, by = 'user') {
    const fields = issueFields(patch, this.data.labels);
    if (!fields.title) fail('Write a title.', 'Bir başlık yazın.');
    const at = this.now().toISOString();
    const first = Math.min(0, ...this.data.issues.map(item => item.sortOrder || 0));
    const issue = { id: randomUUID().slice(0, 8), number: this.data.next++, title: '', description: '', status: 'todo', priority: 0, projectId: '', assignee: '', labels: [], parentId: '', blockedBy: [], suggested: false, sortOrder: first - 1, createdAt: at, updatedAt: at, completedAt: null, chats: [], activity: [] };
    Object.assign(issue, this.relate(issue, fields));
    if (['done', 'canceled'].includes(issue.status)) issue.completedAt = at;
    this.log(issue, { kind: 'created', by });
    this.data.issues.push(issue);
    this.changed();
    return issue;
  }
  update(id, patch, by = 'user') {
    const issue = this.get(id);
    this.apply(issue, this.relate(issue, issueFields(patch, this.data.labels)), by);
    this.changed();
    return issue;
  }
  /** A live issue by its key ("TOA-12"), number or id. */
  byKey(key) {
    const text = String(key ?? '').trim();
    const number = /^(?:[a-z]+-)?(\d+)$/i.exec(text)?.[1];
    const issue = text && this.data.issues.find(item => !item.deletedAt && (item.id === text || (number && item.number === Number(number))));
    if (!issue) fail('That issue was not found.', 'Bu iş bulunamadı.', 404);
    return issue;
  }
  /** A short note on the issue (Beyin's), kept with the newest NOTES and shown read-only in the detail panel. */
  note(id, text, by = 'user') {
    const issue = this.get(id);
    const body = clean(text, 2000);
    if (!body) fail('Write the note first.', 'Önce notu yazın.');
    const at = this.now().toISOString();
    issue.notes = [...(Array.isArray(issue.notes) ? issue.notes : []), { at, by, text: body }].slice(-NOTES);
    this.log(issue, { kind: 'note', by });
    issue.updatedAt = at;
    this.changed();
    return issue;
  }
  /** One change for several issues (the selection bar). */
  bulk(ids, patch) {
    if (!Array.isArray(ids) || !ids.length) fail('Choose issues first.', 'Önce iş seçin.');
    const fields = issueFields(patch, this.data.labels);
    delete fields.title; delete fields.description; delete fields.plain; delete fields.sortOrder; delete fields.parentId; delete fields.blockedBy;
    const issues = ids.slice(0, 500).map(id => this.get(id));
    for (const issue of issues) this.apply(issue, fields);
    this.changed();
    return issues;
  }
  /** To the trash. Its sub-issues lose this parent and waiting issues stop waiting; the deleted issue remembers them for restore. */
  remove(ids) {
    const at = this.now().toISOString();
    const gone = [].concat(ids).map(id => this.get(id));
    for (const issue of gone) issue.deletedAt = at;
    for (const issue of gone) {
      const children = [], waiting = [];
      for (const other of this.data.issues) {
        if (other.deletedAt) continue;
        if (other.parentId === issue.id) { other.parentId = ''; children.push(other.id); }
        if ((other.blockedBy || []).includes(issue.id)) { other.blockedBy = other.blockedBy.filter(id => id !== issue.id); waiting.push(other.id); }
      }
      issue.unlinked = { children, waiting };
    }
    this.changed();
  }
  restore(ids) {
    const back = [].concat(ids).map(id => this.data.issues.find(item => item.id === id && item.deletedAt)).filter(Boolean);
    for (const issue of back) delete issue.deletedAt;
    for (const issue of back) {
      // Its own links are checked again (their issues may be gone or linked differently now), then the links to it come back where no loop forms.
      if (!this.live(issue.parentId) || this.parentReaches(issue.parentId, issue.id)) issue.parentId = '';
      issue.blockedBy = (issue.blockedBy || []).filter(id => this.live(id) && !this.waitReaches(id, issue.id));
      const { children = [], waiting = [] } = issue.unlinked || {};
      for (const id of children) { const child = this.live(id); if (child && !child.parentId && !this.parentReaches(issue.id, child.id)) child.parentId = issue.id; }
      for (const id of waiting) { const other = this.live(id); if (other && !other.blockedBy.includes(issue.id) && !this.waitReaches(issue.id, other.id)) other.blockedBy = [...other.blockedBy, issue.id]; }
      delete issue.unlinked;
    }
    this.changed();
  }
  addLabel({ name, color } = {}) {
    const text = line(name, 30);
    if (!text) fail('Name the label.', 'Etikete bir ad verin.');
    if (this.data.labels.some(item => item.name.toLocaleLowerCase('tr') === text.toLocaleLowerCase('tr'))) fail('That label already exists.', 'Bu etiket zaten var.');
    let id = slug(text);
    for (let n = 2; this.data.labels.some(item => item.id === id); n++) id = `${slug(text)}-${n}`;
    const label = { id, name: text, color: /^#[0-9a-f]{6}$/i.test(color || '') ? color : LABEL_COLORS[this.data.labels.length % LABEL_COLORS.length] };
    this.data.labels.push(label);
    this.changed();
    return label;
  }
  removeLabel(id) {
    this.data.labels = this.data.labels.filter(item => item.id !== id);
    for (const issue of this.data.issues) issue.labels = (issue.labels || []).filter(item => item !== id);
    this.changed();
  }
  /**
   * A list of one's own (Kayıtlı listeler, 2026-10-24): a name for a tab, scope, filters, search and time
   * window of the to-do screen, kept with the items so it survives a restart. At most MAX_LISTS.
   */
  addList({ name, view, scope, filters, search, when } = {}) {
    const text = line(name, 40);
    if (!text) fail('Name the list.', 'Listeye bir ad verin.');
    if (this.data.lists.length >= MAX_LISTS) fail(`At most ${MAX_LISTS} lists.`, `En fazla ${MAX_LISTS} liste olabilir.`);
    if (this.data.lists.some(item => item.name.toLocaleLowerCase('tr') === text.toLocaleLowerCase('tr'))) fail('A list with that name already exists.', 'Bu adla bir liste zaten var.');
    const kept = {};
    for (const field of LIST_FIELDS) {
      const values = Array.isArray(filters?.[field]) ? [...new Set(filters[field].map(value => line(value, 80)).filter(Boolean))].slice(0, 50) : [];
      if (values.length) kept[field] = values;
    }
    const list = {
      id: randomUUID().slice(0, 8), name: text, view: LIST_VIEWS.includes(view) ? view : 'all', scope: line(scope, 80) || '*',
      filters: kept, search: line(search, 100) || '', when: LIST_WHEN.includes(when) ? when : '', createdAt: this.now().toISOString(),
    };
    this.data.lists.push(list);
    this.changed();
    return list;
  }
  removeList(id) {
    this.data.lists = this.data.lists.filter(item => item.id !== id);
    this.changed();
  }
  /** The issue was sent to a chat: link it and start the work. */
  sent(id, chat, by = 'user') {
    const issue = this.get(id);
    const keep = wantsOutcome(issue.keep) ? { ...issue.keep } : undefined;
    issue.chats = [...(issue.chats || []).filter(item => item.id !== chat.id), { ...chat, at: this.now().toISOString(), ...(keep ? { keep } : {}) }].slice(-10);
    // Sending a suggestion accepts it.
    if (issue.suggested) this.apply(issue, { suggested: false });
    delete issue.stuck;
    this.log(issue, { kind: 'sent', to: chat.name, agent: chat.agent, chat: chat.id, by });
    if (['backlog', 'todo', 'in_review'].includes(issue.status)) this.apply(issue, { status: 'in_progress' }, 'chat');
    else issue.updatedAt = this.now().toISOString();
    this.changed();
    return issue;
  }
  /** A chat sent with `keep` finished a turn: what was chosen is written to its issue as the latest result.
   *  text: the agent's last answer; image: the picture the net took for the turn; usd: the chat's cost estimate. */
  outcome(sessionId, { text = '', image = null, usd = 0 } = {}) {
    let touched = false;
    for (const issue of this.data.issues) {
      const chat = issue.deletedAt ? null : (issue.chats || []).find(item => item.id === sessionId);
      if (!chat || !wantsOutcome(chat.keep)) continue;
      const result = { at: this.now().toISOString(), chat: chat.name, agent: chat.agent };
      const note = chat.keep.note ? outcomeNote(text) : '';
      if (note) result.text = note;
      if (chat.keep.image && image) result.image = image;
      if (chat.keep.cost && usd > 0) result.usd = Math.round(usd * 100) / 100;
      if (!result.text && !result.image && !result.usd) continue;
      issue.outcome = result;
      touched = true;
    }
    if (touched) this.changed();
    return touched;
  }
  /** The user marked a linked chat: approve (green) finishes its issues, "come back" (yellow) puts them back to
   *  do, and taking the approval back (undo) returns them to waiting for approval. Returns the issues changed. */
  chatMark(sessionId, mark, before = null) {
    const changed = [];
    for (const issue of this.data.issues) {
      if (issue.deletedAt || !(issue.chats || []).some(chat => chat.id === sessionId)) continue;
      const last = issue.activity?.at(-1);
      const approvedHere = issue.status === 'done' && last?.kind === 'status' && last.by === 'approve';
      let status = null;
      if (mark === 'green' && !['done', 'canceled'].includes(issue.status)) status = 'done';
      else if (mark === 'yellow' && (issue.status === 'in_review' || approvedHere)) status = 'todo';
      else if (before === 'green' && mark !== 'green' && approvedHere) status = issue.fromApproval ? 'gone' : 'in_review';
      if (!status) continue;
      // The record an approval wrote on its own goes away with the approval.
      if (status === 'gone') { issue.deletedAt = this.now().toISOString(); changed.push(issue); continue; }
      this.apply(issue, { status }, 'approve');
      changed.push(issue);
    }
    if (changed.length) this.changed();
    return changed;
  }
  /** A chat approved on the net that no issue was sent to: the list keeps a done record of it (its name, project
   *  and the agent's last note), so the work is still on record after the chat is deleted. Undoing the approval
   *  takes the record away again (chatMark). Returns the new issue, or null when an issue already has the chat. */
  approvedChat(chat, { projectId = '', text = '' } = {}) {
    if (this.data.issues.some(issue => !issue.deletedAt && (issue.chats || []).some(item => item.id === chat.id))) return null;
    const issue = this.create({ title: line(chat.name, 200) || say('Approved chat', 'Onaylanan sohbet'), projectId, status: 'done' }, 'approve');
    const at = this.now().toISOString();
    issue.fromApproval = true;
    issue.chats = [{ id: chat.id, name: chat.name, agent: chat.agent, at }];
    const note = outcomeNote(text);
    if (note) issue.outcome = { at, chat: chat.name, agent: chat.agent, text: note };
    this.log(issue, { kind: 'status', from: null, to: 'done', by: 'approve' });
    this.changed();
    return issue;
  }
  /** The queue could not finish this issue: it goes back to do with the reason on it, until it is sent again. */
  stuck(id, reason = '') {
    const issue = this.live(id);
    if (!issue) return null;
    issue.stuck = { at: this.now().toISOString(), reason: line(reason, 300) || '' };
    this.log(issue, { kind: 'stuck', to: issue.stuck.reason, by: 'queue' });
    if (!['done', 'canceled', 'todo'].includes(issue.status)) this.apply(issue, { status: 'todo' }, 'queue');
    else issue.updatedAt = this.now().toISOString();
    this.changed();
    return issue;
  }
  /** A linked chat started or finished a turn. Done and canceled issues are left alone. */
  chatTurn(sessionId, kind) {
    let touched = false;
    for (const issue of this.data.issues) {
      if (issue.deletedAt || !(issue.chats || []).some(chat => chat.id === sessionId)) continue;
      if (kind === 'turn-started' && issue.stuck) { delete issue.stuck; touched = true; }
      if (kind === 'turn-started' && ['backlog', 'todo', 'in_review'].includes(issue.status)) { this.apply(issue, { status: 'in_progress' }, 'chat'); touched = true; }
      if (kind === 'turn-completed' && issue.status === 'in_progress') { this.apply(issue, { status: 'in_review' }, 'chat'); touched = true; }
    }
    if (touched) this.changed();
    return touched;
  }
}
