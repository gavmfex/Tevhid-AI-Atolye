import type { ReactNode } from 'react'
import type { WorkspaceEntity } from '../types'
import { t } from '../i18n'

interface TopbarProps {
  entity: WorkspaceEntity | null
  stepIndex: number
  onStep: (id: string, index: number) => void
  onHome: () => void
  reportUrl: string | null
  /** Card actions (desktop only). */
  actions?: ReactNode
  /** Tabs before the steps (a project's card grid and its assets). */
  leads?: { label: string; active: boolean; onClick: () => void }[]
  /** Hide the step tabs (a desktop project: its sections are in the left bar). */
  hideSteps?: boolean
  /** The open section, shown at the end of the breadcrumb. */
  section?: string | null
}

export default function Topbar({ entity, stepIndex, onStep, onHome, reportUrl, actions, leads = [], hideSteps = false, section = null }: TopbarProps) {
  return (
    <div className="topbar">
      <nav className="breadcrumb" aria-label={t('Breadcrumb')}>
        <button className="crumb-link" onClick={onHome}>
          {t('Workspace')}
        </button>
        {entity && (
          <>
            <span className="crumb-sep">/</span>
            <span className="crumb-current">{entity.title}</span>
            {section && <><span className="crumb-sep">/</span><span className="crumb-current">{section}</span></>}
          </>
        )}
      </nav>

      {entity && (
        <div className="topbar-right">
          {!hideSteps && (entity.steps.length > 0 || leads.length > 0) && (
            <div className="step-tabs" role="tablist">
              {leads.map(lead => (
                <button key={lead.label} role="tab" aria-selected={lead.active} className={`step-tab${lead.active ? ' active' : ''}`} onClick={lead.onClick} title={lead.label}>
                  {lead.label}
                </button>
              ))}
              {entity.steps.map((s, i) => (
                <button
                  key={i}
                  role="tab"
                  aria-selected={i === stepIndex}
                  className={`step-tab${i === stepIndex ? ' active' : ''}`}
                  onClick={() => onStep(entity.id, i)}
                  title={s.name}
                >
                  {s.name}
                </button>
              ))}
            </div>
          )}
          {reportUrl && (
            <a
              className="open-ext"
              href={reportUrl}
              target="_blank"
              rel="noreferrer"
              title={t('Open report in a new tab')}
            >
              ↗
            </a>
          )}
          {actions}
        </div>
      )}
    </div>
  )
}
