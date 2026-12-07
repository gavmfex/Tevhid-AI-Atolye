import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachedImages, messageContent } from '../chat-images.mjs';
import { chatInstructions, REPLY_STYLE } from '../reply-style.mjs';
import { createService } from '../server.mjs';
import { sleep } from '../util.mjs';

// What a visual chat adds around the plain conversation: pictures as image blocks, a sub-agent's steps, the question
// tool in the chat rules and the cost of a turn. Fake Claude Code; no model is ever called.

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(20)]);

async function setup(name) {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', `${name}-`));
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  return repo;
}
const start = repo => createService({ repo, uiDir: path.join(repo, 'ui'), guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }), mcpOptions: { home: path.join(repo, 'home'), env: {} } });
const caller = service => async (pathname, body) => (await fetch(service.origin + '/api' + pathname, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).json();
const until = async check => { const end = Date.now() + 6000; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(25); } };

test('only paths on the last lines of a message count as attached pictures', () => {
  assert.deepEqual(attachedImages('Şuna bak\n\nC:\\a.png\n"C:\\b c.JPG"\nC:\\not.txt'), ['C:\\a.png', 'C:\\b c.JPG']);
  assert.deepEqual(attachedImages('/x/a.webp'), ['/x/a.webp']);
  assert.deepEqual(attachedImages('Şu dosya:\nC:\\a.png'), [], 'a line of words is not an attachment list');
  assert.deepEqual(attachedImages('C:\\a.png\n\nbu resme bak'), [], 'a path before the last paragraph is only mentioned');
});

test('a picture goes as an image block by its real type; what cannot be sent stays a path in the text', async () => {
  const repo = await setup('chat-images');
  const real = path.join(repo, 'gorsel.jpg'), fake = path.join(repo, 'yazi.png'), text = `Bak\n\n${real}\n${fake}\n${path.join(repo, 'yok.png')}`;
  await writeFile(real, png); await writeFile(fake, 'bu resim değil');
  const content = await messageContent(text);
  assert.equal(content[0].text, text, 'the paths stay in the text');
  assert.deepEqual(content.slice(1).map(block => block.source.media_type), ['image/png'], 'the bytes decide the type; the fake and the missing one are left out');
  assert.equal(await messageContent(`Bak\n\n${fake}`), `Bak\n\n${fake}`);
});

test('the chat rules send a question with choices to the question tool', () => {
  assert.match(REPLY_STYLE, /AskUserQuestion/);
  assert.match(REPLY_STYLE, /request_user_input/);
  assert.match(REPLY_STYLE, /without having followed your work/, 'a question explains its situation first');
  assert.match(REPLY_STYLE, /status summary/, 'a question opens with what was done and how it came out');
  assert.match(REPLY_STYLE, /every option has a description/);
  assert.doesNotMatch(REPLY_STYLE, /["'`]/, 'terminal chats pass the rules through PowerShell');
});

test('attached pictures reach Claude Code, a sub-agent leaves its steps on its task, and a question carries previews', async () => {
  const repo = await setup('chat-flow'), log = path.join(repo, 'fake.log'), image = path.join(repo, 'ek.png');
  await writeFile(image, png);
  process.env.FAKE_CLAUDE_LOG = log;
  const service = await start(repo);
  try {
    const call = caller(service);
    const chat = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Akış', cwd: repo });
    const loaded = () => call(`/gui/${chat.id}`), send = text => call(`/gui/${chat.id}/send`, { text });
    await send(`echo:Bak\n\n${image}`);
    const sent = async () => (await readFile(log, 'utf8').catch(() => '')).split('\n').filter(Boolean).map(line => JSON.parse(line)).find(entry => entry.images);
    await until(sent);
    assert.deepEqual((await sent()).images, [{ type: 'image/png', bytes: png.length }]);
    await until(async () => !(await loaded()).working);

    await send('sub-agent-steps');
    await until(async () => (await loaded()).tasks?.some(task => task.status === 'completed'));
    const [task] = (await loaded()).tasks;
    assert.deepEqual(task.steps.map(({ id, ...step }) => step), [
      { text: 'Sahneye bakıyorum.' },
      { tool: 'Read', detail: 'sahne.json', state: 'done' },
      { tool: 'Bash', detail: 'ls eksik', state: 'failed' },
    ]);
    await until(async () => !(await loaded()).working);

    await send('ask-preview');
    let card;
    await until(async () => { card = (await loaded()).messages.find(message => message.permission?.toolName === 'AskUserQuestion'); return !!card; });
    assert.match(card.permission.input.questions[0].options[0].preview, /Küçük kart/, 'the CLI is asked for HTML previews');
  } finally { delete process.env.FAKE_CLAUDE_LOG; await service.close(); }
});

test('a turn the agent starts by itself shows at work, also after its question is answered in own words', async () => {
  const repo = await setup('chat-self-turn');
  const service = await start(repo);
  try {
    const call = caller(service);
    const chat = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Kendiliğinden', cwd: repo });
    const loaded = () => call(`/gui/${chat.id}`), asked = message => message.permission?.toolName === 'AskUserQuestion', live = service.sessions.get(chat.id);
    await call(`/gui/${chat.id}/send`, { text: 'self-turn' });
    await until(async () => (await loaded()).messages.some(asked));
    const waiting = await loaded();
    assert.equal(waiting.working, true, 'the turn nobody sent counts as work');
    assert.equal(live.activity, 'waiting');

    await call(`/gui/${chat.id}/permission`, { requestId: waiting.messages.find(asked).permission.requestId, decision: 'answer', answers: { 'Hangi renk?': ['Yeşil olsun'] } });
    const answered = await loaded();
    assert.equal(answered.working, true, 'after the answer the chat does not look stopped');
    assert.equal(live.activity, 'working');
    assert.ok(answered.turnStarted, 'its time counts from this turn');
    assert.deepEqual((await call(`/gui/${chat.id}/send`, { text: 'echo:sırada' })).queued, true, 'a message waits for the turn, as in any other');

    await until(async () => (await loaded()).messages.some(message => message.role === 'user' && message.text === 'echo:sırada'));
    const texts = (await loaded()).messages.flatMap(message => message.blocks || []).map(block => block.text || '');
    assert.ok(texts.some(text => text.includes('Yeşil olsun')), 'the answer reached the agent');
    await until(async () => !(await loaded()).working);
    assert.equal(live.activity, 'idle');
  } finally { await service.close(); }
});

// "Soru kartında bir soru atlanınca öbür yanıtlar kaybolmasın" (2026-11-25): one question skipped among several still
// sends the others; Claude Code reads the skipped one as skipped, since it leaves a missing answer out unremarked.
test('a question skipped among others goes back marked, the other answers reach Claude Code', async () => {
  const repo = await setup('chat-skip-one'), log = path.join(repo, 'fake.log');
  process.env.FAKE_CLAUDE_LOG = log;
  const service = await start(repo);
  try {
    const call = caller(service);
    const chat = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Atlanan soru', cwd: repo });
    const loaded = () => call(`/gui/${chat.id}`), asked = message => message.permission?.toolName === 'AskUserQuestion';
    await call(`/gui/${chat.id}/send`, { text: 'ask-question' });
    await until(async () => (await loaded()).messages.some(asked));
    const requestId = (await loaded()).messages.find(asked).permission.requestId;
    const none = await call(`/gui/${chat.id}/permission`, { requestId, decision: 'answer', answers: { 'Hangi motor?': [], 'Hangi platformlar?': [] } });
    assert.match(JSON.stringify(none), /at least one|En az bir/, 'nothing answered is not an answer; Skip all is');
    await call(`/gui/${chat.id}/permission`, { requestId, decision: 'answer', answers: { 'Hangi motor?': ['Unity'], 'Hangi platformlar?': [] } });
    await until(async () => !(await loaded()).working);
    const decision = (await readFile(log, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(entry => entry.tool === 'AskUserQuestion').at(-1).decision;
    assert.equal(decision.behavior, 'allow', 'the card is answered, not declined');
    assert.deepEqual(decision.updatedInput.answers, { 'Hangi motor?': 'Unity', 'Hangi platformlar?': '(The user skipped this question.)' });
    const card = (await loaded()).messages.find(asked).permission;
    assert.equal(card.status, 'answered');
    assert.deepEqual(card.answers, { 'Hangi motor?': ['Unity'], 'Hangi platformlar?': [] }, 'the card shows the skipped one as skipped');
  } finally { delete process.env.FAKE_CLAUDE_LOG; await service.close(); }
});

test('a tool that returns a picture shows it in its card', async () => {
  const repo = await setup('chat-tool-image');
  const service = await start(repo);
  try {
    const call = caller(service);
    const chat = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Araç', cwd: repo });
    await call(`/gui/${chat.id}/send`, { text: 'tool-image' });
    let tool;
    await until(async () => { tool = (await call(`/gui/${chat.id}`)).messages.flatMap(message => message.blocks || []).find(block => block.id === 'shot-1'); return tool?.images?.length; });
    assert.ok(tool.images[0].endsWith('.png'));
    assert.deepEqual((await readFile(tool.images[0])).subarray(0, 4), Buffer.from([137, 80, 78, 71]));
    assert.match(tool.result, /Ekran alındı/);
    assert.doesNotMatch(tool.result, /iVBOR/, 'no base64 in the text');
    await until(async () => !(await call(`/gui/${chat.id}`)).working);
  } finally { await service.close(); }
});

test('Codex takes attached pictures as images, and what it makes, sees and gets from tools reach the chat', async () => {
  const repo = await setup('codex-images'), log = path.join(repo, 'codex.log'), image = path.join(repo, 'kale.png');
  await writeFile(image, png);
  process.env.FAKE_CODEX_LOG = log;
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), codexGuiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-codex.mjs')] }) });
  try {
    const call = caller(service);
    const asked = await service.sessions.create({ agent: 'codex', view: 'gui', name: 'Resimli', cwd: repo });
    await call(`/gui/${asked.id}/send`, { text: `Bak\n\n${image}\n${path.join(repo, 'yok.png')}` });
    const sent = async () => (await readFile(log, 'utf8').catch(() => '')).split('\n').filter(Boolean).map(line => JSON.parse(line)).find(entry => entry.images);
    await until(sent);
    assert.deepEqual((await sent()).images, [{ type: 'localImage', path: image }], 'a missing file stays a path in the text');

    const chat = await service.sessions.create({ agent: 'codex', view: 'gui', name: 'Üretim', cwd: repo });
    const blocks = async () => (await call(`/gui/${chat.id}`)).messages.flatMap(message => message.blocks || []);
    await call(`/gui/${chat.id}/send`, { text: `resim-uret:${image}` });
    await until(async () => (await blocks()).some(block => block.id === 'p1' && block.images?.length));
    const all = await blocks();
    assert.deepEqual(all.find(block => block.id === 'v1').input, { file_path: image });
    assert.equal(all.find(block => block.id === 'g1').done, true);
    assert.deepEqual(all.filter(block => block.type === 'image').map(block => block.path), [image], 'the made picture stands in the answer, once');
    assert.doesNotMatch(all.find(block => block.id === 'p1').result, /iVBOR/, 'no base64 in the text');
  } finally { delete process.env.FAKE_CODEX_LOG; await service.close(); }
});

test('a Windows path keeps its backslashes through Markdown, and code stays as written', async () => {
  const { keepPathSlashes } = await import('../../../src/desktop/remarkChatPaths.ts');
  assert.equal(keepPathSlashes('Bak: C:\\Users\\.codex\\a_b\\_x.png'), 'Bak: C:\\Users\\\\.codex\\a_b\\\\_x.png');
  assert.equal(keepPathSlashes('Yol `C:\\Users\\.codex`'), 'Yol `C:\\Users\\.codex`');
  assert.equal(keepPathSlashes('```\nC:\\Users\\.codex\n```'), '```\nC:\\Users\\.codex\n```');
  assert.equal(keepPathSlashes('C:\\\\Users\\\\.codex'), 'C:\\\\Users\\\\.codex', 'already doubled stays');
  assert.equal(keepPathSlashes('1\\. madde'), '1\\. madde', 'other escapes stay');
});

test('the chat rules keep paths for what cannot be shown', () => {
  const rules = chatInstructions(null);
  assert.match(rules, /do not repeat its path/);
  assert.match(rules, /Blender, FBX or GLB/);
  assert.doesNotMatch(REPLY_STYLE, /["'`]/);
});

test('a turn adds its own part of the running cost total, and a wrong old total is put right', async () => {
  const repo = await setup('chat-cost');
  process.env.FAKE_CLAUDE_COST = '0.25';
  const service = await start(repo);
  try {
    const call = caller(service);
    const chat = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Maliyet', cwd: repo });
    const session = service.sessions.get(chat.id);
    session.spend = { ms: 0, usd: 99, tokens: 0, turns: 7 };
    for (const [turns, usd] of [[8, 0.25], [9, 0.5], [10, 0.75]]) {
      await call(`/gui/${chat.id}/send`, { text: 'echo:tamam' });
      await until(() => session.spend.turns === turns);
      assert.equal(session.spend.usd, usd);
      await until(async () => !(await call(`/gui/${chat.id}`)).working);
    }
  } finally { delete process.env.FAKE_CLAUDE_COST; await service.close(); }
});
