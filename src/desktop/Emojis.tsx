import { PRODUCT_NAME } from '@/lib/product'
import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n'
import type { ServiceEvent } from './types'
import { api, authHeaders, onServiceEvent, pickFolder, reportError } from './client'
import { Icon } from './Icons'
import { EmojiArt } from './EmojiIcon'
import type { EmojiColor, EmojiPicture } from './emojiSet'
import { emojiHash } from './emojiRoute'
import './prototypes.css'
import './emojis.css'

// Emojiler (knowledge/kart-tasarim-dili.md): the emoji sets as compact buttons (#/emojiler), then
// one set's emojis as a grid (#/emojiler/<set>). The chat shows the active set's pictures in place
// of ordinary emojis; the sets live in workspace/emoji (desktop/service/emoji.mjs).

interface SetSummary { id: string; name: string; description: string; count: number; active: boolean; cover: { emoji: string; url: string; color: EmojiColor | null } | null }
interface SetList { folder: string; active: string | null; sets: SetSummary[] }
interface EmojiEntry { emoji: string; file: string; url: string; color: EmojiColor | null; canReset: boolean }
interface SetDetail { id: string; name: string; description: string; active: boolean; folder: string; emojis: EmojiEntry[] }

const COLORS: Array<{ value: EmojiColor | ''; label: string }> = [
  { value: '', label: 'Its own colours' }, { value: 'accent', label: 'Accent' }, { value: 'accent2', label: 'Support' }, { value: 'green', label: 'Green' },
  { value: 'amber', label: 'Amber' }, { value: 'blue', label: 'Blue' }, { value: 'red', label: 'Red' }, { value: 'text', label: 'Text colour' },
]
const ACCENT = '#f5b54a'
const PICTURES = '.svg,.png,.webp'
const message = (value: unknown) => value instanceof Error ? value.message : String(value)
const art = (entry: { url: string; color: EmojiColor | null }): EmojiPicture => ({ url: entry.url, color: entry.color })

async function post<T>(path: string, file: Blob, name: string): Promise<T> {
  const response = await fetch(`/api${path}`, { method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(name) }, body: file })
  const value = await response.json()
  if (!response.ok) throw new Error(value.error || t('Request failed ({status})', { status: response.status }))
  return value as T
}
const uploadPicture = (set: string, emoji: string, file: File, color: string) => post<SetDetail>(`/emoji/sets/${encodeURIComponent(set)}/image?emoji=${encodeURIComponent(emoji)}&color=${encodeURIComponent(color)}`, file, file.name)
const importZip = (file: File) => post<{ id: string; count: number; skipped: number }>('/emoji/import/zip', file, file.name)

/** Loads something from the service and again whenever a set changes. */
function useEmojiData<T>(path: string) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => api<T>(path).then(value => { setData(value); setError(null) }, value => setError(message(value))), [path])
  useEffect(() => {
    void load()
    let timer = 0
    const off = onServiceEvent((event: ServiceEvent) => { if (event.type === 'emoji') { clearTimeout(timer); timer = window.setTimeout(() => void load(), 200) } })
    return () => { off(); clearTimeout(timer) }
  }, [load])
  return { data, error, reload: load }
}

function useFlash() {
  const [flash, setFlash] = useState('')
  useEffect(() => { if (!flash) return; const timer = window.setTimeout(() => setFlash(''), 4000); return () => window.clearTimeout(timer) }, [flash])
  return [flash, setFlash] as const
}

export default function EmojisScreen({ set }: { set: string }) {
  useEffect(() => { document.title = `${PRODUCT_NAME} — ${t('Emojis')}`; return () => { document.title = PRODUCT_NAME } }, [])
  return set ? <SetPage key={set} id={set} /> : <SetListPage />
}

function SetListPage() {
  const { data, error, reload } = useEmojiData<SetList>('/emoji')
  const [dialog, setDialog] = useState<'new' | 'ask' | 'pack' | null>(null)
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [flash, setFlash] = useFlash()
  const zipInput = useRef<HTMLInputElement>(null)
  const active = data?.sets.find(item => item.active)

  async function imported(work: Promise<{ id: string; count: number; skipped: number }>) {
    setBusy(true); setDialog(null)
    try {
      const result = await work
      setFlash(result.skipped ? t('Added {count} emojis; {skipped} pictures were not recognised.', { count: result.count, skipped: result.skipped }) : t('Added {count} emojis.', { count: result.count }))
      window.location.hash = emojiHash(result.id)
    } catch (value) { reportError(value) } finally { setBusy(false) }
  }
  const fromFolder = () => pickFolder().then(folder => { if (folder) void imported(api('/emoji/import/folder', { folder })) }).catch(reportError)
  const fromZip = (file: File) => { void imported(importZip(file)) }
  const choose = (id: string | null) => api<SetList>('/emoji/active', { id }).then(() => reload()).catch(reportError)

  return <div className={`pt-screen pt-list em-screen${dragging ? ' em-dragging' : ''}`} onDragOver={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true) } }} onDragLeave={event => { if (event.currentTarget === event.target) setDragging(false) }}
    onDrop={event => { event.preventDefault(); setDragging(false); const file = [...event.dataTransfer.files].find(item => /\.zip$/i.test(item.name)); if (file) fromZip(file); else setFlash(t('Drop a ZIP emoji pack here.')) }}>
    <div className="pt-list-inner">
      <header className="pt-hero">
        <h1><span className="pt-hero-icon em-hero-icon" aria-hidden="true">{active?.cover ? <EmojiArt picture={art(active.cover)} className="em-art" /> : '🙂'}</span>{t('Emojis')}</h1>
        <p>{t('The AI writes ordinary emojis; chats show them with the pictures of the active set. No extra tokens are spent and terminals keep the normal emojis. Open a set to change an emoji, add a new one or remove one; an emoji without a picture shows as itself.')}</p>
        {data && <div className="em-head-row">
          <span className="em-summary">{t('{count} sets', { count: data.sets.length })} · {active ? t('Active: {name}', { name: active.name }) : t('Normal emojis')}</span>
          <button type="button" className="pt-tool" onClick={() => setDialog('ask')}><Icon name="chats" size={14} />{t('Ask in a chat')}</button>
          <button type="button" className="pt-tool" onClick={() => setDialog('pack')} disabled={busy}><Icon name="download" size={14} />{t('Add a pack')}</button>
          <button type="button" className="pt-tool" onClick={() => setDialog('new')}><Icon name="plus" size={14} />{t('New set')}</button>
          {active && <button type="button" className="pt-tool" onClick={() => void choose(null)} title={t('Chats show ordinary emojis until you choose a set again.')}>{t('Use normal emojis')}</button>}
          <button type="button" className="pt-tool" onClick={() => api('/reveal', { path: data.folder }).catch(reportError)} title={data.folder}><Icon name="folder" size={14} />{t('Show the folder')}</button>
        </div>}
      </header>
      {error && <p className="pt-note bad">{error}</p>}
      {data && <div className="pt-tiles">{data.sets.map(item => <a key={item.id} className={`pt-tile em-tile${item.active ? ' on' : ''}`} href={emojiHash(item.id)} style={{ '--c': ACCENT } as CSSProperties} title={item.description || item.name}>
        <span className="pt-tile-art em-tile-art" aria-hidden="true">{item.cover ? <EmojiArt picture={art(item.cover)} className="em-art" /> : '🙂'}</span>
        <span className="pt-tile-body"><strong>{item.name}</strong><span>{t('{count} emojis', { count: item.count })}{item.active && <> · <b className="em-on">● {t('Active')}</b></>}</span></span>
        <span className="pt-tile-go" aria-hidden="true">›</span>
      </a>)}</div>}
      <PackHelp />
    </div>
    <input ref={zipInput} type="file" accept=".zip" hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) fromZip(file) }} />
    {dialog === 'new' && <NewSetDialog close={() => setDialog(null)} />}
    {dialog === 'ask' && <AskDialog close={() => setDialog(null)} set={active?.id ?? null} setName={active?.name ?? null} />}
    {dialog === 'pack' && <Dialog title={t('Add an emoji pack')} close={() => setDialog(null)}>
      <p className="pt-dialog-lead">{t('A pack becomes a new set. Choose a folder of pictures or a ZIP file; you can also drop a ZIP onto this screen.')}</p>
      <PackHelp open />
      <div className="em-actions"><button type="button" className="desk-primary" onClick={() => void fromFolder()}><Icon name="folder" size={16} />{t('Choose a folder…')}</button><button type="button" className="desk-secondary" onClick={() => zipInput.current?.click()}>{t('Choose a ZIP…')}</button></div>
    </Dialog>}
    {(flash || busy) && <div className="pt-flash" role="status">{busy ? t('Adding the pack…') : flash}</div>}
  </div>
}

/** The pack format, in plain words. */
function PackHelp({ open = false }: { open?: boolean }) {
  return <details className="em-help" open={open}>
    <summary>{t('How is a pack made?')}</summary>
    <ul>
      <li>{t('One picture per emoji: SVG, PNG or WebP, up to 1 MB each.')}</li>
      <li>{t('Name each picture after its emoji, like 📌.svg, or its code, like 1f4cc.svg. Packs such as Twemoji, OpenMoji and Noto already name their files this way.')}</li>
      <li>{t('Optional: a set.json file sets the name and which picture goes with which emoji: {"name": "My set", "emojis": {"📌": "pin.svg"}}.')}</li>
      <li>{t('Pictures with other names are skipped.')}</li>
    </ul>
  </details>
}

function Dialog({ title, close, children, onSubmit }: { title: string; close: () => void; children: ReactNode; onSubmit?: (event: FormEvent) => void }) {
  useEffect(() => { const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); close() } }; window.addEventListener('keydown', onKey, true); return () => window.removeEventListener('keydown', onKey, true) }, [close])
  const heading = <div className="desk-dialog-heading"><div><h2>{title}</h2></div><button type="button" className="desk-icon" onClick={close} aria-label={t('Close')}><Icon name="close" /></button></div>
  return createPortal(<div className="desk-scrim" onClick={close}>{onSubmit
    ? <form className="desk-dialog pt-dialog em-dialog" onClick={event => event.stopPropagation()} onSubmit={onSubmit}>{heading}{children}</form>
    : <div className="desk-dialog pt-dialog em-dialog" role="dialog" aria-label={title} onClick={event => event.stopPropagation()}>{heading}{children}</div>}</div>, document.body)
}

function NewSetDialog({ close }: { close: () => void }) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const save = async (event: FormEvent) => {
    event.preventDefault()
    try { const set = await api<SetDetail>('/emoji/sets', { name }); close(); window.location.hash = emojiHash(set.id) } catch (value) { setError(message(value)) }
  }
  return <Dialog title={t('New set')} close={close} onSubmit={save}>
    <p className="pt-dialog-lead">{t('An empty set. Add emojis to it one by one, or ask a chat to draw them.')}</p>
    <label className="desk-field">{t('Name')}<input autoFocus value={name} onChange={event => setName(event.target.value)} maxLength={60} required placeholder={t('e.g. Pixel set')} /></label>
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
    <button className="desk-primary" disabled={!name.trim()}>{t('Create set')}<Icon name="arrow" size={16} /></button>
  </Dialog>
}

/** Opens a chat that draws the emoji with the emoji-olustur skill and saves it into the set. */
function AskDialog({ close, set, setName, emoji }: { close: () => void; set: string | null; setName: string | null; emoji?: string }) {
  const [text, setText] = useState(emoji ? t('Draw the {emoji} emoji again: ', { emoji }) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ask = async (agent: 'claude' | 'codex') => {
    setBusy(true); setError(null)
    try { await api('/emoji/ask', { text, agent, set }); close() } catch (value) { setError(message(value)); setBusy(false) }
  }
  return <Dialog title={t('Ask in a chat')} close={close} onSubmit={event => { event.preventDefault(); void ask('claude') }}>
    <p className="pt-dialog-lead">{setName ? t('A new chat draws the emoji in the style of the set and saves it into "{name}". It is drawn in code, so no paid image generation is used.', { name: setName }) : t('A new chat draws the emoji and saves it into the active set. It is drawn in code, so no paid image generation is used.')}</p>
    <label className="desk-field">{t('Which emoji do you want?')}<textarea autoFocus rows={3} value={text} onChange={event => setText(event.target.value)} maxLength={400} required placeholder={t('e.g. a shield for "security", or: make the 🚀 rounder')} /></label>
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
    <div className="em-actions"><button className="desk-primary" disabled={busy || !text.trim()}>{t('Ask Claude')}</button><button type="button" className="desk-secondary" disabled={busy || !text.trim()} onClick={() => void ask('codex')}>{t('Ask Codex')}</button></div>
  </Dialog>
}

function SetPage({ id }: { id: string }) {
  const { data, error } = useEmojiData<SetDetail>(`/emoji/sets/${encodeURIComponent(id)}`)
  const [open, setOpen] = useState<string | null>(null)
  const [dialog, setDialog] = useState<'add' | 'ask' | null>(null)
  const [askFor, setAskFor] = useState<string | undefined>()
  const [armed, setArmed] = useState(false)
  const [flash, setFlash] = useFlash()

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || open || dialog || document.querySelector('.desk-scrim')) return
      const target = event.target as HTMLElement | null
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
      window.location.hash = emojiHash()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, dialog])

  const makeActive = () => api('/emoji/active', { id }).then(() => setFlash(t('Chats now use this set.'))).catch(reportError)
  const removeSet = () => { if (!armed) { setArmed(true); return } api('/emoji/sets/' + encodeURIComponent(id) + '/delete', {}).then(() => { window.location.hash = emojiHash() }).catch(reportError) }
  const entry = data?.emojis.find(item => item.emoji === open) ?? null

  return <div className="pt-screen pt-list em-screen">
    <div className="pt-list-inner">
      <nav className="pt-crumbs">
        <a className="pt-back" href={emojiHash()} title={`${t('Back')} (Esc)`} aria-label={t('Back')}><Icon name="back" size={16} /></a>
        <a href={emojiHash()}>{t('Emojis')}</a><span aria-hidden="true">›</span><span>{data?.name ?? id}</span>
      </nav>
      {error && <p className="pt-note bad">{error}</p>}
      {data && <>
        <header className="em-set-head">
          <div className="em-set-text"><h1>{data.name}</h1><p>{t('{count} emojis', { count: data.emojis.length })}{data.active && <> · <b className="em-on">● {t('Active')}</b></>}{data.description && <> · {data.description}</>}</p></div>
          <div className="pt-tools">
            {!data.active && <button type="button" className="pt-tool em-use" onClick={() => void makeActive()}>{t('Use in chats')}</button>}
            <button type="button" className="pt-tool" onClick={() => setDialog('add')}><Icon name="plus" size={14} />{t('Add an emoji')}</button>
            <button type="button" className="pt-tool" onClick={() => { setAskFor(undefined); setDialog('ask') }}><Icon name="chats" size={14} />{t('Ask in a chat')}</button>
            <button type="button" className="pt-tool" onClick={() => api('/reveal', { path: data.folder }).catch(reportError)} title={data.folder}><Icon name="folder" size={14} />{t('Show the folder')}</button>
            {id !== 'atolye' && <button type="button" className={`pt-tool em-delete${armed ? ' armed' : ''}`} onClick={removeSet} onBlur={() => setArmed(false)}><Icon name="trash" size={14} />{armed ? t('Click again to delete') : t('Delete set')}</button>}
          </div>
        </header>
        {data.emojis.length
          ? <div className="em-grid">{data.emojis.map(item => <button key={item.emoji} type="button" className="em-cell" onClick={() => setOpen(item.emoji)} title={t('Change {emoji}', { emoji: item.emoji })}>
            <span className="em-cell-art"><EmojiArt picture={art(item)} className="em-art" /></span>
            <span className="em-cell-name"><span className="em-cell-emoji">{item.emoji}</span>{item.canReset && <i title={t('Changed')}>●</i>}</span>
          </button>)}</div>
          : <p className="pt-note">{t('This set has no emojis yet. Add one, or ask a chat to draw it.')}</p>}
      </>}
    </div>
    {entry && data && <EmojiDialog set={data} entry={entry} close={() => setOpen(null)} onAsk={() => { setAskFor(entry.emoji); setOpen(null); setDialog('ask') }} onDone={setFlash} />}
    {dialog === 'add' && data && <AddDialog set={data} close={() => setDialog(null)} onDone={setFlash} />}
    {dialog === 'ask' && data && <AskDialog close={() => setDialog(null)} set={data.id} setName={data.name} emoji={askFor} />}
    {flash && <div className="pt-flash" role="status">{flash}</div>}
  </div>
}

function ColorChoice({ value, onChange }: { value: EmojiColor | ''; onChange: (value: EmojiColor | '') => void }) {
  return <div className="desk-field">{t('Colour')}<div className="em-colors" role="radiogroup" aria-label={t('Colour')}>{COLORS.map(item => <button key={item.value || 'own'} type="button" role="radio" aria-checked={value === item.value} className={value === item.value ? 'on' : ''} title={t(item.label)} onClick={() => onChange(item.value)}>
    <i style={item.value ? { background: `var(--${item.value}, var(--accent))` } : undefined} className={item.value ? '' : 'own'} />{t(item.label)}
  </button>)}</div><small className="em-hint">{t('A colour paints a one-colour picture with the theme colour, so it suits light and dark themes. Choose "Its own colours" for multi-coloured pictures.')}</small></div>
}

/** One emoji: preview on dark and light, change its picture or colour, reset or remove it. */
function EmojiDialog({ set, entry, close, onAsk, onDone }: { set: SetDetail; entry: EmojiEntry; close: () => void; onAsk: () => void; onDone: (text: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [armed, setArmed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const run = async (work: Promise<unknown>, done: string, closing = false) => {
    setBusy(true); setError(null)
    try { await work; onDone(done); if (closing) close() } catch (value) { setError(message(value)) } finally { setBusy(false) }
  }
  const action = (body: Record<string, unknown>) => api(`/emoji/sets/${encodeURIComponent(set.id)}/entry`, { emoji: entry.emoji, ...body })
  return <Dialog title={t('{emoji} in {name}', { emoji: entry.emoji, name: set.name })} close={close}>
    <div className="em-preview">
      <div className="em-preview-dark"><EmojiArt picture={art(entry)} className="em-art" /><span>{t('Done')} <EmojiArt picture={art(entry)} className="em-inline" /> {t('in a chat')}</span></div>
      <div className="em-preview-light"><EmojiArt picture={art(entry)} className="em-art" /><span>{t('Done')} <EmojiArt picture={art(entry)} className="em-inline" /> {t('in a chat')}</span></div>
      <div className="em-preview-plain"><span className="em-plain">{entry.emoji}</span><small>{t('Normal emoji')}</small></div>
    </div>
    <ColorChoice value={entry.color ?? ''} onChange={color => void run(action({ action: 'color', color }), t('Colour changed.'))} />
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
    <div className="em-actions">
      <button type="button" className="desk-primary" disabled={busy} onClick={() => fileInput.current?.click()}><Icon name="download" size={16} />{t('Replace the picture…')}</button>
      <button type="button" className="desk-secondary" disabled={busy} onClick={onAsk}>{t('Ask in a chat')}</button>
      {entry.canReset && <button type="button" className="desk-secondary" disabled={busy} onClick={() => void run(action({ action: 'reset' }), t('Back to the original picture.'))}>{t('Reset to original')}</button>}
      <button type="button" className={`desk-secondary em-remove${armed ? ' armed' : ''}`} disabled={busy} onBlur={() => setArmed(false)} onClick={() => { if (!armed) { setArmed(true); return } void run(action({ action: 'remove' }), t('{emoji} shows as a normal emoji again.', { emoji: entry.emoji }), true) }}>{armed ? t('Click again to remove') : t('Remove')}</button>
    </div>
    <small className="em-hint">{t('File: {file}', { file: entry.file })}</small>
    <input ref={fileInput} type="file" accept={PICTURES} hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void run(uploadPicture(set.id, entry.emoji, file, entry.color ?? ''), t('Picture changed.')) }} />
  </Dialog>
}

function AddDialog({ set, close, onDone }: { set: SetDetail; close: () => void; onDone: (text: string) => void }) {
  const [emoji, setEmoji] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [color, setColor] = useState<EmojiColor | ''>('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const exists = set.emojis.some(item => item.emoji === emoji.trim().replace(/️/g, ''))
  const save = async (event: FormEvent) => {
    event.preventDefault(); if (!file) return
    setBusy(true); setError(null)
    try { await uploadPicture(set.id, emoji.trim(), file, color); onDone(t('{emoji} added.', { emoji: emoji.trim() })); close() } catch (value) { setError(message(value)); setBusy(false) }
  }
  return <Dialog title={t('Add an emoji')} close={close} onSubmit={save}>
    <p className="pt-dialog-lead">{t('Type or paste the emoji and choose its picture. Wherever the AI writes this emoji, chats show your picture.')}</p>
    <label className="desk-field">{t('The emoji')}<input className="em-emoji-input" autoFocus value={emoji} onChange={event => setEmoji(event.target.value)} maxLength={16} required placeholder="🛡️" /></label>
    {exists && <small className="em-hint">{t('This set already has {emoji}; its picture will be replaced (you can reset it later).', { emoji: emoji.trim() })}</small>}
    <label className="desk-field">{t('Picture (SVG, PNG or WebP)')}<input type="file" accept={PICTURES} required onChange={event => setFile(event.target.files?.[0] ?? null)} /></label>
    <ColorChoice value={color} onChange={setColor} />
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
    <button className="desk-primary" disabled={busy || !emoji.trim() || !file}>{t('Add')}<Icon name="arrow" size={16} /></button>
  </Dialog>
}
