import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

// What a chat's turns cost (sessions.addSpend): working time, the agent's own USD estimate and tokens, added up
// per finished visual turn and kept with the chat for the Work net.
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');

test('a finished visual turn adds its time and tokens to the chat', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'spend-'));
  const repo = path.join(base, 'repo'), home = path.join(base, 'home');
  await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(repo, 'ui'), { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html></html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), '{"entities":[]}');
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = (route, data) => fetch(service.origin + '/api' + route, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(response => response.json());
  const until = async check => { const end = Date.now() + 8000; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await new Promise(resolve => setTimeout(resolve, 25)); } };
  try {
    const chat = await call('/sessions', { agent: 'claude', view: 'gui', cwd: repo });
    assert.equal(chat.spend, null, 'nothing spent before a turn');
    await call(`/gui/${chat.id}/send`, { text: 'look-at:yok.png' });
    await until(() => service.sessions.get(chat.id).spend?.turns === 1);
    const { spend } = service.sessions.list().find(item => item.id === chat.id);
    // 'look-at:' makes the fake agent finish at once; it reports 10 input and 40 output tokens and no cost.
    assert.deepEqual([spend.tokens, spend.usd, spend.turns], [50, 0, 1]);
    assert.ok(spend.ms >= 0);

    // Totals add up; bad numbers count as nothing.
    service.sessions.addSpend(chat.id, { ms: 1500, usd: 0.25, tokens: 100 });
    service.sessions.addSpend(chat.id, { ms: -5, usd: Number.NaN, tokens: 'x' });
    const total = service.sessions.get(chat.id).spend;
    assert.deepEqual([total.tokens, total.usd, total.turns], [150, 0.25, 3]);
    assert.ok(total.ms >= 1500);
  } finally { await service.close(); }
});
