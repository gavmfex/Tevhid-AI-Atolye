import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Radar, claudeFolderName, patchFiles } from '../radar.mjs';
import { notePath, parseTarget, quickNote, receivePrompt, writeRequest } from '../handoff.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const line = value => JSON.stringify(value) + '\n';
const day = date => [String(date.getFullYear()), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')];

async function fixture() {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const home = await mkdtemp(path.join(root, '.cache', 'radar-test-'));
  const game = path.join(home, 'Oyunlar', 'Örnek Oyun');
  await mkdir(path.join(game, 'Assets'), { recursive: true });
  const now = new Date();
  const at = offset => new Date(now.getTime() - offset * 60000).toISOString();
  // Claude Desktop edited PlayerController.cs ten minutes ago and is done.
  const claudeDir = path.join(home, '.claude', 'projects', claudeFolderName(game));
  await mkdir(claudeDir, { recursive: true });
  const claudeFile = path.join(claudeDir, 'c1111111-1111-1111-1111-111111111111.jsonl');
  await writeFile(claudeFile, [
    line({ type: 'user', sessionId: 'c1111111-1111-1111-1111-111111111111', cwd: game, entrypoint: 'claude-desktop', timestamp: at(20), message: { role: 'user', content: [{ type: 'text', text: 'Oyuncu zıplamasını düzelt' }] } }),
    line({ type: 'user', sessionId: 'c1111111-1111-1111-1111-111111111111', cwd: game, entrypoint: 'claude-desktop', isMeta: true, timestamp: at(19), message: { role: 'user', content: '<command-name>/model</command-name>' } }),
    line({ type: 'assistant', sessionId: 'c1111111-1111-1111-1111-111111111111', cwd: game, timestamp: at(10), message: { model: 'claude-opus-5-5', stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'Edit', input: { file_path: path.join(game, 'Assets', 'PlayerController.cs') } }, { type: 'tool_use', name: 'Write', input: { file_path: path.join(home, '.claude', 'plan.md') } }] } }),
    line({ type: 'assistant', sessionId: 'c1111111-1111-1111-1111-111111111111', cwd: game, timestamp: at(9), message: { model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Zıplama düzeltildi.' }] } }),
    line({ type: 'ai-title', aiTitle: 'Zıplama düzeltmesi', sessionId: 'c1111111-1111-1111-1111-111111111111', timestamp: at(9) }),
  ].join(''));
  // A conversation the user deleted in Claude Desktop is not shown.
  await writeFile(path.join(claudeDir, 'c2222222-2222-2222-2222-222222222222.jsonl'), line({ type: 'user', sessionId: 'c2222222-2222-2222-2222-222222222222', cwd: game, timestamp: at(5), message: { role: 'user', content: 'silinen' } }));
  await writeFile(path.join(claudeDir, 'c2222222-2222-2222-2222-222222222222.desktop-released.json'), '{"v":1,"reason":"delete"}');
  // The Codex app patched the same file five minutes ago and is still working.
  const codexDir = path.join(home, '.codex', 'sessions', ...day(now));
  await mkdir(codexDir, { recursive: true });
  const codexFile = path.join(codexDir, 'rollout-x-01a00000-0000-7000-8000-000000000001.jsonl');
  await writeFile(codexFile, [
    line({ type: 'session_meta', timestamp: at(8), payload: { id: '01a00000-0000-7000-8000-000000000001', cwd: game, originator: 'Codex Desktop', source: 'vscode' } }),
    line({ type: 'turn_context', timestamp: at(8), payload: { model: 'gpt-6-astra', cwd: game } }),
    line({ type: 'event_msg', timestamp: at(8), payload: { type: 'task_started' } }),
    line({ type: 'response_item', timestamp: at(8), payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>x</environment_context>' }] } }),
    line({ type: 'response_item', timestamp: at(8), payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Karakter modelini bağla' }] } }),
    line({ type: 'response_item', timestamp: at(1), payload: { type: 'custom_tool_call', name: 'apply_patch', input: '*** Begin Patch\n*** Update File: Assets/PlayerController.cs\n@@\n-a\n+b\n*** Add File: Assets/Rig.cs\n+x\n*** End Patch\n' } }),
  ].join(''));
  await writeFile(path.join(home, '.codex', 'session_index.jsonl'), line({ id: '01a00000-0000-7000-8000-000000000001', thread_name: 'Rig bağlama' }));
  // A project the Workshop does not include is ignored.
  const other = path.join(home, 'Başka');
  await mkdir(path.join(home, '.claude', 'projects', claudeFolderName(other)), { recursive: true });
  await writeFile(path.join(home, '.claude', 'projects', claudeFolderName(other), 'c3333333-3333-3333-3333-333333333333.jsonl'), line({ type: 'user', sessionId: 'c3333333-3333-3333-3333-333333333333', cwd: other, timestamp: at(1), message: { role: 'user', content: 'başka' } }));
  const radar = new Radar({ projects: async () => [{ id: 'proje-oyun', path: game, title: 'Örnek Oyun' }], home, workshop: () => [] });
  return { home, game, radar, codexFile, claudeFile, at };
}

test('the radar lists every app\'s conversations in a project with their edits', async () => {
  const { radar, game } = await fixture();
  const { sessions } = await radar.list();
  assert.deepEqual(sessions.map(item => [item.appName, item.title, item.model, item.working]), [
    ['Codex uygulaması', 'Rig bağlama', 'gpt-6-astra', true],
    ['Claude Desktop', 'Zıplama düzeltmesi', 'claude-opus-5-5', false],
  ]);
  const [codex, claude] = sessions;
  assert.equal(codex.firstPrompt, 'Karakter modelini bağla', 'harness text is not a prompt');
  assert.deepEqual(codex.edits.map(edit => edit.path).sort(), ['Assets/PlayerController.cs', 'Assets/Rig.cs']);
  assert.deepEqual(claude.edits.map(edit => edit.path), ['Assets/PlayerController.cs'], 'files outside the project are left out');
  assert.equal(claude.lastAnswer, 'Zıplama düzeltildi.');
  assert.equal(claude.projectRoot, game);
});

test('patch file names and junction aliases', async () => {
  assert.deepEqual(patchFiles('*** Begin Patch\n*** Update File: a/b.cs\n*** Move to: a/c.cs\n*** Delete File: d.cs\n'), ['a/b.cs', 'a/c.cs', 'd.cs']);
  assert.equal(claudeFolderName('C:\\Users\\ExampleUser\\Örnek Oyun'), 'C--Users-ExampleUser--rnek-Oyun');
});

test('inspect reads one conversation and the quick handoff note carries its essentials', async () => {
  const { home, radar, game } = await fixture();
  const fresh = new Radar({ projects: async () => [{ id: 'proje-oyun', path: game, title: 'Örnek Oyun' }], home });
  const info = await fresh.inspect({ agent: 'claude', nativeId: 'c1111111-1111-1111-1111-111111111111', cwd: game });
  assert.equal(info.title, 'Zıplama düzeltmesi');
  assert.equal(await radar.inspect({ agent: 'claude', nativeId: '../../etc', cwd: game }), null);
  const now = new Date(2026, 9, 5, 14, 7);
  const file = notePath({ projectRoot: game, repo: home, title: info.title, now });
  assert.equal(file, path.join(game, '.atolye', 'devir', '2026-10-05-1407-ziplama-duzeltmesi.md'));
  assert.equal(notePath({ projectRoot: null, repo: home, title: 'x', now }), path.join(home, 'inbox', 'devir', '2026-10-05-1407-x.md'));
  const note = quickNote({ info, project: { title: 'Örnek Oyun' }, to: 'Codex', files: ['Assets/PlayerController.cs'], now });
  assert.match(note, /^---\ntarih: 2026-10-05 14:07\nkimden: "Claude Desktop · Claude · claude-opus-5-5"\nkime: "Codex"\nproje: "Örnek Oyun"/);
  assert.match(note, /## İlk istek\n\n> Oyuncu zıplamasını düzelt\n/);
  assert.match(note, /## Son yanıt\n\n> Zıplama düzeltildi\.\n/);
  assert.match(note, /- `Assets\/PlayerController\.cs`/);
  assert.match(receivePrompt(file), /devir notunu oku: .*ziplama-duzeltmesi\.md/);
  assert.match(writeRequest(file, 'Codex'), /Codex tarafına devrediyorum/);
});

test('handoff targets come from agents and the role table', () => {
  const roles = [{ id: 'modelleme', name: 'Modelleme', agent: 'codex' }];
  assert.deepEqual(parseTarget('claude', roles), { agent: 'claude', label: 'Claude' });
  assert.deepEqual(parseTarget('role:modelleme', roles), { role: 'modelleme', label: 'Modelleme (Codex)' });
  assert.equal(parseTarget('copy', roles).copy, true);
  assert.throws(() => parseTarget('role:yok', roles));
});

test('reading a growing file continues where it stopped', async () => {
  const { radar, claudeFile, at } = await fixture();
  await radar.list();
  await appendFile(claudeFile, line({ type: 'user', sessionId: 'c1111111-1111-1111-1111-111111111111', timestamp: at(0), message: { role: 'user', content: 'Şimdi de koşmayı ekle' } }) + '{"type":"assistant","partial');
  const { sessions } = await radar.list();
  const claude = sessions.find(item => item.agent === 'claude');
  assert.equal(claude.lastPrompt, 'Şimdi de koşmayı ekle');
  assert.equal(claude.working, true);
  assert.match(await readFile(claudeFile, 'utf8'), /partial$/, 'a half-written line is left for the next read');
});

test('past conversations are searched by their requests and answers, not by harness text', async () => {
  const { radar } = await fixture();
  const hits = await radar.search('ZIPLAMA');
  assert.deepEqual(hits.map(hit => [hit.appName, hit.role, hit.text]).sort(), [['Claude Desktop', 'assistant', 'Zıplama düzeltildi.'], ['Claude Desktop', 'user', 'Oyuncu zıplamasını düzelt']]);
  assert.deepEqual(await radar.search('environment_context'), [], 'environment blocks are not requests');
  assert.equal((await radar.search('rig', { projectId: 'başka' })).length, 0);
});
