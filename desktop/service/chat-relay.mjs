import { say } from './util.mjs';

// Chat-to-chat messages (2026-12-10): besides Beyin → worker, any visual chat can pass a finding to another chat
// (the worker tool send_to_chat), and the user can write "@sohbet-adı …" in a chat's message box to send that
// text to another chat. The message says where it came from, so the receiver can answer with the same tool.
// Agents are limited, so two chats cannot keep each other busy: a few messages per window, no repeats.

export const RELAY_WINDOW_MS = 10 * 60000;
export const RELAY_PER_WINDOW = 6;
export const RELAY_TEXT_LIMIT = 20000;

/** The text the receiving chat gets. `by` is 'agent' (a chat's own tool call) or 'user' (the @ mention). */
export function relayText({ from, text, by = 'agent' }) {
  const body = String(text || '').trim();
  const name = String(from?.name || '').replace(/[\r\n[\]]+/g, ' ').trim() || say('a chat', 'bir sohbet');
  return by === 'user'
    ? `[${name} sohbetinden, kullanıcı yazdı] ${body}`
    : `[${name} sohbetinden gelen mesaj · cevap için send_to_chat id: ${from?.id}] ${body}`;
}

/** A chat-friendly handle for the @ mention: the name with spaces as dashes. */
export const chatHandle = name => String(name || '').trim().replace(/\s+/g, '-');

/** Checks and counts agents' messages; the user's own @ mentions are not limited. */
export class RelayLimiter {
  constructor({ now = () => Date.now(), perWindow = RELAY_PER_WINDOW, windowMs = RELAY_WINDOW_MS } = {}) {
    Object.assign(this, { now, perWindow, windowMs, sent: new Map() });
  }
  /** Throws when `from` may not send this to `to` now; records it otherwise. */
  take(from, to, text) {
    const now = this.now(), key = String(from);
    const recent = (this.sent.get(key) || []).filter(item => now - item.at < this.windowMs);
    if (recent.length >= this.perWindow) throw new Error(say(`You sent ${recent.length} messages to other chats in the last ${Math.round(this.windowMs / 60000)} minutes; wait, or put the rest in one message.`, `Son ${Math.round(this.windowMs / 60000)} dakikada başka sohbetlere ${recent.length} mesaj gönderdin; bekle ya da kalanı tek mesajda topla.`));
    const body = String(text || '').trim();
    if (recent.some(item => item.to === to && item.text === body)) throw new Error(say('You already sent this message to that chat.', 'Bu mesajı o sohbete zaten gönderdin.'));
    recent.push({ at: now, to, text: body });
    this.sent.set(key, recent);
  }
}

/** Whether a chat can receive a relayed message; the reason when not. */
export function relayRefusal(from, to) {
  if (!to) return say('Chat not found.', 'Sohbet bulunamadı.');
  if (from && to.id === from.id) return say('This is your own chat.', 'Bu senin kendi sohbetin.');
  if (to.agent === 'shell') return say('Send messages to agent chats only.', 'Mesajı yalnız ajan sohbetlerine gönder.');
  if (to.archived) return say('That chat is archived.', 'O sohbet arşivde.');
  return null;
}
