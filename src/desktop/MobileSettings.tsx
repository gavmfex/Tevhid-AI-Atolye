import { useEffect, useState } from 'react'
import { api } from './client'
import { t } from '../i18n'

/** Tevhid AI Atölye (desktop/service/mobile.mjs): the Workshop on the phone over Tailscale, behind the Workshop's own PIN. */
type MobileStatus = { enabled: boolean; running: boolean; port: number; hasPin: boolean; devices: number; error: string; tailscale: { addresses: string[]; name: string; url: string }; command: string }

export default function MobileSettings() {
  const [status, setStatus] = useState<MobileStatus | null>(null)
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  useEffect(() => { api<MobileStatus>('/mobile').then(setStatus).catch(error => setError(String(error.message || error))) }, [])
  const send = async (data: object) => {
    setBusy(true); setError('')
    try { setStatus(await api<MobileStatus>('/mobile', data)); return true }
    catch (error) { setError(String(error instanceof Error ? error.message : error)); return false }
    finally { setBusy(false) }
  }
  const savePin = async () => { if (await send({ pin })) setPin('') }
  const copy = () => { if (status) void navigator.clipboard.writeText(status.command).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1400) }) }
  if (!status) return error ? <p className="desk-error-inline" role="alert">{error}</p> : null
  const pinOk = /^\d{6,12}$/.test(pin)
  const line = status.error || (status.running ? t('Running on port {port}. Signed-in phones: {count}.', { port: status.port, count: status.devices }) : status.enabled ? t('Starting…') : t('Off.'))
  const hasTailscale = !!status.tailscale.url || status.tailscale.addresses.length > 0
  return <div className="mobile-settings">
    <h4>{t('Phone (Tevhid AI Atölye)')}</h4>
    <p>{t('Beyin and all your chats on your phone, away from the computer. Only your own devices reach it through Tailscale, and the Workshop PIN signs a phone in.')}</p>
    <label className="setting-row"><span><b>{t('Open the Workshop on the phone')}</b><small>{status.hasPin ? t('Works only while the Workshop is open on this computer.') : t('Set a PIN first.')}</small></span><input type="checkbox" role="switch" checked={status.enabled} disabled={busy || !status.hasPin} onChange={event => void send({ enabled: event.target.checked })} /></label>
    <div className="setting-row mobile-pin"><span><b>{t('PIN')}</b><small>{t('6–12 digits. Changing it signs out every phone.')}</small></span>
      <span className="mobile-pin-field"><input type="password" inputMode="numeric" autoComplete="new-password" maxLength={12} value={pin} onChange={event => setPin(event.target.value.replace(/\D/g, ''))} onKeyDown={event => { if (event.key === 'Enter' && pinOk) void savePin() }} placeholder="••••••" aria-label={t('PIN')} />
        <button type="button" className="ct-text" disabled={busy || !pinOk} onClick={() => void savePin()}>{t(status.hasPin ? 'Change PIN' : 'Set PIN')}</button></span></div>
    <p className={`settings-note${status.error ? ' mobile-error' : ''}`} role="status">{line}</p>
    {status.devices > 0 && <button type="button" className="ct-text" disabled={busy} onClick={() => void send({ signOut: true })}>{t('Sign out all phones')}</button>}
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
    <h4>{t('One-time setup')}</h4>
    {status.tailscale.url ? <p>{t('Address to open on the phone:')} <code className="mobile-code">{status.tailscale.url}</code></p> : !hasTailscale && <p className="settings-note">{t('Tailscale does not seem to be running on this computer. Install it and sign in first.')}</p>}
    <ol className="mobile-steps">
      <li>{t('Install Tailscale on this computer and on the phone, and sign in with the same account on both.')}</li>
      <li>{t('Run this command once in a terminal on this computer:')} <span className="mobile-command"><code className="mobile-code">{status.command}</code><button type="button" className="ct-text" onClick={copy}>{t(copied ? 'Copied' : 'Copy')}</button></span></li>
      <li>{t('Open the address on the phone, enter the PIN and add the page to the home screen.')}</li>
    </ol>
  </div>
}
