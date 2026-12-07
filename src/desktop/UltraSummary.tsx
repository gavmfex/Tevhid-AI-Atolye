import { useMemo } from 'react'
import { AgentLogo } from './Icons'
import { UltraJobIcon } from './UltraJobIcon'
import { chatModel } from './workNetLook'
import { helperModel, jobIcon, ultraState } from './ultra'
import type { AgentId, ChatSession } from './types'
import type { UltraGroup } from './UltraTakip'
import { t } from '../i18n'
import './ultra-summary.css'

interface Row { agent: AgentId; label: string; model: string; icon?: string; items: string[] }
const kinds: Record<string, string> = { box: '3D modeling', bone: 'Animation', layout: 'Interface', code: 'Code', sound: 'Audio', palette: 'Art', terrain: 'Scene', bug: 'Bug fix', research: 'Research', package: 'Build', book: 'Writing', plan: 'Planning', gamepad: 'Gameplay', video: 'Video', emoji: 'Emoji' }
const nameOf = (agent: AgentId) => ({ codex: 'Codex', claude: 'Claude', kimi: 'Kimi', shell: 'Terminal' })[agent]

function add(rows: Map<string, Row>, row: Omit<Row, 'items'>, detail: string) {
  const key = JSON.stringify([row.agent, row.model, row.label, row.icon])
  const existing = rows.get(key)
  if (existing) existing.items.push(detail)
  else rows.set(key, { ...row, items: [detail] })
}

function Section({ title, rows }: { title: string; rows: Map<string, Row> }) {
  return <section><h3>{title}<i /><b>{Array.from(rows.values()).reduce((n, row) => n + row.items.length, 0)}</b></h3>
    {Array.from(rows, ([key, row]) => <details key={key} data-agent={row.agent}>
      <summary><span className="ut-sum-orb">{row.icon ? <UltraJobIcon name={row.icon} size={23} /> : <AgentLogo agent={row.agent} size={23} />}<b>{row.items.length}</b></span>
        <span className="ut-sum-text"><strong>{row.label}</strong><small>{row.model || nameOf(row.agent)}</small></span>
      </summary><ul>{row.items.map((item, index) => <li key={index}>{item}</li>)}</ul>
    </details>)}
  </section>
}

export default function UltraSummary({ groups, beyin, beyinPlace }: { groups: UltraGroup[]; beyin?: ChatSession; beyinPlace?: string }) {
  const [leads, workers] = useMemo(() => {
    const leads = new Map<string, Row>(), workers = new Map<string, Row>()
    function count(chat: ChatSession, project: string, coordinator: boolean) {
      const state = ultraState(chat)
      if (state !== 'working' && state !== 'waiting') return
      if (coordinator && state === 'working') add(leads, { agent: chat.agent, label: nameOf(chat.agent), model: chatModel(chat) }, project + ' · ' + chat.name)
      for (const helper of chat.helpers || []) {
        if (helper.state !== 'working') continue
        const task = helper.task || helper.kind || t('Sub-agent')
        const icon = jobIcon({ name: task, firstPrompt: helper.prompt })
        add(workers, { agent: helper.agent || chat.agent, label: kinds[icon] ? t(kinds[icon]) : task, model: helperModel(helper, chat), icon }, project + ' · ' + task)
      }
    }
    for (const group of groups) for (const chat of group.chats) count(chat, group.title, true)
    if (beyin) count(beyin, beyinPlace || beyin.name, false)
    return [leads, workers]
  }, [groups, beyin, beyinPlace])
  return <aside className="ut-summary" aria-label={t('Working agents')}>
    <Section title={t('Coordinator')} rows={leads} /><Section title={t('Sub-agent')} rows={workers} />
  </aside>
}
