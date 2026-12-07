import { lazy, Suspense, useEffect } from 'react'
import { api, reportError, useDesktop } from './client'
import { BrandMark } from './Icons'
import { t } from '../i18n'

const Chats = lazy(() => import('./Chats'))

/** The Chats screen of the Workshop window (#/sohbetler): the chat list and the open chat fill the
 * page, as in Claude Code (decided 2026-10-19; the Work net's cards are gone). When the user moved the
 * chats to the separate Chats window, the screen points there instead. */
export default function ChatsScreen() {
  const { settings } = useDesktop()
  if (settings.chatsDocked === false) return <ChatsElsewhere />
  return <div className="chats-screen"><Suspense fallback={<div className="desktop-boot"><BrandMark size={44} /></div>}><Chats docked /></Suspense></div>
}

function ChatsElsewhere() {
  return <div className="desktop-boot docked-notice"><BrandMark size={50} /><h1>{t('Chats are in a separate window')}</h1><p>{t('You moved the chats to their own window.')}</p>
    <button className="desk-primary" onClick={() => api('/chats/show', {}).catch(reportError)}>{t('Show the Chats window')}</button>
    <button className="desk-secondary" onClick={() => api('/settings', { chatsDocked: true }).catch(reportError)}>{t('Bring chats back here')}</button></div>
}

/** In the separate Chats window while chats are docked: hand over to the Workshop window's Chats screen. */
export function DockedNotice() {
  const { connected } = useDesktop()
  useEffect(() => {
    if (!connected) return
    const handOver = () => { if (document.visibilityState === 'visible') api('/chats/show', { from: 'chats' }).catch(reportError) }
    handOver()
    document.addEventListener('visibilitychange', handOver); window.addEventListener('focus', handOver)
    return () => { document.removeEventListener('visibilitychange', handOver); window.removeEventListener('focus', handOver) }
  }, [connected])
  return <div className="desktop-boot docked-notice"><BrandMark size={50} /><h1>{t('Chats are in the Workshop window')}</h1><p>{t('They open on the Chats screen of the Workshop.')}</p><button className="desk-secondary" onClick={() => api('/settings', { chatsDocked: false }).catch(reportError)}>{t('Use a separate Chats window')}</button></div>
}
