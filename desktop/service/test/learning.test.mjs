import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Learning, applyEdits, hashText, lineDiff, proposalTarget, rebase, resolveTarget, normalizeProposal } from '../learning.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const scratch = async () => { await mkdir(path.join(root, '.cache'), { recursive: true }); return mkdtemp(path.join(root, '.cache', 'learning-test-')); };
const SKILL = '---\nname: plan\ndescription: Plan work.\n---\n\n# Plan\n\n## Placing things\nScreenshot what players see.\n';

async function setup() {
  const dir = await scratch();
  const repo = path.join(dir, 'repo'), project = path.join(dir, 'game'), state = path.join(dir, 'state');
  await mkdir(path.join(repo, '.agents', 'skills', 'plan'), { recursive: true });
  await mkdir(path.join(repo, '.claude', 'skills', 'plan'), { recursive: true });
  await writeFile(path.join(repo, '.agents', 'skills', 'plan', 'SKILL.md'), SKILL);
  await writeFile(path.join(repo, '.claude', 'skills', 'plan', 'SKILL.md'), SKILL);
  await mkdir(path.join(project, '.atolye', 'bilgi'), { recursive: true });
  await writeFile(path.join(project, '.atolye', 'bilgi', 'mimari.md'), '# Mimari\r\n\r\n- Sahne: Ana.\r\n');
  const learning = await new Learning({ repo, stateDir: state, projects: async () => [{ id: 'game-1', title: 'Oyun', path: project }], scanMs: 0 }).init();
  const propose = (where, name, value) => mkdir(path.join(where, '.atolye', 'oneriler'), { recursive: true }).then(() => writeFile(path.join(where, '.atolye', 'oneriler', `${name}.json`), JSON.stringify(value)));
  return { dir, repo, project, state, learning, propose };
}

test('a proposal may only name the shared skills or the Brain files, never a path that leaves its root', () => {
  assert.equal(proposalTarget('.agents/skills/plan/SKILL.md', { workshop: true }), '.agents/skills/plan/SKILL.md');
  assert.equal(proposalTarget('.claude\\skills\\plan\\SKILL.md', { workshop: true }), '.agents/skills/plan/SKILL.md', 'the Claude copy maps to its source');
  assert.equal(proposalTarget('./.atolye/bilgi/mimari.md'), '.atolye/bilgi/mimari.md');
  assert.equal(proposalTarget('.agents/skills/plan/references/notes.md', { workshop: true }), '.agents/skills/plan/references/notes.md');
  for (const bad of ['../x.md', '.atolye/bilgi/../../x.md', '/etc/x.md', 'C:/Windows/x.md', 'c:\\x.md', '.atolye//bilgi/x.md', '.atolye/bilgi/x.json', '.atolye/yedek/x.md', 'src/App.tsx', '.agents/skills/plan/scripts/run.md', '', null])
    assert.throws(() => proposalTarget(bad, { workshop: true }), /izin verilen|yalnızca|outside|only/, String(bad));
  assert.throws(() => proposalTarget('.agents/skills/plan/SKILL.md'), /yalnızca|only/, 'a project cannot touch the shared skills');
});

test('anchored edits land whole or not at all, and a protected region stays put', () => {
  const text = 'a\nb\n<!-- SLOW_UPDATE -->\nkeep\n<!-- SLOW_UPDATE -->\nc\n';
  const result = applyEdits(text, [{ op: 'replace', anchor: 'b', text: 'B' }, { op: 'delete', anchor: 'keep' }, { op: 'insert_after', anchor: '', text: 'x' }, { op: 'append', text: 'z' }]);
  assert.equal(result.applied.length, 2);
  assert.deepEqual(result.rejected.map(item => item.reason), ['cannot delete inside a protected region', 'insert_after needs an anchor']);
  assert.match(result.text, /^a\nB\n/);
  assert.match(result.text, /keep/);
  assert.match(result.text, /c\nz\n$/);
});

test('a whole-text proposal lands only on its own text; its edits are replayed on a changed file or it is refused', () => {
  const base = 'one\ntwo\nthree\n';
  const edits = [{ op: 'replace', anchor: 'two', text: 'TWO' }];
  const proposal = normalizeProposal({ target: '.atolye/bilgi/x.md', proposedText: 'one\nTWO\nthree\n', currentText: base, edits }, { id: 'x', fallbackAt: new Date().toISOString() });
  assert.equal(rebase(proposal, base), 'one\nTWO\nthree\n');
  assert.equal(rebase(proposal, 'zero\none\ntwo\nthree\n'), 'zero\none\nTWO\nthree\n', 'rebased on the newer text');
  assert.throws(() => rebase(proposal, 'one\n2\nthree\n'), /oturmuyor|no longer fits/);
  const whole = normalizeProposal({ target: '.atolye/bilgi/x.md', proposedText: 'new\n', currentText: base }, { id: 'y', fallbackAt: new Date().toISOString() });
  assert.throws(() => rebase(whole, 'changed\n'), /değişti|changed/, 'whole text never overwrites a file edited since');
  const lying = normalizeProposal({ target: '.atolye/bilgi/x.md', proposedText: 'something else\n', currentText: base, edits }, { id: 'z', fallbackAt: new Date().toISOString() });
  assert.throws(() => rebase(lying, 'zero\n' + base), /uyuşmuyor|do not match/);
  assert.deepEqual(lineDiff('a\nb\n', 'a\nB\n').filter(line => line.tone !== 'ctx').map(line => [line.tone, line.text]), [['del', 'b'], ['add', 'B']]);
});

test('applying a skill proposal writes the source and the Claude copy, logs it, and undo restores it', async () => {
  const { repo, learning, propose } = await setup();
  await learning.scan();
  await propose(repo, 'yerlestirme', { target: '.claude/skills/plan/SKILL.md', title: 'Ekran görüntüsü', rationale: 'Oyuncunun gördüğünü kontrol et.', edits: [{ op: 'insert_after', anchor: 'Screenshot what players see.', text: 'Check the frame at normal speed.' }], chat: 'chat-1', createdAt: '2026-10-07T10:00:00Z' });
  const preview = await learning.preview('workshop', 'yerlestirme');
  assert.equal(preview.fits, true);
  assert.equal(preview.target, '.agents/skills/plan/SKILL.md');
  assert.deepEqual(preview.diff.filter(line => line.tone === 'add').map(line => line.text), ['Check the frame at normal speed.']);
  const overview = await learning.overview();
  assert.equal(overview.files.find(file => file.path === '.agents/skills/plan/SKILL.md').proposals, 1);

  const entry = await learning.apply('workshop', 'yerlestirme');
  const source = await readFile(path.join(repo, '.agents/skills/plan/SKILL.md'), 'utf8');
  assert.match(source, /players see\.\nCheck the frame at normal speed\.\n/);
  assert.equal(await readFile(path.join(repo, '.claude/skills/plan/SKILL.md'), 'utf8'), source, 'Claude copy synced like npm run skills:sync');
  assert.deepEqual(await readdir(path.join(repo, '.atolye/oneriler/.arsiv')), ['yerlestirme.uygulandi.json']);
  assert.equal((await learning.overview()).files.find(file => file.path === '.agents/skills/plan/SKILL.md').state, 'updated');
  assert.equal(learning.change(entry.id).diff.filter(line => line.tone === 'add').length, 1);

  assert.deepEqual(await learning.undo(entry.id), { undone: true, conflict: false });
  assert.equal(await readFile(path.join(repo, '.agents/skills/plan/SKILL.md'), 'utf8'), SKILL);
  assert.equal(await readFile(path.join(repo, '.claude/skills/plan/SKILL.md'), 'utf8'), SKILL);
  assert.equal((await learning.overview()).files.find(file => file.path === '.agents/skills/plan/SKILL.md').state, 'unchanged', 'the Workshop’s own undo is not an outside edit');
  await assert.rejects(learning.undo(entry.id), /zaten|already/);
});

test('a stale proposal is refused, undo stops at a file edited again, and CRLF files keep their line endings', async () => {
  const { project, learning, propose } = await setup();
  await learning.scan();
  const file = path.join(project, '.atolye/bilgi/mimari.md');
  await propose(project, 'eski', { target: '.atolye/bilgi/mimari.md', proposedText: '# Mimari\n\n- Sahne: Menü.\n', currentText: '# Mimari\n\n- Sahne: Başka.\n' });
  await assert.rejects(learning.apply('game-1', 'eski'), error => error.status === 409 && /değişti|changed/.test(error.message));
  assert.equal((await learning.preview('game-1', 'eski')).fits, false);
  assert.match(await readFile(file, 'utf8'), /Sahne: Ana/, 'refused proposals write nothing');

  await propose(project, 'yeni', { target: '.atolye/bilgi/mimari.md', edits: [{ op: 'append', text: '- Kamera: izometrik.' }] });
  const preview = await learning.preview('game-1', 'yeni');
  await assert.rejects(learning.apply('game-1', 'yeni', { text: 'elle', hash: 'wrong' }), /düzenlerken|editing/);
  const entry = await learning.apply('game-1', 'yeni', { text: preview.result.replace('izometrik', 'yukarıdan'), hash: preview.hash });
  assert.equal(await readFile(file, 'utf8'), '# Mimari\r\n\r\n- Sahne: Ana.\r\n- Kamera: yukarıdan.\r\n');
  assert.equal(entry.edited, true);

  await writeFile(file, '# Mimari\r\n\r\nbaşkası düzenledi\r\n');
  assert.deepEqual(await learning.undo(entry.id), { undone: false, conflict: true });
  assert.match(await readFile(file, 'utf8'), /başkası/);
  assert.deepEqual(await learning.undo(entry.id, { force: true }), { undone: true, conflict: false });
  assert.equal(await readFile(file, 'utf8'), '# Mimari\r\n\r\n- Sahne: Ana.\r\n');

  await learning.discard('game-1', 'eski');
  assert.deepEqual((await readdir(path.join(project, '.atolye/oneriler/.arsiv'))).sort(), ['eski.atildi.json', 'yeni.uygulandi.json']);
  assert.equal(await readFile(path.join(project, '.atolye/oneriler/.gitignore'), 'utf8'), '*\n');
});

test('new proposal files ring once; what was already there on the first look does not', async () => {
  const { project, learning, propose, state, repo } = await setup();
  await propose(project, 'onceden', { target: '.atolye/bilgi/mimari.md', edits: [{ op: 'append', text: 'x' }] });
  const heard = [];
  learning.on('proposal', item => heard.push(item.id));
  await learning.scan();
  assert.deepEqual(heard, []);
  await propose(project, 'sonra', { target: '.atolye/bilgi/mimari.md', edits: [{ op: 'append', text: 'y' }] });
  await propose(project, 'bozuk', { target: '../../evil.md', edits: [{ op: 'append', text: 'y' }] });
  await learning.scan();
  await learning.scan();
  assert.deepEqual(heard.sort(), ['bozuk', 'sonra']);
  const again = await new Learning({ repo, stateDir: state, projects: async () => [{ id: 'game-1', title: 'Oyun', path: project }], scanMs: 0 }).init();
  again.on('proposal', item => heard.push(item.id));
  await again.scan();
  assert.equal(heard.length, 2, 'a restart remembers what was announced');
  const damaged = (await learning.overview()).proposals.find(item => item.id === 'bozuk');
  assert.match(damaged.error, /izin verilen|outside/);
  await assert.rejects(learning.apply('game-1', 'bozuk'), /izin verilen|outside/);
});

test('a junction inside the Brain folder cannot lead a write outside the project', async () => {
  const { dir, project, learning, propose } = await setup();
  const outside = path.join(dir, 'outside');
  await mkdir(outside, { recursive: true });
  await writeFile(path.join(outside, 'secret.md'), 'keep\n');
  await symlink(outside, path.join(project, '.atolye', 'kurallar'), 'junction');
  await assert.rejects(resolveTarget(project, '.atolye/kurallar/secret.md'), /dışına|leaves/);
  await learning.scan();
  await propose(project, 'kacis', { target: '.atolye/kurallar/secret.md', edits: [{ op: 'append', text: 'pwned' }] });
  await assert.rejects(learning.apply('game-1', 'kacis'), /dışına|leaves/);
  assert.equal(await readFile(path.join(outside, 'secret.md'), 'utf8'), 'keep\n');
  assert.ok(!(await learning.overview()).files.some(file => file.path.endsWith('secret.md')), 'a linked folder is not listed');
  assert.equal(hashText('a\r\nb'), hashText('a\nb'));
});

test('the composer prompt names the chat project folder and the shared skills folder', async () => {
  const { repo, project, learning } = await setup();
  const text = await learning.prompt({ cwd: path.join(project, 'Assets'), sessionId: 's-1' });
  assert.ok(text.includes(path.join(project, '.atolye', 'oneriler')));
  assert.ok(text.includes(path.join(repo, '.atolye', 'oneriler')));
  assert.match(text, /"chat":"s-1"/);
  assert.ok(text.length < 900, `short prompt: ${text.length}`);
});
