// Tevhid AI Atölye: the Workshop's chats on the phone (desktop/service/mobile.mjs serves this page and its /api).
// Screens: PIN sign-in, Sohbetler (working chats and questions on top, every chat below, grouped), a chat to read
// and write, a waiting question full screen, and Bitenler. Plain modules, no build step; addresses are hashes:
// #/ · #/sohbet/<id> · #/soru/<chat>/<request> · #/bitenler · #/sorular.

const app = document.getElementById('app')
const zoom = document.getElementById('zoom')
const paths = {
  shield: '<path d="M12 22s7-3 7-9V6l-7-3-7 3v7c0 6 7 9 7 9Zm-3-10 2 2 4-4"/>',
  chat: '<path d="M21 11.5a8 8 0 0 1-8 8H4l1.8-3.3A8 8 0 1 1 21 11.5Zm-12 0h7"/>',
  messages: '<path d="M15.5 14.5A6.5 6.5 0 0 0 11 3H8a6 6 0 0 0-5 9.3l-1 3.2h8M21 18.5 22 21h-6a5 5 0 1 1 5-2.5Z"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 6-2 6-2 8h16c0-2-2-2-2-8m-8 12a2 2 0 0 0 4 0"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  archive: '<path d="M4 8h16v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1Zm-1-4h18v4H3zm7 8h4"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>', arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>', back: '<path d="M20 12H4m6-6-6 6 6 6"/>',
  check: '<path d="m5 12 4 4L19 6"/>', activity: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  question: '<circle cx="12" cy="12" r="9"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-2.9 2.2-2.9 4m0 3h.01"/>',
  brain: '<path d="M12 5C10 2 6 4 6 6 3 6 2 10 4 11c-2 2-1 5 2 6 1 3 4 4 6 2V5c2-3 6-1 6 1 3 0 4 4 2 5 2 2 1 5-2 6-1 3-4 4-6 2M4 11c3 1 3-3 8-2m-6 8c3-4 4-2 6-3m0-2h3m3 0h2m-8-3h1l2-2m-3 9h2l2 2"/><rect x="15" y="10" width="3" height="4" rx=".5"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
  mic: '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0m-7 7v3m-3 0h6"/>',
  send: '<path d="M12 20V4m-6 6 6-6 6 6"/>', zoom: '<path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4m-7-8h6m-3-3v6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>', logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11"/>',
}
const icon = (name, cls = '') => `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${paths[name]}</svg>`
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch])
const STATUS = { working: 'Çalışıyor', question: 'Soru bekliyor', done: 'Bitti' }
const IMAGE = /\.(png|jpe?g|webp|gif|avif|bmp)$/i
const IMAGE_PATH = /(?:[A-Za-z]:[\\/]|\\\\)[^\n"'<>|*?`()[\]]*?\.(?:png|jpe?g|webp|gif|avif|bmp)\b/gi
const brand = '<img class="mark" src="icon.svg" alt="">'

let painted = '', home = null, chat = null, filter = 'all', query = '', expanded = new Set(), timer = 0, drafts = {}, picks = {}, listening = null

async function api(path, data) {
  const response = await fetch(`/api${path}`, data === undefined ? { credentials: 'same-origin' } : { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
  const value = await response.json().catch(() => ({}))
  if (response.status === 401 && path !== '/login') { showLogin(); throw Object.assign(new Error(value.error || 'Giriş gerekli'), { quiet: true }) }
  if (!response.ok) throw new Error(value.error || 'Atölye yanıt vermedi.')
  return value
}
// `width`: a small copy made on the computer (mobile-thumbs.mjs); without it the original ("Tam boy").
const imageUrl = (file, chatId, width) => `/api/image?path=${encodeURIComponent(file)}${chatId ? `&chat=${encodeURIComponent(chatId)}` : ''}${width ? `&w=${width}` : ''}`
const clock = at => { const date = new Date(at); return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }) }
const when = at => {
  const date = new Date(at); if (Number.isNaN(date.getTime())) return ''
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86400000)
  return days <= 0 ? clock(at) : days === 1 ? 'Dün' : date.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })
}
const state = status => `<span class="state ${status}"><span class="dot"></span>${STATUS[status] || ''}</span>`
const avatar = (name, kind = '') => `<span class="avatar ${kind}">${icon(name)}</span>`
const badge = count => count ? `<span class="badge">${count > 9 ? '9+' : count}</span>` : ''
function toast(text) {
  app.querySelector('.toast')?.remove()
  const box = document.createElement('div'); box.className = 'toast'; box.setAttribute('role', 'alert'); box.textContent = text
  app.append(box); setTimeout(() => box.remove(), 4000)
}
const fail = error => { if (!error?.quiet) toast(error?.message || String(error)) }

// ── Markdown, lightly: headings, lists, code, bold; picture paths become pictures under the text ──
function inline(text) {
  return esc(text).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>').replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1')
}
export function pictures(text) {
  const found = []
  for (const match of String(text || '').matchAll(/!\[[^\]]*\]\(<?([^)>]+)>?\)/g)) if (IMAGE.test(match[1])) found.push(match[1])
  for (const match of String(text || '').matchAll(IMAGE_PATH)) found.push(match[0])
  return [...new Set(found.map(item => item.trim()))].filter(item => /^([A-Za-z]:[\\/]|\\\\)/.test(item)).slice(0, 12)
}
function markdown(text) {
  const lines = String(text || '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').split(/\r?\n/)
  const out = []; let list = null, code = null, para = []
  const flush = () => { if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; if (list) { out.push(`<${list.tag}>${list.items.map(item => `<li>${inline(item)}</li>`).join('')}</${list.tag}>`); list = null } }
  for (const line of lines) {
    if (code !== null) { if (/^\s*```/.test(line)) { out.push(`<pre>${esc(code.join('\n'))}</pre>`); code = null } else code.push(line); continue }
    if (/^\s*```/.test(line)) { flush(); code = []; continue }
    const trimmed = line.trim()
    // A line that is only a picture's path shows as the picture.
    if (IMAGE.test(trimmed) && pictures(trimmed).length && pictures(trimmed)[0] === trimmed.replace(/^[`"']|[`"']$/g, '')) { flush(); continue }
    const heading = /^(#{1,4})\s+(.*)$/.exec(trimmed)
    if (heading) { flush(); out.push(`<${heading[1].length <= 2 ? 'h3' : 'h4'}>${inline(heading[2])}</${heading[1].length <= 2 ? 'h3' : 'h4'}>`); continue }
    const item = /^(?:[-*•]|(\d+)[.)])\s+(.*)$/.exec(trimmed)
    if (item) { if (para.length) { const keep = list; list = null; flush(); list = keep } const tag = item[1] ? 'ol' : 'ul'; if (!list || list.tag !== tag) { flush(); list = { tag, items: [] } } list.items.push(item[2]); continue }
    if (!trimmed) { flush(); continue }
    if (list) flush()
    para.push(trimmed)
  }
  if (code !== null) out.push(`<pre>${esc(code.join('\n'))}</pre>`)
  flush()
  return out.join('')
}
const gallery = (files, chatId) => files.length ? `<div class="pictures">${files.map(file => `<button type="button" class="preview" data-zoom="${esc(imageUrl(file, chatId, 1600))}" data-full="${esc(imageUrl(file, chatId))}" data-name="${esc(file.split(/[\\/]/).pop())}"><img loading="lazy" decoding="async" src="${esc(imageUrl(file, chatId, files.length > 1 ? 480 : 960))}" alt="${esc(file.split(/[\\/]/).pop())}"><span class="zoomIcon">${icon('zoom')}</span></button>`).join('')}</div>` : ''

// ── Screens ──
function showLogin(error = '') {
  clearTimeout(timer)
  app.innerHTML = `<header class="top">${brand}<span class="top-name">Tevhid AI Atölye</span><span class="spacer"></span><span class="conn">${icon('shield')}Tailscale</span></header>
  <main class="signIn"><div class="loginHero">${brand}<span class="heroLabel">${icon('shield')}ÖZEL BAĞLANTI</span></div>
    <h1>Atölyene bağlan</h1><p>Bilgisayarındaki sohbetlerine ve işlerine Tailscale üzerinden ulaş.</p>
    <form class="pin" data-login><label for="pin">Atölye PIN’i</label><input id="pin" name="pin" type="password" inputmode="numeric" autocomplete="current-password" pattern="[0-9]*" maxlength="12" required>
      <small class="pinHelp">Bilgisayarında Ayarlar › Telefon bölümünde belirlediğin PIN.</small>${error ? `<p class="error" role="alert">${esc(error)}</p>` : ''}
      <button class="primary" type="submit">${icon('lock')}Bağlan</button></form>
    <span class="fill"></span>
    <details class="tinyHelp"><summary>${icon('question')}İlk kez mi bağlanıyorsun?</summary><p>Bilgisayarda ve telefonda Tailscale açık ve aynı hesapla girilmiş olmalı. Bilgisayarda Ayarlar › Telefon bölümünü aç, PIN belirle ve oradaki komutu bir kez çalıştır. Sonra bu sayfayı telefonda “Ana ekrana ekle” ile uygulama gibi kullanabilirsin.</p></details></main>`
  app.querySelector('#pin').focus()
}

/** Questions and approvals the user is waited for (the bell, the Sorular tab and the yellow number). */
const waitingCount = data => data.questions.reduce((sum, item) => sum + Math.max(1, item.questions.length), 0) + (data.approvals || []).length
const TOOL_NAMES = { Bash: 'Komut çalıştırma', PowerShell: 'Komut çalıştırma', Edit: 'Dosya değiştirme', MultiEdit: 'Dosya değiştirme', Write: 'Dosya yazma', WebFetch: 'Web sayfası okuma', NotebookEdit: 'Not defteri değiştirme' }
const approvalTitle = item => item.kind === 'plan' ? 'Plan onayı bekliyor' : `İzin bekliyor: ${TOOL_NAMES[item.tool] || item.tool}`
/** A waiting approval as the home screen and Sorular list show it: a tap opens its chat, where the buttons are. */
const approvalCard = item => `<button type="button" class="cardButton waitCard" data-go="#/sohbet/${esc(item.chatId)}">${avatar(item.kind === 'plan' ? 'check' : 'lock')}<span class="rowText"><strong>${esc(approvalTitle(item))}</strong><small>${esc(item.name)}${item.detail ? ` · ${esc(item.detail.slice(0, 80))}` : ''}</small></span>${icon('chevron', 'chev')}</button>`
/** The card inside a chat: what is asked, and İzin ver / Reddet (a plan: its text and Planı onayla / Reddet). */
function approvalBox(item) {
  return `<div class="approval" data-request="${esc(item.requestId)}"><div class="approvalHead">${avatar(item.kind === 'plan' ? 'check' : 'lock')}<strong>${esc(approvalTitle(item))}</strong></div>
    ${item.kind === 'plan' ? `<div class="reply planText">${markdown(item.plan || '')}</div>` : item.detail ? `<pre class="approvalDetail">${esc(item.detail)}</pre>` : ''}
    <div class="approvalButtons"><button type="button" class="ghost" data-approve="deny">Reddet</button><button type="button" class="primary" data-approve="allow">${icon('check')}${item.kind === 'plan' ? 'Planı onayla' : 'İzin ver'}</button></div></div>`
}

function homeScreen() {
  const data = home
  const questionCount = waitingCount(data)
  const todayDone = data.bitenler ? data.bitenler.entries.filter(entry => entry.date === data.bitenler.today).length : 0
  const visible = data.chats.filter(item => (filter === 'all' || (filter === 'archived' ? item.archived : !item.archived && item.status === filter))
    && (!query || `${item.name} ${item.project} ${item.group} ${item.preview}`.toLocaleLowerCase('tr').includes(query)))
  const groups = new Map()
  for (const item of visible) { const key = item.archived && filter !== 'archived' ? 'Arşiv' : item.group || 'Projesiz'; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(item) }
  const ordered = [...groups].sort(([a], [b]) => (a === 'Arşiv') - (b === 'Arşiv'))
  const row = item => `<button type="button" class="cardButton row" data-chat="${esc(item.id)}">${avatar(item.conductor ? 'brain' : item.archived ? 'archive' : 'messages', item.conductor ? 'beyin' : '')}
    <span class="rowText"><strong>${esc(item.name)}</strong><span class="sub">${item.status === 'done' ? '' : state(item.status)}${esc(item.agent === 'codex' ? 'Codex' : 'Claude')} · ${esc(item.project)}${item.preview ? ` · ${esc(item.preview)}` : ''}</span></span>
    <span class="rowTime">${esc(when(item.updatedAt))}</span>${icon('chevron', 'chev')}</button>`
  const groupHtml = ordered.map(([title, items]) => {
    const open = expanded.has(title) || query, shown = open ? items : items.slice(0, 6)
    return `<div class="groupTitle">${icon(title === 'Arşiv' ? 'archive' : 'folder')}${esc(title)}<small>${items.length}</small></div><div class="rows">${shown.map(row).join('')}${items.length > shown.length ? `<button type="button" class="more" data-expand="${esc(title)}">Tümünü göster (${items.length})</button>` : ''}</div>`
  }).join('')
  const pill = (id, label) => `<button type="button" class="pill" data-filter="${id}" aria-pressed="${filter === id}"><span>${label}</span></button>`
  return `<header class="top">${brand}<span class="top-name">Tevhid AI Atölye</span><span class="spacer"></span><span class="conn">${icon('shield')}Tailscale</span>
    <button type="button" class="iconBtn" data-go="#/sorular" aria-label="Bekleyen sorular">${icon('bell')}${badge(questionCount)}</button></header>
  <main class="main" data-scroll="home"><div class="pad">
    <div class="metrics" aria-label="Özet"><button type="button" class="metric green" data-filter="working"><strong>${data.working.length}</strong><span><span class="dot"></span>Çalışıyor</span></button>
      <button type="button" class="metric wait" data-go="#/sorular"><strong>${questionCount}</strong><span><span class="dot"></span>Seni bekliyor</span></button>
      <button type="button" class="metric done" data-go="#/bitenler"><strong>${todayDone}</strong><span><span class="dot"></span>Bugün biten</span></button></div>
    ${data.questions.slice(0, 3).map(item => `<button type="button" class="cardButton waitCard" data-go="#/soru/${esc(item.chatId)}/${esc(item.requestId)}">${avatar('question')}<span class="rowText"><strong>${esc(item.questions[0]?.header || item.questions[0]?.question || 'Bir soru var')}</strong><small>${esc(item.name)}</small></span>${icon('chevron', 'chev')}</button>`).join('')}
    ${(data.approvals || []).slice(0, 3).map(approvalCard).join('')}
    ${data.working.length ? `<div class="sectionHead"><h2>Çalışan işler</h2><small>${data.working.length} iş</small></div><div class="rows">${data.working.map(row).join('')}</div>` : ''}
    ${data.beyin ? `<button type="button" class="cardButton hero" data-chat="${esc(data.beyin.id)}">${avatar('brain', 'beyin')}<span class="rowText"><strong>Beyin</strong><small>${data.beyin.status === 'working' ? 'Çalışıyor · sohbete gir' : 'Sohbete devam et'}</small></span><span class="arrowBox">${icon('arrow')}</span></button>` : ''}
    <label class="search">${icon('search')}<input type="search" data-search value="${esc(query)}" placeholder="Sohbet veya proje ara" aria-label="Sohbet veya proje ara"></label>
    <div class="pills" role="group" aria-label="Süzgeç">${pill('all', 'Tümü')}${pill('working', 'Çalışıyor')}${pill('question', 'Soru bekliyor')}${pill('done', 'Bitti')}${pill('archived', 'Arşiv')}</div>
    <div class="sectionHead"><h2>Sohbetler</h2><small>${visible.length} sohbet</small></div>
    ${groupHtml || '<p class="empty">Bu süzgeçte sohbet yok.</p>'}
  </div></main>${tabs('home', questionCount)}`
}
function tabs(active, questions) {
  const unread = home?.bitenler?.unread || 0
  const tab = (id, href, name, symbol, count = 0) => `<button type="button" class="tab" ${active === id ? 'aria-current="page"' : ''} data-go="${href}"><span class="navIcon">${icon(symbol)}</span>${name}${badge(count)}</button>`
  return `<nav class="tabs" aria-label="Bölümler">${tab('home', '#/', 'Sohbetler', 'messages')}${home?.beyin ? tab('beyin', `#/sohbet/${home.beyin.id}`, 'Beyin', 'brain') : ''}${tab('questions', '#/sorular', 'Sorular', 'question', questions)}${tab('done', '#/bitenler', 'Bitenler', 'check', unread)}</nav>`
}

function chatScreen(id) {
  const data = chat
  const info = data.chat
  const items = data.messages.map(message => {
    if (message.role === 'user') return `<div class="msg user">${esc(message.text)}<br><time>${esc(clock(message.at))}</time></div>`
    if (message.role === 'assistant') {
      const files = pictures(message.text)
      return `<div class="msg"><div class="msgTitle">${avatar(info.conductor ? 'brain' : 'chat', info.conductor ? 'beyin' : '')}${esc(info.conductor ? 'Beyin' : info.agent === 'codex' ? 'Codex' : 'Claude')}<time>${esc(clock(message.at))}</time></div>
        ${message.text ? `<div class="reply">${markdown(message.text)}${gallery(files, id)}</div>` : ''}${message.tools ? `<div class="tools">${message.tools} araç kullandı</div>` : ''}</div>`
    }
    if (message.role === 'question') {
      const waiting = message.status === 'pending' && data.questions.some(item => item.requestId === message.requestId)
      const answered = message.answers ? Object.values(message.answers).flat().join(', ') : ''
      return waiting ? `<button type="button" class="cardButton waitCard askCard" data-go="#/soru/${esc(id)}/${esc(message.requestId)}">${avatar('question')}<span class="rowText"><strong>${esc(message.questions[0]?.header || message.questions[0]?.question || 'Soru')}</strong><small>Yanıtlamak için dokun</small></span>${icon('chevron', 'chev')}</button>`
        : `<p class="note">Soru: ${esc(message.questions[0]?.question || '')}${answered ? ` · Yanıt: ${esc(answered)}` : message.status === 'denied' ? ' · Atlandı' : ''}</p>`
    }
    if (message.role === 'approval') {
      const waiting = (data.approvals || []).find(item => item.requestId === message.requestId)
      return waiting ? approvalBox(waiting) : `<p class="note">${esc(approvalTitle(message))}</p>`
    }
    if (message.role === 'error') return `<div class="msg error"><div class="reply">${esc(message.text)}</div></div>`
    return `<p class="note">${esc(message.text)}</p>`
  }).join('')
  const canWrite = info.canWrite
  return `<header class="top top-chat"><button type="button" class="iconBtn" data-go="#/" aria-label="Geri">${icon('back')}</button>${avatar(info.conductor ? 'brain' : 'chat', info.conductor ? 'beyin' : '')}
    <span class="heading"><span class="top-name">${esc(info.conductor ? 'Beyin' : info.name)}</span><span class="sub">${esc(info.agent === 'codex' ? 'Codex' : 'Claude Code')} · ${state(data.questions?.length || data.approvals?.length ? 'question' : data.working ? 'working' : info.status === 'working' ? 'done' : info.status)}</span></span></header>
  <main class="main" data-scroll="chat"><div class="thread">${data.screen ? `<pre class="terminal">${esc(data.screen)}</pre>` : items || '<p class="empty">Bu sohbette henüz mesaj yok.</p>'}</div></main>
  ${canWrite ? `<form class="compose" data-send>${data.working ? '<p class="notice">Çalışıyor; yazdığın mesaj sıraya girer.</p>' : ''}<div class="composerLine">${speech ? `<button type="button" class="iconBtn" data-mic aria-label="Sesle yaz" aria-pressed="${!!listening}">${icon('mic')}</button>` : ''}<textarea name="text" rows="1" placeholder="${esc(info.conductor ? 'Beyin’e mesaj yaz…' : 'Mesaj yaz…')}" aria-label="Mesaj" enterkeyhint="send">${esc(drafts[id] || '')}</textarea><button type="submit" class="primary" aria-label="Gönder">${icon('send')}</button></div></form>`
    : '<p class="compose notice">Bu bir terminal sohbeti; ona bilgisayardan yazabilirsin.</p>'}`
}

/** A waiting question full screen: the answer's status summary and its pictures above, the choices below. */
function questionScreen(chatId, requestId) {
  const panel = chat?.questions.find(item => item.requestId === requestId)
  if (!panel) return `<header class="top top-chat"><button type="button" class="iconBtn" data-go="#/" aria-label="Geri">${icon('back')}</button><span class="heading"><span class="top-name">Soru</span></span></header>
    <main class="main"><div class="allClear">${avatar('check')}<h2>Bu soru artık beklemiyor</h2><p>Yanıtlanmış ya da sohbet devam etmiş olabilir.</p><button type="button" class="primary" data-go="#/sohbet/${esc(chatId)}">Sohbete git</button></div></main>`
  const pick = picks[requestId] ||= { step: 0, chosen: {}, other: {} }
  const question = panel.questions[pick.step], key = question.key
  const chosen = pick.chosen[key] || []
  const index = chat.messages.findIndex(message => message.role === 'question' && message.requestId === requestId)
  const before = chat.messages.slice(0, index < 0 ? undefined : index).reverse().find(message => message.role === 'assistant' && message.text)
  const parts = String(question.question || '').split(/^##\s*Soru\s*$/m)
  const title = (parts.length > 1 ? parts[1] : parts[0]).trim(), context = parts.length > 1 ? parts[0].trim() : ''
  const option = item => { const recommended = /\(Önerilen\)\s*$/.test(item.label); const label = item.label.replace(/\s*\(Önerilen\)\s*$/, '')
    return `<button type="button" class="option${question.multiSelect ? ' multi' : ''}" data-option="${esc(item.label)}" aria-pressed="${chosen.includes(item.label)}"><span class="radioDot"></span><span><strong>${esc(label)}</strong>${recommended ? '<span class="recommended">Önerilen</span>' : ''}${item.description ? `<small>${esc(item.description)}</small>` : ''}</span></button>` }
  const last = pick.step === panel.questions.length - 1
  const ready = chosen.length || (pick.other[key] || '').trim()
  return `<header class="top top-chat"><button type="button" class="iconBtn" data-go="#/sohbet/${esc(chatId)}" aria-label="Sohbete dön">${icon('back')}</button>${avatar('question')}
    <span class="heading"><span class="top-name">Bekleyen soru</span><span class="sub">${esc(chat.chat.conductor ? 'Beyin' : chat.chat.name)}</span></span>${panel.questions.length > 1 ? `<span class="steps">${pick.step + 1}/${panel.questions.length}</span>` : ''}</header>
  <main class="main"><div class="askPage">${question.header ? `<span class="chip">${esc(question.header)}</span>` : ''}
    <h1>${inline(title)}</h1>${context ? `<div class="context">${markdown(context)}</div>` : ''}
    ${before ? `${gallery(pictures(before.text), chatId)}<details class="summary"><summary>Durum özetini oku</summary><div class="reply">${markdown(before.text)}</div></details>` : ''}
    <div class="options" role="group" aria-label="Seçenekler">${question.options.map(option).join('')}</div>
    ${question.other ? `<label class="other"><span class="sub">Ya da kendi yanıtını yaz</span><textarea data-other rows="2" placeholder="Diğer…">${esc(pick.other[key] || '')}</textarea></label>` : ''}
  </div></main>
  <div class="answerBar"><button type="button" class="ghost" data-skip>${panel.questions.length > 1 ? 'Hepsini atla' : 'Atla'}</button><button type="button" class="primary" data-answer ${ready ? '' : 'disabled'}>${icon('check')}${last ? 'Yanıtı gönder' : 'Sonraki'}</button></div>`
}

function questionsScreen() {
  const list = home.questions, approvals = home.approvals || []
  return `<header class="top">${brand}<span class="top-name">Sorular</span></header>
  <main class="main"><div class="pad"><div class="pageHead"><div><h1>Bekleyen sorular</h1><p>Beyin’in ve diğer sohbetlerin senden beklediği kararlar.</p></div></div>
    ${approvals.map(approvalCard).join('')}${list.length || approvals.length ? list.map(item => `<button type="button" class="cardButton waitCard" data-go="#/soru/${esc(item.chatId)}/${esc(item.requestId)}">${avatar('question')}<span class="rowText"><strong>${esc(item.questions[0]?.header || item.questions[0]?.question || 'Soru')}</strong><small>${esc(item.name)}${item.questions.length > 1 ? ` · ${item.questions.length} soru` : ''}</small></span>${icon('chevron', 'chev')}</button>`).join('')
    : `<div class="allClear">${avatar('check')}<h2>Bekleyen soru yok</h2><p>Bir sohbet sana soru sorduğunda burada görünür.</p></div>`}
  </div></main>${tabs('questions', waitingCount(home))}`
}

function bitenlerScreen() {
  const data = home.bitenler
  const entries = data?.entries || []
  return `<header class="top">${brand}<span class="top-name">Bitenler</span></header>
  <main class="main"><div class="pad"><div class="pageHead"><div><h1>Bitenler</h1><p>Beyin’in bitirdiği işler, en yenisi üstte.</p></div></div>
    ${entries.length ? entries.map(entry => `<article class="reportItem${entry.read ? '' : ' unread'}"><h3><span>${esc(entry.title)}</span><time>${esc(entry.date === data.today ? entry.time : `${entry.date.slice(8)}.${entry.date.slice(5, 7)} ${entry.time}`)}</time></h3>${entry.result ? `<p>${esc(entry.result)}</p>` : ''}${entry.image ? gallery([entry.image]) : ''}</article>`).join('')
    : '<p class="empty">Henüz biten iş yok.</p>'}
  </div></main>${tabs('done', waitingCount(home))}`
}

// ── Routing and refresh ──
const route = () => location.hash.replace(/^#/, '') || '/'
function paint(html, keepScroll = true) {
  const scroller = app.querySelector('.main'), focused = document.activeElement
  const at = keepScroll && scroller ? { top: scroller.scrollTop, bottom: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight, kind: scroller.dataset.scroll } : null
  const typing = focused?.matches?.('textarea, input') ? { selector: focused.matches('[data-search]') ? '[data-search]' : focused.matches('[data-other]') ? '[data-other]' : 'textarea[name="text"]', start: focused.selectionStart, end: focused.selectionEnd } : null
  app.innerHTML = html
  const next = app.querySelector('.main')
  if (next && at && next.dataset.scroll === at.kind) next.scrollTop = at.kind === 'chat' && at.bottom < 80 ? next.scrollHeight : at.top
  else if (next?.dataset.scroll === 'chat') next.scrollTop = next.scrollHeight
  if (typing) { const field = app.querySelector(typing.selector); if (field) { field.focus(); try { field.setSelectionRange(typing.start, typing.end) } catch { /* search fields */ } } }
  grow()
}
function grow() { const box = app.querySelector('textarea[name="text"]'); if (box) { box.style.height = 'auto'; box.style.height = `${Math.min(150, box.scrollHeight + 2)}px` } }

function unchanged(path, data, polling) {
  const stamp = `${path}|${JSON.stringify(data)}`
  const same = polling && stamp === painted
  painted = stamp
  return same
}
async function render(keepScroll = false) {
  clearTimeout(timer)
  const path = route()
  const chatMatch = /^\/sohbet\/([\w-]+)$/.exec(path), questionMatch = /^\/soru\/([\w-]+)\/([^/]+)$/.exec(path)
  try {
    if (chatMatch || questionMatch) {
      const id = (chatMatch || questionMatch)[1]
      const fresh = await api(`/chats/${encodeURIComponent(id)}`)
      if (route() !== path) return
      chat = fresh
      // A look that found nothing new leaves the screen (and its pictures) as it is.
      if (!unchanged(path, fresh, keepScroll)) paint(chatMatch ? chatScreen(id) : questionScreen(id, decodeURIComponent(questionMatch[2])), keepScroll)
    } else {
      const fresh = await api('/home')
      if (route() !== path) return
      home = fresh
      if (!unchanged(path, fresh, keepScroll)) paint(path === '/bitenler' ? bitenlerScreen() : path === '/sorular' ? questionsScreen() : homeScreen(), keepScroll)
    }
  } catch (error) { fail(error); if (error?.quiet) return }
  // Live enough without a socket: a quick look every few seconds while the page is in front, none on a question.
  if (!questionMatch) timer = setTimeout(() => { if (document.visibilityState === 'visible' && !app.querySelector('.option[aria-pressed="true"]')) void render(true); else timer = setTimeout(() => void render(true), 2000) }, chatMatch ? 2500 : 5000)
}

// ── Voice ──
// In the Android app (a WebView) the phone's own speech service listens through the app (window.AtolyeCepteSes, after
// the microphone permission): a WebView has SpeechRecognition, but it always fails with not-allowed. In a phone browser
// (Chrome over HTTPS) its SpeechRecognition is used. Elsewhere there is no microphone button; the keyboard's mic works.
const nativeVoice = window.AtolyeCepteSes
const inWebView = /; wv\)/.test(navigator.userAgent)
const browserSpeech = inWebView ? null : window.SpeechRecognition || window.webkitSpeechRecognition
const speech = !!(nativeVoice || browserSpeech)
const NO_MIC = 'Mikrofon izni verilmedi. Telefonun ayarlarından Tevhid AI Atölye’ye mikrofon izni ver.'
const VOICE_ERRORS = { 'not-allowed': NO_MIC, permission: NO_MIC, 'no-speech': 'Ses duyulmadı; yeniden dene.', network: 'Ses tanıma için telefonun internete bağlı olması gerekiyor.', unavailable: 'Bu telefonda ses tanıma hizmeti yok. Klavyedeki mikrofonu kullanabilirsin.', busy: 'Ses tanıma meşgul; birazdan yeniden dene.' }
let voiceBase = '', voiceChat = ''
function setListening(on) { listening = on || null; app.querySelector('[data-mic]')?.setAttribute('aria-pressed', String(!!on)) }
/** What is heard goes after what was already in the box; a final result stays, a partial one is replaced. */
function heard(text, final) {
  const said = String(text || '').trim()
  drafts[voiceChat] = [voiceBase, said].filter(Boolean).join(' ')
  if (final) voiceBase = drafts[voiceChat]
  const box = app.querySelector('textarea[name="text"]')
  if (box && route().split('/')[2] === voiceChat) { box.value = drafts[voiceChat]; grow() }
}
/** The Android app calls this: { type: 'partial' | 'final' | 'end' | 'error', text?, error? }. */
window.cepteSes = event => {
  if (event?.type === 'partial' || event?.type === 'final') heard(event.text, event.type === 'final')
  else if (event?.type === 'error') { setListening(false); toast(VOICE_ERRORS[event.error] || 'Ses tanınamadı; yeniden dene.') }
  else if (event?.type === 'end') setListening(false)
}
function toggleMic() {
  if (!listening) { voiceChat = route().split('/')[2]; voiceBase = (drafts[voiceChat] || '').trim() }
  if (nativeVoice) {
    if (listening) { nativeVoice.stop(); setListening(false); return }
    setListening(true); nativeVoice.start('tr-TR'); return
  }
  if (listening) { listening.stop(); return }
  const recognition = new browserSpeech(); recognition.lang = 'tr-TR'; recognition.interimResults = true; recognition.continuous = false
  recognition.onresult = event => { const result = event.results[event.results.length - 1]; heard(result[0].transcript, result.isFinal) }
  recognition.onend = () => setListening(false)
  recognition.onerror = event => { setListening(false); if (event.error !== 'aborted') toast(VOICE_ERRORS[event.error] || 'Ses tanınamadı; yeniden dene.') }
  setListening(recognition); recognition.start()
}

app.addEventListener('click', event => {
  const target = event.target.closest('button, a')
  if (!target) return
  if (target.dataset.go !== undefined) { location.hash = target.dataset.go; return }
  if (target.dataset.chat) { location.hash = `#/sohbet/${target.dataset.chat}`; return }
  if (target.dataset.filter) { filter = filter === target.dataset.filter && target.classList.contains('metric') ? 'all' : target.dataset.filter; paint(homeScreen(), false); return }
  if (target.dataset.expand) { expanded.add(target.dataset.expand); paint(homeScreen()); return }
  if (target.dataset.zoom) { zoom.querySelector('#zoomImage').src = target.dataset.zoom; zoom.querySelector('#zoomName').textContent = target.dataset.name || ''; const full = zoom.querySelector('[data-full-size]'); full.dataset.src = target.dataset.full; full.hidden = false; zoom.showModal(); return }
  if (target.matches('[data-mic]')) { toggleMic(); return }
  if (target.dataset.approve) { void approve(route().split('/')[2], target.closest('[data-request]').dataset.request, target.dataset.approve, target); return }
  const [, , chatId, requestId] = route().split('/')
  if (target.dataset.option !== undefined) {
    const pick = picks[decodeURIComponent(requestId)], question = chat.questions.find(item => item.requestId === decodeURIComponent(requestId)).questions[pick.step]
    const list = pick.chosen[question.key] || []
    pick.chosen[question.key] = question.multiSelect ? (list.includes(target.dataset.option) ? list.filter(item => item !== target.dataset.option) : [...list, target.dataset.option]) : list[0] === target.dataset.option ? [] : [target.dataset.option]
    paint(questionScreen(chatId, decodeURIComponent(requestId))); return
  }
  if (target.matches('[data-answer]')) { void answer(chatId, decodeURIComponent(requestId), false); return }
  if (target.matches('[data-skip]')) { void answer(chatId, decodeURIComponent(requestId), true) }
})
app.addEventListener('input', event => {
  if (event.target.matches('[data-search]')) { query = event.target.value.trim().toLocaleLowerCase('tr'); paint(homeScreen()); return }
  if (event.target.matches('textarea[name="text"]')) { drafts[route().split('/')[2]] = event.target.value; grow(); return }
  if (event.target.matches('[data-other]')) {
    const requestId = decodeURIComponent(route().split('/')[3]), pick = picks[requestId]
    const question = chat.questions.find(item => item.requestId === requestId).questions[pick.step]
    pick.other[question.key] = event.target.value
    app.querySelector('[data-answer]').disabled = !((pick.chosen[question.key] || []).length || event.target.value.trim())
  }
})
app.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey && event.target.matches('textarea[name="text"]') && !matchMedia('(pointer:coarse)').matches) { event.preventDefault(); event.target.form.requestSubmit() }
})
app.addEventListener('submit', async event => {
  event.preventDefault()
  const form = event.target
  if (form.matches('[data-login]')) {
    const button = form.querySelector('button'); button.disabled = true
    try { await api('/login', { pin: form.pin.value.trim() }); await render() } catch (error) { showLogin(error.message) }
    return
  }
  if (form.matches('[data-send]')) {
    const id = route().split('/')[2], text = form.text.value.trim()
    if (!text) return
    const button = form.querySelector('[type="submit"]'); button.disabled = true
    try { await api(`/chats/${encodeURIComponent(id)}/send`, { text }); drafts[id] = ''; await render(false) } catch (error) { fail(error); button.disabled = false }
  }
})
async function approve(chatId, requestId, decision, button) {
  button.closest('.approval').querySelectorAll('button').forEach(item => { item.disabled = true })
  try { await api(`/chats/${encodeURIComponent(chatId)}/approve`, { requestId, decision }); toast(decision === 'deny' ? 'Reddedildi.' : 'Onaylandı; iş devam ediyor.') }
  catch (error) { fail(error) }
  void render(true)
}
async function answer(chatId, requestId, skip) {
  const pick = picks[requestId], panel = chat.questions.find(item => item.requestId === requestId)
  if (!skip && pick.step < panel.questions.length - 1) { pick.step += 1; paint(questionScreen(chatId, requestId), false); return }
  const answers = Object.fromEntries(panel.questions.map(question => [question.key, [...(pick.chosen[question.key] || []), ...((pick.other[question.key] || '').trim() ? [pick.other[question.key].trim()] : [])]]))
  app.querySelectorAll('.answerBar button').forEach(button => { button.disabled = true })
  try { await api(`/chats/${encodeURIComponent(chatId)}/answer`, skip ? { requestId, skip: true } : { requestId, answers }); delete picks[requestId]; location.hash = `#/sohbet/${chatId}` }
  catch (error) { fail(error); void render(true) }
}
zoom.querySelector('[data-close-zoom]').innerHTML = icon('close')
zoom.addEventListener('click', event => {
  const full = event.target.closest('[data-full-size]')
  if (full) { zoom.querySelector('#zoomImage').src = full.dataset.src; full.hidden = true; return }
  if (event.target === zoom || event.target.closest('[data-close-zoom]')) zoom.close()
})
window.addEventListener('hashchange', () => void render(false))
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && app.querySelector('.main')) void render(true) })
if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {})

api('/me').then(() => render()).catch(error => { if (!error?.quiet) showLogin() })
