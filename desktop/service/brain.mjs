import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { say } from './util.mjs';
import { localDay } from './workspace.mjs';

// Project Brain: one short guide that Claude (CLAUDE.md) and Codex (AGENTS.md) both load at
// the start of every chat, plus detail files under .atolye/bilgi/ that agents read only when a
// task needs them. Everything here is plain file work: no AI is called, so it costs no tokens.
// The project's original guide is always copied to .atolye/yedek/ before it is rewritten.

const CLAUDE = 'CLAUDE.md', AGENTS = 'AGENTS.md';
const STATE = path.join('.atolye', 'beyin.json');
const MARKER = '<!-- atolye:beyin -->';
const INDEX = '<!-- atolye:dizin -->';
const INDEX_TITLE = 'Ayrıntı dosyaları';
const TOOLS = '<!-- atolye:araclar -->';
const RULES = '<!-- atolye:kurallar -->';
const RULES_TITLE = 'Kapsamlı kurallar';
const RULE_FOLDER = path.join('.atolye', 'kurallar');
const CLAUDE_RULES = path.join('.claude', 'rules');
const MIRROR_PREFIX = 'atolye-';
const MIRROR_MARK = '<!-- atolye:kural -->';
// Turkish Markdown runs at roughly 3.2 characters per token for Claude and Codex.
export const tokens = text => Math.ceil(String(text).length / 3.2);
// Codex stops reading AGENTS.md after project_doc_max_bytes (32 KiB by default).
export const CODEX_LIMIT = 32 * 1024;
// Above this the always-loaded guide counts as heavy and the card says so.
export const HEAVY = 4000;
// Sections bigger than this are offered item by item instead of as one block.
const SPLIT_ABOVE = 1500;
const HISTORY = /durum|geçmiş|gecmis|arşiv|arsiv|tarihçe|günlük|kapanış|kapandı|faz\b|dalga|dilim|takip|ilerleme|sürüm notları|changelog|history|status|progress|\blog\b/i;
const RULE = /kural|boz\*{0,2}ma|ihlal|asla|yasak|kırmızı çizgi|never|must/i;
const DATED = /\b20\d\d-\d\d-\d\d\b/;

const hash = text => createHash('sha256').update(String(text ?? '').replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);
const norm = text => text?.replace(/\r\n/g, '\n');
const read = file => readFile(file, 'utf8').then(text => text.replace(/^﻿/, ''), () => null);
const slugify = text => text.toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'bolum';
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
const plain = line => line.replace(/^[\s>*#-]+|^\d+\.\s+|\*\*|`/g, '').trim();
const isItem = line => /^(?:[-*+]|\d+[.)])\s/.test(line);

/** Short name of a list item: its bold label, or its first words. */
const itemLabel = text => (/^(?:[-*+]|\d+[.)])\s+\*\*(.+?)\*\*/.exec(text)?.[1] || plain(text.split('\n')[0]).split(/\s+/).slice(0, 6).join(' ')).replace(/[:：]\s*$/, '').slice(0, 80);

/** Breaks one `##` section into the parts the user can place: subsections, or list items of a long list. */
function unitsOf(lines) {
  const heading = lines[0], body = lines.slice(1);
  const text = lines.join('\n').trim();
  const make = (kind, title, part) => ({ kind, title, text: part.join('\n').replace(/^\n+|\s+$/g, '') });
  let fenced = false;
  const subs = [];
  for (const [position, line] of body.entries()) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (!fenced && /^###\s+/.test(line)) subs.push(position);
  }
  let units;
  if (subs.length) {
    units = [make('intro', null, body.slice(0, subs[0]))];
    subs.forEach((start, n) => units.push(make('sub', plain(body[start]), body.slice(start, subs[n + 1] ?? body.length))));
  } else if ((tokens(text) > SPLIT_ABOVE || HISTORY.test(heading)) && body.filter(isItem).length >= 2) {
    // Status logs are offered item by item even while short, so their lasting facts can stay.
    // Each top-level list item with its continuation lines; text before the list is the intro.
    units = [];
    let current = { kind: 'intro', lines: [] };
    fenced = false;
    for (const line of body) {
      if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
      if (!fenced && isItem(line)) { units.push(current); current = { kind: 'item', lines: [line] }; } else current.lines.push(line);
    }
    units.push(current);
    units = units.map(unit => make(unit.kind, unit.kind === 'item' ? itemLabel(unit.lines.join('\n')) : null, unit.lines));
  } else units = [make('whole', null, body)];
  units = units.filter(unit => unit.text.trim()).map(unit => ({ ...unit, tokens: tokens(unit.text) }));
  return { heading, units };
}

/** Splits a guide into its preamble, its `##` sections and the generated detail index. */
export function parseGuide(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const parts = [];
  let current = { title: null, lines: [] }, fenced = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const heading = !fenced && /^##\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) { parts.push(current); current = { title: heading[1].trim(), lines: [line] }; }
    else current.lines.push(line);
  }
  parts.push(current);
  const preamble = parts[0].lines.filter(line => line.trim() !== MARKER).join('\n').trim();
  const sections = [], index = [];
  for (const part of parts.slice(1)) {
    const body = part.lines.join('\n').trim();
    if (body.includes(TOOLS) || body.includes(RULES)) continue;
    if (body.includes(INDEX)) { for (const match of body.matchAll(/^- `(\.atolye\/bilgi\/[^`]+)` — (.*)$/gm)) index.push({ file: match[1], line: match[2] }); continue; }
    const { heading, units } = unitsOf(part.lines);
    sections.push({ title: plain(part.title), heading, text: body, tokens: tokens(body), units });
  }
  return { preamble, sections, index };
}

/** First sentence of a block of Markdown, used as its line in the detail index. */
export function summaryOf(text) {
  const prose = String(text).split('\n').map(plain).find(line => line.length > 12 && !/^#/.test(line)) || '';
  const sentence = /^(.{20,160}?[.!?])(\s|$)/.exec(prose)?.[1] || prose.slice(0, 140);
  return sentence.length < prose.length && !/[.!?]$/.test(sentence) ? sentence + '…' : sentence;
}

/** Where a part should go unless the user says otherwise: short rules stay, logs and long text move. */
export function suggestPlace(section, unit) {
  if (unit.kind === 'whole') return HISTORY.test(section.title) || unit.tokens > SPLIT_ABOVE ? 'file' : 'core';
  if (unit.kind === 'intro') return unit.tokens > 400 ? 'file' : 'core';
  if (unit.kind === 'sub') return RULE.test(unit.text.split('\n')[0]) && unit.tokens <= SPLIT_ABOVE ? 'core' : HISTORY.test(unit.title) || unit.tokens > SPLIT_ABOVE ? 'file' : 'core';
  // A short dated fact ("Unity 6000.5, set up 2026-07-14") still belongs in every chat; dated logs do not.
  return (DATED.test(unit.text.split('\n')[0]) && unit.tokens > 80) || HISTORY.test(unit.title) || unit.tokens > 400 ? 'file' : 'core';
}

/** The index line for a section whose parts moved out. */
function movedSummary(section, moved) {
  if (moved.length === section.units.length) return summaryOf(section.text.split('\n').slice(1).join('\n'));
  if (moved.every(unit => unit.kind === 'sub')) return `Bölümler: ${moved.map(unit => unit.title).join(', ')}`;
  const dated = moved.filter(unit => DATED.test(unit.text)).length;
  return dated > moved.length / 2 ? `${moved.length} tarihli kayıt (en yenisi sonda)` : moved.slice(0, 4).map(unit => unit.title || summaryOf(unit.text)).join(' · ');
}

const joinUnits = units => units.map(unit => unit.text).join(units.every(unit => unit.kind === 'item') ? '\n' : '\n\n');

function indexSection(lines) {
  return [`## ${INDEX_TITLE}`, INDEX,
    'Bunlar her sohbette yüklenmez. Yalnızca iş gerektirdiğinde ilgili dosyayı oku:',
    ...lines.map(entry => `- \`${entry.file}\` — ${entry.line}`),
    '',
    'Kalıcı bilgi kuralı: yeni karar, durum notu veya uzun açıklamayı ilgili `.atolye/bilgi/` dosyasının sonuna yaz (uygun dosya yoksa yenisini aç ve buraya tek satır ekle). Bu dosyaya yalnızca her işte gereken kısa kurallar girer; büyütme.',
  ].join('\n');
}

/** Workshop tools the agent may run; one short line each, so they cost almost nothing per chat. */
const toolsSection = tools => ['## Atölye araçları', TOOLS, ...tools.map(line => `- ${line}`)].join('\n');

/**
 * Codex has no file-scoped rules, so the guide lists each one in a line: the files it covers and
 * where to read it. Claude loads the same rules by itself from .claude/rules/ when it touches them.
 */
export const rulesSection = rules => rules.length ? [`## ${RULES_TITLE}`, RULES,
  'Bu dosyalardan birine dokunmadan önce yanındaki kuralı oku (Claude bunları kendiliğinden yükler; tekrar okuma):',
  ...rules.map(rule => `- ${rule.globs.map(glob => `\`${glob}\``).join(', ')} → \`${rule.file}\` (${rule.name})`),
].join('\n') : '';

export function composeGuide({ preamble, core, index, tools = [], rules = [] }) {
  const blocks = [MARKER, preamble, ...core];
  if (index.length) blocks.push(indexSection(index));
  if (rules.length) blocks.push(rulesSection(rules));
  if (tools.length) blocks.push(toolsSection(tools));
  return blocks.filter(Boolean).join('\n\n').trim() + '\n';
}

/** `ad:` and `kapsam:` from a rule file's front matter; anything else is ignored. */
export function frontMatter(text) {
  const source = String(text).replace(/\r\n/g, '\n');
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(source);
  if (!match) return { meta: {}, body: source };
  const meta = {};
  let list = null;
  const value = raw => { raw = raw.trim(); try { return raw.startsWith('"') ? JSON.parse(raw) : raw.replace(/^'(.*)'$/, '$1'); } catch { return raw.replace(/^["']|["']$/g, ''); } };
  for (const line of match[1].split('\n')) {
    const item = /^\s*-\s+(.+)$/.exec(line);
    if (item && list) { meta[list].push(value(item[1])); continue; }
    const pair = /^(\w+):\s*(.*)$/.exec(line);
    if (!pair) continue;
    list = null;
    const raw = pair[2].trim();
    if (!raw) { meta[pair[1]] = []; list = pair[1]; }
    else meta[pair[1]] = /^\[.*\]$/.test(raw) ? raw.slice(1, -1).split(',').map(value).filter(Boolean) : value(raw);
  }
  return { meta, body: source.slice(match[0].length) };
}

/** File patterns relative to the project: no absolute paths, no `..`, at most 12. */
export function cleanGlobs(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(/[,\n]/);
  const clean = list.map(item => String(item).trim().replaceAll('\\', '/').replace(/^\.\//, ''))
    .filter(item => item && item.length <= 200 && !/^\/|^[a-z]:/i.test(item) && !item.split('/').includes('..') && !/[`"]/.test(item));
  return [...new Set(clean)].slice(0, 12);
}

/** The guide with its scoped-rule list replaced (or removed when empty), placed before the tools list. */
export function replaceRules(guide, section) {
  const lines = String(guide).replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let skipping = false;
  for (const [index, line] of lines.entries()) {
    if (/^##\s/.test(line)) skipping = line.trim() === `## ${RULES_TITLE}` && lines.slice(index, index + 3).includes(RULES);
    if (!skipping) out.push(line);
  }
  let text = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!section) return text + '\n';
  const tools = text.indexOf(`\n## Atölye araçları\n${TOOLS}`);
  text = tools >= 0 ? `${text.slice(0, tools).trim()}\n\n${section}\n\n${text.slice(tools + 1)}` : `${text}\n\n${section}`;
  return text.trim() + '\n';
}

export class Brain {
  constructor(folder, { tools = [] } = {}) { this.folder = folder; this.tools = tools; }
  file(name) { return path.join(this.folder, name); }
  async state() { return JSON.parse(await read(this.file(STATE)) || '{}'); }
  async saveState(value) {
    await mkdir(path.join(this.folder, '.atolye'), { recursive: true });
    await writeFile(this.file(STATE), JSON.stringify(value, null, 2) + '\n');
  }
  async backup(name, text) {
    const folder = path.join(this.folder, '.atolye', 'yedek');
    await mkdir(folder, { recursive: true });
    // Backups stay on this computer; they never enter the project's Git history.
    await writeFile(path.join(folder, '.gitignore'), '*\n');
    let target = path.join(folder, `${path.basename(name, '.md')}-${stamp()}.md`);
    for (let n = 2; await stat(target).then(() => true, () => false); n++) target = path.join(folder, `${path.basename(name, '.md')}-${stamp()}-${n}.md`);
    await writeFile(target, text);
    return path.relative(this.folder, target).replaceAll('\\', '/');
  }
  async details() {
    const folder = path.join(this.folder, '.atolye', 'bilgi');
    const names = (await readdir(folder).catch(() => [])).filter(name => name.endsWith('.md')).sort();
    return Promise.all(names.map(async name => ({ file: `.atolye/bilgi/${name}`, tokens: tokens(await read(path.join(folder, name)) || '') })));
  }

  /** What every new chat in this folder loads, and how the guide could be split. */
  async status() {
    const [claude, agents, state] = await Promise.all([read(this.file(CLAUDE)), read(this.file(AGENTS)), this.state()]);
    const source = claude ?? agents ?? '';
    const parsed = parseGuide(source);
    return {
      folder: this.folder, managed: !!claude?.includes(MARKER) || !!agents?.includes(MARKER), updated: state.updated || null,
      claude: claude == null ? null : { tokens: tokens(claude), bytes: Buffer.byteLength(claude) },
      agents: agents == null ? null : { tokens: tokens(agents), bytes: Buffer.byteLength(agents), same: norm(agents) === norm(claude) },
      loads: tokens(source), heavy: tokens(source) > HEAVY, codexLimit: CODEX_LIMIT,
      preamble: { tokens: tokens(parsed.preamble) },
      sections: parsed.sections.map(section => ({
        title: section.title, tokens: section.tokens,
        units: section.units.map(unit => ({ kind: unit.kind, title: unit.title, tokens: unit.tokens, place: suggestPlace(section, unit), preview: summaryOf(unit.text).slice(0, 160) })),
      })),
      index: parsed.index, details: await this.details(), sync: (await this.sync({ dryRun: true })).action, rules: await this.rules(),
    };
  }

  /**
   * Rewrites the guide. `places[s][u]` is 'core' or 'file' for unit u of section s (missing
   * entries use the suggestion). Moved parts of a section go to one .atolye/bilgi/ file, which
   * a later split of the same section appends to.
   */
  async apply({ places = [], summaries = [] } = {}) {
    const [claude, agents, state] = await Promise.all([read(this.file(CLAUDE)), read(this.file(AGENTS)), this.state()]);
    const source = claude ?? agents;
    if (source == null) throw new Error(say('This project has no CLAUDE.md or AGENTS.md yet. Create the brain first.', 'Bu projede henüz CLAUDE.md veya AGENTS.md yok. Önce beyni oluşturun.'));
    const parsed = parseGuide(source);
    const backups = [];
    if (claude != null) backups.push(await this.backup(CLAUDE, claude));
    if (agents != null && norm(agents) !== norm(claude)) backups.push(await this.backup(AGENTS, agents));
    await mkdir(path.join(this.folder, '.atolye', 'bilgi'), { recursive: true });
    // Index entries we wrote before, keyed by section title, plus any lines we only know from the guide.
    const entries = [...(state.entries || [])];
    for (const line of parsed.index) if (!entries.some(entry => entry.file === line.file)) entries.push({ title: null, file: line.file, line: line.line });
    const taken = new Set([...entries.map(entry => entry.file), ...(await this.details()).map(item => item.file)]);
    const newFile = base => { let file = `.atolye/bilgi/${base}.md`; for (let n = 2; taken.has(file); n++) file = `.atolye/bilgi/${base}-${n}.md`; taken.add(file); return file; };
    const core = [], moved = [];
    for (const [s, section] of parsed.sections.entries()) {
      const placed = section.units.map((unit, u) => ({ ...unit, place: ['core', 'file'].includes(places[s]?.[u]) ? places[s][u] : suggestPlace(section, unit) }));
      const kept = placed.filter(unit => unit.place === 'core'), out = placed.filter(unit => unit.place === 'file');
      if (!out.length) { core.push(section.text); continue; }
      if (kept.length) core.push([section.heading, joinUnits(kept)].join('\n'));
      let entry = entries.find(item => item.title === section.title);
      const text = joinUnits(out);
      if (entry) {
        const previous = await read(path.join(this.folder, entry.file));
        await writeFile(path.join(this.folder, entry.file), previous == null ? `# ${section.title}\n\n${text}\n` : `${previous.replace(/\s+$/, '')}\n${out.every(unit => unit.kind === 'item') ? '' : '\n'}${text}\n`);
      } else {
        entry = { title: section.title, file: newFile(slugify(section.title)) };
        entries.push(entry);
        await writeFile(path.join(this.folder, entry.file), `# ${section.title}\n\n${text}\n`);
      }
      const custom = typeof summaries[s] === 'string' && summaries[s].trim();
      if (custom) Object.assign(entry, { summary: custom, auto: false });
      else if (!entry.summary || entry.auto !== false) {
        // Appending to a dated log keeps its line true: count the records in the whole file.
        const whole = await read(path.join(this.folder, entry.file)) || '';
        const records = whole.split('\n').filter(line => isItem(line) && DATED.test(line)).length;
        Object.assign(entry, { summary: entry.summary && /tarihli kayıt/.test(entry.summary) ? `${records} tarihli kayıt (en yenisi sonda)` : entry.summary || movedSummary(section, out), auto: true });
      }
      entry.summary = String(entry.summary).replace(/\s+/g, ' ').trim().slice(0, 220);
      moved.push(entry.file);
    }
    // A different AGENTS.md is kept for Codex as an on-demand detail file rather than lost.
    if (agents != null && claude != null && !agents.includes(MARKER) && norm(agents) !== norm(claude)) {
      const file = newFile('codex-notlari');
      await writeFile(path.join(this.folder, file), agents);
      entries.push({ title: 'Eski AGENTS.md', file, summary: 'Codex için yazılmış eski notlar' });
      moved.push(file);
    }
    const lines = await Promise.all(entries.map(async entry => {
      if (!entry.title) return { file: entry.file, line: entry.line };
      const size = tokens(await read(path.join(this.folder, entry.file)) || '');
      return { file: entry.file, line: `${entry.title}${entry.summary ? `: ${entry.summary}` : ''} (≈${size} token)` };
    }));
    const guide = composeGuide({ preamble: parsed.preamble, core, index: lines, tools: this.tools, rules: await this.rules() });
    await this.write(guide, { entries: entries.filter(entry => entry.title).map(({ title, file, summary, auto }) => ({ title, file, summary, auto })) });
    return { ...(await this.status()), backups, moved: [...new Set(moved)], before: tokens(source), after: tokens(guide) };
  }

  /** A first guide for a project that has none: short facts the user fills in. */
  async create({ name, description }) {
    if (await read(this.file(CLAUDE)) != null || await read(this.file(AGENTS)) != null) throw new Error(say('This project already has a guide.', 'Bu projede zaten bir rehber var.'));
    const guide = composeGuide({
      preamble: [`# ${name}`, '', `- **Tür:** ${description}`, '- **Hedef cihaz:** (doldurun; ör. Android telefon, düşük donanım)', '- **Dil:** Kullanıcıyla Türkçe konuş; oyun içi metinler Türkçe.'].join('\n'),
      core: ['## Kurallar\n- (Her işte geçerli kısa kurallar: mimari, isimlendirme, dokunulmayacak yerler.)'],
      index: [], tools: this.tools, rules: await this.rules(),
    });
    await this.write(guide);
    return this.status();
  }

  /** Rules that apply only to some files, kept in .atolye/kurallar/ with the globs they cover. */
  async rules() {
    const folder = this.file(RULE_FOLDER);
    const names = (await readdir(folder).catch(() => [])).filter(name => name.endsWith('.md')).sort();
    const list = await Promise.all(names.map(async name => {
      const text = await read(path.join(folder, name)) || '';
      const { meta, body } = frontMatter(text);
      return { slug: name.slice(0, -3), file: `.atolye/kurallar/${name}`, name: String(meta.ad || name.slice(0, -3)), globs: cleanGlobs(meta.kapsam), text: body.trim(), tokens: tokens(body) };
    }));
    return list.filter(rule => rule.globs.length);
  }

  /** Adds or replaces a rule, then rewrites Claude's copy and the guide's list for Codex. */
  async saveRule({ slug, name, globs, text }) {
    name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    globs = cleanGlobs(globs);
    text = String(text || '').replace(/\r\n/g, '\n').trim();
    if (!name) throw new Error(say('Give the rule a name.', 'Kurala bir ad verin.'));
    if (!globs.length) throw new Error(say('Write at least one file pattern, such as Assets/**/*.cs.', 'En az bir dosya kalıbı yazın, ör. Assets/**/*.cs.'));
    if (!text) throw new Error(say('Write the rule itself.', 'Kuralın kendisini yazın.'));
    if (text.length > 20000) throw new Error(say('Keep a rule under 20,000 characters.', 'Bir kuralı 20.000 karakterin altında tutun.'));
    if (slug && !/^[a-z0-9-]{1,60}$/.test(slug)) throw new Error(say('Unknown rule.', 'Bilinmeyen kural.'));
    if (!slug) {
      const existing = await this.rules(), base = slugify(name);
      slug = base; for (let n = 2; existing.some(rule => rule.slug === slug); n++) slug = `${base}-${n}`;
    }
    await mkdir(this.file(RULE_FOLDER), { recursive: true });
    const head = ['---', `ad: ${JSON.stringify(name)}`, 'kapsam:', ...globs.map(glob => `  - ${JSON.stringify(glob)}`), '---', ''].join('\n');
    await writeFile(path.join(this.file(RULE_FOLDER), `${slug}.md`), `${head}\n${text}\n`);
    return this.writeRules();
  }

  async deleteRule(slug) {
    if (!/^[a-z0-9-]{1,60}$/.test(String(slug))) throw new Error(say('Unknown rule.', 'Bilinmeyen kural.'));
    await rm(path.join(this.file(RULE_FOLDER), `${slug}.md`), { force: true });
    return this.writeRules();
  }

  /**
   * Writes .claude/rules/atolye-*.md (Claude loads one only when it reads or edits a matching
   * file) and the one-line-per-rule list Codex reads in the guide. Only files the Workshop
   * wrote are replaced; the user's own .claude/rules files are left alone.
   */
  async writeRules() {
    const rules = await this.rules();
    const folder = this.file(CLAUDE_RULES);
    for (const name of await readdir(folder).catch(() => [])) {
      if (!name.startsWith(MIRROR_PREFIX) || !name.endsWith('.md')) continue;
      if (!(await read(path.join(folder, name)) || '').includes(MIRROR_MARK)) continue;
      if (!rules.some(rule => `${MIRROR_PREFIX}${rule.slug}.md` === name)) await rm(path.join(folder, name), { force: true });
    }
    if (rules.length) await mkdir(folder, { recursive: true });
    for (const rule of rules) {
      const target = path.join(folder, `${MIRROR_PREFIX}${rule.slug}.md`);
      const text = ['---', 'paths:', ...rule.globs.map(glob => `  - ${JSON.stringify(glob)}`), '---', MIRROR_MARK, `<!-- Atölye bu dosyayı ${rule.file} dosyasından üretir; orayı düzenleyin. -->`, '', `# ${rule.name}`, '', rule.text, ''].join('\n');
      if (await read(target) !== text) await writeFile(target, text);
    }
    // Codex's list lives in the shared guide; a guide the Workshop does not manage is not rewritten.
    const [claude, agents] = await Promise.all([read(this.file(CLAUDE)), read(this.file(AGENTS))]);
    const source = claude ?? agents;
    let codex = 'unmanaged';
    if (source?.includes(MARKER) && (claude == null || agents == null || norm(claude) === norm(agents))) {
      const guide = replaceRules(source, rulesSection(rules));
      if (norm(guide) !== norm(source) || claude == null || agents == null) await this.write(guide);
      codex = 'listed';
    }
    return { rules, codex };
  }

  async write(guide, extra = {}) {
    await Promise.all([writeFile(this.file(CLAUDE), guide), writeFile(this.file(AGENTS), guide)]);
    await this.saveState({ ...(await this.state()), ...extra, hash: hash(guide), updated: localDay() });
  }

  /**
   * Keeps CLAUDE.md and AGENTS.md identical after an agent edits one of them. The file that
   * changed since the last copy wins; if both changed, nothing is overwritten unless `prefer`
   * names the file to keep (the other one is backed up first).
   */
  async sync({ dryRun = false, prefer = null } = {}) {
    const [claude, agents, state] = await Promise.all([read(this.file(CLAUDE)), read(this.file(AGENTS)), this.state()]);
    if (!claude?.includes(MARKER) && !agents?.includes(MARKER)) return { action: 'unmanaged' };
    if (claude != null && norm(claude) === norm(agents)) {
      if (!dryRun && state.hash !== hash(claude)) await this.saveState({ ...state, hash: hash(claude) });
      return { action: 'same' };
    }
    const claudeChanged = claude != null && hash(claude) !== state.hash;
    const agentsChanged = agents != null && hash(agents) !== state.hash;
    const winner = [CLAUDE, AGENTS].includes(prefer) ? prefer : claude == null ? AGENTS : agents == null ? CLAUDE : claudeChanged && !agentsChanged ? CLAUDE : agentsChanged && !claudeChanged ? AGENTS : null;
    if (!winner) return { action: 'conflict' };
    if (dryRun) return { action: winner === CLAUDE ? 'copy-to-agents' : 'copy-to-claude' };
    const text = winner === CLAUDE ? claude : agents;
    if (text == null) throw new Error(say('That file does not exist.', 'Bu dosya bulunamadı.'));
    const other = winner === CLAUDE ? agents : claude;
    // The other side is only replaced silently when it is the last copy we wrote ourselves.
    if (other != null && hash(other) !== state.hash) await this.backup(winner === CLAUDE ? AGENTS : CLAUDE, other);
    await this.write(text.includes(MARKER) ? text : `${MARKER}\n${text}`);
    return { action: winner === CLAUDE ? 'copied-to-agents' : 'copied-to-claude' };
  }
}

/** The managed project folder that contains `folder` (the folder itself or a parent), if any. */
export async function brainFolder(folder, roots) {
  const target = path.resolve(folder).toLowerCase();
  const matches = roots.map(item => path.resolve(item)).filter(item => target === item.toLowerCase() || target.startsWith(item.toLowerCase() + path.sep)).sort((a, b) => b.length - a.length);
  for (const root of matches) if (await stat(path.join(root, STATE)).then(() => true, () => false)) return root;
  return null;
}
