import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Journal, section } from '../journal.mjs';
import { Learning, PROFILE_FILE, proposalTarget } from '../learning.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const scratch = async () => { await mkdir(path.join(root, '.cache'), { recursive: true }); return mkdtemp(path.join(root, '.cache', 'journal-test-')); };
// Local noon, so the day is the same in every time zone the tests run in.
const at = (day, hour = 12) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d, hour).toISOString(); };

async function setup({ writer = null, profiler = null, ai = () => true } = {}) {
  const dir = await scratch();
  const repo = path.join(dir, 'repo'), state = path.join(dir, 'state'), game = path.join(dir, 'oyun');
  await mkdir(path.join(state, 'gui'), { recursive: true });
  await mkdir(game, { recursive: true });
  const sessions = [
    { id: 'a', name: 'Ağaç modeli', agent: 'claude', view: 'gui', cwd: game, createdAt: at('2026-10-27', 9), updatedAt: at('2026-10-28'), guiEffort: 'auto', runModel: 'claude-opus-5-5', netId: 'n1' },
    { id: 'b', name: 'Eski iş', agent: 'codex', view: 'terminal', cwd: repo, createdAt: at('2026-10-01'), updatedAt: at('2026-10-01'), firstPrompt: 'eski' },
  ];
  await writeFile(path.join(state, 'sessions.json'), JSON.stringify(sessions));
  await writeFile(path.join(state, 'gui', 'a.json'), JSON.stringify({ messages: [
    { at: at('2026-10-27', 9), role: 'user', text: 'Big farm gibi bir ağaç yap' },
    { at: at('2026-10-27', 10), role: 'assistant', blocks: [{ type: 'tool', name: 'Skill', input: { skill: 'codex-gorsel' } }, { type: 'tool', name: 'Bash' }] },
    { at: at('2026-10-28', 11), role: 'user', text: 'Biraz daha açık renk olsun' },
  ] }));
  await writeFile(path.join(state, 'issues.json'), JSON.stringify({ issues: [{ number: 7, title: 'Ağaç sprite denemesi', status: 'done', createdAt: at('2026-10-27'), completedAt: at('2026-10-28') }] }));
  const calls = [];
  const journal = await new Journal({
    repo, stateDir: state, checkMs: 0, now: () => new Date(at('2026-10-29', 15)), ai,
    projects: async () => [{ id: 'oyun', title: 'Örnek Oyun', path: game }],
    writer: writer && (text => { calls.push(['writer', text]); return writer(text); }),
    profiler: profiler && (text => { calls.push(['profiler', text]); return profiler(text); }),
  }).init();
  return { dir, repo, state, journal, calls };
}

test('a day\'s record lists the chats with what the user asked, and the to-do changes', async () => {
  const { journal } = await setup();
  const facts = await journal.facts('2026-10-27');
  assert.equal(facts.chats.length, 1, 'a chat untouched that day is left out');
  assert.deepEqual(facts.chats[0].asked, ['Big farm gibi bir ağaç yap']);
  assert.deepEqual(facts.chats[0].skills, ['codex-gorsel']);
  const record = journal.record(facts);
  assert.match(record, /\*\*Ağaç modeli\*\* · Claude · görsel · Örnek Oyun · claude-opus-5-5 · iş ağında · bugün açıldı · 1 mesaj/);
  assert.doesNotMatch(record, /düşünme auto/);
  assert.match(journal.record(await journal.facts('2026-10-28')), /Bitti: TOA-7 Ağaç sprite denemesi/);
});

test('finished days are written once with the AI summary; empty and current days are not', async () => {
  const { journal, calls, repo } = await setup({ writer: async () => '## Özet\n\n- Ağaç denendi.\n\n## Gözlemler\n\n- Referans görselle çalışıyor.' });
  const { written } = await journal.check();
  assert.deepEqual(written, ['2026-10-27', '2026-10-28']);
  const text = await readFile(path.join(repo, 'context', 'gunluk', '2026-10-28.md'), 'utf8');
  assert.match(text, /^# Çalışma günlüğü · 28 Ekim 2026/);
  assert.equal(section(text, 'Gözlemler'), '- Referans görselle çalışıyor.');
  assert.match(section(text, 'Kayıt'), /Biraz daha açık renk olsun/);
  assert.equal(calls.length, 2);
  assert.deepEqual((await journal.check()).written, [], 'nothing is written twice');
  assert.deepEqual((await journal.list()).map(item => item.line), ['Ağaç denendi.', 'Ağaç denendi.']);
  assert.match(await journal.digest(), /Referans görselle çalışıyor/);
  const today = await journal.read('2026-10-29');
  assert.equal(today.saved, false, 'today is put together without writing or AI');
  assert.equal(calls.length, 2);
});

test('with the AI switch off the journal keeps only the record', async () => {
  const { journal, calls } = await setup({ writer: async () => '## Özet\n\n- x', ai: () => false });
  await journal.check();
  assert.equal(calls.length, 0);
  assert.equal(section((await journal.read('2026-10-28')).text, 'Özet'), '');
});

test('the profile changes only through a Learning proposal the user applies', async () => {
  assert.equal(proposalTarget(PROFILE_FILE, { workshop: true }), PROFILE_FILE);
  assert.throws(() => proposalTarget(PROFILE_FILE), /yalnızca|only/, 'a project cannot propose the profile');
  const { journal, repo, state, calls } = await setup({
    writer: async () => '## Özet\n\n- İş.\n\n## Gözlemler\n\n- Görselle anlatıyor.',
    profiler: async () => '```markdown\n# Çalışma şeklim\n\n## İşi nasıl veriyor\n\n- Referans görselle anlatıyor.\n```',
  });
  await journal.check();
  assert.equal(calls.filter(([kind]) => kind === 'profiler').length, 0, 'two days are not enough yet');
  const result = await journal.proposeProfile({ force: true });
  assert.equal(result.id, 'calisma-sekli-2026-10-28');
  assert.match(calls.find(([kind]) => kind === 'profiler')[1], /Görselle anlatıyor/);
  assert.equal(await journal.proposeProfile({ force: true }), null, 'one proposal waits at a time');
  const learning = await new Learning({ repo, stateDir: state, scanMs: 0 }).init();
  const overview = await learning.overview();
  assert.equal(overview.proposals[0].kind, 'profile');
  assert.ok(overview.files.some(file => file.path === PROFILE_FILE && file.kind === 'profile'));
  assert.match(await readFile(path.join(repo, ...PROFILE_FILE.split('/')), 'utf8'), /Öğrenilenler panelinde/, 'only the starting text until applied');
  await learning.apply('workshop', result.id);
  assert.equal(await readFile(path.join(repo, ...PROFILE_FILE.split('/')), 'utf8'), '# Çalışma şeklim\n\n## İşi nasıl veriyor\n\n- Referans görselle anlatıyor.\n');
  assert.deepEqual((await readdir(path.join(repo, '.atolye', 'oneriler'))).filter(name => name.endsWith('.json')), []);
  assert.equal(await journal.proposeProfile({ force: true }), null, 'no new days since the last proposal');
});
