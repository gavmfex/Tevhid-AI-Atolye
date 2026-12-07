import type { AgentId, Settings } from './types'

export type ChatSignature = 'claude' | 'codex' | 'kimi'

/** A signature belongs to one pane, never to the document or the active theme. */
export function chatSignature(agent: AgentId, settings: Settings): ChatSignature | undefined {
  if (agent === 'claude' && settings.claudeChatTheme === true) return 'claude'
  if (agent === 'codex' && settings.codexChatTheme === true) return 'codex'
  if (agent === 'kimi' && settings.kimiChatTheme === true) return 'kimi'
  return undefined
}
