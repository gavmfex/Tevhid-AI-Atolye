import { EventEmitter } from 'node:events';
import { watch } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { localDay } from './workspace.mjs';

/**
 * İş raporu: the user's weekly work report, one Markdown file per week in workspace/is-raporu of the Workshop folder,
 * named after the week's Monday (2026-11-23.md). Beyin writes them each evening; the app only reads:
 *   # İş raporu · 23–29 Kasım 2026
 *   ## 27 Kasım Cuma            (a day)
 *   ### Örnek Oyun         (a project group under it)
 *   - Spor salonu tabelası: v10 Unity'de asıl   (one line each)
 *   ## Hafta özeti              (free lines at the end)
 * The folder is watched, so a line Beyin adds shows at once on the Home card and the İş raporu screen
 * (src/desktop/WorkReport.tsx). No AI.
 */

export const REPORT_DIR = 'workspace/is-raporu';
const WEEK_FILE = /^(\d{4})-(\d{2})-(\d{2})\.md$/i;
const MONTHS = ['ocak', 'şubat', 'mart', 'nisan', 'mayıs', 'haziran', 'temmuz', 'ağustos', 'eylül', 'ekim', 'kasım', 'aralık'];
const MONTH_NAMES = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const DAY_NAMES = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const SUMMARY = /^hafta\s+özeti$/i;

const dateOf = id => { const [y, m, d] = id.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const addDays = (date, days) => { const next = new Date(date); next.setDate(next.getDate() + days); return next; };
/** The Monday of the week holding `date`, as YYYY-MM-DD. */
export const mondayOf = (date = new Date()) => localDay(addDays(date, -((date.getDay() + 6) % 7)));

/** "23–29 Kasım 2026", or "30 Kasım – 6 Aralık 2026" across months, "29 Aralık 2025 – 4 Ocak 2026" across years. */
export function weekLabel(id, withYear = true) {
  const start = dateOf(id), end = addDays(start, 6);
  const year = withYear ? ` ${end.getFullYear()}` : '';
  if (start.getFullYear() !== end.getFullYear()) return `${start.getDate()} ${MONTH_NAMES[start.getMonth()]}${withYear ? ` ${start.getFullYear()}` : ''} – ${end.getDate()} ${MONTH_NAMES[end.getMonth()]}${year}`;
  if (start.getMonth() !== end.getMonth()) return `${start.getDate()} ${MONTH_NAMES[start.getMonth()]} – ${end.getDate()} ${MONTH_NAMES[end.getMonth()]}${year}`;
  return `${start.getDate()}–${end.getDate()} ${MONTH_NAMES[end.getMonth()]}${year}`;
}

/** The day of a "## 27 Kasım Cuma" heading inside the week starting `monday`, or null. */
function dayDate(heading, monday) {
  const match = /^(\d{1,2})\s+(\p{L}+)/u.exec(heading.trim());
  if (!match) return null;
  const month = MONTHS.indexOf(match[2].toLocaleLowerCase('tr-TR'));
  if (month < 0) return null;
  const start = dateOf(monday);
  for (let index = 0; index < 7; index++) {
    const day = addDays(start, index);
    if (day.getDate() === Number(match[1]) && day.getMonth() === month) return localDay(day);
  }
  return null;
}

/** A line's lead ("Spor salonu tabelası") and the rest, when it has one: "**lead**: rest" or "lead: rest". */
export function splitItem(line) {
  const bold = /^\*\*(.+?)\*\*\s*:\s*(.*)$/.exec(line);
  if (bold) return { lead: bold[1].trim(), text: bold[2].trim() };
  const colon = line.indexOf(': ');
  if (colon > 0 && colon <= 90) return { lead: line.slice(0, colon).replace(/\*\*/g, '').trim(), text: line.slice(colon + 2).trim() };
  return { lead: '', text: line.replace(/\*\*/g, '').trim() };
}

/**
 * One week's Markdown as { title, note, days: [{ heading, date, groups: [{ name, items: [{ lead, text }] }] }], summary }.
 * Lines before the first "###" of a day go to a group without a name; "Hafta özeti" keeps its lines as written.
 */
export function parseReport(text, monday = '') {
  const report = { title: '', note: '', days: [], summary: [] };
  let day = null, group = null, inSummary = false;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    let match;
    if ((match = /^#\s+(.+)$/.exec(line))) { report.title = match[1].trim(); continue; }
    if ((match = /^##\s+(.+)$/.exec(line))) {
      const heading = match[1].trim();
      group = null;
      if (SUMMARY.test(heading)) { inSummary = true; day = null; continue; }
      inSummary = false;
      day = { heading, date: monday ? dayDate(heading, monday) : null, groups: [] };
      report.days.push(day);
      continue;
    }
    if (inSummary) { report.summary.push(line.replace(/^[-*]\s+/, '')); continue; }
    if (!day) { if (/^>\s*/.test(line) && !report.note) report.note = line.replace(/^>\s*/, ''); continue; }
    if ((match = /^###\s+(.+)$/.exec(line))) { group = { name: match[1].trim(), items: [] }; day.groups.push(group); continue; }
    if ((match = /^[-*]\s+(.+)$/.exec(line))) {
      if (!group) { group = { name: '', items: [] }; day.groups.push(group); }
      group.items.push(splitItem(match[1].trim()));
    }
  }
  return report;
}

const countOf = report => report.days.reduce((sum, day) => sum + day.groups.reduce((total, group) => total + group.items.length, 0), 0);

export class WorkReports extends EventEmitter {
  constructor({ repo, now = () => new Date() }) {
    super();
    Object.assign(this, { repo, now, dir: path.join(repo, ...REPORT_DIR.split('/')), watcher: null, retry: null, timer: null, closed: false });
  }

  /** Watches the folder (Beyin may write a file anew); waits for it when it is not there yet. */
  start() {
    if (this.watcher || this.closed) return this;
    clearTimeout(this.retry);
    try {
      this.watcher = watch(this.dir, (_, name) => {
        if (name && !/\.md$/i.test(String(name))) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.emit('changed', {}), 150);
      });
      this.watcher.on('error', () => { this.watcher?.close(); this.watcher = null; this.retry = setTimeout(() => this.start(), 5000); this.retry.unref?.(); });
    } catch {
      this.watcher = null;
      this.retry = setTimeout(() => { if (!this.closed) { this.start(); if (this.watcher) this.emit('changed', {}); } }, 5000); this.retry.unref?.();
    }
    return this;
  }
  close() { this.closed = true; clearTimeout(this.retry); clearTimeout(this.timer); this.watcher?.close(); this.watcher = null; }

  fileOf(id) { return path.join(this.dir, `${id}.md`); }

  /** The weeks, newest first: { id, label, title, count, updated, current, missing? }. This week is always there. */
  async weeks() {
    const now = this.now(), current = mondayOf(now);
    const names = await readdir(this.dir).catch(() => []);
    const ids = names.map(name => WEEK_FILE.exec(name)).filter(Boolean).map(match => `${match[1]}-${match[2]}-${match[3]}`);
    const weeks = await Promise.all(ids.map(async id => {
      const file = this.fileOf(id);
      const [text, info] = await Promise.all([readFile(file, 'utf8').catch(() => ''), stat(file).catch(() => null)]);
      const report = parseReport(text, id);
      return { id, label: weekLabel(id, false), title: weekLabel(id), count: countOf(report), updated: info ? info.mtime.toISOString() : null, current: id === current };
    }));
    if (!weeks.some(week => week.id === current)) weeks.push({ id: current, label: weekLabel(current, false), title: weekLabel(current), count: 0, updated: null, current: true, missing: true });
    weeks.sort((a, b) => b.id.localeCompare(a.id));
    return { today: localDay(now), current, dir: this.dir, weeks };
  }

  /** One week in full: the parsed report, its Markdown and the file's place. */
  async week(id) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(id || ''))) throw Object.assign(new Error('Hafta adı YYYY-AA-GG olmalı.'), { status: 400 });
    const file = this.fileOf(id);
    const [text, info] = await Promise.all([readFile(file, 'utf8').catch(() => null), stat(file).catch(() => null)]);
    const report = parseReport(text || '', id);
    // A week without a file still has its seven days, so the screen draws them empty.
    if (!report.days.length) for (let index = 0; index < 7; index++) {
      const day = addDays(dateOf(id), index);
      report.days.push({ heading: `${day.getDate()} ${MONTH_NAMES[day.getMonth()]} ${DAY_NAMES[day.getDay()]}`, date: localDay(day), groups: [] });
    }
    // The screen names the week from its Monday; the file's own "# …" line is kept as `heading`.
    return { ...report, heading: report.title, id, label: weekLabel(id, false), title: weekLabel(id), file, missing: text === null, updated: info ? info.mtime.toISOString() : null, text: text || '', count: countOf(report), today: localDay(this.now()) };
  }
}
