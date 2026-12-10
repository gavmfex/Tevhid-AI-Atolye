import type { WorkspaceEntity } from '../types'
import ProjectCard, { ProjectTile } from '../desktop/ProjectCard'
import TodayStrip from '../desktop/TodayStrip'
import { PrototypeShelf } from '../desktop/PrototypeShelf'
import { MockupShelf } from '../desktop/MockupShelf'
import { CardDialog } from '../desktop/CardDialog'
import { TaskBoard, TaskDialog } from '../desktop/TaskBoard'
import { isDesktop } from '../desktop/client'
import { useState, type ComponentType } from 'react'
import MakCard from './MakCard'
import BrandLogo from './BrandLogo'
import { t } from '../i18n'

// The home "Training" link belongs to the owner's own install; the open copy leaves it out (desktop/acik-yayin.json).
const TrainingLink = Object.values(import.meta.glob<ComponentType<{ entities: WorkspaceEntity[]; className: string }>>('../desktop/TrainingLink.tsx', { eager: true, import: 'default' }))[0] as ComponentType<{ entities: WorkspaceEntity[]; className: string }> | undefined

interface HomeGridProps {
  entities: WorkspaceEntity[]
  pinned: WorkspaceEntity[]
  grouped: Map<string, WorkspaceEntity[]>
  /** Unpinned visible cards, newest first. */
  recent: WorkspaceEntity[]
  categories: string[]
  offline: boolean
  searching: boolean
  query: string
}

export default function HomeGrid({
  entities,
  pinned,
  grouped,
  recent,
  categories,
  offline,
  searching,
  query,
}: HomeGridProps) {
  const activeCount = entities.filter(e => e.status === 'active').length
  const categoryCount = new Set(entities.map(e => e.category || 'other')).size
  const shown = pinned.length + [...grouped.values()].reduce((n, list) => n + list.length, 0)
  // Included game projects get their own section first; the remaining cards keep their groups.
  const projects = [...pinned, ...[...grouped.values()].flat()].filter(e => e.project)
  // A card that belongs to a project lives on that project's page; search still finds it.
  const own = (e: WorkspaceEntity) => !e.project && (searching || !e.parent || !entities.some(p => p.id === e.parent))
  const pinnedCards = pinned.filter(own)
  // One grid for everything else: per-category sections left a single card per row.
  // On the desktop pinned cards lead the recent work instead of a section of their own.
  const others = isDesktop ? [...pinnedCards, ...recent.filter(own)] : recent.filter(own)
  const [creating, setCreating] = useState(false)
  const [creatingTask, setCreatingTask] = useState(false)

  return (
    <div className="home">
      <header className="home-hero">
        <BrandLogo size={84} />
        <div>
          <h1 className="home-title">{t('Peace be upon you')}</h1>
          <p className="home-sub">
            <b>{activeCount}</b> {t('active')} · <b>{entities.length}</b> {t('entities')} ·{' '}
            <b>{categoryCount}</b> {t('categories')}
            {offline && <span className="home-offline"> · {t('workspace.json unreachable')}</span>}
          </p>
        </div>
        {isDesktop && <div className="home-actions"><button className="home-new" onClick={() => setCreatingTask(true)}>+ {t('New task')}</button><button className="home-new" onClick={() => setCreating(true)}>+ {t('New card')}</button></div>}
      </header>

      {!searching && <TodayStrip entities={entities} />}
      {!searching && isDesktop && TrainingLink && <TrainingLink entities={entities} className="today-training" />}
      {creating && <CardDialog categories={categories} close={() => setCreating(false)} />}
      {creatingTask && <TaskDialog entities={entities} close={() => setCreatingTask(false)} />}

      {searching && (
        <p className="home-filter">
          {shown === 0
            ? t('No matches for “{query}” — archive included', { query: query.trim() })
            : t(shown === 1 ? '{count} match for “{query}” — archive included' : '{count} matches for “{query}” — archive included', { count: shown, query: query.trim() })}
        </p>
      )}

      {projects.length > 0 && (
        <section className="home-section">
          <div className="section-head">
            <span className="section-title">{'\u{1F3AE}'} {t('My projects')}</span>
            <span className="section-count">{projects.length}</span>
          </div>
          {isDesktop ? <div className="project-tiles">
            {projects.map(e => <ProjectTile key={e.id} entity={e} cards={entities.filter(c => c.parent === e.id && c.status !== 'archived').length} />)}
          </div> : <div className="card-grid">
            {projects.map(e => (
              <ProjectCard key={e.id} entity={e} cards={entities.filter(c => c.parent === e.id && c.status !== 'archived').length} />
            ))}
          </div>}
        </section>
      )}

      {/* Desktop order (layout B): Today, projects, prototypes, mockups, task board, recent work. */}
      {!searching && isDesktop && <PrototypeShelf />}
      {!searching && isDesktop && <MockupShelf />}
      {!searching && isDesktop && <TaskBoard entities={entities} />}

      {!isDesktop && pinnedCards.length > 0 && (
        <section className="home-section">
          <div className="section-head">
            <span className="section-title">{'\u{1F4CC}'} {t('pinned')}</span>
            <span className="section-count">{pinnedCards.length}</span>
          </div>
          <div className="card-grid">
            {pinnedCards.map(e => (
              <MakCard key={e.id} entity={e} />
            ))}
          </div>
        </section>
      )}

      {others.length > 0 && (
        <section className="home-section">
          <div className="section-head">
            <span className="section-title">{searching ? '\u{1F50E}' : '\u{1F552}'} {searching ? t('Results') : t('Recent work')}</span>
            <span className="section-count">{others.length}</span>
          </div>
          <div className="card-grid">
            {others.map(e => (
              <MakCard key={e.id} entity={e} />
            ))}
          </div>
        </section>
      )}

      {shown === 0 && !searching && (
        <div className="home-empty">
          {offline
            ? t('Could not load the workspace cards. Check that the app service is running, then refresh.')
            : t('Nothing here yet. New work will appear as cards.')}
        </div>
      )}
    </div>
  )
}
