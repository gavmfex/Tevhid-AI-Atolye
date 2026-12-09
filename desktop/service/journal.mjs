import { EventEmitter } from 'node:events';
import path from 'node:path';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { readJson, saveJson, say } from './util.mjs';
import { localDay } from './workspace.mjs';
import { PROFILE_FILE, PROPOSAL_FOLDER } from './learning.mjs';

/**
 * Work journal (Çalışma günlüğü) and work profile (Çalışma şeklim): what the user did each day in the
 * Workshop, and what that says about how they work. Each finished day becomes context/gunluk/<date>.md
 * from records the Workshop already keeps (chats and the user's messages in them, to-do changes, cards,
 * the assistant's requests, applied lessons); no AI is needed for that part. With the AI switch on, a
 * small call adds a summary and observations on top, and every few journal days a second call proposes
 * an update of context/calisma-sekli.md as a Learning proposal: the user reads the diff and applies it
 * (or not) in the Learned panel, so the profile never changes behind their back. The assistant reads
 * the profile and the latest days when it starts.
 */

export const JOURNAL_FOLDER = 'context/gunluk';
const STATE_FILE = 'journal.json';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const LOOKBACK_DAYS = 7;
const PROFILE_EVERY = 3; // journal days with observations before the next profile proposal
const PROFILE_DAYS = 10; // journal days the profile call reads
const CHECK_MS = 30 * 60000;
const FIRST_CHECK_MS = 2 * 60000;
const PROFILE_START = '# Çalışma şeklim\n\nAtölye bu dosyayı çalışma günlüğünden öğrendiklerine göre önerir; her değişikliği Öğrenilenler panelinde sen onaylarsın. Elle de düzenleyebilirsin.\n';
const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const AGENTS = { claude: 'Claude', codex: 'Codex', kimi: 'Kimi' };

const clip = (value, limit) => { const line = String(value ?? '').replace(/\s+/g, ' ').trim(); return line.length > limit ? line.slice(0, limit - 1) + '…' : line; };
const dayOf = at => { const time = Date.parse(at); return Number.isNaN(time) ? null : localDay(new Date(time)); };
const shift = (day, days) => { const [y, m, d] = day.split('-').map(Number); return localDay(new Date(y, m - 1, d + days)); };
export const longDate = day => { const [y, m, d] = day.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };
/** The text under one "## " heading of a journal or profile, without the heading. */
export const section = (text, title) => { const match = new RegExp(`^## ${title}\\s*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm').exec(String(text || '')); return match ? match[1].trim() : ''; };

export class Journal extends EventEmitter {
  /**
   * `projects()` gives { id, title, path } for the project cards; `activity(date)` is the Workspace's
   * day lookup; `writer(facts)` returns "## Özet … ## Gözlemler …" or null; `profiler(text)` returns
   * the whole new profile or null. Both AI functions are null or switched off with `ai()`.
   */
  constructor({ repo, stateDir, projects = async () => [], activity = async () => null, writer = null, profiler = null, ai = () => true, now = () => new Date(), checkMs = CHECK_MS }) {
    super();
    Object.assign(this, { repo, stateDir, projects, activity, writer, profiler, ai, now, checkMs, file: path.join(stateDir, STATE_FILE), state: null, timer: null, running: null });
  }
  async init() {
    const saved = await readJson(this.file, {});
    this.state = { final: {}, profileThrough: null, ...(saved && typeof saved === 'object' ? saved : {}) };
    return this;
  }
  start() {
    if (this.timer || !(this.checkMs > 0)) return this;
    this.first = setTimeout(() => void this.check().catch(() => {}), Math.min(FIRST_CHECK_MS, this.checkMs)); this.first.unref?.();
    this.timer = setInterval(() => void this.check().catch(() => {}), this.checkMs); this.timer.unref?.();
    return this;
  }
  close() { clearTimeout(this.first); clearInterval(this.timer); this.timer = null; }
  save() { return saveJson(this.file, this.state); }
  folder() { return path.join(this.repo, ...JOURNAL_FOLDER.split('/')); }
  pathOf(day) { return path.join(this.folder(), `${day}.md`); }

  /** Everything recorded for one local day, as plain data. */
  async facts(day) {
    if (!DAY.test(day || '')) throw Object.assign(new Error(say('Use a date in YYYY-MM-DD format.', 'Tarihi YYYY-AA-GG biçiminde verin.')), { status: 400 });
    const on = at => dayOf(at) === day;
    const projects = (await this.projects().catch(() => [])).filter(item => item?.path).sort((a, b) => b.path.length - a.path.length);
    const where = cwd => {
      const key = path.resolve(String(cwd || this.repo)).toLowerCase();
      if (key === path.resolve(this.repo).toLowerCase()) return 'Atölye';
      const project = projects.find(item => key === path.resolve(item.path).toLowerCase() || key.startsWith(path.resolve(item.path).toLowerCase() + path.sep));
      return project?.title || path.basename(key);
    };
    const saved = await readJson(path.join(this.stateDir, 'sessions.json'), []);
    const trash = await readJson(path.join(this.stateDir, 'chat-trash.json'), []);
    const all = [...(Array.isArray(saved) ? saved : []), ...(Array.isArray(trash) ? trash : [])].filter(item => item?.id);
    const chats = [];
    for (const session of all) {
      // A chat opened after the day, or untouched since before it, has nothing for this day.
      if ((dayOf(session.createdAt) || '') > day || (dayOf(session.updatedAt || session.lastInputAt) || day) < day) continue;
      const stored = session.view === 'gui' ? await readJson(path.join(this.stateDir, 'gui', `${session.id}.json`), {}) : {};
      const messages = Array.isArray(stored?.messages) ? stored.messages.filter(message => on(message.at)) : [];
      const asked = messages.filter(message => message.role === 'user' && message.text?.trim()).map(message => clip(message.text, 400));
      if (!asked.length && on(session.createdAt) && session.firstPrompt) asked.push(clip(session.firstPrompt, 400));
      if (!asked.length && !on(session.createdAt) && !on(session.lastInputAt)) continue;
      const tools = {}, skills = new Set();
      for (const message of messages) for (const block of message.blocks || []) if (block.type === 'tool' && block.name) {
        tools[block.name] = (tools[block.name] || 0) + 1;
        if (block.name === 'Skill' && block.input?.skill) skills.add(String(block.input.skill));
      }
      chats.push({
        title: clip(session.name, 80), agent: AGENTS[session.agent] || session.agent, view: session.view === 'gui' ? 'görsel' : 'terminal', place: where(session.cwd),
        model: session.runModel || (session.model && session.model !== 'auto' ? session.model : null), effort: [session.guiEffort, session.effort].find(value => value && value !== 'auto') || null, net: !!session.netId,
        started: on(session.createdAt), asked: asked.slice(0, 12), more: Math.max(0, asked.length - 12), answers: messages.filter(message => message.role === 'assistant').length,
        tools: Object.entries(tools).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name, count]) => `${name} ${count}`), skills: [...skills],
      });
    }
    chats.sort((a, b) => b.asked.length - a.asked.length);
    const issueState = await readJson(path.join(this.stateDir, 'issues.json'), {});
    const issueList = Array.isArray(issueState?.issues) ? issueState.issues.filter(item => !item.deletedAt) : [];
    const issues = {
      added: issueList.filter(item => on(item.createdAt) && !item.fromApproval).map(item => ({ key: `TOA-${item.number}`, title: clip(item.title, 100), suggested: !!item.suggested })),
      done: issueList.filter(item => item.status === 'done' && on(item.completedAt)).map(item => ({ key: `TOA-${item.number}`, title: clip(item.title, 100) })),
    };
    const requests = [...await readJson(path.join(this.stateDir, 'operations.json'), []), ...await readJson(path.join(this.stateDir, 'quick-operations.json'), [])]
      .filter(item => on(item?.at) && item.text).map(item => clip(item.text, 200));
    const learned = (await readJson(path.join(this.stateDir, 'learning.json'), {}))?.log?.filter?.(item => on(item.at) && !item.undoneAt).map(item => clip(item.title, 100)) || [];
    const cards = ((await this.activity(day).catch(() => null))?.cards || []).map(item => clip(item.title, 80));
    return { date: day, chats, issues, requests, learned, cards };
  }
  empty(facts) { return !facts.chats.length && !facts.issues.added.length && !facts.issues.done.length && !facts.requests.length && !facts.learned.length && !facts.cards.length; }

  /** The record part of a journal: what happened, in plain Markdown. */
  record(facts) {
    const lines = [];
    if (facts.chats.length) {
      lines.push(`### Sohbetler (${facts.chats.length})`);
      for (const chat of facts.chats) {
        const about = [chat.agent, chat.view, chat.place, chat.model, chat.effort && `düşünme ${chat.effort}`, chat.net && 'iş ağında', chat.started ? 'bugün açıldı' : null, `${chat.asked.length + chat.more} mesaj`].filter(Boolean).join(' · ');
        lines.push(`- **${chat.title}** · ${about}`);
        for (const text of chat.asked) lines.push(`  - “${text}”`);
        if (chat.more) lines.push(`  - …ve ${chat.more} mesaj daha`);
        if (chat.skills.length) lines.push(`  - Beceriler: ${chat.skills.join(', ')}`);
        if (chat.tools.length) lines.push(`  - Araçlar: ${chat.tools.join(', ')}`);
      }
    }
    if (facts.issues.added.length || facts.issues.done.length) {
      lines.push('', '### Yapılacaklar');
      for (const item of facts.issues.added) lines.push(`- Eklendi${item.suggested ? ' (öneri)' : ''}: ${item.key} ${item.title}`);
      for (const item of facts.issues.done) lines.push(`- Bitti: ${item.key} ${item.title}`);
    }
    if (facts.cards.length) lines.push('', '### Kartlar', ...facts.cards.map(title => `- ${title}`));
    if (facts.requests.length) lines.push('', '### Asistana söylenenler', ...facts.requests.map(text => `- “${text}”`));
    if (facts.learned.length) lines.push('', '### Uygulanan dersler', ...facts.learned.map(title => `- ${title}`));
    return lines.join('\n').trim() || 'Bu gün için kayıt yok.';
  }

  /** Writes one day's journal; the AI summary is added when the switch is on and the call works. */
  async write(day, { final = day < localDay(this.now()) } = {}) {
    const facts = await this.facts(day);
    const record = this.record(facts);
    const written = !this.empty(facts) && this.writer && this.ai() ? await this.writer(`Tarih: ${longDate(day)}\n\n${record}`).catch(() => null) : null;
    const summary = written && section(written, 'Özet') ? written.trim() : written?.trim() ? `## Özet\n\n${written.trim()}` : '';
    const text = [`# Çalışma günlüğü · ${longDate(day)}`, final ? '' : '_Gün sürüyor; bu kayıt gün bitince yeniden yazılır._', summary, `## Kayıt\n\n${record}`].filter(Boolean).join('\n\n') + '\n';
    await mkdir(this.folder(), { recursive: true });
    await writeFile(this.pathOf(day), text);
    if (final) this.state.final[day] = this.now().toISOString(); else delete this.state.final[day];
    await this.save();
    this.emit('changed', { date: day });
    return { date: day, path: this.pathOf(day), text, empty: this.empty(facts) };
  }

  /** The saved journal of a day; today (or a day not written yet) is put together on the spot without AI. */
  async read(day) {
    if (!DAY.test(day || '')) throw Object.assign(new Error(say('Use a date in YYYY-MM-DD format.', 'Tarihi YYYY-AA-GG biçiminde verin.')), { status: 400 });
    const text = await readFile(this.pathOf(day), 'utf8').catch(() => null);
    if (text != null && (this.state.final[day] || day === localDay(this.now()))) return { date: day, text, saved: true };
    const facts = await this.facts(day);
    return { date: day, text: `# Çalışma günlüğü · ${longDate(day)}\n\n## Kayıt\n\n${this.record(facts)}\n`, saved: false };
  }

  /** The journal days on disk, newest first, with the first summary line. */
  async list(limit = 30) {
    const names = (await readdir(this.folder()).catch(() => [])).filter(name => DAY.test(name.slice(0, -3)) && name.endsWith('.md')).sort().reverse().slice(0, limit);
    return Promise.all(names.map(async name => {
      const day = name.slice(0, -3), text = await readFile(path.join(this.folder(), name), 'utf8').catch(() => '');
      const first = (section(text, 'Özet') || section(text, 'Kayıt')).split('\n').map(line => line.replace(/^[-*#\s]+/, '').trim()).find(Boolean) || '';
      return { date: day, title: longDate(day), line: clip(first.replace(/\*\*/g, ''), 160), final: !!this.state.final[day] };
    }));
  }

  /** The profile and the latest summaries, for the assistant's starting context. */
  async digest(days = 3) {
    const profile = await readFile(path.join(this.repo, ...PROFILE_FILE.split('/')), 'utf8').catch(() => '');
    const recent = [];
    for (const item of (await this.list(days * 2)).filter(item => item.final).slice(0, days)) {
      const text = await readFile(this.pathOf(item.date), 'utf8').catch(() => '');
      const body = [section(text, 'Özet'), section(text, 'Gözlemler')].filter(Boolean).join('\n');
      if (body) recent.push(`### ${item.title}\n${body.slice(0, 2500)}`);
    }
    return [profile.trim() && `## ${PROFILE_FILE}\n${profile.trim().slice(0, 8000)}`, recent.length && `## Son çalışma günlükleri (${JOURNAL_FOLDER})\n${recent.join('\n\n')}`].filter(Boolean).join('\n\n');
  }

  /** Finished days not yet written (the last week), then a profile proposal when enough days came in. */
  check() {
    if (this.running) return this.running;
    this.running = (async () => {
      const today = localDay(this.now());
      const written = [];
      for (let back = LOOKBACK_DAYS; back >= 1; back--) {
        const day = shift(today, -back);
        if (this.state.final[day]) continue;
        const exists = await readFile(this.pathOf(day), 'utf8').then(() => true, () => false);
        const facts = exists ? null : await this.facts(day);
        // A past day cannot gain records: an empty one is not looked at again.
        if (facts && this.empty(facts)) { this.state.final[day] = 'empty'; await this.save(); continue; }
        written.push((await this.write(day, { final: true })).date);
      }
      const proposal = await this.proposeProfile().catch(() => null);
      return { written, proposal };
    })().finally(() => { this.running = null; });
    return this.running;
  }

  /**
   * Proposes the next profile when PROFILE_EVERY finished days with observations came in since the last
   * proposal and none is waiting. The proposal is a Learning file: nothing changes until the user applies it.
   */
  async proposeProfile({ force = false } = {}) {
    if (!this.profiler || !this.ai()) return null;
    const folder = path.join(this.repo, ...PROPOSAL_FOLDER.split('/'));
    if ((await readdir(folder).catch(() => [])).some(name => name.startsWith('calisma-sekli-') && name.endsWith('.json'))) return null;
    const days = (await this.list(60)).filter(item => item.final && (!this.state.profileThrough || item.date > this.state.profileThrough));
    const read = await Promise.all(days.slice(0, PROFILE_DAYS).map(async item => ({ ...item, text: await readFile(this.pathOf(item.date), 'utf8').catch(() => '') })));
    const observed = read.filter(item => section(item.text, 'Gözlemler')).reverse();
    if (!observed.length || (!force && observed.length < PROFILE_EVERY)) return null;
    const profilePath = path.join(this.repo, ...PROFILE_FILE.split('/'));
    let current = await readFile(profilePath, 'utf8').catch(() => null);
    if (current == null) { await mkdir(path.dirname(profilePath), { recursive: true }); await writeFile(profilePath, PROFILE_START); current = PROFILE_START; }
    const journals = observed.map(item => `### ${item.title}\n${[section(item.text, 'Özet'), section(item.text, 'Gözlemler'), section(item.text, 'Kayıt').slice(0, 5000)].filter(Boolean).join('\n\n')}`).join('\n\n');
    const proposed = await this.profiler(`## Şu anki dosya\n\n${current}\n\n## Yeni günlükler\n\n${journals}`).catch(() => null);
    const text = String(proposed || '').replace(/^```(?:markdown|md)?\s*\n|\n```\s*$/g, '').trim();
    if (!text.startsWith('# ') || text === current.trim()) { this.state.profileThrough = observed.at(-1).date; await this.save(); return null; }
    const through = observed.at(-1).date;
    const id = `calisma-sekli-${through}`;
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, `${id}.json`), JSON.stringify({ target: PROFILE_FILE, title: say('Work profile: what the journal taught', 'Çalışma şeklim: günlükten öğrenilenler'), rationale: say(`From the work journal of ${observed.length} days, up to ${longDate(through)}.`, `${longDate(observed[0].date)} – ${longDate(through)} arası ${observed.length} günün çalışma günlüğünden.`), currentText: current, proposedText: text + '\n', createdAt: this.now().toISOString() }, null, 2));
    this.state.profileThrough = through; await this.save();
    this.emit('proposal', { id });
    return { id, days: observed.length };
  }

  /** Routes under /api/journal; returns true when it answered. */
  async handle(method, url, data, response, json) {
    const route = url.pathname.slice('/api/journal'.length);
    if (method === 'GET' && route === '') { json(response, 200, { today: localDay(this.now()), days: await this.list(), profile: PROFILE_FILE, ai: !!this.writer && this.ai() }); return true; }
    if (method === 'GET' && route === '/day') { json(response, 200, await this.read(url.searchParams.get('date') || localDay(this.now()))); return true; }
    if (method === 'POST' && route === '/write') { const { text: _t, ...result } = await this.write(typeof data.date === 'string' ? data.date : localDay(this.now())); json(response, 200, result); return true; }
    if (method === 'POST' && route === '/profile') { json(response, 200, { proposal: await this.proposeProfile({ force: true }) }); return true; }
    return false;
  }
}
