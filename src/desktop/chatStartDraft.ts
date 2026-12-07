import type { NewChatRequest } from './dock'
import type { AgentId } from './types'

// The new-chat screen as the user left it: going to another screen, another chat or restarting the app keeps it.
// Only its close button, sending the message or emptying the box ends it. Kept on this computer, one per chat column
// and one for Ultra Takip's panel (`ultra`).

export type StartSlot = 'main' | 'right' | 'ultra'
/** The last choices, per agent where they differ (on this computer). The permission mode is also kept per folder
 *  (`agent|place`), as Claude Code does; Plan mode is not kept. */
export type StartChoices = { agent?: AgentId; modes?: Record<string, string>; folderModes?: Record<string, string>; models?: Record<string, string>; efforts?: Record<string, string>; modesVersion?: number }
export type StartDraft = {
  text: string; attachments: { path: string; name: string }[]
  /** The folder picked on the screen, and the one the screen was asked to open in. */
  cwd: string; asked?: string
  workType?: string; skill?: string; mcp?: string[]; guide?: string
  choices: StartChoices; views: Record<string, 'gui' | 'terminal'>; bypass: boolean; worktree: { base: string } | null
}
/** `over`: the chat that was picked when the screen opened; another pick since then means the user moved on. */
type Kept = { draft?: StartDraft; open?: { request: NewChatRequest; over: string | null } }

const KEY = 'atolye.chatStart'
const read = (): Partial<Record<StartSlot, Kept>> => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {} } catch { return {} } }
const change = (slot: StartSlot, next: (kept: Kept) => Kept) => {
  const all = read()
  all[slot] = next(all[slot] || {})
  try { localStorage.setItem(KEY, JSON.stringify(all)) } catch { /* yalnızca bu oturum */ }
}
const isEmpty = (draft?: StartDraft) => !draft?.text.trim() && !draft?.attachments.length

export const startDraft = (slot: StartSlot) => read()[slot]?.draft
export const keepStartDraft = (slot: StartSlot, draft: StartDraft) => change(slot, kept => ({ ...kept, draft }))
export const clearStartDraft = (slot: StartSlot) => change(slot, ({ open }) => ({ open }))
/** The screen to bring back when the column opens again, unless another chat was picked meanwhile. */
export function reopenedStart(slot: StartSlot, selectedId: string | null): false | NewChatRequest {
  const open = read()[slot]?.open
  return open && open.over === selectedId ? open.request : false
}
/** Follows the screen opening and closing; once closed, an empty draft has nothing left to keep. */
export function keepStartOpen(slot: StartSlot, request: false | NewChatRequest, selectedId: string | null) {
  change(slot, ({ draft }) => request
    ? { draft, open: { request: { cwd: request.cwd, folder: request.folder }, over: selectedId } }
    : { draft: isEmpty(draft) ? undefined : draft })
}
