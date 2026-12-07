import { PRODUCT_NAME } from '@/lib/product'
import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { t } from '../i18n'
import { api, reportError } from './client'
import { Icon } from './Icons'
import { featuresHash } from './featuresRoute'
import './prototypes.css'
import './features.css'

// Özellikler (knowledge/kart-tasarim-dili.md): what the Workshop has and uses, level by level —
// the groups (#/ozellikler), a group's entries (#/ozellikler/<group>) and one entry
// (#/ozellikler/<group>/<item>). The list is written in knowledge/atolye-ozellikleri.json; the
// service (desktop/service/features.mjs) adds each entry's live state and anything installed since.

type State = 'on' | 'off' | 'missing' | null
interface Group { id: string; emoji: string; title: string; line: string; color: string; count: number }
interface Item { id: string; group: string; emoji: string; title: string; line: string; what?: string; how?: string; where?: string; added?: string; state: State; auto: boolean }
interface FeatureList { file: string; groups: Group[]; items: Item[]; recent: string[] }

const STATES: Record<string, { color: string; label: string }> = {
  on: { color: '#22c55e', label: 'Working' },
  off: { color: '#f5b400', label: 'Off' },
  missing: { color: '#6b7280', label: 'Not installed' },
}
const message = (value: unknown) => value instanceof Error ? value.message : String(value)
const date = (value: string) => new Date(`${value}T12:00:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })

function Lamp({ state }: { state: State }) {
  const info = state ? STATES[state] : null
  return info ? <b className="ft-state" style={{ '--c': info.color } as CSSProperties}><i aria-hidden="true" />{t(info.label)}</b> : null
}

function Tile({ item, group, fresh }: { item: Item; group?: Group; fresh?: boolean }) {
  return <a className="pt-tile ft-tile" href={featuresHash(item.group, item.id)} style={{ '--c': group?.color || '#f5b54a' } as CSSProperties} title={item.what || item.line}>
    <span className="pt-tile-art ft-art" aria-hidden="true">{item.emoji}</span>
    <span className="pt-tile-body"><strong>{item.title}</strong><span>{fresh && <em className="ft-new">{t('New')}</em>}{item.line}</span></span>
    {item.state && <i className="ft-dot" style={{ '--c': STATES[item.state].color } as CSSProperties} title={t(STATES[item.state].label)} />}
    <span className="pt-tile-go" aria-hidden="true">›</span>
  </a>
}

export default function FeaturesScreen({ group, item }: { group: string; item: string }) {
  const [data, setData] = useState<FeatureList | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => api<FeatureList>('/features').then(value => { setData(value); setError(null) }, value => setError(message(value))), [])
  useEffect(() => {
    document.title = `${PRODUCT_NAME} — ${t('Features')}`
    void load()
    // A plugin installed or a helper started elsewhere shows when the window comes back.
    const refresh = () => void load()
    window.addEventListener('focus', refresh)
    return () => { window.removeEventListener('focus', refresh); document.title = PRODUCT_NAME }
  }, [load])
  useEffect(() => {
    const back = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || (event.target as HTMLElement | null)?.closest('input, textarea, [contenteditable]')) return
      if (item) window.location.hash = featuresHash(group); else if (group) window.location.hash = featuresHash()
    }
    window.addEventListener('keydown', back)
    return () => window.removeEventListener('keydown', back)
  }, [group, item])

  const open = data?.groups.find(entry => entry.id === group)
  const entry = data?.items.find(value => value.id === item && value.group === group)
  const groupOf = (id: string) => data?.groups.find(value => value.id === id)

  return <div className="pt-screen pt-list ft-screen">
    <div className="pt-list-inner">
      {group && <nav className="pt-crumbs" aria-label={t('Path')}>
        <a className="pt-back" href={item ? featuresHash(group) : featuresHash()} aria-label={t('Back')}>‹</a>
        <a href={featuresHash()}>{t('Features')}</a>
        {open && <>›{item ? <a href={featuresHash(group)}>{open.title}</a> : <span aria-current="page">{open.title}</span>}</>}
        {entry && <>›<span aria-current="page">{entry.title}</span></>}
      </nav>}
      {error && <p className="pt-note bad">{error}</p>}
      {!data ? !error && <p className="pt-note">{t('Loading…')}</p>
        : entry ? <Detail item={entry} group={open} file={data.file} />
        : group ? open ? <>
          <header className="pt-hero"><h1><span className="pt-hero-icon" style={{ '--c': open.color } as CSSProperties} aria-hidden="true">{open.emoji}</span>{open.title}</h1><p>{open.line}</p></header>
          <div className="pt-tiles">{data.items.filter(value => value.group === open.id).map(value => <Tile key={value.id} item={value} group={open} fresh={data.recent.includes(value.id)} />)}</div>
        </> : <p className="pt-note">{t('This section was not found.')}</p>
        : <>
          <header className="pt-hero">
            <h1><span className="pt-hero-icon" aria-hidden="true">🧰</span>{t('Features')}</h1>
            <p>{t('What the Workshop has and what it uses: its screens, the AI agents, Claude plugins, program connections, ready-made work recipes and background helpers. The light shows whether each one works right now; something newly installed appears here by itself.')}</p>
            <div className="ft-head-row">
              <span className="ft-summary">{t('{count} features', { count: data.items.length })}</span>
              <button type="button" className="pt-tool" onClick={() => api('/reveal', { path: data.file }).catch(reportError)} title={data.file}><Icon name="folder" size={14} />{t('Show the list file')}</button>
            </div>
          </header>
          {data.recent.length > 0 && <section className="ft-section">
            <h2>{t('Recently added')}</h2>
            <div className="pt-tiles">{data.recent.map(id => data.items.find(value => value.id === id)).filter((value): value is Item => !!value).map(value => <Tile key={value.id} item={value} group={groupOf(value.group)} fresh />)}</div>
          </section>}
          <section className="ft-section">
            <h2>{t('Sections')}</h2>
            <div className="pt-tiles ft-groups">{data.groups.map(value => <a key={value.id} className="pt-tile ft-tile" href={featuresHash(value.id)} style={{ '--c': value.color } as CSSProperties}>
              <span className="pt-tile-art ft-art" aria-hidden="true">{value.emoji}</span>
              <span className="pt-tile-body"><strong>{value.title}</strong><span>{t('{count} items', { count: value.count })} · {value.line}</span></span>
              <span className="pt-tile-go" aria-hidden="true">›</span>
            </a>)}</div>
          </section>
        </>}
    </div>
  </div>
}

function Detail({ item, group, file }: { item: Item; group?: Group; file: string }) {
  return <article className="ft-detail" style={{ '--c': group?.color || '#f5b54a' } as CSSProperties}>
    <header>
      <span className="ft-detail-art" aria-hidden="true">{item.emoji}</span>
      <div><h1>{item.title}</h1><p>{item.line}</p><div className="ft-detail-tags"><Lamp state={item.state} />{item.added && <span>{t('Added on {date}', { date: date(item.added) })}</span>}</div></div>
    </header>
    {item.what && <section><h2>{t('What it does')}</h2><p>{item.what}</p></section>}
    {item.how && <section><h2>{t('How to use it')}</h2><p>{item.how}</p></section>}
    {item.where && <section><h2>{t('Where it works')}</h2><p>{item.where}</p></section>}
    {item.auto && <p className="pt-note">{t('This was found on its own and has no Turkish description yet. Ask in a chat to add it to the list file.')}<button type="button" className="pt-tool ft-file" onClick={() => api('/reveal', { path: file }).catch(reportError)} title={file}><Icon name="folder" size={14} />{t('Show the list file')}</button></p>}
  </article>
}
