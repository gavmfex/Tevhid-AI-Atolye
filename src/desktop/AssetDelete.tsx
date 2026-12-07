import type { AssetPick } from './assetRemoval'
import { Icon } from './Icons'
import { t } from '../i18n'
import './asset-delete.css'

// The selection bar, the button that starts choosing and the tick on a card, shared by the
// catalogue and the All files gallery (assetRemoval.ts deletes).

/** The bar along the bottom while choosing: the count, tick all shown, clear, delete and done. */
export function PickBar({ pick, shown, busy, onDelete, onSend }: { pick: AssetPick; shown: string[]; busy: boolean; onDelete: () => void; onSend?: () => void }) {
  if (!pick.on) return null
  const all = shown.length > 0 && shown.every(path => pick.picked.has(path))
  return <div className="asset-pick-bar" role="toolbar" aria-label={t('Selected files')}>
    <b>{t('{count} selected', { count: pick.picked.size })}</b>
    <button type="button" className="asset-pick-button" onClick={() => all ? pick.clear() : pick.add(shown)} disabled={!shown.length}>{all ? t('Clear selection') : t('Select all shown ({count})', { count: shown.length })}</button>
    {!all && pick.picked.size > 0 && <button type="button" className="asset-pick-button" onClick={pick.clear}>{t('Clear selection')}</button>}
    <span className="asset-pick-space" />
    {onSend && <button type="button" className="asset-pick-button" onClick={onSend} disabled={!pick.picked.size}><Icon name="chats" size={14} />{t('Send to a chat…')}</button>}
    <button type="button" className="asset-pick-button danger" onClick={onDelete} disabled={busy || !pick.picked.size}><Icon name="trash" size={14} />{t('Delete for good')}</button>
    <button type="button" className="asset-pick-button" onClick={pick.stop}>{t('Done')}</button>
  </div>
}

/** The button that starts choosing, beside a view's search. */
export function PickToggle({ pick, className }: { pick: AssetPick; className: string }) {
  return <button type="button" className={className} aria-pressed={pick.on} onClick={pick.on ? pick.stop : pick.start} title={t('Select files to send to a chat or delete')}><Icon name="check" size={14} />{t('Select')}</button>
}

/** The tick in a card's corner while choosing. */
export function PickMark({ on }: { on: boolean }) {
  return <span className="asset-pick-mark" data-on={on || undefined} aria-hidden="true">{on ? '✓' : ''}</span>
}
