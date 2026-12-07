import { useEffect, useState } from 'react'
import { api, reportError } from './client'
import { Icon } from './Icons'
import { t } from '../i18n'

// Güncelleme (2026-10-23): a newer Workshop on the team's GitHub releases (desktop/service/updates.mjs).
// One button downloads it; the Workshop closes, the setup shows its progress and starts it again.
// Yeniden başlat (2026-11-03): on a developer's computer, a new deploy-local build offers a restart instead.

interface UpdateState { enabled: boolean; current: string | null; latest?: string | null; available?: boolean; developer?: boolean; rebuilt?: boolean; build?: string | null }
const LOOK_AGAIN = 30 * 60 * 1000
const LOOK_AGAIN_DEVELOPER = 15 * 1000

export default function UpdateBar() {
  const [state, setState] = useState<UpdateState | null>(null)
  const [busy, setBusy] = useState(false)
  const [later, setLater] = useState<string | null>(null)
  const developer = !!state?.developer
  useEffect(() => {
    const look = () => { api<UpdateState>('/update').then(setState).catch(() => {}) }
    const first = window.setTimeout(look, developer ? 0 : 8000)
    const again = window.setInterval(look, developer ? LOOK_AGAIN_DEVELOPER : LOOK_AGAIN)
    return () => { clearTimeout(first); clearInterval(again) }
  }, [developer])
  if (state?.developer && state.rebuilt && later !== state.build) {
    const restart = async () => {
      setBusy(true)
      try { await api('/update/restart', {}) } catch (error) { reportError(error); setBusy(false) }
    }
    return <div className="update-bar" role="status">
      <Icon name="arrow" size={15} />
      <div><b>{t('A new build is ready.')}</b>
        <span>{busy ? t('Closing… the Workshop will open again by itself.') : t('Restart the Workshop to use it; running chats stop.')}</span></div>
      <button className="desk-primary" disabled={busy} onClick={() => void restart()}>{busy ? t('Restarting…') : t('Restart')}</button>
      {!busy && <button className="desk-secondary" onClick={() => setLater(state.build ?? null)}>{t('Later')}</button>}
    </div>
  }
  if (!state?.available || !state.latest || later === state.latest) return null
  const install = async () => {
    setBusy(true)
    try { await api('/update/install', {}) } catch (error) { reportError(error); setBusy(false) }
  }
  return <div className="update-bar" role="status">
    <Icon name="arrow" size={15} />
    <div><b>{t('A new Workshop version is ready: {version}', { version: state.latest })}</b>
      <span>{busy ? t('Downloading… the Workshop will close and open again by itself.') : t('Your work and settings stay as they are.')}</span></div>
    <button className="desk-primary" disabled={busy} onClick={() => void install()}>{busy ? t('Updating…') : t('Update')}</button>
    {!busy && <button className="desk-secondary" onClick={() => setLater(state.latest ?? null)}>{t('Later')}</button>}
  </div>
}
