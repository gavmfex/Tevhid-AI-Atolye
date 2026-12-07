import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import type { WorkspaceEntity } from '../types'
import { entityHash } from '../lib/route'
import { api, authHeaders, reportError } from './client'
import { Icon } from './Icons'
import { t } from '../i18n'
import './training-map.css'

// Eğitim haritası (#/egitim-haritasi): every field of beyin/egitim.md as a line of stations, one per lesson in order;
// a station's colour is its state (to download, downloaded, dubbing with its stage, Turkish ready, watched). The chosen
// lesson opens on the right with its one action: watch the Turkish dub, send the video to dubbing after a confirm, or
// cancel a queued or running dub after a confirm (2026-12-06).
// Data: desktop/service/egitim.mjs. Look: workspace/maketler/atolye/egitim-mufredat-harita.html ("C · Harita",
// chosen 2026-12-05).

type Status = 'download' | 'downloaded' | 'dubbing' | 'failed' | 'ready' | 'watched'
type Lesson = {
  id: string; title: string; by: string; url: string; note: string; seconds: number; status: Status
  stage: { index: number; name: string; progress: number; job: string; error?: string } | null
  watched: string | boolean; marked: boolean; position: number; cancelled?: boolean; original: string | null; dub: { name: string; url: string | null } | null
}
type Area = { id: string; title: string; later: boolean; lessons: Lesson[] }
type TrainingState = { areas: Area[]; stages: string[]; dub: { online: boolean; error: string | null }; updatedAt: string }

const ORDER: Status[] = ['watched', 'ready', 'dubbing', 'failed', 'downloaded', 'download']
const LABEL: Record<Status, string> = { download: 'To download', downloaded: 'Downloaded', dubbing: 'Dubbing', failed: 'Dubbing failed', ready: 'Turkish ready', watched: 'Watched' }
const LEGEND: Status[] = ['download', 'downloaded', 'dubbing', 'ready', 'watched']
const REFRESH_MS = 10000
const SAVE_POSITION_MS = 10000
const SEEK_SECONDS = 10

const length = (seconds: number) => {
  if (!seconds) return '—'
  const minutes = Math.round(seconds / 60)
  return minutes >= 60 ? t('{hours} h {minutes} min', { hours: Math.floor(minutes / 60), minutes: minutes % 60 }) : t('{minutes} min', { minutes })
}
const count = (area: Area, status: Status) => area.lessons.filter(lesson => lesson.status === status).length
const percent = (area: Area) => area.lessons.length ? Math.round(count(area, 'watched') / area.lessons.length * 100) : 0
const firstPick = (areas: Area[]) => {
  for (const area of areas) for (const lesson of area.lessons) if (lesson.status === 'ready') return lesson.id
  for (const area of areas) for (const lesson of area.lessons) if (lesson.status !== 'watched') return lesson.id
  return areas[0]?.lessons[0]?.id ?? null
}
const stageText = (lesson: Lesson, total: number) => lesson.stage ? `${lesson.stage.name} · ${lesson.stage.index + 1}/${total} · %${lesson.stage.progress}` : ''

function Chip({ lesson, total }: { lesson: Lesson; total: number }) {
  return <span className={`eh-chip s-${lesson.status}`}><b aria-hidden="true" />{t(LABEL[lesson.status])}{lesson.status === 'dubbing' && lesson.stage ? ` · ${stageText(lesson, total)}` : ''}</span>
}

function Strip({ area }: { area: Area }) {
  return <div className="eh-strip" aria-hidden="true">{ORDER.map(status => { const value = count(area, status); return value ? <i key={status} className={`s-${status}`} style={{ flex: value }} /> : null })}</div>
}

function Station({ lesson, index, chosen, onPick }: { lesson: Lesson; index: number; chosen: boolean; onPick: () => void }) {
  const mark = lesson.status === 'watched' ? '✓' : lesson.status === 'ready' ? <Icon name="play" size={14} /> : index + 1
  return <button type="button" className={`eh-station s-${lesson.status}`} aria-current={chosen ? 'true' : undefined} onClick={onPick} title={`${lesson.title} · ${t(LABEL[lesson.status])}`}
    style={{ '--p': lesson.stage?.progress ?? 0 } as CSSProperties}>
    <span className="eh-dot">{lesson.status === 'dubbing' ? <span>{index + 1}</span> : mark}</span>
    <small>{lesson.title}</small>
  </button>
}

function Line({ area, chosen, onPick }: { area: Area; chosen: string | null; onPick: (id: string) => void }) {
  const watched = count(area, 'watched'), ready = count(area, 'ready'), dubbing = count(area, 'dubbing')
  return <section className={`eh-line${area.later ? ' later' : ''}`} aria-label={area.title}>
    <header><h2>{area.title}</h2><span>{t('{count} lessons', { count: area.lessons.length })}</span></header>
    <div className="eh-progress"><Strip area={area} /><b>%{percent(area)}</b><span>{t('{watched}/{total} watched · {ready} ready · {dubbing} dubbing', { watched, total: area.lessons.length, ready, dubbing })}</span></div>
    <div className="eh-track">{area.lessons.map((lesson, index) => <Station key={lesson.id} lesson={lesson} index={index} chosen={lesson.id === chosen} onPick={() => onPick(lesson.id)} />)}</div>
  </section>
}

function Detail({ area, lesson, index, state, busy, onWatch, onSend, onCancel, onMark }: {
  area: Area; lesson: Lesson; index: number; state: TrainingState; busy: boolean
  onWatch: () => void; onSend: () => Promise<void>; onCancel: () => Promise<void>; onMark: (watched: boolean) => void
}) {
  const [asking, setAsking] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const cancel = () => onCancel().then(() => { setStopping(false); setProblem(null) }, error => { setStopping(false); setProblem(error instanceof Error ? error.message : String(error)) })
  const total = state.stages.length
  const canSend = lesson.status === 'downloaded' || lesson.status === 'failed'
  const estimate = Math.max(5, Math.round(lesson.seconds * 0.85 / 60))
  return <aside className="eh-detail" aria-label={t('Lesson')}>
    <div className={`eh-thumb s-${lesson.status}`}>
      {lesson.status === 'ready' && <span className="eh-tr">{t('TURKISH DUB')}</span>}
      {lesson.status === 'ready' || (lesson.status === 'watched' && lesson.dub)
        ? <button type="button" className="eh-thumb-play" onClick={onWatch} aria-label={t('Watch in Turkish')}><Icon name="play" size={34} /></button>
        : <Icon name={lesson.status === 'watched' ? 'check-circle' : lesson.status === 'download' ? 'download' : 'clock'} size={34} />}
    </div>
    <div>
      <div className="eh-kicker">{area.title} · {t('lesson {number}', { number: index + 1 })}</div>
      <h2>{lesson.title}</h2>
      {lesson.by && <div className="eh-by">{lesson.by}</div>}
    </div>
    {lesson.note && <p className="eh-note">{lesson.note}</p>}
    <dl className="eh-meta">
      <dt>{t('State')}</dt><dd><Chip lesson={lesson} total={total} /></dd>
      <dt>{t('Length')}</dt><dd><b>{length(lesson.seconds)}</b></dd>
      <dt>{t('File')}</dt><dd className="eh-file">{lesson.dub ? lesson.dub.name : lesson.original ?? t('Not downloaded yet')}</dd>
    </dl>
    {lesson.status === 'dubbing' && lesson.stage && <ol className="eh-stages" aria-label={t('Dubbing stages')}>
      {state.stages.map((name, step) => <li key={name} className={step < lesson.stage!.index ? 'done' : step === lesson.stage!.index ? 'now' : ''}><i />{step === lesson.stage!.index ? `${lesson.stage!.name} · %${lesson.stage!.progress}` : name}</li>)}
    </ol>}
    {lesson.cancelled && <p className="eh-wait">{t('The last dub was cancelled; it can be sent again.')}</p>}
    {problem && <p className="eh-error" role="alert">{t('Could not cancel: {error}', { error: problem })}</p>}
    {lesson.status === 'failed' && lesson.stage && <p className="eh-error">{t('Dubbing stopped at “{stage}”.', { stage: lesson.stage.name })}{lesson.stage.error ? ` ${lesson.stage.error}` : ''}</p>}
    <div className="eh-actions">
      {asking ? <div className="eh-confirm" role="alertdialog" aria-label={t('Send to dubbing?')}>
        <p><b>{t('Send to dubbing?')}</b></p>
        <p>{t('{length} video · takes about {minutes} min on TA. When it finishes the Turkish version comes down to this computer.', { length: length(lesson.seconds), minutes: estimate })}</p>
        <div><button type="button" className="eh-btn send" disabled={busy} onClick={() => { void onSend().then(() => setAsking(false)) }}>{busy ? t('Sending…') : t('Yes, send')}</button><button type="button" className="eh-btn ghost" onClick={() => setAsking(false)}>{t('Cancel')}</button></div>
      </div>
        : stopping ? <div className="eh-confirm stop" role="alertdialog" aria-label={t('Cancel the dub?')}>
          <p><b>{t('Cancel the dub of “{title}”?', { title: lesson.title })}</b></p>
          <p>{t('The job on TA stops; the video can be sent to dubbing again later.')}</p>
          <div><button type="button" className="eh-btn stop" disabled={busy} onClick={() => { void cancel() }}>{busy ? t('Cancelling…') : t('Yes, cancel')}</button><button type="button" className="eh-btn ghost" onClick={() => setStopping(false)}>{t('Cancel')}</button></div>
        </div>
        : lesson.status === 'ready' ? <><button type="button" className="eh-btn primary big" onClick={onWatch}><Icon name="play" size={16} />{t('Watch in Turkish')}</button><button type="button" className="eh-btn ghost" onClick={() => onMark(true)}>{t('Mark as watched')}</button></>
        : canSend ? <button type="button" className="eh-btn send big" disabled={!state.dub.online} title={state.dub.online ? undefined : t('The dubbing interface is not answering.')} onClick={() => setAsking(true)}>{lesson.status === 'failed' ? t('Send to dubbing again') : t('Send to dubbing')}</button>
        : lesson.status === 'dubbing' ? <><p className="eh-wait">{t('In dubbing; the Turkish version comes down by itself when it finishes.')}</p><button type="button" className="eh-btn stop" onClick={() => { setProblem(null); setStopping(true) }}><Icon name="close" size={14} />{t('Cancel dub')}</button></>
        : lesson.status === 'download' ? <a className="eh-btn ghost big" href={lesson.url} target="_blank" rel="noreferrer"><Icon name="external" size={15} />{t('Open on YouTube')}</a>
        : <>{lesson.dub && <button type="button" className="eh-btn ghost big" onClick={onWatch}><Icon name="play" size={15} />{t('Watch again')}</button>}{lesson.marked && <button type="button" className="eh-btn ghost" onClick={() => onMark(false)}>{t('Not watched')}</button>}</>}
    </div>
  </aside>
}

function Player({ lesson, startAt, onClose, onWatched, onPosition }: {
  lesson: Lesson; startAt: number; onClose: () => void; onWatched: () => void
  onPosition: (id: string, seconds: number) => Promise<void>
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const id = lesson.id
  const url = lesson.dub?.url
  const remember = lesson.status !== 'watched'

  useEffect(() => {
    const box = boxRef.current
    const opener = document.activeElement
    box?.focus()
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      const fullscreen = document.fullscreenElement
      if (fullscreen && box?.contains(fullscreen)) {
        event.preventDefault()
        void document.exitFullscreen().catch(() => {})
      } else if (!fullscreen) onClose()
    }
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('keydown', escape)
      if (opener instanceof HTMLElement && (!document.activeElement || document.activeElement === document.body || box?.contains(document.activeElement))) opener.focus()
    }
  }, [onClose])

  useLayoutEffect(() => {
    const box = boxRef.current
    const video = videoRef.current
    if (!box || !video) return
    let initialized = false
    let lastSeconds = startAt
    let nextSave = performance.now() + SAVE_POSITION_MS
    let saveCount = 0

    const restore = () => {
      initialized = true
      if (startAt > 0 && startAt < video.duration) video.currentTime = startAt
    }
    const save = () => {
      if (!remember || !initialized || !Number.isFinite(video.duration)) return
      const seconds = video.ended || video.currentTime >= video.duration ? 0 : Math.floor(video.currentTime)
      if (lastSeconds === seconds) return
      lastSeconds = seconds
      nextSave = performance.now() + SAVE_POSITION_MS
      const attempt = ++saveCount
      void onPosition(id, seconds).catch(() => {
        if (saveCount === attempt) lastSeconds = -1
      })
    }
    const timeUpdate = () => {
      if (!video.paused && performance.now() >= nextSave) save()
    }
    const visibility = () => { if (document.hidden) save() }
    const playbackKey = (event: KeyboardEvent) =>
      !event.defaultPrevented && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey && !event.isComposing
      && (event.target === video || event.target === box)
    const isSpace = (event: KeyboardEvent) => event.code === 'Space' || event.key === ' '
    const consume = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
    }
    const keyDown = (event: KeyboardEvent) => {
      if (!playbackKey(event)) return
      if (isSpace(event)) {
        consume(event)
        if (event.repeat) return
        if (video.paused) void video.play().catch(() => {})
        else video.pause()
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        if (!Number.isFinite(video.duration)) return
        consume(event)
        const step = event.key === 'ArrowLeft' ? -SEEK_SECONDS : SEEK_SECONDS
        video.currentTime = Math.max(0, Math.min(video.duration, video.currentTime + step))
      }
    }
    // The native controls can also toggle playback on Space release, especially in fullscreen.
    const keyUp = (event: KeyboardEvent) => { if (playbackKey(event) && isSpace(event)) consume(event) }

    if (video.readyState >= HTMLMediaElement.HAVE_METADATA) restore()
    else video.addEventListener('loadedmetadata', restore, { once: true })
    box.addEventListener('keydown', keyDown, true)
    box.addEventListener('keyup', keyUp, true)
    video.addEventListener('timeupdate', timeUpdate)
    video.addEventListener('pause', save)
    video.addEventListener('ended', save)
    window.addEventListener('beforeunload', save)
    window.addEventListener('pagehide', save)
    window.addEventListener('blur', save)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      save()
      video.removeEventListener('loadedmetadata', restore)
      box.removeEventListener('keydown', keyDown, true)
      box.removeEventListener('keyup', keyUp, true)
      video.removeEventListener('timeupdate', timeUpdate)
      video.removeEventListener('pause', save)
      video.removeEventListener('ended', save)
      window.removeEventListener('beforeunload', save)
      window.removeEventListener('pagehide', save)
      window.removeEventListener('blur', save)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [id, url, remember, startAt, onPosition])

  return <div className="eh-player" role="dialog" aria-label={lesson.title} onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="eh-player-box" ref={boxRef} tabIndex={-1}>
      {url ? <video ref={videoRef} src={url} controls autoPlay preload="metadata" /> : <div className="eh-player-missing">{t('The Turkish file could not be opened.')}</div>}
      <div className="eh-player-bar">
        <div><h3>{lesson.title}</h3><small>{[lesson.by, length(lesson.seconds)].filter(Boolean).join(' · ')}</small></div>
        <div><span className="eh-tr">{t('TURKISH DUB')}</span>{lesson.status !== 'watched' && <button type="button" className="eh-btn" onClick={onWatched}>{t('Mark as watched')}</button>}<button type="button" className="eh-btn ghost" onClick={onClose}><Icon name="close" size={14} />{t('Close')}</button></div>
      </div>
    </div>
  </div>
}

export default function TrainingMap({ entities }: { entities: WorkspaceEntity[] }) {
  const [state, setState] = useState<TrainingState | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const [playing, setPlaying] = useState<{ id: string; position: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)
  const positions = useRef(new Map<string, number>())
  const lastPositionWrite = useRef(0)
  const closePlayer = useCallback(() => setPlaying(null), [])
  const savePosition = useCallback(async (id: string, seconds: number) => {
    positions.current.set(id, seconds)
    const savedAt = Math.max(Date.now(), lastPositionWrite.current + 1)
    lastPositionWrite.current = savedAt
    const response = await fetch('/api/egitim/konum', {
      method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, seconds, savedAt }), keepalive: true,
    })
    if (!response.ok) throw new Error(String(response.status))
  }, [])
  const load = useCallback(() => api<TrainingState>('/egitim')
    .then(value => { if (alive.current) { setState(value); setFailed(null) } })
    .catch(error => { if (alive.current) setFailed(error instanceof Error ? error.message : String(error)) }), [])
  useEffect(() => {
    alive.current = true
    const first = window.setTimeout(load, 0)
    const timer = window.setInterval(() => { if (!document.hidden) void load() }, REFRESH_MS)
    return () => { alive.current = false; window.clearTimeout(first); window.clearInterval(timer) }
  }, [load])

  const areas = state?.areas ?? []
  const pick = chosen && areas.some(area => area.lessons.some(lesson => lesson.id === chosen)) ? chosen : firstPick(areas)
  const area = areas.find(item => item.lessons.some(lesson => lesson.id === pick)) ?? null
  const index = area ? area.lessons.findIndex(lesson => lesson.id === pick) : -1
  const lesson = area && index >= 0 ? area.lessons[index] : null
  const shown = playing ? areas.flatMap(item => item.lessons).find(item => item.id === playing.id) ?? null : null
  const card = entities.find(item => item.id === 'egitim' && item.status !== 'archived')

  const send = async () => {
    if (!lesson) return
    setBusy(true)
    try { const value = await api<{ state: TrainingState }>('/egitim/dublaj', { id: lesson.id, confirmed: true }); setState(value.state) }
    catch (error) { reportError(error) }
    finally { setBusy(false) }
  }
  // Errors stay on the lesson card (Detail shows them); the screen keeps its last state.
  const cancel = async () => {
    if (!lesson) return
    setBusy(true)
    try { const value = await api<{ state: TrainingState }>('/egitim/iptal', { id: lesson.id, confirmed: true }); setState(value.state) }
    finally { setBusy(false) }
  }
  const mark = async (id: string, watched: boolean) => {
    try { setState(await api<TrainingState>('/egitim/izledim', { id, watched })) } catch (error) { reportError(error) }
  }

  return <div className="eh-root">
    <header className="eh-head">
      <nav className="eh-back" aria-label={t('Where you are')}><a href="#/"><Icon name="back" size={13} />{t('Home page')}</a><span>/</span><span>{t('Training')}</span></nav>
      <div className="eh-title">
        <h1>{t('Curriculum map')}</h1>
        <div className="eh-legend">{LEGEND.map(status => <span key={status} className={`eh-chip s-${status}`}><b aria-hidden="true" />{t(LABEL[status])}</span>)}</div>
        {card && <a className="eh-link" href={entityHash(card.id, card.defaultStep ?? 0)}>{t('Reading list')}</a>}
      </div>
      {state && !state.dub.online && <p className="eh-notice">{state.dub.error || t('The dubbing interface is not answering.')} {t('Downloads and finished dubs are shown from the folders; dubbing states will come back when it answers.')}</p>}
    </header>
    {!state ? <div className="eh-empty">{failed ? <><b>{t('The training list could not be read.')}</b><span>{failed}</span><button type="button" className="eh-btn" onClick={() => void load()}><Icon name="refresh" size={14} />{t('Try again')}</button></> : t('Loading…')}</div>
      : !areas.length ? <div className="eh-empty"><b>{t('No fields yet.')}</b><span>{t('Fields come from the “## Field” sections of beyin/egitim.md that hold video links.')}</span></div>
      : <div className="eh-body">
        <main className="eh-lines">{areas.map(item => <Line key={item.id} area={item} chosen={pick} onPick={setChosen} />)}</main>
        {area && lesson && <Detail key={lesson.id} area={area} lesson={lesson} index={index} state={state} busy={busy} onWatch={() => setPlaying({ id: lesson.id, position: lesson.status === 'watched' ? 0 : positions.current.get(lesson.id) ?? lesson.position ?? 0 })} onSend={send} onCancel={cancel} onMark={watched => void mark(lesson.id, watched)} />}
      </div>}
    {shown && playing && <Player key={shown.id} lesson={shown} startAt={playing.position} onPosition={savePosition} onClose={closePlayer} onWatched={() => { void mark(shown.id, true); closePlayer() }} />}
  </div>
}
