import path from 'node:path';
import { readJson, saveJson, say } from './util.mjs';

const EN = 'The Workshop restarted and interrupted your turn. First verify the state of your work, then pick up where you left off. Do not install, deploy, or restart.';
const TR = 'Atölye yeniden başladı ve turun kesildi. Önce çalışma durumunu doğrula, sonra kaldığın yerden devam et. Kurulum, yerel dağıtım veya yeniden başlatma yapma.';
export function isRestartPrompt(text) {
  const firstLine = text?.split(/\r?\n/, 1)[0];
  return firstLine === EN || firstLine === TR;
}
const eligible = session => session?.open && !session.archived && ['claude', 'codex'].includes(session.agent);

export class RestartChats {
  constructor(stateDir, sessions, enabled) {
    this.file = path.join(stateDir, 'interrupted-chats.json');
    this.sessions = sessions;
    this.enabled = enabled;
    this.blocked = new Set();
    this.writes = Promise.resolve();
  }

  async load() {
    const saved = await readJson(this.file, {});
    this.pending = Array.isArray(saved?.pending) ? saved.pending : [];
    this.blocked = new Set(Array.isArray(saved?.blocked) ? saved.blocked : []);
    this.sessions.on('prompt', session => this.blocked.delete(session.id));
  }

  save(pending) {
    const state = { pending, blocked: [...this.blocked].filter(id => this.sessions.items.has(id)) };
    this.writes = this.writes.catch(() => {}).then(() => saveJson(this.file, state));
    return this.writes;
  }

  capture() {
    const pending = this.enabled() ? [...this.sessions.items.values()]
      .filter(session => eligible(session) && session.activity === 'working' && !this.blocked.has(session.id))
      .map(session => session.id) : [];
    return this.save(pending);
  }

  async deliver(send, closing) {
    const delivered = new Set();
    if (!this.pending.length || closing()) return delivered;
    const targets = this.enabled() ? [...new Set(this.pending)].map(id => this.sessions.items.get(id))
      .filter(session => eligible(session) && !this.blocked.has(session.id)) : [];
    this.pending = [];
    const message = say(EN, TR);
    // Reserve the attempts before sending so another shutdown cannot replay an automatic turn.
    for (const session of targets) this.blocked.add(session.id);
    await this.save([]);
    const names = [];
    for (const session of targets.sort((a, b) => Number(!!a.conductor) - Number(!!b.conductor))) {
      if (closing() || !this.enabled()) break;
      if (!this.blocked.has(session.id) || !eligible(session) || session.activity !== 'idle') continue;
      const name = session.name.replace(/\s+/g, ' ').trim();
      const summary = session.conductor ? '\n' + say('Continued chats: ', 'Devam gönderilen sohbetler: ') + [...names, name].join(', ') : '';
      try {
        if (await send(session, message + summary)) {
          delivered.add(session.id);
          names.push(name);
        }
      } catch (error) { this.sessions.emit('service-error', error); }
    }
    return delivered;
  }
}
