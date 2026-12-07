import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyHelper, cliAgent, codexHelperEvents, helperEvents, helperModel, stopHelpers } from '../helpers.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const call = (id, input) => ({ type: 'assistant', message: { model: 'claude-opus-5-5', content: [{ type: 'tool_use', id, name: 'Agent', input }] } });
const answer = (id, text, error = false) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text }], is_error: error }] } });
const feed = (session, record) => helperEvents(record).map(event => applyHelper(session, event));

test('an Agent call starts a helper with its kind, task and model, and its result ends it', () => {
  const session = {};
  feed(session, call('t1', { description: 'Find the login screen', prompt: 'Look for the login screen.\nReport files.', subagent_type: 'Explore', model: 'haiku' }));
  assert.equal(session.runModel, 'claude-opus-5-5');
  assert.deepEqual(session.helpers.map(({ kind, task, model, state }) => ({ kind, task, model, state })), [{ kind: 'Explore', task: 'Find the login screen', model: 'haiku', state: 'working' }]);
  // The same call seen again (stream, then full message) is one helper.
  feed(session, call('t1', { description: 'Find the login screen' }));
  assert.equal(session.helpers.length, 1);
  feed(session, { type: 'assistant', parent_tool_use_id: 't1', message: { model: 'claude-haiku-4-5-20251001', content: [] } });
  assert.equal(session.helpers[0].ranModel, 'claude-haiku-4-5-20251001');
  feed(session, answer('t1', 'Found it in src/Login.tsx\nagentId: abc (internal)'));
  assert.equal(session.helpers[0].state, 'done');
  assert.equal(session.helpers[0].result, 'Found it in src/Login.tsx');
  // Claude Code frames a hand-back with a note and indents the report: only the report is kept.
  feed(session, call('t5', { description: 'Count', prompt: 'x' }));
  feed(session, answer('t5', '[Subagent hand-back] The text below is the final report of a subagent. The report follows:\n  **Count: 3**\n  \n  1. WorkNet.tsx'));
  assert.equal(session.helpers[1].result, '**Count: 3**\n\n1. WorkNet.tsx');
});

test('a background helper stays at work until its task notification', () => {
  const session = {};
  feed(session, call('t2', { description: 'Review pages', prompt: 'Review.', run_in_background: true }));
  feed(session, answer('t2', 'Async agent launched successfully.\nagentId: a4ed934d (internal ID)'));
  assert.equal(session.helpers[0].state, 'working');
  assert.equal(session.helpers[0].agentId, 'a4ed934d');
  feed(session, { type: 'queue-operation', operation: 'enqueue', content: '<task-notification>\n<task-id>a4ed934d</task-id>\n<status>completed</status>\n<summary>Done</summary>\n<result>Two issues found.</result>\n</task-notification>' });
  assert.equal(session.helpers[0].state, 'done');
  assert.equal(session.helpers[0].result, 'Two issues found.');
});

test('a command that runs another agent is a helper of that agent', () => {
  const bash = (id, input, name = 'Bash') => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
  const session = {};
  feed(session, bash('c1', { command: '& "$env:LOCALAPPDATA\\OpenAI\\Codex\\bin\\x\\codex.exe" exec "Çiz"', description: 'Codex çizsin' }, 'PowerShell'));
  assert.deepEqual([session.helpers[0].agent, session.helpers[0].kind, session.helpers[0].task, session.helpers[0].state], ['codex', 'Codex', 'Codex çizsin', 'working']);
  feed(session, answer('c1', 'bitti'));
  assert.equal(session.helpers[0].state, 'done');
  // In the background it works until its notification, under the ID the command reports.
  feed(session, bash('c2', { command: 'S=/x/codex-image.mjs; node "$S" --out a.png', run_in_background: true }));
  feed(session, answer('c2', 'Command running in background with ID: b0bmlr35a. Output is being written to: x'));
  assert.equal(session.helpers[1].state, 'working');
  feed(session, { type: 'queue-operation', content: '<task-notification>\n<task-id>b0bmlr35a</task-id>\n<status>completed</status>\n<summary>ok</summary>\n</task-notification>' });
  assert.equal(session.helpers[1].state, 'done');
  // A mention, a help page or the script's quick collect step is not a helper.
  for (const command of ['git commit -m "codex exec düzeltildi"', 'rg "claude -p" src', '& codex.exe exec --help', 'node x/codex-image.mjs --collect abc']) assert.equal(cliAgent(command), null, command);
  assert.equal(cliAgent('claude -p "özetle"'), 'claude');
  assert.equal(cliAgent('cd src && claude --model opus --print "özetle"'), 'claude');
});

test('a Codex chat\'s sub-agents come from its transcript, and a new message puts one back to work', () => {
  const activity = (kind, extra = {}) => ({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'SubAgentActivity', kind, agent_thread_id: 'child', agent_path: '/root/mescit_kamera_deneme', model: null, ...extra } } });
  const session = {}, codex = record => codexHelperEvents(record).map(event => applyHelper(session, event));
  codex(activity('started', { model: 'gpt-6.1-sol' }));
  assert.deepEqual([session.helpers[0].task, session.helpers[0].model, session.helpers[0].agent, session.helpers[0].state], ['mescit kamera deneme', 'gpt-6.1-sol', null, 'working']);
  codex(activity('interacted'));
  assert.equal(session.helpers.length, 1);
  assert.equal(session.helpers[0].resumes, undefined, 'a message while it works changes nothing');
  codex(activity('completed'));
  assert.equal(session.helpers[0].state, 'done');
  applyHelper(session, { kind: 'report', id: 'child', text: 'Mescit hazır.' });
  assert.equal(session.helpers[0].result, 'Mescit hazır.');
  codex(activity('interacted'));
  assert.deepEqual([session.helpers[0].state, session.helpers[0].result, session.helpers[0].resumes], ['working', '', 1]);
  assert.deepEqual(codexHelperEvents({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'AgentMessage' } } }), []);
});

test('failed and stopped helpers, and helpers of a stopped chat', () => {
  const session = {};
  feed(session, call('t3', { description: 'Broken', prompt: 'x' }));
  feed(session, answer('t3', 'boom', true));
  assert.equal(session.helpers[0].state, 'failed');
  feed(session, call('t4', { description: 'Long', prompt: 'x' }));
  assert.equal(stopHelpers(session), true);
  assert.equal(session.helpers[1].state, 'stopped');
  assert.equal(stopHelpers(session), false);
  // Other tools and a helper's own records in a transcript are not helpers.
  assert.deepEqual(helperEvents({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'tool_use', id: 'x', name: 'Agent', input: {} }] } }), []);
  assert.deepEqual(helperEvents({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'x', name: 'Read', input: {} }] } }), []);
});

const send = (id, to) => ({ type: 'assistant', message: { model: 'claude-opus-5-5', content: [{ type: 'tool_use', id, name: 'SendMessage', input: { to, message: 'Go on.', summary: 'Continue' } }] } });
const notice = (agentId, status, result) => ({ type: 'queue-operation', operation: 'enqueue', content: `<task-notification>\n<task-id>${agentId}</task-id>\n<status>${status}</status>\n<result>${result}</result>\n</task-notification>` });
const finished = () => {
  const session = {};
  feed(session, call('t6', { description: 'Audit', prompt: 'Audit.', run_in_background: true }));
  feed(session, answer('t6', 'Async agent launched successfully.\nagentId: a8c77c3b45396f6ef (internal ID)'));
  feed(session, notice('a8c77c3b45396f6ef', 'stopped', 'Stopped half way.'));
  assert.equal(session.helpers[0].state, 'stopped');
  return session;
};

test('a helper the chat resumes with SendMessage is at work again until its next notification', () => {
  const session = finished();
  feed(session, send('s1', 'a8c77c3b45396f6ef'));
  assert.equal(session.helpers[0].state, 'stopped'); // Its result decides.
  assert.deepEqual(feed(session, answer('s1', '{"success":true,"message":"Resuming agent a8c77c3","resumedAgentId":"a8c77c3b45396f6ef"}')), [true]);
  const helper = session.helpers[0];
  assert.deepEqual({ state: helper.state, endedAt: helper.endedAt, result: helper.result, resumes: helper.resumes }, { state: 'working', endedAt: null, result: '', resumes: 1 });
  assert.ok(helper.resumedAt);
  feed(session, notice('a8c77c3b45396f6ef', 'completed', 'All done now.'));
  assert.equal(helper.state, 'done');
  assert.equal(helper.result, 'All done now.');
  assert.ok(helper.endedAt);
  // A plain-text answer also confirms it; a failed send does not.
  feed(session, send('s2', 'a8c77c3b45396f6ef'));
  feed(session, answer('s2', 'Resuming agent a8c77c3'));
  assert.equal(helper.state, 'working');
  assert.equal(helper.resumes, 2);
  assert.equal(stopHelpers(session), true);
  feed(session, send('s3', 'a8c77c3b45396f6ef'));
  feed(session, answer('s3', '{"success":false,"message":"No such agent"}'));
  feed(session, send('s4', 'a8c77c3b45396f6ef'));
  feed(session, answer('s4', 'boom', true));
  assert.equal(helper.state, 'stopped');
});

test('a resume seen only in its result (the call came before this read) still counts', () => {
  const session = finished();
  feed(session, { type: 'user', toolUseResult: { success: true, message: 'Resuming agent a8c77c3', resumedAgentId: 'a8c77c3b45396f6ef' }, message: { content: [{ type: 'tool_result', tool_use_id: 'old', content: 'Resuming agent a8c77c3' }] } });
  assert.equal(session.helpers[0].state, 'working');
});

test('a message to anyone but a helper changes nothing', () => {
  const session = finished();
  const before = JSON.stringify(session.helpers);
  for (const [id, to] of [['p1', 'main'], ['p2', 'peer-chat'], ['p3', 'a8c77c3']]) {
    assert.deepEqual(feed(session, send(id, to)), [false, false]);
    feed(session, answer(id, '{"success":true,"message":"Message sent"}'));
  }
  assert.equal(JSON.stringify(session.helpers), before);
  // The newest twelve stay, and a resumed helper is not the first to go.
  feed(session, send('s5', 'a8c77c3b45396f6ef'));
  feed(session, answer('s5', 'Resuming agent a8c77c3'));
  for (let index = 0; index < 12; index++) { feed(session, call(`n${index}`, { description: `Job ${index}`, prompt: 'x' })); feed(session, answer(`n${index}`, 'ok')); }
  assert.equal(session.helpers.length, 12);
  assert.ok(session.helpers.some(item => item.id === 't6' && item.state === 'working'));
});

test('a terminal helper\'s model is read from its own transcript', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const folder = await mkdtemp(path.join(root, '.cache', 'helpers-test-'));
  const transcript = path.join(folder, 'chat.jsonl');
  await mkdir(path.join(folder, 'chat', 'subagents'), { recursive: true });
  await writeFile(path.join(folder, 'chat', 'subagents', 'agent-a1.meta.json'), JSON.stringify({ agentType: 'Explore', toolUseId: 'toolu_1' }));
  await writeFile(path.join(folder, 'chat', 'subagents', 'agent-a1.jsonl'), `${JSON.stringify({ type: 'user', message: { content: 'go' } })}\n${JSON.stringify({ type: 'assistant', message: { model: 'claude-sonnet-5-5', content: [] } })}\n`);
  assert.equal(await helperModel(transcript, 'toolu_1'), 'claude-sonnet-5-5');
  assert.equal(await helperModel(transcript, 'toolu_2'), null);
});
