import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import './live-screens.css'
import { api, authHeaders, desktopState, reportError } from './client'
import { Icon } from './Icons'
import { t } from '../i18n'
import { isLightMode } from '../theme'
import Annotator from './Annotator'
import PerfButton from './PerfPanel'

/** Window capture frames per second in light mode while Unity or Blender is open. */
const HEAVY_FPS = 3
/** True while the Workshop window is hidden or minimized. */
function usePageHidden() {
  return useSyncExternalStore(listener => { document.addEventListener('visibilitychange', listener); return () => document.removeEventListener('visibilitychange', listener) }, () => document.visibilityState === 'hidden')
}

// ── Panel açık/kapalı durumu (rail düğmesi ile DesktopApp arasında paylaşılır) ──
let panelOpen = false
const panelListeners = new Set<() => void>()
export const toggleLiveScreens = (open = !panelOpen) => { panelOpen = open; panelListeners.forEach(listener => listener()) }
export const useLiveScreensOpen = () => useSyncExternalStore(listener => { panelListeners.add(listener); return () => { panelListeners.delete(listener) } }, () => panelOpen)

// ── Sohbet ekranı açıkken panel sohbetin sağında bir sütun olur; yüzen pencere gösterilmez ──
let sideHosts = 0
const hostListeners = new Set<() => void>()
const subscribeHosts = (listener: () => void) => { hostListeners.add(listener); return () => { hostListeners.delete(listener) } }
export const useSideHosted = () => useSyncExternalStore(subscribeHosts, () => sideHosts > 0)
/** Called by the chat screen: while it is shown, the live screens open beside the chat (not for a chat in another screen's panel). */
export function useSideHost(on = true) {
  useEffect(() => { if (!on) return; sideHosts++; hostListeners.forEach(listener => listener()); return () => { sideHosts--; hostListeners.forEach(listener => listener()) } }, [on])
}

// ── Sol çubuktaki Unity/Blender/Emülatör düğmesi: o uygulamanın ekranını panelde göster ──
export type AppKind = 'unity' | 'blender' | 'emulator' | 'aseprite'
let wanted: AppKind | null = null
/** Opens the panel on the app's screen; when the app has no window the panel says so instead of opening it. */
export const showAppScreen = (app: AppKind) => { wanted = app; toggleLiveScreens(true); window.dispatchEvent(new Event('atolye-live-want')) }

type WindowInfo = { hwnd: number; title: string; process: string; width: number; height: number; minimized: boolean; kind: 'unity' | 'blender' | 'emulator' | 'android-studio' | 'other' }
type AndroidDevice = { serial: string; state: string; model: string; emulator: boolean; avd?: string; embedded?: boolean }
type Inventory = { windows: WindowInfo[]; android: AndroidDevice[]; avds: string[]; tools: Record<string, boolean> }
type Source = { kind: 'window'; hwnd: number; label: string; process: string } | { kind: 'android'; serial: string; label: string }
const sourceKey = (source: Source) => source.kind === 'window' ? `w:${source.hwnd}` : `a:${source.serial}`
const storageKey = 'atolye.screens'
const miniKey = 'atolye.screens.mini'
/** Short tab name in the small window: the app for a window, the device model for Android. */
const sourceTitle = (source: Source) => source.kind === 'window' ? source.process.replace(/^\w/, letter => letter.toUpperCase()) : source.label
const kindLabel: Record<WindowInfo['kind'], string> = { unity: 'Unity', blender: 'Blender', emulator: 'Android Emulator', 'android-studio': 'Android Studio', other: 'Other windows' }
const kindOrder: WindowInfo['kind'][] = ['unity', 'blender', 'emulator', 'android-studio', 'other']

// ── Uzunluk önekli kare akışı okuyucu ──
async function readFrames(path: string, signal: AbortSignal, onFrame: (type: number, payload: Uint8Array) => void) {
  const response = await fetch(`/api${path}`, { headers: authHeaders(), signal })
  if (!response.ok || !response.body) {
    const value = await response.json().catch(() => ({}))
    throw new Error(value.error || t('Request failed ({status})', { status: response.status }))
  }
  const reader = response.body.getReader()
  let buffer = new Uint8Array(0)
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return
    const merged = new Uint8Array(buffer.length + value.length)
    merged.set(buffer); merged.set(value, buffer.length)
    buffer = merged
    let offset = 0
    while (buffer.length - offset >= 5) {
      const length = new DataView(buffer.buffer, buffer.byteOffset + offset, 4).getUint32(0)
      if (buffer.length - offset - 5 < length) break
      onFrame(buffer[offset + 4], buffer.slice(offset + 5, offset + 5 + length))
      offset += 5 + length
    }
    buffer = buffer.slice(offset)
  }
}
const decodeStatus = (payload: Uint8Array) => JSON.parse(new TextDecoder().decode(payload)) as { state: string; message?: string; codec?: string; width?: number; height?: number }

/** canvas object-fit: contain içindeki çizim alanına göre 0..1 koordinat. */
function normalizedPoint(canvas: HTMLCanvasElement, clientX: number, clientY: number) {
  const box = canvas.getBoundingClientRect()
  const scale = Math.min(box.width / canvas.width, box.height / canvas.height)
  const width = canvas.width * scale, height = canvas.height * scale
  const left = box.left + (box.width - width) / 2, top = box.top + (box.height - height) / 2
  const x = (clientX - left) / width, y = (clientY - top) / height
  return x < 0 || x > 1 || y < 0 || y > 1 ? null : { x, y }
}

function useStream(source: Source, canvas: React.RefObject<HTMLCanvasElement | null>, fps: number) {
  const [status, setStatus] = useState<{ state: string; message?: string }>({ state: 'connecting' })
  const [frames, setFrames] = useState(0)
  useEffect(() => {
    // fps 0: paused while the Workshop is hidden; nothing is captured or encoded meanwhile.
    if (fps === 0) return
    const controller = new AbortController()
    let decoder: VideoDecoder | null = null
    let gotKey = false
    let counter = 0
    const tick = window.setInterval(() => { setFrames(counter); counter = 0 }, 1000)
    const draw = (image: CanvasImageSource & { width?: number; height?: number; displayWidth?: number; displayHeight?: number }) => {
      const element = canvas.current
      if (!element) return
      const width = image.displayWidth ?? image.width ?? 0, height = image.displayHeight ?? image.height ?? 0
      if (element.width !== width || element.height !== height) { element.width = width; element.height = height }
      element.getContext('2d')?.drawImage(image, 0, 0)
      counter++
    }
    const path = source.kind === 'window' ? `/screens/window/${source.hwnd}/stream?fps=${fps}&maxWidth=${isLightMode() ? 1280 : 1600}` : `/screens/android/${encodeURIComponent(source.serial)}/stream?maxHeight=1280`
    let busy = false
    const run = async () => {
      for (let attempt = 0; !controller.signal.aborted; attempt++) {
        let bootDone = false
        try {
          await readFrames(path, controller.signal, (type, payload) => {
            if (type === 2) {
              const value = decodeStatus(payload)
              if (value.state === 'booted') { bootDone = true; return }
              if (value.codec) {
                decoder?.close()
                decoder = new VideoDecoder({ output: frame => { draw(frame); frame.close() }, error: error => setStatus({ state: 'error', message: error.message }) })
                decoder.configure({ codec: value.codec, optimizeForLatency: true })
                gotKey = false
              }
              setStatus(value.state === 'starting' ? { state: 'connecting' } : value)
            } else if (type === 1) {
              if (busy) return
              busy = true
              createImageBitmap(new Blob([payload as BlobPart], { type: 'image/jpeg' })).then(bitmap => { draw(bitmap); bitmap.close() }).finally(() => { busy = false })
            } else if ((type === 3 || type === 4) && decoder?.state === 'configured') {
              if (type === 3) gotKey = true
              if (!gotKey) return
              if (decoder.decodeQueueSize > 6 && type === 4) return
              decoder.decode(new EncodedVideoChunk({ type: type === 3 ? 'key' : 'delta', timestamp: performance.now() * 1000, data: payload }))
            }
          })
          if (controller.signal.aborted) return
          // A started emulator finished booting: connect to its screen now.
          if (bootDone) { setStatus({ state: 'connecting' }); attempt = -1; continue }
          setStatus({ state: 'error', message: t('The stream ended.') })
        } catch (error) {
          if (controller.signal.aborted) return
          setStatus({ state: 'error', message: error instanceof Error ? error.message : String(error) })
        }
        await new Promise(resolve => setTimeout(resolve, Math.min(5000, 1000 + attempt * 1000)))
      }
    }
    void run()
    return () => { controller.abort(); clearInterval(tick); decoder?.close() }
  }, [source, canvas, fps])
  return fps === 0 ? { status: { state: 'paused' }, frames: 0 } : { status, frames }
}

type Apk = { path: string; name: string; project: string | null; size: number; modified: string }
const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`
const RECORD_LIMIT = 180
const installedMessage = (result: { package: string | null; name: string }) => result.package ? t('Installed and opened {name}.', { name: result.package }) : t('{name} installed.', { name: result.name })

/** Adds paths to the selected chat without sending, like "Show to AI". */
async function addToSelectedChat(paths: string[]) {
  const state = desktopState()
  const session = state.sessions.find(item => item.id === state.selectedId)
  if (!session) return null
  await api(`/sessions/${session.id}/input`, { text: paths.join(' ') + ' ', paste: session.agent !== 'shell', submit: false })
  return session.name
}

/** Emulator/device tools: install an APK, restart the app, record the screen for the AI. */
function AndroidTools({ serial, label, flash, onInstall }: { serial: string; label: string; flash: (message: string) => void; onInstall: (install: (file: File) => Promise<void>) => void }) {
  const base = `/screens/android/${encodeURIComponent(serial)}`
  const [menu, setMenu] = useState<Apk[] | null>(null)
  const [busy, setBusy] = useState('')
  const [since, setSince] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const picker = useRef<HTMLInputElement>(null)
  const menuBox = useRef<HTMLSpanElement>(null)
  const message = (error: unknown) => error instanceof Error ? error.message : String(error)
  const installPath = async (apk: Apk) => {
    setMenu(null); setBusy('install'); flash(t('Installing {name}…', { name: apk.name }))
    try { flash(installedMessage(await api<{ package: string | null; name: string }>(`${base}/install`, { path: apk.path }))) } catch (error) { flash(message(error)) } finally { setBusy('') }
  }
  const installFile = useCallback(async (file: File) => {
    if (!/\.apk$/i.test(file.name)) { flash(t('Drop an .apk file to install it.')); return }
    setMenu(null); setBusy('install'); flash(t('Installing {name}…', { name: file.name }))
    try {
      const response = await fetch(`/api${base}/install-upload?name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: authHeaders(), body: file })
      const value = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(value.error || t('Request failed ({status})', { status: response.status }))
      flash(installedMessage(value))
    } catch (error) { flash(message(error)) } finally { setBusy('') }
  }, [base, flash])
  useEffect(() => { onInstall(installFile) }, [onInstall, installFile])
  const openMenu = () => { if (menu) { setMenu(null); return } api<Apk[]>('/screens/apks').then(setMenu).catch(error => flash(message(error))) }
  const restart = async () => {
    setBusy('restart')
    try { const result = await api<{ package: string }>(`${base}/restart`, {}); flash(t('Restarted {name}.', { name: result.package })) } catch (error) { flash(message(error)) } finally { setBusy('') }
  }
  const stop = useCallback(async () => {
    setSince(null); setBusy('record'); flash(t('Saving the recording…'))
    try {
      const result = await api<{ video: string; sheet: string | null; seconds: number }>(`${base}/record-stop`, { label })
      const paths = result.sheet ? [result.sheet, result.video] : [result.video]
      const chat = await addToSelectedChat(paths)
      flash(chat ? t('Recording ({seconds} s) added to "{chat}".', { seconds: result.seconds, chat }) : t('Recording saved to inbox. Open a chat to send it.'))
    } catch (error) { flash(message(error)) } finally { setBusy('') }
  }, [base, label, flash])
  const record = async () => {
    if (since) { void stop(); return }
    try { await api(`${base}/record-start`, {}); setSince(Date.now()); setNow(Date.now()) } catch (error) { flash(message(error)) }
  }
  useEffect(() => {
    if (!menu) return
    const outside = (event: PointerEvent) => { if (!menuBox.current?.contains(event.target as Node)) setMenu(null) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenu(null) }
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape) }
  }, [menu])
  const elapsed = since ? Math.floor((now - since) / 1000) : 0
  useEffect(() => {
    if (!since) return
    // screenrecord ends itself at the limit; stopping here pulls the file into the chat.
    const timer = window.setInterval(() => { const current = Date.now(); setNow(current); if (current - since >= RECORD_LIMIT * 1000) void stop() }, 1000)
    return () => clearInterval(timer)
  }, [since, stop])
  return <div className="android-tools">
    <span className="apk-menu" ref={menuBox}>
      <button disabled={!!busy} onClick={openMenu} title={t('Install an APK from your projects, or drop one onto the screen')}><Icon name="download" size={14} />{busy === 'install' ? t('Installing…') : t('Install APK')}</button>
      {menu && <div className="apk-list" role="menu">
        {menu.map(apk => <button key={apk.path} role="menuitem" onClick={() => void installPath(apk)} title={apk.path}><strong>{apk.name}</strong><small>{[apk.project, megabytes(apk.size), apk.modified.slice(0, 10)].filter(Boolean).join(' · ')}</small></button>)}
        {menu.length === 0 && <p>{t('No APKs in your projects or inbox yet.')}</p>}
        <button role="menuitem" className="apk-browse" onClick={() => picker.current?.click()}>{t('Choose from this computer…')}</button>
      </div>}
      <input ref={picker} type="file" accept=".apk" hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void installFile(file) }} />
    </span>
    <button disabled={!!busy} onClick={() => void restart()} title={t('Close and reopen the app in front (or the last installed one)')}><Icon name="refresh" size={14} />{t('Restart app')}</button>
    <button className={since ? 'recording' : ''} disabled={busy === 'record'} onClick={() => void record()} title={since ? t('Stop and add the recording to the selected chat') : t('Record the screen (up to 3 minutes)')}><Icon name={since ? 'stop' : 'record'} size={13} />{since ? `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}` : t('Record')}</button>
  </div>
}

function ScreenTile({ source, onClose, fps }: { source: Source; onClose: () => void; fps: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const { status, frames } = useStream(source, canvas, fps)
  const [note, setNote] = useState('')
  const [confirmShutdown, setConfirmShutdown] = useState(false)
  const emulator = source.kind === 'android' && source.serial.startsWith('emulator-')
  const [text, setText] = useState('')
  const [annotating, setAnnotating] = useState<string | null>(null)
  const pointer = useRef<{ x: number; y: number; at: number } | null>(null)
  const [dropping, setDropping] = useState(false)
  const installDrop = useRef<((file: File) => Promise<void>) | null>(null)
  const flash = useCallback((message: string) => { setNote(message); window.setTimeout(() => setNote(current => current === message ? '' : current), 4500) }, [])
  const setInstall = useCallback((install: (file: File) => Promise<void>) => { installDrop.current = install }, [])
  const hasFiles = (event: React.DragEvent) => source.kind === 'android' && event.dataTransfer.types.includes('Files')

  const input = (data: Record<string, unknown>) => source.kind === 'android' ? api(`/screens/android/${encodeURIComponent(source.serial)}/input`, data).catch(error => flash(error.message)) : Promise.resolve()
  const showToAi = async () => {
    try {
      // The saved frame is the untouched source; marking up and sending happen in the annotator.
      const saved = await api<{ path: string }>('/screens/snapshot', { source: { ...source, label: source.label.replace(/\s+/g, '-').slice(0, 40) } })
      setAnnotating(saved.path)
    } catch (error) { flash(error instanceof Error ? error.message : String(error)) }
  }
  const shutdown = async () => {
    if (source.kind !== 'android') return
    if (!confirmShutdown) { setConfirmShutdown(true); window.setTimeout(() => setConfirmShutdown(false), 4000); return }
    try { await api(`/screens/android/${encodeURIComponent(source.serial)}/shutdown`, {}); onClose() } catch (error) { flash(error instanceof Error ? error.message : String(error)) }
  }
  const down = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (source.kind !== 'android' || !canvas.current) return
    const point = normalizedPoint(canvas.current, event.clientX, event.clientY)
    if (!point) return
    event.currentTarget.setPointerCapture(event.pointerId)
    pointer.current = { ...point, at: performance.now() }
  }
  const up = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const start = pointer.current
    pointer.current = null
    if (!start || !canvas.current) return
    const box = canvas.current.getBoundingClientRect()
    const end = normalizedPoint(canvas.current, Math.min(box.right - 1, Math.max(box.left, event.clientX)), Math.min(box.bottom - 1, Math.max(box.top, event.clientY))) || start
    const elapsed = performance.now() - start.at
    const moved = Math.hypot(end.x - start.x, end.y - start.y)
    if (moved < 0.015 && elapsed < 450) void input({ type: 'tap', x: start.x, y: start.y })
    else void input({ type: 'swipe', x1: start.x, y1: start.y, x2: end.x, y2: end.y, ms: Math.max(80, Math.round(elapsed)) })
  }

  return <section className={`screen-tile ${source.kind}${dropping ? ' dropping' : ''}`}
    onDragOver={event => { if (!hasFiles(event)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setDropping(true) }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropping(false) }}
    onDrop={event => { if (!hasFiles(event)) return; event.preventDefault(); setDropping(false); const file = event.dataTransfer.files[0]; if (file) void installDrop.current?.(file) }}>
    <header>
      <span className={`screen-dot ${status.state}`} />
      <strong title={source.label}>{source.label}</strong>
      <small>{status.state === 'paused' ? t('Paused while the Workshop is hidden') : status.state === 'live' || frames > 0 ? t('{fps} fps', { fps: frames }) : status.state === 'connecting' ? t('Connecting…') : status.state === 'booting' ? t('Starting…') : ''}</small>
      <div className="screen-actions">
        <button onClick={() => void showToAi()} title={t('Save a full-resolution image, mark it up and choose the chat to send it to')}><Icon name="camera" size={15} /><span>{t('Show to AI')}</span></button>
        {source.kind === 'window' && <button className="desk-icon" onClick={() => api('/screens/focus', { hwnd: source.hwnd }).catch(reportError)} title={t('Switch to this window')}><Icon name="focus" size={15} /></button>}
        {emulator && <button className={`desk-icon screen-shutdown${confirmShutdown ? ' confirm' : ''}`} onClick={() => void shutdown()} title={confirmShutdown ? t('Click again to shut the emulator down') : t('Shut down emulator')}><Icon name="power" size={15} /></button>}
        <button className="desk-icon" onClick={onClose} title={t('Close')}><Icon name="close" size={15} /></button>
      </div>
    </header>
    <div className="screen-view">
      <canvas ref={canvas} width={16} height={9} onPointerDown={down} onPointerUp={up} onContextMenu={event => { event.preventDefault(); void input({ type: 'key', key: 'back' }) }} />
      {status.state === 'error' && <p className="screen-message">{status.message}</p>}
      {status.state === 'booting' && <p className="screen-message">{t('The emulator is starting. This takes about half a minute.')}</p>}
      {note && <p className="screen-note">{note}</p>}
      {dropping && <p className="screen-drop">{t('Drop the APK to install it on this device')}</p>}
    </div>
    {annotating && <Annotator source={annotating} label={source.label} close={() => { setAnnotating(null); flash(t('Saved to inbox. Open a chat to send it.')) }} done={result => { setAnnotating(null); flash(result.chat ? t(result.submitted ? 'Sent to "{chat}".' : 'Added to "{chat}". Send it from the chat.', { chat: result.chat }) : t('Saved to the task "{task}".', { task: result.task || '' })) }} />}
    {source.kind === 'android' && <AndroidTools serial={source.serial} label={source.label} flash={flash} onInstall={setInstall} />}
    {source.kind === 'android' && <footer className="android-controls">
      <button onClick={() => void input({ type: 'key', key: 'back' })} title={t('Back')}><Icon name="back" size={15} /></button>
      <button onClick={() => void input({ type: 'key', key: 'home' })} title={t('Home')}><Icon name="home" size={15} /></button>
      <button onClick={() => void input({ type: 'key', key: 'recents' })} title={t('Recent apps')}><Icon name="square" size={14} /></button>
      <form onSubmit={event => { event.preventDefault(); if (!text) return; void input({ type: 'text', text }).then(() => setText('')) }}><input value={text} onChange={event => setText(event.target.value)} placeholder={t('Type into the device…')} /><button type="submit" title={t('Send text')}><Icon name="send" size={14} /></button></form>
      <button onClick={() => void input({ type: 'key', key: 'enter' })} title="Enter">⏎</button>
    </footer>}
  </section>
}

function SourcePicker({ inventory, active, onPick, onRefresh }: { inventory: Inventory | null; active: Set<string>; onPick: (source: Source) => void; onRefresh: () => void }) {
  if (!inventory) return <div className="screen-picker"><p className="desk-muted">{t('Looking for windows…')}</p></div>
  const groups = kindOrder.map(kind => ({ kind, items: inventory.windows.filter(item => item.kind === kind) })).filter(group => group.items.length)
  return <div className="screen-picker">
    <header><strong>{t('Add a screen')}</strong><button className="desk-icon" onClick={onRefresh} title={t('Refresh')}><Icon name="refresh" size={15} /></button></header>
    {inventory.android.length > 0 && <section><h4>{t('Android devices (interactive)')}</h4>{inventory.android.map(device => {
      const source: Source = { kind: 'android', serial: device.serial, label: device.model }
      const state = device.state === 'booting' ? t('Starting…') : device.state === 'device' ? (device.embedded ? t('in the Studio') : device.serial) : device.state
      return <button key={device.serial} disabled={!['device', 'booting'].includes(device.state) || active.has(sourceKey(source))} onClick={() => onPick(source)}><Icon name="play" size={13} /><span>{device.model}</span><small>{state}</small></button>
    })}</section>}
    {groups.map(group => <section key={group.kind}><h4>{t(kindLabel[group.kind])}</h4>{group.items.map(item => {
      const source: Source = { kind: 'window', hwnd: item.hwnd, label: item.title, process: item.process }
      return <button key={item.hwnd} disabled={active.has(sourceKey(source))} onClick={() => onPick(source)} title={item.title}><Icon name="screens" size={13} /><span>{item.title}</span><small>{item.minimized ? t('minimized') : `${item.width}×${item.height}`}</small></button>
    })}</section>)}
    {!groups.length && !inventory.android.length && <p className="desk-muted">{t('No windows to show. Open Unity, Blender or an emulator first.')}</p>}
  </div>
}

function LaunchBar({ inventory, onLaunched }: { inventory: Inventory | null; onLaunched: () => void }) {
  const [avd, setAvd] = useState('')
  // The emulator opens in its own window; a stream is added only on request, as it costs CPU while the emulator renders in software.
  const launch = (data: Record<string, string>) => api<{ serial?: string }>('/screens/launch', data).then(result => {
    if (result.serial) onLaunched(); else window.setTimeout(onLaunched, 6000)
  }).catch(reportError)
  if (!inventory) return null
  const selected = avd || inventory.avds[0] || ''
  return <div className="screen-launch">
    {inventory.avds.length > 0 && <span className="launch-avd"><select value={selected} onChange={event => setAvd(event.target.value)} aria-label={t('Virtual device')}>{inventory.avds.map(name => <option key={name} value={name}>{name.split('_').join(' ')}</option>)}</select><button onClick={() => void launch({ app: 'emulator', avd: selected })} title={t('Opens the emulator in its own window. It shuts down when the Studio closes; emulators opened outside keep running.')}><Icon name="play" size={13} />{t('Start emulator')}</button></span>}
    {inventory.tools.unityHub && <button onClick={() => void launch({ app: 'unity-hub' })}>Unity Hub</button>}
    {inventory.tools.blender && <button onClick={() => void launch({ app: 'blender' })}>Blender</button>}
    {inventory.tools.androidStudio && <button onClick={() => void launch({ app: 'android-studio' })}>Android Studio</button>}
  </div>
}

const appLabel: Record<AppKind, string> = { unity: 'Unity', blender: 'Blender', emulator: 'Emulator', aseprite: 'Aseprite' }
/** The screen to show for an app button: the Unity editor before Unity Hub, an emulator before a phone. */
function sourceFor(app: AppKind, inventory: Inventory): Source | null {
  if (app === 'emulator') {
    const device = inventory.android.find(item => item.emulator && ['device', 'booting'].includes(item.state)) || inventory.android.find(item => item.state === 'device')
    return device ? { kind: 'android', serial: device.serial, label: device.model } : null
  }
  const shown = inventory.windows.filter(item => app === 'aseprite' ? /^aseprite$/i.test(item.process) : item.kind === app)
  const window = shown.find(item => item.process.toLowerCase() === app && !item.minimized) || shown.find(item => item.process.toLowerCase() === app) || shown[0]
  return window ? { kind: 'window', hwnd: window.hwnd, label: window.title, process: window.process } : null
}

/** The app has no window to show: agents may be using it in the background, without a window. */
function MissingApp({ app, inventory, onStarted, onClose }: { app: AppKind; inventory: Inventory | null; onStarted: (serial?: string) => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const name = t(appLabel[app])
  const tool = app === 'unity' ? 'unityHub' : app
  const canStart = !!inventory && (app === 'emulator' ? inventory.avds.length > 0 && !!inventory.tools.emulator : !!inventory.tools[tool])
  const start = () => {
    setBusy(true)
    // The emulator started here has no window of its own: it is seen and used only in this panel.
    const data: Record<string, string> = app === 'emulator' ? { app, avd: inventory?.avds[0] || '', window: 'none' } : { app: app === 'unity' ? 'unity-hub' : app }
    api<{ serial?: string }>('/screens/launch', data).then(result => onStarted(result.serial)).catch(reportError).finally(() => setBusy(false))
  }
  return <div className="live-missing" role="status">
    <p><strong>{t('{app} has no open window.', { app: name })}</strong> {app === 'emulator' ? t('No emulator is running.') : t('An agent may be using it in the background without a window; there is nothing to watch then. Its results appear in the chat.')}</p>
    <div>{canStart && <button className="desk-secondary" disabled={busy} onClick={start}><Icon name="play" size={13} />{app === 'emulator' ? t('Start the emulator here') : app === 'unity' ? t('Open Unity Hub') : t('Open {app}', { app: name })}</button>}<button className="desk-icon" onClick={onClose} title={t('Close')} aria-label={t('Close')}><Icon name="close" size={14} /></button></div>
  </div>
}

const sideKey = 'atolye.screens.side'

/** `side`: a column beside the chat (the Chats screen) instead of the floating window. */
export default function LiveScreens({ side = false }: { side?: boolean } = {}) {
  const [inventory, setInventory] = useState<Inventory | null>(null)
  const [sources, setSources] = useState<Source[]>(() => { try { return JSON.parse(localStorage.getItem(storageKey) || '[]') as Source[] } catch { return [] } })
  const [picking, setPicking] = useState(false)
  // Layout B: a small floating window in the corner by default; expand fills the work area.
  const [miniSetting, setMini] = useState(() => { try { return localStorage.getItem(miniKey) !== '0' } catch { return true } })
  const mini = side || miniSetting
  const [current, setCurrent] = useState(0)
  const [missing, setMissing] = useState<AppKind | null>(null)
  const [width, setWidth] = useState(() => { try { return Number(localStorage.getItem(sideKey)) || 440 } catch { return 440 } })
  useEffect(() => { try { localStorage.setItem(miniKey, miniSetting ? '1' : '0') } catch { /* yalnızca bu oturum */ } }, [miniSetting])
  useEffect(() => { try { localStorage.setItem(sideKey, String(width)) } catch { /* yalnızca bu oturum */ } }, [width])
  // Light mode starts slower; every window frame is captured and JPEG-encoded on the CPU.
  const [fps, setFps] = useState(() => isLightMode() ? 5 : 12)
  const refresh = useCallback(() => api<Inventory>('/screens').then(setInventory).catch(reportError), [])
  useEffect(() => { void refresh() }, [refresh])
  /** Puts a screen in front, adding it when it is not shown yet. */
  const bringUp = useCallback((source: Source) => {
    setMissing(null)
    setSources(list => {
      const index = list.findIndex(item => sourceKey(item) === sourceKey(source))
      if (index >= 0) { setCurrent(index); return list }
      const next = [...list, source].slice(-4)
      setCurrent(next.length - 1)
      return next
    })
  }, [])
  // An app button on the left bar asked for its screen.
  useEffect(() => {
    const take = () => {
      const app = wanted
      wanted = null
      if (!app) return
      setPicking(false)
      api<Inventory>('/screens').then(value => {
        setInventory(value)
        const source = sourceFor(app, value)
        if (source) bringUp(source); else setMissing(app)
      }).catch(reportError)
    }
    take()
    window.addEventListener('atolye-live-want', take)
    return () => window.removeEventListener('atolye-live-want', take)
  }, [bringUp])
  const started = (app: AppKind, serial?: string) => {
    if (serial) { bringUp({ kind: 'android', serial, label: (inventory?.avds[0] || 'Emulator').split('_').join(' ') }); void refresh(); return }
    // A window takes a few seconds to appear; then its screen is added.
    window.setTimeout(() => { wanted = app; window.dispatchEvent(new Event('atolye-live-want')) }, 8000)
  }
  // Hafif mod (2026-10-24): while Unity or Blender is open they need the graphics card, so light mode
  // slows window capture to HEAVY_FPS; whenever the Workshop is hidden every stream pauses.
  const hidden = usePageHidden()
  const light = isLightMode()
  const heavy = light && !!inventory?.windows.some(item => item.kind === 'unity' || item.kind === 'blender')
  const shownFps = hidden ? 0 : heavy ? Math.min(fps, HEAVY_FPS) : fps
  useEffect(() => {
    if (!light || !sources.length || hidden) return
    const timer = window.setInterval(() => void api<Inventory>('/screens').then(setInventory).catch(() => {}), 30000)
    return () => clearInterval(timer)
  }, [light, sources.length, hidden])
  useEffect(() => { try { localStorage.setItem(storageKey, JSON.stringify(sources)) } catch { /* yalnızca bu oturum */ } }, [sources])
  // Kayıtlı pencereleri yeniden eşle: pencere kimliği (hwnd) uygulama yeniden açılınca değişir.
  // Her yeni envanterde bir kez, çizim sırasında (efekt içinde değil).
  const [mappedInventory, setMappedInventory] = useState<Inventory | null>(null)
  if (inventory && mappedInventory !== inventory) {
    setMappedInventory(inventory)
    setSources(current => {
      const next = current.flatMap((source): Source[] => {
        if (source.kind === 'android') return inventory.android.some(device => device.serial === source.serial) ? [source] : []
        if (inventory.windows.some(item => item.hwnd === source.hwnd)) return [source]
        const match = inventory.windows.find(item => item.process === source.process)
        return match ? [{ ...source, hwnd: match.hwnd }] : []
      })
      return JSON.stringify(next) === JSON.stringify(current) ? current : next
    })
  }
  const active = new Set(sources.map(sourceKey))
  const shown = mini ? sources.slice(Math.min(current, sources.length - 1), Math.min(current, sources.length - 1) + 1) : sources
  const close = (source: Source) => setSources(current => current.filter(item => sourceKey(item) !== sourceKey(source)))
  const missingNote = missing && <MissingApp app={missing} inventory={inventory} onStarted={serial => started(missing, serial)} onClose={() => setMissing(null)} />
  // Dragging the left edge of the side column changes its width.
  const resize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    const startX = event.clientX, startWidth = width
    const move = (moved: PointerEvent) => setWidth(Math.round(Math.min(window.innerWidth * 0.7, Math.max(280, startWidth + startX - moved.clientX))))
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); document.body.classList.remove('live-resizing') }
    document.body.classList.add('live-resizing')
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }
  if (mini) return <div className={`live-screens mini${side ? ' side' : ''}`} style={side ? { width } : undefined}>
    {side && <div className="live-resize" onPointerDown={resize} title={t('Drag to resize')} />}
    <header className="live-header">
      <div className="live-mini-tabs" role="tablist" aria-label={t('Live screens')}>{sources.length ? sources.map((source, index) => <button key={sourceKey(source)} type="button" role="tab" aria-selected={index === Math.min(current, sources.length - 1)} onClick={() => setCurrent(index)}>{sourceTitle(source)}</button>) : <span><Icon name="screens" size={15} /><strong>{t('Live screens')}</strong></span>}</div>
      <div className="live-header-actions">
        <button className="desk-icon" onClick={() => { setPicking(value => !value); void refresh() }} title={t('Add screen')} aria-label={t('Add screen')}><Icon name="plus" size={15} /></button>
        {!side && <button className="desk-icon" onClick={() => setMini(false)} title={t('Expand')} aria-label={t('Expand')}><Icon name="external" size={15} /></button>}
        <button className="desk-icon" onClick={() => toggleLiveScreens(false)} title={t('Close')} aria-label={t('Close')}><Icon name="close" size={15} /></button>
      </div>
    </header>
    {missingNote}
    {picking && <SourcePicker inventory={inventory} active={active} onRefresh={() => void refresh()} onPick={source => { bringUp(source); setPicking(false) }} />}
    {sources.length === 0 ? <div className="live-empty"><Icon name="screens" size={30} /><p>{t('Add Unity, Blender or an Android emulator.')}</p><button className="desk-primary" onClick={() => { setPicking(true); void refresh() }}>{t('Add screen')}</button></div>
      : <div className="live-grid count-1">{shown.map(source => <ScreenTile key={sourceKey(source)} source={source} fps={shownFps} onClose={() => close(source)} />)}</div>}
  </div>
  return <div className="live-screens">
    <header className="live-header">
      <span><Icon name="screens" size={18} /><strong>{t('Live screens')}</strong></span>
      <LaunchBar inventory={inventory} onLaunched={() => void refresh()} />
      <div className="live-header-actions">
        {heavy && <small className="live-heavy" title={t('Light mode: Unity or Blender is open, so window capture runs at {n} fps.', { n: HEAVY_FPS })}>{t('Unity/Blender open: {n} fps', { n: HEAVY_FPS })}</small>}
        <label title={t('Frames per second for window capture')}><select value={fps} onChange={event => setFps(Number(event.target.value))}>{[5, 8, 12, 20, 30].map(value => <option key={value} value={value}>{value} fps</option>)}</select></label>
        <PerfButton streaming={sources.flatMap(source => source.kind === 'android' ? [source.serial] : [])} />
        <button className={`desk-secondary ${picking ? 'active' : ''}`} onClick={() => { setPicking(value => !value); void refresh() }}><Icon name="plus" size={14} />{t('Add screen')}</button>
        <button className="desk-icon" onClick={() => setMini(true)} title={t('Make small')} aria-label={t('Make small')}><Icon name="down" size={17} /></button>
        <button className="desk-icon" onClick={() => toggleLiveScreens(false)} title={t('Close')}><Icon name="close" size={17} /></button>
      </div>
    </header>
    {missingNote}
    {picking && <SourcePicker inventory={inventory} active={active} onRefresh={() => void refresh()} onPick={source => { setSources(current => [...current, source].slice(-4)); setPicking(false) }} />}
    {sources.length === 0 ? <div className="live-empty"><Icon name="screens" size={44} /><h2>{t('See your tools next to your chats')}</h2><p>{t('Add Unity, Blender or an Android emulator. Emulators are interactive: click to tap, drag to swipe, right-click for Back. "Show to AI" saves the current frame and adds it to the selected chat.')}</p><button className="desk-primary" onClick={() => { setPicking(true); void refresh() }}>{t('Add screen')}</button></div>
      : <div className={`live-grid count-${sources.length}`}>{sources.map(source => <ScreenTile key={sourceKey(source)} source={source} fps={shownFps} onClose={() => setSources(current => current.filter(item => sourceKey(item) !== sourceKey(source)))} />)}</div>}
  </div>
}
