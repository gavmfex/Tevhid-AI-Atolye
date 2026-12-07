import type { WorkspaceEntity } from '../types'
import { entityHash } from '../lib/route'
import { categoryIcon, categoryLabel } from '../lib/categories'
import { contentUrl } from '../desktop/client'
import { t } from '../i18n'

/**
 * The design-system card: glass surface over the aura, gradient edge
 * (pink→purple; amber when pinned), glow + lift on hover. Building
 * block of the home grid; mirrored as `.mak-card` in
 * scripts/shared/report_style.py for generated reports.
 */
export default function MakCard({ entity }: { entity: WorkspaceEntity }) {
  const steps = entity.steps.length
  return (
    <a
      href={entityHash(entity.id)}
      className={`mak-card entity-card${entity.pinned ? ' pinned' : ''}`}
      data-entity={entity.id}
    >
      <div className="card-top">
        <span className="chip">
          <span aria-hidden="true">{categoryIcon(entity.category)}</span>
          {entity.category ? t(categoryLabel(entity.category)) : t('other')}
        </span>
        {entity.pinned && <span className="chip chip-pin">{t('pinned')}</span>}
        <span className={`status-dot ${entity.status}`} title={t(entity.status)} />
      </div>

      <div className="card-project-title">
        {entity.icon && <img className="card-project-icon" src={contentUrl(`/workspace/${entity.folder}/${entity.icon}`)} width="48" height="48" alt="" loading="lazy" decoding="async" />}
        <h3 className="card-title">{entity.title}</h3>
      </div>

      {entity.description && <p className="card-desc">{entity.description}</p>}

      <div className="card-foot">
        <span>
          {t(steps === 1 ? '{count} step' : '{count} steps', { count: steps })}
        </span>
        <span>·</span>
        <span>{entity.updated ?? entity.created}</span>
        <span className="card-open" aria-hidden="true">
          {t('open')} →
        </span>
      </div>
    </a>
  )
}
