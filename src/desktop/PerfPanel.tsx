import { useCallback, useEffect, useRef, useState } from 'react'
import './perf.css'
import type { PerfUpdate } from './types'
import { api, desktopState, onServiceEvent } from './client'
import { Icon } from './Icons'
import { lang, t } from '../i18n'

// Performance profile of an app on the emulator or a phone (desktop/service/perf.mjs). Read-only on
// the device, started only by the user, no AI tokens. The result is saved as JSON in the project's
// .atolye/perf/ and reaches a chat only through "Add to chat". The before/after reading follows
// Genex Desktop's optimization panel (MIT, src/renderer/panels/inspector/OptimizationPanel.tsx).

type Level = 'green' | 'amber' | 'red' | 'unknown'
type Targets = {
  devices: { serial: string; model: string; emulator: boolean }[]; serial: string | null; foreground: string | null; packages: string[]
  projects: { package: string; title: string; installed?: boolean }[]; running: { id: string; serial: string; package: string; seconds: number } | null
}
type Frames = { count: number; measured: boolean; reason?: string; fromHistogram?: boolean; avgFps?: number; p50Ms?: number; p95Ms?: number; p99Ms?: number; maxMs?: number | null; jankThresholdMs?: number; jankyPct?: number; longFrames?: number | null; frozenFrames?: number | null; worst?: { ms: number; atSeconds: number | null }[] }
type Comparison = { createdAt: string; comparable: boolean; reason: string | null; deltas: { avgFps: number | null; p95Ms: number | null; jankyPct: number | null; memoryPeakMb: number | null; cpuAvgPct: number | null }; significant: { avgFps: boolean; p95Ms: boolean; memoryPeakMb: boolean }; appVersionChanged: boolean }
export type PerfProfile = {
  id: string; createdAt: string; file: string; summary: string; project: { id: string; title: string } | null
  device: { serial: string; model: string; emulator: boolean; android: string | null; resolution: string | null; refreshHz: number | null }
  app: { package: string; versionName: string | null; versionCode: string | null }
  window: { seconds: number; measuredMs: number; endedEarly: boolean }
  source: 'surfaceflinger' | 'gfxinfo' | null; frames: Frames
  cpu: { avgPct: number; maxPct: number; cores: number | null } | null
  memory: { pssPeakMb: number | null; rssPeakMb: number | null; javaHeapMb: number | null; nativeHeapMb: number | null; graphicsMb: number | null }
  gpu: { busyAvgPct: number; busyMaxPct: number } | null
  thermal: { status: number | null; maxC: number | null; sensor: string | null; batteryC: number | null } | null
  host: { cpuPct: number; memoryUsedPct: number; processes: { name: string; pid: number; cpuPct: number | null; memoryMb: number }[] } | null
  budget: { memoryMb: number }; series: { frameMs: number[] }; notes: string[]
  verdict: { overall: Level; fps: Level; fpsTarget: number | null; memory: Level; thermal: Level }; comparison: Comparison | null
}

const DURATIONS = [10, 15, 20, 30]
const storageKey = 'atolye.perf'
type Saved = { seconds?: number; host?: boolean; budgets?: Record<string, number> }
const loadSaved = (): Saved => { try { return JSON.parse(localStorage.getItem(storageKey) || '{}') as Saved } catch { return {} } }
const save = (value: Saved) => { try { localStorage.setItem(storageKey, JSON.stringify({ ...loadSaved(), ...value })) } catch { /* yalnızca bu oturum */ } }
const locale = lang === 'tr' ? 'tr-TR' : 'en-US'
const num = (value: number | null | undefined, digits = 1) => value == null ? '—' : value.toLocaleString(locale, { maximumFractionDigits: digits })
const signed = (value: number | null | undefined, digits = 1) => value == null ? '—' : `${value > 0 ? '+' : value < 0 ? '−' : '±'}${Math.abs(value).toLocaleString(locale, { maximumFractionDigits: digits })}`
const when = (value: string) => new Date(value).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
/** Turkish puts the percent sign first. */
const pct = (value: number | null | undefined, digits = 1) => value == null ? '—' : lang === 'tr' ? `%${num(value, digits)}` : `${num(value, digits)}%`
const LAUNCHER = /launcher|\.home$|systemui|^android$/i
const message = (value: unknown) => value instanceof Error ? value.message : String(value)

/** Adds text to the selected chat's message box without sending it. */
async function addToSelectedChat(text: string) {
  const state = desktopState()
  const session = state.sessions.find(item => item.id === state.selectedId)
  if (!session) return null
  await api(`/sessions/${session.id}/input`, { text: text + ' ', paste: session.agent !== 'shell', submit: false })
  return session.name
}

/** Frame times as bars; slow frames stand out, with the 60 and 30 fps lines for reference. */
function FrameChart({ series, threshold }: { series: number[]; threshold: number }) {
  const width = 320, height = 76
  if (!series.length) return null
  const top = Math.min(Math.max(50, ...series) * 1.08, 120)
  const y = (ms: number) => height - Math.min(ms, top) / top * height
  const step = width / series.length
  return <svg className="perf-chart" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={t('Frame times')}>
    {series.map((ms, index) => <rect key={index} className={ms > 50 ? 'red' : ms > threshold ? 'amber' : ''} x={index * step} y={y(ms)} width={Math.max(0.6, step - 0.4)} height={height - y(ms)} />)}
    {[16.7, 33.3].filter(ms => ms < top).map(ms => <line key={ms} className="perf-chart-guide" x1={0} x2={width} y1={y(ms)} y2={y(ms)} />)}
  </svg>
}

function LevelChip({ level, label }: { level: Level; label: string }) {
  return <span className={`perf-chip ${level}`}><i />{label}</span>
}

function ProfileView({ profile, onChat, onReveal }: { profile: PerfProfile; onChat: () => void; onReveal: () => void }) {
  const { frames, memory, cpu, verdict, comparison, host } = profile
  const peak = memory.pssPeakMb ?? memory.rssPeakMb
  const fpsLabel = verdict.fps === 'unknown' ? t('Frames not measured') : verdict.fpsTarget === 60 ? t('On the 60 fps target') : verdict.fpsTarget === 30 ? t('On the 30 fps target') : t('Below 30 fps')
  const delta = (value: number | null, significant: boolean, betterWhenHigher: boolean, digits = 1, unit = '') => <span className={value == null || !significant ? 'perf-delta' : (value > 0) === betterWhenHigher ? 'perf-delta better' : 'perf-delta worse'}>{signed(value, digits)}{unit}</span>
  return <div className="perf-result">
    <div className="perf-verdict">
      <LevelChip level={verdict.fps} label={fpsLabel} />
      <LevelChip level={verdict.memory} label={t('Memory {peak} / {budget} MB', { peak: num(peak, 0), budget: profile.budget.memoryMb })} />
      {verdict.thermal !== 'unknown' && verdict.thermal !== 'green' && <LevelChip level={verdict.thermal} label={t('Device is warm')} />}
    </div>
    {frames.measured ? <>
      <FrameChart series={profile.series.frameMs} threshold={frames.jankThresholdMs || 50} />
      <dl className="perf-numbers">
        <div><dt>{frames.fromHistogram ? t('Frames / s') : t('Average fps')}</dt><dd>{num(frames.avgFps)}</dd></div>
        <div><dt>p50 · p95 · p99</dt><dd>{num(frames.p50Ms)} · {num(frames.p95Ms)} · {num(frames.p99Ms)} <small>ms</small></dd></div>
        <div><dt>{t('Janky frames')}</dt><dd>{pct(frames.jankyPct)}</dd></div>
        <div><dt>{t('Worst frame')}</dt><dd>{frames.maxMs != null ? <>{num(frames.maxMs, 0)} <small>ms</small></> : '—'}</dd></div>
        <div><dt>{t('Memory peak')}</dt><dd>{num(peak, 0)} <small>MB</small></dd></div>
        <div><dt>{t('App CPU')}</dt><dd>{cpu ? <>{pct(cpu.avgPct, 0)} <small>{t('max {max}', { max: pct(cpu.maxPct, 0) })}</small></> : '—'}</dd></div>
        {profile.gpu && <div><dt>GPU</dt><dd>{pct(profile.gpu.busyAvgPct, 0)}</dd></div>}
        {profile.thermal?.maxC != null && <div><dt>{t('Temperature')}</dt><dd>{num(profile.thermal.maxC)} °C</dd></div>}
      </dl>
      {!!frames.worst?.length && frames.maxMs != null && frames.maxMs > (frames.jankThresholdMs || 50) && <p className="perf-line">{t('Slowest frames: {list}', { list: frames.worst.filter(item => item.ms > (frames.jankThresholdMs || 50)).slice(0, 3).map(item => t('{ms} ms at {at} s', { ms: num(item.ms, 0), at: num(item.atSeconds) })).join(', ') })}</p>}
    </> : <p className="perf-line warn">{t('Frames were not measured: {reason}', { reason: frames.reason || '' })}</p>}
    {comparison && <p className="perf-line">
      <strong>{comparison.comparable ? t('Against {date}:', { date: when(comparison.createdAt) }) : t('Not comparable with {date} ({reason}):', { date: when(comparison.createdAt), reason: comparison.reason || '' })}</strong>{' '}
      fps {delta(comparison.deltas.avgFps, comparison.significant.avgFps, true)} · p95 {delta(comparison.deltas.p95Ms, comparison.significant.p95Ms, false, 1, ' ms')} · {t('memory')} {delta(comparison.deltas.memoryPeakMb, comparison.significant.memoryPeakMb, false, 0, ' MB')}
      {comparison.comparable && !Object.values(comparison.significant).some(Boolean) && <small> {t('(within noise)')}</small>}
    </p>}
    {host && <p className="perf-line muted" title={host.processes.map(item => `${item.name} (${item.pid}): ${pct(item.cpuPct)} · ${item.memoryMb} MB`).join('\n')}>
      {t('This PC: CPU {cpu}, memory {memory}', { cpu: pct(host.cpuPct, 0), memory: pct(host.memoryUsedPct, 0) })}
      {host.processes.filter(item => (item.cpuPct ?? 0) >= 1).slice(0, 3).map(item => ` · ${item.name} ${pct(item.cpuPct, 0)}`).join('')}
    </p>}
    {profile.notes.length > 0 && <details className="perf-notes"><summary>{t('How it was measured')}</summary><ul>{profile.notes.map(note => <li key={note}>{note}</li>)}</ul></details>}
    <div className="perf-actions">
      <button type="button" className="perf-primary" onClick={onChat} title={t('Adds a short summary and the JSON path to the selected chat without sending it')}>{t('Add to chat')}</button>
      <button type="button" onClick={onReveal} title={profile.file}>{t('Show file')}</button>
      <small className="perf-file" title={profile.file}>{profile.file.split(/[\\/]/).slice(-3).join('/')}</small>
    </div>
  </div>
}

function PerfPanel({ streaming, close }: { streaming: string[]; close: () => void }) {
  const [targets, setTargets] = useState<Targets | null>(null)
  const [error, setError] = useState('')
  const [serial, setSerial] = useState('')
  const [pkg, setPkg] = useState('')
  const [seconds, setSeconds] = useState(() => loadSaved().seconds || 15)
  const [host, setHost] = useState(() => loadSaved().host !== false)
  // The memory budget is remembered per app.
  const [budgets, setBudgets] = useState<Record<string, number>>(() => loadSaved().budgets || {})
  const budget = budgets[pkg] || 512
  const [live, setLive] = useState<PerfUpdate | null>(null)
  const [profile, setProfile] = useState<PerfProfile | null>(null)
  const [history, setHistory] = useState<PerfProfile[]>([])
  const [note, setNote] = useState('')
  const flash = useCallback((message: string) => { setNote(message); window.setTimeout(() => setNote(current => current === message ? '' : current), 5000) }, [])

  const load = useCallback((chosen = '') => {
    api<Targets>(`/perf/targets?serial=${encodeURIComponent(chosen)}`).then(value => {
      setError('')
      setTargets(value)
      setSerial(value.serial || '')
      if (value.running) setLive(current => current?.id === value.running!.id ? current : { id: value.running!.id, state: 'sampling', serial: value.running!.serial, package: value.running!.package, seconds: value.running!.seconds, elapsed: 0 })
      setPkg(current => current || value.running?.package || (value.foreground && !LAUNCHER.test(value.foreground) ? value.foreground : '') || value.projects.find(item => item.installed)?.package || value.projects[0]?.package || '')
    }).catch(value => setError(message(value)))
  }, [])
  useEffect(() => { load() }, [load])
  const validPackage = /^[a-zA-Z][\w]*(\.[\w]+)+$/.test(pkg)
  useEffect(() => {
    if (!validPackage) return
    const timer = window.setTimeout(() => api<PerfProfile[]>(`/perf/profiles?package=${encodeURIComponent(pkg)}&limit=6`).then(list => { setHistory(list); setProfile(current => current?.app.package === pkg ? current : list[0] || null) }).catch(() => setHistory([])), 250)
    return () => clearTimeout(timer)
  }, [pkg, validPackage])
  useEffect(() => onServiceEvent(event => {
    const update = event.type === 'perf' ? event.perf : undefined
    if (!update) return
    setLive(update.state === 'starting' || update.state === 'sampling' ? update : null)
    if (update.state === 'done' && update.profile) {
      const result = update.profile as PerfProfile
      setProfile(result); setHistory(current => [result, ...current.filter(item => item.id !== result.id)].slice(0, 6))
    }
    if (update.state === 'failed') setError(update.error || t('The profile failed.'))
    if (update.state === 'cancelled') flash(t('Profile cancelled; nothing was saved.'))
  }), [flash])

  const start = () => {
    setError(''); save({ seconds, host, budgets: { ...loadSaved().budgets, ...budgets } })
    api<{ id: string; seconds: number }>('/perf/start', { serial, package: pkg, seconds, memoryBudgetMb: budget, host, streaming: streaming.includes(serial) })
      .then(value => setLive({ id: value.id, state: 'starting', serial, package: pkg, seconds: value.seconds, elapsed: 0 })).catch(value => setError(message(value)))
  }
  const cancel = () => { if (live) api('/perf/cancel', { id: live.id }).catch(value => setError(message(value))) }
  const toChat = async (value: PerfProfile) => {
    try {
      const chat = await addToSelectedChat(value.summary)
      if (chat) { flash(t('Added to "{chat}". Send it from the chat.', { chat })); return }
      await navigator.clipboard.writeText(value.summary).catch(() => {})
      flash(t('No chat is selected; the summary was copied.'))
    } catch (failure) { setError(message(failure)) }
  }
  const reveal = (value: PerfProfile) => { api('/reveal', { path: value.file }).catch(failure => setError(message(failure))) }

  const devices = targets?.devices || []
  const options = [...new Set([targets?.foreground, ...(targets?.projects || []).map(item => item.package), ...(targets?.packages || [])].filter((item): item is string => !!item && !LAUNCHER.test(item)))]
  const running = !!live
  const progress = live?.seconds ? Math.min(1, (live.elapsed || 0) / live.seconds) : 0
  return <div className="perf-panel" role="dialog" aria-label={t('Performance profile')}>
    <header>
      <span><Icon name="bolt" size={15} /><strong>{t('Performance profile')}</strong></span>
      <button type="button" className="desk-icon" onClick={() => load(serial)} title={t('Refresh')}><Icon name="refresh" size={14} /></button>
      <button type="button" className="desk-icon" onClick={close} title={t('Close')}><Icon name="close" size={15} /></button>
    </header>
    {!targets && !error && <p className="perf-muted">{t('Looking for devices…')}</p>}
    {targets && !devices.length && <div className="perf-empty">
      <Icon name="screens" size={30} />
      <strong>{t('No Android device is connected')}</strong>
      <p>{t('Start the emulator or connect the phone with USB debugging, open the game, then refresh.')}</p>
      <button type="button" onClick={() => load()}>{t('Refresh')}</button>
    </div>}
    {targets && devices.length > 0 && <>
      <div className="perf-form">
        <label>{t('Device')}<select value={serial} disabled={running} onChange={event => { setSerial(event.target.value); load(event.target.value) }}>
          {devices.map(device => <option key={device.serial} value={device.serial}>{device.model} · {device.emulator ? t('emulator') : t('physical device')}</option>)}
        </select></label>
        <label>{t('App')}<input value={pkg} disabled={running} list="perf-packages" spellCheck={false} placeholder="com.tevhid.cocuk" onChange={event => setPkg(event.target.value.trim())} /></label>
        <datalist id="perf-packages">{options.map(item => <option key={item} value={item}>{targets.projects.find(project => project.package === item)?.title || (item === targets.foreground ? t('in front') : '')}</option>)}</datalist>
        <label>{t('Duration')}<select value={seconds} disabled={running} onChange={event => setSeconds(Number(event.target.value))}>{DURATIONS.map(value => <option key={value} value={value}>{t('{seconds} s', { seconds: value })}</option>)}</select></label>
        <label>{t('Memory budget (MB)')}<input type="number" min={32} max={16384} step={32} value={budget} disabled={running} onChange={event => { const value = Number(event.target.value); setBudgets(current => ({ ...current, [pkg]: value > 0 ? value : 512 })) }} /></label>
        <label className="perf-check"><input type="checkbox" checked={host} disabled={running} onChange={event => setHost(event.target.checked)} />{t('Also measure this PC (Unity, Blender, emulator)')}</label>
      </div>
      {streaming.includes(serial) && <p className="perf-line warn">{t('This device\'s live screen is open; streaming costs CPU and may lower the result.')}</p>}
      {running ? <div className="perf-progress">
        <div className="perf-bar"><span style={{ width: `${Math.round(progress * 100)}%` }} /></div>
        <p>{live.state === 'starting' ? t('Preparing…') : t('{elapsed} / {seconds} s · {frames} frames{fps}', { elapsed: num(live.elapsed, 0), seconds: live.seconds || seconds, frames: live.frames || 0, fps: live.fps != null ? ` · ${num(live.fps)} fps` : '' })}</p>
        <button type="button" onClick={cancel}>{t('Cancel')}</button>
      </div> : <div className="perf-start">
        <button type="button" className="perf-primary" disabled={!serial || !validPackage} onClick={start}><Icon name="play" size={12} />{t('Start')}</button>
        <small>{t('Read-only: nothing is tapped, restarted or reset on the device. Keep the game on the screen you want to measure.')}</small>
      </div>}
    </>}
    {error && <p className="perf-line error" role="alert">{error}</p>}
    {note && <p className="perf-line">{note}</p>}
    {profile && !running && <ProfileView profile={profile} onChat={() => void toChat(profile)} onReveal={() => reveal(profile)} />}
    {validPackage && history.length > 1 && !running && <details className="perf-history"><summary>{t('Earlier profiles')}</summary><ul>{history.map(item => <li key={item.id}><button type="button" className={item.id === profile?.id ? 'active' : ''} onClick={() => setProfile(item)}>
      <span className={`perf-dot ${item.verdict.overall}`} />{when(item.createdAt)}<small>{item.frames.measured ? `${num(item.frames.avgFps)} fps` : '—'} · {num(item.memory.pssPeakMb ?? item.memory.rssPeakMb, 0)} MB · {item.device.model}</small>
    </button></li>)}</ul></details>}
  </div>
}

/** The "Performance" action for the Live screens header; the panel opens below it. */
export default function PerfButton({ streaming }: { streaming: string[] }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape) }
  }, [open])
  return <span className="perf-anchor" ref={box}>
    <button type="button" className={`desk-secondary ${open ? 'active' : ''}`} onClick={() => setOpen(value => !value)} aria-expanded={open} title={t('Measure fps, frame times and memory of the app on a device (read-only)')}><Icon name="bolt" size={14} />{t('Performance')}</button>
    {open && <PerfPanel streaming={streaming} close={() => setOpen(false)} />}
  </span>
}
