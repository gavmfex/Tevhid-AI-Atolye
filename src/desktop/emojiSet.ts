import { useSyncExternalStore } from 'react'
import { api, onServiceEvent } from './client'
import { emojiKey } from './appEmoji'

// The active emoji set (desktop/service/emoji.mjs), loaded once per window and reloaded when a set
// changes on disk or in the Emojiler screen. Without the service (or with sets turned off) it is
// empty and every emoji shows as itself.

export type EmojiColor = 'accent' | 'accent2' | 'green' | 'amber' | 'blue' | 'red' | 'text'
export interface EmojiPicture { url: string; color: EmojiColor | null }
export interface ActiveEmojiSet { id: string | null; name?: string; emojis: Record<string, EmojiPicture> }

let active: ActiveEmojiSet = { id: null, emojis: {} }
let started = false
const listeners = new Set<() => void>()

function load() {
  api<ActiveEmojiSet>('/emoji/active').then(value => { active = value; for (const listener of listeners) listener() }).catch(() => {})
}
function subscribe(listener: () => void) {
  if (!started) {
    started = true
    load()
    let timer = 0
    onServiceEvent(event => { if (event.type === 'emoji') { clearTimeout(timer); timer = window.setTimeout(load, 150) } })
  }
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export const useActiveEmojiSet = () => useSyncExternalStore(subscribe, () => active)
export const emojiPicture = (set: ActiveEmojiSet, emoji: string): EmojiPicture | null => set.emojis[emojiKey(emoji)] ?? null
