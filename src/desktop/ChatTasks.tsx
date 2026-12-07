import { useEffect, useState } from 'react'
import { api } from './client'
import { Icon } from './Icons'
import { relativeTime } from './chatChoices'
import type { ChatSession } from './types'
import { helperModel } from './workNetLook'
import { t } from '../i18n'

// Claude Code's tasks pane beside a visual chat: the background work running inside it (sub-agents, shell
// commands, workflows). A row opens its details: a sub-agent's task and report, a command's latest output
// (read again while it runs); a running one can be stopped.

export type ChatTask = { id: string; type: string; kind: string | null; description: string; prompt: string; toolUseId: string | null; background: boolean; status: 'running' | 'completed' | 'failed' | 'stopped'; startedAt: string; endedAt: string | null; summary: string; lastTool: string | null; usage: { total_tokens: number; tool_uses: number; duration_ms: number } | null; hidden: boolean; steps?: TaskStep[] }
type TaskStep = { id: string; text?: string; tool?: string; detail?: string; state?: 'running' | 'done' | 'failed' }
const kinds: Record<string, [string, string]> = { local_agent: ['tree', 'Sub-agent'], local_bash: ['terminal', 'Command'], local_workflow: ['list', 'Workflow'], monitor: ['eye', 'Monitor'] }
const states: Record<ChatTask['status'], string> = { running: 'Running', completed: 'Done', failed: 'Failed', stopped: 'Stopped' }
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

function TaskOutput({ chatId, task }: { chatId: string; task: ChatTask }) {
  const [output, setOutput] = useState<string | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true, timer = 0
    const read = () => api<{ output: string }>(`/gui/${chatId}/task`, { action: 'output', taskId: task.id }).then(value => { if (live) { setOutput(value.output); setError('') } }, reason => { if (live) setError(message(reason)) })
      .finally(() => { if (live && task.status === 'running') timer = window.setTimeout(read, 2000) })
    void read()
    return () => { live = false; clearTimeout(timer) }
  }, [chatId, task.id, task.status])
  if (error) return <p className="agent-task-note">{error}</p>
  return <pre className="agent-task-output">{output === null ? t('Loading…') : output || t('No output yet.')}</pre>
}

export default function ChatTasks({ session, tasks, close }: { session: ChatSession; tasks: ChatTask[]; close: () => void }) {
  const chatId = session.id
  const [open, setOpen] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 15000); return () => clearInterval(timer) }, [])
  const shown = tasks.filter(task => !task.hidden).sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running') || b.startedAt.localeCompare(a.startedAt))
  const stop = (task: ChatTask) => api(`/gui/${chatId}/task`, { action: 'stop', taskId: task.id }).then(() => setNote(t('Stopping: {name}', { name: task.description || task.id })), reason => setNote(message(reason)))
  return <section className="agent-tasks" aria-label={t('Background tasks')}>
    <header className="agent-side-head">
      <strong>{t('Background tasks')}</strong>
      <span className="agent-tasks-count">{t('{n} running', { n: shown.filter(task => task.status === 'running').length })}</span>
      <button className="desk-icon" onClick={close} title={`${t('Close')} · Esc`} aria-label={t('Close')}><Icon name="close" size={14} /></button>
    </header>
    {note && <p className="agent-file-note" role="status">{note}</p>}
    {!shown.length ? <p className="agent-side-empty">{t('Sub-agents and commands the agent runs in the background show here.')}</p> : <ul className="agent-task-list">
      {shown.map(task => {
        const [icon, label] = kinds[task.type] || ['bolt', 'Task']
        const expanded = open === task.id
        const helper = session.helpers?.find(item => item.id === task.toolUseId)
          || session.helpers?.find(item => item.agentId === task.id)
        const model = helper && helperModel(helper, session)
        return <li key={task.id} className={`agent-task ${task.status}`}>
          <button className="agent-task-row" onClick={() => setOpen(expanded ? null : task.id)} aria-expanded={expanded}>
            <Icon name={icon} size={14} />
            <span className="agent-task-name"><b>{task.description || t(label)}</b><small>{t(label)}{model ? ` · ${model}` : ''}{task.kind && task.kind !== 'general-purpose' ? ` · ${task.kind}` : ''}{task.background ? ` · ${t('in the background')}` : ''} · {relativeTime(task.startedAt, now)}</small></span>
            <span className={`agent-task-state ${task.status}`}>{task.status === 'running' && <i className="agent-spinner" />}{t(states[task.status])}</span>
          </button>
          {task.status === 'running' && (task.summary || task.lastTool) && !expanded && <p className="agent-task-now">{task.summary || t('Using {tool}', { tool: task.lastTool || '' })}</p>}
          {expanded && <div className="agent-task-detail">
            {task.usage && <p className="agent-task-note">{t('{tools} steps · {tokens} tokens · {seconds} s', { tools: task.usage.tool_uses, tokens: task.usage.total_tokens.toLocaleString(), seconds: Math.round(task.usage.duration_ms / 1000) })}</p>}
            {task.prompt && <><h5>{t('Task')}</h5><p className="agent-task-text">{task.prompt}</p></>}
            {task.type === 'local_bash' || task.type === 'monitor' ? <><h5>{t('Output')}</h5><TaskOutput chatId={chatId} task={task} /></>
              : task.summary && <><h5>{task.status === 'running' ? t('Now') : t('Report')}</h5><p className="agent-task-text">{task.summary}</p></>}
            {!!task.steps?.length && <><h5>{t('Steps')}</h5><ol className="agent-task-steps">
              {task.steps.map(step => step.text ? <li key={step.id} className="said">{step.text}</li>
                : <li key={step.id} className={step.state}>{step.state === 'running' && task.status === 'running' ? <i className="agent-spinner" /> : <i className="agent-task-dot" />}<b>{step.tool}</b>{step.detail && <span title={step.detail}>{step.detail}</span>}</li>)}
            </ol></>}
            {task.status === 'running' && <button className="agent-task-stop" onClick={() => void stop(task)}><Icon name="stop" size={12} />{t('Stop')}</button>}
          </div>}
        </li> })}
    </ul>}
  </section>
}
