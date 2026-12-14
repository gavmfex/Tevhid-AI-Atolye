import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { PRODUCT_NAME } from '@/lib/product'
import { entityHash, ASSETS_STEP, ISSUES_STEP, PLAN_STEP } from '../lib/route'
import { api, queueDraft, reportError, useDesktop } from './client'
import { Icon, BrandMark } from './Icons'
import { BeyinFace } from './BeyinFace'
import { openBeyinBox, sendToBeyin } from './beyinChat'
import { beyinOf } from './beyinStatus'
import { showBeyinReport } from './beyinTeam'
import { requestNewChat } from './dock'
import { ONBOARDING_EVENT } from './onboardingEvent'
import { WORKNET_ID } from './workNetRoute'
import { CHAT_LABELS_ID } from './chatLabelsRoute'
import { ULTRA_ID } from './ultraRoute'
import { PLANS_ID } from './planRoute'
import { PROTOTYPES_ID, prototypeHash } from './PrototypeShelf'
import { readyHash } from './routes'
import IntroAnimation from './IntroAnimation'
import { t } from '../i18n'
import './onboarding.css'

// Etiketler ve kısayollar (2026-12-14): a short step before Beyin, on the Labels page, in both tours: what labels are
// for and the few keys worth knowing on day one; Ctrl+/ in Chats shows the rest (ChatKeys.tsx).
// İlk açılış (2026-12-11): the first tour is Welcome → Connect Claude → Connect Codex → Meet Beyin. The first Beyin
// opens by itself as soon as an agent is signed in (first-beyin.mjs), and Beyin's step, on the Command Center with
// its chat open, sends it "Bana Atölye'yi tanıt" by itself, once: the user learns the Workshop from Beyin's answer.
// The screen-by-screen tour below (2026-12-10) is the second tour, opened from a link.
// İlk açılış animasyonu (2026-12-11): the first tour, on the first run and from Settings › General alike, opens with
// the short film of IntroAnimation.tsx; its "Skip the introduction" or "Let's start" hands over to Welcome.
// İlk açılış tanıtımı (2026-12-10): a guided tour on the very first run. Each step opens its screen (the address
// changes as a click in the left menu would), rings the menu row or button it is about and explains it in a small
// card beside it, with Back, Next and Skip. Beyin, the Workshop's strongest part, gets a larger card of its own.
// Steps about a project's sections (To-do, Assets, Plan Net) open the chosen project's, else the first project's;
// without a project they only explain. A row the user hid, or a menu folded away in a narrow window, leaves the
// card in the middle. Skipped or finished once, the service remembers it (readiness.mjs, onboarding-seen.json);
// Settings › General starts it again. Automated browsers (UI tests) never get it unless a test asks with
// localStorage 'atolye.onboarding.test'.

interface Agent { name: string; title: string; installed: boolean; signedIn: boolean; install: string; login: string; fix: string | null }
interface Project { id: string }
type Mode = 'start' | 'screens'
interface FirstBeyin { beyin: string | null; opened: boolean; reason: 'exists' | 'opened' | 'no-agent' | 'done' | 'idle' }
/** The tour's Beyin step: the introduction was sent by itself ('sent'), or Beyin was there before ('manual'). */
type Intro = 'pending' | 'sent' | 'manual'
interface Step {
  key: string
  title: string
  body: ReactNode
  /** The address the step opens; undefined leaves the screen as it is. */
  route?: string
  /** Where the ring goes: the first of these that is on screen. */
  target?: string[]
  /** Beyin's steps: a wider card with an accent. */
  wide?: boolean
  /** A set-up step that is done (an agent signed in): its dot turns green and Next says so. */
  done?: boolean
  /** The step's own main button, in place of Next. */
  primary?: { label: string; icon?: string; run: () => void; disabled?: boolean }
  /** A quieter button beside it ("Not now"). */
  secondary?: { label: string; run: () => void }
}

const automated = () => { try { return navigator.webdriver && localStorage.getItem('atolye.onboarding.test') !== '1' } catch { return navigator.webdriver } }
const row = (href: string) => `.work-sidebar a.ws-row[href="${href}"]`
const rowEnding = (end: string) => `.work-sidebar a.ws-row[href$="${end}"]`
const CONNECTIONS_ROW = '.work-sidebar a.ws-row[href^="#/hazirlik"]'
const BEYIN_PANEL = '#ultra-beyin-chat'
const beyinPanelOpen = () => !!document.querySelector(BEYIN_PANEL)
/** The message the last step sends to Beyin: Beyin introduces the Workshop itself (its own instructions know how). */
const INTRODUCE = () => t('Introduce the Workshop to me')

/** The first target that is really on screen (not hidden, not slid away with a folded menu). */
function findTarget(selectors: string[] | undefined): DOMRect | null {
  for (const selector of selectors ?? []) {
    for (const element of document.querySelectorAll(selector)) {
      const rect = element.getBoundingClientRect()
      if (rect.width > 2 && rect.height > 2 && rect.right > 0 && rect.bottom > 0 && rect.left < window.innerWidth && rect.top < window.innerHeight) return rect
    }
  }
  return null
}
const sameRect = (a: DOMRect | null, b: DOMRect | null) => a === b || (!!a && !!b && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height)

/** The project the tour shows: the one chosen in the menu if it still exists, else the first. */
async function loadProject(): Promise<Project | null> {
  const { entities = [] } = await api<{ entities?: { id: string; project?: unknown; status?: string }[] }>('/workspace')
  const projects = entities.filter(item => item.project && item.status !== 'archived')
  let chosen: string | null = null
  try { chosen = localStorage.getItem('atolye.project') } catch { /* none */ }
  return projects.find(item => item.id === chosen) ?? projects[0] ?? null
}

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  const copy = () => navigator.clipboard.writeText(text).then(() => { setDone(true); window.setTimeout(() => setDone(false), 1400) }).catch(reportError)
  return <span className="ob-cmd"><code>{text}</code><button type="button" className="desk-icon" onClick={copy} title={t('Copy')} aria-label={t('Copy')}><Icon name={done ? 'check' : 'doc'} size={14} /></button></span>
}

/** Claude Code and Codex: installed and signed in, checked while the tour is open and again when the window comes back. */
function useAgents(open: boolean) {
  const [agents, setAgents] = useState<Agent[] | null>(null)
  const [busy, setBusy] = useState('')
  const load = useCallback(async () => {
    setBusy(value => value || 'load')
    try { const list = (await api<{ agents: Agent[] }>('/readiness/agents')).agents; setAgents(list); return list } catch (error) { reportError(error); return null } finally { setBusy(value => value === 'load' ? '' : value) }
  }, [])
  useEffect(() => {
    if (!open) return
    const first = window.setTimeout(() => void load(), 0)
    // A window opened for an install or a sign-in: coming back checks again.
    const back = () => void load()
    window.addEventListener('focus', back)
    return () => { clearTimeout(first); window.removeEventListener('focus', back) }
  }, [open, load])
  const fix = useCallback(async (agent: Agent) => {
    if (!agent.fix) return
    setBusy(agent.name)
    try { await api('/readiness/fix', { id: agent.fix }) } catch (error) { reportError(error) } finally { setBusy('') }
  }, [])
  return { agents, busy, load, fix }
}

/** One agent's row: its state, the button that installs or signs in, and the commands to do it by hand. */
function AgentRow({ agent, busy, fix, load }: { agent: Agent | undefined; busy: string; fix: (agent: Agent) => void; load: () => void }) {
  if (!agent) return <p className="ob-muted">{t('Checking…')}</p>
  return <>
    <div className={`ob-agent${agent.signedIn ? ' on' : ''}`} data-agent={agent.name}>
      <div className="ob-agent-head">
        <i className={`ob-lamp ${agent.signedIn ? 'ok' : agent.installed ? 'warn' : 'off'}`} />
        <b>{agent.title}</b>
        <span>{agent.signedIn ? t('Installed and signed in') : agent.installed ? t('Installed, not signed in') : t('Not installed')}</span>
        {agent.fix && <button type="button" className="desk-secondary" disabled={!!busy} onClick={() => fix(agent)}>{busy === agent.name ? t('Working…') : agent.installed ? t('Sign in') : t('Install now')}</button>}
      </div>
      {!agent.signedIn && <div className="ob-agent-how">
        <small>{agent.installed ? t('Or sign in from a terminal:') : t('Or install from a terminal, then sign in:')}</small>
        {!agent.installed && <Copy text={agent.install} />}
        <Copy text={agent.login} />
      </div>}
    </div>
    {agent.signedIn
      ? <p className="ob-ok" data-connected><Icon name="check-circle" size={15} />{t('Connected. This step is done.')}</p>
      : <button type="button" className="ob-refresh" onClick={load} disabled={!!busy}><Icon name="refresh" size={13} />{busy === 'load' ? t('Checking…') : t('Check again')}</button>}
  </>
}

/**
 * The top of the welcome step. An animated introduction is being designed as a mockup (2026-12-11); when it lands it
 * takes this place, and the rest of the tour stays as it is.
 */
function WelcomeHero() {
  return <div className="ob-hero" data-onboarding-hero><BrandMark size={56} /></div>
}

const BEYIN_DOES = [
  { icon: 'chats', text: 'Splits a job into chats, hands each one out and gives it its first message.' },
  { icon: 'net-down', text: 'Follows them: a chat that finishes or asks something tells Beyin.' },
  { icon: 'list', text: 'Works through the To-do list: moves items along and leaves them notes.' },
  { icon: 'refresh', text: 'Chats cut off when the Workshop closed go on when it opens, and Beyin sees which.' },
  { icon: 'doc', text: 'Writes the work report every evening.' },
]

/** The keys worth knowing on day one; the full list is Ctrl+/ in Chats (ChatKeys.tsx). Ctrl on every system. */
const FIRST_KEYS: [string, string][] = [
  ['Ctrl+K', 'Search, or write a new job'],
  ['Ctrl+Shift+T', 'New chat'],
  ['Ctrl+Shift+L', 'Label the open chat'],
  ['Esc', 'Stop the agent'],
  ['Ctrl+/', 'All shortcuts (in Chats)'],
]

/** Labels and the first shortcuts: one short step in both tours, on the Labels page. */
function labelsStep(): Step {
  return { key: 'labels', title: t('Labels and shortcuts'), route: `#/${CHAT_LABELS_ID}`, target: [row(`#/${CHAT_LABELS_ID}`)], body: <>
    <p className="ob-lead">{t('Labels keep your chats in order: give one a priority, a kind of work or a note of your own. They show as small icons on the chat\'s row, and the list filters by them. Groups and labels are arranged on this page.')}</p>
    <dl className="ob-keys" data-onboarding-keys>{FIRST_KEYS.map(([combo, label]) => <div key={combo}><dt>{t(label)}</dt><dd><kbd>{combo}</kbd></dd></div>)}</dl>
  </> }
}

/** The screens one by one (the tour of 2026-12-10), now a second tour the last step of the first one offers. */
function screenSteps(project: Project | null, close: () => void): Step[] {
  const noProject = !project && <p className="ob-muted">{t('Add a project and it shows in the left menu, under the project.')}</p>
  return [
    { key: 'home', title: t('Home page'), route: '#', target: [row('#')], body: <p className="ob-lead">{t('Every screen one step away, your last working day and notes. The left menu leads everywhere.')}</p> },
    { key: 'chats', title: t('Chats'), route: `#/${WORKNET_ID}`, target: [row(`#/${WORKNET_ID}`)], body: <p className="ob-lead">{t('Give work to Claude Code or Codex and follow every answer. Each chat runs on its own; the number on the row is the chats waiting for you.')}</p> },
    { key: 'beyin', title: t('Workshop Brain (Beyin)'), wide: true, target: ['.voice-dock .voice-nose'], body: <>
      <div className="ob-beyin-head"><BeyinFace size={44} /><p className="ob-lead"><b>{t('The most effective part of the Workshop.')}</b> {t('Beyin is a chat you lead: you tell it the goal, it runs the work.')}</p></div>
      <ul className="ob-beyin-list">{BEYIN_DOES.map(item => <li key={item.icon}><i><Icon name={item.icon} size={14} /></i><span>{t(item.text)}</span></li>)}</ul>
      <p className="ob-muted">{t('Its box is the face at the bottom left; any Claude or Codex chat can take its place from its menu in Chats.')}</p>
      <button type="button" className="ob-inline" onClick={openBeyinBox}><Icon name="chats" size={13} />{t('Open the Beyin box')}</button>
    </> },
    { key: 'command', title: t('Command Center'), route: `#/${ULTRA_ID}`, target: [row(`#/${ULTRA_ID}`)], body: <p className="ob-lead">{t('All running chats and Beyin\'s team on one map: what works, what waits for you. Open any chat beside it and answer there.')}</p> },
    labelsStep(),
    { key: 'todo', title: t('To-do'), route: project ? entityHash(project.id, ISSUES_STEP) : '#', target: [rowEnding('/yapilacaklar')], body: <>
      <p className="ob-lead">{t('Work for later, in lists you can sort and close. Tick items and they run one after another, each in a new chat, even while you are away.')}</p>
      {noProject}
    </> },
    { key: 'plan', title: t('Plan Net'), route: project ? entityHash(project.id, PLAN_STEP) : `#/${PLANS_ID}`, target: [rowEnding('/plan'), row(`#/${PLANS_ID}`)], body: <p className="ob-lead">{t('Each project\'s plan: the idea, the road and its sections as cards. The agents read it and keep it up to date when you ask.')}</p> },
    { key: 'assets', title: t('Assets'), route: project ? entityHash(project.id, ASSETS_STEP) : '#', target: [rowEnding('/varliklar')], body: <>
      <p className="ob-lead">{t('Everything the project is made of, sorted by kind: pictures, models, sounds and their pages.')}</p>
      {noProject}
    </> },
    { key: 'prototypes', title: t('Prototypes and Mockups'), route: prototypeHash(undefined, project?.id), target: ['.asset-tabs', row(`#/${PROTOTYPES_ID}`), '.work-sidebar a.ws-row[href^="#/maketler"]'], body: <p className="ob-lead">{t('Small playable prototypes and screen mockups the agents build, ready to open and compare. They are tabs of Assets.')}</p> },
    { key: 'start', title: t('Start working'), target: ['.work-sidebar .ws-foot > .ws-tool:last-child'], body: <>
      <p className="ob-lead">{t('Add the folder you want to work in, or open a chat straight away.')}</p>
      <div className="ob-start">
        <button type="button" className="ob-start-btn" data-onboarding-project onClick={() => { close(); window.dispatchEvent(new CustomEvent('atolye-rail-panel', { detail: 'projects' })) }}><i><Icon name="projects" size={18} /></i><b>{t('Create your first project')}</b><span>{t('Choose a folder; it gets a card and its own chats.')}</span></button>
        <button type="button" className="ob-start-btn" data-onboarding-chat onClick={() => { close(); requestNewChat() }}><i><Icon name="compose" size={18} /></i><b>{t('Open your first chat')}</b><span>{t('Pick an agent and write what you want done.')}</span></button>
      </div>
      <p className="ob-muted">{t('This tour starts again from Settings › General (the gear at the bottom left).')}</p>
    </> },
  ]
}

const GAP = 14, EDGE = 12

/** Where the card stands: beside the ring (right of it, else left), under or over a wide one, else in the middle. */
function placeCard(rect: DOMRect | null, card: { width: number; height: number }): CSSProperties {
  const { innerWidth: width, innerHeight: height } = window
  const clampLeft = (left: number) => Math.min(Math.max(EDGE, left), width - card.width - EDGE)
  const clampTop = (top: number) => Math.max(EDGE, Math.min(top, height - card.height - EDGE))
  if (!rect) return { left: Math.max(EDGE, (width - card.width) / 2), top: Math.max(EDGE, (height - card.height) / 2) }
  const middle = rect.top + rect.height / 2 - 40
  if (width - rect.right - GAP - EDGE >= card.width) return { left: rect.right + GAP, top: clampTop(middle) }
  if (rect.left - GAP - EDGE >= card.width) return { left: rect.left - GAP - card.width, top: clampTop(middle) }
  if (height - rect.bottom - GAP - EDGE >= card.height) return { left: clampLeft(rect.left), top: rect.bottom + GAP }
  return { left: clampLeft(rect.left), top: clampTop(rect.top - GAP - card.height) }
}

export default function Onboarding() {
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<Mode>('start')
  const [step, setStep] = useState(0)
  const [project, setProject] = useState<Project | null>(null)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const [size, setSize] = useState({ width: 380, height: 260 })
  const [first, setFirst] = useState<FirstBeyin | null>(null)
  const [sending, setSending] = useState(false)
  const [intro, setIntro] = useState<Intro>('pending')
  const [film, setFilm] = useState(false)
  const card = useRef<HTMLDivElement>(null)
  const { sessions } = useDesktop()
  const beyin = beyinOf(sessions)
  const { agents, busy, load, fix } = useAgents(open && mode === 'start')
  const claude = agents?.find(agent => agent.name === 'claude'), codex = agents?.find(agent => agent.name === 'codex')
  const anyAgent = !!agents?.some(agent => agent.signedIn)

  // İlk Beyin (desktop/service/first-beyin.mjs): with an agent signed in and no Beyin yet, the service opens one, once.
  // `ask` only from the user's own click; the tour asks again when an agent was connected on its way.
  // `waiting`: a later launch, which only acts while a first run still waits for an agent.
  // A later check answers 'exists' for the Beyin this tour just opened: keep 'opened', so its step still says so.
  const ensureBeyin = useCallback((how: { ask?: boolean; waiting?: boolean } = {}) => api<FirstBeyin>('/beyin/first', how)
    .then(value => setFirst(previous => previous?.opened && previous.beyin === value.beyin ? previous : value))
    .catch(error => { if (how.ask) reportError(error) }), [])
  const start = useCallback(() => {
    setMode('start'); setStep(0); setOpen(false); setFilm(true); setIntro('pending')
    loadProject().then(setProject).catch(() => setProject(null))
    void ensureBeyin()
  }, [ensureBeyin])
  useEffect(() => {
    if (!automated()) api<{ seen: boolean }>('/readiness/tour').then(value => { if (!value.seen) start(); else void ensureBeyin({ waiting: true }) }).catch(() => {})
    const show = (event: Event) => {
      if ((event as CustomEvent).detail !== 'screens') return start()
      setFilm(false); setMode('screens'); setStep(0); setOpen(true)
      loadProject().then(setProject).catch(() => setProject(null))
    }
    window.addEventListener(ONBOARDING_EVENT, show)
    return () => window.removeEventListener(ONBOARDING_EVENT, show)
  }, [start, ensureBeyin])
  const close = useCallback(() => { setOpen(false); api('/readiness/tour', {}).catch(() => {}) }, [])
  const screens = useCallback(() => { setMode('screens'); setStep(0) }, [])
  const filmDone = useCallback(() => { setFilm(false); setOpen(true) }, [])

  // Still waiting for an agent: the moment one signs in (in the tour, or later when the window comes back after a
  // sign-in elsewhere) the first Beyin opens. The service keeps it to once.
  const waitingAgent = first?.reason === 'no-agent' && !beyin
  useEffect(() => { if (waitingAgent && anyAgent) void ensureBeyin() }, [waitingAgent, anyAgent, ensureBeyin])
  useEffect(() => {
    if (!waitingAgent || open) return
    const back = () => void ensureBeyin()
    window.addEventListener('focus', back)
    return () => window.removeEventListener('focus', back)
  }, [waitingAgent, open, ensureBeyin])

  // The first tour: set up (Claude, Codex), labels and shortcuts, then Beyin on the Command Center, then Beyin
  // introduces the Workshop.
  const startSteps = (): Step[] => {
    const next = () => setStep(value => value + 1)
    const connect = (key: string, agent: Agent | undefined): Step => ({
      key, title: key === 'claude' ? t('Connect Claude') : t('Connect Codex'), route: readyHash(), target: [`.ai-card[data-agent="${key}"]`, CONNECTIONS_ROW], done: !!agent?.signedIn,
      body: <>
        <p className="ob-lead">{key === 'claude' ? t('Chats and Beyin run on Claude Code or Codex, with your own account. Install Claude Code and sign in here.') : t('Codex is the second agent: some work goes better with it, and Beyin can hand it out. One agent is enough to start.')}</p>
        <AgentRow agent={agent} busy={busy} fix={item => void fix(item)} load={() => void load()} />
      </>,
      primary: agent?.signedIn ? undefined : { label: t('I connected it'), icon: 'check', run: () => { void load(); next() } },
      secondary: agent?.signedIn ? undefined : { label: t('Not now'), run: next },
    })
    const opening = !beyin && (first === null || first.opened || first.reason === 'no-agent')
    const agentName = beyin?.agent === 'codex' ? 'Codex' : 'Claude'
    const beyinState = beyin ? intro === 'sent' ? <div data-onboarding-sent>
        {first?.opened && first.beyin === beyin.id && <p className="ob-ok"><Icon name="check-circle" size={15} />{t('Your Beyin chat opened with {agent}.', { agent: agentName })}</p>}
        <p className="ob-lead"><b>{t('Beyin is introducing the Workshop to you now.')}</b> {t('Read its answer on the right and ask it anything; it knows every screen.')}</p>
      </div> : intro === 'manual' ? <>
        <p className="ob-lead">{t('Ask Beyin to show you round: it knows every screen and answers your questions as you go.')}</p>
        <button type="button" className="ob-ask" data-onboarding-ask disabled={sending} onClick={() => void introduce()}><BeyinFace size={22} /><b>{INTRODUCE()}</b><Icon name="send" size={16} /></button>
        <p className="ob-muted">{t('One click sends it to Beyin. Finish leaves it ready in Beyin\'s message box.')}</p>
      </> : <p className="ob-muted">{t('Opening your Beyin chat…')}</p>
      : opening && anyAgent ? <p className="ob-muted">{t('Opening your Beyin chat…')}</p>
      : !anyAgent ? <>
        <p className="ob-lead"><b>{t('Beyin needs Claude or Codex.')}</b> {t('Connect one and Beyin opens here by itself.')}</p>
        <button type="button" className="ob-inline" onClick={() => setStep(1)}><Icon name="arrow" size={13} />{t('Back to connecting')}</button>
      </> : <>
        <p className="ob-lead">{t('There is no Beyin chat now. Open one and it leads your chats from here.')}</p>
        <button type="button" className="ob-inline" data-onboarding-beyin onClick={() => void ensureBeyin({ ask: true })}><BeyinFace size={16} />{t('Open a Beyin chat')}</button>
      </>
    return [
      { key: 'welcome', title: t('Welcome to {name}', { name: PRODUCT_NAME }), body: <>
        <WelcomeHero />
        <p className="ob-lead">{t('A workplace for making things with AI agents. You give work to Claude Code and Codex, follow it as it happens and keep everything it makes in one place.')}</p>
        <ol className="ob-road">
          <li><i>1</i><span>{t('Connect Claude and Codex')}</span></li>
          <li><i>2</i><span>{t('Labels and the first shortcuts')}</span></li>
          <li><i>3</i><span>{t('Beyin opens on the Command Center')}</span></li>
          <li><i>4</i><span>{t('Beyin shows you the Workshop')}</span></li>
        </ol>
        <p className="ob-muted">{t('You can skip it now and start it again from Settings › General.')}</p>
      </> },
      connect('claude', claude),
      connect('codex', codex),
      labelsStep(),
      // Beyin, the Workshop's strongest part, on the Command Center with its chat open: the introduction goes by itself.
      { key: 'beyin', title: t('Meet Beyin'), route: `#/${ULTRA_ID}`, wide: true, target: [BEYIN_PANEL], body: <>
        <div className="ob-beyin-head"><BeyinFace size={44} /><p className="ob-lead"><b>{t('The most effective part of the Workshop.')}</b> {t('Beyin is a chat you lead: you tell it the goal, it runs the work.')}</p></div>
        <ul className="ob-beyin-list">{BEYIN_DOES.slice(0, 3).map(item => <li key={item.icon}><i><Icon name={item.icon} size={14} /></i><span>{t(item.text)}</span></li>)}</ul>
        {beyinState}
        <button type="button" className="ob-inline quiet" onClick={screens}><Icon name="screens" size={13} />{t('Show me the screens one by one instead')}</button>
      </> },
    ]
  }
  // The last step's button: the message goes to Beyin and the tour ends; Finish leaves it in the box instead.
  const introduce = async () => {
    if (!beyin) return
    setSending(true)
    try { await sendToBeyin(beyin, INTRODUCE(), null); setIntro('sent') } catch (error) { reportError(error) } finally { setSending(false) }
  }
  const finish = useCallback(() => { if (mode === 'start' && beyin && intro === 'manual') queueDraft(beyin.id, INTRODUCE()); close() }, [mode, beyin, intro, close])

  const list = mode === 'start' ? startSteps() : screenSteps(project, close)
  const current = list[Math.min(step, list.length - 1)]
  const last = step >= list.length - 1
  const go = useCallback((next: number) => setStep(Math.max(0, Math.min(next, list.length - 1))), [list.length])

  // Opening the step's screen, as the menu would.
  useEffect(() => {
    if (!open || current.route === undefined) return
    const hash = window.location.hash || '#'
    if (current.route !== hash) window.location.hash = current.route
  }, [open, current.route])

  // Reaching Beyin's step: its chat opens beside the card, an agent connected on the way may now open the first Beyin
  // (still once only), and the first Beyin gets "Introduce the Workshop to me" by itself, once (the service decides:
  // a Beyin the user had before gets the button instead).
  const key = open ? `${mode}:${current.key}` : ''
  useEffect(() => {
    if (key !== 'start:beyin') return
    if (!beyin) { void ensureBeyin(); return }
    const timer = beyinPanelOpen() ? 0 : window.setTimeout(() => showBeyinReport(), 300)
    return () => clearTimeout(timer)
  }, [key, beyin?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const asked = useRef('')
  useEffect(() => {
    if (key !== 'start:beyin' || !beyin || intro !== 'pending' || asked.current === beyin.id) return
    asked.current = beyin.id
    api<{ sent: boolean }>('/beyin/first', { introduce: INTRODUCE() }).then(value => setIntro(value.sent ? 'sent' : 'manual'), error => { reportError(error); setIntro('manual') })
  }, [key, beyin, intro])

  // The ring follows its target while screens load and the menu moves.
  const targets = (current.target ?? []).join('\n')
  useEffect(() => {
    if (!open) return
    const follow = () => setRect(previous => { const next = findTarget(targets ? targets.split('\n') : []); return sameRect(previous, next) ? previous : next })
    const first = window.setTimeout(follow, 0)
    const timer = window.setInterval(follow, 200)
    window.addEventListener('resize', follow)
    return () => { clearTimeout(first); clearInterval(timer); window.removeEventListener('resize', follow) }
  }, [open, targets])

  // The card's own size, to keep it beside the ring and inside the window.
  useEffect(() => {
    const element = card.current
    if (!open || !element) return
    const observer = new ResizeObserver(() => setSize(previous => previous.width === element.offsetWidth && previous.height === element.offsetHeight ? previous : { width: element.offsetWidth, height: element.offsetHeight }))
    observer.observe(element)
    return () => observer.disconnect()
  }, [open])

  useEffect(() => {
    if (!open) return
    const press = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      if (event.key === 'Escape') close()
      else if (event.key === 'ArrowRight' && !last) go(step + 1)
      else if (event.key === 'ArrowLeft' && step > 0) go(step - 1)
    }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  }, [open, close, go, step, last])

  if (film) return <IntroAnimation onDone={filmDone} />
  if (!open) return null
  const pad = 5
  const primary = current.primary
  return createPortal(<div className={`ob-tour${rect ? ' ringed' : ''}`}>
    {rect ? <div className="ob-ring" style={{ left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }} aria-hidden="true" /> : <div className="ob-shade" aria-hidden="true" />}
    <div ref={card} className={`ob-card${current.wide ? ' wide' : ''}`} style={placeCard(rect, size)} role="dialog" aria-modal="false" aria-label={t('Welcome tour')} data-step={current.key} data-mode={mode}>
      <header className="ob-head">
        <span className="ob-count">{mode === 'screens' ? t('Screens · {step} of {count}', { step: step + 1, count: list.length }) : t('Step {step} of {count}', { step: step + 1, count: list.length })}</span>
        <button type="button" className="ob-skip" onClick={close}>{t('Skip')}</button>
      </header>
      <h2>{current.wide && <span className="ob-tag">{t('Most effective')}</span>}{current.title}{current.done && <span className="ob-done"><Icon name="check" size={12} />{t('Connected')}</span>}</h2>
      <div className="ob-body">{current.body}</div>
      <footer className="ob-foot">
        <span className="ob-dots" aria-hidden="true">{list.map((item, index) => <i key={item.key} className={index === step ? 'on' : item.done ? 'ok' : index < step ? 'done' : ''} />)}</span>
        <span className="ob-gap" />
        {current.secondary ? <button type="button" className="desk-secondary" onClick={current.secondary.run}>{current.secondary.label}</button>
          : step > 0 && <button type="button" className="desk-secondary" onClick={() => go(step - 1)}>{t('Back')}</button>}
        {primary ? <button type="button" className="desk-primary" disabled={primary.disabled} onClick={primary.run}>{primary.label}{primary.icon && <Icon name={primary.icon} size={14} />}</button>
          : <button type="button" className="desk-primary" onClick={() => last ? finish() : go(step + 1)}>{last ? t('Finish') : t('Next step')}{!last && <Icon name="arrow" size={14} />}</button>}
      </footer>
    </div>
  </div>, document.body)
}
