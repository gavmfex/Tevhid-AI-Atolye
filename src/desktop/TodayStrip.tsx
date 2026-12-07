import { useEffect, useState } from 'react'
import type { WorkspaceEntity } from '../types'
import type { ServiceEvent } from './types'
import { entityHash, ISSUES_STEP } from '../lib/route'
import { api, isDesktop, onServiceEvent, useDesktop } from './client'
import { showChats } from './dock'
import { orderedChats } from './chatOrder'
import { Icon } from './Icons'
import { t } from '../i18n'
import './cards.css'

/** The to-do list fields this strip reads (the full shape lives in Issues.tsx). */
interface Issue { id: string; number: number; title: string; status: string; priority: number; projectId: string; sortOrder: number; suggested?: boolean; completedAt?: string }
interface IssueData { prefix: string; issues: Issue[] }

/** Read by the to-do screen (Issues.tsx): the issue to open once the list is on screen. */
export const OPEN_ISSUE = 'atolye.openIssue'
const MAX_CHIPS = 8
// Urgent first, "no priority" last, then the list's own order.
const rank = (issue: Issue) => [issue.priority || 5, issue.sortOrder] as const
const byRank = (a: Issue, b: Issue) => rank(a)[0] - rank(b)[0] || rank(a)[1] - rank(b)[1]

/** Opens a project's to-do list; with an issue, that issue's detail too. */
function openIssues(projectId: string | undefined, issue?: Issue) {
  if (!projectId) return
  try { if (issue) sessionStorage.setItem(OPEN_ISSUE, issue.id) } catch { /* yalnızca listeyi açar */ }
  window.location.hash = entityHash(projectId, ISSUES_STEP)
}

export function useIssueData() {
  const [data, setData] = useState<IssueData | null>(null)
  useEffect(() => {
    let live = true
    api<IssueData>('/issues').then(value => { if (live) setData(value) }).catch(() => { /* liste yoksa şerit boş kalır */ })
    const off = onServiceEvent((event: ServiceEvent) => { const next = (event as ServiceEvent & { issues?: IssueData }).issues; if (event.type === 'issues' && next) setData(next) })
    return () => { live = false; off() }
  }, [])
  return data
}

/** Home page "Today": to-do issues waiting for you and the ones being worked on. One click opens the issue. */
export default function TodayStrip({ entities }: { entities: WorkspaceEntity[] }) {
  const { sessions, connected } = useDesktop()
  const data = useIssueData()
  if (!isDesktop) return null
  const issues = (data?.issues ?? []).filter(item => !item.suggested)
  // In review = an AI finished and you should check it; todo = yours to start.
  const waiting = [...issues.filter(item => item.status === 'in_review').sort(byRank), ...issues.filter(item => item.status === 'todo').sort(byRank)]
  const working = issues.filter(item => item.status === 'in_progress').sort(byRank)
  const open = orderedChats(sessions)
  const fallback = entities.find(item => item.project && item.status !== 'archived')?.id
  const key = (issue: Issue) => `${data?.prefix || 'TOA'}-${issue.number}`
  const show = (issue?: Issue) => openIssues(issue?.projectId || fallback, issue)
  const chip = (issue: Issue) => <button key={issue.id} className="today-chip" onClick={() => show(issue)} title={`${key(issue)} · ${issue.title}`}><i className={`today-dot ${issue.status === 'in_progress' ? 'working' : 'waiting'}`} /><span>{issue.title}</span></button>
  const chips = (list: Issue[]) => <>{list.slice(0, MAX_CHIPS).map(chip)}{list.length > MAX_CHIPS && <button className="today-chip today-more" onClick={() => show()} title={t('Open the to-do list')}><span>{t('+{count} more', { count: list.length - MAX_CHIPS })}</span></button>}</>
  return <section className="today" aria-label={t('Today')}>
    <div className="today-group"><h3><i className="today-dot waiting" />{t('Waiting for you')}<b>{waiting.length}</b></h3><div>{waiting.length ? chips(waiting) : <small>{t('Nothing waiting.')}</small>}</div></div>
    <div className="today-group"><h3><i className="today-dot working" />{t('Working now')}<b>{working.length}</b></h3><div>{working.length ? chips(working) : <small>{t('No task is in progress.')}</small>}</div></div>
    <div className="today-group today-total"><h3>{t('Open chats')}<b>{open.length}</b></h3><div><button className="today-chip" disabled={!connected} onClick={() => showChats()}><Icon name="chats" size={14} /><span>{t('Show chats')}</span></button></div></div>
  </section>
}
