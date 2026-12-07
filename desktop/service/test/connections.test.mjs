import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { parse as dotenv } from 'dotenv';
import { parse as parseToml } from 'smol-toml';
import { Connections, cleanKey, updateEnv } from '../connections.mjs';
import { removeTomlServer } from '../mcp-toggle.mjs';
import { McpInventory } from '../mcp.mjs';

// Compare configuration values independently of the parser’s table prototype.
const toml = source => JSON.parse(JSON.stringify(parseToml(source)));

async function fixture() {
  const base = await mkdtemp(path.join(os.tmpdir(), 'atolye-connections-test-'));
  const repo = path.join(base, 'project'), home = path.join(base, 'home'), stateDir = path.join(base, 'state');
  for (const root of [repo, home]) for (const dir of ['.claude', '.codex']) await mkdir(path.join(root, dir), { recursive: true });
  await writeFile(path.join(repo, '.mcp.json'), '{\n  "mcpServers": {}\n}\n');
  await writeFile(path.join(repo, '.codex/config.toml'), '# Project-local MCP definitions.\n');
  return { repo, home, stateDir, connections: new Connections({ repo, stateDir }) };
}
const KEY = 'sk-test-0123456789abcdef';

test('updateEnv sets and removes names without touching other lines', async () => {
  const { repo } = await fixture();
  await writeFile(path.join(repo, '.env'), '# keep me\r\nOTHER=1\r\nFAL_KEY=\r\nFAL_KEY=duplicate\r\n');
  await updateEnv(repo, { FAL_KEY: 'abc12345', NEW_NAME: 'x y' });
  const text = await readFile(path.join(repo, '.env'), 'utf8');
  assert.equal(text, '# keep me\r\nOTHER=1\r\nFAL_KEY="abc12345"\r\nNEW_NAME="x y"\r\n');
  await updateEnv(repo, { FAL_KEY: null, NEW_NAME: null });
  assert.deepEqual(dotenv(await readFile(path.join(repo, '.env'), 'utf8')), { OTHER: '1' });
});

test('keys that .env would read differently are refused without echoing them', () => {
  assert.equal(cleanKey(` Bearer ${KEY} `), KEY);
  for (const bad of ['short', 'has space inside1', 'quote"mark12345', 'back\\slash12345', 'new\nline12345', '']) {
    assert.throws(() => cleanKey(bad), error => !error.message.includes(bad.trim() || 'x-never'));
  }
});

test('connecting fal.ai stores the key in .env and gives both agents a server that only names it', async () => {
  const { repo, home, connections } = await fixture();
  assert.equal((await connections.list()).connections.find(item => item.id === 'fal').connected, false);
  const result = await connections.connect('fal', { key: KEY });
  assert.deepEqual(result, { id: 'fal', connected: true, check: 'claude:fal' });
  const env = dotenv(await readFile(path.join(repo, '.env'), 'utf8'));
  assert.equal(env.FAL_KEY, KEY); assert.equal(env.ATOLYE_MCP_FAL_AUTHORIZATION, `Bearer ${KEY}`);
  const claude = JSON.parse(await readFile(path.join(repo, '.mcp.json'), 'utf8')).mcpServers.fal;
  assert.deepEqual(claude, { type: 'http', url: 'https://mcp.fal.ai/mcp', headers: { Authorization: '${ATOLYE_MCP_FAL_AUTHORIZATION}' } });
  const codexText = await readFile(path.join(repo, '.codex/config.toml'), 'utf8');
  assert.deepEqual(toml(codexText).mcp_servers.fal, { url: 'https://mcp.fal.ai/mcp', env_http_headers: { Authorization: 'ATOLYE_MCP_FAL_AUTHORIZATION' } });
  assert.deepEqual(JSON.parse(await readFile(path.join(repo, '.claude/settings.local.json'), 'utf8')).enabledMcpjsonServers, ['fal']);
  for (const file of ['.mcp.json', '.codex/config.toml', '.claude/settings.local.json']) assert.equal((await readFile(path.join(repo, file), 'utf8')).includes(KEY), false);
  const listed = await connections.list();
  assert.equal(JSON.stringify(listed).includes(KEY), false);
  assert.deepEqual(listed.connections.find(item => item.id === 'fal'), { id: 'fal', name: 'fal.ai', line: listed.connections[0].line, keyUrl: 'https://fal.ai/dashboard/keys', custom: false, connected: true, mcpName: 'fal', repair: false });
  // The inventory sees the servers as ready, not as missing a key or awaiting approval.
  const inventory = new McpInventory(repo, { home, env: { PATH: process.env.PATH } });
  const servers = (await inventory.list()).servers.filter(item => item.name === 'fal');
  assert.deepEqual(servers.map(item => [item.client, item.readiness]).sort(), [['claude', 'configured'], ['codex', 'configured']]);
});

test('saving again replaces the key and keeps one server entry per agent', async () => {
  const { repo, connections } = await fixture();
  await connections.connect('fal', { key: KEY });
  await connections.connect('fal', { key: 'sk-second-0123456789' });
  assert.equal(dotenv(await readFile(path.join(repo, '.env'), 'utf8')).FAL_KEY, 'sk-second-0123456789');
  assert.equal((await readFile(path.join(repo, '.codex/config.toml'), 'utf8')).match(/\[mcp_servers\.fal\]/g).length, 1);
});

test('OpenAI needs only the .env key, and disconnecting removes everything that was written', async () => {
  const { repo, connections } = await fixture();
  await writeFile(path.join(repo, '.env'), 'KEEP=1\n');
  assert.equal((await connections.connect('openai', { key: KEY })).check, null);
  assert.equal(JSON.parse(await readFile(path.join(repo, '.mcp.json'), 'utf8')).mcpServers.openai, undefined);
  await connections.connect('fal', { key: KEY });
  await connections.disconnect('openai'); await connections.disconnect('fal');
  assert.deepEqual(dotenv(await readFile(path.join(repo, '.env'), 'utf8')), { KEEP: '1' });
  assert.deepEqual(JSON.parse(await readFile(path.join(repo, '.mcp.json'), 'utf8')), { mcpServers: {} });
  assert.deepEqual(toml(await readFile(path.join(repo, '.codex/config.toml'), 'utf8')), {});
  assert.equal((await connections.list()).connections.some(item => item.connected), false);
});

test('another AI can be added by its MCP address, with or without a key, and removed again', async () => {
  const { repo, connections } = await fixture();
  await assert.rejects(connections.connect('ozel', { name: 'Yeni', url: 'http://example.com/mcp', key: KEY }), /https/);
  await assert.rejects(connections.connect('ozel', { name: 'Yeni', url: 'https://user:pw@example.com/mcp' }), /anahtar|key/i);
  await assert.rejects(connections.connect('ozel', { name: 'fal', url: 'https://example.com/mcp' }), /kullanılıyor|already used/);
  const keyed = await connections.connect('ozel', { name: 'Başka Yapay Zeka', url: 'https://ai.example.com/mcp', key: KEY });
  assert.equal(keyed.check, 'claude:baska-yapay-zeka');
  const keyless = await connections.connect('ozel', { name: 'Local Tool', url: 'http://localhost:8080/mcp' });
  const listed = (await connections.list()).connections.filter(item => item.custom);
  assert.deepEqual(listed.map(item => [item.id, item.connected, item.line]), [['ozel-baska-yapay-zeka', true, 'ai.example.com'], ['ozel-local-tool', true, 'localhost:8080']]);
  assert.equal(JSON.parse(await readFile(path.join(repo, '.mcp.json'), 'utf8')).mcpServers['local-tool'].headers, undefined);
  await connections.disconnect(keyed.id); await connections.disconnect(keyless.id);
  assert.equal((await connections.list()).connections.some(item => item.custom), false);
  assert.deepEqual(dotenv(await readFile(path.join(repo, '.env'), 'utf8')), {});
});

test('removing a Codex server drops its sub-tables and nothing else', () => {
  const text = '[mcp_servers.a]\nurl="https://a"\n\n[mcp_servers.a.env_http_headers]\nAuthorization="X"\n\n[mcp_servers.b]\nurl="https://b"\n';
  assert.deepEqual(toml(removeTomlServer(text, 'a')), { mcp_servers: { b: { url: 'https://b' } } });
  assert.deepEqual(toml(removeTomlServer(text, 'b')).mcp_servers.a.env_http_headers, { Authorization: 'X' });
});
