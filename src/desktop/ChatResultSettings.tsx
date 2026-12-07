import { useRef, useState, type KeyboardEvent } from 'react'
import ReactMarkdown from 'react-markdown'
import { saveWorkspaceSettings, useDesktop } from './client'
import { t } from '../i18n'
import { chatResultThemes, rehypeResultSections, resultDensity, resultTheme } from './chatResult'
import type { Settings } from './types'
import './chat-result.css'

export function ChatResultSettings() {
  const { settings } = useDesktop()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const saving = useRef(false)
  const theme = resultTheme(settings.chatResultTheme), density = resultDensity(settings.chatResultDensity)
  const pick = async (patch: Partial<Settings>) => {
    if (saving.current) return
    saving.current = true; setBusy(true); setError(''); setSaved(false)
    try { await saveWorkspaceSettings(patch); setSaved(true) }
    catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { saving.current = false; setBusy(false) }
  }
  return <div className="cr-settings" aria-busy={busy}>
    <p className="cr-hint">{t('The same reply in five views. Changing the view uses no extra tokens.')}</p>
    <div className="cr-options" role="radiogroup" aria-label={t('Result theme')} onKeyDown={radioKeys}>
      {chatResultThemes.map(item => <button type="button" key={item.id} role="radio" aria-checked={theme === item.id} tabIndex={theme === item.id ? 0 : -1} disabled={busy} onClick={() => void pick({ chatResultTheme: item.id })}>
        <span className="cr-thumb" data-preview={item.id} aria-hidden="true"><i /><i /><i /><i /></span>
        <span><b>{t(item.label)}</b><small>{t(item.detail)}</small></span><em aria-hidden="true">{theme === item.id ? '✓' : ''}</em>
      </button>)}
    </div>
    <div className="cr-density" role="radiogroup" aria-label={t('Result spacing')} onKeyDown={radioKeys}>
      {(['comfortable', 'compact'] as const).map(id => <button type="button" role="radio" aria-checked={density === id} tabIndex={density === id ? 0 : -1} disabled={busy} key={id} onClick={() => void pick({ chatResultDensity: id })}>{t(id === 'compact' ? 'Compact' : 'Comfortable')}</button>)}
    </div>
    <div className="cr-preview" aria-label={t('Result preview')}><small>{t('Preview')}</small><div className="agent-markdown chat-result" data-result-theme={theme} data-result-density={density}>
      <ReactMarkdown rehypePlugins={[[rehypeResultSections, { theme }]]}>{t('## ✅ Done\nThe menu buttons now fit the narrow screen.\n\n## ⚠️ Attention\nThe phone view still needs checking.\n\n## 👉 What you need to do\nOpen the menu and check the buttons.')}</ReactMarkdown>
    </div></div>
    <p className="cr-hint">{t('Applies to completed replies in visual chats, including past replies. Terminal text keeps its own layout.')}</p>
    {error ? <p className="cr-error" role="alert">{error}</p> : <p className="cr-saved" role="status">{busy ? t('Saving…') : saved ? t('Saved') : ''}</p>}
  </div>
}

function radioKeys(event: KeyboardEvent<HTMLDivElement>) {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role=radio]:not(:disabled)')]
  const index = buttons.indexOf(event.target as HTMLButtonElement)
  if (index < 0) return
  event.preventDefault()
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1) + buttons.length) % buttons.length
  buttons[next]?.focus(); buttons[next]?.click()
}
