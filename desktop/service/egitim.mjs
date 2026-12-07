import { open, readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { readJsonStrict, saveJson, withFileLock } from './util.mjs';

/**
 * Eğitim haritası (#/egitim-haritasi): the training videos as a curriculum, one line ("hat") per field.
 * Read only from four places, nothing is written to the Workshop records:
 *   beyin/egitim.md                         every "## Field" section with YouTube links is a line; the list order is the
 *                                           lesson order; "(izlendi 2026-12-01)" marks a watched lesson
 *   <Workshop>/egitim/videolar                        the downloaded originals (Cobalt), matched to lessons by their titles
 *   <Workshop>/egitim/ciktilar   the Turkish dubs (<name>_turkce.mp4), matched the same way
 *   the dubbing interface on this PC (Dublaj Atölye, GET /api/isler)   jobs still running or failed, video lengths
 * When the dubbing interface is closed the screen still shows everything it can read from the folders.
 * Sending a video to dubbing is never automatic: the screen asks first and posts { confirmed: true }. Cancelling a queued or
 * running dub (POST /api/isler/{id}/iptal on the dubbing interface) asks first the same way.
 * Login for the dubbing interface: <stateDir>/egitim-dublaj.json { "url", "username", "password" } (kept out of Git).
 * "İzledim" marks, playback positions and lengths are kept in <stateDir>/egitim.json.
 */

const VIDEO = /\.(mp4|mkv|mov|webm|m4v)$/i;
const DUB = /^(.*?)(?:_[0-9a-f]{6})?_turkce\.mp4$/i;
const LINK = /^[-*]\s+(.+?):\s+(https?:\/\/\S*(?:youtube\.com|youtu\.be)\S*)(.*)$/i;
const RUNNING = new Set(['calisiyor', 'bekliyor', 'kuyrukta', 'sirada', 'hazirlaniyor']);
export const STAGES = ['Hazırlık', 'Konuşma tanıma', 'Cümle bölme', 'Çeviri', 'Seslendirme', 'Zamanlama ve kısaltma', 'Karıştırma ve video'];
const SETTINGS = { model: 'sonnet', arka_plan: 'koru', hiz_siniri: 1.25, kesit_sn: 0 };
// Words many talk titles share: a short dub name made only of these ("level-design") points at no lesson.
const GENERIC = new Set(['level', 'design', 'designing', 'workshop', 'approach', 'art', 'theory', 'world', 'worlds', 'sound', 'audio', 'music', 'feel', 'environment', 'principles', 'good', 'skills', 'creating']);
const STOP = new Set(['the', 'a', 'an', 'of', 'to', 'and', 'for', 'in', 'on', 'as', 'gdc', 'festival', 'gaming', 'h264', '720p', '1080p', '480p', 'game', 'maker', 'makers', 'toolkit', 'turkce']);

/** Lower-case words of a title or file name, without the words every GDC upload shares. */
export function words(text) {
  return String(text).toLocaleLowerCase('en-US').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/'s\b/g, '')
    .split(/[^a-z0-9]+/).filter(word => word && !STOP.has(word) && !(word.length === 1 && !/\d/.test(word)));
}
const youtubeId = url => { try { const link = new URL(url); return link.searchParams.get('v') || link.pathname.split('/').filter(Boolean).pop() || url; } catch { return url; } };
const slug = text => text.toLocaleLowerCase('tr-TR').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'alan';

/** One lesson line: "- Speaker, Title (Author, 2017): https://youtu.be/… · note (izlendi 2026-12-01)". */
export function parseLesson(line) {
  const match = LINK.exec(line.trim());
  if (!match) return null;
  let title = match[1].trim(), by = '';
  const paren = /\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)\s*$/.exec(title);
  if (paren) { by = paren[1].trim(); title = title.slice(0, paren.index).trim(); }
  const comma = /^([^,:]{3,40}),\s+(.+)$/.exec(title);
  if (comma && !by && comma[1].trim().split(/\s+/).length <= 3) { by = comma[1].trim(); title = comma[2].trim(); }
  const rest = match[3];
  const watched = /\(?\bizlendi\b\s*(\d{4}-\d{2}-\d{2})?\)?/i.exec(rest);
  const note = rest.replace(/^\s*[·•-]\s*/, '').replace(/\(?\bizlendi\b\s*(\d{4}-\d{2}-\d{2})?\)?/i, '').replace(/\s*~\s*\d+\s*dk\.?\s*$/i, '').trim();
  return { id: youtubeId(match[2]), title, by, url: match[2], note, watched: watched ? (watched[1] || true) : false };
}

/** The fields of egitim.md: each "## " section that holds lesson links, in order. */
export function parseCurriculum(text) {
  const areas = [];
  let current = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const heading = /^##\s+(.+?)\s*$/.exec(raw);
    if (heading) {
      const title = heading[1].replace(/\s*\([^)]*\)\s*$/, '').trim();
      current = { id: slug(title), title, later: /^sonraya\b/i.test(title), lessons: [] };
      areas.push(current);
      continue;
    }
    if (/^#\s/.test(raw)) { current = null; continue; }
    const lesson = current && parseLesson(raw);
    if (lesson && !current.lessons.some(item => item.id === lesson.id)) current.lessons.push(lesson);
  }
  const seen = new Set();
  return areas.filter(area => area.lessons.length).map(area => {
    let id = area.id, n = 2;
    while (seen.has(id)) id = `${area.id}-${n++}`;
    seen.add(id);
    return { ...area, id };
  });
}

/** How well a file name fits a lesson: the share of the shorter word list found in the other, or 0. */
export function fit(lesson, name) {
  const title = new Set(words(lesson.title)), file = new Set(words(name));
  if (!title.size || !file.size) return 0;
  const shared = [...title].filter(word => file.has(word)).length;
  const ofTitle = shared / title.size, ofFile = shared / file.size;
  // A long original ("Level Design Workshop: Designing Celeste - GDC…") holds the whole title; a short dub
  // name ("celeste", "ten-principles") is wholly inside the title.
  if (ofTitle >= 0.75) return ofTitle + ofFile / 10;
  if (ofFile === 1 && [...file].some(word => !GENERIC.has(word))) return 0.5 + ofTitle / 10;
  return 0;
}

/** Pairs each name with at most one lesson and each lesson with its best name (best fits first). */
export function pair(lessons, names) {
  const options = [];
  for (const lesson of lessons) for (const name of names) { const score = fit(lesson, name); if (score) options.push({ lesson: lesson.id, name, score }); }
  options.sort((a, b) => b.score - a.score);
  const result = new Map(), used = new Set();
  for (const option of options) if (!result.has(option.lesson) && !used.has(option.name)) { result.set(option.lesson, option.name); used.add(option.name); }
  return result;
}

/** The length of an MP4 in seconds from its mvhd box, or 0; reads only box headers. */
export async function mp4Seconds(file) {
  let handle;
  try {
    handle = await open(file, 'r');
    const { size } = await handle.stat();
    const header = Buffer.alloc(16);
    const read = async (at, length) => { const buffer = Buffer.alloc(length); const { bytesRead } = await handle.read(buffer, 0, length, at); return buffer.subarray(0, bytesRead); };
    const find = async (start, end, type) => {
      for (let at = start; at + 8 <= end;) {
        const { bytesRead } = await handle.read(header, 0, 16, at);
        if (bytesRead < 8) return null;
        let length = header.readUInt32BE(0), body = 8;
        if (length === 1) { length = Number(header.readBigUInt64BE(8)); body = 16; } else if (length === 0) length = end - at;
        if (length < body) return null;
        if (header.toString('latin1', 4, 8) === type) return { at: at + body, end: at + length };
        at += length;
      }
      return null;
    };
    const moov = await find(0, size, 'moov');
    const mvhd = moov && await find(moov.at, moov.end, 'mvhd');
    if (!mvhd) return 0;
    const box = await read(mvhd.at, 32);
    const v1 = box[0] === 1;
    const scale = v1 ? box.readUInt32BE(20) : box.readUInt32BE(12);
    const duration = v1 ? Number(box.readBigUInt64BE(24)) : box.readUInt32BE(16);
    return scale ? Math.round(duration / scale) : 0;
  } catch { return 0; } finally { await handle?.close().catch(() => {}); }
}

async function listFiles(folder, pattern) {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const files = await Promise.all(entries.filter(entry => entry.isFile() && pattern.test(entry.name)).map(async entry => {
    const full = path.join(folder, entry.name);
    const info = await stat(full).catch(() => null);
    return info && { name: entry.name, path: full, size: info.size, mtime: info.mtimeMs };
  }));
  return files.filter(Boolean);
}

export class Training {
  constructor({ repo, stateDir, files = null, videoDir, dubDir, fetchImpl = globalThis.fetch, timeoutMs = 3000 }) {
    this.repo = repo;
    this.stateDir = stateDir;
    this.files = files;
    this.source = path.join(repo, 'beyin', 'egitim.md');
    this.videoDir = path.resolve(videoDir || process.env.ATOLYE_EGITIM_VIDEO_DIR || path.join(repo, 'egitim', 'videolar'));
    this.dubDir = path.resolve(dubDir || process.env.ATOLYE_EGITIM_DUB_DIR || path.join(repo, 'egitim', 'ciktilar'));
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.cookie = '';
    this.lengths = new Map();
  }

  get memoryFile() { return path.join(this.stateDir, 'egitim.json'); }
  async memory() { return (await readJsonStrict(this.memoryFile, {})) || {}; }
  remember(update) {
    return withFileLock(this.memoryFile, async () => {
      const memory = await this.memory();
      const change = update(memory);
      if (change) await saveJson(this.memoryFile, { ...memory, ...change });
    });
  }

  async login() {
    const config = JSON.parse(await readFile(path.join(this.stateDir, 'egitim-dublaj.json'), 'utf8').catch(() => '{}')) || {};
    const url = String(config.url || process.env.ATOLYE_DUBLAJ_URL || '').replace(/\/+$/, '');
    const password = config.password || process.env.ATOLYE_DUBLAJ_PASSWORD || '';
    return { url, username: config.username || 'admin', password };
  }

  async request(route, init = {}, retry = true) {
    const config = await this.login();
    if (!config.url) throw Object.assign(new Error('Dublaj bağlantısı ayarlanmamış.'), { status: 400 });
    const call = () => this.fetch(`${config.url}${route}`, { ...init, headers: { ...(init.headers || {}), ...(this.cookie ? { Cookie: this.cookie } : {}) }, signal: AbortSignal.timeout(init.timeout || this.timeoutMs) });
    let response = await call();
    if (response.status === 401 && retry) {
      if (!config.password) throw Object.assign(new Error('Dublaj girişi ayarlanmamış (egitim-dublaj.json).'), { status: 400 });
      const login = await this.fetch(`${config.url}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: config.username, password: config.password }), signal: AbortSignal.timeout(this.timeoutMs) });
      if (!login.ok) throw Object.assign(new Error('Dublaj girişi kabul edilmedi.'), { status: 502 });
      const cookies = typeof login.headers.getSetCookie === 'function' ? login.headers.getSetCookie() : [login.headers.get('set-cookie') || ''];
      this.cookie = cookies.map(value => value.split(';')[0]).filter(Boolean).join('; ');
      response = await call();
    }
    return response;
  }

  /** The dubbing jobs, or null when the dubbing interface does not answer. */
  async jobs() {
    try {
      const response = await this.request('/api/isler');
      if (!response.ok) return { jobs: null, error: `Dublaj arayüzü yanıt vermedi (${response.status}).` };
      const value = await response.json();
      return { jobs: Array.isArray(value?.isler) ? value.isler : [], engine: value?.motor ?? null };
    } catch (error) {
      return { jobs: null, error: error?.status ? error.message : 'Dublaj arayüzüne ulaşılamadı.' };
    }
  }

  async state() {
    const [text, originals, dubs, remote, memory] = await Promise.all([
      readFile(this.source, 'utf8').catch(() => ''), listFiles(this.videoDir, VIDEO), listFiles(this.dubDir, DUB), this.jobs(), this.memory(),
    ]);
    const areas = parseCurriculum(text);
    const lessons = areas.flatMap(area => area.lessons);
    const originalOf = pair(lessons, originals.map(file => file.name));
    // Several dubs of one video: the newest wins (names repeat with the job's short id).
    const newest = new Map();
    for (const file of [...dubs].sort((a, b) => b.mtime - a.mtime)) { const stem = DUB.exec(file.name)[1]; if (!newest.has(stem)) newest.set(stem, file); }
    const dubOf = pair(lessons, [...newest.keys()]);
    const jobs = remote.jobs || [];
    // Each job belongs to one lesson: by its input size when that is a downloaded original, else by its name, paired like
    // the files (a close name such as "An Architectural Approach…" must not also count for "An Approach to Holistic…",
    // or cancelling one lesson would stop another's job).
    const stem = job => String(job.ad || '').replace(VIDEO, '');
    const lessonOfName = new Map([...pair(lessons, [...new Set(jobs.map(stem).filter(Boolean))])].map(([lesson, name]) => [name, lesson]));
    const lessonOfSize = new Map();
    for (const lesson of lessons) { const file = originals.find(item => item.name === originalOf.get(lesson.id)); if (file) lessonOfSize.set(file.size, lesson.id); }
    const ownerOf = job => lessonOfSize.get(Number(job.girdi_boyut)) || lessonOfName.get(stem(job)) || null;
    const lengths = { ...(memory.lengths || {}) };
    const newLengths = {};
    const watched = memory.watched || {};
    const result = areas.map(area => ({ id: area.id, title: area.title, later: area.later, lessons: [] }));
    for (const [index, area] of areas.entries()) {
      for (const lesson of area.lessons) {
        const original = originals.find(file => file.name === originalOf.get(lesson.id)) || null;
        const dub = dubOf.has(lesson.id) ? newest.get(dubOf.get(lesson.id)) : null;
        const own = jobs.filter(job => ownerOf(job) === lesson.id)
          .sort((a, b) => String(b.olusturma || '').localeCompare(String(a.olusturma || '')));
        const live = own.find(job => RUNNING.has(job.durum));
        const last = own[0];
        const seconds = Number(own.find(job => Number(job.video_sn) > 0)?.video_sn) || lengths[lesson.id] || 0;
        let length = seconds;
        if (!length && (dub || original)) {
          const file = (dub || original).path;
          if (!this.lengths.has(file)) this.lengths.set(file, await mp4Seconds(file));
          length = this.lengths.get(file);
        }
        if (length && lengths[lesson.id] !== Math.round(length)) newLengths[lesson.id] = Math.round(length);
        const seen = watched[lesson.id] || lesson.watched;
        const position = memory.positions?.[lesson.id]?.seconds;
        let status = 'download', stage = null;
        if (seen) status = 'watched';
        else if (dub) status = 'ready';
        else if (live) { status = 'dubbing'; stage = { index: Number(live.asama_no) || 0, name: String(live.asama || STAGES[Number(live.asama_no) || 0] || ''), progress: Math.round((Number(live.ilerleme) || 0) * 100), job: live.id }; }
        else if (original && last?.durum === 'hata') { status = 'failed'; stage = { index: Number(last.asama_no) || 0, name: String(last.asama || ''), progress: 0, job: last.id, error: String(last.hata || '') }; }
        else if (original) status = 'downloaded';
        result[index].lessons.push({
          id: lesson.id, title: lesson.title, by: lesson.by, url: lesson.url, note: lesson.note, seconds: Math.round(length) || 0, status, stage,
          watched: seen ? (typeof seen === 'string' ? seen : true) : false,
          marked: !!watched[lesson.id],
          position: !seen && Number.isSafeInteger(position) && position > 0 ? position : 0,
          cancelled: status === 'downloaded' && last?.durum === 'iptal',
          original: original ? original.name : null,
          dub: dub ? { name: dub.name, url: this.files ? this.files.url(dub.path) : null } : null,
        });
      }
    }
    if (Object.keys(newLengths).length) await this.remember(current => ({ lengths: { ...current.lengths, ...newLengths } })).catch(() => {});
    return { areas: result, stages: STAGES, dub: { online: !!remote.jobs, error: remote.error || null }, source: this.source, videoDir: this.videoDir, dubDir: this.dubDir, updatedAt: new Date().toISOString() };
  }

  /** Sends one downloaded lesson to dubbing; only after the user confirmed it on the screen. */
  async send(id, confirmed) {
    if (confirmed !== true) throw Object.assign(new Error('Dublaja göndermek için onay gerekiyor.'), { status: 400 });
    const state = await this.state();
    const lesson = state.areas.flatMap(area => area.lessons).find(item => item.id === id);
    if (!lesson) throw Object.assign(new Error('Bu ders listede yok.'), { status: 404 });
    if (!lesson.original) throw Object.assign(new Error('Bu video henüz inmedi.'), { status: 400 });
    if (lesson.status === 'dubbing') throw Object.assign(new Error('Bu video zaten dublajda.'), { status: 409 });
    if (!state.dub.online) throw Object.assign(new Error(state.dub.error || 'Dublaj arayüzüne ulaşılamadı.'), { status: 503 });
    const form = new FormData();
    form.set('yol', path.join(this.videoDir, lesson.original));
    form.set('ayarlar', JSON.stringify(SETTINGS));
    const response = await this.request('/api/isler', { method: 'POST', body: form, timeout: 120000 });
    const value = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(value.detail || value.error || `Dublaja gönderilemedi (${response.status}).`), { status: 502 });
    return { job: value.id || null, state: await this.state() };
  }

  /** Cancels the queued or running dub of one lesson; only after the user confirmed it on the screen. */
  async cancel(id, confirmed) {
    if (confirmed !== true) throw Object.assign(new Error('Dublajı iptal etmek için onay gerekiyor.'), { status: 400 });
    const state = await this.state();
    const lesson = state.areas.flatMap(area => area.lessons).find(item => item.id === id);
    if (!lesson) throw Object.assign(new Error('Bu ders listede yok.'), { status: 404 });
    if (!state.dub.online) throw Object.assign(new Error(state.dub.error || 'Dublaj arayüzüne ulaşılamadı.'), { status: 503 });
    if (lesson.status !== 'dubbing' || !lesson.stage?.job) throw Object.assign(new Error('Bu videonun sırada ya da çalışan bir dublajı yok.'), { status: 409 });
    let response;
    try { response = await this.request(`/api/isler/${encodeURIComponent(lesson.stage.job)}/iptal`, { method: 'POST' }); }
    catch (error) { throw error?.status ? error : Object.assign(new Error('Dublaj arayüzüne ulaşılamadı.'), { status: 503 }); }
    const value = await response.json().catch(() => ({}));
    if (!response.ok || value.ok === false) throw Object.assign(new Error(value.detail || value.error || `Dublaj iptal edilemedi (${response.status}).`), { status: 502 });
    return { job: lesson.stage.job, state: await this.state() };
  }

  /** "İzledim" (or undoing it): kept in the Workshop's own state, egitim.md stays Beyin's. */
  async mark(id, watched) {
    await this.remember(memory => {
      const marks = { ...memory.watched };
      if (watched) marks[id] = new Date().toISOString().slice(0, 10); else delete marks[id];
      return { watched: marks };
    });
    return this.state();
  }

  async savePosition(id, seconds, savedAt) {
    if (!/^[\w-]{11}$/.test(id) || !Number.isSafeInteger(seconds) || seconds < 0 || !Number.isSafeInteger(savedAt) || savedAt <= 0) {
      throw Object.assign(new Error('Video konumu geçersiz.'), { status: 400 });
    }
    await this.remember(memory => {
      // A page-exit save can reach the service before an earlier periodic save.
      if (memory.positions?.[id]?.savedAt >= savedAt) return null;
      return { positions: { ...memory.positions, [id]: { seconds, savedAt } } };
    });
    return { ok: true };
  }
}
