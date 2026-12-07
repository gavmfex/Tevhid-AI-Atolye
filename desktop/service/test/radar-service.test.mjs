import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { claudeFolderName } from '../radar.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const line = value => JSON.stringify(value) + '\n';

test('handoff and scoped rules through the service', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'radar-service-'));
  const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
  await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(repo, 'ui'), { recursive: true });
  await mkdir(path.join(game, 'Assets'), { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html></html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Oyun', type: 'standalone', folder: 'projeler/oyun', steps: [], project: { path: game, kind: 'unity', version: '6000.5.1f1' } }] }));
  await writeFile(path.join(game, 'CLAUDE.md'), '<!-- atolye:beyin -->\n# Oyun\n\n## Kurallar\n- Kısa.\n');
  await writeFile(path.join(game, 'AGENTS.md'), '<!-- atolye:beyin -->\n# Oyun\n\n## Kurallar\n- Kısa.\n');
  const at = offset => new Date(Date.now() - offset * 60000).toISOString();
  const edit = (id, entrypoint, file, offset) => [
    line({ type: 'user', sessionId: id, cwd: game, entrypoint, timestamp: at(offset + 1), message: { role: 'user', content: 'Kontrolcüyü düzelt' } }),
    line({ type: 'assistant', sessionId: id, cwd: game, timestamp: at(offset), message: { model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'tool_use', name: 'Edit', input: { file_path: path.join(game, file) } }, { type: 'text', text: 'Tamam.' }] } }),
  ].join('');
  const folder = path.join(home, '.claude', 'projects', claudeFolderName(game));
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'a1111111-1111-1111-1111-111111111111.jsonl'), edit('a1111111-1111-1111-1111-111111111111', 'claude-desktop', 'Assets/Player.cs', 6));
  await writeFile(path.join(folder, 'b2222222-2222-2222-2222-222222222222.jsonl'), edit('b2222222-2222-2222-2222-222222222222', 'cli', 'Assets/Player.cs', 2));
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } } });
  const request = (route, data, method) => fetch(service.origin + '/api' + route, { method: method || (data === undefined ? 'GET' : 'POST'), headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) }).then(async response => ({ status: response.status, body: await response.json() }));
  try {
    const copied = await request('/handoff', { source: { key: 'claude:a1111111-1111-1111-1111-111111111111', cwd: game }, target: 'copy' });
    assert.equal(copied.status, 200, JSON.stringify(copied.body));
    assert.match(await readFile(copied.body.file, 'utf8'), /# Devir notu: Kontrolcüyü düzelt/);
    assert.match(copied.body.prompt, /devir notunu oku/);
    const handed = await request('/handoff', { source: { key: 'claude:b2222222-2222-2222-2222-222222222222', cwd: game }, target: 'codex' });
    assert.equal(handed.body.sent, false);
    const chat = service.sessions.get(handed.body.sessionId);
    assert.deepEqual([chat.agent, chat.view, chat.cwd], ['codex', 'gui', game]);
    assert.equal((await readdir(path.join(game, '.atolye', 'devir'))).length, 2);
    assert.equal((await request('/handoff', { source: { key: 'claude:b2222222-2222-2222-2222-222222222222', cwd: game }, target: 'codex', mode: 'ai' })).status, 400, 'only a Workshop chat writes its own note');

    const saved = await request('/projects/proje-oyun/brain/rules', { name: 'Sahneler', globs: 'Assets/**/*.unity', text: 'Sahneyi kaydetmeden önce sor.' });
    assert.equal(saved.body.codex, 'listed');
    assert.equal(saved.body.rules.length, 1);
    assert.match(await readFile(path.join(game, 'AGENTS.md'), 'utf8'), /`Assets\/\*\*\/\*\.unity` → `\.atolye\/kurallar\/sahneler\.md`/);
    const removed = await request('/projects/proje-oyun/brain/rules', { slug: 'sahneler' }, 'DELETE');
    assert.equal(removed.body.rules.length, 0);
  } finally { await service.close(); }
});

test('"the agent writes it": the outgoing chat is asked for the note, then the receiving chat opens', async () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const base = await mkdtemp(path.join(root, '.cache', 'handoff-ai-'));
  const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
  await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(repo, 'ui'), { recursive: true }); await mkdir(game, { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html></html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Oyun', type: 'standalone', folder: 'projeler/oyun', steps: [], project: { path: game, kind: 'unity' } }] }));
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = (route, data) => fetch(service.origin + '/api' + route, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(async response => ({ status: response.status, body: await response.json() }));
  const until = async check => { const end = Date.now() + 8000; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await new Promise(resolve => setTimeout(resolve, 25)); } };
  // The fake CLI asks to write a file on every turn; allow it each time.
  const turn = async (id, text) => {
    if (text) await call(`/gui/${id}/send`, { text });
    await until(async () => (await call(`/gui/${id}`)).body.messages.some(message => message.permission?.status === 'pending'));
    const pending = (await call(`/gui/${id}`)).body.messages.find(message => message.permission?.status === 'pending');
    await call(`/gui/${id}/permission`, { requestId: pending.permission.requestId, decision: 'allow' });
    await until(async () => !(await call(`/gui/${id}`)).body.working);
  };
  try {
    const { body: chat } = await call('/sessions', { agent: 'claude', name: 'Zıplama', cwd: game });
    await turn(chat.id, 'Zıplamayı düzelt');
    // What Claude Code would have written for this conversation.
    const folder = path.join(home, '.claude', 'projects', claudeFolderName(game));
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, `${service.sessions.get(chat.id).nativeId}.jsonl`), line({ type: 'user', sessionId: service.sessions.get(chat.id).nativeId, cwd: game, entrypoint: 'sdk-cli', timestamp: new Date().toISOString(), message: { role: 'user', content: 'Zıplamayı düzelt' } }));
    const started = await call('/handoff', { source: { sessionId: chat.id }, target: 'codex', mode: 'ai' });
    assert.equal(started.body.pending, true, JSON.stringify(started.body));
    assert.equal((await call('/handoff', { source: { sessionId: chat.id }, target: 'codex', mode: 'ai' })).status, 400, 'one note at a time');
    const asked = (await call(`/gui/${chat.id}`)).body.messages.filter(message => message.role === 'user').pop();
    assert.match(JSON.stringify(asked), /Codex tarafına devrediyorum/);
    const before = service.sessions.list().length;
    await turn(chat.id);
    await until(async () => service.sessions.list().length > before);
    const receiver = service.sessions.list().find(item => item.name.endsWith('· devir'));
    assert.deepEqual([receiver.agent, receiver.view, receiver.cwd], ['codex', 'gui', game]);
    // The fake agent did not write the note, so the quick note stands in for it.
    assert.match(await readFile(started.body.file, 'utf8'), /tur: hizli[\s\S]*# Devir notu: Zıplama/);
  } finally { await service.close(); }
});
