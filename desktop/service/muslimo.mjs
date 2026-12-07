import path from 'node:path';
import { readJson, saveJson } from './util.mjs';
import { expectedOf } from './toast.mjs';

/**
 * "Senden beklenenler": what the last answers of the open chats leave to the user, read from their
 * "👉 Senden beklenen" or "❓ Soru" headings. No AI is called and nothing is said on its own; the list
 * is there when the user opens Müslimo. A new answer replaces a chat's line; "done" hides that line.
 */

const STATE_FILE = 'muslimo.json';

export class Muslimo {
  /** `chats()` gives the open chats; `answerOf(chat)` the text of a chat's last answer. */
  constructor({ stateDir, chats = () => [], answerOf = async () => '' }) {
    Object.assign(this, { chats, answerOf, file: path.join(stateDir, STATE_FILE), hidden: {} });
  }
  async init() {
    const saved = await readJson(this.file, {});
    if (saved?.hidden && typeof saved.hidden === 'object') this.hidden = saved.hidden;
    return this;
  }

  /** One line per open chat that waits on the user, the most recently active first. */
  async expected() {
    const items = [];
    for (const chat of this.chats()) {
      if (chat.agent === 'shell' || chat.activity === 'working') continue;
      const text = expectedOf(await this.answerOf(chat).catch(() => ''));
      if (text && this.hidden[chat.id] !== text) items.push({ sessionId: chat.id, name: chat.name, text, at: chat.updatedAt });
    }
    return items.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }

  /** The user dealt with this line: it stays hidden until the chat's next answer says something else. */
  async done(sessionId) {
    const chat = this.chats().find(item => item.id === sessionId);
    if (!chat) return;
    const open = new Set(this.chats().map(item => item.id));
    this.hidden = Object.fromEntries(Object.entries(this.hidden).filter(([id]) => open.has(id)));
    this.hidden[sessionId] = expectedOf(await this.answerOf(chat).catch(() => ''));
    await saveJson(this.file, { hidden: this.hidden });
  }
}
