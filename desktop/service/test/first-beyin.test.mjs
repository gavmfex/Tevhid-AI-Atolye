// İlk Beyin (first-beyin.mjs): the first run opens one Beyin as soon as an agent is signed in, the tour sends it
// "Bana Atölye'yi tanıt" once, and a computer that already had a Beyin, or an older install, gets neither.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FirstBeyin } from '../first-beyin.mjs';

function setup({ agents = [] } = {}) {
  const items = new Map(), sent = [];
  const state = { agents };
  const make = async stateDir => new FirstBeyin({
    sessions: { items }, stateDir,
    agents: async () => state.agents,
    create: async ({ agent, name }) => { const id = `chat-${items.size + 1}`; items.set(id, { id, agent, name }); return { id }; },
    mark: async (id, on) => { items.get(id).conductor = on; },
    send: async (session, text) => { sent.push([session.id, text]); },
  });
  return { items, sent, state, make };
}
const dir = () => mkdtemp(path.join(os.tmpdir(), 'first-beyin-'));

test('waits for an agent, opens one Beyin, introduces it once', async () => {
  const { items, sent, state, make } = setup();
  const first = await make(await dir());
  assert.equal((await first.ensure()).reason, 'no-agent');
  assert.equal((await first.introduce('Bana Atölye\'yi tanıt')).sent, false, 'nothing to introduce yet');
  // A later launch still waits for the agent; then Claude signs in.
  assert.equal((await first.ensure({ waiting: true })).reason, 'no-agent');
  state.agents = [{ name: 'codex', signedIn: true }, { name: 'claude', signedIn: true }];
  const [a, b] = await Promise.all([first.ensure({ waiting: true }), first.ensure()]);
  assert.equal(a.reason, 'opened'); assert.equal(b.beyin, a.beyin); assert.equal(items.size, 1, 'two calls open one chat');
  assert.equal(items.get(a.beyin).agent, 'claude');
  assert.equal((await first.introduce('Bana Atölye\'yi tanıt')).sent, true);
  assert.equal((await first.introduce('Bana Atölye\'yi tanıt')).sent, false, 'once only');
  assert.deepEqual(sent, [[a.beyin, 'Bana Atölye\'yi tanıt']]);
  // The user takes the mark away: no Beyin is forced back; a click opens one, which is not introduced again.
  items.get(a.beyin).conductor = false;
  assert.equal((await first.ensure()).reason, 'done');
  const asked = await first.ensure({ ask: true });
  assert.equal(asked.reason, 'opened');
  assert.equal((await first.introduce('Bana Atölye\'yi tanıt')).sent, false);
  assert.equal(sent.length, 1);
});

test('a Beyin the user already had is kept and never sent the introduction', async () => {
  const { items, sent, make } = setup({ agents: [{ name: 'claude', signedIn: true }] });
  items.set('old', { id: 'old', conductor: true });
  const first = await make(await dir());
  assert.deepEqual(await first.ensure(), { beyin: 'old', opened: false, reason: 'exists' });
  assert.equal((await first.introduce('Bana Atölye\'yi tanıt')).sent, false);
  assert.equal(items.size, 1); assert.equal(sent.length, 0);
});

test('an older install without the file is left alone at launch', async () => {
  const { items, make } = setup({ agents: [{ name: 'claude', signedIn: true }] });
  const first = await make(await dir());
  assert.equal((await first.ensure({ waiting: true })).reason, 'idle');
  assert.equal(items.size, 0);
});
