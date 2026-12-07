import { AgentLogo } from './Icons'
import { chatActivityLabel, chatPhase, helperAgents } from './chatActivity'
import type { ChatSession } from './types'

export default function SessionLogo({ session, size = 17 }: { session: ChatSession; size?: number }) {
  const working = session.status === 'running' && session.activity === 'working'
  const waiting = !session.unread && session.activity === 'waiting'
  // A question still comes first; a result stays unread until the chat's sub-agents have finished too.
  const helpers = !waiting && session.status === 'running' ? helperAgents(session) : []
  // Work left in the background (a server can run for hours) gets the chat's own dot and holds no result back.
  const background = !waiting && session.status === 'running' && !!session.backgroundTasks && !helpers.includes(session.agent)
  return <span data-agent={session.agent} data-phase={chatPhase(session)} className={`session-logo ${working ? 'is-working' : ''}`} style={{ width: size, height: size }} title={chatActivityLabel(session)} aria-hidden="true">
    <AgentLogo agent={session.agent} size={size} />
    {session.unread && !helpers.length && <i className="session-unread" />}
    {waiting && <i className="session-waiting">?</i>}
    {helpers.map(agent => <i key={agent} className="session-helpers" data-agent={agent} />)}
    {background && <i className="session-helpers" data-agent={session.agent} />}
  </span>
}
