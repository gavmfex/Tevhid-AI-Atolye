import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { Sessions, syncBypass } from '../sessions.mjs';

// Fresh workspaces ask first. The settings screen can opt in to full access.
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..', '..');
const fixture = async name => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', `${name}-`));
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  return repo;
};
const client = service => async (pathname, body) => {
  const response = await fetch(service.origin + '/api' + pathname, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, data: await response.json() };
};

test('chats ask first by default and explicit permission choices persist', async () => {
  const repo = await fixture('full-access-default');
  const stateDir = path.join(repo, '.atolye-durum');
  await mkdir(stateDir, { recursive: true });
  // An install from before the rule: the ask-first default was saved, without the marker.
  await writeFile(path.join(stateDir, 'settings.json'), JSON.stringify({ defaultBypass: false, codexView: 'gui', claudeView: 'gui' }));
  let service = await createService({ repo, uiDir: path.join(repo, 'ui') });
  let call = client(service);
  try {
    assert.equal((await call('/bootstrap')).data.settings.defaultBypass, false);
    const { data: fresh } = await call('/sessions', { agent: 'codex', view: 'gui', cwd: repo });
    assert.equal(fresh.bypass, false);
    await call('/settings', { defaultBypass: true });
    for (const [agent, mode] of [['codex', 'full-access'], ['claude', 'bypassPermissions']]) {
      const { data: chat } = await call('/sessions', { agent, view: 'gui', cwd: repo, name: `${agent} işi` });
      assert.equal(chat.permissionMode, mode); assert.equal(chat.bypass, true);
    }
    // A limited mode picked on the New chat screen stays limited, and bypass says so.
    const { data: limited } = await call('/sessions', { agent: 'codex', view: 'gui', cwd: repo, permissionMode: 'auto' });
    assert.equal(limited.permissionMode, 'auto'); assert.equal(limited.bypass, false);
    // Turned off in Settings, the choice survives a restart.
    await call('/settings', { defaultBypass: false });
    await service.close();
    assert.equal(JSON.parse(await readFile(path.join(stateDir, 'settings.json'), 'utf8')).defaultBypass, false);
    service = await createService({ repo, uiDir: path.join(repo, 'ui') });
    call = client(service);
    assert.equal((await call('/bootstrap')).data.settings.defaultBypass, false);
    const { data: asks } = await call('/sessions', { agent: 'codex', view: 'gui', cwd: repo });
    assert.equal(asks.permissionMode, 'auto'); assert.equal(asks.bypass, false);
  } finally { await service.close(); }
});

test('a saved visual chat whose mode is full access but bypass off is corrected on load', async () => {
  const repo = await fixture('full-access-load');
  const stateDir = path.join(repo, '.atolye-durum');
  await mkdir(stateDir, { recursive: true });
  const base = { cwd: repo, view: 'gui', open: true, createdAt: new Date().toISOString(), model: 'auto', guiEffort: 'auto' };
  await writeFile(path.join(stateDir, 'sessions.json'), JSON.stringify([
    { ...base, id: 'codex-full', agent: 'codex', name: 'Manav sepetleri', permissionMode: 'full-access', bypass: false },
    { ...base, id: 'claude-full', agent: 'claude', name: 'Claude', permissionMode: 'bypassPermissions', bypass: false },
    { ...base, id: 'codex-auto', agent: 'codex', name: 'Sınırlı', permissionMode: 'auto', bypass: true },
  ]));
  const sessions = await new Sessions(repo, stateDir).init();
  try {
    assert.equal(sessions.get('codex-full').bypass, true);
    assert.equal(sessions.get('claude-full').bypass, true);
    assert.equal(sessions.get('codex-auto').bypass, false);
    assert.equal(sessions.get('codex-full').permissionMode, 'full-access', 'The mode itself is never changed.');
    assert.equal(sessions.dirty, true, 'The fix is saved.');
  } finally { await sessions.close?.(); }
  assert.equal(syncBypass({ view: 'terminal', agent: 'codex', bypass: false, permissionMode: 'full-access' }), false, 'Terminal chats keep their flag.');
});
