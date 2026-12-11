import { t } from '../i18n'

// Açık sürüm (desktop/acik-yayin/, scripts/acik-yayin.mjs): the Connections screen's AI part holds only the two
// agents the chats run on, Claude and Codex, each signed in with the person's own account. No service keys.

/** The two agents' own accounts (readiness checks `claude` and `codex`): Codex signs in with a ChatGPT account. */
export interface AgentAccount { id: string; title: string; state: string; detail: string; fix?: string }
const ACCOUNT_LINE: Record<string, string> = { claude: 'Anthropic account', codex: 'ChatGPT account' }

export default function AiConnections({ accounts = [], busy: working = '', onFix }: { accounts?: AgentAccount[]; busy?: string; onFix?: (id: string) => void }) {
  return <section className="rd-group ai-conn">
    <h4>{t('AI services')}</h4>
    <p className="tm-muted">{t('The chats run on these two agents, each signed in with your own account.')}</p>
    <div className="ai-grid">
      {accounts.map(account => <div key={account.id} className={`ai-card${account.state === 'ok' ? ' on' : ''}`} data-agent={account.id}>
        <div className="ai-top">
          <i className="ai-dot" title={account.state === 'ok' ? t('Connected') : t('Not connected')} />
          <div className="ai-text"><b>{account.title}</b><span title={account.detail}>{t(ACCOUNT_LINE[account.id] ?? account.id)}</span></div>
          {account.fix && <button className="tm-btn primary" disabled={!!working} onClick={() => onFix?.(account.id)}>{working === account.id ? t('Working…') : account.fix.startsWith('install-') ? t('Install now') : t('Sign in')}</button>}
        </div>
        {account.state !== 'ok' && <p className="ai-note">{account.detail}</p>}
      </div>)}
    </div>
  </section>
}
