import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { say } from './util.mjs';

// Toasts come from Müslimo, the assistant: his round face sits beside every notification.
export const MUSLIMO_IMAGE = fileURLToPath(new URL('./assets/workshop.png', import.meta.url));
/** His other faces, for news that is good (happy), needs a look (thinking) or went wrong (sad). */
export const MUSLIMO_MOODS = Object.fromEntries(['seviniyor', 'dusunuyor', 'uzgun'].map(mood => [mood, MUSLIMO_IMAGE]));

// The installed app's Start menu shortcut registers this AppUserModelID, so the toast
// shows the app's name and icon, and clicking it brings the (single-instance) app forward.
const appId = process.env.ATOLYE_TOAST_APP_ID || 'com.tevhidmedya.atolye.windows.chats';
const escape = text => String(text || '').replace(/[<>&"']/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[char]);
// A long line ends at a word (or at least never inside an emoji's two halves).
const oneLine = (text, limit) => {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (value.length <= limit) return value;
  const cut = value.slice(0, limit - 1).replace(/[\ud800-\udbff]$/, ''), space = cut.lastIndexOf(' ');
  return (space > limit * 0.6 ? cut.slice(0, space) : cut).replace(/[\s.,;:·-]+$/, '') + '…';
};

// What a toast says: the status comes first, in bold with its emoji ("✅ Bitti · Mescid"); under it one short plain
// sentence. A chat's answer is written for the chat, so its Markdown, pictures and file paths never reach Windows.
const BODY_SIZE = 110, NAME_SIZE = 36;
const STATUS = /^(❌|❓|👉|⚠|🎉|✅|⏳|🔍|💡|➡)️?\s*(.*)$/u;
/** One Markdown line as plain words: links keep their label; pictures, addresses and paths go. */
export function plainLine(line) {
  return String(line || '')
    .replace(/!\[[^\]]*\]\((?:<[^>]*>|[^)]*)\)/g, ' ')
    .replace(/\[([^\]]*)\]\((?:<[^>]*>|[^)]*)\)/g, '$1')
    .replace(/\*\*|__|[`*]/g, '')
    .replace(/<?(?:[a-z]:[\\/]|\\\\|(?:https?|file|atolye):\/\/)[^\s>]*>?/gi, ' ')
    .replace(/\S*[\\/]\S*[\\/]\S*/g, ' ')
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-+]\s+|\d+[.)]\s+)+/, '')
    .replace(/^\s*\|.*$/, '')
    .replace(/\s+/g, ' ').trim();
}
/** An answer's parts in order: { emoji, text } under the reply style's emoji headings, emoji null before the first one. */
function answerParts(answer) {
  const parts = []; let open = null;
  for (const raw of String(answer || '').replace(/```[\s\S]*?(?:```|$)/g, '\n').split('\n')) {
    const line = plainLine(raw), head = STATUS.exec(line);
    if (!line) continue;
    if (head) {
      const colon = /^[^:：]{0,28}[:：]\s*(.*)$/.exec(head[2]);
      // "✅ Yapılanlar" alone is a heading: its text is on the next line.
      const text = colon ? colon[1] : head[2].length <= 28 && !/[.!?]/.test(head[2]) ? '' : head[2];
      open = { emoji: head[1], text }; parts.push(open);
    } else if (open) open.text = `${open.text} ${line}`.trim();
    else { open = { emoji: null, text: line }; parts.push(open); }
  }
  return parts.filter(part => part.text);
}
const firstSentence = text => /^.{20,}?[.!?…](?=\s|$)/.exec(text)?.[0] || text;
const lastSentence = text => /[^.!?…]*[.!?…]?$/.exec(text.replace(/\s*[.!?…]+\s*$/, match => match.trim()))?.[0]?.trim() || text;
const SAID = (emoji, word, name, image, body) => ({ title: `${emoji} ${word} · ${oneLine(name, NAME_SIZE)}`, body: oneLine(body, BODY_SIZE), image, mark: emoji, name });

/** What an answer leaves to the user, in one line: its "👉 Senden beklenen", else its "❓ Soru"; empty when neither. */
export function expectedOf(answer) {
  const parts = answerParts(answer), found = parts.find(part => part.emoji === '👉') || parts.find(part => part.emoji === '❓');
  return found ? oneLine(found.text, 160) : '';
}

/** The toast of a finished answer: what state the work is in, and the one sentence that matters most. */
export function answerToast(name, answer) {
  const parts = answerParts(answer), find = (...marks) => marks.map(mark => parts.find(part => part.emoji === mark)).find(Boolean);
  const failed = find('❌'), asked = find('❓'), turn = find('👉'), warned = find('⚠'), last = parts.at(-1);
  if (failed) return SAID('❌', say('Failed', 'Olmadı'), name, MUSLIMO_MOODS.uzgun, firstSentence(failed.text));
  if (asked) return SAID('❓', say('Question', 'Soru var'), name, MUSLIMO_MOODS.dusunuyor, firstSentence(asked.text));
  if (last?.text.endsWith('?')) return SAID('❓', say('Question', 'Soru var'), name, MUSLIMO_MOODS.dusunuyor, lastSentence(last.text));
  if (turn) return SAID('👉', say('Your turn', 'Sıra sende'), name, MUSLIMO_MOODS.dusunuyor, firstSentence(turn.text));
  if (warned) return SAID('⚠️', say('Heads up', 'Dikkat'), name, MUSLIMO_MOODS.dusunuyor, firstSentence(warned.text));
  const done = find('🎉', '✅', '⏳', '🔍', '💡', '➡') || parts[0];
  return SAID(find('🎉') ? '🎉' : '✅', say('Done', 'Bitti'), name, MUSLIMO_MOODS.seviniyor, done ? firstSentence(done.text) : say('You can look at the result.', 'Sonucu inceleyebilirsin.'));
}
/** The permission a tool asks for, in words: no tool names such as mcp__server__tool. */
function toolWish(tool) {
  const name = String(tool || '');
  if (!name) return say('Waiting for your approval.', 'Onayını bekliyor.');
  if (/^(Bash|PowerShell)$/.test(name)) return say('Wants to run a command.', 'Komut çalıştırmak istiyor.');
  if (/^(Edit|Write|MultiEdit|NotebookEdit|FileChange)$/.test(name)) return say('Wants to change a file.', 'Dosya değiştirmek istiyor.');
  if (/^Web(Fetch|Search)$/.test(name)) return say('Wants to look something up online.', 'İnternete bakmak istiyor.');
  const server = /^mcp__(.+?)__/.exec(name)?.[1]?.replace(/^(claude_ai_|plugin_)/, '').replace(/[_-]+/g, ' ');
  return say(`Wants to use ${server || name}.`, `${server || name} aracını kullanmak istiyor.`);
}
/** The toast of a chat that needs the user: `notice` says what it asks (ask, tool, question) or only its text. */
export function attentionToast(name, { ask, tool, question, text } = {}) {
  if (ask === 'question') return SAID('❓', say('Question', 'Soru var'), name, MUSLIMO_MOODS.dusunuyor, plainLine(question) || say('Waiting for your answer.', 'Cevabını bekliyor.'));
  if (ask === 'plan') return SAID('👉', say('Plan ready', 'Plan hazır'), name, MUSLIMO_MOODS.dusunuyor, say('Waiting for your approval.', 'Onayını bekliyor.'));
  if (ask === 'approval') return SAID('🔒', say('Permission', 'İzin istiyor'), name, MUSLIMO_MOODS.dusunuyor, toolWish(tool));
  if (ask === 'error') return SAID('❌', say('Error', 'Hata'), name, MUSLIMO_MOODS.uzgun, say('The agent reported a connection error.', 'Ajan bağlantı hatası bildirdi.'));
  return SAID('👉', say('Your turn', 'Sıra sende'), name, MUSLIMO_MOODS.dusunuyor, plainLine(text));
}
/** Müslimo's own notes in the same form. */
export const noteToast = (emoji, word, name, image, body) => SAID(emoji, word, name, image, body);
/** Several chats speaking at once become one toast: how many wait, how many finished, and which. */
export function summaryToast(list) {
  const finished = item => ['✅', '🎉'].includes(item.mark), waiting = list.filter(item => !finished(item)), done = list.length - waiting.length;
  const title = waiting.length
    ? [say(`👉 ${waiting.length} chats need you`, `👉 ${waiting.length} sohbet seni bekliyor`), done && say(`✅ ${done} done`, `✅ ${done} bitti`)].filter(Boolean).join(' · ')
    : say(`✅ ${done} chats finished`, `✅ ${done} sohbet bitti`);
  const shown = [...waiting, ...list.filter(finished)].slice(0, 3).map(item => `${item.mark || ''} ${oneLine(item.name || item.title, 22)}`.trim());
  const more = list.length - shown.length;
  return { title, body: [...shown, ...(more > 0 ? [`+${more}`] : [])].join(' · '), route: '#/sohbetler', image: list.some(item => item.mark === '❌') ? MUSLIMO_MOODS.uzgun : waiting.length ? MUSLIMO_MOODS.dusunuyor : MUSLIMO_MOODS.seviniyor };
}

// Clicking a toast with a route opens that Workshop screen, with a chat that chat: the shell registers this
// link scheme (src-tauri/src/window_identity.rs) and hands the link back to the service (server.mjs nativeMessage).
export const LINK_SCHEME = 'tevhid-atolye';
export const routeLink = route => `${LINK_SCHEME}:open?route=${encodeURIComponent(route)}`;
export const chatLink = id => `${LINK_SCHEME}:open?chat=${encodeURIComponent(id)}`;
/** What a toast link opens: a Workshop screen ({ route: '#/…' }), a chat ({ chat: id }), or null for anything else. */
export function linkTarget(link) {
  // The shell may add a closing slash to a link; the encoded value itself never holds one.
  const match = /^tevhid-atolye:open\?(route|chat)=([^&/]*)\/?$/i.exec(String(link || '').trim());
  let value = null; try { value = match ? decodeURIComponent(match[2]) : null; } catch { /* Malformed link. */ }
  if (!value) return null;
  if (match[1].toLowerCase() === 'chat') return /^[\w-]{1,100}$/.test(value) ? { chat: value } : null;
  return value.startsWith('#/') && value.length <= 500 ? { route: value } : null;
}
/** The Workshop screen a toast link opens ('#/…'), or null for anything else. */
export const linkRoute = link => linkTarget(link)?.route ?? null;

/** `note` is a third line (what the click opens); `route` makes the click open that screen, else `chat` that chat. */
export function toastXml({ title, body, note, route, chat, sound = true, image = null }) {
  const audio = sound ? '<audio src="ms-winsoundevent:Notification.Default"/>' : '<audio silent="true"/>';
  const link = route ? routeLink(route) : chat ? chatLink(chat) : null;
  const launch = link ? ` activationType="protocol" launch="${escape(link)}"` : '';
  const third = note ? `<text>${escape(oneLine(note, 120))}</text>` : '';
  const face = image ? `<image placement="appLogoOverride" hint-crop="circle" src="${escape(pathToFileURL(image).href)}"/>` : '';
  return `<toast${launch}><visual><binding template="ToastGeneric"><text>${escape(oneLine(title, 80))}</text><text>${escape(oneLine(body, 180))}</text>${third}${face}</binding></visual>${audio}</toast>`;
}

// `tag`: a new toast of the same chat takes the old one's place in the notification center.
// `quiet`: it changes there without popping up on the screen again.
function script(xml, { tag = null, quiet = false } = {}) {
  const quoted = value => `'${value.replace(/'/g, "''")}'`;
  return [
    '$ErrorActionPreference = "Stop"',
    '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
    '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null',
    '$xml = New-Object Windows.Data.Xml.Dom.XmlDocument',
    `$xml.LoadXml(${quoted(xml)})`,
    '$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)',
    ...(tag ? [`$toast.Tag = ${quoted(tag)}`, '$toast.Group = "atolye"'] : []),
    ...(quiet ? ['$toast.SuppressPopup = $true'] : []),
    `[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier(${quoted(appId)}).Show($toast)`,
  ].join('\n');
}

const MERGE_MS = 2500; // what arrives this close together is one piece of news
const SAME_MS = 60000; // the same news of a chat again this soon does not pop up again

/**
 * Shows Windows toasts one at a time; a burst of completions never spawns a PowerShell per chat at once.
 * News that comes together is held a moment: a chat's newest message replaces its older one, and several chats
 * become one summary toast.
 */
export class Toasts {
  /** `links`: the shell registered the link scheme, so a toast may open a screen or chat when clicked. */
  constructor({ run = runPowerShell, links = false, image = MUSLIMO_IMAGE, mergeMs = MERGE_MS, now = Date.now } = {}) { Object.assign(this, { run, links, image, mergeMs, now, queue: Promise.resolve(), waiting: 0, held: new Map(), timer: null, promised: [], recent: new Map() }); }
  show(message) {
    if (process.platform !== 'win32' && this.run === runPowerShell) return Promise.resolve(false);
    const key = message.chat || message.route || Symbol('toast');
    this.held.delete(key); this.held.set(key, message);
    if (!this.timer) { this.timer = setTimeout(() => this.flush(), this.mergeMs); this.timer.unref?.(); }
    return new Promise(resolve => this.promised.push(resolve));
  }
  flush() {
    this.timer = null;
    // Three toasts are still on their way: this news waits for the next round instead of being dropped (a chat's
    // newer news still replaces it, and several chats still become one summary).
    if (this.waiting >= 3) { this.timer = setTimeout(() => this.flush(), this.mergeMs); this.timer.unref?.(); return; }
    const list = [...this.held.values()], promised = this.promised, single = list.length === 1;
    this.held = new Map(); this.promised = [];
    if (!list.length) { for (const resolve of promised) resolve(false); return; }
    const tag = single && list[0].chat ? String(list[0].chat).replace(/[^\w-]/g, '').slice(0, 64) : null;
    let message = single ? list[0] : summaryToast(list);
    const quiet = !!tag && this.recent.get(tag)?.title === message.title && this.now() - this.recent.get(tag).at < SAME_MS;
    if (quiet) message = { ...message, sound: false };
    if (!this.links) message = { ...message, route: null, chat: null };
    const title = message.title;
    this.waiting++;
    this.queue = this.queue.catch(() => {}).then(() => this.run(script(toastXml({ image: this.image, ...message }), { tag, quiet }))).finally(() => { this.waiting--; });
    this.queue.then(() => true, () => false).then(shown => {
      // Only a toast that was shown counts as recent news: one that failed pops up again next time.
      if (shown && tag) { this.recent.delete(tag); this.recent.set(tag, { title, at: this.now() }); if (this.recent.size > 50) this.recent.delete(this.recent.keys().next().value); }
      for (const resolve of promised) resolve(shown);
    });
  }
}

function runPowerShell(command) {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')], { windowsHide: true, stdio: 'ignore' });
    const timer = setTimeout(() => child.kill(), 15000);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('exit', code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(`Toast exited with ${code}`)); });
  });
}
