import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { ComponentType, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { api, onServiceEvent, saveWorkspaceSettings, useDesktop } from './client'
import type { Settings } from './types'
import { Icon } from './Icons'
import { applyLightMode } from '../theme'
import ThemeSettings from './ThemeSettings'
import { lang, t } from '../i18n'
import RolesSettings from './RolesSettings'
import WorkTypesSettings from './WorkTypesSettings'
import ChatTagDisplay from './ChatTagDisplay'
import { BrowserSiteSettings } from './ChatBrowser'
import { ChatResultSettings } from './ChatResultSettings'
import { CHAT_LABELS_ID } from './chatLabelsRoute'
import { openRoute } from './routes'
import { showOnboarding } from './onboardingEvent'

/** Settings › Phone belongs to the owner's own install: the open copy leaves MobileSettings.tsx out
 * (desktop/acik-yayin.json), and then the section is not shown. */
const phone = Object.values(import.meta.glob<{ default: ComponentType; PHONE_HINT: string; PHONE_WORDS: string[] }>('./MobileSettings.tsx', { eager: true }))[0] as { default: ComponentType; PHONE_HINT: string; PHONE_WORDS: string[] } | undefined

/** Categories on the left, as in Claude Code's settings: one is shown at a time. */
const SECTIONS = [
  { id: 'general', label: 'General' }, { id: 'chats', label: 'Chats' }, { id: 'labels', label: 'Labels' }, { id: 'ai', label: 'AI' }, { id: 'work-types', label: 'Work types' },
  { id: 'assistant', label: 'Voice assistant' }, { id: 'terminal', label: 'Terminal' }, { id: 'windows', label: 'Windows' }, { id: 'phone', label: 'Phone' }, { id: 'project', label: 'Project' },
] as const
type SectionId = typeof SECTIONS[number]['id']
const SHOWN_SECTIONS = SECTIONS.filter(section => section.id !== 'phone' || phone)

/** Jobs the AI does without being asked; each spends tokens and can be turned off (the service then skips it). */
const AI_HELPERS = [
  { key: 'aiTitles', label: 'Name new chats', hint: 'Reads the chat and gives it a short name, updating it as the work takes shape. Off: the chat is named after the start of your message.' },
  { key: 'aiSummaries', label: 'Summarise finished work', hint: 'When an agent finishes, a few lines about what it did appear on its card, and to-do suggestions get a note in plain words. Off: neither is written.' },
  { key: 'aiSuggestions', label: 'Suggest the next message', hint: 'After an answer, a likely next message waits faded in the message box. Off: the box stays empty.' },
  { key: 'aiRecords', label: 'Keep the plan and asset pages current', hint: 'Every chat is told to update the game plan and asset pages as it works. A large plan is read again and again, so this costs many tokens. Off: they change only when you ask.', offByDefault: true },
  { key: 'aiJournal', label: 'Write the work journal', hint: 'Each finished day gets a short summary and notes on how you work, and every few days a work profile update is proposed. Off: the journal keeps only the record of the day.' },
] as const

/** While searching every category is open and a row shows only when its words match. */
const Search = createContext({ query: '' })
const matches = (query: string, ...texts: string[]) => !query || texts.some(text => text.toLocaleLowerCase(lang).includes(query) || t(text).toLocaleLowerCase(lang).includes(query))

function Group({ id, title, hint, words, active, children }: { id: SectionId; title: string; hint?: string; words: string[]; active: SectionId; children: ReactNode }) {
  const { query } = useContext(Search)
  if (query ? !matches(query, title, ...words) : active !== id) return null
  return <section data-section={id}><h3>{t(title)}</h3>{hint && !query && <p className="settings-hint">{t(hint)}</p>}
    <Search.Provider value={{ query: matches(query, title) ? '' : query }}>{children}</Search.Provider></section>
}

/** One setting: name and a one-line hint on the left (the full hint on hover), the control on the right. */
function Row({ label, hint, danger, children }: { label: string; hint?: string; danger?: boolean; children: ReactNode }) {
  const { query } = useContext(Search)
  if (!matches(query, label, hint || '')) return null
  return <label className={`setting-row${danger ? ' danger' : ''}`}><span><b>{t(label)}</b>{hint && <small title={t(hint)}>{t(hint)}</small>}</span>{children}</label>
}

function Toggle({ label, hint, checked, disabled, danger, onChange }: { label: string; hint: string; checked: boolean; disabled: boolean; danger?: boolean; onChange: (on: boolean) => void }) {
  return <Row label={label} hint={hint} danger={danger}><input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} /></Row>
}

/** A block that is not a single row (themes, roles): shown whole when the search names it. */
function Block({ words, children }: { words: string[]; children: ReactNode }) {
  const { query } = useContext(Search)
  return matches(query, ...words) ? <>{children}</> : null
}

type NativeSettings = { available: boolean; winKey: boolean; error?: string }
type ScreenKeys = { available: boolean; enabled: boolean; hotkey: boolean }
export default function WorkspaceSettings({ onClose }: { onClose: () => void }) {
  const { settings, repo } = useDesktop()
  const [native, setNative] = useState<NativeSettings>({ available: false, winKey: false })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [snapKeys, setSnapKeys] = useState<ScreenKeys | null>(null)
  const [active, setActive] = useState<SectionId>(() => { const section = sessionStorage.getItem('atolye.settingsSection'); sessionStorage.removeItem('atolye.settingsSection'); return section === 'work-types' ? 'work-types' : 'general' })
  const [search, setSearch] = useState('')
  const savedTimer = useRef<number>(undefined)
  const searchRef = useRef<HTMLInputElement>(null)
  const query = search.trim().toLocaleLowerCase(lang)
  useEffect(() => {
    const refresh = () => api<ScreenKeys>('/screen-keys').then(setSnapKeys).catch(() => {})
    void refresh()
    return onServiceEvent(event => { if (event.type === 'screen-keys' || event.type === 'settings') void refresh() })
  }, [])
  useEffect(() => {
    const refresh = () => api<NativeSettings>('/native/settings').then(setNative).catch(error => setError(String(error.message || error)))
    void refresh()
    return onServiceEvent(event => { if (event.type === 'native-settings') void refresh() })
  }, [])
  useEffect(() => {
    searchRef.current?.focus()
    // Esc first clears the search, then closes the screen.
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      if (searchRef.current?.value) setSearch('')
      else onClose()
    }
    window.addEventListener('keydown', key)
    return () => { window.removeEventListener('keydown', key); window.clearTimeout(savedTimer.current) }
  }, [onClose])
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true); setError(''); setSaved(false)
    try {
      await work()
      setSaved(true); window.clearTimeout(savedTimer.current); savedTimer.current = window.setTimeout(() => setSaved(false), 1600)
    } catch (error) { setError(String(error instanceof Error ? error.message : error)) }
    finally { setBusy(false) }
  }
  const change = (patch: Partial<Settings>) => run(() => saveWorkspaceSettings(patch))
  const winKey = (enabled: boolean) => run(async () => setNative(await api<NativeSettings>('/native/settings', { winKey: enabled })))
  const pick = (patch: Partial<Settings>) => void change(patch)
  const views = <><option value="gui">{t('Chat (messages)')}</option><option value="terminal">{t('Terminal')}</option></>
  const groups = <>
    <Group id="general" title="General" hint="Colours, language and how heavy the screen is." words={['Appearance', 'Theme', 'Palettes', 'Layout', 'Language', 'Light mode', 'Terminal', 'Neon', 'Mercan', 'Gece', 'Gündüz', 'Kart', 'Akış', 'Renk', 'Welcome tour', 'Show the welcome tour again', 'Tour the screens']} active={active}>
      <Row label="Language"><select disabled={busy} value={settings.language || lang} onChange={event => pick({ language: event.target.value as Settings['language'] })}><option value="tr">Türkçe</option><option value="en">English</option></select></Row>
      <Toggle label="Light mode" hint="For weak graphics cards: no blur or glow, a calmer 3D viewer and slower live screens." checked={!!settings.lightMode} disabled={busy} onChange={on => { applyLightMode(on); pick({ lightMode: on }) }} />
      <Block words={['Appearance', 'Theme', 'Palettes', 'Layout', 'Terminal', 'Neon', 'Mercan', 'Gece', 'Gündüz', 'Kart', 'Akış', 'Renk']}><div className="settings-block"><h4>{t('Appearance')}</h4><ThemeSettings settings={settings} change={change} /></div></Block>
      <Block words={['Welcome tour', 'Show the welcome tour again', 'Tour the screens']}><div className="settings-block"><h4>{t('Welcome tour')}</h4><p>{t('The first tour sets up Claude and Codex, then takes you to Beyin. The screens tour opens each screen and shows where it is in the menu.')}</p><div className="settings-actions"><button type="button" className="ct-text" data-onboarding-again onClick={() => { onClose(); showOnboarding() }}>{t('Show the welcome tour again')}</button><button type="button" className="ct-text" data-onboarding-screens onClick={() => { onClose(); showOnboarding('screens') }}>{t('Tour the screens')}</button></div></div></Block></Group>
    <Group id="chats" title="Chats" hint="Where chats open and how new ones start." words={['Chats inside the Workshop window', 'Default agent', 'Claude chats open as', 'Codex chats open as', 'Tell Beyin when its chats finish', 'Resume interrupted chats', 'Bypass CLI permissions', 'Chat signatures', 'Use Claude chat theme', 'Use Codex chat theme', 'Use Kimi chat theme', 'Result theme', 'Result spacing', 'Result appearance']} active={active}>
      <Toggle label="Chats inside the Workshop window" hint="Turn off to keep all chats together in one separate window. To work in a single chat on its own, drag it out of the window (Ctrl+Shift+D)." checked={settings.chatsDocked !== false} disabled={busy} onChange={on => pick({ chatsDocked: on })} />
      <Row label="Default agent"><select disabled={busy} value={settings.defaultAgent} onChange={event => pick({ defaultAgent: event.target.value as Settings['defaultAgent'] })}><option value="codex">Codex</option><option value="claude">Claude</option><option value="kimi">Kimi</option><option value="shell">PowerShell</option></select></Row>
      <Row label="Claude chats open as"><select disabled={busy} value={settings.claudeView || 'gui'} onChange={event => pick({ claudeView: event.target.value as Settings['claudeView'] })}>{views}</select></Row>
      <Row label="Codex chats open as"><select disabled={busy} value={settings.codexView || 'gui'} onChange={event => pick({ codexView: event.target.value as Settings['codexView'] })}>{views}</select></Row>
      <Toggle label="Tell Beyin when its chats finish" hint="When a chat the Beyin chat opened finishes or asks a question, Beyin gets a one-line note, so it waits instead of checking again and again." checked={settings.beyinNotify !== false} disabled={busy} onChange={on => pick({ beyinNotify: on })} />
      <Toggle label="Resume interrupted chats" hint="When the Workshop reopens, Claude and Codex chats that were working get one message to continue." checked={settings.resumeInterruptedChats !== false} disabled={busy} onChange={on => pick({ resumeInterruptedChats: on })} />
      <Block words={['Browser', 'Trusted sites', 'Allowed browser sites', 'Tarayıcı', 'Güvenilir siteler']}><BrowserSiteSettings /></Block>
      <Block words={['Result theme', 'Result spacing', 'Result appearance']}><div className="settings-block"><h4>{t('Result theme')}</h4><ChatResultSettings /></div></Block>
      <Block words={['Chat signatures', 'Use Claude chat theme', 'Use Codex chat theme', 'Use Kimi chat theme']}><div className="settings-block"><h4>{t('Chat signatures')}</h4><p>{t('Small details inside each chat match its AI. Your Workshop theme stays the same. Off by default.')}</p>
        <Toggle label="Use Claude chat theme" hint="Warm copper, rounded details. Only in Claude chats." checked={settings.claudeChatTheme === true} disabled={busy} onChange={on => pick({ claudeChatTheme: on })} />
        <Toggle label="Use Codex chat theme" hint="Cool blue, precise lines. Only in Codex chats." checked={settings.codexChatTheme === true} disabled={busy} onChange={on => pick({ codexChatTheme: on })} />
        <Toggle label="Use Kimi chat theme" hint="Violet details. Only in Kimi chats." checked={settings.kimiChatTheme === true} disabled={busy} onChange={on => pick({ kimiChatTheme: on })} />
      </div></Block>
      <Block words={['Bypass CLI permissions', 'Careful']}><div className="settings-danger"><h4>{t('Careful')}</h4>
        <Toggle danger label="Bypass CLI permissions" hint="New chats run commands and change files without asking you first." checked={settings.defaultBypass} disabled={busy} onChange={on => pick({ defaultBypass: on })} /></div></Block></Group>
    <Group id="labels" title="Labels" hint="Labels, choices and views for chats. Choose how they look, as a theme is chosen." words={['Labels', 'Labels in the top panel', 'Show labels in chats', 'Manage labels', 'Label strip', 'Beside the agent name', 'With the title', 'Etiket', 'Etiketler', 'Show label names in the top panel', 'Show label names in the chat list']} active={active}>
      <div className="settings-block"><ChatTagDisplay /></div>
      <div className="settings-block"><button type="button" className="ct-text" data-manage-labels onClick={() => { onClose(); openRoute(`#/${CHAT_LABELS_ID}?tab=manage`) }}>{t('Manage labels')}</button></div></Group>
    <Group id="ai" title="AI" hint="Small jobs the AI does on its own. Each one spends tokens; turn off what you do not need." words={['AI helpers', 'Agent roles', 'MCP', ...AI_HELPERS.flatMap(helper => [helper.label, helper.hint])]} active={active}>
      {AI_HELPERS.map(helper => <Toggle key={helper.key} label={helper.label} hint={helper.hint} checked={'offByDefault' in helper ? settings[helper.key] === true : settings[helper.key] !== false} disabled={busy} onChange={on => pick({ [helper.key]: on })} />)}
      <Block words={['Agent roles', 'MCP', 'Role', 'Tools in chats (MCP)', 'No limit']}><div className="settings-block"><RolesSettings /></div></Block></Group>
    <Group id="work-types" title="Work types" hint="Choose the defaults for each new kind of work." words={["Work types", "İş türleri", "Beceri", "İlk mesaj", "MCP"]} active={active}><WorkTypesSettings onClose={onClose} /></Group>
    <Group id="assistant" title="Voice assistant" hint="Works only while you talk to it. Changes apply to your next conversation." words={['Voice', 'Assistant AI', 'Coordinator reasoning']} active={active}>
      <Row label="Voice"><select disabled={busy} value={settings.voiceName || 'cedar'} onChange={event => pick({ voiceName: event.target.value })}><option value="cedar">Cedar</option><option value="marin">Marin</option></select></Row>
      <Row label="Assistant AI"><select disabled={busy} value={settings.coordinatorAgent || 'claude'} onChange={event => pick({ coordinatorAgent: event.target.value as Settings['coordinatorAgent'] })}><option value="claude">Claude</option><option value="codex">Codex</option></select></Row>
      <Row label="Coordinator reasoning"><select disabled={busy} value={settings.coordinatorEffort || 'medium'} onChange={event => pick({ coordinatorEffort: event.target.value as Settings['coordinatorEffort'] })}><option value="medium">{t('Economical')}</option><option value="high">{t('Strong')}</option></select></Row></Group>
    <Group id="terminal" title="Terminal" hint="Text in chats that open as a terminal." words={['Terminal text size', 'Terminal appearance']} active={active}>
      <Row label="Terminal text size"><select disabled={busy} value={settings.terminalFontSize || 13} onChange={event => pick({ terminalFontSize: Number(event.target.value) })}>{Array.from({ length: 15 }, (_, i) => i + 10).map(size => <option key={size} value={size}>{size} px</option>)}</select></Row>
      <Row label="Terminal appearance"><select disabled={busy} value={settings.terminalAppearance || 'focus'} onChange={event => pick({ terminalAppearance: event.target.value as Settings['terminalAppearance'] })}><option value="focus">{t('Focus · clearer answers')}</option><option value="original">{t('Original CLI colours')}</option></select></Row></Group>
    <Group id="windows" title="Windows" hint="Keys and notifications that also work outside the Workshop." words={['Win key shows the workspace', 'Screenshot from anywhere (Ctrl+Alt+S)', 'Notifications']} active={active}>
      <Toggle label="Win key shows the workspace" hint="Bring back open windows. Win shortcuts keep working; Ctrl+Esc opens Start." checked={native.winKey} disabled={busy || !native.available} onChange={on => void winKey(on)} />{!native.available && <p className="settings-note">{native.error || t('Available in the Windows desktop app.')}</p>}
      <Toggle label="Screenshot from anywhere (Ctrl+Alt+S)" hint="Works while another program is in front. The Workshop asks what should be done and which chat it goes to." checked={settings.snapHotkey !== false} disabled={busy || !snapKeys?.available} onChange={on => pick({ snapHotkey: on })} />
      {snapKeys?.available && snapKeys.enabled && !snapKeys.hotkey && <p className="settings-note">{t('Another program is using Ctrl+Alt+S. Close it or turn this off.')}</p>}
      <Toggle label="Notifications" hint="A Windows notification with sound when an agent finishes or needs you while you are not looking at that chat." checked={settings.notifications !== false} disabled={busy} onChange={on => pick({ notifications: on })} /></Group>
    {phone && <Group id="phone" title="Phone" hint={phone.PHONE_HINT} words={phone.PHONE_WORDS} active={active}>
      <Block words={phone.PHONE_WORDS}><div className="settings-block"><phone.default /></div></Block></Group>}
    <Group id="project" title="Project" hint="Skills, knowledge and processes belong to this repository." words={['Repository', 'Folder']} active={active}>
      <p className="settings-repo">{repo}</p></Group>
  </>
  return createPortal(<div className="desk-scrim settings-scrim" onClick={onClose}>
    <div className={`workspace-settings${active === 'work-types' ? ' work-types-open' : ''}`} role="dialog" aria-modal="true" aria-label={t('Settings')} onClick={event => event.stopPropagation()}>
      <header><h2>{t('Settings')}</h2>
        <span className={`settings-saved${saved ? ' on' : ''}`} role="status">{saved && <><Icon name="check" size={13} />{t('Saved')}</>}</span>
        <label className="settings-search"><Icon name="search" size={14} /><input ref={searchRef} type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder={t('Search settings')} aria-label={t('Search settings')} /></label>
        <button className="desk-icon" onClick={onClose} aria-label={t('Close settings')} title={`${t('Close settings')} · Esc`}><Icon name="close" size={17} /></button></header>
      <div className="settings-body">
        <nav className="settings-nav" aria-label={t('Settings sections')}>{SHOWN_SECTIONS.map(section => <button type="button" key={section.id} aria-current={!query && active === section.id ? 'page' : undefined} onClick={() => { setSearch(''); setActive(section.id) }}>{t(section.label)}</button>)}</nav>
        <div className="settings-scroll" key={query ? 'search' : active}>
          <Search.Provider value={{ query }}>{groups}</Search.Provider>
          {query && <p className="settings-empty">{t('No setting matches “{query}”.', { query: search.trim() })}</p>}
          {error && <p className="desk-error-inline" role="alert">{error}</p>}
        </div>
      </div>
    </div>
  </div>, document.body)
}
