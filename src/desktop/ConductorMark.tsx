import type { ChatSession } from './types'
import { t } from '../i18n'
import './conductor.css'

// Beyin (desktop/service/conductor.mjs): the chat the user marked has all the Workshop's chat tools, and the chats it
// opened say so; a chat another chat opened says "Alt sohbet". Shown in the chat list and in Ultra Takip.
export function ConductorMark({ chat }: { chat: ChatSession }) {
  if (chat.conductor) return <span className="conductor-mark lead" title={t('Beyin chat: only this chat can open, read and stop other chats')}>{t('Beyin')}</span>
  // A chat another chat (not Beyin) opened as its sub-chat (conductor.mjs worker tools, 2026-11-24).
  if (chat.openedBy?.beyin === false) return <span className="conductor-mark by sub" title={t('Opened by the chat {name}', { name: chat.openedBy.name })}>{t('Sub-chat')}</span>
  if (chat.openedBy) return <span className="conductor-mark by" title={t('Opened by the Beyin chat {name}', { name: chat.openedBy.name })}>{t('Opened by Beyin')}</span>
  return null
}
