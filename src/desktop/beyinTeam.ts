import { useCallback, useMemo } from 'react'
import { answerBeyin, beyinAsks, beyinFlow, latestSaid, pendingAsk, useBeyinChat, type BeyinItem } from './beyinChat'
import { belongsToBeyin, beyinOf, beyinWorkers, linkedToBeyin } from './beyinStatus'
import { reportError, useDesktop } from './client'
import { openChat } from './nets'
import { finishedAt, ultraState } from './ultra'
import type { ChatSession, Helper } from './types'
import type { Answer } from './VoiceDock'

// Beyin's team on Ultra Takip (TOA-184). Beyin is the chat marked `conductor` (desktop/service/conductor.mjs). Its
// sub-agents (`helpers`, desktop/service/helpers.mjs) are the quick team ("Hızlı ekip", each shown by its studio title)
// when their prompt reads a role file ("Read …\beyin\ekip\sanat-yonetmeni.md", or the older "…\beyin\kalfalar\…")
// or their task names a role ("Proje Takipçisi", or the older "Takip Kalfası"), else long work ("Uzun işler"). The chats
// it opened (`openedBy`) are long work of their own, in their own project. A helper's own sub-agents are not in the data
// (the chat's record only names its direct helpers), so background long work shows no helpers ("Yardımcılar"); an
// opened chat's sub-agents are its helpers. Finished ones keep a ✓ for a few minutes, then fade (the user's decision).

export const FADE_MS = 5 * 60_000
/**
 * The quick team in its order (beyin/ekip/*.md, formerly beyin/kalfalar/*.md; the user's roster, beyin/kadro.md). `key`
 * is the role file's name, `short` the word under its face, `old` the name it had as a Kalfa. Another role file or a
 * Kalfa named in a task joins after them.
 */
const ROSTER: { key: string; name: string; short: string; emoji: string; old?: string }[] = [
  { key: 'takip-kalfasi', name: 'Proje Takipçisi', short: 'Takip', emoji: '🔎', old: 'takip' },
  { key: 'kayit-kalfasi', name: 'Kayıt Sorumlusu', short: 'Kayıt', emoji: '📝', old: 'kayit' },
  { key: 'paket-kalfasi', name: 'İş Emri Hazırlayıcı', short: 'İş emri', emoji: '📦', old: 'paket' },
  { key: 'hafiza-kalfasi', name: 'Arşiv Denetçisi', short: 'Arşiv', emoji: '🗃️', old: 'hafiza' },
  { key: 'plan-kalfasi', name: 'Yapım Planlamacısı', short: 'Plan', emoji: '🗺️', old: 'plan' },
  { key: 'deger-denetcisi', name: 'Değer Denetçisi', short: 'Değer', emoji: '⚖️' },
  { key: 'sanat-yonetmeni', name: 'Sanat Yönetmeni', short: 'Sanat', emoji: '🎨' },
  { key: 'teknik-sanatci', name: 'Teknik Sanatçı', short: 'Teknik', emoji: '🔧' },
]
const fold = (text: string) => text.toLocaleLowerCase('tr').normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i')
const upper = (word: string) => word.charAt(0).toLocaleUpperCase('tr') + word.slice(1)
const known = (key: string) => ROSTER.find(item => item.key === key || item.old === key || fold(item.name).replace(/\s+/g, '-') === key)

/** The quick-team role a helper is, or null for long work. */
export function roleOf(helper: Helper): { key: string; name: string; short: string } | null {
  const prompt = helper.prompt || '', head = `${helper.task || ''}\n${prompt.slice(0, 400)}`
  // A role file it reads: beyin/ekip/<file>.md or beyin/kalfalar/<file>.md, hyphenated names too.
  const file = /(?:^|[\\/])(?:ekip|kalfalar)[\\/]+([\p{L}\w-]+)\.md/iu.exec(prompt)?.[1]
  if (file) {
    const key = fold(file), role = known(key) || known(key.replace(/-kalfasi$/, ''))
    if (role) return role
    const words = key.replace(/-kalfasi$/, '').split('-').filter(Boolean).map(upper)
    return { key, name: words.join(' '), short: words[0] || key }
  }
  // A studio title named in its task or prompt.
  const folded = fold(head)
  const titled = ROSTER.find(item => folded.includes(fold(item.name)))
  if (titled) return titled
  // A Kalfa named the old way ("Takip Kalfası").
  const named = /([\p{Lu}][\p{Ll}]+)\s+[Kk]alfas[ıi]/u.exec(head)?.[1]
  if (!named) return null
  const key = fold(named), role = known(key)
  return role || { key: `${key}-kalfasi`, name: named, short: named }
}

const ended = (helper: Helper) => Date.parse(helper.endedAt || '') || 0
/** Finished long enough ago to have faded. */
export const faded = (helper: Helper, now: number) => helper.state !== 'working' && now - (ended(helper) || Date.parse(helper.startedAt) || 0) > FADE_MS
/** A chat's sub-agents shown as its helpers (Yardımcılar): at work, or finished a few minutes ago. */
export const apprentices = (helpers: Helper[], now = Date.now()) => helpers.filter(helper => !faded(helper, now))

export type RoleState = 'on' | 'ok' | 'failed' | 'idle'
export interface TeamRole { key: string; name: string; short: string; emoji: string; state: RoleState; helper: Helper | null }

export interface BeyinTeam {
  /** The quick team at work or just finished (✓ a few minutes); idle ones are not shown at all (the user's decision). */
  quick: TeamRole[]
  /** Long work: Beyin's other sub-agents, at work or just finished. */
  long: Helper[]
  /** The chats Beyin opened that show on the stage: followed ones, those at work or waiting, and those just finished. */
  opened: ChatSession[]
  /** Background work that is not a sub-agent (a long shell command). */
  background: number
  counts: { working: number; waiting: number; done: number }
}

/** A chat opened for work shows on Ultra Takip unfollowed while it works, waits, or just finished. */
export function shownWhileAtWork(chat: ChatSession, now = Date.now()) {
  const state = ultraState(chat)
  return state === 'working' || state === 'waiting' || state === 'final' || (state === 'done' && now - (Date.parse(finishedAt(chat)) || 0) < FADE_MS)
}

export function beyinTeam(beyin: ChatSession, sessions: ChatSession[], followed: string[], now = Date.now()): BeyinTeam {
  const helpers = beyin.helpers || []
  const latest = new Map<string, { helper: Helper; name: string; short: string }>()
  const long: Helper[] = []
  for (const helper of helpers) {
    const role = roleOf(helper)
    if (!role) { if (!faded(helper, now)) long.push(helper); continue }
    const seen = latest.get(role.key)
    if (!seen || seen.helper.state !== 'working' && (helper.state === 'working' || Date.parse(helper.startedAt) >= Date.parse(seen.helper.startedAt))) latest.set(role.key, { helper, name: role.name, short: role.short })
  }
  const extra = [...latest.keys()].filter(key => !ROSTER.some(item => item.key === key)).map(key => ({ key, name: latest.get(key)!.name, short: latest.get(key)!.short, emoji: '🧰' }))
  const quick = [...ROSTER, ...extra].map(({ key, name, short, emoji }): TeamRole => {
    const helper = latest.get(key)?.helper || null
    const state: RoleState = !helper || faded(helper, now) ? 'idle' : helper.state === 'working' ? 'on' : helper.state === 'done' ? 'ok' : 'failed'
    return { key, name, short, emoji, state, helper: state === 'idle' ? null : helper }
  }).filter(item => item.state !== 'idle')
  // Include manual links even after they are cut so the map still offers "Link to Beyin".
  const opened = sessions.filter(chat => chat.id !== beyin.id && !chat.archived
    && (belongsToBeyin(chat, beyin.id) || linkedToBeyin(chat, beyin.id) || chat.beyinLink === false)
    && (followed.includes(chat.id) || shownWhileAtWork(chat, now)))
  const states = opened.map(ultraState)
  const counts = {
    working: quick.filter(item => item.state === 'on').length + long.filter(item => item.state === 'working').length + states.filter(state => state === 'working').length,
    waiting: states.filter(state => state === 'waiting').length,
    done: quick.filter(item => item.state === 'ok').length + long.filter(item => item.state === 'done').length + states.filter(state => state === 'done' || state === 'final').length,
  }
  // Background work as the Beyin box and the Chats list's Beyin section count it (beyinStatus.ts).
  return { quick, long, opened, background: beyinWorkers(beyin, sessions).background, counts }
}

// ── Beyin as Ultra Takip shows it (UltraBeyin.tsx) ──
type Bot = Extract<BeyinItem, { kind: 'bot' }>
/** Beyin on Ultra Takip (UltraBeyin.tsx): the chat, its team, its latest report and the question it waits on. */
export interface BeyinView {
  beyin: ChatSession; team: BeyinTeam; report: Bot | null; ask: Bot | null; busy: boolean
  flow: BeyinItem[] | null
  /** Every request Beyin made, newest first: Bitenler matches its finished work to them ("Cevapla"). */
  asks: Bot[]
  answer: Answer; openFull: () => void
}

/** Beyin and its team, kept up live; null while no chat is marked Beyin. */
export function useBeyinView(followed: string[], tick: number): BeyinView | null {
  const { sessions } = useDesktop()
  const beyin = beyinOf(sessions)
  const { messages, working, queue } = useBeyinChat(beyin)
  const flow = useMemo(() => messages ? beyinFlow(messages, working, queue) : null, [messages, working, queue])
  // The team changes with the chats, and every half minute for what fades.
  const team = useMemo(() => beyin ? beyinTeam(beyin, sessions, followed) : null, [beyin, sessions, followed, tick]) // eslint-disable-line react-hooks/exhaustive-deps
  const id = beyin?.id
  const answer: Answer = useCallback((requestId, decision, extra) => id ? answerBeyin(id, requestId, decision, extra) : Promise.resolve(false), [id])
  const openFull = useCallback(() => { if (beyin) openChat(beyin).catch(reportError) }, [beyin])
  return useMemo(() => {
    if (!beyin || !team) return null
    const ask = flow ? pendingAsk(flow) : null
    return { beyin, team, flow, report: flow ? latestSaid(flow) : null, ask, asks: flow ? beyinAsks(flow) : [], busy: !ask && (beyin.activity === 'working' || working), answer, openFull }
  }, [beyin, team, flow, working, answer, openFull])
}

/**
 * Beyin's own state: only its own turn. Its long work and quick team work on their own nodes, so a sub-agent
 * at work does not make Beyin "working" (chatPhase counts a chat's helpers, which is right for other chats). It waits
 * only on its own question or permission, as its strip, the Beyin box and Chats say.
 */
export const beyinOwnState = (view: Pick<BeyinView, 'beyin' | 'ask' | 'busy'>) => {
  if (view.ask) return 'waiting' as const
  if (view.busy) return 'working' as const
  const state = ultraState({ ...view.beyin, helpers: [] })
  return state === 'waiting' ? 'done' as const : state
}

/** Beyin's node or chat button was clicked: open the conversation beside the unchanged tree. */
export const BEYIN_REPORT_EVENT = 'atolye:beyin-report'
/** `focus`: where in the conversation to scroll to (a sub-agent without a record of its own: where Beyin started it). */
export type BeyinFocus = { at: string; note: string }
export const showBeyinReport = (focus?: BeyinFocus) => window.dispatchEvent(new CustomEvent<BeyinFocus | null>(BEYIN_REPORT_EVENT, { detail: focus || null }))

/** One of Beyin's sub-agents was clicked (a long job, a quick-team role): its own conversation opens, read-only. */
export const BEYIN_HELPER_EVENT = 'atolye:beyin-helper'
export const showBeyinHelper = (id: string) => window.dispatchEvent(new CustomEvent<string>(BEYIN_HELPER_EVENT, { detail: id }))

// ── Beyin's sub-agents: the quick team at work or just finished, and its other (long) work ──
/** Beyin's sub-agents on Ultra Takip: the quick team at work or just finished (by studio title), then its long work. */
export interface SubAgent { id: string; helper: Helper; name: string; task: string; role: boolean; state: 'working' | 'done' | 'stopped' }
const longState = (helper: Helper) => helper.state === 'working' ? 'working' as const : helper.state === 'done' ? 'done' as const : 'stopped' as const
export function subAgentsOf(view: BeyinView): SubAgent[] {
  const quick = view.team.quick.flatMap(item => item.helper ? [{ id: item.helper.id, helper: item.helper, name: item.name, task: item.helper.task || '', role: true, state: longState(item.helper) }] : [])
  const long = view.team.long.map(helper => ({ id: helper.id, helper, name: helper.task || helper.kind, task: '', role: false, state: longState(helper) }))
  return [...quick, ...long]
}
