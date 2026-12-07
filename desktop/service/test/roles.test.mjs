import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseToml } from 'smol-toml';
import { allowedServers, claudeServers, codexOverrides, DEFAULT_ROLES, normalizeAllow, normalizeRoles } from '../roles.mjs';
import { McpInventory } from '../mcp.mjs';
import { createService } from '../server.mjs';
import { sleep } from '../util.mjs';

// Compare configuration values independently of the parser’s table prototype.
const toml = source => JSON.parse(JSON.stringify(parseToml(source)));

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const fixture = async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'roles-test-'));
  const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
  for (const dir of [path.join(repo, 'ui'), path.join(home, '.claude'), path.join(home, '.codex'), game]) await mkdir(dir, { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  await writeFile(path.join(home, '.claude.json'), JSON.stringify({
    mcpServers: { blender: { type: 'stdio', command: 'uvx', args: ['blender-mcp'], env: {} }, unity: { type: 'stdio', command: 'unity', args: ['mcp'], env: {} }, context7: { type: 'http', url: 'https://context7.example/mcp' }, secret: { type: 'stdio', command: 'tool', args: ['--key', '${API_KEY}'] } },
    projects: { [game.replaceAll('\\', '/')]: { mcpServers: { UnityMCP: { type: 'http', url: 'http://127.0.0.1:8080/mcp' } }, disabledMcpServers: ['blender'] } },
  }, null, 2));
  await writeFile(path.join(game, '.mcp.json'), JSON.stringify({ mcpServers: { aseprite: { command: 'pixel-mcp' } } }));
  await writeFile(path.join(home, '.codex', 'config.toml'), 'model = "gpt-6-astra"\r\n\r\n[mcp_servers.unity-mcp]\r\ncommand = \'C:\\Users\\MSI\\.unity/relay\\relay_win.exe\'\r\nargs = [ "--mcp" ]\r\n\r\n[mcp_servers.node_repl]\r\ncommand = "node_repl.exe"\r\n');
  return { base, repo, home, game, mcpOptions: { home, env: { PATH: process.env.PATH, APPDATA: path.join(home, 'appdata') } } };
};

test('roles are user-editable; a chat may use its role servers, else the Workshop list', () => {
  const roles = normalizeRoles([{ id: 'Kod', name: '  Kod   yazma ', agent: 'claude', model: 'opus', effort: 'high', mcp: ['unity', 'unity', ''] }, { id: 'kod', name: 'Model', agent: 'robot', effort: 'loud', mcp: null }]);
  assert.deepEqual(roles, [
    { id: 'kod', name: 'Kod yazma', agent: 'claude', model: 'opus', effort: 'high', mcp: ['unity'] },
    { id: 'kod-2', name: 'Model', agent: 'claude', model: 'auto', effort: 'auto', mcp: null },
  ]);
  assert.throws(() => normalizeRoles([{ name: ' ' }]), /name|adı/);
  assert.deepEqual(normalizeRoles([{ name: 'A', agent: 'codex', permissionMode: 'read-only' }, { name: 'B', agent: 'claude', permissionMode: 'full-access' }]).map(role => role.permissionMode), ['read-only', undefined], 'only a mode of the role agent is kept');
  assert.equal(normalizeRoles(DEFAULT_ROLES).length, DEFAULT_ROLES.length, 'the defaults pass their own validation');
  assert.deepEqual(allowedServers({ mcp: ['blender'] }, ['unity']), ['blender']);
  assert.deepEqual(allowedServers({ mcp: null }, ['unity']), ['unity']);
  assert.deepEqual(allowedServers(null, null), null);
  assert.deepEqual(normalizeAllow([' unity ', 'unity', '']), ['unity']);
  assert.equal(normalizeAllow(null), null);
});

test('only allowed servers are started: Claude gets a strict list, Codex switches the rest off', async () => {
  const { home, game } = await fixture();
  assert.deepEqual(Object.keys(await claudeServers(['unity', 'unitymcp', 'blender', 'aseprite'], { cwd: game, home })).sort(), ['UnityMCP', 'aseprite', 'unity'], 'folder-local servers count, servers switched off for the folder stay off');
  assert.deepEqual(Object.keys(await claudeServers(['blender'], { cwd: home, home })), ['blender']);
  assert.deepEqual(await codexOverrides(['Unity-MCP', 'blender'], { codexHome: path.join(home, '.codex') }), { 'features.apps': false, 'mcp_servers.node_repl.enabled': false }, 'only servers defined in config.toml are named');
});

test('an MCP server of one agent can be added to the other one', async () => {
  const { home, repo, mcpOptions } = await fixture();
  const inventory = new McpInventory(repo, mcpOptions);
  const listed = (await inventory.list()).servers;
  assert.equal(listed.find(server => server.id === 'claude:blender').copyTo, 'codex');
  assert.equal(listed.find(server => server.id === 'codex:node_repl').copyTo, null, 'host-managed servers stay where they are');

  await inventory.copyTo('claude:blender');
  const codexText = await readFile(path.join(home, '.codex', 'config.toml'), 'utf8');
  assert.deepEqual(toml(codexText).mcp_servers.blender, { command: 'uvx', args: ['blender-mcp'] });
  assert.match(codexText, /^model = "gpt-6-astra"\r\n/, 'the rest of the file is untouched');
  assert.match(codexText, /\r\n\[mcp_servers\.blender\]\r\ncommand = "uvx"\r\n/, 'Windows line endings are kept');
  await assert.rejects(inventory.copyTo('claude:blender'), /already|zaten/);
  await assert.rejects(inventory.copyTo('claude:secret'), /environment|ortam/);

  await inventory.copyTo('codex:unity-mcp');
  const claude = JSON.parse(await readFile(path.join(home, '.claude.json'), 'utf8'));
  assert.deepEqual(claude.mcpServers['unity-mcp'], { type: 'stdio', command: 'C:\\Users\\MSI\\.unity/relay\\relay_win.exe', args: ['--mcp'], env: {} });
  assert.ok(claude.mcpServers.blender, 'existing servers stay');
});

test('role and plain chats start Claude with only the allowed MCP servers', async () => {
  const { repo, game, mcpOptions } = await fixture();
  const log = path.join(repo, 'args.log');
  process.env.FAKE_CLAUDE_LOG = log;
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), mcpOptions, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = async (pathname, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch(service.origin + '/api' + pathname, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  // This test checks the ask-first modes; the full-access default (2026-11-24) is turned off for it.
  await call('/settings', { defaultBypass: false });
  const lastArgs = async count => {
    const end = Date.now() + 5000;
    // Only the start lines (argument lists); the chat tools' own lines come between them.
    const runs = async () => (await readFile(log, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(Array.isArray);
    while ((await runs()).length < count && Date.now() < end) await sleep(25);
    return (await runs()).at(-1);
  };
  const mcpOf = async args => args.includes('--strict-mcp-config') ? Object.keys(JSON.parse(await readFile(args[args.indexOf('--mcp-config') + 1], 'utf8')).mcpServers) : null;
  try {
    const { data: settings } = await call('/settings', { mcpAllow: ['unity', 'unitymcp', 'blender'], roles: [{ id: 'kod', name: 'Kod', agent: 'claude', model: 'opus', effort: 'high', mcp: ['unity'] }, { id: 'genel', name: 'Genel', agent: 'claude', mcp: null }] });
    assert.deepEqual(settings.mcpAllow, ['unity', 'unitymcp', 'blender']);

    const { data: chat } = await call('/sessions', { role: 'kod', cwd: game, name: 'Örnek Oyun' });
    assert.equal(chat.agent, 'claude'); assert.equal(chat.view, 'gui');
    assert.equal(chat.name, 'Örnek Oyun · Kod'); assert.equal(chat.model, 'opus'); assert.equal(chat.guiEffort, 'high');
    await call(`/gui/${chat.id}/send`, { text: 'merhaba' });
    let args = await lastArgs(1);
    assert.deepEqual(await mcpOf(args), ['unity'], 'the role list wins');
    assert.equal(args[args.indexOf('--model') + 1], 'opus');
    assert.equal(args[args.indexOf('--permission-mode') + 1], 'bypassPermissions', 'the role chat starts Claude with full access');

    const { data: plain } = await call('/sessions', { agent: 'claude', cwd: game, name: 'Serbest' });
    await call(`/gui/${plain.id}/send`, { text: 'merhaba' });
    args = await lastArgs(2);
    assert.deepEqual((await mcpOf(args)).sort(), ['UnityMCP', 'unity'], 'a plain chat uses the Workshop list; blender is off for this folder');

    await call('/settings', { mcpAllow: null });
    const { data: open } = await call('/sessions', { agent: 'claude', cwd: game, name: 'Hepsi' });
    await call(`/gui/${open.id}/send`, { text: 'merhaba' });
    assert.equal(await mcpOf(await lastArgs(3)), null, 'no list: Claude reads its own configuration');

    assert.equal((await call('/sessions', { role: 'yok', cwd: repo })).status, 400);
    assert.equal(chat.permissionMode, 'bypassPermissions', 'a Claude role chat opens with full access');
    assert.equal(plain.permissionMode, 'default', 'a plain chat keeps its own choice');
    assert.equal((await call('/sessions', { role: 'kod', cwd: game, permissionMode: 'plan' })).data.permissionMode, 'plan', 'an explicit choice wins');
    await call('/settings', { roles: [{ id: 'model', name: 'Modelci', agent: 'codex', mcp: ['blender'] }, { id: 'okur', name: 'Okur', agent: 'codex', permissionMode: 'read-only' }, { id: 'yanlis', name: 'Yanlış', agent: 'codex', permissionMode: 'bypassPermissions' }] });
    const { data: codex } = await call('/sessions', { role: 'model', cwd: game, name: 'Manav ışığı' });
    assert.equal(codex.agent, 'codex'); assert.equal(codex.permissionMode, 'full-access', 'a Codex role chat opens with full access, so Blender is reachable');
    assert.equal((await call('/sessions', { role: 'okur', cwd: game })).data.permissionMode, 'read-only', "a role's own mode is kept");
    assert.equal((await call('/sessions', { role: 'yanlis', cwd: game })).data.permissionMode, 'full-access', 'a mode of the other agent falls back to full access');
    assert.deepEqual((await call('/settings', { roles: null })).data.roles.map(role => role.id), DEFAULT_ROLES.map(role => role.id), 'roles can be reset to the defaults');
  } finally { await service.close(); delete process.env.FAKE_CLAUDE_LOG; }
});
