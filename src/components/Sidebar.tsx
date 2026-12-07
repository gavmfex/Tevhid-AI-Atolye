import type { RefObject } from 'react'
import type { WorkspaceEntity } from '../types'
import { entityHash } from '../lib/route'
import { categoryIcon, categoryLabel } from '../lib/categories'
import { contentUrl } from '../desktop/client'
import BrandLogo from './BrandLogo'
import BrandText from './BrandText'
import { t, lang } from '../i18n'

interface SidebarProps {
  pinned: WorkspaceEntity[]
  grouped: Map<string, WorkspaceEntity[]>
  activeId: string | null
  query: string
  onQuery: (q: string) => void
  searchRef: RefObject<HTMLInputElement | null>
  archivedCount: number
  showArchived: boolean
  onToggleArchived: () => void
  total: number
  offline: boolean
  lastSync: Date | null
  onCollapse: () => void
}

function Item({ entity, active }: { entity: WorkspaceEntity; active: boolean }) {
  return (
    <a
      href={entityHash(entity.id)}
      className={`sidebar-item${active ? ' active' : ''}${entity.pinned ? ' pinned' : ''}`}
      aria-current={active ? 'page' : undefined}
    >
      <span className="item-icon" aria-hidden="true">
        {entity.icon ? <img src={contentUrl(`/workspace/${entity.folder}/${entity.icon}`)} width="24" height="24" alt="" decoding="async" /> : categoryIcon(entity.category)}
      </span>
      <span className="item-text">{entity.title}</span>
      <span className={`status-dot ${entity.status}`} title={t(entity.status)} />
    </a>
  )
}

export default function Sidebar({
  pinned,
  grouped,
  activeId,
  query,
  onQuery,
  searchRef,
  archivedCount,
  showArchived,
  onToggleArchived,
  total,
  offline,
  lastSync,
  onCollapse,
}: SidebarProps) {
  const empty = pinned.length === 0 && grouped.size === 0

  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <BrandLogo size={54} />
        <div className="brand-text">
          <BrandText height={18} />
          <span className="brand-sub">Oyun Geliştirme Stüdyosu</span>
        </div>
        <button
          className="sidebar-collapse"
          onClick={onCollapse}
          title={`${t('Hide menu')} ( [ )`}
          aria-label={t('Hide menu')}
        >
          ‹
        </button>
      </div>

      <div className="sidebar-search">
        <span className="search-icon" aria-hidden="true">
          {'⌕'}
        </span>
        <input
          ref={searchRef}
          value={query}
          onChange={ev => onQuery(ev.target.value)}
          onKeyDown={ev => {
            if (ev.key === 'Escape') {
              onQuery('')
              ev.currentTarget.blur()
            }
          }}
          placeholder={`${t('Search…')}  ( / )`}
          aria-label={t('Search entities')}
        />
        {query && (
          <button className="search-clear" onClick={() => onQuery('')} aria-label={t('Clear search')}>
            ×
          </button>
        )}
      </div>

      <nav className="sidebar-list">
        {pinned.length > 0 && (
          <div>
            <div className="sidebar-section">
              <span className="sidebar-label">{'\u{1F4CC}'} {t('pinned')}</span>
            </div>
            {pinned.map(e => (
              <Item key={e.id} entity={e} active={e.id === activeId} />
            ))}
          </div>
        )}

        {[...grouped.entries()].map(([cat, list]) => (
          <div key={cat}>
            <div className="sidebar-section">
              <span className="sidebar-label">{t(categoryLabel(cat))}</span>
              <span className="sidebar-count">{list.length}</span>
            </div>
            {list.map(e => (
              <Item key={e.id} entity={e} active={e.id === activeId} />
            ))}
          </div>
        ))}

        {empty && <div className="sidebar-empty">{t('Nothing matches.')}</div>}

        {archivedCount > 0 && !query && (
          <button className="sidebar-archive-toggle" onClick={onToggleArchived}>
            {showArchived
              ? `▼ ${t('Hide archive ({count})', { count: archivedCount })}`
              : `▶ ${t('Show archive ({count})', { count: archivedCount })}`}
          </button>
        )}
      </nav>

      <footer className="sidebar-foot">
        <span className={`sync-dot${offline ? ' offline' : ''}`} />
        <span>
          {total} {t('entities')} ·{' '}
          {offline
            ? t('offline')
            : lastSync
              ? t('synced {time}', { time: lastSync.toLocaleTimeString(lang === 'tr' ? 'tr-TR' : 'en-US', { hour: '2-digit', minute: '2-digit' }) })
              : t('syncing…')}
        </span>
      </footer>
    </aside>
  )
}
