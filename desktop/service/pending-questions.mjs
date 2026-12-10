import { EventEmitter } from 'node:events';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { readJson, saveJson, say } from './util.mjs';

// Bekleyen sorular (2026-12-09, the user: "ben başka işe geçince soru geri planda kalıyor, kaçırıyorum … sen cevabı
// beklemeden sohbet akmaya devam etsin, soru yalnız orada listelensin"). A chat asks with the post_question tool and
// goes on working; the question waits here, in the state folder, so a restart keeps it. It shows above its chat and in
// Ultra Takip's "Bekleyen sorular" with the chats' open question panels; the user's answer goes to the asking chat as
// a message ("Cevap · <başlık>: <seçim>") and the question leaves the list.

const FILE = 'pending-questions.json';
const MAX_ITEMS = 200, MAX_OPTIONS = 8, MAX_IMAGES = 6;
const clip = (value, limit) => { const text = typeof value === 'string' ? value.trim() : ''; return text.length > limit ? `${text.slice(0, limit - 1)}…` : text; };
const bad = (en, tr) => Object.assign(new Error(say(en, tr)), { status: 400 });

/** One question as the tool gives it, checked and trimmed; throws on what cannot be asked. */
export function normalizeQuestion(args) {
  const question = clip(args?.question, 4000);
  if (!question) throw bad('Write the question.', 'Soruyu yazın.');
  const header = clip(args.header, 60);
  if (args.options != null && !Array.isArray(args.options)) throw bad('options is a list.', 'options bir liste olmalı.');
  const seen = new Set();
  const options = (args.options || []).slice(0, MAX_OPTIONS).map(item => typeof item === 'string' ? { label: item } : item && typeof item === 'object' ? item : {})
    .map(item => ({ label: clip(item.label, 120), description: clip(item.description, 400) }))
    .filter(item => item.label && !seen.has(item.label) && seen.add(item.label))
    .map(item => item.description ? item : { label: item.label });
  let recommended = clip(args.recommended, 120);
  if (recommended) {
    const found = options.find(item => item.label === recommended) || options.find(item => item.label.toLocaleLowerCase('tr') === recommended.toLocaleLowerCase('tr'));
    if (!found) throw bad(`recommended must be one of the options: ${options.map(item => item.label).join(', ') || '-'}.`, `recommended seçeneklerden biri olmalı: ${options.map(item => item.label).join(', ') || '-'}.`);
    recommended = found.label;
  }
  if (args.images != null && !Array.isArray(args.images)) throw bad('images is a list of full paths.', 'images tam yollardan oluşan bir liste olmalı.');
  const images = [...new Set((args.images || []).map(item => clip(item, 1000)).filter(item => item && path.isAbsolute(item)))].slice(0, MAX_IMAGES);
  return { header, question, options, ...(recommended ? { recommended } : {}), multiSelect: args.multiSelect === true && options.length > 1, images };
}

/** The text the asking chat gets: "Cevap · <başlık>: <seçim/yazı>". */
export function answerText(item, values) {
  const title = item.header || clip(item.question.replace(/\s+/g, ' '), 80);
  return `Cevap · ${title}: ${values.join(', ')}`;
}

export class PendingQuestions extends EventEmitter {
  constructor(stateDir) { super(); this.file = path.join(stateDir, FILE); this.items = []; this.writes = Promise.resolve(); }
  async init() {
    const saved = await readJson(this.file, null);
    this.items = Array.isArray(saved?.questions) ? saved.questions.filter(item => item && typeof item.id === 'string' && typeof item.chatId === 'string' && typeof item.question === 'string') : [];
    return this;
  }
  list() { return this.items.map(item => ({ ...item, options: [...item.options], images: [...(item.images || [])] })); }
  forChat(chatId) { return this.list().filter(item => item.chatId === chatId); }
  get(id) { return this.items.find(item => item.id === id) || null; }
  save() {
    const questions = this.list();
    this.writes = this.writes.catch(() => {}).then(() => saveJson(this.file, { questions }));
    this.emit('changed');
    return this.writes;
  }
  /** A chat asks; it does not wait. Returns the id and a line telling it so. */
  async add(chat, args) {
    const item = { id: `q-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`, chatId: String(chat.id), chatName: String(chat.name || ''), agent: chat.agent === 'codex' ? 'codex' : 'claude', at: new Date().toISOString(), ...normalizeQuestion(args) };
    this.items = [...this.items, item].slice(-MAX_ITEMS);
    await this.save();
    return item;
  }
  /**
   * The user's answer: the values (chosen labels or typed text) go to the asking chat as one message through `send`,
   * then the question leaves the list. A chat that no longer exists drops its question and says so.
   */
  async answer(id, values, send) {
    const item = this.get(id);
    if (!item) throw Object.assign(new Error(say('This question is no longer waiting.', 'Bu soru artık beklemiyor.')), { status: 409 });
    const given = (Array.isArray(values) ? values : [values]).filter(value => typeof value === 'string' && value.trim()).map(value => value.trim().slice(0, 4000)).slice(0, 12);
    if (!given.length) throw bad('Choose an option or write an answer.', 'Bir seçenek seçin ya da cevap yazın.');
    if (!item.multiSelect && given.length > 1) throw bad('This question takes one answer.', 'Bu soru tek cevap alır.');
    const text = answerText(item, given);
    await send(item.chatId, text);
    await this.remove(id);
    return { answered: true, id, chatId: item.chatId, text };
  }
  async remove(id) {
    const before = this.items.length;
    this.items = this.items.filter(item => item.id !== id);
    if (this.items.length !== before) await this.save();
    return { removed: before !== this.items.length };
  }
  /** Questions of chats that are gone (deleted for good) leave; `alive(id)` says whether a chat still exists. */
  async prune(alive) {
    const kept = this.items.filter(item => alive(item.chatId));
    if (kept.length === this.items.length) return;
    this.items = kept;
    await this.save();
  }
}
