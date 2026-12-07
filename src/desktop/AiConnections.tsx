import { useCallback, useEffect, useState } from 'react'
import { api } from './client'
import { Icon } from './Icons'
import { t } from '../i18n'

// Yapay zeka bağlantıları (2026-10-26): on the Connections screen the person pastes a service's key and the
// Workshop writes it to .env and sets the MCP server up for Claude and Codex (desktop/service/connections.mjs).
// The service never sends a key back: this screen only knows whether one is set.

interface Connection { id: string; name: string; line: string; keyUrl: string | null; custom: boolean; connected: boolean; mcpName: string | null; repair: boolean }
interface Check { status: 'available' | 'agent-auth' | 'timeout' | 'unavailable' }
type Form = { id: string; key: string; name: string; url: string }
const NEW = 'ozel'
const EMPTY: Form = { id: '', key: '', name: '', url: '' }

/** The two agents' own accounts (readiness checks `claude` and `codex`): Codex signs in with a ChatGPT account. */
export interface AgentAccount { id: string; title: string; state: string; detail: string; fix?: string }
const ACCOUNT_LINE: Record<string, string> = { claude: 'Anthropic account', codex: 'ChatGPT account' }

export default function AiConnections({ accounts = [], busy: working = '', onFix }: { accounts?: AgentAccount[]; busy?: string; onFix?: (id: string) => void }) {
  const [list, setList] = useState<Connection[] | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [note, setNote] = useState<{ id: string; text: string } | null>(null)
  const [removing, setRemoving] = useState('')
  const load = useCallback(async () => {
    try { setList((await api<{ connections: Connection[] }>('/connections')).connections) } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
  }, [])
  useEffect(() => { const first = window.setTimeout(() => void load(), 0); return () => clearTimeout(first) }, [load])
  const open = (id: string) => { setForm({ ...EMPTY, id }); setError(''); setNote(null); setRemoving('') }
  const save = async () => {
    if (!form) return
    setBusy(form.id); setError('')
    try {
      const saved = await api<{ id: string; check: string | null }>('/connections/connect', form)
      setForm(null); await load()
      if (!saved.check) { setNote({ id: saved.id, text: t('Saved. It is used the next time you press the voice button.') }); return }
      setNote({ id: saved.id, text: t('Saved. Checking the connection…') })
      // The same temporary handshake the MCP panel uses; a key the service rejects shows as a login problem.
      const result = await api<Check>('/mcp/check', { id: saved.check }).catch(() => null)
      const text = result?.status === 'available' ? t('Connected. Open chats see it after they restart.')
        : result?.status === 'agent-auth' ? t('Saved, but the service did not accept this key. Check it and save again.')
        : t('Saved. The service did not answer just now; try the check again from the MCP panel.')
      setNote({ id: saved.id, text })
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) } finally { setBusy('') }
  }
  const remove = async (id: string) => {
    setBusy(id); setError('')
    try { await api('/connections/disconnect', { id }); setRemoving(''); setNote(null); await load() }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) } finally { setBusy('') }
  }
  const field = (key: keyof Form, value: string) => setForm(current => current && { ...current, [key]: value })
  const target = form?.id === NEW ? null : list?.find(item => item.id === form?.id)
  const keyless = form?.id === NEW || !!target?.custom
  return <section className="rd-group ai-conn">
    <h4>{t('AI services')}</h4>
    <p className="tm-muted">{t('Paste a service’s key and the Workshop connects it for Claude and Codex. The key stays in this computer’s .env file and is never shown again.')}</p>
    <div className="ai-grid">
      {accounts.map(account => <div key={account.id} className={`ai-card${account.state === 'ok' ? ' on' : ''}`}>
        <div className="ai-top">
          <i className="ai-dot" title={account.state === 'ok' ? t('Connected') : t('Not connected')} />
          <div className="ai-text"><b>{account.title}</b><span title={account.detail}>{t(ACCOUNT_LINE[account.id] ?? account.id)}</span></div>
          {account.fix && <button className="tm-btn primary" disabled={!!working} onClick={() => onFix?.(account.id)}>{working === account.id ? t('Working…') : account.fix.startsWith('install-') ? t('Install now') : t('Sign in')}</button>}
        </div>
        {account.state !== 'ok' && <p className="ai-note">{account.detail}</p>}
      </div>)}
      {list?.map(item => <div key={item.id} className={`ai-card${item.connected ? ' on' : ''}`}>
        <div className="ai-top">
          <i className="ai-dot" title={item.connected ? t('Connected') : t('Not connected')} />
          <div className="ai-text"><b>{item.name}</b><span>{item.line}</span></div>
          {item.connected
            ? <><button className="tm-btn" disabled={!!busy} onClick={() => open(item.id)}>{item.repair ? t('Repair') : t('Change key')}</button>
              {removing === item.id
                ? <button className="tm-btn danger" disabled={!!busy} onClick={() => void remove(item.id)}>{busy === item.id ? t('Working…') : t('Yes, remove')}</button>
                : <button className="tm-btn" disabled={!!busy} onClick={() => { setRemoving(item.id); setForm(null) }} aria-label={t('Remove {name}', { name: item.name })}><Icon name="close" size={12} /></button>}</>
            : <button className="tm-btn primary" disabled={!!busy} onClick={() => open(item.id)}>{t('Connect')}</button>}
        </div>
        {note?.id === item.id && <p className="ai-note">{note.text}</p>}
        {item.repair && <p className="ai-note">{t('The key is saved but one agent is missing the server. Press Repair.')}</p>}
      </div>)}
      <div className="ai-card">
        <div className="ai-top">
          <i className="ai-dot" />
          <div className="ai-text"><b>{t('Another AI')}</b><span>{t('Anything with an MCP address')}</span></div>
          <button className="tm-btn" disabled={!!busy} onClick={() => open(NEW)}>{t('Add')}</button>
        </div>
      </div>
    </div>
    {form && <form className="ai-form" onSubmit={event => { event.preventDefault(); void save() }}>
      <h5>{form.id === NEW ? t('Add another AI') : t('Connect {name}', { name: target?.name ?? '' })}</h5>
      {form.id === NEW && <>
        <label>{t('Name')}<input value={form.name} onChange={event => field('name', event.target.value)} placeholder={t('For example: My assistant')} maxLength={40} autoFocus /></label>
        <label>{t('MCP address')}<input value={form.url} onChange={event => field('url', event.target.value)} placeholder="https://…/mcp" inputMode="url" spellCheck={false} /></label>
      </>}
      <label>{keyless ? t('Key (leave empty if it needs none)') : t('Key')}
        <input type="password" value={form.key} onChange={event => field('key', event.target.value)} autoComplete="off" spellCheck={false} autoFocus={form.id !== NEW} aria-label={t('Key')} /></label>
      {target?.keyUrl && <a className="ai-link" href={target.keyUrl} target="_blank" rel="noreferrer">{t('Where do I get a key?')} <Icon name="external" size={12} /></a>}
      <div className="ai-actions">
        <button type="submit" className="tm-btn primary" disabled={!!busy || (!keyless && !form.key) || (form.id === NEW && (!form.name || !form.url))}>{busy ? t('Working…') : t('Save')}</button>
        <button type="button" className="tm-btn" onClick={() => setForm(null)}>{t('Cancel')}</button>
      </div>
    </form>}
    {error && <p className="ai-error" role="alert">{error}</p>}
  </section>
}
