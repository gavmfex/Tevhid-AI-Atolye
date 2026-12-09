import path from 'node:path';
import { readJson, saveJson, publicError, say } from './util.mjs';
import { localDay } from './workspace.mjs';
import { taskTitle } from './titles.mjs';
import { defaultWorkerEffort } from './effort.mjs';

// Turkish dotted/dotless I folds to plain "i" so spoken "izometrik" matches the title "İzometrik".
const normalize = text => String(text || '').toLowerCase().replace(/̇/g, '').replace(/ı/g, 'i').replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const polite = text => String(text || '').trim().replace(/^(?:(?:ну|так|слушай|давай|пожалуйста|please|can you|lütfen|hadi|haydi|şimdi)[,\s]+)+/iu, '').replace(/[,\s]+(?:пожалуйста|lütfen)[.!?]?$/iu, '').replace(/[.!?]+$/, '').trim();
// Turkish attaches case endings to names after an apostrophe ("Animation Review'u aç").
const caseEnding = text => String(text || '').trim().replace(/['’]\p{L}{1,5}$/u, '');
const topic = text => normalize(caseEnding(text))
  .replace(/^(?:эту |этот |текущую |текущий |выбранную |выбранный |this |current |the )?(?:карточку|карточка|карту|card|чат|chat)\s*/u, '')
  .replace(/^(?:(?:bu|şu|seçili|geçerli|mevcut)\s+)?(?:kartini|karti|kartina|kart|sohbetini|sohbeti|sohbetine|sohbet)$/u, '')
  .replace(/\s+(?:kartini|karti|kartina|kart|sohbetini|sohbeti|sohbetine|sohbet)$/u, '').trim();
const subjectKind = text => /(?:карточк|\bcard\b|(?<!\p{L})kart(?:ı|ını|ına)?(?!\p{L}))/iu.test(text) ? 'card' : /(?:чат|\bchat\b|(?<!\p{L})sohbet(?:i|ini|ine)?(?!\p{L}))/iu.test(text) ? 'chat' : null;
// Turkish is verb-final: "Animation Review kartını arşivle", "bu sohbeti kapat".
const verbLast = verbs => new RegExp(`^(.+?)\\s+(?:${verbs})$`, 'iu');
const findNamed = (items, text, currentId) => {
  const target = topic(text);
  if (!target || /^(?:эту|текущую|выбранную|this|current|it|bu|bunu|sunu)$/u.test(target)) return items.find(item => item.id === currentId) || null;
  const exact = items.filter(item => [item.id, item.title || item.name].some(value => normalize(value) === target));
  if (exact.length === 1) return exact[0];
  const partial = items.filter(item => normalize(item.title || item.name).includes(target) || normalize(item.id).includes(target));
  return partial.length === 1 ? partial[0] : null;
};

export function requestDate(text, now = new Date()) {
  const valid = value => {
    const date = new Date(`${value}T12:00:00`);
    return !Number.isNaN(date.valueOf()) && localDay(date) === value ? value : null;
  };
  let match = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(text);
  if (match) return valid(match[0]);
  match = /\b(\d{1,2})[./](\d{1,2})(?:[./](20\d{2}))?\b/.exec(text);
  if (match) return valid(`${match[3] || now.getFullYear()}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`);
  const months = ['январ', 'феврал', 'март', 'апрел', 'мая', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];
  // Turkish month names, folded to ASCII so "Eylül'de", "eylul" and "EYLÜL" all match.
  const turkishMonths = ['ocak', 'subat', 'mart', 'nisan', 'mayis', 'haziran', 'temmuz', 'agustos', 'eylul', 'ekim', 'kasim', 'aralik'];
  const fold = value => value.toLocaleLowerCase('tr').replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c');
  for (match of text.matchAll(/(\d{1,2})\s+([а-яё]+|[a-zçğıöşü]+)(?:\s+(20\d{2}))?/giu)) {
    let month = months.findIndex(value => match[2].toLowerCase().startsWith(value));
    if (month < 0) month = turkishMonths.findIndex(value => fold(match[2]).startsWith(value));
    if (month >= 0) return valid(`${match[3] || now.getFullYear()}-${String(month + 1).padStart(2, '0')}-${match[1].padStart(2, '0')}`);
  }
  const word = value => new RegExp(`(?<!\\p{L})(?:${value})(?!\\p{L})`, 'iu');
  const days = /позавчера|day before yesterday/iu.test(text) || word('önceki gün|evvelsi gün|dünden önceki gün').test(text) ? 2 : /вчера|yesterday/iu.test(text) || word('dün|dünkü').test(text) ? 1 : /сегодня|today/iu.test(text) || word('bugün|bugünkü').test(text) ? 0 : null;
  if (days === null) return null;
  const date = new Date(now); date.setDate(date.getDate() - days); return localDay(date);
}

export class QuickActions {
  constructor({ stateDir, workspace, context, execute, completed }) {
    Object.assign(this, { workspace, context, execute, completed });
    this.file = path.join(stateDir, 'quick-operations.json'); this.operations = new Map(); this.pending = new Map(); this.saves = Promise.resolve();
  }
  async init() {
    for (const item of await readJson(this.file, [])) this.operations.set(item.id, item.status === 'running' ? { ...item, status: 'interrupted', result: say('The app restarted during this action. Check its current state before repeating it.', "Uygulama bu işlem sırasında yeniden başladı. Tekrarlamadan önce güncel durumu kontrol edin.") } : item);
    return this;
  }
  save() { this.saves = this.saves.catch(() => {}).then(() => saveJson(this.file, [...this.operations.values()].slice(-100))); return this.saves; }
  async plan(request) {
    const text = polite(request.text), state = this.context();
    const call = (name, args) => this.execute(name, args, request.id, request.text);
    // Compound or uncertain instructions belong to the language-aware coordinator.
    if (/(?:;|\n|\s(?:затем|потом|then|sonra|ardından)\s|\s(?:и|and|ve)\s+(?:открой|покажи|прочитай|архивируй|заархивируй|закрой|создай|измени|отметь|пришли|сделай|open|show|read|archive|close|create|change|mark|send|make)(?=\s|$))/iu.test(text)) return null;
    // Turkish puts the verb last ("... ve kartı arşivle"), so any joined imperative makes it compound.
    if (/\s(?:ve|sonra|ardından)\s/iu.test(text) && /(?<!\p{L})(?:aç|göster|oku|özetle|listele|arşivle|kapat|oluştur|başlat|değiştir|işaretle|gönder|sabitle|geç|yap)(?!\p{L})/iu.test(text)) return null;
    const date = requestDate(text);
    if (date && /что|чем|делал|работ|what|work|activity|history|ne yap|neler yap|yaptı|çalış|etkinlik|geçmiş/iu.test(text)) return async () => {
      const result = await this.workspace.activity(date);
      const titles = result.cards.slice(0, 12).map(item => `• ${item.title}`).join('\n');
      const more = result.cards.length > 12 ? say('\nMore cards are available.', '\nDaha fazla kart var.') : '';
      return result.cards.length
        ? say(`Found ${result.cards.length} cards for ${date} in Workspace dates and Git history:\n${titles}${more}`, `${date} için Atölye tarihlerinde ve Git geçmişinde ${result.cards.length} kart bulundu:\n${titles}${more}`)
        : say(`No Workspace or Git history entries were found for ${date}. Unsaved work is not included.`, `${date} için Atölyede veya Git geçmişinde kayıt bulunamadı. Kaydedilmemiş işler dahil değildir.`);
    };
    const cards = await this.workspace.list();
    const currentId = decodeURIComponent(/^#\/([^/]+)/.exec(state.route || '')?.[1] || '');
    const resolve = subject => {
      const kind = subjectKind(subject);
      const card = kind === 'chat' ? null : findNamed(cards, subject, currentId);
      const chat = kind === 'card' ? null : findNamed(state.chats, subject, request.selectedId);
      // A name shared by a card and chat needs the user's intended surface.
      return card && chat ? {} : { card, chat };
    };
    let match = /^(?:архивируй|заархивируй|отправь в архив|archive|arşivle)\s+(.+)$/iu.exec(text) || verbLast('arşivle|arşive (?:kaldır|taşı|at)').exec(text);
    if (match) { const { card } = resolve(match[1]); return card ? async () => { await call('update_workspace', { entityId: card.id, status: 'archived' }); return say(`Archived the card "${card.title}".`, `"${card.title}" kartı arşivlendi.`); } : null; }
    match = /^(?:верни из архива|разархивируй|unarchive)\s+(.+)$/iu.exec(text) || verbLast('arşivden (?:çıkar|geri al)|geri getir').exec(text);
    if (match) { const { card } = resolve(match[1]); return card ? async () => { await call('update_workspace', { entityId: card.id, status: 'active' }); return say(`The card "${card.title}" is active again.`, `"${card.title}" kartı yeniden etkin.`); } : null; }
    match = /^(?:отметь|пометь|mark)\s+(.+?)\s+(?:как\s+|as\s+)?(готовой|готово|завершенной|завершено|done|активной|active)$/iu.exec(text) || /^(.+?)\s+(tamamlandı|tamamlanmış|bitti|bitmiş|etkin|aktif)\s+olarak\s+[iİ]şaretle$/iu.exec(text);
    if (match) { const { card } = resolve(match[1]), status = /актив|active|etkin|aktif/iu.test(match[2]) ? 'active' : 'done'; return card ? async () => { await call('update_workspace', { entityId: card.id, status }); return say(`"${card.title}": ${status}.`, `"${card.title}": ${status === 'active' ? 'etkin' : 'tamamlandı'}.`); } : null; }
    match = /^(закрепи|открепи|pin|unpin|sabitle)\s+(.+)$/iu.exec(text);
    const pinTurkish = /^(.+?)\s+(sabitle|sabitlemeyi kaldır|sabitten kaldır|sabitlemeyi bırak)$/iu.exec(text);
    if (!match && pinTurkish) match = [pinTurkish[0], pinTurkish[2], pinTurkish[1]];
    if (match) {
      const { card, chat } = resolve(match[2]), pinned = /^(?:закрепи|pin|sabitle)$/iu.test(match[1]);
      if (card || chat) return async () => { await call(card ? 'update_workspace' : 'pin_chat', card ? { entityId: card.id, pinned } : { id: chat.id, pinned }); return say(`"${card?.title || chat.name}": ${pinned ? 'pinned' : 'unpinned'}.`, `"${card?.title || chat.name}": ${pinned ? 'sabitlendi' : 'sabitleme kaldırıldı'}.`); };
    }
    match = /^(?:закрой|close|kapat)\s+(.+)$/iu.exec(text) || verbLast('kapat').exec(text);
    if (match) { const { chat } = resolve(match[1]); return chat ? async () => { await call('close_chat', { id: chat.id }); return say(`Closed "${chat.name}". It is saved in History.`, `"${chat.name}" kapatıldı. Geçmiş içinde saklanıyor.`); } : null; }
    match = /^(?:открой|покажи|open|show|switch to|переключись на)\s+(.+)$/iu.exec(text) || verbLast('aç|göster|getir|geç|geçiş yap').exec(text);
    if (match && !/новый|new|создай|yeni|[«"“]/iu.test(match[1])) {
      const subject = match[1];
      const { chat, card } = resolve(subject);
      if (chat) return async () => { await call('focus_chat', { id: chat.id }); return say(`Opened the chat "${chat.name}".`, `"${chat.name}" sohbeti açıldı.`); };
      if (/^(?:workspace|воркспейс|рабочее пространство|stüdyo(?:yu|ya)?|atölye(?:yi|ye)?|çalışma alanı(?:nı|na)?)$/iu.test(caseEnding(subject))) return async () => { await call('show_workspace', {}); return say('Workspace is open.', 'Atölye açıldı.'); };
      if (card) return async () => { await call('show_workspace', { entityId: card.id }); return say(`Opened the card "${card.title}".`, `"${card.title}" kartı açıldı.`); };
    }
    match = /^(?:прочитай|прочти|что в|read|summarize|oku|özetle)\s+(.+)$/iu.exec(text) || verbLast('oku|özetle').exec(text);
    if (match) { const { card } = resolve(match[1]); return card ? async () => { const value = await call('read_workspace', { entityId: card.id }); return `${value.title}\n${value.description || ''}\n\n${value.text.slice(0, 4000)}${value.note ? '\n' + value.note : ''}`; } : null; }
    if (/^(?:покажи |список |list |show )?(?:все |all )?(?:чаты|chats)$/iu.test(text) || /^(?:(?:tüm|bütün|açık)\s+)?sohbet(?:ler|leri)(?:\s+(?:listele|göster|neler))?$/iu.test(text)) return async () => state.chats.length ? state.chats.map(({ name, attention }) => `• ${name}${attention ? say(' — needs attention', ' — ilgi bekliyor') : ''}`).join('\n') : say('There are no open chats.', 'Açık sohbet yok.');
    if (/^(?:покажи |список |list |show )?(?:все |all )?(?:карточки|cards)$/iu.test(text) || /^(?:(?:tüm|bütün)\s+)?kart(?:lar|ları)(?:\s+(?:listele|göster|neler))?$/iu.test(text)) return async () => `${say(`${cards.length} Workspace cards:`, `Atölyede ${cards.length} kart var:`)}\n${cards.slice(0, 15).map(({ title }) => `• ${title}`).join('\n')}`;
    match = /^(?:создай|открой|create|open)\s+(?:новый |new )?(?:(?<agent>codex|кодекс|claude|клод|kimi)\s+)?(?:чат|chat)\s+(?:с названием |под названием |named |called )?[«"“](?<name>[^»"”]+)[»"”]$/iu.exec(text)
      || /^(?:yeni\s+)?(?:(?<agent>codex|claude|kimi)\s+)?sohbet(?:i)?\s+(?:aç|oluştur|başlat)\s+[«"“](?<name>[^»"”]+)[»"”]$/iu.exec(text)
      || /^[«"“](?<name>[^»"”]+)[»"”]\s+(?:adlı|adında|isimli|isminde)\s+(?:yeni\s+)?(?:(?<agent>codex|claude|kimi)\s+)?sohbet(?:i)?\s+(?:aç|oluştur|başlat)$/iu.exec(text);
    if (match) {
      let name; try { name = taskTitle(match.groups.name); } catch { return null; }
      const agent = /claude|клод/iu.test(match.groups.agent || '') ? 'claude' : /kimi/iu.test(match.groups.agent || '') ? 'kimi' : 'codex';
      return async () => { const chat = await call('open_chat', { agent, name, effort: defaultWorkerEffort }); return say(`Created "${chat.name}". The agent is starting.`, `"${chat.name}" oluşturuldu. Ajan başlatılıyor.`); };
    }
    return null;
  }
  ask(request) {
    if (!request.id || typeof request.text !== 'string' || !request.text.trim() || request.text.length > 30000) return Promise.reject(new Error(say('A request ID and a non-empty message are required', "Bir istek kimliği ve boş olmayan bir mesaj gerekli")));
    if (this.pending.has(request.id)) return this.pending.get(request.id);
    if (this.operations.has(request.id)) return Promise.resolve(this.operations.get(request.id));
    const promise = (async () => {
      const action = await this.plan(request);
      if (!action) return null;
      const operation = { id: request.id, text: request.text, status: 'running', at: new Date().toISOString(), route: 'direct' };
      this.operations.set(request.id, operation); await this.save();
      const start = performance.now();
      try { operation.result = await action(); operation.status = 'completed'; }
      catch (error) { operation.result = publicError(error); operation.status = 'failed'; }
      operation.durationMs = Math.round(performance.now() - start);
      await this.save(); this.completed(operation); return operation;
    })();
    this.pending.set(request.id, promise);
    return promise.finally(() => this.pending.delete(request.id));
  }
}
