import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { changedImage, checkedImage, lastRun, resultKind, summaryLines, writtenFiles } from '../results.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');

test('the work decides what to capture: the role first, then the chat’s words', () => {
  assert.equal(resultKind({ firstPrompt: 'Karakteri modelle ve rigle' }), 'blender');
  assert.equal(resultKind({ firstPrompt: 'Emülatörde FPS iyileştirmesi yap' }), 'android');
  assert.equal(resultKind({ firstPrompt: 'Ana menü ve envanter ekranını sahneye yerleştir' }), 'unity');
  assert.equal(resultKind({ firstPrompt: 'Bir şey yaz' }, ['blender']), 'blender');
  assert.equal(resultKind({ firstPrompt: 'README dosyasını düzelt' }), null);
  assert.equal(changedImage([{ path: 'Assets/a.png', status: 'M' }, { path: 'b.cs', status: 'M' }], 'C:/Oyun'), path.join('C:/Oyun', 'Assets/a.png'));
  assert.equal(changedImage([{ path: 'x.png', status: 'D' }], 'C:/Oyun'), null);
  // The picture the agent opened in its last turn is its visual check; an earlier turn's does not count.
  const read = file => ({ type: 'tool', name: 'Read', input: { file_path: file } });
  const turns = [{ role: 'user', text: 'a' }, { role: 'assistant', blocks: [read('eski.png')] }, { role: 'user', text: 'b' }, { role: 'assistant', blocks: [read('kod.ts'), read('kart.png'), { type: 'text', text: 'Tamam' }] }];
  assert.equal(checkedImage(turns, 'C:/Oyun'), path.resolve('C:/Oyun', 'kart.png'));
  assert.equal(checkedImage(turns.slice(0, 3), 'C:/Oyun'), null);
  assert.deepEqual(summaryLines('Yapılanlar:\n- Menü eklendi.\n* **İkonlar** yerleşti\nson'), ['Menü eklendi.', 'İkonlar yerleşti']);
});

test('the last build or run the agent did, and whether it worked', () => {
  const bash = (command, result = '', isError = false) => ({ type: 'tool', name: 'Bash', input: { command }, result, isError, done: true });
  const said = (...blocks) => ({ role: 'assistant', blocks });
  assert.equal(lastRun([said(bash('ls build/'), bash('git log --oneline'))]), null);
  assert.deepEqual(lastRun([said(bash('cd android && ./gradlew assembleDebug', 'BUILD SUCCESSFUL'), bash('cat build.log'))]),
    { kind: 'build', command: './gradlew assembleDebug', ok: true, error: null });
  const failed = lastRun([said(bash('npm run build', '> vite build\nsrc/App.tsx(3,1): error TS2304: Cannot find name x\nexit 1', true))]);
  assert.equal(failed.ok, false);
  assert.equal(failed.error, 'src/App.tsx(3,1): error TS2304: Cannot find name x');
  // The newest one counts: a run after the build.
  assert.equal(lastRun([said(bash('npm run build')), said(bash('adb install -r app.apk && adb shell am start -n x/.Main'))]).kind, 'run');
  assert.equal(lastRun([said({ type: 'tool', name: 'mcp__unity__build_player', input: {}, isError: true, result: 'Build failed', done: true })]).kind, 'build');
  // A command still running is not a result yet.
  assert.equal(lastRun([said({ ...bash('dotnet build'), done: false })]), null);
});

test('a finished task in a net keeps its result with what was done', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'results-'));
  const repo = path.join(base, 'repo'), home = path.join(base, 'home');
  await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(repo, 'ui'), { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html></html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [] }));
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } },
    guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }), summarizer: async () => '- Dosya yazıldı.\n- Selam verildi.' });
  const call = (route, data) => fetch(service.origin + '/api' + route, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(response => response.json());
  const until = async check => { const end = Date.now() + 8000; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await new Promise(resolve => setTimeout(resolve, 25)); } };
  try {
    const { chats } = await call('/networks', { goal: 'Bir dosya yaz', branches: [{ agent: 'claude', text: 'merhaba.txt dosyasını yaz' }] });
    const chat = service.sessions.get(chats[0]);
    await until(async () => (await call(`/gui/${chat.id}`)).messages.some(message => message.permission?.status === 'pending'));
    const pending = (await call(`/gui/${chat.id}`)).messages.find(message => message.permission?.status === 'pending');
    await call(`/gui/${chat.id}/permission`, { requestId: pending.permission.requestId, decision: 'allow' });
    await until(() => chat.result?.summary);
    assert.deepEqual(chat.result.summary, ['Dosya yazıldı.', 'Selam verildi.']);
    assert.equal(chat.result.version, chat.completionVersion);
    assert.equal(chat.result.image, null, 'nothing to capture for writing a text file');
  } finally { await service.close(); }
});

test('the files a chat wrote in its last turn, resolved from its folder', () => {
  const turns = [
    { role: 'assistant', blocks: [{ type: 'tool', name: 'Write', input: { file_path: 'eski.html' } }] },
    { role: 'user', text: 'maket yap' },
    { role: 'assistant', blocks: [{ type: 'tool', name: 'Write', input: { file_path: 'workspace/maketler/genel/menu.html' } }, { type: 'tool', name: 'Edit', input: { file_path: 'C:/x/hata.html' }, isError: true }, { type: 'tool', name: 'FileChange', input: { changes: [{ path: 'C:/x/b.css' }] } }] },
  ];
  assert.deepEqual(writtenFiles(turns, 'C:/Oyun'), [path.resolve('C:/Oyun', 'workspace/maketler/genel/menu.html'), path.resolve('C:/x/b.css')]);
});
