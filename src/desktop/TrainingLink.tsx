import type { WorkspaceEntity } from '../types'
import { trainingHash } from './trainingRoute'
import { t } from '../i18n'
import './cards.css'

/** The workspace card that holds the lessons to watch and the books to read. */
const TRAINING_ID = 'egitim'

/** A big "🎓 Training" link on the home pages; shown only while the training card exists. One click opens the
 * curriculum map (TrainingMap.tsx); the card itself (the reading list) is linked from there. */
export default function TrainingLink({ entities, className }: { entities: WorkspaceEntity[]; className: string }) {
  const card = entities.find(item => item.id === TRAINING_ID && item.status !== 'archived')
  if (!card) return null
  return <a className={`training-link ${className}`} href={trainingHash()} title={t('Open the curriculum map')}>
    <span className="training-link-icon" aria-hidden="true">{'\u{1F393}'}</span>
    <span className="training-link-text"><b>{t('Training')}</b>{card.description && <small>{card.description}</small>}</span>
  </a>
}
