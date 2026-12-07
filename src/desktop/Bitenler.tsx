import { useEffect, useMemo, useRef, useState } from 'react'
import { questionsOf, timeOf, type BeyinItem } from './beyinChat'
import { api, onServiceEvent, reportError } from './client'
import { Icon } from './Icons'
import { t } from '../i18n'
import './bitenler.css'

// Bitenler: Beyin's finished work as one list, the same in the Beyin box (Günlük tab, VoiceDock.tsx) and on Ultra
// Takip's Beyin panel (a tab beside Ekip) and strip (a button that opens it). The lines come from beyin/bitenler.md
// (desktop/service/bitenler.mjs), newest first, grouped by day. A line stays "new" until the user presses "Aç" (or
// "Tümü okundu"); seeing it does not read it. "Cevapla" shows when Beyin asked something about that work, and takes
// the user to the question. Look: workspace/maketler/atolye/beyin-bitenler.html, row style B (Kart).

export type BitenKind = 'plan' | 'link' | 'web' | 'folder' | 'file' | 'image' | 'mockup' | 'none'
export interface BitenEntry { id: string; date: string; time: string; title: string; result: string; target: string; kind: BitenKind; missing?: boolean; thumb?: string | null; read: boolean }
export interface BitenData { today: string; file: string; entries: BitenEntry[]; unread: number }
export type BitenFilter = 'today' | 'all'
type Bot = Extract<BeyinItem, { kind: 'bot' }>

/** The list, kept up live: the file changing and a line read anywhere come as one event. */
export function useBitenler() {
  const [list, setList] = useState<BitenData | null>(null)
  useEffect(() => {
    let live = true
    const load = () => api<BitenData>('/bitenler').then(value => { if (live) setList(value) }).catch(() => { /* bağlantı dönünce yeniden yüklenir */ })
    void load()
    const stop = onServiceEvent(event => { if (event.type === 'bitenler-changed' || event.type === 'connected') void load() })
    return () => { live = false; stop() }
  }, [])
  return list
}

/** "Aç": the service opens it the usual way (bitenler.mjs) and the line becomes read. */
export async function openBiten(entry: BitenEntry) {
  try {
    const value = await api<{ opened: string; href?: string }>('/bitenler/open', { id: entry.id })
    if (value.opened === 'web' && value.href) window.open(value.href, '_blank', 'noreferrer')
    return value.opened
  } catch (error) { reportError(error); return null }
}
export const readAllBiten = () => api('/bitenler/read', { all: true }).catch(reportError)

const canOpen = (entry: BitenEntry) => entry.kind !== 'none' && !entry.missing
const ICON: Record<BitenKind, string> = { plan: 'plan', link: 'link', web: 'external', folder: 'folder', file: 'doc', image: 'image', mockup: 'mockup', none: 'check' }
const kindName = (kind: BitenKind) => ({ plan: t('plan'), link: t('link'), web: t('web page'), folder: t('folder'), file: t('file'), image: t('image'), mockup: t('mockup'), none: t('work') }[kind])
const openTitle = (kind: BitenKind) => ({ plan: t('Open the card'), link: t('Open the screen'), web: t('Open the page'), folder: t('Open the folder'), file: t('Open the file'), image: t('Open the image'), mockup: t('Open the mockup'), none: '' }[kind])

const at = (entry: Pick<BitenEntry, 'date' | 'time'>) => new Date(`${entry.date}T${entry.time}:00`).getTime()
const words = (text: string) => text.toLocaleLowerCase('tr').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(word => word.length >= 4)

/**
 * Which finished work each of Beyin's questions is about. A question asked after the work whose words name it
 * (half of the work's longer words) belongs to it; a question still waiting goes to the work finished just before
 * it (20 minutes) when no words match. Each work and each question is matched once, the waiting ones first.
 */
export function linkAsks(entries: BitenEntry[], asks: Bot[]) {
  const byEntry = new Map<string, Bot>(), byAsk = new Map<string, BitenEntry>()
  const ordered = [...asks].sort((a, b) => Number(b.ask?.status === 'pending') - Number(a.ask?.status === 'pending'))
  for (const ask of ordered) {
    const when = Date.parse(ask.at)
    if (Number.isNaN(when)) continue
    const said = new Set(words([ask.text, ...questionsOf(ask.ask!).map(question => `${question.header || ''} ${question.question || ''}`)].join(' ')))
    const before = entries.filter(entry => !byEntry.has(entry.id) && at(entry) <= when + 60_000 && when - at(entry) < 6 * 3600_000)
    let best: BitenEntry | null = null, score = 0
    for (const entry of before) {
      const own = words(entry.title)
      const value = own.length ? own.filter(word => said.has(word)).length / own.length : 0
      if (value > score) { best = entry; score = value }
    }
    if (score < .5) best = ask.ask?.status === 'pending' ? before.filter(entry => when - at(entry) <= 20 * 60_000).sort((a, b) => at(b) - at(a))[0] || null : null
    if (best) { byEntry.set(best.id, ask); byAsk.set(ask.key, best) }
  }
  return { byEntry, byAsk }
}

function dayTitle(day: string, today: string) {
  const [year, month, date] = day.split('-').map(Number)
  const value = new Date(year, month - 1, date)
  const yesterday = new Date(Date.parse(`${today}T12:00:00`) - 86400000)
  const tr = document.documentElement.lang === 'en' ? 'en-GB' : 'tr-TR'
  const full = value.toLocaleDateString(tr, { day: 'numeric', month: 'long', weekday: 'long' })
  if (day === today) return { label: t('Today'), sub: full }
  if (value.toDateString() === yesterday.toDateString()) return { label: t('Yesterday'), sub: full }
  return { label: value.toLocaleDateString(tr, { day: 'numeric', month: 'long' }), sub: value.toLocaleDateString(tr, { weekday: 'long' }) }
}

/** The list's top: its name and new count, "Tümü okundu" and the Bugün / Tümü filter. */
export function BitenHead({ list, filter, setFilter, title = true }: { list: BitenData | null; filter: BitenFilter; setFilter: (value: BitenFilter) => void; title?: boolean }) {
  const unread = list?.unread || 0
  return <div className="bt-head">
    {title && <span className="bt-title">{t('Finished work')}{unread > 0 && <em>{t('{n} new', { n: unread })}</em>}</span>}
    {unread > 0 && <button type="button" className="bt-mark" onClick={() => void readAllBiten()}>{t('Mark all read')}</button>}
    <span className="bt-seg" role="group" aria-label={t('Which days')}>
      <button type="button" aria-pressed={filter === 'today'} onClick={() => setFilter('today')}>{t('Today')}</button>
      <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>{t('All')}</button>
    </span>
  </div>
}

/**
 * The list itself, grouped by day. `asks` are Beyin's requests (beyinChat.ts beyinAsks); "Cevapla" calls `answer`
 * with the waiting one. `flash` lights a line the user was sent to ("Bitenlerde gör").
 */
export function BitenList({ list, filter, setFilter, asks, answer, opened, wide = false, flash }: {
  list: BitenData | null; filter: BitenFilter; setFilter: (value: BitenFilter) => void; asks: Bot[]
  answer: (ask: Bot) => void; opened?: (how: string | null) => void; wide?: boolean; flash?: string | null
}) {
  const box = useRef<HTMLDivElement>(null)
  const entries = useMemo(() => list?.entries || [], [list])
  const { byEntry } = useMemo(() => linkAsks(entries, asks), [entries, asks])
  const today = list?.today || ''
  const shown = filter === 'today' ? entries.filter(entry => entry.date === today) : entries
  const older = entries.length - entries.filter(entry => entry.date === today).length
  const days: { day: string; items: BitenEntry[] }[] = []
  for (const entry of shown) { const last = days[days.length - 1]; if (last?.day === entry.date) last.items.push(entry); else days.push({ day: entry.date, items: [entry] }) }
  useEffect(() => {
    if (!flash) return
    const row = box.current?.querySelector<HTMLElement>(`[data-biten="${flash}"]`)
    row?.scrollIntoView({ block: 'nearest' })
  }, [flash, filter])
  if (!list) return <div className={`bt-list${wide ? ' wide' : ''}`} ref={box} />
  return <div className={`bt-list${wide ? ' wide' : ''}`} ref={box}>
    {!entries.length && <p className="bt-empty">{t('No finished work yet. Beyin writes each work it finishes to beyin/bitenler.md, and it shows here.')}</p>}
    {entries.length > 0 && !shown.length && <p className="bt-empty">{t('Nothing finished today yet.')}</p>}
    {days.map(({ day, items }) => {
      const head = dayTitle(day, today)
      return <section key={day} className="bt-day-group">
        <div className="bt-day">{head.label} <small>{head.sub} · {t('{n} jobs', { n: items.length })}</small></div>
        {items.map(entry => {
          const ask = byEntry.get(entry.id)
          const acts = <div className="bt-acts">
            {canOpen(entry) && <button type="button" className="bt-btn" title={openTitle(entry.kind)} onClick={() => void openBiten(entry).then(how => opened?.(how))}><Icon name={ICON[entry.kind]} size={14} />{t('Open it')}</button>}
            {ask && (ask.ask?.status === 'pending'
              ? <button type="button" className="bt-btn ans" onClick={() => answer(ask)}><Icon name="reply" size={14} />{t('Answer it')}</button>
              : <span className="bt-answered"><Icon name="check" size={13} />{t('Answered')}</span>)}
          </div>
          const has = canOpen(entry) || !!ask
          return <article key={entry.id} data-biten={entry.id} className={`bt-item${entry.read ? '' : ' new'}${flash === entry.id ? ' flash' : ''}`}>
            {entry.thumb ? <span className="bt-th"><img src={entry.thumb} alt="" loading="lazy" /></span>
              : <span className="bt-th icon"><Icon name={ICON[entry.kind]} size={20} /><small>{kindName(entry.kind)}</small></span>}
            <div className="bt-tx">
              <div className="bt-hd"><b>{entry.title}</b>{!entry.read && <span className="bt-nw">{t('new')}</span>}<time>{entry.time}</time></div>
              {entry.result && <p>{entry.result}</p>}
              {!wide && has && acts}
            </div>
            {wide && has && acts}
          </article>
        })}
      </section>
    })}
    {filter === 'today' && older > 0 && <button type="button" className="bt-more" onClick={() => setFilter('all')}>{t('For earlier days, switch to All.')}</button>}
  </div>
}

/** The header of a question in "Senden beklenen": the work it is about, "Bitenlerde gör", or Beyin and its time. */
export function AskSource({ ask, entry, show }: { ask: Bot; entry: BitenEntry | undefined; show: (entry: BitenEntry) => void }) {
  return <div className="bt-src">
    <span className="bt-src-th"><Icon name={entry ? ICON[entry.kind] : 'help'} size={14} /></span>
    <span className="bt-src-tx"><b>{entry ? entry.title : t('Beyin')}</b> · {entry ? entry.time : timeOf(ask.at)}</span>
    {entry && <button type="button" className="bt-src-go" onClick={() => show(entry)}>{t('See in Finished')}</button>}
  </div>
}
