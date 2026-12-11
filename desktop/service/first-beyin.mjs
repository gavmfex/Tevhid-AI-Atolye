import path from 'node:path';
import { readJson, saveJson } from './util.mjs';

// İlk Beyin (2026-12-11): the first run should not ask the user to mark a chat as Beyin by hand. When there is no
// Beyin chat (conductor.mjs, sessions.mjs setConductor) and Claude Code or Codex is signed in, one visual chat named
// "Beyin" opens and gets the mark: Claude when it is signed in, else Codex. This happens once per computer
// (first-beyin.json): a user who later takes the mark away or deletes the chat does not get one forced on them again;
// the welcome tour then offers a button, and only that click (`ask: true`) opens another.
// The first run without an agent leaves `waiting` in the file: later launches (`waiting: true` from the app) and the
// tour try again until an agent is signed in, while an older install that never had the file is left alone.
// Once that first Beyin is open, the tour's Beyin step sends it "Bana Atölye'yi tanıt" (introduce): only to the
// chat this module opened, and only once (`introduced`), so a user who already had a Beyin never gets it sent.

export class FirstBeyin {
  /** `agents`: Readiness.agentStates; `create`: the service's createChat; `mark`: sessions.setConductor. */
  /** `send`: writes a message into the chat as the user would (opening it again first when it was closed). */
  constructor({ sessions, agents, create, mark, send = null, stateDir = null }) {
    Object.assign(this, { sessions, agents, create, mark, send });
    this.file = stateDir ? path.join(stateDir, 'first-beyin.json') : null;
    this.running = null;
    this.introducing = null;
  }

  current() { for (const item of this.sessions.items.values()) if (item.conductor === true && !item.archived) return item; return null; }
  async state() { return this.file ? await readJson(this.file, null) : null; }
  async done() { return !!(await this.state())?.id; }
  // `introduced` outlives a later Beyin: the introduction goes once per computer.
  async remember(id, extra = {}) {
    if (!this.file) return;
    const { introduced } = (await this.state()) ?? {};
    await saveJson(this.file, { at: new Date().toISOString(), id, ...(introduced ? { introduced } : {}), ...extra });
  }

  /**
   * The Beyin chat, opened if allowed. `ask`: the user asked for it with a click (opens even after the first time).
   * `waiting`: the app's own call at launch, which acts only while a first run still waits for an agent.
   * Answers { beyin, opened, reason }: reason 'exists' | 'opened' | 'no-agent' | 'done' | 'idle'.
   */
  ensure({ ask = false, waiting = false } = {}) {
    // Two windows or two quick calls must not open two chats.
    this.running ||= this.run(ask, waiting).finally(() => { this.running = null; });
    return this.running;
  }

  async run(ask, waiting) {
    const state = await this.state();
    if (waiting && !ask && state?.waiting !== true) return { beyin: this.current()?.id ?? null, opened: false, reason: 'idle' };
    const found = this.current();
    if (found) { if (!state?.id) await this.remember(found.id); return { beyin: found.id, opened: false, reason: 'exists' }; }
    if (!ask && state?.id) return { beyin: null, opened: false, reason: 'done' };
    const states = await this.agents().catch(() => []);
    const agent = ['claude', 'codex'].find(name => states.some(item => item.name === name && item.signedIn));
    if (!agent) {
      if (!state && this.file) await saveJson(this.file, { at: new Date().toISOString(), waiting: true });
      return { beyin: null, opened: false, reason: 'no-agent' };
    }
    const session = await this.create({ agent, view: 'gui', name: 'Beyin' });
    await this.mark(session.id, true);
    await this.remember(session.id, { opened: true });
    return { beyin: session.id, agent, opened: true, reason: 'opened' };
  }

  /** Sends `text` to the Beyin this module opened, once ever. Answers { sent, beyin }. */
  introduce(text) {
    this.introducing ||= this.sendIntro(text).finally(() => { this.introducing = null; });
    return this.introducing;
  }

  async sendIntro(text) {
    const state = await this.state(), beyin = this.current();
    if (!beyin || !this.send || !state?.opened || state.id !== beyin.id || state.introduced) return { sent: false, beyin: beyin?.id ?? null };
    await saveJson(this.file, { ...state, introduced: new Date().toISOString() });
    try { await this.send(beyin, text); } catch (error) { await saveJson(this.file, state); throw error; }
    return { sent: true, beyin: beyin.id };
  }
}
