import { PRODUCT_NAME } from '@/lib/product'
import { lazy, Suspense, useEffect } from 'react'
import App from '../App'
import { api, dismissError, sendEvent, soloChat, startDesktop, surface, useDesktop } from './client'
import FilesRail, { FilePreview } from './FilesRail'
import VoiceDock from './VoiceDock'
import LiveScreens, { useLiveScreensOpen, useSideHosted } from './LiveScreens'
import { DockedNotice } from './ChatDock'
import { SearchDialog } from './Defter'
import ScreenSnap from './ScreenSnap'
import { ChatLeftoversDialog } from './ChatLeftovers'
import UpdateBar from './UpdateBar'
import { useWindowZoom } from './windowZoom'
import { Icon, BrandMark } from './Icons'
import './desktop.css'
import { applyLightMode, applyTheme } from '../theme'
import { syncLanguage, t } from '../i18n'

import { upgradeOldRoute } from './workNetRoute'
import { READY_ID } from './routes'
import { ChatLabelPickerHost } from './ChatLabels'
import { listenDocumentLinks } from './documentLinks'
import Onboarding from './Onboarding'

// The Workshop opens on its Home page (an empty address); old Work net addresses lead to Chats. Until Connections and
// setup was seen once (the first run after the installer) it opens there, where each person connects their
// own accounts. The service remembers that: the window's address, and so its storage, changes every run.
const startedBare = surface === 'workspace' && !window.location.hash.replace(/^#\/?/, '')
if (surface === 'workspace') upgradeOldRoute()

const Chats = lazy(() => import('./Chats'))

export default function DesktopApp() {
  const state = useDesktop()
  const screensOpen = useLiveScreensOpen()
  // On the Chats screen the live screens sit beside the chat (Chats.tsx), so the floating window stays away.
  const screensBeside = useSideHosted()
  const docked = state.settings.chatsDocked !== false
  useEffect(() => { startDesktop() }, [])
  useEffect(listenDocumentLinks, [])
  useWindowZoom()
  useEffect(() => { if (state.ready) applyTheme({ theme: state.settings.theme, kurgu: state.settings.kurgu, palettes: state.settings.palettes, chatStyle: state.settings.chatStyle, appearance: state.settings.appearance, colorScheme: state.settings.colorScheme, accentColor: state.settings.accentColor }) }, [state.ready, state.settings.theme, state.settings.kurgu, state.settings.palettes, state.settings.chatStyle, state.settings.appearance, state.settings.colorScheme, state.settings.accentColor])
  useEffect(() => { if (state.ready) applyLightMode(!!state.settings.lightMode) }, [state.ready, state.settings.lightMode])
  useEffect(() => { if (state.ready) syncLanguage(state.settings.language) }, [state.ready, state.settings.language])
  useEffect(() => {
    if (!state.ready || !startedBare) return
    api<{ seen: boolean }>('/readiness/seen').then(value => { if (!value.seen && !window.location.hash.replace(/^#\/?/, '')) window.location.hash = `#/${READY_ID}` }).catch(() => {})
  }, [state.ready])
  useEffect(() => {
    if (surface !== 'workspace') return
    const route = () => { upgradeOldRoute(); sendEvent({ type: 'workspace-route', route: location.hash }) }
    window.addEventListener('hashchange', route)
    return () => window.removeEventListener('hashchange', route)
  }, [])
  if (!state.ready) return <div className="desktop-boot"><BrandMark size={70} /><h1>{PRODUCT_NAME}</h1><p>{state.error || t('Opening your workspace…')}</p>{state.error && <button className="desk-secondary" onClick={() => startDesktop()}>{t('Reconnect')}</button>}</div>
  return <div className={`desktop-root ${surface}-root`}>
    {/* Chats fill the Workshop's Chats screen, or the separate Chats window when the user moves them there. One dragged out has a window of its own. */}
    {soloChat ? <Suspense fallback={<div className="desktop-boot"><BrandMark size={50} /></div>}><Chats soloId={soloChat} /></Suspense> : surface === 'chats' ? docked ? <DockedNotice /> : <Suspense fallback={<div className="desktop-boot"><BrandMark size={50} /></div>}><Chats /></Suspense> : <><div className="workspace-surface"><App />{state.preview && <FilePreview file={state.preview} />}{screensOpen && !screensBeside && <LiveScreens />}</div><FilesRail /></>}
    {state.error && <div className="desktop-error" role="alert"><span>{state.error}</span><button onClick={dismissError} aria-label={t('Dismiss error')}><Icon name="close" size={16} /></button></div>}
    <ChatLabelPickerHost />
    {surface === 'workspace' && <UpdateBar />}
    {!soloChat && <SearchDialog />}
    <ScreenSnap />
    <ChatLeftoversDialog />
    {!state.connected && <div className="desktop-offline">{t('Reconnecting to the local service…')}</div>}
    {!soloChat && <VoiceDock />}
    {surface === 'workspace' && !soloChat && <Onboarding />}
  </div>
}
