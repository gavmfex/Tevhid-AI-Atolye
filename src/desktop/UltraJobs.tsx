import { memo } from 'react'
import { AgentLogo, Icon } from './Icons'
import { UltraJobIcon } from './UltraJobIcon'
import { SubAgents } from './UltraNode'
import { UltraChatTags } from './UltraTags'
import { BeyinFace } from './BeyinFace'
import { apprentices } from './beyinTeam'
import { chatStatusLine, jobIcon, subAgents, ultraState } from './ultra'
import { chatModel } from './workNetLook'
import type { ChatSession } from './types'
import type { UltraGroup } from './UltraTakip'
import { t } from '../i18n'
import './ultra-jobs.css'

// İşler on Ultra Takip (2026-11-25, approved look: workspace/maketler/atolye/ultra-takip-is-etiketi-gorunumu-v2.html,
// in the map's own soft colours rather than the mockup's neon): the followed chats by project, each a row with its
// job's big symbol and a label that grows with the job's name, its agent and its state inside, and its sub-agents
// hanging under the label. The same chats, filters and labels as the map; a click opens the chat as on the map.
// The state marks are the map's (2026-11-25, 90e06b3): none while it works, only the soft glow; "?" while it waits,
// the red dot for a result not read yet and "!" when it stopped.

const AGENT_NAME: Record<string, string> = { claude: 'Claude', codex: 'Codex', kimi: 'Kimi', shell: 'Terminal' }
// The fan the sub-agents hang from under the label: narrower than under a circle on the map.
const FAN_WIDTH = 168

const JobRow = memo(function JobRow({ chat, icon, placeTitle, dim, byBeyin, open }: {
  chat: ChatSession; icon: string; placeTitle: string; dim: boolean; byBeyin: boolean; open: (id: string) => void
  /** Changes every half minute, for the time in the label's tooltip. */
  tick: number
}) {
  const state = ultraState(chat)
  const model = chatModel(chat), agent = `${AGENT_NAME[chat.agent] || chat.agent}${model ? ` · ${model}` : ''}`
  const label = { working: t('Working'), waiting: t('Waits for you'), final: t('New result'), done: t('Finished'), stopped: t('Stopped') }[state]
  // As under a circle on the map: the sub-agents of the work going on, Beyin's quick team only while it runs.
  const helpers = state === 'working' || state === 'waiting' ? byBeyin ? apprentices(subAgents(chat)) : subAgents(chat) : []
  return <article className={`uj-row${dim ? ' dim' : ''}`} data-chat-id={chat.id} data-state={state} data-agent={chat.agent}>
    <span className="uj-icon" aria-hidden="true" onClick={() => open(chat.id)}><UltraJobIcon name={icon} size={52} /></span>
    <div className="uj-label">
      <span className="ut-halo" />
      <button type="button" className="uj-pill" onClick={() => open(chat.id)} title={`${placeTitle} · ${chatStatusLine(chat)}`} aria-label={[`${chat.name}, ${placeTitle}`, label, agent].join(', ')}>
        <span className="uj-name">{chat.name}</span>
        <span className="uj-agent" title={agent}><AgentLogo agent={chat.agent} size={24} /></span>
        {state === 'waiting' && <span className="ut-mark q">?</span>}
        {state === 'final' && <span className="ut-dot" />}
        {state === 'stopped' && <span className="ut-mark warn">!</span>}
        {byBeyin && <span className="uj-by-beyin" title={t('Opened by Beyin')}><BeyinFace size={16} /></span>}
      </button>
    </div>
    <UltraChatTags chat={chat} />
    {helpers.length > 0 && <div className="uj-subs" role="group" aria-label={t('Sub-agents')}><SubAgents chat={chat} helpers={helpers} width={FAN_WIDTH} /></div>}
  </article>
})

export default function UltraJobs({ groups, shown, faded, icons, byBeyin, onOpen, onClear, tick }: {
  groups: UltraGroup[]
  /** Whether the chat passes the filter, the search and a label shown alone; the others leave the list. */
  shown: (chat: ChatSession) => boolean
  /** A label lit: the chats without it fade, as on the map. */
  faded: (chat: ChatSession) => boolean
  icons: Record<string, string>; byBeyin?: (chat: ChatSession) => boolean
  onOpen: (id: string) => void; onClear: () => void; tick: number
}) {
  const listed = groups.map(group => ({ ...group, chats: group.chats.filter(shown) })).filter(group => group.chats.length)
  if (!listed.length) return <div className="uj-none" data-jobs-empty>
    <h2>{t('No matching chat')}</h2><p>{t('Pick another filter or clear the search.')}</p>
    <button type="button" className="ut-btn" onClick={onClear}>{t('Show all chats')}</button>
  </div>
  return <div className="uj-list" aria-label={t('Jobs by project')}>
    {listed.map(group => <section key={group.key} className="uj-project" data-project={group.key} aria-label={group.title}>
      <h2><Icon name="folder" size={15} />{group.title}<small>{t('{n} chats', { n: group.chats.length })}</small></h2>
      <div className="uj-rows">
        {group.chats.map(chat => <JobRow key={chat.id} chat={chat} icon={jobIcon(chat, icons[chat.id])} placeTitle={group.title} dim={faded(chat)} byBeyin={!!byBeyin?.(chat)} open={onOpen} tick={tick} />)}
      </div>
    </section>)}
  </div>
}
