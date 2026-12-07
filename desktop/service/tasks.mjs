import { randomUUID } from 'node:crypto';
import { say } from './util.mjs';

// A Workspace card can carry a task: what to achieve, how to tell it is done, who works on it and
// what proves it. The rules here keep evidence and the user's approval apart: a finished chat turn
// only moves a task to review, verification needs recorded evidence, and approval is a separate,
// explicit user action that never carries over to later work.

export const TASK_STATES = ['ready', 'working', 'review', 'verified', 'approved'];
const MANUAL_STATES = ['ready', 'working', 'review', 'verified'];
const HISTORY = 30;

const clean = (value, limit) => typeof value === 'string' ? value.replace(/\r/g, '').trim().slice(0, limit) : undefined;
const now = () => new Date().toISOString();
const fail = (english, turkish) => { throw Object.assign(new Error(say(english, turkish)), { status: 400 }); };

function list(value, limit, map) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) fail('Send a list.', 'Bir liste gönderin.');
  return value.slice(0, limit).map(map).filter(Boolean);
}

/** The user-editable fields of a task patch, validated; undefined fields are left unchanged. */
export function taskFields(patch = {}) {
  const fields = {};
  const goal = clean(patch.goal, 2000);
  if (goal !== undefined) fields.goal = goal;
  const criteria = list(patch.criteria, 20, item => {
    const text = clean(typeof item === 'string' ? item : item?.text, 300);
    return text ? { text, done: typeof item === 'object' && item?.done === true } : null;
  });
  if (criteria) fields.criteria = criteria;
  for (const [key, limit] of [['reference', 500], ['owner', 80], ['projectId', 80]]) {
    const value = clean(patch[key], limit);
    if (value !== undefined) fields[key] = value;
  }
  if (fields.projectId && !/^[\w.-]+$/.test(fields.projectId)) fail('Unknown project.', 'Bilinmeyen proje.');
  if (patch.kind !== undefined) {
    if (!['game', 'other'].includes(patch.kind)) fail('Choose a game or other task.', 'Oyun ya da diğer görev seçin.');
    fields.kind = patch.kind;
  }
  const files = list(patch.files, 30, item => clean(item, 500) || null);
  if (files) fields.files = [...new Set(files)];
  const chats = list(patch.chats, 10, item => {
    const id = clean(item?.id, 80);
    return id && /^[\w-]+$/.test(id) ? { id, name: clean(item.name, 120) || '', agent: clean(item.agent, 20) || '' } : null;
  });
  if (chats) fields.chats = chats.filter((chat, index) => chats.findIndex(other => other.id === chat.id) === index);
  return fields;
}

export function newTask(patch = {}) {
  const task = { state: 'ready', goal: '', criteria: [], reference: '', owner: '', kind: 'game', projectId: '', files: [], chats: [], evidence: [], feedback: [], approval: null, history: [], ...taskFields(patch) };
  if (patch.kind === undefined && !task.projectId) task.kind = 'other';
  return task;
}

function move(task, to, by, note) {
  if (task.state === to) return false;
  task.history = [...(task.history || []), { at: now(), from: task.state, to, by, ...(note ? { note } : {}) }].slice(-HISTORY);
  task.state = to;
  if (to !== 'approved') task.approval = null;
  return true;
}

/** A user edit: fields and an optional state below approval. */
export function editTask(task, patch) {
  Object.assign(task, taskFields(patch));
  if (patch.state !== undefined) {
    if (patch.state === 'approved') fail('Use the approve button to approve a task.', 'Görevi onaylamak için Onayla düğmesini kullanın.');
    if (!MANUAL_STATES.includes(patch.state)) fail('Unknown task state.', 'Bilinmeyen görev durumu.');
    if (patch.state === 'verified' && !task.evidence?.length) fail('Add evidence before marking the task verified.', 'Doğrulandı demeden önce bir kanıt ekleyin.');
    move(task, patch.state, 'user');
  }
  return task;
}

export function addEvidence(task, item = {}) {
  const text = clean(item.text, 600);
  if (!text) fail('Describe the evidence.', 'Kanıtı kısaca yazın.');
  if (item.kind !== undefined && !['game', 'check', 'image', 'build'].includes(item.kind)) fail('Unknown evidence type.', 'Bilinmeyen kanıt türü.');
  const entry = { id: randomUUID().slice(0, 8), text, kind: item.kind || 'check', at: now() };
  const file = clean(item.path, 500);
  if (file) entry.path = file;
  for (const key of ['build', 'source']) { const value = clean(item[key], 120); if (value) entry[key] = value; }
  task.evidence = [...(task.evidence || []), entry].slice(-40);
  return entry;
}

export function removeEvidence(task, id) {
  const before = task.evidence?.length || 0;
  task.evidence = (task.evidence || []).filter(item => item.id !== id);
  if (task.evidence.length === before) fail('That evidence was not found.', 'Bu kanıt bulunamadı.');
  // Verification rests on evidence; without any left the task goes back to review.
  if (!task.evidence.length && ['verified', 'approved'].includes(task.state)) move(task, 'review', 'user', 'evidence-removed');
}

/**
 * Marked-up screenshots sent to a chat: the untouched source, the marked copy and the note that went
 * with it. Feedback is not evidence, so it never verifies a task; the chat it went to is linked.
 */
export function addFeedback(task, item = {}) {
  const image = clean(item.image, 500), source = clean(item.source, 500);
  if (!image || !source) fail('Send the marked image and its source.', 'İşaretli görüntüyü ve kaynağını gönderin.');
  const entry = { id: randomUUID().slice(0, 8), image, source, note: clean(item.note, 4000) || '', at: now() };
  const chat = taskFields({ chats: item.chat ? [item.chat] : [] }).chats[0];
  if (chat) {
    entry.chat = chat.id;
    if (!(task.chats || []).some(other => other.id === chat.id)) task.chats = [...(task.chats || []), chat].slice(-10);
  }
  task.feedback = [...(task.feedback || []), entry].slice(-30);
  return entry;
}

/** Only the user approves, and only verified work; withdrawing approval returns to verified. */
export function approveTask(task, approved) {
  if (approved) {
    if (task.state !== 'verified') fail('Only verified tasks can be approved.', 'Yalnızca doğrulanmış görevler onaylanabilir.');
    move(task, 'approved', 'user');
    task.approval = { at: now(), by: 'user', evidence: task.evidence.map(item => item.id) };
  } else if (task.state === 'approved') move(task, 'verified', 'user');
  return task;
}

/**
 * A linked chat started or finished a turn. Starting work reopens a task that was waiting for review or
 * verified on older files; finishing only ever asks for review. Approved tasks are left alone.
 */
export function chatTurn(task, kind) {
  if (kind === 'turn-started' && ['ready', 'review', 'verified'].includes(task.state)) return move(task, 'working', 'chat');
  if (kind === 'turn-completed' && ['ready', 'working'].includes(task.state)) return move(task, 'review', 'chat');
  return false;
}
