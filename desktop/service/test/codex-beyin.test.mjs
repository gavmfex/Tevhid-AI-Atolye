import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createService } from '../server.mjs';
import { conductorTools, WORKER_TOOL_NAMES } from '../conductor.mjs';
import { sleep } from '../util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
test('Codex Beyin has the real MCP tool set; moving the mark revokes access without interrupting its turn', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'codex-beyin-'));
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui/index.html'), '<html>Test</html>');
  const log = path.join(repo, 'codex.log');
  process.env.FAKE_CODEX_LOG = log;
  let service, client;
  const options = { repo, uiDir: path.join(repo, 'ui'), codexGuiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-codex.mjs')] }) };
  const call = async (pathname, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch(service.origin + '/api' + pathname, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    assert.equal(response.ok, true, `${pathname}: ${response.status}`);
    return response.json();
  };
  const until = async check => { const end = Date.now() + 10000; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(25); } };
  const entries = async () => (await readFile(log, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(JSON.parse);
  const connect = async config => {
    client = new Client({ name: 'codex-beyin-test', version: '1.0.0' });
    await client.connect(new StdioClientTransport({ command: config.command, args: config.args, env: { ...process.env, ...config.env } }));
  };
  const tool = async (name, args = {}) => {
    const answer = await client.callTool({ name, arguments: args });
    return { error: !!answer.isError, text: answer.content[0].text };
  };
  try {
    service = await createService(options);
    const old = await call('/sessions', { agent: 'claude', name: 'Old Beyin', cwd: repo });
    const brain = await call('/sessions', { agent: 'codex', name: 'Codex Beyin', cwd: repo });
    await call(`/sessions/${old.id}`, { conductor: true }, 'PATCH');
    await call(`/sessions/${brain.id}`, { conductor: true }, 'PATCH');
    assert.equal(service.sessions.get(old.id).conductor, false);
    assert.equal(service.sessions.get(brain.id).conductor, true);
    await call(`/gui/${brain.id}/send`, { text: 'interrupt-me' });
    await until(async () => (await entries()).some(item => item.method === 'turn/start'));
    const config = (await entries()).find(item => item.method === 'thread/start').params.config['mcp_servers.atolye'];
    assert.equal(config.env.ATOLYE_CHAT_TOOL_BEYIN, '1');
    await connect(config);
    assert.deepEqual((await client.listTools()).tools.map(item => item.name), conductorTools.map(item => item.name));
    const opened = await tool('open_chat', { agent: 'codex', name: 'Codex worker', cwd: repo });
    assert.equal(opened.error, false);
    const worker = JSON.parse(opened.text);
    assert.equal(service.sessions.get(worker.id).openedBy.id, brain.id);
    assert.equal((await tool('rename_chat', { id: worker.id, name: 'Renamed worker' })).error, false);
    assert.equal(service.sessions.get(worker.id).name, 'Renamed worker');
    assert.equal((await tool('follow_chat', { id: worker.id })).error, false);

    // A live handover removes privileged rights even from the old MCP process.
    await call(`/sessions/${old.id}`, { conductor: true }, 'PATCH');
    assert.equal(service.sessions.gui.chats.get(brain.id).working, true, 'Marking another chat does not interrupt this turn.');
    assert.equal((await tool('open_chat', { agent: 'codex', name: 'Forbidden' })).error, true);
    assert.equal((await tool('list_chats')).error, false, 'Ordinary read tools remain available.');
    await call(`/gui/${brain.id}/interrupt`, {});
    await until(() => !service.sessions.gui.chats.get(brain.id).working);
    assert.equal((await tool('list_chats')).error, true, 'No calls outside a turn.');
    await client.close(); client = null;

    // Its next turn resumes the existing conversation with the worker tool list.
    await call(`/gui/${brain.id}/send`, { text: 'interrupt-me' });
    await until(async () => (await entries()).filter(item => item.method === 'turn/start').length === 2);
    const resumed = (await entries()).find(item => item.method === 'thread/resume');
    assert.equal(resumed.params.threadId, service.sessions.get(brain.id).nativeId);
    const workerConfig = resumed.params.config['mcp_servers.atolye'];
    assert.equal(workerConfig.env.ATOLYE_CHAT_TOOL_BEYIN, '0');
    // Forging the local listing flag still cannot grant privileges on the service.
    await connect({ ...workerConfig, env: { ...workerConfig.env, ATOLYE_CHAT_TOOL_BEYIN: '1' } });
    assert.equal((await tool('rename_chat', { id: worker.id, name: 'Forbidden' })).error, true);
    await client.close(); client = null;
    await connect(workerConfig);
    assert.deepEqual((await client.listTools()).tools.map(item => item.name), WORKER_TOOL_NAMES);
    await call(`/gui/${brain.id}/interrupt`, {});
    await until(() => !service.sessions.gui.chats.get(brain.id).working);
    await client.close(); client = null;
    await call(`/sessions/${brain.id}`, { conductor: true }, 'PATCH');
    await service.close(); service = await createService(options);
    assert.equal(service.sessions.get(brain.id).conductor, true, 'Codex mark survives a service restart.');
    const saved = service.sessions.get(brain.id);
    saved.view = 'terminal';
    await assert.rejects(service.sessions.setConductor(brain.id, true), /visual|görsel/);
    saved.view = 'gui';
  } finally { await client?.close(); await service?.close(); delete process.env.FAKE_CODEX_LOG; }
});
