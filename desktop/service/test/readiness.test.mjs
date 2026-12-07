import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { consoleScript, Readiness } from '../readiness.mjs';

/** A computer as the checks see it: which commands answer, and what. */
function machine({ git = true, lfs = true, lfsOn = true, name = 'Ali', email = 'ali@example.com', login = 'ali', ghInstalled = true, agents = ['claude'], signedIn = agents, servers = [], hub = null } = {}) {
  const calls = [], opened = [];
  const exec = async (file, args) => {
    calls.push([file, ...args]);
    const line = args.join(' ');
    if (file === 'git' && !git) throw new Error('not found');
    if (line === 'auth status' && file === 'claude') return JSON.stringify({ loggedIn: signedIn.includes('claude') });
    if (line === 'login status' && file === 'codex') { if (!signedIn.includes('codex')) throw new Error('Not logged in'); return ''; }
    if (line === '--version') return 'git version 2.50.0\n';
    if (line === 'lfs version') { if (!lfs) throw new Error('no lfs'); return 'git-lfs/3.7.1 (GitHub; windows amd64)\n'; }
    if (line === 'config --global --get filter.lfs.process') { if (!lfsOn) throw new Error(''); return 'git-lfs filter-process\n'; }
    if (line === 'config --global --get user.name') { if (!name) throw new Error(''); return `${name}\n`; }
    if (line === 'config --global --get user.email') { if (!email) throw new Error(''); return `${email}\n`; }
    if (file === 'gh' && line === 'api user') return JSON.stringify({ login: 'ali', name: 'Ali Veli', id: 7 });
    return '';
  };
  const github = { account: async () => ({ installed: ghInstalled, login }), ghFile: () => 'gh' };
  const find = command => agents.includes(command) ? `C:/bin/${command}.exe` : null;
  const binary = command => agents.includes(command) ? { file: command, args: [] } : null;
  return { calls, opened, exec, github, find, binary, unityHub: async () => hub, open: (title, lines) => opened.push({ title, lines }), refreshPath: async () => {}, mcp: { list: async () => ({ servers }) } };
}

async function game({ unity = true } = {}) {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'hazirlik-'));
  if (unity) {
    await mkdir(path.join(folder, 'ProjectSettings'), { recursive: true });
    await writeFile(path.join(folder, 'ProjectSettings', 'ProjectVersion.txt'), 'm_EditorVersion: 6000.5.1f1\n');
    await writeFile(path.join(folder, 'ProjectSettings', 'EditorSettings.asset'), 'm_SerializationMode: 1\nm_ExternalVersionControlSupport: Visible Meta Files\n');
  }
  return { folder, projects: { included: async () => [{ id: 'oyun', title: 'Oyun', project: { path: folder, kind: unity ? 'unity' : 'expo' } }], unityEditor: async () => null } };
}

const states = result => Object.fromEntries(result.checks.map(check => [check.id, check.state]));

test('a ready computer shows every tool ready', async () => {
  const pc = machine({ agents: ['claude', 'codex'], hub: 'C:/Unity Hub.exe', servers: [{ name: 'unityMCP', client: 'claude', enabled: true, readiness: 'configured' }] });
  const ready = new Readiness({ ...pc, projects: { included: async () => [] }, blender: async () => null });
  const result = await ready.check();
  assert.deepEqual(states(result), { git: 'ok', lfs: 'ok', 'git-name': 'ok', gh: 'ok', claude: 'ok', codex: 'ok', 'unity-hub': 'ok', 'unity-mcp': 'ok', blender: 'info' });
  assert.ok(result.checks.filter(check => check.state === 'ok').every(check => !check.fix), 'nothing to do on a ready row');
});

test('missing tools are said, with a fix where the Workshop can put it right', async () => {
  const pc = machine({ lfsOn: false, name: '', email: '', agents: [] });
  const ready = new Readiness({ ...pc, projects: { included: async () => [] }, blender: async () => null });
  const result = await ready.check();
  const by = id => result.checks.find(check => check.id === id);
  assert.equal(by('lfs').state, 'missing'); assert.equal(by('lfs').fix, 'lfs');
  assert.equal(by('git-name').fix, 'git-name');
  // Without any agent both are needed and both can be installed from here.
  assert.equal(by('claude').state, 'missing'); assert.equal(by('claude').fix, 'install-claude');
  assert.equal(by('codex').state, 'missing'); assert.equal(by('codex').fix, 'install-codex');
  assert.equal(by('unity-hub').fix, 'install-unity-hub'); assert.equal(by('blender').fix, 'install-blender');
  // Without Git nothing about names is asked; missing tools get an Install button.
  const bare = new Readiness({ ...machine({ git: false, ghInstalled: false, login: null }), projects: { included: async () => [] }, blender: async () => null });
  const plain = await bare.check();
  assert.equal(states(plain).git, 'missing'); assert.equal(states(plain).lfs, 'missing'); assert.equal(states(plain).gh, 'info', 'GitHub is optional'); assert.equal(states(plain)['git-name'], undefined);
  assert.equal(plain.checks.find(check => check.id === 'git').fix, 'install-git');
  assert.equal(plain.checks.find(check => check.id === 'gh').fix, 'install-gh');
});

test('accounts: signed out tools offer Sign in, and one signed-in agent makes the other optional', async () => {
  const pc = machine({ ghInstalled: true, login: null, agents: ['claude', 'codex'], signedIn: ['codex'] });
  const result = await new Readiness({ ...pc, projects: { included: async () => [] }, blender: async () => null }).check();
  const by = id => result.checks.find(check => check.id === id);
  assert.equal(by('gh').fix, 'login-gh'); assert.equal(by('gh').optional, true);
  assert.equal(by('codex').state, 'ok');
  assert.equal(by('claude').state, 'info'); assert.equal(by('claude').fix, 'login-claude'); assert.equal(by('claude').optional, true);
  assert.equal(by('git-name').fix, undefined, 'the name comes from GitHub, so it waits for the sign-in');
});

test('Install and Sign in open a window with winget or the sign-in, nothing else', async () => {
  const pc = machine();
  const ready = new Readiness({ ...pc, projects: { included: async () => [] } });
  assert.deepEqual(await ready.fix('install-codex'), { ok: true, opened: true });
  assert.deepEqual(await ready.fix('login-gh'), { ok: true, opened: true });
  assert.ok(pc.opened[0].lines.some(line => line.includes('winget install --id OpenAI.Codex --exact')));
  assert.ok(pc.opened[1].lines.some(line => line.startsWith('gh auth login') && line.includes('gh auth setup-git')));
  assert.equal(consoleScript('install-git').at(-1), 'git lfs install');
  assert.equal(consoleScript('login-claude').at(-1), 'claude auth login');
  assert.equal(consoleScript('login-codex').at(-1), 'codex login');
  assert.equal(consoleScript('install-anything'), null);
  assert.equal(consoleScript('lfs'), null);
  assert.equal(pc.calls.length, 0, 'opening a window runs nothing in the Workshop itself');
});

test('the game: its Unity version and settings, and no team checks', async () => {
  const { projects } = await game();
  const result = await new Readiness({ ...machine(), projects, blender: async () => null }).check('oyun');
  const by = id => result.checks.find(check => check.id === id);
  assert.equal(by('unity').state, 'missing'); assert.match(by('unity').detail, /6000\.5\.1f1/);
  assert.equal(by('unity-settings').state, 'missing', 'scenes are not saved as text');
  assert.equal(by('unity-mcp').state, 'missing', 'a Unity game needs the Unity connection');
  for (const id of ['repo', 'branch', 'behind', 'large', 'locks', 'guide']) assert.equal(by(id), undefined, `${id} was a team check`);
  const { projects: bare } = await game({ unity: false });
  const other = await new Readiness({ ...machine(), projects: bare, blender: async () => null }).check('oyun');
  assert.equal(states(other).unity, undefined);
  assert.equal(states(other)['unity-mcp'], undefined, 'an Expo game does not ask for Unity');
});

test('the screen is new until it was seen once, and stays seen', async () => {
  const stateDir = await mkdtemp(path.join(os.tmpdir(), 'baglantilar-'));
  const ready = new Readiness({ ...machine(), projects: { included: async () => [] }, stateDir });
  assert.deepEqual(await ready.seen(), { seen: false });
  await ready.markSeen();
  assert.deepEqual(await new Readiness({ ...machine(), projects: { included: async () => [] }, stateDir }).seen(), { seen: true });
});

test('fixes: Git LFS for this user and the name on commits from GitHub; nothing else', async () => {
  const pc = machine({ name: '', email: '' });
  const ready = new Readiness({ ...pc, projects: { included: async () => [] } });
  await ready.fix('lfs');
  await ready.fix('git-name');
  const lines = pc.calls.map(call => call.join(' '));
  assert.ok(lines.includes('git lfs install'));
  assert.ok(lines.includes('git config --global user.name Ali Veli'));
  assert.ok(lines.includes('git config --global user.email 7+ali@users.noreply.github.com'));
  await assert.rejects(ready.fix('unity'), error => error.status === 400);
});
