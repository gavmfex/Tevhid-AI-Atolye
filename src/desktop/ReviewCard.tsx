import { useContext, useState } from 'react'
import { Icon } from './Icons'
import { ChatSend, PathContext } from './chatPaths'
import { t } from '../i18n'

// Claude Code's "Code review" card: `/code-review` reports its findings with the ReportFindings tool, and the chat
// shows them grouped by file. "Fix this one" asks for one fix, "Apply fixes" for every finding still open;
// a dismissed finding stays out of both (remembered on this computer).

type Finding = { file: string; line?: number; summary: string; short_summary?: string; failure_scenario?: string; category?: string; verdict?: string; outcome?: 'fixed' | 'skipped' | 'no_change_needed' }
const outcomes: Record<string, string> = { fixed: 'Fixed', skipped: 'Skipped', no_change_needed: 'No change needed' }
const place = (finding: Finding) => `${finding.file}${finding.line ? `:${finding.line}` : ''}`
const KEY = (id: string) => `atolye.review.dismissed.${id}`

export default function ReviewCard({ id, input }: { id: string; input: Record<string, unknown> | null }) {
  const findings = (Array.isArray(input?.findings) ? input.findings : []).filter((item): item is Finding => !!item && typeof (item as Finding).file === 'string' && typeof (item as Finding).summary === 'string')
  const level = typeof input?.level === 'string' ? input.level : null
  const send = useContext(ChatSend), paths = useContext(PathContext)
  const [dismissed, setDismissed] = useState<number[]>(() => { try { return JSON.parse(localStorage.getItem(KEY(id)) || '[]') as number[] } catch { return [] } })
  const [open, setOpen] = useState<number | null>(null)
  const dismiss = (index: number) => { const next = [...dismissed, index]; setDismissed(next); try { localStorage.setItem(KEY(id), JSON.stringify(next)) } catch { /* yalnızca bu oturum */ } }
  const live = findings.map((finding, index) => ({ finding, index })).filter(({ finding, index }) => !dismissed.includes(index) && !finding.outcome)
  const fixOne = (finding: Finding) => send?.(t('Fix this finding from the code review: `{place}` — {summary}', { place: place(finding), summary: finding.summary }))
  const fixAll = () => send?.([t('Fix the open findings from the code review:'), ...live.map(({ finding }) => `- \`${place(finding)}\` — ${finding.summary}`)].join('\n'))
  const files = [...new Set(findings.map(finding => finding.file))]
  // Asked now, so the file is known by the time a finding is opened.
  for (const file of files) paths?.resolve(file)
  const openFile = (finding: Finding) => {
    const found = paths?.resolve(finding.file)
    if (found) paths?.open({ ...found, line: finding.line || null })
  }

  return <div className="agent-review">
    <header><Icon name="search" size={14} /><strong>{t('Code review')}</strong><span>{level && `${level} · `}{findings.length ? t('{n} findings', { n: findings.length }) : t('No findings')}</span></header>
    {files.map(file => <section key={file}>
      <h4>{file}</h4>
      {findings.map((finding, index) => finding.file !== file ? null : <div key={index} className={`agent-review-item${dismissed.includes(index) ? ' dismissed' : ''}${finding.outcome ? ` done ${finding.outcome}` : ''}`}>
        <button className="agent-review-claim" onClick={() => setOpen(open === index ? null : index)} aria-expanded={open === index}>
          {finding.category && <i>{finding.category}</i>}<span>{finding.short_summary || finding.summary}</span>{finding.line && <small>{t('line {n}', { n: finding.line })}</small>}
        </button>
        {finding.outcome && <em>{t(outcomes[finding.outcome])}</em>}
        {!finding.outcome && !dismissed.includes(index) && <span className="agent-review-actions">
          <button onClick={() => void fixOne(finding)} disabled={!send}>{t('Fix this one')}</button>
          <button className="desk-icon" onClick={() => dismiss(index)} title={t('Dismiss')} aria-label={t('Dismiss')}><Icon name="close" size={12} /></button>
        </span>}
        {open === index && <div className="agent-review-detail">
          {finding.short_summary && <p>{finding.summary}</p>}
          {finding.failure_scenario && <p><b>{t('When it fails:')}</b> {finding.failure_scenario}</p>}
          <button onClick={() => openFile(finding)}>{t('Open at this line')}</button>
        </div>}
      </div>)}
    </section>)}
    {live.length > 0 && <footer><button className="primary" onClick={() => void fixAll()} disabled={!send}>{t('Apply fixes')} · {live.length}</button></footer>}
  </div>
}
