import { useState } from 'react'
import { Icon } from './Icons'
import { t } from '../i18n'

// The agent's to-do list stays above the message box, as Claude Code keeps it in sight (Ctrl+T shows or hides it):
// one line with how far it got and what it is doing now; a click opens the whole list. Each update in the
// conversation is a single line instead of the list again.

export type Todo = { content: string; status: string; activeForm?: string }

export default function ChatTodos({ todos }: { todos: Todo[] }) {
  const [open, setOpen] = useState(false)
  const done = todos.filter(todo => todo.status === 'completed').length
  const now = todos.find(todo => todo.status === 'in_progress')
  return <div className={`agent-todo-strip${open ? ' open' : ''}`}>
    <button onClick={() => setOpen(value => !value)} aria-expanded={open} title={`${t('To-do list')} · Ctrl+T`}>
      <Icon name="list" size={13} />
      <b>{t('To-do list')}</b>
      <span className="agent-todo-count">{done}/{todos.length}</span>
      <span className="agent-todo-now">{now ? now.activeForm || now.content : done === todos.length ? t('All done') : todos.find(todo => todo.status !== 'completed')?.content}</span>
      <i className="agent-todo-bar" style={{ '--done': `${Math.round(done / Math.max(1, todos.length) * 100)}%` } as React.CSSProperties} />
      <Icon name="down" size={12} style={{ transform: open ? 'rotate(180deg)' : undefined }} />
    </button>
    {open && <ul className="agent-todos">{todos.map((todo, index) => <li key={index} className={todo.status}><i />{todo.content}</li>)}</ul>}
  </div>
}
