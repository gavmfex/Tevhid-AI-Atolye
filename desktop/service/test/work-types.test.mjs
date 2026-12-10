import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultWorkTypes, exampleWorkTypes, normalizeWorkTypes, workTypeGuide } from '../work-types.mjs';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache/work-types-'));
  for (const dir of ['ui', 'knowledge']) await mkdir(path.join(repo, dir));
  await writeFile(path.join(repo, 'ui/index.html'), 'test');
  return repo;
};

test('a new install starts with only Serbest; examples carry an entry skill only when its file exists', async () => {
  assert.deepEqual(defaultWorkTypes(root).map(type => type.id), ['serbest']);
  const types = [...exampleWorkTypes(root), ...defaultWorkTypes(root)];
  assert.deepEqual(types.map(type => type.name), ['Konsept çizim', '3B modelleme', 'UI/UX tasarım', 'Animasyon', 'Ses', 'Serbest']);
  assert.deepEqual(normalizeWorkTypes(types), types);
  for (const type of types) {
    assert.equal(type.permissionMode, 'full-access');
    assert.deepEqual(type.mcp, ['3b-modelleme', 'animasyon'].includes(type.id) ? ['blender'] : []);
    assert.match(type.message, /Tek hedef: /);
  }
  // A public install without the skills: the examples still come, with an empty skill and no skill line.
  const bare = await fixture();
  for (const type of exampleWorkTypes(bare)) { assert.equal(type.skill, ''); assert.doesNotMatch(type.message, /beceri/); assert.match(type.message, /Tek hedef: /); }
  assert.throws(() => normalizeWorkTypes({}), /liste/);
  assert.throws(() => normalizeWorkTypes([{ id: 'a', name: '' }]), /adı/);
  assert.throws(() => normalizeWorkTypes([types[0], types[0]]), /benzersiz/);
  assert.throws(() => normalizeWorkTypes(Array(41).fill(types[0])), /40/);
  assert.equal(normalizeWorkTypes([{ ...types[0], agent: 'claude' }])[0].permissionMode, 'bypassPermissions');
});

test('project guides resolve from nested cwd and Turkish names without borrowing another game guide', async () => {
  const repo = await fixture();
  await writeFile(path.join(repo, 'knowledge/proje-rehberi-ornek-oyun.md'), 'guide');
  const game = path.join(repo, 'Games/Kasaba');
  const projects = [{ path: game, title: 'Örnek Oyun' }];
  assert.deepEqual(await workTypeGuide(repo, path.join(game, 'Assets'), projects), { guide: path.join(repo, 'knowledge/proje-rehberi-ornek-oyun.md'), found: true });
  assert.equal((await workTypeGuide(repo, path.join(repo, 'OrnekOyun'))).found, true);
  assert.deepEqual(await workTypeGuide(repo, path.join(repo, 'Other')), { guide: path.join(repo, 'Other/AGENTS.md'), found: false });
});

test('work type edits and per-chat tool overrides survive restart independently of roles and recipes', async () => {
  const repo = await fixture();
  let service;
  const start = () => createService({ repo, uiDir: path.join(repo, 'ui'), mcpOptions: { home: path.join(repo, 'home'), env: {} } });
  const call = async (route, data) => {
    const response = await fetch(`${service.origin}/api${route}`, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, ...(data ? { body: JSON.stringify(data) } : {}) });
    return { status: response.status, value: await response.json() };
  };
  try {
    // A list saved by an earlier version (all six presets) is kept as it is: no migration, no removal.
    const earlier = [...exampleWorkTypes(root), ...defaultWorkTypes(root)];
    await mkdir(path.join(repo, '.atolye-durum'), { recursive: true });
    await writeFile(path.join(repo, '.atolye-durum/settings.json'), JSON.stringify({ workTypes: earlier }));
    service = await start();
    assert.deepEqual((await call('/bootstrap')).value.settings.workTypes, earlier);
    const defaults = defaultWorkTypes(repo);
    const roles = (await call('/bootstrap')).value.settings.roles;
    const changed = [{ ...exampleWorkTypes(repo)[1], name: 'Model çalışması', agent: 'claude', permissionMode: 'bypassPermissions', mcp: ['blender', 'other'] }];
    assert.equal((await call('/settings', { workTypes: changed })).status, 200);
    assert.deepEqual((await call('/bootstrap')).value.settings.roles, roles);
    assert.deepEqual((await call('/settings', { workTypes: [{}], defaultBypass: true })).status, 400);
    assert.equal((await call('/bootstrap')).value.settings.defaultBypass, false, 'invalid input cannot partially mutate settings');
    const { value: chat } = await call('/sessions', { agent: 'claude', cwd: repo, view: 'gui', workType: changed[0].id, mcpAllow: ['blender'], permissionMode: 'acceptEdits' });
    assert.equal(chat.permissionMode, 'acceptEdits');
    assert.deepEqual(chat.mcpAllow, ['blender']);
    await service.close(); service = await start();
    assert.deepEqual((await call('/bootstrap')).value.settings.workTypes, changed);
    assert.deepEqual((await call('/bootstrap')).value.settings.roles, roles);
    assert.deepEqual(service.sessions.get(chat.id).mcpAllow, ['blender']);
    assert.equal(service.sessions.get(chat.id).workType, changed[0].id);
    assert.deepEqual((await call('/settings', { workTypes: [] })).value.workTypes, []);
    assert.deepEqual((await call('/settings', { workTypes: null })).value.workTypes, defaults);
    assert.deepEqual(defaults.map(type => type.id), ['serbest']);
    assert.deepEqual((await call('/work-types/examples')).value.map(type => [type.id, type.skill]), [['konsept-cizim', ''], ['3b-modelleme', ''], ['ui-ux', ''], ['animasyon', ''], ['ses', '']]);
    assert.deepEqual(JSON.parse(await readFile(path.join(repo, '.atolye-durum/settings.json'), 'utf8')).workTypes, defaults);
  } finally { await service?.close(); }
});

test('a work-type chat launches only its chosen MCP tools, ahead of global defaults', async () => {
  const repo = await fixture(), home = path.join(repo, 'home');
  await mkdir(home);
  await writeFile(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { blender: { command: 'test-blender' }, other: { command: 'test-other' } } }));
  const log = path.join(repo, 'claude-args.log'), previous = process.env.FAKE_CLAUDE_LOG;
  process.env.FAKE_CLAUDE_LOG = log;
  let service;
  try {
    service = await createService({ repo, uiDir: path.join(repo, 'ui'), mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
    const call = async (route, data) => {
      const response = await fetch(`${service.origin}/api${route}`, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      assert.ok(response.ok); return response.json();
    };
    await call('/settings', { mcpAllow: ['other'] });
    const chat = await call('/sessions', { agent: 'claude', cwd: repo, view: 'gui', workType: '3b-modelleme', mcpAllow: ['blender'], permissionMode: 'acceptEdits' });
    await call(`/gui/${chat.id}/send`, { text: 'Test kaynağını incele.' });
    let lines = '';
    for (let n = 0; n < 200 && !lines.trim(); n++) { lines = await readFile(log, 'utf8').catch(() => ''); if (!lines.trim()) await new Promise(resolve => setTimeout(resolve, 25)); }
    // The fake CLI logs other records too (since a371bcf every visual Claude chat gets the chat tools' SDK server,
    // whose tool list it logs after start): the launch arguments are the last array.
    const args = lines.trim().split('\n').map(line => JSON.parse(line)).filter(Array.isArray).at(-1);
    assert.ok(args.includes('--strict-mcp-config'));
    assert.equal(args[args.indexOf('--permission-mode') + 1], 'acceptEdits');
    const config = JSON.parse(await readFile(args[args.indexOf('--mcp-config') + 1], 'utf8'));
    assert.deepEqual(Object.keys(config.mcpServers), ['blender']);
  } finally {
    await service?.close();
    if (previous === undefined) delete process.env.FAKE_CLAUDE_LOG; else process.env.FAKE_CLAUDE_LOG = previous;
  }
});
