import { PRODUCT_NAME } from '@/lib/product'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { t } from '../i18n'
import type { ServiceEvent } from './types'
import { api, onServiceEvent, reportError } from './client'
import { Icon } from './Icons'
import { soundsHash } from './soundsRoute'
import './prototypes.css'
import './sounds.css'

// Oyun Sesleri (#/oyun-sesleri[?kategori=<id>]): the shared sound library of every game, from
// ses-kutuphanesi/sesler.json (desktop/service/sounds.mjs). Category headings with one row per sound: play it here,
// its state, where it is used, its source and licence, and a warning when a credit is still missing. Read only;
// agents add sounds by the folder's README.md and the screen reloads on its own.

type State = 'onaylı' | 'indirildi' | 'reddedildi'
interface Category { id: string; name: string; emoji: string; color: string }
interface Archive { name: string; path: string; note: string }
interface Sound {
  id: string; name: string; file: string; category: string; state: State; approvedAt: string
  games: { game: string; place: string }[]
  source: { site: string; name: string; link: string; number: string }
  license: string; attribution: { required: boolean; added: boolean; text: string }
  duration: number | null; added: string; note: string
  path: string; url: string; size: number; missing: boolean; originalUrl: string
}
interface Library { folder: string; exists: boolean; error: string; categories: Category[]; archives: Archive[]; sounds: Sound[] }

const STATES: { id: State; label: string }[] = [
  { id: 'onaylı', label: 'Sound approved' },
  { id: 'indirildi', label: 'Sound downloaded' },
  { id: 'reddedildi', label: 'Sound rejected' },
]
const ACCENT = '#2dd4bf'
const message = (value: unknown) => value instanceof Error ? value.message : String(value)
const seconds = (value: number | null) => value === null ? '' : `${value.toLocaleString('tr-TR', { maximumFractionDigits: 2 })} sn`
const fold = (value: string) => value.toLocaleLowerCase('tr-TR')
const missingCredit = (sound: Sound) => sound.attribution.required && !sound.attribution.added

/** The library, reloaded when a file in ses-kutuphanesi changes. */
function useLibrary() {
  const [data, setData] = useState<Library | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => api<Library>('/sounds').then(value => { setData(value); setError(null) }, value => setError(message(value))), [])
  useEffect(() => {
    void load()
    let timer = 0
    const off = onServiceEvent((event: ServiceEvent) => { if (event.type === 'sounds') { clearTimeout(timer); timer = window.setTimeout(() => void load(), 300) } })
    return () => { off(); clearTimeout(timer) }
  }, [load])
  return { data, error }
}

/** One audio element for the screen: a new sound stops the one playing. */
function usePlayer() {
  const audio = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState('')
  useEffect(() => () => { audio.current?.pause(); audio.current = null }, [])
  const toggle = useCallback((key: string, url: string) => {
    if (audio.current) { audio.current.pause(); audio.current = null }
    if (playing === key) { setPlaying(''); return }
    const next = new Audio(url)
    audio.current = next
    next.onended = () => { if (audio.current === next) { audio.current = null; setPlaying('') } }
    next.play().then(() => setPlaying(key), value => { if (audio.current === next) audio.current = null; setPlaying(''); reportError(value) })
  }, [playing])
  return { playing, toggle }
}

export default function SoundsScreen({ category }: { category: string }) {
  const { data, error } = useLibrary()
  const { playing, toggle } = usePlayer()
  const [query, setQuery] = useState('')
  const [state, setState] = useState<State | ''>('')
  const [game, setGame] = useState('')
  useEffect(() => { document.title = `${PRODUCT_NAME} — ${t('Game Sounds')}`; return () => { document.title = PRODUCT_NAME } }, [])

  const sounds = useMemo(() => data?.sounds ?? [], [data])
  const games = useMemo(() => [...new Set(sounds.flatMap(sound => sound.games.map(use => use.game)))].sort((a, b) => a.localeCompare(b, 'tr')), [sounds])
  const shown = useMemo(() => {
    const words = fold(query).split(/\s+/).filter(Boolean)
    return sounds.filter(sound => (!state || sound.state === state)
      && (!game || (game === '-' ? !sound.games.length : sound.games.some(use => use.game === game)))
      && (!category || sound.category === category)
      && words.every(word => fold([sound.name, sound.file, sound.note, sound.source.site, sound.source.name, sound.license, ...sound.games.flatMap(use => [use.game, use.place])].join(' ')).includes(word)))
  }, [sounds, query, state, game, category])
  const categories = data?.categories ?? []
  const groups = categories.map(item => ({ category: item, sounds: shown.filter(sound => sound.category === item.id) })).filter(group => group.sounds.length)
  const count = (id: State) => sounds.filter(sound => sound.state === id).length
  const credits = sounds.filter(missingCredit).length
  const filtered = !!(query || state || game || category)

  return <div className="pt-screen pt-list snd-screen">
    <div className="pt-list-inner">
      <header className="pt-hero">
        <h1><span className="pt-hero-icon snd-hero-icon" aria-hidden="true"><Icon name="sound" size={28} /></span>{t('Game Sounds')}</h1>
        <p>{t('The sound effects we downloaded and approved, by category: one library for every game. Listen here, see where each one is used, its source and licence, and which ones still need a credit.')}</p>
        {data && <div className="snd-head-row">
          <div className="snd-summary">
            <span>{t('{count} sounds', { count: sounds.length })}</span>
            {STATES.map(item => count(item.id) > 0 && <span key={item.id} className={`snd-dot-pill s-${item.id === 'onaylı' ? 'ok' : item.id === 'indirildi' ? 'down' : 'no'}`}><i />{count(item.id)} {t(item.label)}</span>)}
            {credits > 0 && <span className="snd-credit-pill" title={t('These sounds need a credit line in the game before it is published.')}>⚠ {t('{count} credits missing', { count: credits })}</span>}
          </div>
          <div className="pt-tools">
            {data.archives.map(item => <button key={item.path} type="button" className="pt-tool" onClick={() => api('/reveal', { path: item.path }).catch(reportError)} title={[item.path, item.note].filter(Boolean).join('\n')}><Icon name="external" size={14} />{t('Outside archive')}: {item.name}</button>)}
            <button type="button" className="pt-tool" onClick={() => api('/reveal', { path: data.folder }).catch(reportError)} title={data.folder} disabled={!data.exists}><Icon name="folder" size={14} />{t('Open the folder')}</button>
          </div>
        </div>}
      </header>
      {error && <p className="pt-note bad">{error}</p>}
      {data?.error && <p className="pt-note bad">{data.error}</p>}
      {data && !data.exists && <p className="pt-note">{t('The library folder does not exist yet: {folder}. Agents create it and add sounds following its README.md.', { folder: data.folder })}</p>}
      {data && sounds.length > 0 && <>
        <div className="snd-filters">
          <label className="snd-search"><Icon name="search" size={14} /><input value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') setQuery('') }} placeholder={t('Search sounds…')} aria-label={t('Search sounds')} />{query && <button type="button" onClick={() => setQuery('')} aria-label={t('Clear search')}>×</button>}</label>
          <div className="pt-seg" role="group" aria-label={t('State')}>
            <button type="button" aria-pressed={!state} onClick={() => setState('')}>{t('All')}</button>
            {STATES.map(item => <button key={item.id} type="button" aria-pressed={state === item.id} onClick={() => setState(item.id)}>{t(item.label)}</button>)}
          </div>
          <select className="snd-select" value={game} onChange={event => setGame(event.target.value)} aria-label={t('Game')}>
            <option value="">{t('Every game')}</option>
            {games.map(item => <option key={item} value={item}>{item}</option>)}
            <option value="-">{t('Not in a game')}</option>
          </select>
        </div>
        <nav className="snd-cats" aria-label={t('Categories')}>
          <a href={soundsHash()} aria-current={!category ? 'page' : undefined}>{t('All')}<small>{sounds.length}</small></a>
          {categories.map(item => {
            const total = sounds.filter(sound => sound.category === item.id).length
            return <a key={item.id} href={soundsHash(item.id)} aria-current={category === item.id ? 'page' : undefined} className={total ? '' : 'empty'} style={{ '--c': item.color || ACCENT } as CSSProperties}>{item.emoji && <span aria-hidden="true">{item.emoji}</span>}{item.name}<small>{total}</small></a>
          })}
        </nav>
        {groups.length
          ? groups.map(({ category: item, sounds: list }) => <section key={item.id} className="snd-group" style={{ '--c': item.color || ACCENT } as CSSProperties} aria-labelledby={`snd-${item.id}`}>
            <h2 id={`snd-${item.id}`}>{item.emoji && <span aria-hidden="true">{item.emoji}</span>}<a href={soundsHash(item.id)}>{item.name}</a><small>{list.length}</small></h2>
            <ul className="snd-list">{list.map(sound => <SoundRow key={sound.id} sound={sound} playing={playing} toggle={toggle} />)}</ul>
          </section>)
          : <p className="pt-note">{t('No sound matches these filters.')} {filtered && <a href={soundsHash()} onClick={() => { setQuery(''); setState(''); setGame('') }}>{t('Show all')}</a>}</p>}
      </>}
      {data && data.exists && !sounds.length && !data.error && <p className="pt-note">{t('No sounds in the library yet. Agents add them following ses-kutuphanesi/README.md.')}</p>}
    </div>
  </div>
}

function SoundRow({ sound, playing, toggle }: { sound: Sound; playing: string; toggle: (key: string, url: string) => void }) {
  const on = playing === sound.id, originalOn = playing === `${sound.id}:ozgun`
  const kind = sound.state === 'onaylı' ? 'ok' : sound.state === 'indirildi' ? 'down' : 'no'
  const label = STATES.find(item => item.id === sound.state)?.label ?? sound.state
  const source = [sound.source.site, sound.source.number && `#${sound.source.number}`].filter(Boolean).join(' ')
  return <li className={`snd-row s-${kind}${on ? ' playing' : ''}`}>
    <button type="button" className="snd-play" disabled={sound.missing} onClick={() => toggle(sound.id, sound.url)} aria-pressed={on} aria-label={on ? t('Stop') : t('Listen to {name}', { name: sound.name })} title={sound.missing ? t('File not found: {file}', { file: sound.file }) : on ? t('Stop') : t('Listen')}>
      {on ? <span className="snd-stop" aria-hidden="true" /> : <Icon name="play" size={15} />}
    </button>
    <div className="snd-main">
      <div className="snd-title">
        <strong title={sound.note || sound.name}>{sound.name}</strong>
        <span className={`snd-tag s-${kind}`} title={sound.approvedAt ? t('Approved on {date}', { date: sound.approvedAt }) : undefined}>{t(label)}</span>
        {missingCredit(sound) && <span className="snd-credit" title={sound.attribution.text ? `${t('Credit line')}: ${sound.attribution.text}` : undefined}>⚠ {t('Credit needed, not added')}</span>}
        {sound.missing && <span className="snd-credit">{t('File missing')}</span>}
      </div>
      <div className="snd-meta">
        <span className="snd-use">{sound.games.length ? sound.games.map(use => [use.game, use.place].filter(Boolean).join(' · ')).join(' ; ') : t('Not in a game')}</span>
        <span className="snd-source" title={sound.source.name || undefined}>{sound.source.link ? <a href={sound.source.link} target="_blank" rel="noreferrer">{source || sound.source.link}</a> : source || t('Unknown source')}{sound.license && ` · ${sound.license}`}</span>
      </div>
      {sound.note && <p className="snd-note">{sound.note}</p>}
    </div>
    <div className="snd-side">
      {sound.duration !== null && <span className="snd-dur">{seconds(sound.duration)}</span>}
      {sound.originalUrl && <button type="button" className={`pt-tool snd-orig${originalOn ? ' on' : ''}`} onClick={() => toggle(`${sound.id}:ozgun`, sound.originalUrl)} title={t('Listen to the unprocessed download')}>{originalOn ? t('Stop') : t('Original')}</button>}
      {!sound.missing && <button type="button" className="pt-icon snd-reveal" onClick={() => api('/reveal', { path: sound.path }).catch(reportError)} title={`${t('Show in Explorer')}\n${sound.file}`} aria-label={t('Show in Explorer')}><Icon name="folder" size={14} /></button>}
    </div>
  </li>
}
