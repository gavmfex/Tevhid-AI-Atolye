import { useEffect, useRef } from 'react'
import { Icon } from './Icons'
import { t } from '../i18n'
import './chat-panes.css'

// Claude Code's shortcut list (Ctrl+/): every key the chat screen answers to, in groups.

const groups: [string, [string, string][]][] = [
  ['Chats', [
    ['Ctrl+Shift+T', 'New chat'], ['Ctrl+Tab · Ctrl+Shift+Tab', 'Next / previous chat'], ['Alt+1…9', 'Go to a tab'], ['Ctrl+K', 'Search all chats'],
    ['Ctrl+Shift+P', 'Find a chat'], ['Ctrl+Shift+H', 'History'], ['Ctrl+Shift+W', 'Close the tab'], ['Ctrl+click', 'Open beside the chat in view'], ['F2 · Double click', 'Rename the chat'],
  ]],
  ['In a chat', [
    ['Enter · Shift+Enter', 'Send · new line'], ['Alt+Enter', 'Send in a new chat'], ['Esc', 'Stop the agent'], ['Esc Esc', 'Rewind'],
    ['↑ · ↓', 'Earlier messages'], ['Tab · →', 'Take the suggested message'], ['@', 'Mention a file'], ['/', 'Slash commands'], ['/btw · Ctrl+;', 'Side question'],
    ['Ctrl+O', 'Change the view (Normal, Thinking, Verbose)'], ['Ctrl+F', 'Find in the chat'], ['Ctrl+T', 'Show or hide the to-do list'],
    ['Ctrl+B', 'Send running work to the background'], ['Ctrl+U', 'Add files or photos'], ['Ctrl+Shift+S', 'Capture a screen area'],
  ]],
  ['Menus and panes', [
    ['Ctrl+Shift+M', 'Permission mode menu'], ['Ctrl+Shift+I', 'Model menu'], ['Ctrl+Shift+E', 'Thinking level menu'], ['1–9', 'Pick in an open menu'],
    ['Ctrl+`', 'Terminal in the chat folder'], ['Ctrl+Shift+K', 'Ready-made prompts'], ['Ctrl+Enter', 'Send the comments on the changes'], ['Ctrl++ · Ctrl+− · Ctrl+0', 'Bigger · smaller · normal size'], ['Ctrl+/', 'This list'],
  ]],
]

export default function ChatKeys({ close }: { close: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    box.current?.focus()
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() } }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [close])
  return <div className="desk-scrim chat-keys-scrim" onMouseDown={event => { if (event.target === event.currentTarget) close() }}>
    <div className="chat-keys" ref={box} tabIndex={-1} role="dialog" aria-label={t('Keyboard shortcuts')}>
      <header><strong>{t('Keyboard shortcuts')}</strong><button className="desk-icon" onClick={close} aria-label={t('Close')} title={`${t('Close')} · Esc`}><Icon name="close" size={14} /></button></header>
      <div className="chat-keys-groups">{groups.map(([title, keys]) => <section key={title}>
        <h4>{t(title)}</h4>
        <dl>{keys.map(([combo, label]) => <div key={combo}><dt>{t(label)}</dt><dd>{combo.split(' · ').map(part => <kbd key={part}>{part}</kbd>)}</dd></div>)}</dl>
      </section>)}</div>
    </div>
  </div>
}
