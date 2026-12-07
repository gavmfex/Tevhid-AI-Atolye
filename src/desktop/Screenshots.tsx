import { PRODUCT_NAME } from '@/lib/product'
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n'
import { api, reportError } from './client'
import { dragFiles, openFileMenu, sendingOpen, sendToChat } from './sendToChat'
import { Icon } from './Icons'
import Annotator from './Annotator'
import { screenshotHash } from './screenshotRoute'
import { ACCENT, KINDS, dayLabel, dayOf, isVideo, sizeText, timeOf, useShots, type Kind, type Shot } from './screenshotParts'
import './prototypes.css'
import './screenshots.css'

// The Screenshots screen (knowledge/kart-tasarim-dili.md): the days as compact buttons
// (#/ekran-goruntuleri), then one day's images as a grid (#/ekran-goruntuleri/<day>). The files live
// in inbox/attachments (desktop/service/screenshots.mjs); a deleted one goes to the Recycle Bin.

/** Moves the files to the Recycle Bin and says how many went. */
async function recycle(paths: string[]) {
  const result = await api<{ deleted: number }>('/screenshots/delete', { paths })
  return t(result.deleted === 1 ? 'Moved 1 file to the Recycle Bin.' : 'Moved {count} files to the Recycle Bin.', { count: result.deleted })
}

function useFlash() {
  const [flash, setFlash] = useState('')
  useEffect(() => { if (!flash) return; const timer = window.setTimeout(() => setFlash(''), 4000); return () => window.clearTimeout(timer) }, [flash])
  return [flash, setFlash] as const
}

export default function ScreenshotsScreen({ day }: { day: string }) {
  const shots = useShots()
  useEffect(() => { document.title = `${PRODUCT_NAME} — ${t('Screenshots')}`; return () => { document.title = PRODUCT_NAME } }, [])
  return day ? <DayPage key={day} day={day} {...shots} /> : <DayList {...shots} />
}

function DayList({ data, error }: ReturnType<typeof useShots>) {
  const days = useMemo(() => {
    const found = new Map<string, Shot[]>()
    for (const item of data?.items ?? []) { const key = dayOf(item.modifiedAt); if (!found.has(key)) found.set(key, []); found.get(key)!.push(item) }
    return [...found.entries()].map(([key, items]) => ({ key, items, size: items.reduce((sum, item) => sum + item.size, 0) }))
  }, [data])
  const total = data?.items.reduce((sum, item) => sum + item.size, 0) ?? 0
  return <div className="pt-screen pt-list ss-screen">
    <div className="pt-list-inner">
      <header className="pt-hero">
        <h1><span className="pt-hero-icon ss-hero-icon" aria-hidden="true"><Icon name="camera" size={28} /></span>{t('Screenshots')}</h1>
        <p>{t('The screenshots you take in the Workshop, their marked-up copies, images pasted into chats and screen recordings, day by day. Open a day to look through them, send one to a chat or move the ones you no longer need to the Recycle Bin.')}</p>
        {data && <div className="ss-head-row">
          <span className="ss-summary">{t('{count} files', { count: data.items.length })} · {sizeText(total)}</span>
          <button type="button" className="pt-tool" onClick={() => api('/reveal', { path: data.folder }).catch(reportError)} title={data.folder}><Icon name="folder" size={14} />{t('Show the folder')}</button>
        </div>}
      </header>
      {error && <p className="pt-note bad">{error}</p>}
      {data && (days.length
        ? <div className="pt-tiles">{days.map(entry => <a key={entry.key} className="pt-tile" href={screenshotHash(entry.key)} style={{ '--c': ACCENT } as CSSProperties} title={entry.key}>
          <span className="pt-tile-art" aria-hidden="true">{entry.items.find(item => !isVideo(item)) ? <img src={entry.items.find(item => !isVideo(item))!.url} alt="" loading="lazy" draggable={false} /> : <Icon name="camera" size={22} />}</span>
          <span className="pt-tile-body"><strong>{dayLabel(entry.key)}</strong><span>{t('{count} files', { count: entry.items.length })} · {sizeText(entry.size)}</span></span>
          <span className="pt-tile-go" aria-hidden="true">›</span>
        </a>)}</div>
        : <p className="pt-note">{t('No screenshots yet. Press Ctrl+Shift+S anywhere in the Workshop to capture an area of the screen.')}</p>)}
    </div>
  </div>
}

function DayPage({ day, data, error, reload }: { day: string } & ReturnType<typeof useShots>) {
  const items = useMemo(() => (data?.items ?? []).filter(item => dayOf(item.modifiedAt) === day), [data, day])
  const kinds = useMemo(() => [...new Set(items.map(item => item.kind))], [items])
  const [kind, setKind] = useState<Kind | ''>('')
  const shown = kind ? items.filter(item => item.kind === kind) : items
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [armed, setArmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [flash, setFlash] = useFlash()
  // A file deleted elsewhere drops out of the selection.
  const chosen = shown.filter(item => selected.has(item.path))
  const toggle = (path: string) => { setArmed(false); setSelected(current => { const next = new Set(current); if (next.has(path)) next.delete(path); else next.add(path); return next }) }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || open || document.querySelector('.desk-scrim')) return
      const target = event.target as HTMLElement | null
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
      if (selected.size) { setSelected(new Set()); setArmed(false) } else window.location.hash = screenshotHash()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, selected])

  async function remove(paths: string[]) {
    setBusy(true)
    try { setFlash(await recycle(paths)); setSelected(new Set()); await reload() } catch (value) { reportError(value) } finally { setBusy(false); setArmed(false) }
  }

  return <div className="pt-screen pt-list ss-screen">
    <div className="pt-list-inner">
      <nav className="pt-crumbs">
        <a className="pt-back" href={screenshotHash()} title={`${t('Back')} (Esc)`} aria-label={t('Back')}><Icon name="back" size={16} /></a>
        <a href={screenshotHash()}>{t('Screenshots')}</a><span aria-hidden="true">›</span><span>{dayLabel(day)}</span>
      </nav>
      <header className="ss-day-head">
        <div className="ss-day-text"><h1>{dayLabel(day)}</h1><p>{t('{count} files', { count: items.length })} · {sizeText(items.reduce((sum, item) => sum + item.size, 0))}</p></div>
        <div className="pt-tools">
          {kinds.length > 1 && <div className="pt-seg" role="group" aria-label={t('Show')}>
            <button type="button" aria-pressed={!kind} onClick={() => setKind('')}>{t('All')}</button>
            {kinds.map(entry => <button key={entry} type="button" aria-pressed={kind === entry} onClick={() => setKind(entry)}>{t(KINDS[entry].label)}</button>)}
          </div>}
          {chosen.length > 0 ? <>
            <span className="ss-count">{t('{count} selected', { count: chosen.length })}</span>
            <button type="button" className="pt-tool" onClick={() => { setArmed(false); setSelected(new Set()) }}>{t('Clear selection')}</button>
            <button type="button" className="pt-tool" onClick={() => sendToChat(chosen.map(item => item.path))}><Icon name="chats" size={14} />{t('Send to a chat…')}</button>
            <button type="button" className={`pt-tool ss-delete${armed ? ' armed' : ''}`} disabled={busy} onClick={() => armed ? void remove(chosen.map(item => item.path)) : setArmed(true)}>
              <Icon name="trash" size={14} />{armed ? t('Move {count} to the Recycle Bin', { count: chosen.length }) : t('Delete')}
            </button>
          </> : shown.length > 0 && <button type="button" className="pt-tool" onClick={() => setSelected(new Set(shown.map(item => item.path)))}>{t('Select all')}</button>}
          {data && <button type="button" className="pt-icon" onClick={() => api('/reveal', { path: items[0]?.path ?? data.folder }).catch(reportError)} title={t('Show in Explorer')} aria-label={t('Show in Explorer')}><Icon name="folder" size={15} /></button>}
        </div>
      </header>
      {error && <p className="pt-note bad">{error}</p>}
      {data && (shown.length
        ? <div className={`ss-grid${chosen.length ? ' selecting' : ''}`}>{shown.map(item => {
          const on = selected.has(item.path)
          return <figure key={item.path} className={`ss-shot${on ? ' on' : ''}`} style={{ '--c': KINDS[item.kind].color } as CSSProperties} draggable onDragStart={event => dragFiles(event, on ? chosen.map(entry => entry.path) : [item.path])} onContextMenu={event => openFileMenu(event, on ? chosen.map(entry => entry.path) : [item.path])}>
            <button type="button" className="ss-thumb" onClick={() => chosen.length ? toggle(item.path) : setOpen(item.path)} title={item.name}>
              {isVideo(item) ? <video src={item.url} muted preload="metadata" /> : <img src={item.url} alt={item.name} loading="lazy" draggable={false} />}
            </button>
            <button type="button" className="ss-check" aria-pressed={on} onClick={() => toggle(item.path)} title={t('Select')} aria-label={t('Select {name}', { name: item.name })}>✓</button>
            <figcaption><span>{timeOf(item.modifiedAt)}</span><i>{t(KINDS[item.kind].label)}</i><small>{sizeText(item.size)}</small></figcaption>
          </figure>
        })}</div>
        : <p className="pt-note">{t('No files left on this day.')} <a href={screenshotHash()}>{t('Screenshots')}</a></p>)}
    </div>
    {open && <Viewer items={shown} path={open} setPath={setOpen} onDeleted={setFlash} reload={reload} onSent={setFlash} />}
    {flash && <div className="pt-flash" role="status">{flash}</div>}
  </div>
}

/** One file large, with the arrows to the others, mark-up and delete. */
export function Viewer({ items, path, setPath, onDeleted, onSent, reload }: {
  items: Shot[]; path: string; setPath: (path: string | null) => void; onDeleted: (text: string) => void; onSent: (text: string) => void; reload: () => Promise<void>
}) {
  const index = items.findIndex(item => item.path === path)
  const item = items[index]
  const [armed, setArmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [marking, setMarking] = useState(false)
  const go = useCallback((step: number) => { if (items.length) { setArmed(false); setPath(items[(index + step + items.length) % items.length].path) } }, [items, index, setPath])
  const remove = useCallback(async () => {
    if (!item) return
    setBusy(true)
    try {
      onDeleted(await recycle([item.path]))
      // The next file takes its place; the last one closes the viewer.
      const next = items[index + 1] ?? items[index - 1]
      setPath(next ? next.path : null)
      await reload()
    } catch (value) { reportError(value) } finally { setBusy(false); setArmed(false) }
  }, [item, items, index, onDeleted, setPath, reload])

  useEffect(() => {
    if (marking) return
    const onKey = (event: KeyboardEvent) => {
      if (sendingOpen()) return
      if (event.key === 'Escape') { event.stopPropagation(); if (armed) setArmed(false); else setPath(null) }
      else if (event.key === 'ArrowLeft') go(-1)
      else if (event.key === 'ArrowRight') go(1)
      else if (event.key === 'Delete' && !busy) { if (armed) void remove(); else setArmed(true) }
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [marking, armed, busy, go, remove, setPath])
  // The file was deleted elsewhere.
  useEffect(() => { if (!item) setPath(null) }, [item, setPath])
  if (!item) return null

  if (marking) return <Annotator source={item.path} label={t('Studio screenshot')} close={() => setMarking(false)}
    done={result => { setMarking(false); onSent(result.chat ? t(result.submitted ? 'Sent to "{chat}".' : 'Added to "{chat}". Send it from the chat.', { chat: result.chat }) : t('Saved to the task "{task}".', { task: result.task || '' })) }} />

  return createPortal(<div className="desk-scrim ss-viewer" onClick={() => setPath(null)}>
    <div className="ss-viewer-box" role="dialog" aria-label={item.name} onClick={event => event.stopPropagation()}>
      <header>
        <span className="ss-viewer-title"><strong title={item.path}>{item.name}</strong><small>{timeOf(item.modifiedAt)} · {t(KINDS[item.kind].label)} · {sizeText(item.size)} · {index + 1}/{items.length}</small></span>
        <div className="pt-tools">
          {!isVideo(item) && <button type="button" className="pt-tool" onClick={() => setMarking(true)}><Icon name="edit" size={14} />{t('Mark up and send')}</button>}
          <button type="button" className="pt-icon" onClick={() => api('/reveal', { path: item.path }).catch(reportError)} title={t('Show in Explorer')} aria-label={t('Show in Explorer')}><Icon name="external" size={15} /></button>
          <button type="button" className={`pt-tool ss-delete${armed ? ' armed' : ''}`} disabled={busy} onClick={() => armed ? void remove() : setArmed(true)} title={`${t('Delete')} (Del)`}>
            <Icon name="trash" size={14} />{armed ? t('Move to the Recycle Bin') : t('Delete')}
          </button>
          <button type="button" className="pt-icon" onClick={() => setPath(null)} title={`${t('Close')} (Esc)`} aria-label={t('Close')}><Icon name="close" size={16} /></button>
        </div>
      </header>
      <div className="ss-stage" onContextMenu={event => openFileMenu(event, [item.path])}>
        {items.length > 1 && <button type="button" className="ss-nav prev" onClick={() => go(-1)} aria-label={t('Previous')}>‹</button>}
        {isVideo(item) ? <video key={item.path} src={item.url} controls autoPlay /> : <img key={item.path} src={item.url} alt={item.name} draggable={false} />}
        {items.length > 1 && <button type="button" className="ss-nav next" onClick={() => go(1)} aria-label={t('Next')}>›</button>}
      </div>
    </div>
  </div>, document.body)
}
