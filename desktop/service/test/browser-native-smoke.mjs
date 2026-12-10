import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, unlink, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createService } from '../server.mjs';
import { sleep } from '../util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');

export async function serve(repo) {
  const native = event => process.stdout.write(JSON.stringify(event) + '\n');
  const service = await createService({
    repo, uiDir: path.join(root, 'dist'), stateDir: path.join(repo, 'state'), scratchDir: repo,
    nativeBrowser: process.env.ATOLYE_NATIVE_BROWSER === '1', native,
    codexGuiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-codex.mjs')] }),
  });
  const input = createInterface({ input: process.stdin });
  input.on('line', line => {
    if (line === 'quit') { void service.close().then(() => process.exit()); return; }
    service.nativeMessage(JSON.parse(line));
  });
  native({ type: 'ready', ...service.urls });
  await writeFile(path.join(repo, 'ready.json'), JSON.stringify({ origin: service.origin, token: service.token }));
}

async function until(check, description) {
  for (let deadline = Date.now() + 25000; Date.now() < deadline;) {
    const value = await check();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('Timed out waiting for ' + description);
}

async function smoke(executable) {
  assert.match(path.basename(executable), /browser-smoke/i, 'Use a smoke executable built with the isolated identifier.');
  assert.ok((await readFile(executable)).includes('com.tevhidmedya.atolye.browser-smoke'), 'The smoke executable must have the isolated Tauri identity.');
  const smokeRoot = path.join(root, '.cache', 'browser-smoke-runs');
  await mkdir(smokeRoot, { recursive: true });
  const repo = await mkdtemp(path.join(smokeRoot, 'trial-'));
  await mkdir(path.join(repo, 'workspace'), { recursive: true });
  await mkdir(path.join(repo, 'desktop', 'service'), { recursive: true });
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [] }));
  await writeFile(path.join(repo, 'desktop', 'service', 'main.mjs'), 'import { serve } from ' + JSON.stringify(import.meta.url) + ';\nawait serve(process.cwd());');
  const launch = spawn(executable, ['--repo', repo, '--show', 'workspace'], {
    cwd: repo, windowsHide: true, env: { ...process.env, FAKE_CODEX_LOG: path.join(repo, 'codex.log') },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  let client;
  try {
    const connection = await until(() => readFile(path.join(repo, 'ready.json'), 'utf8').then(JSON.parse, () => null), 'isolated Windows build');
    await writeFile(path.join(repo, 'ready.json'), '{}');
    const call = async (route, body) => {
      const response = await fetch(connection.origin + '/api' + route, {
        method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + connection.token, 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
      });
      const data = await response.json();
      assert.ok(response.ok, route + ' ' + JSON.stringify(data));
      return data;
    };
    const chat = await call('/sessions', { agent: 'codex', view: 'gui', name: 'Tarayıcı doğrulama', cwd: repo });
    const route = '/browser/chats/' + chat.id;
    assert.equal((await call(route)).available, true);
    await call('/gui/' + chat.id + '/send', { text: 'interrupt-me' });
    const config = await until(async () => {
      const log = await readFile(path.join(repo, 'codex.log'), 'utf8').catch(() => '');
      if (!log.includes('turn/start')) return null;
      const entry = log.trim().split('\n').map(JSON.parse).find(event => event.method === 'thread/start');
      return entry?.params.config['mcp_servers.atolye'];
    }, 'Codex MCP session');
    client = new Client({ name: 'browser-smoke', version: '1.0.0' });
    await client.connect(new StdioClientTransport({ command: config.command, args: config.args, env: { ...process.env, ...config.env } }));
    assert.ok((await client.listTools()).tools.some(item => item.name === 'browser_read'));
    const tool = async (name, args) => {
      const reply = await client.callTool({ name: 'browser_' + name, arguments: args }, undefined, { timeout: 150000 });
      assert.equal(!!reply.isError, false, name + ': ' + reply.content[0].text.slice(0, 350));
      return JSON.parse(reply.content[0].text);
    };
    const open = tool('open', { url: 'https://example.com/' });
    const allow = async origin => {
      const approval = await until(async () => (await call(route)).approvals.find(item => item.origin === origin), origin + ' approval');
      assert.equal(approval.kind, 'site');
      await call(route, { op: 'approve', id: approval.id, allow: true });
    };
    await allow('https://example.com');
    const { id: tab } = await open;
    const layout = await call(route, { op: 'layout', tab, window: 'workspace', lease: 'smoke', bounds: { x: 260, y: 110, width: 450, height: 380 } });
    console.log('Windows panel opened, docked fallback:', layout.fallback);
    assert.match((await tool('read', { tab })).text, /documentation examples/i);
    const ax = await tool('read', { tab, format: 'accessibility' });
    assert.ok(ax.nodes.some(node => /example domain|documentation examples/i.test(node.name)));
    const image = await tool('screenshot', { tab });
    assert.ok(image.path.endsWith('.png'));
    await unlink(image.path);
    const navigate = tool('navigate', { tab, url: 'https://www.w3.org/' });
    await allow('https://www.w3.org');
    await navigate;
    const download = await tool('download', { tab, url: 'https://www.w3.org/robots.txt' });
    assert.equal(path.dirname(download.path).replace(/^\\\\\?\\/, '').toLowerCase(), path.join(repo, 'indirilenler').toLowerCase());
    assert.match(await readFile(download.path, 'utf8'), /user-agent/i);
    await unlink(download.path);
    await tool('close', { tab });
    console.log('Codex MCP opened an HTTPS page, read text and accessibility, captured a PNG and downloaded robots.txt.');
  } finally {
    await client?.close();
    if (launch.exitCode === null) {
      const closed = once(launch, 'exit');
      launch.kill();
      await closed;
    }
    await Promise.all(['ready.json', 'codex.log'].map(file => unlink(path.join(repo, file)).catch(() => {})));
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const executable = process.argv[2];
  if (!executable) throw new Error('Pass the isolated browser-smoke executable.');
  await smoke(path.resolve(executable));
}
