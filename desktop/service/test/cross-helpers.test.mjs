import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CrossHelpers, MAX_CROSS, helperMode } from '../cross-helpers.mjs';
import { applyHelper } from '../helpers.mjs';
import { sleep } from '../util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');

test('a helper takes its opener\'s reach in the other agent\'s words', () => {
  assert.equal(helperMode('codex', 'bypassPermissions'), 'full-access');
  assert.equal(helperMode('codex', 'plan'), 'read-only');
  assert.equal(helperMode('codex', 'acceptEdits'), 'auto');
  assert.equal(helperMode('codex', 'default'), 'auto');
  assert.equal(helperMode('claude', 'full-access'), 'bypassPermissions');
  assert.equal(helperMode('claude', 'read-only'), 'plan');
  assert.equal(helperMode('claude', 'auto'), 'acceptEdits');
});

test('cross helpers run on their opener\'s cards: images, failures, the limit and the end with the opener', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const folder = await mkdtemp(path.join(root, '.cache', 'cross-helpers-'));
  const codexHome = path.join(folder, 'codex-home');
  const previous = process.env.CODEX_HOME;
  process.env.CODEX_HOME = codexHome;
  const session = { id: 'chat-1', name: 'Mescid', agent: 'claude', cwd: folder, helpers: [] };
  let changes = 0;
  const sessions = { items: new Map([[session.id, session]]), helperEvent: (target, event) => { if (applyHelper(target, event)) changes++; } };
  let mode = 'acceptEdits';
  const helpers = new CrossHelpers({ sessions, settings: () => ({ permissionMode: mode }), binaries: { claude: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }), codex: () => ({ file: process.execPath, args: [path.join(here, 'fake-codex.mjs')] }) }, repo: folder, codexHome, waitMs: 8000 });
  try {
    // A Codex image job: the images it made come back with full paths, and show on the card's result.
    const drawn = await helpers.run(session, { agent: 'codex', task: 'Mescid için görsel çiz', name: 'Mescid konsepti' });
    assert.equal(drawn.state, 'done'); assert.equal(drawn.mode, 'auto');
    assert.equal(drawn.images.length, 1); assert.ok(existsSync(drawn.images[0])); assert.ok(drawn.images[0].startsWith(codexHome));
    const card = session.helpers.find(item => item.id === drawn.id);
    assert.equal(card.agent, 'codex'); assert.equal(card.kind, 'Codex'); assert.equal(card.task, 'Mescid konsepti'); assert.ok(card.result.includes(drawn.images[0]));
    // A failed job says why and its card fails.
    const broken = await helpers.run(session, { agent: 'codex', task: 'bozuk iş' });
    assert.equal(broken.state, 'failed'); assert.match(broken.result, /bozuldu/);
    assert.equal(session.helpers.find(item => item.id === broken.id).state, 'failed');
    await assert.rejects(helpers.run(session, { agent: 'codex', task: '  ' }), /task|işi/);
    // At most MAX_CROSS at once per chat.
    helpers.waitMs = 50;
    const slow = [];
    for (let index = 0; index < MAX_CROSS; index++) slow.push(await helpers.run(session, { agent: 'claude', task: `yavaş iş ${index}` }));
    assert.ok(slow.every(item => item.state === 'working'));
    await assert.rejects(helpers.run(session, { agent: 'codex', task: 'bir tane daha' }), new RegExp(`${MAX_CROSS}`));
    // The opener's agent closes: its helpers stop with it.
    helpers.release(session.id);
    const end = Date.now() + 8000;
    while (helpers.working(session.id).length && Date.now() < end) await sleep(25);
    assert.equal(helpers.working(session.id).length, 0);
    assert.ok(slow.every(item => session.helpers.find(card => card.id === item.id).state === 'stopped'));
    // Read-only openers give read-only helpers; another chat cannot read this chat's helper.
    mode = 'plan';
    helpers.waitMs = 8000;
    const looked = await helpers.run(session, { agent: 'codex', task: 'yalnız bak' });
    assert.equal(looked.mode, 'read-only');
    await assert.rejects(helpers.result({ id: 'chat-2' }, { id: looked.id }), /helper|yardımcı/);
    assert.ok(changes > 0);
  } finally { if (previous === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = previous; }
});

test('a stopped helper stays stopped, never starts after its opener closed, and its result outlives a restart', { timeout: 10000 }, async t => {
  // The production timer is unref'ed so it cannot keep a stopped service alive.
  const keepAlive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(keepAlive));
  const session = { id: 'chat-1', name: 'Mescid', agent: 'claude', cwd: root, helpers: [] };
  const sessions = { items: new Map([[session.id, session]]), helperEvent: (target, event) => applyHelper(target, event) };
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const marker = path.join(await mkdtemp(path.join(root, '.cache', 'cross-stop-')), 'started');
  let release = null;
  const helpers = new CrossHelpers({ sessions, settings: () => ({ permissionMode: 'acceptEdits' }), claudeMcpFile: () => new Promise(resolve => { release = resolve; }), binaries: { claude: () => ({ file: process.execPath, args: ['-e', `require('fs').writeFileSync(${JSON.stringify(marker)}, '1')`] }), codex: () => ({ file: process.execPath, args: ['-e', ''] }) }, repo: root, waitMs: 50 });
  // Stopped while it waits for its settings: the process is never started.
  const waiting = await helpers.run(session, { agent: 'claude', task: 'bekleyen iş' });
  assert.equal(waiting.state, 'working');
  helpers.release(session.id);
  release(null);
  const ended = await helpers.result(session, { id: waiting.id });
  assert.equal(ended.state, 'stopped'); await sleep(200); assert.equal(existsSync(marker), false, 'No process was started.');
  // A stopped job whose CLI wrote a text before it ended is not done.
  const job = { id: 'cross-x', sessionId: session.id, agent: 'codex', state: 'working', stopped: true, images: [] };
  helpers.finish(session, job, { error: false, text: 'ara metin' });
  assert.equal(job.state, 'stopped');
  // After a restart the job table is empty; the saved card answers.
  const restarted = new CrossHelpers({ sessions, settings: () => ({}), binaries: {}, repo: root });
  const saved = await restarted.result(session, { id: waiting.id });
  assert.equal(saved.state, 'stopped'); assert.match(saved.result, /durduruldu|stopped/);
  await assert.rejects(restarted.result(session, { id: 'cross-yok' }), /helper|yardımcı/);
});
