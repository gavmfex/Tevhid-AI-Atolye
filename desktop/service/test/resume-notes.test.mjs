import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');

test('a note left before a restart reaches its chat once the Workshop is up again', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'resume-notes-'));
  const repo = path.join(base, 'repo'), home = path.join(base, 'home'), stateDir = path.join(base, 'state');
  await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(repo, 'ui'), { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html></html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [] }));
  const options = { repo, uiDir: path.join(repo, 'ui'), stateDir, mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) };
  let service = await createService(options);
  const chat = await service.sessions.create({ agent: 'claude', view: 'gui', cwd: repo });
  await service.close();

  const file = path.join(stateDir, 'resume-after-restart.json');
  await writeFile(file, JSON.stringify([{ sessionId: chat.id, text: 'Atölye yeniden açıldı, kaldığın yerden devam et.' }, { sessionId: 'yok', text: 'kimse' }]));
  service = await createService({ ...options, restoreSessions: true });
  try {
    const end = Date.now() + 8000;
    const sent = async () => (await service.sessions.gui.state(service.sessions.get(chat.id))).messages.some(message => message.role === 'user' && /kaldığın yerden/.test(message.text));
    while (!(await sent())) { if (Date.now() > end) throw new Error('The note did not arrive'); await new Promise(resolve => setTimeout(resolve, 50)); }
    await assert.rejects(access(file), 'the note is used once');
  } finally { await service.close(); }
});
