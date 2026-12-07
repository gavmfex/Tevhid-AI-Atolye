import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');

test('a chat without a project opens in its own folder, outside the Workshop and the projects', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'scratch-chat-'));
  const repo = path.join(base, 'repo'), home = path.join(base, 'home'), scratch = path.join(home, 'Atolye', 'Projesiz');
  await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(repo, 'ui'), { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html></html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [] }));
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = (route, data) => fetch(service.origin + '/api' + route, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(async response => ({ status: response.status, body: await response.json() }));
  try {
    // The windows learn where such chats work, so the chat list can name the group.
    assert.equal((await call('/bootstrap')).body.scratch, scratch);
    // The folder is made with the first such chat; a folder sent along is ignored.
    const chat = await call('/sessions', { agent: 'claude', view: 'gui', scratch: true, cwd: repo, focus: false });
    assert.equal(chat.status, 201, JSON.stringify(chat.body));
    assert.equal(chat.body.cwd, scratch);
    assert.ok((await stat(scratch)).isDirectory());
    // An ordinary chat still works where it is asked to.
    assert.equal((await call('/sessions', { agent: 'claude', view: 'gui', cwd: repo, focus: false })).body.cwd, await realpath(repo));
  } finally { await service.close(); }
});
