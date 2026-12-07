import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, writeFile, utimes } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpInventory } from '../mcp.mjs';
import { setTomlEnabled } from '../mcp-toggle.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('MCP servers switch off and on without losing configuration or other settings', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'mcp-toggle-test-'));
  const home = path.join(base, 'home'), repo = path.join(base, 'repo'), game = path.join(base, 'Oyun');
  await mkdir(path.join(home, '.codex'), { recursive: true }); await mkdir(repo, { recursive: true }); await mkdir(game);
  const backslashRepo = repo.replaceAll('/', '\\');
  await writeFile(path.join(home, '.claude.json'), JSON.stringify({ numStartups: 7, mcpServers: { unity: { type: 'stdio', command: 'node', args: ['-v'] }, blender: { type: 'stdio', command: 'node' } }, projects: { [backslashRepo]: { allowedTools: ['Bash'], history: ['keep'] } } }, null, 2));
  const codex = '# My Codex settings\nmodel = "gpt"\n\n[mcp_servers.unityMCP]\nurl = "http://127.0.0.1:8080/mcp" # local bridge\n\n[mcp_servers.node_repl]\ncommand = "node"\n\n[mcp_servers.node_repl.env]\nA = "1"\n';
  await writeFile(path.join(home, '.codex', 'config.toml'), codex);
  const mcp = new McpInventory(repo, { home, env: { PATH: process.env.PATH, Path: process.env.Path, SystemRoot: process.env.SystemRoot } });
  const backups = path.join(base, 'yedek');
  const find = async (client, name) => (await mcp.list()).servers.find(server => server.client === client && server.name === name);

  const unity = await find('claude', 'unity');
  assert.equal(unity.enabled, true); assert.equal(unity.canToggle, true);
  await mcp.setEnabled(unity.id, false, { folders: [repo, game], backupDir: backups });
  let claude = JSON.parse(await readFile(path.join(home, '.claude.json'), 'utf8'));
  assert.equal(claude.numStartups, 7); assert.deepEqual(claude.projects[backslashRepo].history, ['keep']);
  assert.deepEqual(claude.projects[backslashRepo].disabledMcpServers, ['unity']);
  const gameKey = Object.keys(claude.projects).find(key => key.toLowerCase().endsWith('/oyun'));
  assert.deepEqual(claude.projects[gameKey].disabledMcpServers, ['unity']); assert.deepEqual(claude.projects[gameKey].allowedTools, []);
  assert.equal((await find('claude', 'unity')).enabled, false);
  assert.equal((await find('claude', 'blender')).enabled, true);
  assert.equal((await readdir(backups)).length, 1, 'The original ~/.claude.json is backed up first.');
  await mcp.setEnabled(unity.id, true, { folders: [repo, game] });
  claude = JSON.parse(await readFile(path.join(home, '.claude.json'), 'utf8'));
  assert.deepEqual(claude.projects[backslashRepo].disabledMcpServers, []);
  assert.equal((await find('claude', 'unity')).enabled, true);

  // A stale lock left by a crashed Claude is cleared; a fresh one is waited for.
  await mkdir(path.join(home, '.claude.json.lock'));
  const old = new Date(Date.now() - 60000); await utimes(path.join(home, '.claude.json.lock'), old, old);
  await mcp.setEnabled(unity.id, false, { folders: [repo] });
  assert.deepEqual(JSON.parse(await readFile(path.join(home, '.claude.json'), 'utf8')).projects[backslashRepo].disabledMcpServers, ['unity']);

  const bridge = await find('codex', 'unityMCP');
  await mcp.setEnabled(bridge.id, false);
  const text = await readFile(path.join(home, '.codex', 'config.toml'), 'utf8');
  assert.match(text, /^# My Codex settings/); assert.match(text, /\[mcp_servers\.unityMCP\]\nenabled = false\nurl = "http:\/\/127\.0\.0\.1:8080\/mcp" # local bridge/);
  assert.equal((await find('codex', 'unityMCP')).enabled, false);
  await mcp.setEnabled(bridge.id, true);
  assert.equal((await find('codex', 'unityMCP')).enabled, true);
  assert.equal(setTomlEnabled(codex, 'node_repl', false).split('\n').filter(line => line === 'enabled = false').length, 1, 'Sub-tables are not touched.');
  assert.throws(() => setTomlEnabled(codex, 'missing', false));
});
