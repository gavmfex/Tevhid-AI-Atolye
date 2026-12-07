import { useCallback, useEffect, useState } from 'react'
import { api, onServiceEvent, pickFiles, reportError } from './client'
import type { ServiceEvent } from './types'
import { t } from '../i18n'

// The newest screenshots beside a message box: several are ticked and added at once, without leaving the chat.
// The files live in inbox/attachments (desktop/service/screenshots.mjs).

type Shot = { name: string; path: string; url: string; kind: string; modifiedAt: string }
const PAGE = 24

export default function ScreenshotShelf({ attached, add }: { attached: string[]; add: (paths: string[]) => void }) {
  const [data, setData] = useState<{ folder: string; items: Shot[] } | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [count, setCount] = useState(PAGE)
  const load = useCallback(() => api<{ folder: string; items: Shot[] }>('/screenshots').then(value => setData({ folder: value.folder, items: value.items.filter(item => item.kind !== 'recording') })).catch(reportError), [])
  useEffect(() => {
    void load()
    let timer = 0
    const off = onServiceEvent((event: ServiceEvent) => { if (event.type === 'screenshots') { clearTimeout(timer); timer = window.setTimeout(() => void load(), 300) } })
    return () => { off(); clearTimeout(timer) }
  }, [load])
  const toggle = (path: string) => setPicked(current => current.includes(path) ? current.filter(item => item !== path) : [...current, path])
  // The system's dialog opens on the newest day's folder, or the folder of all days.
  const browse = () => {
    const newest = data?.items[0]?.path
    pickFiles(newest ? newest.slice(0, Math.max(newest.lastIndexOf('\\'), newest.lastIndexOf('/'))) : data?.folder).then(paths => { if (paths.length) add(paths) }).catch(reportError)
  }
  return <div className="ac-pop left ac-shots" role="dialog" aria-label={t('Choose from screenshots')}>
    <h4>{t('Choose from screenshots')}</h4>
    {!data ? <p className="ac-note">{t('Loading…')}</p>
      : !data.items.length ? <p className="ac-note">{t('No screenshots yet. Press Ctrl+Shift+S anywhere in the Workshop to capture an area of the screen.')}</p>
      : <div className="ac-shot-grid">
        {data.items.slice(0, count).map(item => {
          const there = attached.includes(item.path), on = picked.includes(item.path)
          return <button key={item.path} type="button" className={`ac-shot${on ? ' on' : ''}`} disabled={there} aria-pressed={on} title={there ? t('Already in the message box') : item.name} onClick={() => toggle(item.path)}>
            <img src={item.url} alt={item.name} loading="lazy" draggable={false} />
            {(on || there) && <i aria-hidden="true">✓</i>}
          </button>
        })}
        {data.items.length > count && <button type="button" className="ac-mini ac-shot-more" onClick={() => setCount(value => value + PAGE)}>{t('Show more')}</button>}
      </div>}
    <div className="ac-shot-actions">
      <button type="button" className="ac-mini" onClick={browse} disabled={!data}>{t('Choose from the folder…')}</button>
      <button type="button" className="ac-mini primary" disabled={!picked.length} onClick={() => add(picked)}>{t('Add {count} images', { count: picked.length })}</button>
    </div>
  </div>
}
