import { AgentLogo } from './Icons'
import type { ChatSignature } from './chatSignature'
import { t } from '../i18n'

export default function ChatSignatureMark({ agent }: { agent: ChatSignature | undefined }) {
  if (!agent) return null
  const name = agent === 'claude' ? 'Claude' : agent === 'codex' ? 'Codex' : 'Kimi'
  return <div className="chat-signature-mark" aria-label={t('{agent} chat theme active', { agent: name })}>
    <AgentLogo agent={agent} size={15} /><span>{name}</span><i aria-hidden="true" />
  </div>
}
