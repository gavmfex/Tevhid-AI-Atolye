import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { PRODUCT_NAME } from '@/lib/product'
import { api, reportError } from './client'
import { Icon, BrandMark } from './Icons'
import { requestNewChat } from './dock'
import { ONBOARDING_EVENT } from './onboardingEvent'
import { t } from '../i18n'
import './onboarding.css'

// İlk açılış tanıtımı (2026-12-10): a few steps on the very first run: what the Workshop is, connecting
// Claude Code and Codex, the main screens, and a first project or chat. Skipped or finished once, the
// service remembers it (readiness.mjs, onboarding-seen.json); Settings › General shows it again.
// Automated browsers (UI tests) never get it unless a test asks with localStorage 'atolye.onboarding.test'.

interface Agent { name: string; title: string; installed: boolean; signedIn: boolean; install: string; login: string; fix: string | null }

const automated = () => { try { return navigator.webdriver && localStorage.getItem('atolye.onboarding.test') !== '1' } catch { return navigator.webdriver } }

const SCREENS: { icon: string; name: string; line: string }[] = [
  { icon: 'home', name: 'Home page', line: 'Every screen one step away, your last working day and notes.' },
  { icon: 'projects', name: 'Projects', line: 'Add the folders you work in; each gets its own card and chats.' },
  { icon: 'chats', name: 'Chats', line: 'Give work to Claude Code or Codex and follow every answer.' },
  { icon: 'net-down', name: 'Ultra Tracking', line: 'All running chats on one map: what works, what waits for you.' },
  { icon: 'list', name: 'Issues', line: 'Work for later, in lists you can sort and close.' },
  { icon: 'play', name: 'Prototypes', line: 'Small playable prototypes the agents build, ready to open.' },
  { icon: 'camera', name: 'Screenshots', line: 'Take a screenshot and hand it to a chat in one step.' },
  { icon: 'globe', name: 'Built-in browser', line: 'Agents open web pages beside the chat; you approve each site.' },
]

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  const copy = () => navigator.clipboard.writeText(text).then(() => { setDone(true); window.setTimeout(() => setDone(false), 1400) }).catch(reportError)
  return <span className="ob-cmd"><code>{text}</code><button type="button" className="desk-icon" onClick={copy} title={t('Copy')} aria-label={t('Copy')}><Icon name={done ? 'check' : 'doc'} size={14} /></button></span>
}

function Connect() {
  const [agents, setAgents] = useState<Agent[] | null>(null)
  const [busy, setBusy] = useState('load')
  const load = useCallback(async () => {
    setBusy('load')
    try { setAgents((await api<{ agents: Agent[] }>('/readiness/agents')).agents) } catch (error) { reportError(error) } finally { setBusy('') }
  }, [])
  useEffect(() => {
    const first = window.setTimeout(() => void load(), 0)
    // A window opened for an install or a sign-in: coming back checks again.
    const back = () => void load()
    window.addEventListener('focus', back)
    return () => { clearTimeout(first); window.removeEventListener('focus', back) }
  }, [load])
  const fix = async (agent: Agent) => {
    if (!agent.fix) return
    setBusy(agent.name)
    try { await api('/readiness/fix', { id: agent.fix }) } catch (error) { reportError(error) } finally { setBusy('') }
  }
  return <>
    <p className="ob-lead">{t('The chats run on Claude Code or Codex, each signed in with your own account. One is enough to start.')}</p>
    <div className="ob-agents">
      {!agents && <p className="ob-muted">{t('Checking…')}</p>}
      {agents?.map(agent => <div key={agent.name} className={`ob-agent${agent.signedIn ? ' on' : ''}`} data-agent={agent.name}>
        <div className="ob-agent-head">
          <i className={`ob-lamp ${agent.signedIn ? 'ok' : agent.installed ? 'warn' : 'off'}`} />
          <b>{agent.title}</b>
          <span>{agent.signedIn ? t('Installed and signed in') : agent.installed ? t('Installed, not signed in') : t('Not installed')}</span>
          {agent.fix && <button type="button" className="desk-secondary" disabled={!!busy} onClick={() => void fix(agent)}>{busy === agent.name ? t('Working…') : agent.installed ? t('Sign in') : t('Install now')}</button>}
        </div>
        {!agent.signedIn && <div className="ob-agent-how">
          <small>{agent.installed ? t('Or sign in from a terminal:') : t('Or install from a terminal, then sign in:')}</small>
          {!agent.installed && <Copy text={agent.install} />}
          <Copy text={agent.login} />
        </div>}
      </div>)}
    </div>
    <button type="button" className="ob-refresh" onClick={() => void load()} disabled={!!busy}><Icon name="refresh" size={13} />{busy === 'load' ? t('Checking…') : t('Check again')}</button>
  </>
}

export default function Onboarding() {
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState(0)
  useEffect(() => {
    if (!automated()) api<{ seen: boolean }>('/readiness/tour').then(value => { if (!value.seen) { setStep(0); setOpen(true) } }).catch(() => {})
    const again = () => { setStep(0); setOpen(true) }
    window.addEventListener(ONBOARDING_EVENT, again)
    return () => window.removeEventListener(ONBOARDING_EVENT, again)
  }, [])
  const close = useCallback(() => { setOpen(false); api('/readiness/tour', {}).catch(() => {}) }, [])
  useEffect(() => {
    if (!open) return
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [open, close])
  if (!open) return null
  const steps = [
    { title: t('Welcome to {name}', { name: PRODUCT_NAME }), body: <>
      <div className="ob-hero"><BrandMark size={64} /></div>
      <p className="ob-lead">{t('A workplace for making things with AI agents. You give work to Claude Code and Codex, follow it as it happens and keep everything it makes in one place.')}</p>
      <p className="ob-muted">{t('This short tour has four steps. You can skip it now and open it again from Settings.')}</p>
    </> },
    { title: t('Connect Claude Code and Codex'), body: <Connect /> },
    { title: t('What you can do'), body: <ul className="ob-screens">{SCREENS.map(item => <li key={item.name}><i><Icon name={item.icon} size={16} /></i><b>{t(item.name)}</b><span>{t(item.line)}</span></li>)}</ul> },
    { title: t('Start working'), body: <>
      <p className="ob-lead">{t('Add the folder you want to work in, or open a chat straight away.')}</p>
      <div className="ob-start">
        <button type="button" className="ob-start-btn" data-onboarding-project onClick={() => { close(); window.dispatchEvent(new CustomEvent('atolye-rail-panel', { detail: 'projects' })) }}><i><Icon name="projects" size={20} /></i><b>{t('Create your first project')}</b><span>{t('Choose a folder; it gets a card and its own chats.')}</span></button>
        <button type="button" className="ob-start-btn" data-onboarding-chat onClick={() => { close(); requestNewChat() }}><i><Icon name="compose" size={20} /></i><b>{t('Open your first chat')}</b><span>{t('Pick an agent and write what you want done.')}</span></button>
      </div>
    </> },
  ]
  const last = step === steps.length - 1
  return createPortal(<div className="desk-scrim ob-scrim">
    <div className="desk-dialog ob-dialog" role="dialog" aria-modal="true" aria-label={t('Welcome tour')}>
      <header className="ob-head">
        <span className="ob-dots" aria-label={t('Step {step} of {count}', { step: step + 1, count: steps.length })}>{steps.map((_, index) => <i key={index} className={index === step ? 'on' : index < step ? 'done' : ''} />)}</span>
        <button type="button" className="ob-skip" onClick={close}>{t('Skip')}</button>
      </header>
      <h2>{steps[step].title}</h2>
      <div className="ob-body" data-step={step + 1}>{steps[step].body}</div>
      <footer className="ob-foot">
        {step > 0 && <button type="button" className="desk-secondary" onClick={() => setStep(step - 1)}>{t('Back')}</button>}
        <span className="ob-gap" />
        <button type="button" className="desk-primary" onClick={() => last ? close() : setStep(step + 1)}>{last ? t('Finish') : t('Next')}{!last && <Icon name="arrow" size={14} />}</button>
      </footer>
    </div>
  </div>, document.body)
}
