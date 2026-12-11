// Beyin's operating guide (beyin-guide.mjs): it names every Beyin tool, and a brand-new Workshop's marked chat gets it
// from its first turn (Claude: --append-system-prompt; Codex: developerInstructions), while other chats do not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { conductorTools } from '../conductor.mjs';
import { beyinGuide } from '../beyin-guide.mjs';
import { BEYIN_QUIET, beyinInstructions } from '../reply-style.mjs';
import { sleep } from '../util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');

test('the guide names every Beyin tool, the default permission mode, the notices and the introduction', async () => {
  const workshop = path.join('C:', 'Atolye kok');
  const guide = beyinGuide(workshop);
  for (const tool of conductorTools) assert.ok(guide.includes(`${tool.name}:`) || guide.includes(` ${tool.name} `) || guide.includes(`${tool.name},`), `The guide explains ${tool.name}.`);
  assert.match(guide, /You are Beyin/);
  assert.match(guide, /omit permissionMode/); assert.match(guide, /bypassPermissions/); assert.match(guide, /full-access/);
  assert.match(guide, /\[Atölye bildirimi\]/); assert.match(guide, /Soru bekliyor/); assert.match(guide, /archive_chat the worker/);
  assert.ok(guide.includes(path.join(workshop, 'knowledge', 'atolye-ozellikleri.json')), 'It reads the screens from the feature list.');
  assert.ok(guide.includes(path.join(workshop, 'workspace', 'is-raporu')), 'It knows where the work report lives.');
  for (const link of ['atolye://sohbetler', 'atolye://ultra-takip', 'atolye://is-raporu', 'atolye://plan-agi', 'atolye://ozellikler', 'atolye://hazirlik']) assert.ok(guide.includes(link), link);
  assert.match(guide, /Komuta Merkezi/); assert.match(guide, /general workspace/);
  assert.match(guide, /reply style/);
  const both = beyinInstructions(workshop);
  assert.ok(both.startsWith(guide) && both.endsWith(BEYIN_QUIET));
  assert.doesNotMatch(both, /["']/, 'No quote marks: it reaches Claude as a command-line argument.');
});

test('a new Workshop: the marked Claude and Codex Beyin chats get the guide from their first turn, other chats do not', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'beyin-guide-test-'));
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  const claudeLog = path.join(repo, 'claude.log'), codexLog = path.join(repo, 'codex.log');
  process.env.FAKE_CLAUDE_LOG = claudeLog; process.env.FAKE_CODEX_LOG = codexLog;
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'),
    guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }),
    codexGuiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-codex.mjs')] }) });
  const call = async (pathname, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch(service.origin + '/api' + pathname, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    assert.equal(response.ok, true, `${pathname}: ${response.status}`);
    return response.json();
  };
  const until = async check => { const end = Date.now() + 10000; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(25); } };
  const lines = async file => (await readFile(file, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  const prompt = run => run[run.indexOf('--append-system-prompt') + 1];
  const guide = beyinGuide(repo);
  try {
    const brain = await call('/sessions', { agent: 'claude', name: 'Beyin', cwd: repo });
    const worker = await call('/sessions', { agent: 'claude', name: 'Usta', cwd: repo });
    await call(`/sessions/${brain.id}`, { conductor: true }, 'PATCH');
    await call(`/gui/${brain.id}/send`, { text: 'Bana Atölye’yi tanıt' });
    await call(`/gui/${worker.id}/send`, { text: 'Merhaba' });
    await until(async () => (await lines(claudeLog)).filter(Array.isArray).filter(run => run.includes('--append-system-prompt')).length >= 2);
    const runs = (await lines(claudeLog)).filter(Array.isArray).filter(run => run.includes('--append-system-prompt'));
    const lead = runs.filter(run => run.includes(brain.nativeId)), other = runs.filter(run => run.includes(worker.nativeId));
    assert.ok(lead.length && other.length);
    assert.ok(prompt(lead[0]).includes(guide), 'The Claude Beyin chat is told its guide on its first turn.');
    assert.ok(prompt(lead[0]).endsWith(BEYIN_QUIET));
    assert.ok(!prompt(other[0]).includes('You are Beyin'), 'A worker chat is not told it is Beyin.');

    const codex = await call('/sessions', { agent: 'codex', name: 'Codex Beyin', cwd: repo });
    await call(`/sessions/${codex.id}`, { conductor: true }, 'PATCH');
    await call(`/gui/${codex.id}/send`, { text: 'Bana Atölye’yi tanıt' });
    await until(async () => (await lines(codexLog)).some(item => item.method === 'thread/start'));
    const started = (await lines(codexLog)).find(item => item.method === 'thread/start');
    assert.ok(started.params.developerInstructions.includes(guide), 'The Codex Beyin chat gets the same guide.');
  } finally { await service.close(); delete process.env.FAKE_CLAUDE_LOG; delete process.env.FAKE_CODEX_LOG; }
});
