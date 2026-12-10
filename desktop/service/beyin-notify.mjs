// Beyin notices (2026-11-30, the user: "iki ajan da görevlileri yoklamadan beklesin"): when a chat that a Beyin chat
// is linked to Beyin finishes a turn or opens a question panel, the marked Beyin
// chat gets one short line, sent like its own send_to_chat (a visual chat keeps it queued while it works). So Beyin,
// Claude or Codex, waits for "[Atölye bildirimi]" instead of polling its workers. Each event goes once: a finished turn by its completionVersion,
// a question by its request id in that turn. completionVersion is saved with the chat and a replayed turn does not
// raise it (sessions.mjs lastCompletedId), so a restart does not send old events again. Settings › Chats can turn it
// off (settings.beyinNotify, on by default).
// Notices (`notice: true`, gui-chat.mjs) waiting together go as one message, one line each.
// Quiet notices and links (2026-12-06, the user: "senin sohbetine eklenen diğer sohbetlerden gelen mesajları ve senin
// onlara gönderdiklerini görmek istemiyorum; arka planda olsun … yalnız seninle bağı olan sohbetler sana bildirim
// göndersin"): a notice and the turn it starts are not shown (beyinShown; src/desktop/beyinNotice.ts does the same for
// the views). Only Beyin's last words of that turn show, unless they start with [sessiz] or the turn wrote nothing; a
// question Beyin asks in it shows with its words. The Workshop's chat tools (mcp__atolye__…) never show as cards in the
// Beyin chat. A quiet turn's end raises no unread mark, sound or notification (gui-chat.mjs finished). A chat tells
// Beyin only while it is linked (linkedToBeyin): opened by a Beyin chat unless the link was cut (beyinLink: false, by
// the user on Ultra Takip's line or by Beyin's unlink_chat), or linked on purpose (beyinLink: true, link_chat).

export const BEYIN_NOTICE = '[Atölye bildirimi]';

/** The notice line for a finished turn (`image`: the turn's result picture, a full path) or a waiting question. */
export function beyinNotice(kind, session, image = null) {
  const who = `${String(session.name || '').replace(/\s+/g, ' ').trim() || 'Sohbet'} (${String(session.id).slice(0, 8)})`;
  if (kind === 'question') return `${BEYIN_NOTICE} Soru bekliyor: ${who}`;
  return `${BEYIN_NOTICE} Bitti: ${who}${image ? ` · ${image}` : ''}`;
}

/** Whether `session` was opened by a Beyin chat and is not the Beyin chat `beyin` itself. */
export const openedByBeyin = (session, beyin) => !!session?.openedBy?.id && session.openedBy.beyin !== false && session.id !== beyin?.id && !session.conductor;

/** Whether `session` is linked to the Beyin chat `beyin`: a cut link (beyinLink false) wins, a set one links any chat. */
export const linkedToBeyin = (session, beyin) => {
  if (!session || session.id === beyin?.id || session.conductor || session.agent === 'shell') return false;
  if (session.beyinLink === false) return false;
  return session.beyinLink === true || openedByBeyin(session, beyin);
};

/**
 * Watches `sessions` (sessions.mjs) and sends the notices with `send(beyinId, text)`.
 * `enabled()` reads the setting; `questions(session)` lists the chat's question panels (gui-chat.mjs waitingQuestions).
 * A turn of a chat in a work net waits up to `resultWaitMs` for its result picture (server.mjs recordResult).
 */
export class BeyinNotices {
  constructor({ sessions, send, enabled = () => true, questions = () => [], resultWaitMs = 20000 }) {
    Object.assign(this, { sessions, send, enabled, questions, resultWaitMs });
    this.done = new Map();
    this.asked = new Map();
    // What already happened before this start counts as sent.
    for (const item of sessions.items.values()) this.done.set(item.id, item.completionVersion || 0);
    this.onTurn = ({ session, kind }) => { if (kind === 'turn-completed') this.finished(session); };
    this.onNotice = notice => { if (notice.kind === 'attention' && notice.ask === 'question') this.question(notice.sessionId); };
    sessions.on('turn', this.onTurn);
    sessions.on('notice', this.onNotice);
  }

  stop() { this.sessions.off('turn', this.onTurn); this.sessions.off('notice', this.onNotice); }

  /** The marked Beyin chat now, or null. */
  beyin() { for (const item of this.sessions.items.values()) if (item.conductor === true) return item; return null; }

  /** The Beyin chat to tell about `session`, or null when no one is to be told. */
  target(session) {
    if (!session || this.enabled() === false) return null;
    const beyin = this.beyin();
    return beyin && linkedToBeyin(session, beyin) ? beyin : null;
  }

  async deliver(beyin, text) {
    try { await this.send(beyin.id, text); } catch (error) { process.stderr.write(`Beyin notice: ${error.message}\n`); }
  }

  finished(session) {
    const version = session.completionVersion || 0;
    if (session.activity === 'working' || version <= (this.done.get(session.id) ?? 0)) return;
    this.done.set(session.id, version);
    if (!this.target(session)) return;
    void this.picture(session, version).then(image => {
      // The mark may have moved or been switched off meanwhile.
      const beyin = this.target(this.sessions.items.get(session.id) || session);
      if (beyin) return this.deliver(beyin, beyinNotice('done', session, image));
    });
  }

  /** The turn's result picture: a work-net chat gets it written shortly after the turn; others have none. */
  picture(session, version) {
    const now = () => { const result = this.sessions.items.get(session.id)?.result; return result?.version === version ? result.image || null : undefined; };
    if (!session.netId || !this.resultWaitMs) return Promise.resolve(now() || null);
    return new Promise(resolve => {
      const finish = value => { clearTimeout(timer); this.sessions.off('session', check); resolve(value || null); };
      const check = item => { if (item.id === session.id) { const image = now(); if (image !== undefined) finish(image); } };
      const timer = setTimeout(() => finish(null), this.resultWaitMs);
      timer.unref?.();
      this.sessions.on('session', check);
      const ready = now();
      if (ready !== undefined) finish(ready);
    });
  }

  question(id) {
    const session = this.sessions.items.get(id);
    if (!session) return;
    const waiting = (this.questions(session) || []).map(item => item.requestId).filter(Boolean);
    const version = session.completionVersion || 0;
    // Without a panel id (should not happen) the turn itself is the key: one notice per turn.
    const keys = (waiting.length ? waiting : ['turn']).map(requestId => `${version}:${requestId}`);
    const seen = this.asked.get(id) || new Set();
    const fresh = keys.filter(key => !seen.has(key));
    if (!fresh.length) return;
    for (const key of fresh) seen.add(key);
    // Only the latest few keys are kept: a request id is never asked twice.
    this.asked.set(id, new Set([...seen].slice(-50)));
    const beyin = this.target(session);
    if (beyin) void this.deliver(beyin, beyinNotice('question', session));
  }
}

const NOTICE_LINE = /^\[Atölye bildirimi\] (Bitti|Soru bekliyor): (.*?) \(([^()\s]{1,40})\)(?: · (.+))?$/;

/**
 * The notices in a message's text, one per line, or null when it is not one (src/desktop/beyinNotice.ts reads them
 * the same way). Notices that waited together arrive as one message, one line each.
 */
export function noticeLines(text) {
  const lines = String(text || '').split('\n').map(line => line.trim()).filter(Boolean);
  if (!lines.length || !lines.every(line => line.startsWith(BEYIN_NOTICE))) return null;
  return lines.map(line => {
    const match = NOTICE_LINE.exec(line);
    if (!match) return { kind: 'other', name: '', id: '', image: null, text: line.slice(BEYIN_NOTICE.length).trim() };
    return { kind: match[1] === 'Bitti' ? 'done' : 'question', name: match[2], id: match[3], image: match[4] || null, text: line };
  });
}

/** A visual chat's message that is a notice: marked by gui-chat.mjs, or an older one by its text. */
export const isNoticeMessage = message => message?.role === 'user' && (message.notice === true || !!noticeLines(message.text));

/** Beyin's last words of a turn that start with this stay unseen: it had nothing to tell the user. */
export const SILENT = /^\s*\[sessiz\]/i;
/** The Workshop's own chat tools (conductor.mjs), hidden as cards in the Beyin chat. */
export const isWorkshopTool = name => /^mcp__atolye__/.test(String(name || ''));
const hasWords = block => block?.type === 'text' && !!String(block.text || '').trim();
/** A picture a block carries or names by its full path. */
const PICTURE = /(?:[A-Za-z]:[\\/]|\\\\)[^\n]*?\.(?:png|jpe?g|gif|webp|avif|bmp)\b/i;
const namesPicture = block => block?.type === 'image' || (hasWords(block) && PICTURE.test(block.text));

/**
 * The messages a chat shows (src/desktop/beyinNotice.ts beyinShown is the same rule). A notice and the turn it started
 * are hidden: only that turn's last words show, alone (no tools, no thinking), and not while the turn still runs, nor
 * when they start with [sessiz]. A question or approval in such a turn shows, with the turn's words. Errors show.
 * `tools`: the Beyin chat, whose Workshop tool cards never show. Unchanged messages keep their object.
 */
export function beyinShown(messages, { working = false, tools = false } = {}) {
  const list = messages || [], shown = [];
  let start = 0;
  const flush = (end, last) => {
    const turn = list.slice(start, end);
    if (!turn.length) return;
    if (!isNoticeMessage(turn[0])) {
      for (const message of turn) {
        if (!tools || message.role !== 'assistant' || !(message.blocks || []).some(block => block.type === 'tool' && isWorkshopTool(block.name))) { shown.push(message); continue; }
        const blocks = message.blocks.filter(block => !(block.type === 'tool' && isWorkshopTool(block.name)));
        if (blocks.length) shown.push({ ...message, blocks });
      }
      return;
    }
    const keep = new Map(), add = ([message, block]) => keep.set(message, [...(keep.get(message) || []), block]);
    let part = [];
    for (const message of turn.slice(1)) {
      if (message.role === 'assistant') {
        for (const block of message.blocks || []) if (hasWords(block) || block.type === 'image') part.push([message, block]);
      } else if (message.role === 'permission') {
        // A question shows with everything Beyin wrote before it in the turn, not only its last words (2026-12-08).
        part.forEach(add);
        part = [];
      }
    }
    if (!(last && working)) {
      // The turn's end: its last words, and the pictures it named earlier in the turn.
      const words = part.findLast(([, block]) => hasWords(block));
      for (const item of part) if (item === words || namesPicture(item[1])) add(item);
    }
    for (const message of turn.slice(1)) {
      if (message.role === 'permission' || message.role === 'error') { shown.push(message); continue; }
      const blocks = (keep.get(message) || []).filter(block => !(hasWords(block) && SILENT.test(block.text)));
      if (blocks.length) shown.push({ ...message, blocks });
    }
  };
  list.forEach((message, index) => { if ((message.role === 'user' || message.startsTurn) && index > start) { flush(index, false); start = index; } });
  flush(list.length, true);
  return shown;
}

/** The last turn, when it was started by a Workshop notice. */
export function lastNoticeTurn(messages) {
  const list = messages || [];
  let start = list.length - 1;
  while (start >= 0 && list[start].role !== 'user' && !list[start].startsTurn) start--;
  return start >= 0 && isNoticeMessage(list[start]) ? list.slice(start) : null;
}
