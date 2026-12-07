import { useCallback, useEffect, useState } from 'react'
import { api, reportError } from './client'
import { Icon } from './Icons'
import { t } from '../i18n'
import type { WorkspaceEntity } from '../types'
import { readyHash } from './routes'
import AiConnections from './AiConnections'
import './readiness.css'

// Hazırlık (2026-10-20): "is my computer ready for my own work?" One list of checks
// (desktop/service/readiness.mjs): the tools, the sign-ins, Unity and the agents' connections.
// What can be put right here has a button; the rest says what to do.
// 2026-10-24: the Workshop is a personal place again; team work (GitHub tasks, hand-in) was taken out.
// Bağlantılar (2026-10-23): the screen after the installer. Install and Sign in buttons open a PowerShell
// window where the person installs or signs in themselves; coming back to the Workshop checks again.

type State = 'ok' | 'warn' | 'missing' | 'info'
interface Check { group: 'tools' | 'accounts' | 'game' | 'connections'; id: string; title: string; state: State; detail: string; fix?: string; optional?: boolean }
interface Result { checks: Check[]; at: string; project: { id: string; title: string } | null }

const GROUPS: { id: Check['group']; label: string }[] = [
  { id: 'accounts', label: 'Your accounts' },
  { id: 'tools', label: 'This computer' },
  { id: 'game', label: 'The game' },
  { id: 'connections', label: 'Unity, Blender and agent connections' },
]
// In each group what is missing comes first, then what to look at; ready rows stay quiet below.
const ORDER: Record<State, number> = { missing: 0, warn: 1, info: 2, ok: 3 }
const MARK: Record<State, { icon: string; tone: string; label: string }> = {
  ok: { icon: 'check', tone: 'green', label: 'Ready' },
  warn: { icon: 'warning', tone: 'orange', label: 'Look at it' },
  missing: { icon: 'close', tone: 'pink', label: 'Missing' },
  info: { icon: 'help', tone: 'gray', label: 'Optional' },
}

/** The games among the cards (not archived, not the Workshop's own); the wanted one, else the first. */
function pickProject(projects: WorkspaceEntity[], wanted: string) {
  const games = projects.filter(item => item.status !== 'archived' && item.project?.kind !== 'workshop')
  return games.find(item => item.id === wanted) ?? games[0] ?? projects[0] ?? null
}

function ProjectPicker({ projects, current }: { projects: WorkspaceEntity[]; current: WorkspaceEntity }) {
  const games = projects.filter(item => item.status !== 'archived')
  if (games.length < 2) return <span className="tm-project">{current.title}</span>
  return <select className="tm-project" value={current.id} onChange={event => { window.location.hash = readyHash(event.target.value) }} aria-label={t('Project')}>
    {games.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
  </select>
}

export default function Readiness({ projects, project: wanted }: { projects: WorkspaceEntity[]; project: string }) {
  // The Workshop's own card is not a game: it has no Unity or engine checks.
  const games = projects.filter(item => item.project?.kind !== 'workshop')
  const project = pickProject(games, wanted)
  const [result, setResult] = useState<Result | null>(null)
  const [busy, setBusy] = useState<string | null>('load')
  // A window opened for an Install or Sign in: the check runs again when the person comes back.
  const [opened, setOpened] = useState<string | null>(null)
  const load = useCallback(async () => {
    setBusy('load')
    try { setResult(await api<Result>(`/readiness${project ? `?project=${encodeURIComponent(project.id)}` : ''}`)) } catch (error) { reportError(error) } finally { setBusy(null) }
  }, [project])
  useEffect(() => {
    const first = window.setTimeout(() => void load(), 0)
    return () => clearTimeout(first)
  }, [load])
  // Seen once: the Workshop no longer opens on this screen (DesktopApp.tsx).
  useEffect(() => { api('/readiness/seen', {}).catch(() => {}) }, [])
  useEffect(() => {
    if (!opened) return
    const back = () => void load()
    window.addEventListener('focus', back)
    return () => window.removeEventListener('focus', back)
  }, [opened, load])
  const fix = async (check: Check) => {
    // The MCP panel opens beside the screen (FilesRail listens for this).
    if (check.fix === 'mcp') { window.dispatchEvent(new CustomEvent('atolye-rail-panel', { detail: 'mcp' })); return }
    setBusy(check.id)
    try {
      const answer = await api<{ ok: boolean; opened?: boolean }>('/readiness/fix', { id: check.fix })
      if (answer.opened) setOpened(check.title); else await load()
    } catch (error) { reportError(error) } finally { setBusy(null) }
  }
  const FIX_LABEL: Record<string, string> = { lfs: t('Switch on'), 'git-name': t('Take it from GitHub'), mcp: t('See the connections') }
  const label = (id: string) => id.startsWith('install-') ? t('Install now') : id.startsWith('login-') ? t('Sign in') : FIX_LABEL[id] ?? t('Fix')
  const problems = result?.checks.filter(check => check.state === 'missing' || check.state === 'warn').length ?? 0
  return <div className="tm-root">
    <header className="tm-head">
      <h1>{t('Connections and setup')}</h1>
      {project && <ProjectPicker projects={games} current={project} />}
      <span className="tm-gap" />
      <button className="tm-btn" onClick={() => void load()} disabled={!!busy}><Icon name="refresh" size={14} />{busy === 'load' ? t('Checking…') : t('Check again')}</button>
    </header>
    <div className="rd-body">
      {result && <div className={`rd-sum ${problems ? 'warn' : 'ok'}`}><Icon name={problems ? 'warning' : 'check'} size={18} /><b>{problems ? t('{count} things to put right', { count: problems }) : t('Everything is ready.')}</b>
        <span>{problems ? t('In each part what is missing comes first, then what to look at.') : t('Tools, sign-in, the game and the connections look fine.')}</span></div>}
      {opened && <div className="rd-sum rd-opened"><Icon name="arrow" size={16} /><b>{t('A window opened for {name}.', { name: opened })}</b>
        <span>{t('Install or sign in there with your own account, close it, and come back: this list checks again by itself.')}</span></div>}
      <AiConnections accounts={(result?.checks ?? []).filter(check => check.group === 'accounts' && ['claude', 'codex'].includes(check.id))} busy={busy ?? ''} onFix={id => { const check = result?.checks.find(item => item.id === id); if (check) void fix(check) }} />
      {!result && <p className="tm-muted">{t('Checking…')}</p>}
      {result && GROUPS.map(group => { const list = result.checks.filter(check => check.group === group.id && !(group.id === 'accounts' && ['claude', 'codex'].includes(check.id))).sort((a, b) => ORDER[a.state] - ORDER[b.state]); return list.length ? <section key={group.id} className="rd-group">
        <h4>{group.id === 'game' && result.project ? result.project.title : t(group.label)}</h4>
        {list.map(check => <div key={check.id} className={`rd-row ${check.state}`}>
          <i className={`rd-mark ${MARK[check.state].tone}`} title={t(MARK[check.state].label)}><Icon name={MARK[check.state].icon} size={12} /></i>
          <div className="rd-text"><b>{check.title}{check.optional && <small> · {t('optional')}</small>}</b><span>{check.detail}</span></div>
          {check.fix && check.state !== 'ok' && <button className="tm-btn" disabled={!!busy} onClick={() => void fix(check)}>{busy === check.id ? t('Working…') : label(check.fix)}</button>}
        </div>)}
      </section> : null })}
      {result && <p className="tm-muted">{t('Checked {time}. Nothing here calls an AI or changes the game; the buttons change only this computer’s settings.', { time: new Date(result.at).toLocaleTimeString('tr', { hour: '2-digit', minute: '2-digit' }) })}</p>}
    </div>
  </div>
}
