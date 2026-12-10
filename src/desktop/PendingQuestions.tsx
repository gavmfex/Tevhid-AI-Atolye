import { useState } from 'react'
import { api, reportError } from './client'
import { dropPending, jumpToQuestion, usePendingQuestions, type PendingItem, type PendingQuestion } from './pendingQuestionsStore'
import { Icon } from './Icons'
import { t } from '../i18n'
import './pending-questions.css'

// Bekleyen sorular (2026-12-09): the questions chats left without waiting (post_question, pending-questions.mjs) and
// every open question panel, one list from /api/pending-questions. Small by default (the user, 2026-12-09: "normal
// duruşu küçük olsun, tıklayınca büyüsün"): a one-line strip above a chat and a narrow edge tab on Ultra Takip's right;
// opened, one line per question; a question clicked opens in full (text, choices, own answer, pictures) with
// "Sohbette aç", which opens the asking chat at that question. Open or closed is remembered.

const recommendedOf = (question: PendingQuestion, label: string) => question.recommended === label || /\(Önerilen\)\s*$/.test(label)
const withoutMark = (label: string) => label.replace(/\s*\(Önerilen\)\s*$/, '')
const since = (at: string | null) => {
  if (!at) return ''
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 60000))
  return minutes < 1 ? t('just now') : minutes < 60 ? t('{n} min ago', { n: minutes }) : minutes < 1440 ? t('{n} h ago', { n: Math.round(minutes / 60) }) : t('{n} d ago', { n: Math.round(minutes / 1440) })
}
const titleOf = (item: PendingItem) => { const first = item.questions[0]; return first?.header || first?.question.replace(/\s+/g, ' ') || t('Question') }
// Open or closed, kept per place.
const useRemembered = (key: string): [boolean, (value: boolean) => void] => {
  const [value, setValue] = useState(() => localStorage.getItem(key) === '1')
  return [value, next => { setValue(next); localStorage.setItem(key, next ? '1' : '0') }]
}

/** A question opened in full: its whole text, choices with their lines, an own answer, its pictures; one click answers a single choice. */
export function PendingDetail({ item, openInChat }: { item: PendingItem; openInChat: (item: PendingItem) => void }) {
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const [own, setOwn] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [big, setBig] = useState<string | null>(null)
  const quick = item.questions.length === 1 && !item.questions[0].multiSelect
  const secret = item.questions.some(question => question.secret)
  const valuesOf = (question: PendingQuestion, extra?: string) => {
    const typed = (own[question.key] || '').trim()
    return [...(extra ? [extra] : (picked[question.key] || [])), ...(typed && !extra ? [typed] : [])]
  }
  const ready = item.questions.every(question => valuesOf(question).length > 0)
  const send = async (choice?: string) => {
    if (busy) return
    const answers = Object.fromEntries(item.questions.map(question => [question.key, valuesOf(question, choice)]))
    setBusy(true)
    try {
      await api('/pending-questions/answer', { id: item.id, answers })
      dropPending(item.id)
    } catch (error) { reportError(error) } finally { setBusy(false) }
  }
  const dismiss = () => { api('/pending-questions/dismiss', { id: item.id }).then(() => dropPending(item.id), reportError) }
  const toggle = (question: PendingQuestion, label: string) => setPicked(current => {
    const list = current[question.key] || []
    return { ...current, [question.key]: question.multiSelect ? (list.includes(label) ? list.filter(value => value !== label) : [...list, label]) : list.includes(label) ? [] : [label] }
  })
  return <div className="pq-detail" data-pending-id={item.id} aria-busy={busy}>
    {item.questions.map(question => <div key={question.key} className="pq-q">
      {question.header && item.questions.length > 1 && <span className="pq-header">{question.header}</span>}
      <p className="pq-text">{question.question}</p>
      {!secret && question.options.length > 0 && <div className="pq-options" role="group" aria-label={t('Choices')}>
        {question.options.map(option => { const on = (picked[question.key] || []).includes(option.label)
          return <button key={option.label} type="button" className={`pq-option${on ? ' on' : ''}${recommendedOf(question, option.label) ? ' recommended' : ''}`} aria-pressed={on} disabled={busy}
            onClick={() => quick ? void send(option.label) : toggle(question, option.label)}>
            {question.multiSelect && <i className="pq-box">{on && <Icon name="check-circle" size={10} />}</i>}
            <span className="pq-option-text"><b>{withoutMark(option.label)}{recommendedOf(question, option.label) && <em>{t('Recommended')}</em>}</b>{option.description && <small>{option.description}</small>}</span>
          </button> })}
      </div>}
      {!secret && question.other && <form className="pq-own" onSubmit={event => { event.preventDefault(); if (quick ? (own[question.key] || '').trim() : ready) void send() }}>
        <input value={own[question.key] || ''} onChange={event => setOwn(current => ({ ...current, [question.key]: event.target.value }))} placeholder={question.options.length ? t('Or write your own answer…') : t('Write your answer…')} aria-label={t('Your answer')} disabled={busy} />
        {quick && <button type="submit" className="pq-send" disabled={busy || !(own[question.key] || '').trim()} title={t('Send')} aria-label={t('Send')}><Icon name="send" size={13} /></button>}
      </form>}
    </div>)}
    {item.images.length > 0 && <div className="pq-images">{item.images.map(image => <button key={image.path} type="button" onClick={() => setBig(image.url)} title={image.path} aria-label={t('Show large')}><img src={image.url} alt="" loading="lazy" /></button>)}</div>}
    <div className="pq-actions">
      <button type="button" className="pq-open" onClick={() => openInChat(item)}><Icon name="chats" size={12} />{t('Open in the chat')}</button>
      {item.kind === 'posted' && <button type="button" className="pq-open quiet" onClick={dismiss} title={t('Remove without answering')}>{t('Remove')}</button>}
      {!secret && !quick && <button type="button" className="pq-submit" disabled={busy || !ready} onClick={() => void send()}><Icon name="send" size={12} />{t('Send answer')}</button>}
    </div>
    {big && <div className="pq-lightbox" role="dialog" aria-label={t('Show large')} onClick={() => setBig(null)}><img src={big} alt="" /></div>}
  </div>
}

/** One line per question; a click opens it in full below the line. */
function PendingRows({ items, showChat, openInChat }: { items: PendingItem[]; showChat: boolean; openInChat: (item: PendingItem) => void }) {
  const [opened, setOpened] = useState<string | null>(null)
  return <ul className="pq-rows">{items.map(item => { const open = opened === item.id
    return <li key={item.id} className={`pq-row${open ? ' open' : ''}`} data-kind={item.kind}>
      <button type="button" className="pq-line" aria-expanded={open} onClick={() => setOpened(open ? null : item.id)}>
        <i className="pq-dot" />
        <span className="pq-title">{titleOf(item)}</span>
        {showChat && <span className="pq-from">{item.conductor ? 'Beyin' : item.chatName}</span>}
        {item.images.length > 0 && <Icon name="image" size={11} />}
        <small className="pq-age">{since(item.at)}</small>
      </button>
      {open && <PendingDetail item={item} openInChat={openInChat} />}
    </li> })}</ul>
}

/**
 * Above a chat: one line, "Bekleyen sorular (N)"; opened, this chat's posted questions one per line. An open question
 * panel of this chat already stands in the flow, so here it only counts and its line leads to it.
 */
export function ChatPendingQuestions({ chatId }: { chatId: string }) {
  const all = usePendingQuestions()
  const mine = all.filter(item => item.chatId === chatId)
  const [open, setOpen] = useRemembered('atolye.pendingChatOpen')
  if (!mine.length) return null
  // A site approval answers from here too; a question panel stands in the flow below.
  const posted = mine.filter(item => item.kind !== 'panel'), panels = mine.length - posted.length
  return <section className="pq-strip" aria-label={t('Waiting questions')} data-open={open ? '' : undefined}>
    <button type="button" className="pq-strip-head" onClick={() => setOpen(!open)} aria-expanded={open}>
      <Icon name="help" size={12} /><b>{t('Waiting questions')}</b><span className="pq-count">{mine.length}</span>
      {!open && posted[0] && <span className="pq-peek">{titleOf(posted[0])}</span>}
      <Icon name="arrow" size={10} style={{ transform: open ? 'rotate(90deg)' : undefined }} />
    </button>
    {open && <div className="pq-body">
      <PendingRows items={posted} showChat={false} openInChat={item => jumpToQuestion(item.chatId, item.at)} />
      {panels > 0 && <button type="button" className="pq-panel-note" onClick={() => { const panel = mine.find(item => item.kind === 'panel'); if (panel) jumpToQuestion(chatId, panel.at) }}>
        {t('{n} question panel waits below in the chat', { n: panels })}</button>}
    </div>}
  </section>
}

/** Ultra Takip's right edge: a narrow tab with the count; opened, every chat's questions one per line. Nothing when none waits. */
export function UltraPendingQuestions({ openChat }: { openChat: (id: string) => void }) {
  const all = usePendingQuestions()
  const [open, setOpen] = useRemembered('atolye.pendingUltraOpen')
  if (!all.length) return null
  const openInChat = (item: PendingItem) => { openChat(item.chatId); jumpToQuestion(item.chatId, item.at) }
  if (!open) return <aside className="pq-ultra folded" aria-label={t('Waiting questions')}>
    <button type="button" className="pq-tab" onClick={() => setOpen(true)} title={t('Waiting questions')} aria-expanded={false}>
      <Icon name="help" size={14} /><span className="pq-count">{all.length}</span><span className="pq-tab-text">{t('Waiting questions')}</span>
    </button>
  </aside>
  return <aside className="pq-ultra" aria-label={t('Waiting questions')}>
    <header className="pq-ultra-head"><Icon name="help" size={13} /><h2>{t('Waiting questions')}</h2><span className="pq-count">{all.length}</span>
      <button type="button" className="pq-x" onClick={() => setOpen(false)} title={t('Fold')} aria-label={t('Fold')} aria-expanded><Icon name="arrow" size={12} /></button></header>
    <div className="pq-body"><PendingRows items={all} showChat openInChat={openInChat} /></div>
  </aside>
}
