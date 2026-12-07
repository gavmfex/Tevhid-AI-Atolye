import type { WorkspaceEntity } from '../types'
import { entityHash, ASSETS_STEP } from '../lib/route'
import { Icon } from './Icons'
import { prototypeHash } from './PrototypeShelf'
import { MOCKUPS_ID, mockupHash, projectMockupsHash, useMockupGroups } from './MockupShelf'
import { SCREENSHOTS_ID } from './screenshotRoute'
import { EMOJIS_ID } from './emojiRoute'
import { t } from '../i18n'
import './projects.css'

export type AssetTab = 'files' | 'prototypes' | 'mockups' | 'screenshots' | 'emojis'

/** Varlıklar's own tabs (2026-10-29): the game's files, prototypes, mockups, screenshots and emojis
 * live under the one Assets row of the left bar instead of a row each. Files, prototypes and mockups
 * follow the chosen project; screenshots and emojis belong to the whole Workshop. */
export default function AssetTabs({ project, active }: { project: WorkspaceEntity | null; active: AssetTab }) {
  const { groups } = useMockupGroups()
  const mine = project ? (groups ?? []).filter(group => group.project === project.id) : []
  const tabs: { id: AssetTab; icon: string; label: string; href: string }[] = [
    ...(project ? [{ id: 'files' as const, icon: 'box', label: t('Game files'), href: `${entityHash(project.id, ASSETS_STEP)}?dosyalar=1` }] : []),
    { id: 'prototypes', icon: 'flask', label: t('Prototypes'), href: prototypeHash(undefined, project?.id) },
    // A project with one mockup group opens straight on it.
    { id: 'mockups', icon: 'mockup', label: t('Mockups'), href: mine.length === 1 ? mockupHash(mine[0].id) : project ? projectMockupsHash(project.id) : `#/${MOCKUPS_ID}` },
    { id: 'screenshots', icon: 'camera', label: t('Screenshots'), href: `#/${SCREENSHOTS_ID}` },
    { id: 'emojis', icon: 'emoji', label: t('Emojis'), href: `#/${EMOJIS_ID}` },
  ]
  return <div className="asset-tabs-bar"><nav className="project-tabs asset-tabs" aria-label={t('Asset sections')}>
    {tabs.map(tab => <a key={tab.id} className={`project-tab${active === tab.id ? ' active' : ''}`} href={tab.href} aria-current={active === tab.id ? 'page' : undefined}>
      <Icon name={tab.icon} size={15} /><span>{tab.label}</span>
    </a>)}
  </nav></div>
}
