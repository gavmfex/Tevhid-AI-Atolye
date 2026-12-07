import { PRODUCT_NAME } from '@/lib/product'
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { t } from '../i18n'
import type { ServiceEvent } from './types'
import { api, onServiceEvent, phoneScreenshot, reportError, type PhoneDevice } from './client'
import { dragFiles, openFileMenu, sendToChat } from './sendToChat'
import { addToChat, lastChat } from './snapTarget'
import { Icon } from './Icons'
import { Viewer } from './Screenshots'
import { dayLabel, dayOf, sizeText, timeOf, useShots } from './screenshotParts'
import './prototypes.css'
import './screenshots.css'

// Telefon Ekranı (#/telefon, 2026-11-25): the USB-connected Android phone's state, "take a screenshot", the
// shortcut that drops one into the last used chat, and the phone screenshots day by day. The files are the
// Screenshots screen's own (inbox/attachments/<day>/Telefon-….png), so they also appear there as "Phone".

interface Device { serial: string; state: string; model: string; emulator: boolean }
interface Hotkey { keys: string; available: boolean; registered: boolean }
interface Status { adb: boolean; devices: Device[]; error?: string; hotkey: Hotkey }
const GREEN = '#22c55e'
const STATE_TEXT: Record<string, string> = { device: 'Ready', unauthorized: 'Waiting for permission on the phone', offline: 'Not answering', booting: 'Starting' }

/** "Ctrl+Alt+P" from a key press; null while only modifiers are held or the key is not a letter, digit or F key. */
function comboOf(event: KeyboardEvent) {
  const key = /^Key[A-Z]$/.test(event.code) ? event.code.slice(3) : /^Digit\d$/.test(event.code) ? event.code.slice(5) : /^F([1-9]|1\d|2[0-4])$/.test(event.key) ? event.key : null
  if (!key || !(event.ctrlKey || event.altKey)) return null
  return [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Win', key].filter(Boolean).join('+')
}

/** The PNG on the clipboard; the promise keeps the click's permission while the picture loads. */
async function copyImage(url: string) {
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) throw new Error(t('Could not copy'))
  const png = fetch(url).then(response => { if (!response.ok) throw new Error(t('Could not copy')); return response.blob() })
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
}

export default function PhoneScreen() {
  useEffect(() => { document.title = `${PRODUCT_NAME} — ${t('Phone screen')}`; return () => { document.title = PRODUCT_NAME } }, [])
  const shots = useShots()
  const [status, setStatus] = useState<Status | null>(null)
  const [busy, setBusy] = useState(false)
  const [choose, setChoose] = useState<PhoneDevice[]>([])
  const [flash, setFlash] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  useEffect(() => { if (!flash) return; const timer = window.setTimeout(() => setFlash(''), 4000); return () => window.clearTimeout(timer) }, [flash])

  const load = useCallback(() => api<Status>('/phone').then(setStatus, reportError), [])
  // The phone may be plugged in or out at any time; adb answers this in a moment.
  useEffect(() => {
    void load()
    const timer = window.setInterval(() => { if (!document.hidden) void load() }, 4000)
    const off = onServiceEvent((event: ServiceEvent) => { if (event.type === 'phone-hotkey') void load() })
    return () => { window.clearInterval(timer); off() }
  }, [load])

  const take = async (serial?: string) => {
    if (busy) return
    setBusy(true); setChoose([])
    try {
      const saved = await phoneScreenshot(serial)
      if ('choose' in saved) { setChoose(saved.choose); return }
      setFlash(t('Saved: {name}', { name: saved.name }))
      await shots.reload()
    } catch (error) { reportError(error) } finally { setBusy(false) }
  }

  const items = useMemo(() => (shots.data?.items ?? []).filter(item => item.kind === 'phone'), [shots.data])
  const days = useMemo(() => {
    const found = new Map<string, typeof items>()
    for (const item of items) { const key = dayOf(item.modifiedAt); if (!found.has(key)) found.set(key, []); found.get(key)!.push(item) }
    return [...found.entries()]
  }, [items])
  const ready = status?.devices.filter(device => device.state === 'device') ?? []
  const toLast = async (path: string) => {
    const id = lastChat()
    if (!id) { sendToChat([path]); return }
    try { await addToChat(id, [path]); setFlash(t('Added to the last chat. Send it from the chat.')) } catch (error) { reportError(error) }
  }
  const copy = (url: string) => copyImage(url).then(() => setFlash(t('Image copied')), reportError)

  return <div className="pt-screen pt-list ss-screen ph-screen">
    <div className="pt-list-inner">
      <header className="pt-hero">
        <h1><span className="pt-hero-icon ph-hero-icon" aria-hidden="true"><Icon name="phone-shot" size={28} /></span>{t('Phone screen')}</h1>
        <p>{t('Screenshots of the phone connected with a USB cable: take one here, with the shortcut or with the phone button next to the message box of a chat. Each is saved with the other screenshots of the Workshop and can go to a chat.')}</p>
      </header>

      <section className="ph-panel" aria-label={t('Phone')}>
        <div className="ph-devices">
          {!status ? <span className="ph-dim">{t('Looking for the phone…')}</span>
            : !status.adb ? <span className="ph-warn">{t('adb was not found. Install Android SDK platform-tools.')}</span>
            : status.devices.length ? status.devices.map(device => <span key={device.serial} className={`ph-device${device.state === 'device' ? ' on' : ''}`} title={device.serial}>
              <i aria-hidden="true" /><strong>{device.model}</strong><small>{device.emulator ? t('Emulator') : t('Phone')} · {t(STATE_TEXT[device.state] || device.state)}</small>
            </span>)
            : <span className="ph-warn">{t('No phone connected. Plug it in with USB debugging turned on.')}</span>}
        </div>
        <div className="ph-actions">
          <button type="button" className="pt-tool ph-take" disabled={busy || !ready.length} onClick={() => void take()} title={t('Take a screenshot from the phone')}>
            <Icon name="camera" size={15} />{busy ? t('Taking…') : t('Take a screenshot')}
          </button>
          {choose.length > 0 && <div className="ph-choose" role="group" aria-label={t('Which phone?')}>
            <span>{t('Which phone?')}</span>
            {choose.map(phone => <button key={phone.serial} type="button" className="pt-tool" onClick={() => void take(phone.serial)}>{phone.model}</button>)}
          </div>}
        </div>
        {status && <HotkeyRow hotkey={status.hotkey} changed={load} />}
      </section>

      {shots.error && <p className="pt-note bad">{shots.error}</p>}
      {shots.data && (days.length ? days.map(([day, list]) => <section key={day} className="ph-day">
        <h2>{dayLabel(day)} <small>{t('{count} files', { count: list.length })}</small></h2>
        <div className="ss-grid">{list.map(item => <figure key={item.path} className="ss-shot ph-shot" style={{ '--c': GREEN } as CSSProperties} draggable onDragStart={event => dragFiles(event, [item.path])} onContextMenu={event => openFileMenu(event, [item.path])}>
          <button type="button" className="ss-thumb" onClick={() => setOpen(item.path)} title={t('Enlarge')}><img src={item.url} alt={item.name} loading="lazy" draggable={false} /></button>
          <figcaption><span>{timeOf(item.modifiedAt)}</span><small>{sizeText(item.size)}</small></figcaption>
          <div className="ph-shot-actions">
            <button type="button" className="pt-tool" onClick={() => void toLast(item.path)} title={t('Add to the chat you last wrote in')}><Icon name="chats" size={13} />{t('To the last chat')}</button>
            <button type="button" className="pt-icon" onClick={() => sendToChat([item.path])} title={t('Send to a chat…')} aria-label={t('Send to a chat…')}><Icon name="external" size={14} /></button>
            <button type="button" className="pt-icon" onClick={() => void copy(item.url)} title={t('Copy image')} aria-label={t('Copy image')}><Icon name="clipboard" size={14} /></button>
          </div>
        </figure>)}</div>
      </section>) : <p className="pt-note">{t('No phone screenshots yet.')}</p>)}
    </div>
    {open && <Viewer items={items} path={open} setPath={setOpen} onDeleted={setFlash} onSent={setFlash} reload={shots.reload} />}
    {flash && <div className="pt-flash" role="status">{flash}</div>}
  </div>
}

/** The shortcut: shown, changed by pressing a new combination, or turned off. It works while the Workshop runs,
 * also when another program is in front (the screen-keys helper registers it with Windows). */
function HotkeyRow({ hotkey, changed }: { hotkey: Hotkey; changed: () => void }) {
  const [recording, setRecording] = useState(false)
  const save = useCallback((keys: string) => { api('/settings', { phoneHotkey: keys }).then(() => changed(), reportError) }, [changed])
  useEffect(() => {
    if (!recording) return
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault(); event.stopPropagation()
      if (event.key === 'Escape') { setRecording(false); return }
      const combo = comboOf(event)
      if (combo) { setRecording(false); save(combo) }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [recording, save])
  const note = !hotkey.keys ? t('The shortcut is off.')
    : !hotkey.available ? t('The shortcut works in the Windows desktop app.')
    : hotkey.registered ? t('Works while the Workshop is open, also when another program is in front: the picture goes into the chat you last wrote in.')
    : t('Another program is using this combination; choose another one.')
  return <div className="ph-hotkey">
    <span className="ph-hotkey-label"><Icon name="keyboard" size={14} />{t('Shortcut')}</span>
    <kbd className={recording ? 'rec' : ''}>{recording ? t('Press the new keys…') : hotkey.keys || t('Off')}</kbd>
    <button type="button" className="pt-tool" onClick={() => setRecording(value => !value)}>{recording ? t('Cancel') : t('Change')}</button>
    {hotkey.keys ? <button type="button" className="pt-tool" onClick={() => save('')}>{t('Turn off')}</button>
      : <button type="button" className="pt-tool" onClick={() => save('Ctrl+Alt+P')}>{t('Turn on')} (Ctrl+Alt+P)</button>}
    <small className={hotkey.keys && hotkey.available && !hotkey.registered ? 'ph-warn' : 'ph-dim'}>{note}</small>
  </div>
}
