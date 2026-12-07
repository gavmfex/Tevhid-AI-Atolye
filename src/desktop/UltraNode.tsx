import { memo, useEffect, useRef, useState, type CSSProperties } from 'react'
import { AgentLogo, Icon } from './Icons'
import { UltraJobIcon } from './UltraJobIcon'
import { ChatFolderMark, type ChatFolder } from './chatFolders'
import { bubbleLine, clearMark, helperModel, helperWord, subAgents, ultraState, useSaid } from './ultra'
import { chatModel } from './workNetLook'
import type { ChatSession, Helper } from './types'
import { t } from '../i18n'
import { ConductorMark } from './ConductorMark'
import { apprentices } from './beyinTeam'
import { BeyinFace } from './BeyinFace'
import { UltraChatTags, tagLook } from './UltraTags'
import { chatMarkItems, useChatTags } from './chatLabelData'
import { labelTone } from './labelTone'
import { CHAT_DROP_SENT } from './sendToChat'

// One coordinator on Ultra Takip (look: workspace/maketler/atolye/ultra-takip-yeni-duzen.html). On the free canvas: a
// round symbol of its work with activity on the top right, its review label on the lower right rim, and its chat group's badge (the chat list's own group,
// the same symbol and colour; a group without its own symbol shows the list's folder) on the top left, its agent on the
// bottom left, its sub-agents hanging under it
// (seen, not spoken to) and a speech bubble over it.

const NODE_WIDTH = 196, FAN = 24, SHOWN = 5

/** The sub-agents hanging under a chat on threads; İşler (UltraJobs.tsx) hangs them under the label, on a narrower fan. */
export function SubAgents({ chat, helpers, width = NODE_WIDTH }: { chat: ChatSession; helpers: Helper[]; width?: number }) {
  const shown = helpers.slice(0, SHOWN), more = helpers.length - shown.length
  const count = shown.length + (more ? 1 : 0), slot = Math.min(52, Math.floor(width / count))
  const size = Math.max(28, Math.min(42, slot - 6))
  const x = (index: number) => (width - count * slot) / 2 + slot / 2 + index * slot
  const wire = (index: number) => `M${width / 2} 0C${width / 2} ${FAN * .62} ${x(index)} ${FAN * .38} ${x(index)} ${FAN}`
  const agentOf = (helper: Helper) => helper.agent || chat.agent
  return <>
    <svg className="ut-fan" width={width} height={FAN} viewBox={`0 0 ${width} ${FAN}`} aria-hidden="true">
      {shown.map((helper, index) => <g key={helper.id} style={{ '--s': `var(--ut-${agentOf(helper)})` } as CSSProperties}>
        <path className={`ut-wire${helper.state === 'working' ? '' : ' off'}`} d={wire(index)} />
        {helper.state === 'working' && <path className="ut-flow" d={wire(index)} />}
      </g>)}
      {more > 0 && <path className="ut-wire off" d={wire(SHOWN)} />}
    </svg>
    <div className="ut-sats" style={{ width: count * slot, '--slot': `${slot}px`, '--ut-sat-size': `${size}px`, '--ut-sat-label': slot >= 44 ? '11px' : '9.5px' } as CSSProperties}>
      {shown.map((helper, index) => { const model = helperModel(helper, chat), working = helper.state === 'working'
        return <div key={helper.id} className={`ut-sat${working ? ' on' : ' off'}`} style={{ '--s': `var(--ut-${agentOf(helper)})`, '--d': `${index * .17}s` } as CSSProperties} title={`${helper.task || helper.kind}${model ? ` · ${model}` : ''}${working ? '' : ` · ${t('Finished')}`}`}>
          <span className="ut-sat-c"><AgentLogo agent={agentOf(helper)} size={15} /></span>
          {!working && <span className={`ut-sat-state ${helper.state === 'done' ? 'ok' : 'warn'}`}>{helper.state === 'done' ? <Icon name="check" size={10} /> : '!'}</span>}
          <span className="ut-sat-m">{helperWord(helper, chat)}</span>
        </div> })}
      {more > 0 && <div className="ut-sat more" title={helpers.slice(SHOWN).map(helper => helper.task || helper.kind).join(', ')}><span className="ut-sat-c">+{more}</span></div>}
    </div>
  </>
}

const agentNameOf = (chat: ChatSession) => chat.agent === 'codex' ? 'Codex' : chat.agent === 'claude' ? 'Claude' : chat.agent === 'kimi' ? 'Kimi' : 'Terminal'

export function UltraDropStatus() {
  const status = useRef<HTMLSpanElement>(null)
  const [sent, setSent] = useState(false)
  useEffect(() => {
    const card = status.current?.closest('[data-ultra-chat-drop]')
    let timer = 0
    const show = () => {
      setSent(true)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setSent(false), 2500)
    }
    card?.addEventListener(CHAT_DROP_SENT, show)
    return () => {
      card?.removeEventListener(CHAT_DROP_SENT, show)
      window.clearTimeout(timer)
    }
  }, [])
  return <span ref={status} className="ut-drop-status" role="status">{sent && t('Sent')}</span>
}

export const UltraNode = memo(function UltraNode({ chat, icon, placeTitle, dim, byBeyin, folder, left, top, dragging }: {
  chat: ChatSession; icon: string; placeTitle: string; dim: boolean
  /** A chat the Beyin chat opened, while Beyin shows on the screen (UltraBeyin.tsx): Beyin's small face on it, and its
   *  finished sub-agents (helpers) fade a few minutes after they end. */
  byBeyin?: boolean
  /** Its group in the chat list (chat-layout.json): a badge on the top left of the canvas icon. Beyin's face and the
   *  unseen-message mark, which also sit there, move to the left side when it shows. */
  folder?: ChatFolder
  left?: number; top?: number; dragging?: boolean
  /** Changes every half minute, for the times shown. */
  tick: number
}) {
  const heard = useSaid(chat.id)
  const [peeking, setPeeking] = useState(false)
  const state = ultraState(chat)
  const tags = useChatTags()
  const status = chat.mark
    ? chatMarkItems(chat, tags).find(item => item.group === 'status' && item.id === chat.mark)
    : undefined
  const showStatusName = tagLook(tags).names
  const helpers = state === 'working' || state === 'waiting' ? byBeyin ? apprentices(subAgents(chat)) : subAgents(chat) : []
  const model = chatModel(chat), last = heard.last || bubbleLine(chat.preview)
  const label = { working: t('Working'), waiting: t('Waits for you'), final: t('New result'), done: t('Finished'), stopped: t('Stopped') }[state]
  const agentName = agentNameOf(chat)
  const bubble = state === 'waiting' ? { kind: 'ask', text: heard.ask || t('Waiting for your answer') }
    : state === 'final' ? { kind: 'final', text: bubbleLine(chat.preview) || t('The work is finished') }
    : heard.live ? { kind: 'live', text: heard.last }
    : peeking && last ? { kind: 'peek', text: last } : null
  return <article className={`ut-node ut-job-node${byBeyin ? ' by-beyin' : ''}${folder ? ' grouped' : ''}${dim ? ' dim' : ''}${dragging ? ' dragging' : ''}`} data-chat-id={chat.id} data-ultra-chat-drop={chat.id} data-state={state} data-agent={chat.agent} style={left === undefined ? undefined : { left, top }}>
    <div className="ut-hub-wrap" onMouseEnter={() => { setPeeking(true); clearMark(chat.id) }} onMouseLeave={() => setPeeking(false)}>
      {bubble && <div className="ut-bubble-slot" key={bubble.kind + bubble.text}><button type="button" className={`ut-bubble ${bubble.kind}`}>
        {bubble.kind === 'ask' && <span className="ut-b-tag">{t('Waits for you')}</span>}
        {bubble.kind === 'final' && <span className="ut-b-tag">{t('Work finished · read the summary')}</span>}
        <span className="ut-b-text">{bubble.text}</span>
      </button></div>}
      <button type="button" className="ut-hub" aria-label={[`${chat.name}, ${placeTitle}${folder ? ` · ${folder.title}` : ''}`, label, status?.name, model].filter(Boolean).join(', ')}>
        <span className="ut-halo" />
        <UltraJobIcon name={icon} size={42} />
        <span className="ut-agent-badge" title={`${agentName}${model ? ` ${model}` : ''}`}><AgentLogo agent={chat.agent} size={12} /></span>
        {folder && <span className="ut-group-badge" title={t('Group: {name}', { name: folder.title })}><ChatFolderMark named folder={folder} /></span>}
        {heard.marked && state === 'working' && <span className="ut-mark-msg" title={t('A message you have not seen')}><Icon name="chats" size={11} /></span>}
        {state === 'waiting' && <span className="ut-mark q">?</span>}
        {status && <span className={`ut-mark ut-status${showStatusName ? ' named' : ''}`} style={labelTone(status.tone, status.glyph)} title={status.name} aria-hidden="true">
          <Icon name={status.glyph} size={14} />
          {showStatusName && <span>{status.name}</span>}
        </span>}
        {state === 'final' && <span className="ut-dot" />}
        {state === 'stopped' && <span className="ut-mark warn">!</span>}
        {byBeyin && !heard.marked && <span className="ut-by-beyin" title={t('Opened by Beyin')}><BeyinFace size={14} /></span>}
      </button>
      <UltraDropStatus />
    </div>
    <div className="ut-text" title={`${placeTitle} · ${label}`}>
      <div className="ut-name" title={chat.name}>{chat.name}{!byBeyin && <ConductorMark chat={chat} />}</div>
    </div>
    <UltraChatTags chat={chat} />
    {helpers.length > 0 && <SubAgents chat={chat} helpers={helpers} />}
  </article>
})
