import { useState } from 'react'
import { Icon } from './Icons'
import { isLocalPage } from './chatPaths'
import { t } from '../i18n'

// A page on this computer (a dev server the agent started, `http://localhost:5173`) opens beside the chat, as in
// Claude Code's browser pane: an address line, reload, and opening it in the web browser.

export default function ChatWeb({ url, close }: { url: string; close: () => void }) {
  const [address, setAddress] = useState(url)
  const [shown, setShown] = useState(url)
  const [version, setVersion] = useState(0)
  const go = () => { const next = /^https?:\/\//.test(address) ? address : `http://${address}`; if (isLocalPage(next)) { setShown(next); setVersion(value => value + 1) } }
  return <section className="agent-web" aria-label={t('Page preview')}>
    <header className="agent-side-head">
      <Icon name="eye" size={14} />
      <form className="agent-web-address" onSubmit={event => { event.preventDefault(); go() }}><input value={address} onChange={event => setAddress(event.target.value)} aria-label={t('Address')} spellCheck={false} /></form>
      <button className="desk-icon" onClick={() => setVersion(value => value + 1)} title={t('Reload')} aria-label={t('Reload')}><Icon name="refresh" size={14} /></button>
      <a className="desk-icon" href={shown} target="_blank" rel="noreferrer" title={t('Open in the web browser')} aria-label={t('Open in the web browser')}><Icon name="external" size={14} /></a>
      <button className="desk-icon" onClick={close} title={`${t('Close')} · Esc`} aria-label={t('Close')}><Icon name="close" size={14} /></button>
    </header>
    <iframe key={`${shown}#${version}`} className="agent-file-page" src={shown} title={t('Page preview')} sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads" />
  </section>
}
