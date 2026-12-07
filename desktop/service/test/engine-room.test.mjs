import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EngineRoom, buildRoom, commentBlock, loadModule, plainValue, redLines, releaseFlags } from '../engine-room.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** A tiny game project: a shared answer checker with a game layer, a config, warnings and a pool. */
async function project() {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const dir = await mkdtemp(path.join(root, '.cache', 'engine-test-'));
  const files = {
    'src/utils/answerMatch.js': [
      "export const normalize = s => String(s || '').toUpperCase().replace(/\\s/g, '');",
      'export const foldLetter = l => normalize(l);',
      'export const phoneticKey = s => s.replace(/G/g, "K");',
      'export const TYPO_THRESHOLDS = { harfcemberi: len => (len <= 4 ? 0 : 1) };',
      'export const SHORT_VOICE_MAX = 4;',
      'const narrowVowelVariant = (a, b) => a.replace(/I/g, "") === b.replace(/I/g, "") && a !== b;',
      'export const verbVariants = () => [];',
      'export const isTypoOf = (a, b, thr) => thr(b.length) > 0 && a.length === b.length && [...a].filter((ch, i) => ch !== b[i]).length === 1;',
      'export const voiceMatchKind = (a, b) => (phoneticKey(a) === phoneticKey(b) ? "phonetic" : null);',
      'export const voiceEditAccepts = () => false;',
      'export const matchAccepted = (n, list, o = {}) => {',
      '  const ok = !o.letter || n.startsWith(o.letter);',
      '  let i = ok ? list.indexOf(n) : -1; if (i >= 0) return { index: i, tolerant: false };',
      '  i = list.findIndex(t => narrowVowelVariant(n, t)); if (i >= 0) return { index: i, tolerant: true };',
      '  if (ok && !(o.knownWords && o.knownWords.has(n))) { i = list.findIndex(t => isTypoOf(n, t, o.typoThreshold)); if (i >= 0) return { index: i, tolerant: true }; }',
      '  if (o.fuzzy) { i = list.findIndex(t => voiceMatchKind(n, t) === "phonetic"); if (i >= 0) return { index: i, tolerant: true }; }',
      '  return null;',
      '};',
    ].join('\n'),
    'src/games/kelime/utils/answerMatch.js': [
      "import { normalize, foldLetter, matchAccepted, TYPO_THRESHOLDS } from '../../../utils/answerMatch.js';",
      'export const evaluateAnswer = (input, q, opts = {}) => {',
      '  const m = matchAccepted(normalize(input), q.answers.map(normalize), { letter: foldLetter(q.letter), fuzzy: opts.fuzzy, knownWords: opts.knownWords, typoThreshold: TYPO_THRESHOLDS.harfcemberi });',
      "  return m ? { result: 'correct', spelling: m.tolerant ? q.answers[m.index] : undefined } : { result: 'wrong' };",
      '};',
    ].join('\n'),
    'src/games/kelime/utils/knownWords.js': "export const KNOWN_WORDS = new Set(['HILAL']);\n",
    'src/games/kelime/data/pool.js': "export const POOL = { H: [{ question: 'Dinen serbest olan?', answers: ['Helal'] }], K: [{ question: 'Kanatlı kümes hayvanı?', answers: ['Kaz'] }] };\n",
    'src/games/kelime/config/gameConfig.js': [
      '// Hız ve sıklık iki ayrı kol (kuralı bozma): tek sayıda birleştirme.',
      "export const LEVELS = [{ id: 'easy', label: 'Kolay', value: 0.5 }, { id: 'hard', label: 'Zor', value: 1 }];",
      'export const TIME = 60;',
    ].join('\n'),
    'src/games/kelime/pages/Game.js': "import { View } from 'react-native';\nexport default function Game() { return View; }\n",
    'src/platform/unlock.js': [
      '// GEÇİCİ TEST ANAHTARI: her şey açık.',
      '// YAYINDAN ÖNCE `false` YAP.',
      'export const UNLOCK_ALL = true;',
      '// Bu ise kapalı. YAYINDAN ÖNCE false.',
      'export const SHOW_ALL = false;',
    ].join('\n'),
  };
  for (const [rel, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), text);
  }
  return dir;
}

const testers = {
  kelime: {
    title: 'Kelime', game: 'kelime', core: 'src/utils/answerMatch.js', letterRule: true, threshold: 'harfcemberi',
    evaluate: { file: 'src/games/kelime/utils/answerMatch.js', export: 'evaluateAnswer' },
    knownWords: { file: 'src/games/kelime/utils/knownWords.js', export: 'KNOWN_WORDS' },
    questions: { file: 'src/games/kelime/data/pool.js', export: 'POOL' },
  },
};

test('runs the game code, exposes private helpers and refuses app-only modules', async () => {
  const dir = await project();
  try {
    const core = await loadModule(dir, 'src/utils/answerMatch.js', { expose: ['narrowVowelVariant'] });
    assert.equal(core.__narrowVowelVariant('TIREN', 'TREN'), true);
    const game = await loadModule(dir, 'src/games/kelime/utils/answerMatch.js');
    assert.equal(game.evaluateAnswer('helal', { letter: 'H', answers: ['Helal'] }).result, 'correct');
    await assert.rejects(loadModule(dir, 'src/games/kelime/pages/Game.js'), /react-native/);
    await assert.rejects(loadModule(dir, '../outside.js'), /Projede bulunamadı|Not found/);
    // An edited file is a new module, not Node's cached copy.
    await writeFile(path.join(dir, 'src/games/kelime/config/gameConfig.js'), 'export const TIME = 90;\n');
    assert.equal((await loadModule(dir, 'src/games/kelime/config/gameConfig.js')).TIME, 90);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('plain values sample functions and keep data', () => {
  assert.deepEqual(plainValue({ a: len => len * 2 }, [1, 2]), { a: { 1: 2, 2: 4 } });
  assert.deepEqual(plainValue(new Set(['X'])), ['X']);
  assert.deepEqual(plainValue(function named() {}), { __fn: 'named' });
});

test('red lines and release switches come from comments', async () => {
  const dir = await project();
  try {
    const lines = await redLines(dir, [{ file: 'src/games/kelime/config/gameConfig.js', title: 'İki kol', plain: 'Ayrı kalmalı.' }]);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].game, 'kelime');
    assert.equal(lines[0].plain, 'Ayrı kalmalı.');
    const flags = await releaseFlags(dir);
    assert.deepEqual(flags.map(flag => [flag.name, flag.value, flag.ready]), [['UNLOCK_ALL', 'true', false], ['SHOW_ALL', 'false', true]]);
    assert.equal(commentBlock(['// a', '// b', 'const x = 1;'], 1).text, 'a\nb');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a room checks examples, settings and freshness against the code', async () => {
  const dir = await project();
  try {
    const room = {
      testers,
      games: { kelime: { title: 'Kelime', short: 'K', color: '#123456', emoji: '🔤' } },
      sections: [{
        id: 'cevap', game: 'kelime', tab: 'rules', emoji: '✅', title: 'Cevap', lead: '',
        rules: [{ title: 'Kalkan', text: '', examples: [
          { tester: 'kelime', letter: 'H', answers: ['Helal'], input: 'hilal', expect: 'wrong' },
          { tester: 'kelime', letter: 'H', answers: ['Helal'], input: 'helan', expect: 'correct' },
          { tester: 'kelime', letter: 'K', answers: ['Kaz'], input: 'gaz', voice: true, expect: 'correct' },
          { tester: 'kelime', letter: 'K', answers: ['Kaz'], input: 'gaz', expect: 'correct' },
        ] }],
        sources: { 'src/utils/answerMatch.js': 'deadbeefdeadbeef' },
      }],
      settings: [{ id: 'levels', game: 'kelime', title: 'Seviyeler', file: 'src/games/kelime/config/gameConfig.js', export: 'LEVELS' }, { id: 'gone', game: 'kelime', title: 'Yok', file: 'src/games/kelime/config/gameConfig.js', export: 'MISSING' }],
    };
    const built = await buildRoom(dir, room);
    const examples = built.sections[0].rules[0].examples;
    assert.deepEqual(examples.map(example => example.ok), [true, true, true, false]);
    assert.equal(examples[0].got, 'wrong');
    assert.equal(examples[1].spelling, 'Helal');
    assert.equal(built.sections[0].stale, true);
    assert.deepEqual(built.settings[0].value.map(level => level.label), ['Kolay', 'Zor']);
    assert.match(built.settings[1].error, /MISSING/);
    assert.equal(built.releaseFlags.length, 2);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('the service: try an answer with steps, search questions, stamp freshness', async () => {
  const dir = await project();
  const repo = await mkdtemp(path.join(root, '.cache', 'engine-repo-'));
  try {
    const folder = path.join(repo, 'workspace', 'projeler', 'kelime', 'motor-odasi');
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, 'motor.json'), JSON.stringify({ testers, games: {}, sections: [{ id: 's', game: 'kelime', tab: 'rules', emoji: '', title: '', lead: '', rules: [], sources: { 'src/utils/answerMatch.js': null } }] }));
    const projects = { card: async () => ({ folder: 'projeler/kelime', project: { path: dir } }) };
    const engine = new EngineRoom({ projects, repo });
    assert.deepEqual(await engine.get('proje-kelime', { summary: true }), { available: true, sections: 1 });

    const tried = await engine.tryAnswer('proje-kelime', { tester: 'kelime', input: 'hilal', question: { letter: 'H', answers: ['Helal'] } });
    assert.equal(tried.result, 'wrong');
    assert.equal(tried.steps.find(step => step.id === 'typo').state, 'blocked');
    const voiced = await engine.tryAnswer('proje-kelime', { tester: 'kelime', input: 'gaz', voice: true, question: { letter: 'K', answers: ['Kaz'] } });
    assert.equal(voiced.result, 'correct');
    assert.equal(voiced.steps.at(-1).id, 'phonetic');
    await assert.rejects(engine.tryAnswer('proje-kelime', { tester: 'yok', input: 'a', question: {} }), /deneme/);

    const byLetter = await engine.questions('proje-kelime', 'kelime', 'k');
    assert.deepEqual(byLetter.questions.map(item => [item.letter, item.answers[0]]), [['K', 'Kaz']]);
    assert.equal((await engine.questions('proje-kelime', 'kelime', 'serbest')).total, 1);

    assert.equal((await engine.get('proje-kelime')).sections[0].files[0].state, 'unstamped');
    const stamped = await engine.stamp('proje-kelime');
    assert.equal(stamped.sections[0].stale, false);
    assert.match(JSON.parse(await readFile(path.join(folder, 'motor.json'), 'utf8')).sections[0].sources['src/utils/answerMatch.js'], /^[0-9a-f]{16}$/);
    await writeFile(path.join(dir, 'src/utils/answerMatch.js'), (await readFile(path.join(dir, 'src/utils/answerMatch.js'), 'utf8')) + '\n// değişti\n');
    assert.equal((await engine.get('proje-kelime')).sections[0].stale, true);
    // A line-ending flip alone is not a change.
    await engine.stamp('proje-kelime');
    const text = await readFile(path.join(dir, 'src/utils/answerMatch.js'), 'utf8');
    await writeFile(path.join(dir, 'src/utils/answerMatch.js'), text.replace(/\n/g, '\r\n'));
    assert.equal((await engine.get('proje-kelime')).sections[0].stale, false);

    const empty = new EngineRoom({ projects: { card: async () => ({ folder: 'projeler/yok', project: { path: dir } }) }, repo });
    assert.deepEqual(await empty.get('proje-yok'), { available: false });
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(repo, { recursive: true, force: true });
  }
});
