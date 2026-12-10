import { useCallback, useEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import { Icon } from './Icons'
import { api, onServiceEvent, windowLabel } from './client'

type Tab = { id: string; url: string; title: string; loading: boolean }
type Approval = { id: string; origin: string; target?: string; kind: 'site' | 'click' | 'manual'; host?: string; domain?: string; subdomainChoice?: boolean; expires?: string }
type TrustedSite = { host: string; subdomains: boolean; added?: string }
type BrowserState = { available: boolean; tabs: Tab[]; approvals: Approval[] }
const empty: BrowserState = { available: false, tabs: [], approvals: [] }
const endpoint = (id: string) => '/browser/chats/' + encodeURIComponent(id)
const post = <T,>(id: string, data: Record<string, unknown>) => api<T>(endpoint(id), { ...data, window: windowLabel })
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)

export function useChatBrowser(id: string) {
  const [state, setState] = useState(empty)
  const refresh = useCallback(() => api<BrowserState>(endpoint(id)).then(setState), [id])
  useEffect(() => {
    let live = true
    let generation = 0
    const update = () => {
      const version = ++generation
      void api<BrowserState>(endpoint(id)).then(value => {
        if (live && version === generation) setState(value)
      }).catch(() => {})
    }
    const unlisten = onServiceEvent(event => { if (event.type === 'browser-changed' && event.id === id) update() })
    update()
    return () => { live = false; unlisten() }
  }, [id])
  return { state, refresh }
}

const clock = (value?: string) => value ? new Date(value).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : ''

function SiteApproval({ item, answer, open }: { item: Approval; answer: (id: string, allow: boolean | 'once' | 'always', subdomains?: boolean) => void; open: () => void }) {
  const [wide, setWide] = useState(false)
  return <div className="browser-approval site-approval">
    <strong>{item.host || item.origin}</strong>
    <span>{t('Allow the agent to use this site?')}</span>
    {item.expires && <span className="browser-approval-wait">{t('Waits until {time}; you can also answer on the phone.', { time: clock(item.expires) })}</span>}
    {item.subdomainChoice && item.domain && <label className="browser-approval-wide"><input type="checkbox" checked={wide} onChange={event => setWide(event.target.checked)} />{t('With “Always”, trust every {domain} subdomain too', { domain: item.domain })}</label>}
    <div><button className="desk-secondary" onClick={open}>{t('Browser')}</button>
      <button className="desk-secondary" onClick={() => answer(item.id, false)}>{t('Deny')}</button>
      <button className="desk-secondary" onClick={() => answer(item.id, 'once')}>{t('Allow once')}</button>
      <button className="desk-primary" onClick={() => answer(item.id, 'always', wide)}>{t('Always allow')}</button></div>
  </div>
}

export function BrowserApprovals({ chat, approvals, open }: { chat: string; approvals: Approval[]; open: () => void }) {
  const [error, setError] = useState('')
  const answer = (id: string, allow: boolean | 'once' | 'always', subdomains = false) => {
    setError('')
    void post(chat, { op: 'approve', id, allow, subdomains }).catch(value => setError(errorText(value)))
  }
  if (!approvals.length) return null
  return <section className="agent-pinned-ask browser-approvals" aria-label={t('Browser permissions')}>
    {approvals.map(item => item.kind === 'site' ? <SiteApproval key={item.id} item={item} answer={answer} open={open} /> : <div key={item.id} className="browser-approval">
      <strong>{item.origin}</strong>
      {item.target && <span>{item.target}</span>}
      <span>{t(item.kind === 'click' ? 'Allow the agent to click this page control?' : 'Complete this action yourself in the browser.')}</span>
      <div><button className="desk-secondary" onClick={open}>{t('Browser')}</button>
        <button className="desk-secondary" onClick={() => answer(item.id, false)}>{t('Deny')}</button>
        <button className="desk-primary" onClick={() => answer(item.id, true)}>{t(item.kind === 'manual' ? 'I completed it' : 'Allow')}</button></div>
    </div>)}
    {error && <p role="alert">{error}</p>}
  </section>
}

function useBrowserBounds(chat: string, tab: string, body: React.RefObject<HTMLDivElement | null>) {
  const [fallback, setFallback] = useState(false)
  const [failure, setFailure] = useState('')
  useEffect(() => {
    if (!tab) return
    let disposed = false
    let last = ''
    let sending = false
    let next: { bounds: { x: number; y: number; width: number; height: number } | null } | null = null
    const lease = crypto.randomUUID()
    const send = async () => {
      if (sending || !next || disposed) return
      sending = true
      const value = next
      next = null
      try {
        const result = await post<{ fallback?: boolean }>(chat, { op: 'layout', tab, lease, ...value })
        if (!disposed) { setFallback(result.fallback === true); setFailure('') }
      } catch (error) {
        if (!disposed) setFailure(errorText(error))
      } finally {
        sending = false
        if (disposed) void post(chat, { op: 'layout', lease }).catch(() => {})
        else if (next) void send()
      }
    }
    const measure = () => {
      const slot = body.current
      const rect = slot?.getBoundingClientRect()
      const ratio = devicePixelRatio
      const foreground = document.visibilityState === 'visible' && !document.querySelector('[aria-modal="true"]')
      const onTop = rect && document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.closest('.browser-slot') === slot
      const visible = rect && foreground && onTop && rect.width > 16 && rect.height > 16 && rect.x >= 0 && rect.y >= 0
      const bounds = visible ? { x: rect.x * ratio, y: rect.y * ratio, width: rect.width * ratio, height: rect.height * ratio } : null
      const key = JSON.stringify([bounds, screenX, screenY])
      if (key === last) return
      last = key
      next = { bounds }
      void send()
    }
    const interval = window.setInterval(measure, 180)
    const observer = new ResizeObserver(measure)
    if (body.current) observer.observe(body.current)
    document.addEventListener('visibilitychange', measure)
    window.addEventListener('resize', measure)
    measure()
    return () => {
      disposed = true
      window.clearInterval(interval)
      observer.disconnect()
      document.removeEventListener('visibilitychange', measure)
      window.removeEventListener('resize', measure)
      void post(chat, { op: 'layout', lease }).catch(() => {})
    }
  }, [chat, tab, body])
  return { fallback, failure }
}

export default function ChatBrowser({ chat, state, refresh, close }: { chat: string; state: BrowserState; refresh: () => Promise<void>; close: () => void }) {
  const [selection, setSelection] = useState('')
  const [address, setAddress] = useState<{ text: string; tab?: string; url?: string } | null>(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const body = useRef<HTMLDivElement>(null)
  const addressInput = useRef<HTMLInputElement>(null)
  const tab = state.tabs.find(item => item.id === selection) || state.tabs[state.tabs.length - 1]
  const url = tab?.url === 'about:blank' ? '' : tab?.url
  const shownAddress = address && address.tab === tab?.id && address.url === url ? address.text : url || ''
  const { fallback, failure } = useBrowserBounds(chat, tab?.id || '', body)
  const run = async (op: string, extra: Record<string, unknown> = {}) => {
    setError('')
    setPending(true)
    try {
      const result = await post<{ id?: string }>(chat, { tab: tab?.id, ...extra, op })
      if (op === 'open' && result.id) setSelection(result.id)
      if (op === 'open' || op === 'navigate') setAddress(null)
      await refresh()
      if (op === 'open' && !extra.url) addressInput.current?.focus()
    } catch (value) {
      setError(errorText(value))
    } finally { setPending(false) }
  }
  const button = (label: string, glyph: 'back' | 'arrow' | 'refresh' | 'plus' | 'close' | 'eye', onClick: () => void, disabled = false) =>
    <button className="desk-icon" type="button" disabled={disabled} aria-label={t(label)} title={t(label)} onClick={onClick}><Icon name={glyph} size={14} /></button>

  return <section className="agent-web chat-browser" aria-label={t('Browser')}>
    <div className="browser-tab-row">
      <div className="browser-tabs" role="tablist" aria-label={t('Browser tabs')}>
        {state.tabs.map(item => <div key={item.id} className={'browser-tab' + (tab?.id === item.id ? ' active' : '')}>
          <button type="button" role="tab" aria-selected={tab?.id === item.id} title={item.url} onClick={() => { setSelection(item.id); setAddress(null) }}>
            {item.loading && <i className="agent-spinner" />}{item.title || (item.url && item.url !== 'about:blank' ? new URL(item.url).hostname : t('New tab'))}
          </button>
          {button('Close tab', 'close', () => { void run('close', { tab: item.id }) }, pending)}
        </div>)}
      </div>
      {button('New tab', 'plus', () => { void run('open') }, pending || !state.available)}
      {button('Close browser', 'close', close)}
    </div>
    <form className="agent-side-head browser-bar" onSubmit={event => {
      event.preventDefault()
      if (shownAddress.trim()) void run(tab ? 'navigate' : 'open', { url: shownAddress.trim() })
    }}>
      {button('Back', 'back', () => { void run('back') }, !tab || pending)}
      {button('Forward', 'arrow', () => { void run('forward') }, !tab || pending)}
      {button('Reload', 'refresh', () => { void run('reload') }, !tab || pending)}
      <label className="agent-web-address"><input ref={addressInput} type="text" inputMode="url" aria-label={t('Address')} spellCheck={false} autoComplete="off"
        placeholder="https://" value={shownAddress} disabled={!state.available} onChange={event => setAddress({ text: event.target.value, tab: tab?.id, url })} /></label>
      {button('Use the page yourself', 'eye', () => { void run('manual') }, !tab || pending)}
    </form>
    {fallback && <p className="browser-note" role="status">{t('The browser is using a docked window.')}</p>}
    {(error || failure) && <p className="browser-note browser-error" role="alert">{error || failure}</p>}
    {tab ? <div className="browser-slot" ref={body} role="tabpanel" aria-label={t('Web page')} /> :
      <div className="browser-empty">{t(state.available ? 'Enter a web address or open a tab.' : 'The browser is available in the Windows desktop app.')}</div>}
  </section>
}

/** Güvenilir siteler (2026-12-09): what "Always allow" added, removable, and sites added by hand. Agents cannot change it. */
export function BrowserSiteSettings() {
  const [sites, setSites] = useState<TrustedSite[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [entry, setEntry] = useState('')
  const [wide, setWide] = useState(false)
  useEffect(() => {
    let live = true
    const load = () => api<{ sites: TrustedSite[] }>('/browser/sites').then(value => { if (live) setSites(value.sites) }).catch(value => { if (live) setError(errorText(value)) })
    void load()
    const unlisten = onServiceEvent(event => { if (event.type === 'browser-sites-changed') void load() })
    return () => { live = false; unlisten() }
  }, [])
  const change = async (data: Record<string, unknown>, method: 'POST' | 'DELETE') => {
    setBusy(true)
    setError('')
    try { setSites((await api<{ sites: TrustedSite[] }>('/browser/sites', data, method)).sites); return true }
    catch (value) { setError(errorText(value)); return false }
    finally { setBusy(false) }
  }
  return <div className="settings-block browser-trusted">
    <h4>{t('Trusted sites')}</h4>
    <p>{t('The agents’ browser opens these sites without asking. Only you can change this list; HTTPS only, no local addresses.')}</p>
    {!sites.length && <p>{t('No trusted sites yet.')}</p>}
    {sites.map(site => <div key={site.host} className="browser-site"><span>{site.subdomains ? '*.' : ''}{site.host}{site.subdomains && <small> · {t('with subdomains')}</small>}</span>
      <button className="desk-secondary" disabled={busy} onClick={() => { void change({ site: site.host }, 'DELETE') }}>{t('Remove')}</button></div>)}
    <form className="browser-site-add" onSubmit={event => {
      event.preventDefault()
      if (entry.trim()) void change({ site: entry.trim(), subdomains: wide }, 'POST').then(ok => { if (ok) { setEntry(''); setWide(false) } })
    }}>
      <input type="text" inputMode="url" spellCheck={false} autoComplete="off" aria-label={t('Site to trust')} placeholder="ornek.com" value={entry} disabled={busy} onChange={event => setEntry(event.target.value)} />
      <label><input type="checkbox" checked={wide} disabled={busy} onChange={event => setWide(event.target.checked)} />{t('Subdomains too')}</label>
      <button className="desk-primary" type="submit" disabled={busy || !entry.trim()}>{t('Add')}</button>
    </form>
    {error && <p role="alert">{error}</p>}
  </div>
}
