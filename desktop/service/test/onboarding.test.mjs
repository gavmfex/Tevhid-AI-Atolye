// İlk açılış tanıtımı: the agents' state for its connect step, and the "seen" flag it keeps in the state folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readiness } from '../readiness.mjs';

function readiness({ agents = [], signedIn = [], platform = 'win32', stateDir = null } = {}) {
  const exec = async (file, args) => {
    const line = args.join(' ');
    if (file === 'claude' && line === 'auth status') return JSON.stringify({ loggedIn: signedIn.includes('claude') });
    if (file === 'codex' && line === 'login status') { if (!signedIn.includes('codex')) throw new Error('Not logged in'); return ''; }
    return '';
  };
  return new Readiness({ exec, platform, stateDir, find: name => agents.includes(name) ? `C:/bin/${name}.exe` : null, binary: name => agents.includes(name) ? { file: name, args: [] } : null, refreshPath: async () => {}, github: {}, projects: {}, mcp: {} });
}

test('agents: installed, signed in and the commands for each', async () => {
  const { agents } = await readiness({ agents: ['claude', 'codex'], signedIn: ['claude'] }).agents();
  const [claude, codex] = agents;
  assert.deepEqual([claude.name, claude.installed, claude.signedIn, claude.fix], ['claude', true, true, null]);
  assert.deepEqual([codex.name, codex.installed, codex.signedIn, codex.fix], ['codex', true, false, 'login-codex']);
  assert.equal(claude.install, 'winget install --id Anthropic.ClaudeCode --exact');
  assert.equal(claude.login, 'claude auth login');
  assert.equal(codex.login, 'codex login');
});

test('agents: a missing agent gets its installer, on a Mac the maker\'s script', async () => {
  const { agents } = await readiness({ platform: 'darwin' }).agents();
  assert.deepEqual(agents.map(agent => agent.fix), ['install-claude', 'install-codex']);
  assert.match(agents[0].install, /claude\.ai\/install\.sh/);
  assert.match(agents[1].install, /codex\/install\.sh/);
});

test('the tour is shown once, and not to a computer set up before it existed', async () => {
  const fresh = await mkdtemp(path.join(os.tmpdir(), 'tanitim-'));
  const first = readiness({ stateDir: fresh });
  assert.equal((await first.tourSeen()).seen, false);
  await first.markTourSeen();
  assert.equal((await first.tourSeen()).seen, true);
  assert.equal((await readiness({ stateDir: fresh }).tourSeen()).seen, true, 'remembered across restarts');

  const older = await mkdtemp(path.join(os.tmpdir(), 'tanitim-'));
  await writeFile(path.join(older, 'connections-seen.json'), '{"at":"2026-11-01T00:00:00Z"}');
  assert.equal((await readiness({ stateDir: older }).tourSeen()).seen, true);
});
