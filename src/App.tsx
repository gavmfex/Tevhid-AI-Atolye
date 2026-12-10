import { PRODUCT_NAME } from '@/lib/product'
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ComponentType } from 'react'
import type { WorkspaceEntity } from './types'
import { useWorkspace, archiveCutoff } from './lib/workspace'
import { parseHash, entityHash, resolveStep, ASSETS_STEP, CARDS_ID, CHATS_STEP, ENGINE_STEP, PLAN_STEP, REWARDS_STEP, ISSUES_STEP, type Route } from './lib/route'
import BrandLogo from './components/BrandLogo'
import Sidebar from './components/Sidebar'
import Topbar from './components/Topbar'
import HomeGrid from './components/HomeGrid'
import { api, contentUrl, isDesktop } from './desktop/client'
import { ParentBar, ProjectBar } from './desktop/ProjectCard'
import { usePlanIndex } from './desktop/projectData'
import { CardMenu } from './desktop/CardDialog'
import { TaskPanel } from './desktop/TaskBoard'
import { PROTOTYPES_ID, prototypeFromHash, prototypeProjectFromHash } from './desktop/PrototypeShelf'
import { MOCKUPS_ID, mockupFromHash, useMockupGroups } from './desktop/MockupShelf'
import { SCREENSHOTS_ID, screenshotFromHash } from './desktop/screenshotRoute'
import { WORKNET_ID, workNetFromHash } from './desktop/workNetRoute'
import { EMOJIS_ID, emojiFromHash } from './desktop/emojiRoute'
import { FEATURES_ID, featuresFromHash } from './desktop/featuresRoute'
import { SOUNDS_ID, soundsFromHash } from './desktop/soundsRoute'
import { CHAT_LABELS_ID, chatLabelsFromHash } from './desktop/chatLabelsRoute'
import { PHONE_ID, phoneFromHash } from './desktop/phoneRoute'
import { REPORT_ID, reportFromHash } from './desktop/workReportRoute'
import { ULTRA_ID, ultraFromHash } from './desktop/ultraRoute'
import { PLANS_ID, planFromHash } from './desktop/planRoute'
import { READY_ID, readyFromHash } from './desktop/routes'
import WorkSidebar from './desktop/WorkSidebar'
import AssetTabs, { type AssetTab } from './desktop/AssetTabs'
import { t } from './i18n'
import ReportBoundary from './components/ReportBoundary'

const Compare3D = lazy(() => import('./components/Compare3D'))
const ReportViewer = lazy(() => import('./components/ReportViewer'))
const ProjectHome = lazy(() => import('./desktop/ProjectHome'))
const ProjectChats = lazy(() => import('./desktop/ProjectHome').then(module => ({ default: module.ProjectChats })))
const ProjectAssets = lazy(() => import('./desktop/ProjectAssets'))
const ProjectPlan = lazy(() => import('./desktop/ProjectAssets').then(module => ({ default: module.ProjectPlan })))
const EngineRoom = lazy(() => import('./desktop/EngineRoom'))
const RewardMap = lazy(() => import('./desktop/RewardMap'))
const IssuesScreen = lazy(() => import('./desktop/Issues'))
const PrototypesScreen = lazy(() => import('./desktop/Prototypes'))
const MockupsScreen = lazy(() => import('./desktop/Mockups'))
const ScreenshotsScreen = lazy(() => import('./desktop/Screenshots'))
const ChatsScreen = lazy(() => import('./desktop/ChatDock'))
const EmojisScreen = lazy(() => import('./desktop/Emojis'))
const FeaturesScreen = lazy(() => import('./desktop/Features'))
const SoundsScreen = lazy(() => import('./desktop/Sounds'))
const ChatLabelsScreen = lazy(() => import('./desktop/ChatLabelsPage'))
const PhoneScreen = lazy(() => import('./desktop/PhoneScreen'))
const WorkReportScreen = lazy(() => import('./desktop/WorkReport'))
// The Eğitim haritası belongs to the owner's own install: the open copy leaves its files out (desktop/acik-yayin.json),
// so the screen and its route exist only where they are found.
const trainingRoutes = Object.values(import.meta.glob<{ TRAINING_MAP_ID: string; trainingFromHash: () => boolean }>('./desktop/trainingRoute.ts', { eager: true }))[0]
const trainingLoader = Object.values(import.meta.glob<{ default: ComponentType<{ entities: WorkspaceEntity[] }> }>('./desktop/TrainingMap.tsx'))[0]
const TrainingMapScreen = trainingRoutes && trainingLoader ? lazy(trainingLoader) : null
const UltraScreen = lazy(() => import('./desktop/UltraTakip'))
const PlansScreen = lazy(() => import('./desktop/Plans'))
const ReadinessScreen = lazy(() => import('./desktop/Readiness'))
const HomeScreen = lazy(() => import('./desktop/HomeScreen'))

const CHOSEN_PROJECT_KEY = 'atolye.project'
// Away from the window this long and a new day has begun: the Home page greets the user again.
const NEW_DAY_AWAY_MS = 3 * 3600000

// Whether a project has an Engine Room (motor-odasi/motor.json); remembered per project card.
const engineKnown = new Map<string, boolean>()
function useEngineAvailable(id: string | null, enabled: boolean): boolean | null {
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!enabled || !id || engineKnown.has(id)) return
    let live = true
    api<{ available: boolean }>(`/projects/${encodeURIComponent(id)}/engine?summary=1`)
      .then(value => { engineKnown.set(id, !!value.available) }, () => { engineKnown.set(id, false) })
      .finally(() => { if (live) setTick(tick => tick + 1) })
    return () => { live = false }
  }, [id, enabled])
  return enabled && id ? engineKnown.get(id) ?? null : null
}

// Freshly-touched work always burns at the top: sort by `updated` (falls back
// to `created`), regardless of status — a report Mak just edited must not sink
// under long-lived "active" entities. Status only breaks ties.
const lastTouched = (e: WorkspaceEntity) => e.updated ?? e.created
const statusRank = (e: WorkspaceEntity) => (e.status === 'active' ? 0 : 1)
const byFreshness = (a: WorkspaceEntity, b: WorkspaceEntity) =>
  lastTouched(b).localeCompare(lastTouched(a)) || statusRank(a) - statusRank(b)

export default function App() {
  const { workspace, offline, lastSync } = useWorkspace()
  const [route, setRoute] = useState<Route>(parseHash)
  const [query, setQuery] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [collapsed, setCollapsed] = useState(
    () => isDesktop || localStorage.getItem('mak.sidebarCollapsed') === '1',
  )
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    localStorage.setItem('mak.sidebarCollapsed', collapsed ? '1' : '0')
  }, [collapsed])

  const entities = workspace?.entities ?? []
  const entity = entities.find(e => e.id === route.id) ?? null

  // A project opens on its own front page (ProjectHome); every section is a row of the left bar.
  const projectTabs = !!entity?.project && isDesktop
  const engineAvailable = useEngineAvailable(entity?.id ?? null, projectTabs)
  const overview = projectTabs && route.step === -1
  const engineView = projectTabs && route.step === ENGINE_STEP
  const assetsView = projectTabs && route.step === ASSETS_STEP
  const projectPlanView = projectTabs && route.step === PLAN_STEP
  const projectChatsView = projectTabs && route.step === CHATS_STEP
  const rewardsView = projectTabs && route.step === REWARDS_STEP
  const issuesView = projectTabs && route.step === ISSUES_STEP
  // #/prototipler[/<id>]: the Prototypes screen, which is not a card.
  const prototypeId = isDesktop && route.id === PROTOTYPES_ID && !entity ? prototypeFromHash() : null
  // #/prototipler…?proje=<id>: the screen narrowed to one project's prototypes (that project's section).
  const prototypeProject = prototypeId !== null ? prototypeProjectFromHash() : null
  // #/maketler[/<group>[/<mockup>]]: the Mockups screen, also not a card.
  const mockupRoute = isDesktop && route.id === MOCKUPS_ID && !entity ? mockupFromHash() : null
  // #/ekran-goruntuleri[/<day>]: the Screenshots screen (inbox/attachments).
  const screenshotRoute = isDesktop && route.id === SCREENSHOTS_ID && !entity ? screenshotFromHash() : null
  // #/sohbetler: the Chats screen, the Workshop's centre (the chat list and the open chat).
  const workNetRoute = isDesktop && route.id === WORKNET_ID && !entity ? workNetFromHash() : null
  // #/emojiler[/<set>]: the Emojiler screen (emoji sets, workspace/emoji).
  const emojiRoute = isDesktop && route.id === EMOJIS_ID && !entity ? emojiFromHash() : null
  // #/ozellikler[/<group>[/<item>]]: the Features screen (what the Workshop has and uses).
  const featuresRoute = isDesktop && route.id === FEATURES_ID && !entity ? featuresFromHash() : null
  // #/oyun-sesleri[?kategori=<id>]: the shared sound library of every game (ses-kutuphanesi).
  const soundsRoute = isDesktop && route.id === SOUNDS_ID && !entity ? soundsFromHash() : null
  // #/etiketler: the chat labels and how they look.
  const labelsRoute = isDesktop && route.id === CHAT_LABELS_ID && !entity && chatLabelsFromHash()
  // #/telefon: Telefon Ekranı, the connected phone's screenshots and their shortcut.
  const phoneRoute = isDesktop && route.id === PHONE_ID && !entity && phoneFromHash()
  // #/is-raporu[/<monday>]: İş raporu, the weekly work report Beyin writes each evening.
  const reportRoute = isDesktop && route.id === REPORT_ID && !entity ? reportFromHash() : null
  // #/egitim-haritasi: Eğitim haritası (owner's install only, see TrainingMapScreen above).
  const trainingRoute = !!TrainingMapScreen && !!trainingRoutes && isDesktop && route.id === trainingRoutes.TRAINING_MAP_ID && !entity && trainingRoutes.trainingFromHash()
  // #/ultra-takip: many coordinators at a glance (their chats keep running in Chats).
  const ultraRoute = isDesktop && route.id === ULTRA_ID && !entity && ultraFromHash()
  // #/hazirlik[/<project>]: is this computer ready for the user's tools, agents and engines.
  const readyRoute = isDesktop && route.id === READY_ID && !entity ? readyFromHash() : null
  // #/plan-agi[/<plan>[/<section>[/<card>]]]: Plan Ağı, each game's plan (board, cards, documents, lists, tables).
  const planRoute = isDesktop && route.id === PLANS_ID && !entity ? planFromHash() : null
  // #/kartlar: the cards, shelves and task board; the empty address is the Home page.
  const cardsPage = isDesktop && route.id === CARDS_ID && !entity
  const projectCards = entities.filter(item => item.project)
  // A plan belongs to a project (plan.json "project"): inside it the left bar stays on that project.
  const planIndex = usePlanIndex(!!planRoute?.plan)
  const planProject = planRoute?.plan ? planIndex?.find(item => item.id === planRoute.plan)?.project ?? null : null
  // Mockups belong to a project through their group (maket.json "project"): a group page opens inside
  // that project, under its tabs; #/maketler?proje=<id> is the project's own list of groups.
  const { groups: mockupGroups } = useMockupGroups(!!mockupRoute?.group)
  const mockupProject = !mockupRoute ? null : mockupRoute.group ? mockupGroups?.find(item => item.id === mockupRoute.group)?.project ?? null : mockupRoute.project
  // The project the left bar is about: the open project, or the project an open card belongs to.
  const workProject = entity?.project ? entity : entity?.parent ? entities.find(item => item.id === entity.parent && item.project) ?? null
    : prototypeProject ? projectCards.find(item => item.id === prototypeProject) ?? null
    : mockupProject ? projectCards.find(item => item.id === mockupProject) ?? null
    : planProject ? projectCards.find(item => item.id === planProject) ?? null : null
  // The project the user is in stays chosen on pages that belong to no project (Chats, Emojis,
  // Home…) until they pick another one, or "All projects", in the switcher. Kept across restarts.
  const readyProject = readyRoute?.project || null
  const routeProjectId = workProject?.id ?? (readyProject && projectCards.some(item => item.id === readyProject) ? readyProject : null)
  const [chosenProject, setChosenProject] = useState<string | null>(() => localStorage.getItem(CHOSEN_PROJECT_KEY))
  if (routeProjectId && routeProjectId !== chosenProject) setChosenProject(routeProjectId)
  useEffect(() => {
    if (chosenProject) localStorage.setItem(CHOSEN_PROJECT_KEY, chosenProject)
    else localStorage.removeItem(CHOSEN_PROJECT_KEY)
  }, [chosenProject])
  const menuProject = workProject ?? projectCards.find(item => item.id === chosenProject && item.status !== 'archived') ?? null
  const workEngine = useEngineAvailable(workProject?.id ?? null, isDesktop && !!workProject)
  const menuEngine = useEngineAvailable(menuProject?.id ?? null, isDesktop && !!menuProject)
  const workSection = engineView ? 'engine' as const : assetsView || rewardsView ? 'assets' as const : issuesView ? 'issues' as const
    : (prototypeProject || mockupProject) && workProject ? 'assets' as const : null
  // The project's tabs over its own Prototypes and Mockups lists and group pages; an open prototype or
  // mockup keeps the whole height for itself.
  const sideBar = workProject && !entity && ((prototypeProject && prototypeId === '') || (mockupProject && !mockupRoute?.key)) ? workProject : null
  // Varlıklar's tabs over the game's files, the prototype and mockup lists, screenshots and emojis;
  // an open prototype or mockup keeps the whole height for itself.
  const assetTab: AssetTab | null = !isDesktop ? null : rewardsView && entity ? 'files'
    : prototypeId === '' ? 'prototypes' : mockupRoute && !mockupRoute.key ? 'mockups' : screenshotRoute ? 'screenshots' : emojiRoute ? 'emojis' : null
  const assetTabs = assetTab && <AssetTabs project={assetTab === 'files' ? entity : menuProject} active={assetTab} />
  const stepIndex = entity && !(projectTabs && route.step < 0)
    ? resolveStep(entity.steps.length, route.step, entity.defaultStep)
    : -1
  const step = entity?.steps[stepIndex]
  const reportUrl = entity && step ? contentUrl(`/workspace/${entity.folder}/${step.path}`) : null

  // Hash → state: entity links navigate natively; this also covers back/forward.
  useEffect(() => {
    const onHash = () => { setRoute(parseHash()); if (isDesktop) setCollapsed(true) }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  // "/" focuses search; "[" toggles the sidebar (handy for a clean screen recording).
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const t = ev.target as HTMLElement | null
      const typing =
        t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
      if (typing) return
      if (ev.key === '/') {
        ev.preventDefault()
        searchRef.current?.focus()
      } else if (ev.key === '[') {
        ev.preventDefault()
        setCollapsed(v => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    document.title = entity ? `${PRODUCT_NAME} — ${entity.title}` : PRODUCT_NAME
  }, [entity])

  const goHome = useCallback(() => {
    history.pushState(null, '', window.location.pathname + window.location.search)
    setRoute({ id: null, step: -1 })
  }, [])

  // Left open overnight: the first return on a new day starts on the Home page, like opening the app does.
  useEffect(() => {
    if (!isDesktop) return
    let day = new Date().toDateString(), awaySince = 0
    const away = () => { awaySince = Date.now() }
    const back = () => {
      const today = new Date().toDateString()
      if (today !== day && awaySince && Date.now() - awaySince >= NEW_DAY_AWAY_MS) { setQuery(''); goHome() }
      day = today
    }
    window.addEventListener('blur', away)
    window.addEventListener('focus', back)
    return () => { window.removeEventListener('blur', away); window.removeEventListener('focus', back) }
  }, [goHome])

  // "All projects" in the switcher: forget the chosen project and go home.
  const leaveProject = useCallback(() => { setChosenProject(null); goHome() }, [goHome])

  const selectStep = useCallback((id: string, index: number) => {
    history.replaceState(null, '', entityHash(id, index))
    setRoute({ id, step: index })
  }, [])

  if (!workspace) {
    return (
      <div className="boot">
        <BrandLogo size={76} />
      </div>
    )
  }

  const q = query.trim().toLowerCase()
  const searching = q.length > 0
  // The Home page, unless the left bar is searching (its results list the cards).
  const homeScreen = isDesktop && !searching && !cardsPage && !entity && prototypeId === null && mockupRoute === null && screenshotRoute === null && workNetRoute === null && emojiRoute === null && featuresRoute === null && soundsRoute === null && !labelsRoute && !phoneRoute && reportRoute === null && !trainingRoute && !ultraRoute && readyRoute === null && planRoute === null
  const cutoff = archiveCutoff()
  // An explicit `archived` status always wins, so a card can be put away by hand
  // while it is still inside the 7-day window. Otherwise it is the date rule,
  // which `pinned` overrides in the other direction.
  const isArchived = (e: WorkspaceEntity) =>
    e.status === 'archived' || (!e.pinned && !e.sample && !e.project && !e.parent && lastTouched(e) < cutoff)
  const matchesQuery = (e: WorkspaceEntity) =>
    !searching ||
    [e.title, e.description, e.category, e.id].some(s => s && s.toLowerCase().includes(q))

  // Search digs through everything, archive included; otherwise the
  // archive stays hidden behind the toggle.
  const visible = entities.filter(
    e => matchesQuery(e) && (searching || showArchived || !isArchived(e)),
  )
  const archivedCount = entities.filter(isArchived).length

  const pinned = visible.filter(e => e.pinned).sort(byFreshness)
  const rest = visible.filter(e => !e.pinned).sort(byFreshness)
  // Category grouping is for the short working set only. With the archive open or a
  // search running the list is long and the useful order is purely "what did I touch
  // last", so buckets are dropped and everything stays in one date-sorted run.
  const categories = [...new Set(entities.map(e => e.category || 'other'))]
  const flat = showArchived || searching
  const grouped = new Map<string, WorkspaceEntity[]>()
  for (const e of rest) {
    const cat = flat ? t('by date') : e.category || t('other')
    if (!grouped.has(cat)) grouped.set(cat, [])
    grouped.get(cat)!.push(e)
  }

  return (
    <div className={isDesktop ? `app-layout ws-layout${collapsed ? '' : ' ws-open'}` : `app-layout${collapsed ? ' sidebar-collapsed' : ''}`} data-entity={route.id}>
      {/* In a narrow window the left bar slides in over the page (the "[" key also toggles it). */}
      {isDesktop && <button className="ws-menu-button" onClick={() => setCollapsed(value => !value)} title={`${t('Show menu')} ( [ )`} aria-label={t('Show menu')} aria-expanded={!collapsed}><BrandLogo size={30} animated={false} /></button>}
      {isDesktop ? <WorkSidebar
        entities={entities}
        project={menuProject}
        engine={menuEngine}
        prototypes={prototypeId !== null}
        mockups={mockupRoute !== null}
        screenshots={screenshotRoute !== null}
        home={!entity && !cardsPage && prototypeId === null && mockupRoute === null && screenshotRoute === null && workNetRoute === null && emojiRoute === null && featuresRoute === null && soundsRoute === null && !labelsRoute && !phoneRoute && reportRoute === null && !trainingRoute && !ultraRoute && readyRoute === null && planRoute === null}
        query={query}
        onQuery={setQuery}
        searchRef={searchRef}
        onHome={goHome}
        onLeaveProject={leaveProject}
      /> : <><Sidebar
        pinned={pinned}
        grouped={grouped}
        activeId={route.id}
        query={query}
        onQuery={setQuery}
        searchRef={searchRef}
        archivedCount={archivedCount}
        showArchived={showArchived}
        onToggleArchived={() => setShowArchived(v => !v)}
        total={entities.length}
        offline={offline}
        lastSync={lastSync}
        onCollapse={() => setCollapsed(true)}
      />

      <button
        className="sidebar-reopen"
        onClick={() => setCollapsed(false)}
        title={`${t('Show menu')} ( [ )`}
        aria-label={t('Show menu')}
      >
        <BrandLogo size={38} />
      </button></>}

      <main className="main">
        {!homeScreen && !(entity && (overview || assetsView || projectPlanView || projectChatsView)) && <Topbar
          entity={entity}
          stepIndex={stepIndex}
          onStep={selectStep}
          onHome={goHome}
          // A compare3d step's "report" is a JSON manifest — opening it raw in a
          // tab helps nobody, so the external link is hidden for those.
          reportUrl={step?.viewer === 'compare3d' ? null : reportUrl}
          actions={entity && isDesktop ? <CardMenu entity={entity} entities={entities} categories={categories} onStep={selectStep} /> : null}
          // On the desktop a project's sections and summary are tabs in the
          // project bar, so the top bar keeps only the way back.
          hideSteps={!!entity?.project && isDesktop}
          section={workSection === 'engine' ? t('Engine Room') : workSection === 'assets' ? (rewardsView ? t('Reward Map') : t('Assets')) : workSection === 'issues' ? t('To-do') : null}
        />}

        <div className={`content${((entity?.project && !(overview || assetsView || projectPlanView || projectChatsView)) || entity?.task || entity?.parent || sideBar || assetTab) && isDesktop ? ' with-project-bar' : ''}`}>
          <ReportBoundary key={ultraRoute ? 'ultra' : phoneRoute ? 'phone' : reportRoute ? 'is-raporu' : trainingRoute ? 'egitim-haritasi' : planRoute ? `plans-${planRoute.plan}` : readyRoute ? `ready-${readyRoute.project}` : featuresRoute ? `features-${featuresRoute.group}` : soundsRoute ? 'sounds' : workNetRoute ? 'worknet' : screenshotRoute ? `screenshots-${screenshotRoute.day}` : mockupRoute ? `mockups-${mockupRoute.group}` : prototypeId !== null ? `prototypes-${prototypeId}` : issuesView && entity ? `issues-${entity.id}` : engineView && entity ? `engine-${entity.id}` : rewardsView && entity ? `rewards-${entity.id}` : assetsView && entity ? `assets-${entity.id}` : overview && entity ? `project-${entity.id}` : projectPlanView && entity ? `plan-${entity.id}` : projectChatsView && entity ? `chats-${entity.id}` : reportUrl || 'home'} onHome={goHome}>
          {ultraRoute ? (
            <Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}><UltraScreen /></Suspense>
          ) : planRoute ? (
            <Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}><PlansScreen plan={planRoute.plan} section={planRoute.section} card={planRoute.card} projects={projectCards} /></Suspense>
          ) : readyRoute ? (
            <Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}><ReadinessScreen projects={projectCards} project={readyRoute.project} /></Suspense>
          ) : reportRoute ? (
            <Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}><WorkReportScreen week={reportRoute.week} projects={projectCards} /></Suspense>
          ) : trainingRoute ? (
            <Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}>{TrainingMapScreen && <TrainingMapScreen entities={entities} />}</Suspense>
          ) : phoneRoute ? (
            <Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}><PhoneScreen /></Suspense>
          ) : labelsRoute ? (
            <Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}><ChatLabelsScreen /></Suspense>
          ) : featuresRoute ? (
            <Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}><FeaturesScreen group={featuresRoute.group} item={featuresRoute.item} /></Suspense>
          ) : soundsRoute ? (
            <Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}><SoundsScreen category={soundsRoute.category} /></Suspense>
          ) : emojiRoute ? (
            <>{assetTabs}<Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}><EmojisScreen set={emojiRoute.set} /></Suspense></>
          ) : workNetRoute ? (
            <Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}><ChatsScreen /></Suspense>
          ) : screenshotRoute ? (
            <>{assetTabs}<Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}><ScreenshotsScreen day={screenshotRoute.day} /></Suspense></>
          ) : mockupRoute ? (
            <>{sideBar && <ProjectBar entity={sideBar} section="assets" engine={workEngine} />}{assetTabs}<Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}><MockupsScreen group={mockupRoute.group} mockup={mockupRoute.key} category={mockupRoute.category} project={mockupRoute.project} projects={projectCards} /></Suspense></>
          ) : prototypeId !== null ? (
            <>{sideBar && <ProjectBar entity={sideBar} section="assets" engine={workEngine} />}{assetTabs}<Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}><PrototypesScreen id={prototypeId} project={prototypeProject} projects={projectCards} /></Suspense></>
          ) : entity && overview ? (
            <Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}><ProjectHome key={entity.id} entity={entity} entities={entities} engine={engineAvailable} /></Suspense>
          ) : entity && projectPlanView ? (
            <Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}><ProjectPlan key={entity.id} entity={entity} /></Suspense>
          ) : entity && projectChatsView ? (
            <Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}><ProjectChats entity={entity} entities={entities} /></Suspense>
          ) : entity && engineView ? (
            <><ProjectBar entity={entity} categories={categories} section="engine" engine={engineAvailable} /><Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}><EngineRoom key={entity.id} entity={entity} /></Suspense></>
          ) : entity && issuesView ? (
            <><ProjectBar entity={entity} categories={categories} section="issues" engine={engineAvailable} /><Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}><IssuesScreen entity={entity} entities={entities} /></Suspense></>
          ) : entity && rewardsView ? (
            <><ProjectBar entity={entity} categories={categories} section="assets" engine={engineAvailable} />{assetTabs}<Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}><RewardMap key={entity.id} entity={entity} /></Suspense></>
          ) : entity && assetsView ? (
            <Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}><ProjectAssets key={entity.id} entity={entity} entities={entities} engine={engineAvailable} /></Suspense>
          ) : entity && reportUrl && step?.viewer === 'compare3d' ? (
            <Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}><Compare3D
              key={reportUrl}
              manifestUrl={reportUrl}
              baseUrl={reportUrl.slice(0, reportUrl.lastIndexOf('/'))}
            /></Suspense>
          ) : entity && reportUrl ? (
            <>{entity.project && isDesktop && <ProjectBar entity={entity} section="summary" engine={engineAvailable} />}{entity.parent && isDesktop && <ParentBar entity={entity} entities={entities} />}{entity.task && isDesktop && <TaskPanel entity={entity} entities={entities} />}<Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}><ReportViewer key={reportUrl} url={reportUrl} title={step?.name ?? entity.title} relativePath={`workspace/${entity.folder}/${step?.path}`} cardId={entity.id} /></Suspense></>
          ) : homeScreen ? (
            <Suspense fallback={<div className="boot"><BrandLogo size={56} animated={false} /></div>}><HomeScreen entities={entities} project={menuProject} /></Suspense>
          ) : (
            <HomeGrid
              entities={entities}
              pinned={pinned}
              grouped={grouped}
              recent={rest}
              categories={categories}
              offline={offline}
              searching={searching}
              query={query}
            />
          )}
          </ReportBoundary>
        </div>
      </main>
    </div>
  )
}
