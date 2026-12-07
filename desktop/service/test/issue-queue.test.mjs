import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Issues } from '../issues.mjs';
import { IssueQueue, gitBaseline, commitSince } from '../issue-queue.mjs';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const temp = async name => { await mkdir(path.join(root, '.cache'), { recursive: true }); return mkdtemp(path.join(root, '.cache', name)); };
const until = async (check, ms = 15000) => { const end = Date.now() + ms; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await new Promise(resolve => setTimeout(resolve, 25)); } };
const gitRepo = async folder => {
  const run = (...args) => execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8' });
  run('init', '-q', '-b', 'main'); run('config', 'user.email', 'test@example.com'); run('config', 'user.name', 'Test'); run('config', 'core.autocrlf', 'false');
  await writeFile(path.join(folder, 'README.md'), 'ilk\n');
  run('add', '-A'); run('commit', '-q', '-m', 'ilk');
  return run;
};

test('The queue runs issues one by one: a finished one waits for review, a stuck one is marked and the next starts', async () => {
  const base = await temp('issue-queue-');
  const issues = await new Issues({ stateDir: base }).init();
  const [a, b, c] = ['Bir', 'İki', 'Üç'].map(title => issues.create({ title, assignee: 'agent:claude' }));
  const started = [], stopped = [], finished = [];
  let chat = 0;
  const queue = await new IssueQueue({
    stateDir: base, issues,
    begin: async issue => { const chatId = `chat-${++chat}`; return { chatId, baseline: { issue: issue.id }, go: async () => { started.push(issue.id); issues.sent(issue.id, { id: chatId, name: issue.title, agent: 'claude' }, 'queue'); } }; },
    interrupt: async chatId => { stopped.push(chatId); },
    finish: async (issue, chatId, baseline, stuck) => { finished.push([issue.id, baseline.issue, stuck]); return { commit: { hash: 'abc', files: 1 } }; },
  }).init();
  try {
    queue.start([a.id, b.id, c.id]);
    await until(() => started.length === 1);
    assert.deepEqual(started, [a.id], 'only the first starts');
    assert.equal(issues.get(a.id).status, 'in_progress');

    // The first chat's turn ends: its work is saved, it waits for review and the second starts.
    issues.chatTurn('chat-1', 'turn-completed'); queue.turn('chat-1', 'turn-completed');
    await until(() => started.length === 2);
    assert.equal(issues.get(a.id).status, 'in_review');
    assert.deepEqual(queue.list().items[0], { ...queue.list().items[0], state: 'review', commit: { hash: 'abc', files: 1 } });

    // The second asks the user something: nobody is there, so it is stopped, marked stuck and the third starts.
    queue.attention('chat-2', 'Ajanın size bir sorusu var.');
    await until(() => started.length === 3);
    assert.deepEqual(stopped, ['chat-2']);
    assert.equal(issues.get(b.id).status, 'todo');
    assert.match(issues.get(b.id).stuck.reason, /sorusu var/);
    assert.equal(issues.get(b.id).activity.at(-1).by, 'queue');
    assert.deepEqual(finished.map(item => item[2]), [false, true], 'the stuck one is saved as unfinished');

    // A turn that stops on its own is stuck too; then the queue is over.
    queue.turn('chat-3', 'turn-interrupted');
    await until(() => !queue.list().running);
    assert.deepEqual(queue.list().items.map(item => item.state), ['review', 'stuck', 'stuck']);
    assert.ok(queue.list().endedAt);

    // Sending the stuck issue again takes the mark off.
    issues.sent(b.id, { id: 'chat-9', name: 'İki', agent: 'claude' });
    assert.equal(issues.get(b.id).stuck, undefined);
  } finally { queue.close(); issues.close(); }
});

test('Stop lets the running issue finish and starts nothing new; a restart marks a half-run issue stuck', async () => {
  const base = await temp('issue-queue-stop-');
  const issues = await new Issues({ stateDir: base }).init();
  const [a, b] = ['Bir', 'İki'].map(title => issues.create({ title, assignee: 'agent:claude' }));
  const options = { stateDir: base, issues, begin: async () => ({ chatId: 'chat-1', baseline: null, go: async () => {} }), interrupt: async () => {}, finish: async () => ({}) };
  const queue = await new IssueQueue(options).init();
  queue.start([a.id, b.id], { limitMinutes: 30 });
  await until(() => queue.list().items[0].state === 'working');
  assert.equal(queue.list().limitMinutes, 30);
  queue.stop();
  assert.deepEqual(queue.list().items.map(item => item.state), ['working', 'skipped']);
  assert.throws(() => queue.clear(), /hâlâ çalışıyor|still running/);
  queue.close();
  await new Promise(resolve => setTimeout(resolve, 50));

  const again = await new IssueQueue(options).init();
  assert.equal(again.list().running, false);
  assert.equal(again.list().items[0].state, 'stuck');
  assert.match(issues.get(a.id).stuck.reason, /Stüdyo kapandı|Workshop closed/);
  again.clear();
  assert.deepEqual(again.list().items, []);
  again.close(); issues.close();
});

test('Only what changed during the issue is committed: the user\'s own changes and secrets stay out', async () => {
  const folder = await temp('issue-queue-git-');
  const run = await gitRepo(folder);
  await writeFile(path.join(folder, 'benim.txt'), 'kullanıcının yarım işi\n');
  const baseline = await gitBaseline(path.join(folder));
  assert.ok(baseline.files.has('benim.txt'));

  await mkdir(path.join(folder, 'oyun'), { recursive: true });
  await writeFile(path.join(folder, 'oyun', 'zipla.js'), 'export const yukseklik = 2;\n');
  await writeFile(path.join(folder, 'README.md'), 'ilk\nikinci\n');
  await writeFile(path.join(folder, '.env'), 'ANAHTAR=gizli\n');
  const commit = await commitSince(baseline, 'TOA-4: Zıplama');
  assert.equal(commit.files, 2);
  assert.match(run('log', '-1', '--format=%s'), /TOA-4: Zıplama/);
  assert.deepEqual(run('show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort(), ['README.md', 'oyun/zipla.js']);
  const left = run('status', '--porcelain').trim().split('\n').sort();
  assert.deepEqual(left, ['?? .env', '?? benim.txt']);

  // Nothing changed since: no commit.
  assert.deepEqual(await commitSince(await gitBaseline(folder), 'TOA-5: Boş'), { files: 0 });
  // A folder the surrounding repository ignores has no baseline.
  await mkdir(path.join(folder, 'kopya'), { recursive: true }); await writeFile(path.join(folder, '.gitignore'), 'kopya/\n');
  assert.equal(await gitBaseline(path.join(folder, 'kopya')), null);
});

test('The queue in the service: each issue in a new chat without permission prompts, its own commit, a question makes it stuck', async () => {
  const base = await temp('issue-queue-service-');
  const repo = path.join(base, 'repo'), home = path.join(base, 'home');
  await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(repo, 'ui'), { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html></html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [] }));
  const run = await gitRepo(repo);
  await writeFile(path.join(repo, 'benim.txt'), 'kullanıcının yarım işi\n');
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = (route, data, method) => fetch(service.origin + '/api' + route, { method: method || (data ? 'POST' : 'GET'), headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(async response => ({ status: response.status, body: await response.json() }));
  const issue = async id => (await call('/issues')).body.issues.find(item => item.id === id);
  try {
    const { body: a } = await call('/issues', { title: 'Birinci', description: 'write-file:bir.txt' });
    const { body: b } = await call('/issues', { title: 'Soru soran', description: 'ask-question', assignee: 'agent:claude' });
    const { body: c } = await call('/issues', { title: 'Üçüncü', description: 'write-file:uc.txt' });
    const started = await call('/issues/queue', { ids: [a.id, b.id, c.id], limitMinutes: 60 });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal((await issue(a.id)).assignee, 'agent:claude', 'an issue without an AI goes to Claude');

    await until(async () => !(await call('/issues/queue')).body.running, 30000);
    const queue = (await call('/issues/queue')).body;
    assert.deepEqual(queue.items.map(item => item.state), ['review', 'stuck', 'review'], JSON.stringify(queue.items));
    assert.equal(queue.items[0].commit.files, 1);

    const first = service.sessions.get(queue.items[0].chatId);
    assert.equal(first.permissionMode, 'bypassPermissions');
    const prompt = (await call(`/gui/${first.id}`)).body.messages.find(message => message.role === 'user');
    assert.match(JSON.stringify(prompt), /bilgisayar başında değil/);
    assert.notEqual(queue.items[0].chatId, queue.items[2].chatId, 'a new chat for each issue');

    assert.equal((await issue(a.id)).status, 'in_review');
    assert.match((await issue(a.id)).outcome.text, /bir\.txt hazır/);
    assert.equal((await issue(b.id)).status, 'todo');
    assert.ok((await issue(b.id)).stuck.reason);
    assert.equal((await issue(c.id)).status, 'in_review');

    // One commit per finished issue, the user's own file left as it was.
    assert.deepEqual(run('log', '--format=%s').trim().split('\n'), ['TOA-3: Üçüncü', 'TOA-1: Birinci', 'ilk']);
    assert.deepEqual(run('show', '--name-only', '--format=', 'HEAD~1').trim().split('\n'), ['bir.txt']);
    assert.equal(await readFile(path.join(repo, 'benim.txt'), 'utf8'), 'kullanıcının yarım işi\n');
    assert.match(run('status', '--porcelain'), /\?\? benim\.txt/);
  } finally { await service.close(); }
});
