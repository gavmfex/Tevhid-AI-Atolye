import { useState } from 'react'
import { api, reportError } from './client'
import { Icon } from './Icons'
import type { ChatGoal } from './types'
import { t } from '../i18n'
import './goal-bar.css'

// Goal mode above the message box (2026-12-10, desktop/service/chat-goal.mjs): a "bitti sayılır" condition and a turn
// limit start Claude Code's /goal; while it runs the bar shows the turns and the last check's reason, and ends it.

const GOAL_DEFAULT_TURNS = 20
const ended: Record<ChatGoal['state'], string> = {
  active: '', done: 'Goal finished', limit: 'Goal stopped at its turn limit', stopped: 'Goal stopped', cleared: 'Goal ended',
}

export default function GoalBar({ chatId, goal, formOpen, closeForm }: { chatId: string; goal: ChatGoal | null; formOpen: boolean; closeForm: () => void }) {
  const [condition, setCondition] = useState('')
  const [turns, setTurns] = useState(String(GOAL_DEFAULT_TURNS))
  const [busy, setBusy] = useState(false)
  const [hidden, setHidden] = useState('')
  const start = async () => {
    if (!condition.trim() || busy) return
    setBusy(true)
    try { await api(`/gui/${chatId}/goal`, { condition: condition.trim(), maxTurns: Number(turns) || GOAL_DEFAULT_TURNS }); setCondition(''); closeForm() }
    catch (error) { reportError(error) } finally { setBusy(false) }
  }
  const end = async () => {
    setBusy(true)
    try { await api(`/gui/${chatId}/goal`, { clear: true }) } catch (error) { reportError(error) } finally { setBusy(false) }
  }
  if (formOpen) return <form className="goal-bar goal-form" onSubmit={event => { event.preventDefault(); void start() }} aria-label={t('Set a goal')}>
    <div className="goal-form-head"><Icon name="flag" size={14} /><strong>{t('Goal mode')}</strong><span>{t('The chat keeps working, turn after turn, until this condition holds.')}</span></div>
    <textarea autoFocus value={condition} maxLength={3900} rows={2} placeholder={t('Done when… (e.g. npm test passes and lint is clean)')} aria-label={t('Done when')} onChange={event => setCondition(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void start() } if (event.key === 'Escape') { event.preventDefault(); closeForm() } }} />
    <div className="goal-form-foot">
      <label>{t('At most')}<input type="number" min={1} max={200} value={turns} onChange={event => setTurns(event.target.value)} aria-label={t('Turn limit')} />{t('turns')}</label>
      <span className="goal-form-note">{t('Past the limit the Workshop stops the chat.')}</span>
      <button type="button" onClick={closeForm}>{t('Cancel')}</button>
      <button type="submit" className="primary" disabled={!condition.trim() || busy}>{t('Start the goal')}</button>
    </div>
  </form>
  if (!goal || goal.state === 'cleared' || hidden === goal.startedAt) return null
  const active = goal.state === 'active'
  return <div className={`goal-bar goal-chip${active ? ' active' : ''}`} role="status" title={goal.reason ? t('Last check: {reason}', { reason: goal.reason }) : goal.condition}>
    <Icon name="flag" size={13} />
    <span className="goal-text"><strong>{active ? t('Goal mode') : t(ended[goal.state])}</strong><span>{goal.condition}</span></span>
    <span className="goal-turns">{t('{turns}/{max} turns', { turns: goal.turns, max: goal.maxTurns })}</span>
    {active ? <button onClick={() => void end()} disabled={busy}>{t('End goal')}</button> : <button className="goal-close" onClick={() => setHidden(goal.startedAt)} aria-label={t('Hide')}><Icon name="close" size={11} /></button>}
  </div>
}
