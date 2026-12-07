import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Coordinator } from '../coordinator.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

// A stand-in for `claude -p --output-format json`: logs its arguments, reads the prompt and answers with a session.
const FAKE = `const fs = require('fs'); const args = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(args) + '\\n');
let input = ''; process.stdin.on('data', c => input += c); process.stdin.on('end', () => {
  const resume = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : null;
  if (resume === 'gone') { process.stdout.write(JSON.stringify({ type: 'result', is_error: true, result: 'No conversation found with session ID: gone' })); return; }
  process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: 'Tamam: ' + input.split('LATEST USER REQUEST:\\n')[1], session_id: resume || 'session-1' }));
});`;

async function setup(settings = {}) {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const dir = await mkdtemp(path.join(root, '.cache', 'coordinator-claude-'));
  const fake = path.join(dir, 'fake-claude.cjs'), log = path.join(dir, 'args.log');
  await writeFile(fake, FAKE);
  process.env.FAKE_LOG = log;
  const calls = [];
  const coordinator = await new Coordinator({
    repo: root, stateDir: path.join(dir, 'state'), context: () => ({}), settings: () => settings, toolOrigin: () => 'http://127.0.0.1:1',
    orientation: async () => '## Çalışma şeklim\n- Görselle anlatır.', claudeBinary: () => ({ file: process.execPath, args: [fake] }),
    execute: async (name, args, id) => { calls.push({ name, args, id }); return { ok: true }; },
  }).init();
  const runs = async () => (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  return { dir, coordinator, calls, runs };
}

test('the Claude assistant answers with only its own tools, on a small model, in a fresh conversation each time', async () => {
  const { coordinator, runs, dir } = await setup();
  assert.equal(coordinator.agent(), 'claude', 'Claude is the default');
  const first = await coordinator.ask({ id: 'one', text: 'Dün ne yaptım?' });
  assert.equal(first.status, 'completed');
  assert.equal(first.result, 'Tamam: Dün ne yaptım?');
  await coordinator.ask({ id: 'two', text: 'Peki bugün?' });
  const [a, b] = await runs();
  for (const args of [a, b]) {
    assert.equal(args[args.indexOf('--tools') + 1], '', 'no built-in tools');
    assert.equal(args[args.indexOf('--allowedTools') + 1], 'mcp__atolye');
    assert.ok(args.includes('--strict-mcp-config'));
    const mcp = JSON.parse(args[args.indexOf('--mcp-config') + 1]).mcpServers.atolye;
    assert.match(mcp.args[0], /coordinator-mcp\.mjs$/);
    assert.equal(mcp.env.ATOLYE_COORDINATOR_URL, 'http://127.0.0.1:1/coordinator-tool');
  }
  for (const args of [a, b]) {
    assert.ok(!args.includes('--resume'), 'earlier requests are not re-read');
    assert.ok(args.includes('--no-session-persistence'));
    assert.deepEqual([args[args.indexOf('--model') + 1], args[args.indexOf('--effort') + 1]], ['haiku', 'low'], 'economical by default');
  }
  assert.notEqual(JSON.parse(a[a.indexOf('--mcp-config') + 1]).mcpServers.atolye.env.ATOLYE_COORDINATOR_TOKEN, JSON.parse(b[b.indexOf('--mcp-config') + 1]).mcpServers.atolye.env.ATOLYE_COORDINATOR_TOKEN, 'each turn has its own key');
  assert.match(await readFile(path.join(dir, 'state', 'asistan', 'sistem.md'), 'utf8'), /You are Asistan[\s\S]*Görselle anlatır/);
  assert.equal(coordinator.toolKey, null, 'the key stops working when the turn ends');
  await assert.rejects(coordinator.toolCall('list_chats', {}), /No active/);
});

test('the strong assistant uses a larger model; Codex stays selectable', async () => {
  const { coordinator, runs } = await setup({ coordinatorEffort: 'high' });
  const result = await coordinator.ask({ id: 'strong', text: 'Selam' });
  assert.equal(result.status, 'completed', result.result);
  const [args] = await runs();
  assert.deepEqual([args[args.indexOf('--model') + 1], args[args.indexOf('--effort') + 1]], ['sonnet', 'medium']);
  const codex = (await setup({ coordinatorAgent: 'codex' })).coordinator;
  assert.equal(codex.agent(), 'codex');
});

test('tool calls run only during a turn and only for the assistant tools', async () => {
  const { coordinator, calls } = await setup();
  coordinator.active = { operationId: 'op', calls: new Map() };
  assert.deepEqual(await coordinator.toolCall('list_chats', null), { ok: true });
  assert.deepEqual(calls, [{ name: 'list_chats', args: {}, id: 'op' }]);
  await assert.rejects(coordinator.toolCall('delete_everything', {}), /unknown tool/);
  coordinator.active = null;
});
