import { Icon } from './Icons'
import { followChat, unfollowChat, useUltra } from './ultra'
import type { ChatSession } from './types'
import { t } from '../i18n'

/** In an open chat's top bar: adds the chat to Ultra Takip, or takes it out; the chat itself stays as it is. */
export default function UltraFollow({ chat }: { chat: ChatSession }) {
  const followed = useUltra().chats.includes(chat.id)
  return <button type="button" className={`ut-follow${followed ? ' on' : ''}`} aria-pressed={followed}
    onClick={() => followed ? unfollowChat(chat.id) : followChat(chat.id)}
    title={followed ? t('In Ultra Tracking · click to take it out') : t('Follow in Ultra Tracking')}>
    <Icon name={followed ? 'check' : 'plus'} size={12} /><span>{t('Ultra Tracking')}</span>
  </button>
}
