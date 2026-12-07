import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { say } from './util.mjs';

// The Engine Room (Motor Odası) of a game project: the rules and algorithms that run behind its
// games, written once in plain Turkish (workspace/<card folder>/motor-odasi/motor.json) and kept
// honest by the code itself. Every page view re-reads the game's source: a section whose source
// files changed since it was written says so, its examples are run through the game's own
// answer checker, settings tables are read from the live config modules, "kuralı bozma" warnings
// are collected from comments and each rule's history comes from git. No AI, no tokens.

export const ROOM_FILE = path.join('motor-odasi', 'motor.json');
const CODE = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs']);
const SKIPPED = new Set(['node_modules', 'android', 'ios', 'build', 'dist', '.expo', '.git']);
// "Do not break", "do not add back", "never change": the code's own warnings to the next editor.
const RED_LINE = /kural[ıi]\s+boz|kurallar?\s*\(\s*bozma\s*\)|asla\s+değiştirme|geri\s+ekleme|aynılaştırma/i;
const redKind = text => /geri\s+ekleme/i.test(text) && !/kural[ıi]\s+boz|\(\s*bozma/i.test(text) ? 'removed' : /asla\s+değiştirme/i.test(text) && !/kural[ıi]\s+boz/i.test(text) ? 'fixed' : 'keep';
const RELEASE = /YAYINDAN\s+ÖNCE|BEFORE\s+RELEASE/i;
export const ROOM_LIMITS = { files: 4000, history: 12, redLines: 80, questions: 40, block: 14 };

const slash = value => value.split(path.sep).join('/');
const sha1 = text => createHash('sha1').update(text).digest('hex');
// Git may check a file out with CRLF; a line-ending flip is not a change of the rule.
const fingerprint = text => sha1(text.replace(/\r\n/g, '\n')).slice(0, 16);
const exists = file => stat(file).then(info => info.isFile(), () => false);

const git = (folder, args) => new Promise(resolve => {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' };
  execFile('git', ['-c', 'core.quotepath=false', '-C', folder, ...args], { env, windowsHide: true, timeout: 15000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => resolve(error ? null : stdout));
});

/** Inside the project, or null — paths in motor.json are never trusted to stay put. */
function inside(root, rel) {
  const full = path.resolve(root, rel);
  const relative = path.relative(root, full);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? full : null;
}

// ─── Running the game's own code ───────────────────────────────────────────────────────────────
// The answer checkers and config tables are plain modules (import-free or relative imports only),
// so they can run in Node as they are. A file and everything it imports is copied to a temp folder
// as .mjs with its imports pointed at the copies; the name carries a content hash, so an edit in
// the game gives a new module on the next view and an unchanged one comes from Node's cache.

const IMPORT_RE = /((?:^|[\s;}])(?:import|export)\s[^'";]*?\bfrom\s*|(?:^|[\s;])import\s*\(?\s*)(['"])([^'"\n]+)\2/gm;
const stripComments = text => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/.*$/gm, '$1');

async function resolveImport(from, spec) {
  const base = path.resolve(path.dirname(from), spec);
  for (const candidate of [base, `${base}.js`, `${base}.mjs`, path.join(base, 'index.js')]) if (await exists(candidate)) return candidate;
  throw new Error(say(`Cannot find ${spec} imported by ${path.basename(from)}`, `${path.basename(from)} dosyasının içe aktardığı ${spec} bulunamadı`));
}

// require() of a picture or sound (Metro's asset import); with `assets` it becomes { __asset: path }.
const ASSET_REQUIRE = /\brequire\s*\(\s*(['"])(\.[^'"\n]+\.(?:png|jpe?g|webp|gif|svg|mp3|wav|ogg|m4a|mp4|ttf|otf))\1\s*\)/gi;

/** Imports a project module (and its relative imports) as Node ESM. `expose` names top-level
 * helpers that the module does not export, so the Engine Room can show which step decided.
 * `assets` lets catalogs that require() their pictures load: each one is replaced by its path. */
export async function loadModule(root, rel, { expose = [], assets = false } = {}) {
  const entry = inside(root, rel);
  if (!entry || !await exists(entry)) throw new Error(say(`Not found in the project: ${rel}`, `Projede bulunamadı: ${rel}`));
  const outDir = path.join(os.tmpdir(), 'atolye-motor', sha1(root).slice(0, 10));
  await mkdir(outDir, { recursive: true });
  const emitted = new Map();
  const emit = async (file, extra = []) => {
    if (emitted.has(file)) {
      const done = emitted.get(file);
      if (done === null) throw new Error(say(`Circular import at ${path.basename(file)}`, `${path.basename(file)} dosyasında döngüsel içe aktarma`));
      return done;
    }
    emitted.set(file, null);
    let text = await readFile(file, 'utf8');
    if (assets) text = text.replace(ASSET_REQUIRE, (_, quote, spec) => `(${JSON.stringify({ __asset: path.resolve(path.dirname(file), spec) })})`);
    if (/\brequire\s*\(/.test(stripComments(text))) throw new Error(say(`${path.basename(file)} loads pictures or packages with require(); it cannot run outside the app`, `${path.basename(file)} require() ile görsel/paket yüklüyor; uygulama dışında çalıştırılamaz`));
    const replacements = [];
    for (const match of text.matchAll(IMPORT_RE)) {
      const spec = match[3];
      if (!spec.startsWith('.')) throw new Error(say(`${path.basename(file)} imports ${spec}; only plain game code can run here`, `${path.basename(file)} ${spec} paketini kullanıyor; burada yalnız saf oyun kodu çalışır`));
      replacements.push({ spec, target: await emit(await resolveImport(file, spec)) });
    }
    for (const { spec, target } of replacements) text = text.replace(new RegExp(`(['"])${spec.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\1`), `'./${target}'`);
    for (const name of extra) {
      const declared = new RegExp(`^(?:const|let|var|function)\\s+${name}\\b`, 'm').test(text);
      if (declared) text += `\nexport { ${name} as __${name} };\n`;
    }
    const name = `${path.basename(file).replace(/\.[^.]+$/, '')}.${sha1(text).slice(0, 10)}.mjs`;
    const out = path.join(outDir, name);
    if (!await exists(out)) await writeFile(out, text);
    emitted.set(file, name);
    return name;
  };
  const name = await emit(entry, expose);
  globalThis.__DEV__ ??= false;
  return import(pathToFileURL(path.join(outDir, name)).href);
}

/** A config value as JSON: functions are sampled (`sample` inputs) or named, depth is capped. */
export function plainValue(value, sample, depth = 0) {
  if (typeof value === 'function') return sample?.length ? Object.fromEntries(sample.map(input => { try { return [String(input), plainValue(value(input), null, depth + 1)]; } catch { return [String(input), null]; } })) : { __fn: value.name || true };
  if (value instanceof Set) return [...value].slice(0, 400);
  if (value instanceof Map) return Object.fromEntries([...value].slice(0, 400));
  if (Array.isArray(value)) return depth > 5 ? '…' : value.slice(0, 400).map(item => plainValue(item, sample, depth + 1));
  if (value && typeof value === 'object') return depth > 5 ? '…' : Object.fromEntries(Object.entries(value).filter(([, item]) => typeof item !== 'symbol').map(([key, item]) => [key, plainValue(item, sample, depth + 1)]));
  return value ?? null;
}

// ─── Answer testers ──────────────────────────────────────────────────────────────────────────────
// A tester is declared in motor.json: the shared core (src/utils/answerMatch.js), an optional game
// layer with its own evaluate function, the typo threshold it uses, where the real-word shield and
// the question pool come from. The result always comes from the game's own function; the step
// list beside it is the same order replayed with the core's exported helpers.

async function loadTester(root, spec) {
  const core = await loadModule(root, spec.core, { expose: ['narrowVowelVariant'] });
  const game = spec.evaluate ? await loadModule(root, spec.evaluate.file) : null;
  let knownWords = null;
  if (spec.knownWords) {
    const words = (await loadModule(root, spec.knownWords.file))[spec.knownWords.export];
    knownWords = typeof words === 'function' ? words() : words;
    if (Array.isArray(knownWords)) knownWords = new Set(knownWords.map(core.normalize));
  }
  return { spec, core, evaluate: game?.[spec.evaluate.export] || null, knownWords };
}

/** Accepts or rejects an answer with the game's own code and lists the checks in order. */
export function runTester(tester, { input, question, voice = false }) {
  const { core, spec, knownWords } = tester;
  const fuzzy = !!voice;
  const answers = (question.answers || []).filter(Boolean);
  const letter = spec.letterRule && question.letter ? core.foldLetter(question.letter) : '';
  const threshold = core.TYPO_THRESHOLDS?.[spec.threshold] || core.TYPO_THRESHOLDS?.harfcemberi;
  let result; let spelling;
  if (tester.evaluate && spec.style === 'answer-accepts') {
    // Bul Bakalım: evaluateAnswer(input, { answer, accepts }, { fuzzy }) → { correct, tolerant }.
    const verdict = tester.evaluate(input, { answer: answers[0], accepts: answers.slice(1) }, { fuzzy });
    result = verdict?.correct ? 'correct' : 'wrong'; spelling = verdict?.correct && verdict.tolerant ? answers[0] : undefined;
  } else if (tester.evaluate) {
    // Harf Çemberi: evaluateAnswer(input, { letter, answers }, { fuzzy, knownWords }) → { result, spelling }.
    const verdict = tester.evaluate(input, question, { fuzzy, knownWords: knownWords || undefined });
    result = verdict?.result ?? null; spelling = verdict?.spelling;
  } else {
    const match = core.matchAccepted(core.normalize(input), answers.map(core.normalize), { letter, fuzzy, knownWords: knownWords || undefined, typoThreshold: threshold });
    result = match ? 'correct' : 'wrong'; spelling = match?.tolerant ? answers[match.index] : undefined;
  }
  return { result, spelling: spelling || null, normalized: core.normalize(input), steps: explain(tester, { input, question, fuzzy, letter, threshold, answers }) };
}

function explain({ core, knownWords }, { input, question, fuzzy, letter, threshold, answers }) {
  const norm = core.normalize(input);
  const targets = answers.map(core.normalize);
  const steps = [];
  const step = (id, state, extra = {}) => steps.push({ id, state, ...extra });
  if (!norm) { step('empty', 'stop'); return steps; }
  if (letter && question.specialContains) {
    const hit = norm.includes(letter) || (fuzzy && core.phoneticKey(norm).includes(core.phoneticKey(letter)));
    step('contains', hit ? 'hit' : 'miss', { letter });
    return steps;
  }
  if (!targets.length) { step('freeLetter', letter && norm.startsWith(letter) ? 'hit' : 'miss', { letter }); return steps; }
  const startsOk = !letter || norm.startsWith(letter);
  const known = !!knownWords?.has(norm);
  const found = predicate => { const index = targets.findIndex(target => !!target && predicate(target)); return index >= 0 ? answers[index] : null; };
  if (letter) step('startLetter', startsOk ? 'hit' : 'miss', { letter });
  const exact = startsOk && targets.includes(norm) ? answers[targets.indexOf(norm)] : null;
  step('exact', exact ? 'hit' : 'miss', { answer: exact });
  if (exact) return steps;
  const narrow = core.__narrowVowelVariant ? found(target => core.__narrowVowelVariant(norm, target)) : null;
  step('narrow', narrow ? 'hit' : core.__narrowVowelVariant ? 'miss' : 'unknown', { answer: narrow });
  if (narrow) return steps;
  const verb = found(target => core.verbVariants(target).includes(norm));
  step('verb', verb ? 'hit' : 'miss', { answer: verb });
  if (verb) return steps;
  const typoTarget = found(target => core.isTypoOf(norm, target, threshold));
  const shortest = Math.min(...targets.map(target => target.length));
  const typo = startsOk && !known ? typoTarget : null;
  step('typo', typo ? 'hit' : !startsOk ? 'skip' : known && typoTarget ? 'blocked' : 'miss', { answer: typo || (known ? typoTarget : null), allowance: threshold ? threshold(targets[0]?.length || shortest) : null, known });
  if (typo) return steps;
  if (!fuzzy) { step('voiceOnly', 'skip'); return steps; }
  const phonetic = found(target => core.voiceMatchKind(norm, target) === 'phonetic');
  step('phonetic', phonetic ? 'hit' : 'miss', { answer: phonetic });
  if (phonetic) return steps;
  const editTarget = found(target => core.voiceEditAccepts(norm, target));
  const edit = found(target => core.voiceEditAccepts(norm, target) && (target.length <= core.SHORT_VOICE_MAX || !known));
  step('voiceEdit', edit ? 'hit' : editTarget ? 'blocked' : 'miss', { answer: edit || editTarget, known });
  return steps;
}

/** Questions from a tester's pool for the picker: by letter, answer or question text. */
function questionPool(module, spec) {
  const raw = module[spec.export];
  const list = typeof raw === 'function' ? raw() : raw;
  // Pools are keyed by letter (Harf Çemberi) or by word length (Bul Bakalım); the key is kept.
  const flat = Array.isArray(list) ? list.map(item => [null, item]) : list && typeof list === 'object' ? Object.entries(list).flatMap(([key, items]) => [].concat(items).map(item => [key, item])) : [];
  return flat.filter(([, item]) => item && typeof item === 'object').map(([key, item], index) => ({
    id: String(item.id ?? index),
    letter: item.letter ?? (key && !/^\d+$/.test(key) ? key : null),
    length: key && /^\d+$/.test(key) ? Number(key) : null,
    question: String(item.question ?? item.q ?? item.text ?? ''),
    answers: [...[].concat(item.answers ?? item.answer ?? []), ...[].concat(item.accepts ?? [])].filter(answer => typeof answer === 'string' && answer.trim()),
    specialContains: !!item.specialContains,
  }));
}

// ─── Comments, history, freshness ────────────────────────────────────────────────────────────────

async function codeFiles(root) {
  const out = [];
  const walk = async (dir, depth) => {
    if (depth > 10 || out.length >= ROOM_LIMITS.files) return;
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (entry.name.startsWith('.') || SKIPPED.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full, depth + 1);
      else if (CODE.has(path.extname(entry.name))) out.push(full);
    }
  };
  for (const top of ['src', 'scripts']) await walk(path.join(root, top), 0);
  for (const file of ['App.js', 'App.tsx']) if (await exists(path.join(root, file))) out.push(path.join(root, file));
  return out;
}

/** The comment block around a line: the run of comment lines it belongs to, markers removed. */
export function commentBlock(lines, at) {
  const isComment = line => /^\s*(\/\/|\/\*|\*)/.test(line) || /\/\/|\/\*/.test(line);
  const pure = line => /^\s*(\/\/|\/\*|\*)/.test(line);
  let start = at; let end = at;
  while (start > 0 && pure(lines[start - 1]) && at - start < ROOM_LIMITS.block) start--;
  while (end < lines.length - 1 && pure(lines[end + 1]) && end - at < ROOM_LIMITS.block) end++;
  if (!isComment(lines[at])) return null;
  const text = lines.slice(start, end + 1).map(line => line.replace(/^.*?(\/\/+|\/\*+|^\s*\*+\/?)\s?/, '').replace(/\*\/\s*$/, '').trimEnd()).join('\n').trim();
  return { start: start + 1, end: end + 1, text };
}

/** Every "kuralı bozma" warning in the code, with the plain words motor.json gives it. */
export async function redLines(root, notes = []) {
  const out = [];
  for (const file of await codeFiles(root)) {
    const text = await readFile(file, 'utf8').catch(() => '');
    if (!RED_LINE.test(text)) continue;
    const lines = text.split(/\r?\n/);
    const rel = slash(path.relative(root, file));
    let lastEnd = 0;
    lines.forEach((line, index) => {
      if (!RED_LINE.test(line) || index + 1 <= lastEnd || out.length >= ROOM_LIMITS.redLines) return;
      const block = commentBlock(lines, index);
      if (!block) return;
      lastEnd = block.end;
      // Game code belongs to its game, shared helpers (src/utils) to the shared group, the rest to the
      // platform; a note in motor.json may say otherwise (`game`).
      const note = notes.find(item => item.file === rel && (!item.match || block.text.includes(item.match)));
      const game = note?.game || /^src\/games\/([^/]+)\//.exec(rel)?.[1] || (rel.startsWith('src/utils/') ? 'ortak' : 'platform');
      out.push({ file: rel, line: index + 1, game, kind: redKind(block.text), text: block.text, title: note?.title || null, plain: note?.plain || null });
    });
  }
  return out;
}

/** Switches a comment says to turn off before release ("YAYINDAN ÖNCE false"), with their value now. */
export async function releaseFlags(root) {
  const out = [];
  for (const file of await codeFiles(root)) {
    const text = await readFile(file, 'utf8').catch(() => '');
    if (!RELEASE.test(text)) continue;
    const lines = text.split(/\r?\n/);
    const rel = slash(path.relative(root, file));
    lines.forEach((line, index) => {
      if (!RELEASE.test(line) || !/(\/\/|\/\*|^\s*\*)/.test(line)) return;
      // The switch is the first declaration at or after the comment.
      for (let at = index; at < Math.min(lines.length, index + 12); at++) {
        const match = /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(true|false|['"][^'"]*['"]|-?\d+(?:\.\d+)?)/.exec(lines[at]);
        if (!match) continue;
        const want = /YAYINDAN\s+ÖNCE\s+(true|false)/i.exec(lines.slice(index, at + 1).join(' '))?.[1]?.toLowerCase() || 'false';
        const block = commentBlock(lines, index);
        if (!out.some(flag => flag.file === rel && flag.name === match[1])) out.push({ file: rel, line: at + 1, name: match[1], value: match[2], want, ready: match[2] === want, text: block?.text || line.trim() });
        break;
      }
    });
  }
  return out;
}

const LOG_FORMAT = '%h%x1f%ad%x1f%s%x1f%b%x1e';
const parseLog = text => (text || '').split('\x1e').map(entry => entry.trim()).filter(Boolean).map(entry => {
  const [hash, date, subject, body = ''] = entry.split('\x1f');
  return { hash, date, subject, body: body.trim().slice(0, 600) };
});

/** Commits that touched these files, newest first (empty when the project has no git). */
async function historyOf(root, files) {
  if (!files.length) return [];
  return parseLog(await git(root, ['log', `-n${ROOM_LIMITS.history}`, '--date=short', `--format=${LOG_FORMAT}`, '--', ...files]));
}

async function fileState(root, rel, stamp) {
  const full = inside(root, rel);
  const text = full ? await readFile(full, 'utf8').catch(() => null) : null;
  if (text === null) return { file: rel, state: 'missing' };
  const now = fingerprint(text);
  return { file: rel, state: !stamp ? 'unstamped' : now === stamp ? 'same' : 'changed' };
}

// ─── The room ────────────────────────────────────────────────────────────────────────────────────

export async function readRoomFile(folder) {
  const file = path.join(folder, ROOM_FILE);
  const text = await readFile(file, 'utf8').catch(() => null);
  if (text === null) return null;
  try { return { file, room: JSON.parse(text) }; } catch (error) { throw new Error(say(`motor.json is not valid JSON: ${error.message}`, `motor.json bozuk: ${error.message}`)); }
}

/** Everything the page shows, checked against the code as it is now. */
export async function buildRoom(root, room) {
  const testers = {};
  const testerErrors = {};
  for (const [id, spec] of Object.entries(room.testers || {})) {
    try { testers[id] = await loadTester(root, spec); } catch (error) { testerErrors[id] = error.message; }
  }
  const runExample = example => {
    const tester = testers[example.tester];
    if (!tester) return { ...example, ok: null, error: testerErrors[example.tester] || say('No such tester', 'Böyle bir deneme yok') };
    try {
      const got = runTester(tester, { input: example.input, voice: example.voice, question: { letter: example.letter, answers: example.answers, specialContains: example.specialContains } });
      return { ...example, got: got.result, spelling: got.spelling, decided: got.steps.findLast(step => step.state === 'hit')?.id || null, ok: got.result === example.expect };
    } catch (error) { return { ...example, ok: null, error: error.message }; }
  };
  const head = (await git(root, ['rev-parse', '--short', 'HEAD']))?.trim() || null;
  const dirty = new Set(((await git(root, ['status', '--porcelain', '--', 'src', 'scripts'])) || '').split('\n').filter(Boolean).map(line => line.slice(3).trim().replace(/^"|"$/g, '')));
  const sections = [];
  for (const section of room.sections || []) {
    const sources = Object.keys(section.sources || {});
    const files = await Promise.all(sources.map(rel => fileState(root, rel, section.sources[rel])));
    const changed = files.filter(file => file.state === 'changed' || file.state === 'missing').map(file => file.file);
    const since = changed.length && room.basedOn ? parseLog(await git(root, ['log', '--date=short', `--format=${LOG_FORMAT}`, `${room.basedOn}..HEAD`, '--', ...changed])) : [];
    sections.push({
      ...section,
      examples: (section.examples || []).map(runExample),
      rules: (section.rules || []).map(rule => ({ ...rule, examples: (rule.examples || []).map(runExample) })),
      files,
      stale: changed.length > 0,
      changedSince: since,
      uncommitted: changed.filter(file => dirty.has(file)),
      history: await historyOf(root, sources),
    });
  }
  const settings = [];
  for (const entry of room.settings || []) {
    try {
      const module = await loadModule(root, entry.file);
      if (!(entry.export in module)) throw new Error(say(`${entry.export} is no longer exported`, `${entry.export} artık dışa aktarılmıyor`));
      settings.push({ ...entry, value: plainValue(module[entry.export], entry.sample) });
    } catch (error) { settings.push({ ...entry, value: null, error: error.message }); }
  }
  return {
    available: true,
    written: room.written || null,
    basedOn: room.basedOn || null,
    head,
    games: room.games || {},
    sections,
    settings,
    findings: room.findings || [],
    redLines: await redLines(root, room.redLines || []),
    releaseFlags: await releaseFlags(root),
    testers: Object.fromEntries(Object.entries(room.testers || {}).map(([id, spec]) => [id, { title: spec.title || id, game: spec.game || null, letterRule: !!spec.letterRule, error: testerErrors[id] || null }])),
  };
}

export class EngineRoom {
  constructor({ projects, repo }) { Object.assign(this, { projects, repo }); }

  async context(projectId) {
    const entity = await this.projects.card(projectId);
    const folder = path.join(this.repo, 'workspace', entity.folder);
    return { entity, root: path.resolve(entity.project.path), folder, loaded: await readRoomFile(folder) };
  }

  async get(projectId, { summary = false } = {}) {
    const { root, loaded } = await this.context(projectId);
    if (!loaded) return { available: false };
    if (summary) return { available: true, sections: loaded.room.sections?.length || 0 };
    return buildRoom(root, loaded.room);
  }

  async tester(projectId, id) {
    const { root, loaded } = await this.context(projectId);
    const spec = loaded?.room.testers?.[id];
    if (!spec) throw Object.assign(new Error(say('No such answer tester', 'Böyle bir cevap denemesi yok')), { status: 404 });
    return { root, spec, tester: await loadTester(root, spec) };
  }

  async tryAnswer(projectId, { tester: id, input, voice, question }) {
    if (typeof input !== 'string' || !question || typeof question !== 'object') throw Object.assign(new Error(say('An answer and a question are needed', 'Bir cevap ve bir soru gerekli')), { status: 400 });
    const { tester } = await this.tester(projectId, id);
    const clean = { letter: typeof question.letter === 'string' ? question.letter.slice(0, 3) : undefined, answers: Array.isArray(question.answers) ? question.answers.filter(answer => typeof answer === 'string').slice(0, 30) : [], specialContains: question.specialContains === true };
    return runTester(tester, { input: input.slice(0, 80), voice: voice === true, question: clean });
  }

  async questions(projectId, id, query = '') {
    const { root, spec } = await this.tester(projectId, id);
    if (!spec.questions) return { questions: [], total: 0 };
    const all = questionPool(await loadModule(root, spec.questions.file), spec.questions);
    const fold = value => value.toLocaleLowerCase('tr');
    const q = fold(String(query).trim());
    const hits = !q ? all : q.length === 1
      ? all.filter(item => item.letter && fold(item.letter) === q)
      : all.filter(item => fold(item.question).includes(q) || item.answers.some(answer => fold(answer).includes(q)));
    return { questions: hits.slice(0, ROOM_LIMITS.questions), total: hits.length, pool: all.length };
  }

  /** Marks every section as written against the code as it is now (after a human read it). */
  async stamp(projectId, sectionId = null) {
    const { root, loaded } = await this.context(projectId);
    if (!loaded) throw Object.assign(new Error(say('This project has no Engine Room yet', 'Bu projenin henüz Motor Odası yok')), { status: 404 });
    const { room, file } = loaded;
    for (const section of room.sections || []) {
      if (sectionId && section.id !== sectionId) continue;
      for (const rel of Object.keys(section.sources || {})) {
        const full = inside(root, rel);
        const text = full ? await readFile(full, 'utf8').catch(() => null) : null;
        section.sources[rel] = text === null ? null : fingerprint(text);
      }
    }
    if (!sectionId) { room.basedOn = (await git(root, ['rev-parse', '--short', 'HEAD']))?.trim() || room.basedOn || null; room.stamped = new Date().toISOString().slice(0, 10); }
    await writeFile(file, `${JSON.stringify(room, null, 2)}\n`);
    return this.get(projectId);
  }
}
