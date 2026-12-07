import { say } from './util.mjs';

// Chat and card titles may use English or Turkish letters; other scripts are rejected.
export function chatTitle(value, fallback = say('New conversation', 'Yeni sohbet')) {
  const title = String(value || '').trim().replace(/\s+/g, ' ').slice(0, 100) || fallback;
  if (/[^\x20-\x7e–—·…‘’“”çÇğĞıİöÖşŞüÜâÂîÎûÛ]/u.test(title)) {
    throw new Error(say('Use a Turkish or English chat name. Messages can be in any language.', 'Sohbet adı için Türkçe veya İngilizce harfler kullanın. Mesajlar herhangi bir dilde olabilir.'));
  }
  return title;
}

// "…" ends shortened prompt titles; without it a saved title failed the check on restart
// and the chat came back as "Sohbet N".
const DISALLOWED = /[^\x20-\x7e–—·…‘’“”çÇğĞıİöÖşŞüÜâÂîÎûÛ]/gu;
/** An agent's own title (Claude's ai-title, Codex's thread name), kept to letters chat names allow. */
export function cleanTitle(value) {
  const title = String(value || '').replace(/\s+/g, ' ').replace(DISALLOWED, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  return /[a-zçğıöşü]{2}/i.test(title) ? title : null;
}

/** A first prompt shortened to a tab title, like Claude names a new conversation before it has its own title. */
export function promptTitle(text) {
  const line = String(text || '').split('\n').map(item => item.trim()).find(item => item && !/^(?:<|\[|Caveat:)/.test(item)) || '';
  const plain = line.replace(/https?:\/\/\S+/g, '').replace(/[A-Za-z]:\\[^\s"']+|(?:\.{0,2}\/)?(?:[\w.-]+\/){2,}[\w.-]*/g, '').replace(/[#*_\x60>|~]+/g, ' ').replace(/\s+/g, ' ').trim();
  const found = cleanTitle(plain.replace(/^[\s,.;:!?–—-]+/, ''));
  if (!found) return null;
  // A title starts with a capital letter even when the prompt does not ("sohbetleri sil" → "Sohbetleri sil").
  const clean = found.charAt(0).toLocaleUpperCase('tr') + found.slice(1);
  if (clean.length <= 48) return clean.replace(/[\s.,:;!?-]+$/, '');
  const cut = clean.slice(0, 48);
  return cut.slice(0, cut.lastIndexOf(' ') > 24 ? cut.lastIndexOf(' ') : 48).replace(/[\s.,:;!?-]+$/, '') + '…';
}

/** The parts of a chat the title model reads, each tagged so it reads them as data and not as a request. */
export function titleRequest({ first, latest, answer, current }) {
  const part = (tag, value, size) => { const text = String(value || '').trim().slice(0, size); return text ? `<${tag}>\n${text}\n</${tag}>` : ''; };
  return [part('ilk_mesaj', first, 1500), part('son_mesaj', latest, 600), part('ajanin_cevabi', answer, 1200), part('mevcut_ad', current, 100)].filter(Boolean).join('\n');
}

/** Names the Workshop gives on its own; such chats take their title from the conversation. */
export const automaticName = name => /^(?:Sohbet|Conversation|Yeni sohbet|New conversation)(?: \d+)?$/.test(String(name || '').trim());

const fallbackTitle = index => say(`Conversation ${index + 1}`, `Sohbet ${index + 1}`);

export function restoredTitle(value, index) {
  if (/^(codex|claude|kimi)$/i.test(value || '')) return fallbackTitle(index);
  try { return chatTitle(value, fallbackTitle(index)); }
  catch { return /голос/i.test(value || '') ? say('Voice assistant', 'Sesli asistan') : cleanTitle(value) || fallbackTitle(index); }
}

export function taskTitle(value) {
  const title = chatTitle(value, '');
  const generic = text => /^(?:untitled|başlıksız|adsız)(?:[\s#_-]*\d+)?$/i.test(text)
    || /^(?:(?:new|untitled|yeni|başlıksız|adsız)\s+)?(?:conversation|chat|session|task|sohbet|konuşma|oturum|görev|codex|claude|kimi)(?:[\s#_-]*\d+)?$/i.test(text);
  // Turkish lower-casing maps İ to i, so "YENİ SOHBET" is recognised as generic too.
  if (!title || !/[a-zçğıöşü]/i.test(title) || generic(title) || generic(title.toLocaleLowerCase('tr'))) {
    throw new Error(say('Choose a descriptive task title before opening the chat, such as "Platformer Combat" or "Workspace Files". Generic titles like "Conversation 1" are not allowed for coordinator-created chats.',
      'Sohbeti açmadan önce açıklayıcı bir görev başlığı seçin; örneğin "Platform Oyunu Dövüş" veya "Stüdyo Dosyaları". "Sohbet 1" gibi genel başlıklara koordinatörün açtığı sohbetlerde izin verilmez.'));
  }
  return title;
}
