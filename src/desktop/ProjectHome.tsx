import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { WorkspaceEntity } from '../types'
import { assetHash, CHATS_STEP, entityHash, ASSETS_STEP, ISSUES_STEP, PLAN_STEP } from '../lib/route'
import { api, authHeaders, reportError, useDesktop } from './client'
import { Icon } from './Icons'
import ProjectMark from './ProjectMark'
import BuildPanel from './BuildPanel'
import { ProjectActions } from './ProjectCard'
import { LookPicker } from './SidebarEditor'
import { autoGlyph } from './projectGlyphs'
import { setProjectStyle, useSidebarPrefs } from './sidebar-prefs'
import { requestNewChat } from './dock'
import { showAppScreen, type AppKind } from './LiveScreens'
import { useIssueData } from './TodayStrip'
import { openChat } from './nets'
import { projectOf } from './chatProject'
import { chatMarkColor, chatMarkName, chatMarks } from './chatMarks'
import { chatLine, isUnfinished } from './homeWork'
import { planHash } from './planRoute'
import { planImage, type PlanDoc } from './planData'
import { boardSteps, kindOf, projectFile, recordFile, roadmapOf, useAssetRecords, useProjectPlan, useProjectTone, useShowcase, type AssetRecords, type Phase, type RecordPage, type Showcase } from './projectData'
import { t } from '../i18n'
import { buildingHash, leadVersion, topLevelAssets, versionOwner } from './buildingRecords'
import './project-home.css'

const liveApp = (entity: WorkspaceEntity): AppKind | null => entity.project?.kind === 'unity' ? 'unity' : entity.project?.kind === 'expo' || entity.project?.kind === 'react-native' ? 'emulator' : null

/** The way back: a button, then every level above this screen; Esc also goes one level up. */
export function Trail({ items, escape = true }: { items: { label: string; href?: string }[]; escape?: boolean }) {
  const up = items.length > 1 ? items[items.length - 2].href : undefined
  useEffect(() => {
    if (!up || !escape) return
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('.ph-overlay, .desk-scrim') && !(target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) window.location.hash = up
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [up, escape])
  return <nav className="ph-trail" aria-label={t('Breadcrumb')}>
    {up && <a className="ph-back" href={up} aria-label={t('Back')} title={`${t('Back')} (Esc)`}><Icon name="arrow" size={13} /></a>}
    {items.map((item, index) => index === items.length - 1
      ? <span key={item.label} aria-current="page">{item.label}</span>
      : <span key={item.label} style={{ display: 'contents' }}><a href={item.href}>{item.label}</a><Icon name="arrow" size={11} /></span>)}
  </nav>
}
export const projectTrail = (entity: WorkspaceEntity) => [{ label: t('Home page'), href: '#/' }, { label: entity.title, href: entityHash(entity.id) }]

export function ProjectPage({ entity, children }: { entity: WorkspaceEntity; children: ReactNode }) {
  const tone = useProjectTone(entity)
  return <div className="ph-root"><div className="ph-page" style={{ '--c': tone } as CSSProperties}>{children}</div></div>
}

export function PageTile({ records, page, projectId, tone }: { records: AssetRecords; page: RecordPage; projectId: string; tone: string }) {
  const visible = topLevelAssets(page)
  const up = visible.filter(asset => asset.unity === 'aktarildi').length, old = visible.filter(asset => asset.unity === 'eski').length
  return <a className="ph-tile" style={{ '--c': page.color || tone } as CSSProperties} href={assetHash(projectId, page.id)} title={page.description}>
    <span className="ph-pic">{page.cover ? <img src={projectFile(records.base, page.cover)} alt="" loading="lazy" /> : page.icon}</span>
    <span className="tx"><b>{page.title}</b><span className="line"><span>{page.native ? (visible.length ? t(page.buildings ? '{count} buildings' : '{count} assets', { count: visible.length }) : t('Empty for now')) : t('Own page')}</span>
      {up > 0 && <Lamp color="var(--ph-ok)" count={up} label={t('Up to date in Unity')} />}{old > 0 && <Lamp color="var(--ph-waiting)" count={old} label={t('Older version in Unity')} />}</span></span>
    <span className="ph-go"><Icon name="arrow" size={13} /></span>
  </a>
}
export const Lamp = ({ color, count, label }: { color: string; count?: number; label: string }) => <span className="ph-lamp" title={label} style={{ '--m': color } as CSSProperties}><i />{count}</span>

function FlowMini({ projectId, doc }: { projectId: string; doc: PlanDoc }) {
  const steps = boardSteps(doc.plan.sections.find(section => section.kind === 'board'))
  if (!steps.length) return null
  return <div className="ph-flow small" role="group" aria-label={t('Plan diagram')}>{steps.map((step, index) => <span key={step.id} style={{ display: 'contents' }}>
    {index > 0 && <span className="ph-link" />}
    <a className="ph-node" href={entityHash(projectId, PLAN_STEP)} title={step.title}>{step.image ? <img src={planImage(doc.id, step.image)} alt="" loading="lazy" /> : <span className="ph-node-empty">{index + 1}</span>}</a>
  </span>)}</div>
}
export const PhaseBars = ({ phases }: { phases: Phase[] }) => <div className="ph-phase">{phases.map(phase => <div key={phase.id || phase.title} title={phase.next ? t('Next: {step}', { step: phase.next }) : undefined}>
  <div className="ph-bar"><i style={{ width: `${Math.max((phase.done + phase.going * .5) / phase.total * 100, phase.done + phase.going ? 6 : 0)}%` }} /></div>
  <b>{phase.id ? `${phase.id} · ` : ''}{phase.title}</b><small>{phase.done}/{phase.total}</small>
</div>)}</div>

type Step = { icon: string; title: string; line: string; href?: string; run?: () => void }

/** A project's own front page: what it is, what it holds and what comes next. */
export default function ProjectHome({ entity, entities, engine }: { entity: WorkspaceEntity; entities: WorkspaceEntity[]; engine: boolean | null }) {
  const { showcase, setShowcase, reload } = useShowcase(entity.id)
  const { records, reload: reloadRecords } = useAssetRecords(entity.id)
  const { doc, known } = useProjectPlan(entity.id)
  const { sessions, settings } = useDesktop()
  const issueData = useIssueData()
  const [editing, setEditing] = useState(false)
  const path = entity.project?.path
  const projects = entities.filter(item => item.project)
  const chats = sessions.filter(isUnfinished).filter(chat => projectOf(chat.cwd, projects)?.id === entity.id)
  const issues = (issueData?.issues ?? []).filter(item => item.projectId === entity.id && !['done', 'canceled'].includes(item.status))
  const work = issues.filter(item => !item.suggested), suggested = issues.filter(item => item.suggested).length
  const prefix = issueData?.prefix || 'TOA'
  const pages = records?.pages ?? []
  const assets = pages.flatMap(page => topLevelAssets(page).map(asset => ({ asset, page })))
  const road = doc ? roadmapOf(doc.plan.sections) : null
  const totals = road?.phases.reduce((sum, phase) => ({ done: sum.done + phase.done, total: sum.total + phase.total }), { done: 0, total: 0 })
  const next = road?.phases.find(phase => phase.next)?.next
  const isUnity = entity.project?.kind === 'unity'
  const old = assets.filter(item => item.asset.unity === 'eski').length, away = assets.filter(item => item.asset.unity === 'yok').length, inGame = assets.filter(item => item.asset.unity === 'aktarildi').length
  const approved = assets.filter(item => item.asset.status === 'onayli').length
  const tagline = showcase?.tagline || doc?.plan.summary || (entity.description && !entity.description.startsWith(kindOf(entity)) ? entity.description : '')
  const cover = showcase?.cover ? projectFile(records?.base ?? entity.folder, showcase.cover) : doc?.plan.cover ? planImage(doc.id, doc.plan.cover) : ''
  const app = liveApp(entity)
  const shelfEntries = showcase?.shelf.length ? showcase.shelf : pages.map(page => ({ page: page.id, asset: topLevelAssets(page).find(a => a.cover)?.id }))
  const shelf = shelfEntries.flatMap(item => {
    const page = pages.find(p => p.id === item.page)
    if (!page || !item.asset) return []
    const asset = page.assets.find(a => a.id === item.asset)
    const owner = versionOwner(page, item.asset)
    const lead = owner && leadVersion(owner.building)
    const cover = owner ? owner.building.cover : asset?.cover
    if (!cover) return []
    return [{ page, cover, label: owner?.building.name ?? asset!.name, href: owner ? buildingHash(entity.id, page.id, owner.building.id, undefined, lead?.id) : assetHash(entity.id, page.id, asset!.id) }]
  }).filter((item, index, all) => all.findIndex(a => a.href === item.href) === index).slice(0, 4)
  const steps: Step[] = [
    ...(showcase && !showcase.about ? [{ icon: 'edit', title: t('Write the introduction'), line: t('Say what this project is at a glance.'), run: () => setEditing(true) }] : []),
    ...(next ? [{ icon: 'tree', title: t('Next decision: {step}', { step: next }), line: t('The first open step on the plan’s roadmap.'), href: planHash(doc!.id, road!.section.id) }] : []),
    ...(isUnity && old ? [{ icon: 'refresh', title: t('{count} assets are older in Unity', { count: old }), line: t('Their latest approved form still has to go in.'), href: assetHash(entity.id, null, null, 'eski') }] : []),
    ...(isUnity && away ? [{ icon: 'unity', title: t('{count} assets are not in Unity yet', { count: away }), line: t('Approved or drafted, not in the game.'), href: assetHash(entity.id, null, null, 'yok') }] : []),
    ...(work[0] ? [{ icon: 'list', title: `${prefix}-${work[0].number}: ${work[0].title}`, line: t('The first open work.'), href: entityHash(entity.id, ISSUES_STEP) }] : []),
    ...(suggested ? [{ icon: 'star', title: t('{count} suggestions wait for your answer', { count: suggested }), line: t('In the To-do list’s Suggestions.'), href: entityHash(entity.id, ISSUES_STEP) }] : []),
    ...(records && !assets.length && !pages.length ? [{ icon: 'box', title: t('Add the first asset'), line: t('Drop a picture or a 3D model; its page makes itself.'), href: entityHash(entity.id, ASSETS_STEP) }] : []),
    ...(known && !doc ? [{ icon: 'tree', title: t('This project has no plan'), line: t('Plan Net keeps the roadmap in one place.'), href: entityHash(entity.id, PLAN_STEP) }] : []),
  ].slice(0, 4)
  const stats: [string | number, string][] = assets.length
    ? [[assets.length, approved === assets.length ? t('assets, all approved') : t('assets, {count} approved', { count: approved })], ...(isUnity ? [[inGame, t('up to date in Unity')] as [number, string]] : []), [work.length, t('open work')], ...(totals ? [[`${totals.done}/${totals.total}`, t('plan steps done')] as [string, string]] : [[chats.length, t('unfinished chats')] as [number, string]])]
    : [[pages.length, t('asset pages')], [work.length, t('open work')], [chats.length, t('unfinished chats')], [suggested, t('suggestions')]]
  const marks = chatMarks(settings.chatTags)
  // The plan section named by proje.json "concepts": its drawn parts (forest, centre, shore…) under the whole picture.
  const concepts = doc && showcase?.concepts ? doc.plan.sections.find(section => section.id === showcase.concepts && !section.hidden) : undefined
  const parts = concepts?.cards?.filter(card => card.image) ?? []
  return <ProjectPage entity={entity}>
    <Trail items={[{ label: t('Home page'), href: '#/' }, { label: entity.title }]} />
    <section className="ph-hero">
      <div className="ph-hero-text">
        <div className="ph-kind"><span className="ph-mark"><ProjectMark entity={entity} size={24} /></span><span>{kindOf(entity)}</span></div>
        <h1>{entity.title}</h1>
        <p className="ph-tagline">{tagline || (showcase && known ? t('Write one sentence that introduces this project.') : ' ')}</p>
        {!!showcase?.facts.length && <div className="ph-pills">{showcase.facts.map(fact => <span key={fact}>{fact}</span>)}</div>}
        <div className="ph-actions">
          <button type="button" className="ph-btn ph-primary" onClick={() => requestNewChat(path)}><Icon name="plus" size={14} />{t('Start a chat')}</button>
          {app && <button type="button" className="ph-ghost" onClick={() => showAppScreen(app)}><Icon name="screens" size={14} />{t('Open the live screen')}</button>}
          <button type="button" className="ph-ghost" onClick={() => setEditing(true)}><Icon name="edit" size={14} />{t('Edit')}</button>
        </div>
      </div>
      {cover ? <div className={`ph-hero-pic${showcase?.coverFit === 'contain' ? ' contain' : ''}`}><img src={cover} alt="" /></div>
        : <div className="ph-hero-pic"><div className="ph-hero-empty"><span><ProjectMark entity={entity} size={56} /></span>{t('No cover picture')}<br /><button type="button" onClick={() => setEditing(true)}>{t('Add a cover')}</button></div></div>}
    </section>
    {doc && concepts && parts.length > 0 && <section className="ph-card ph-box"><div className="ph-card-head"><h2>{concepts.title}</h2><small>{t('{count} parts', { count: parts.length })}</small><a className="ph-more" href={planHash(doc.id, concepts.id)}>{t('Open the plan')}<Icon name="arrow" size={11} /></a></div>
      {concepts.note && <p className="ph-concepts-note">{concepts.note}</p>}
      <div className="ph-concepts">{parts.map(card => <a key={card.id} className="ph-shot" href={planHash(doc.id, concepts.id, card.id)} title={card.line || card.title}><img src={planImage(doc.id, card.image)} alt="" loading="lazy" /><span>{card.title}</span></a>)}</div>
    </section>}
    <div className="ph-cols">
      <div className="ph-col">
        <section className="ph-card ph-box"><div className="ph-card-head"><h2>{t('Introduction')}</h2></div>
          {showcase?.about ? <p className="ph-prose">{showcase.about}</p> : <div className="ph-stub" style={{ padding: 20 }}><span>{t('What is this project, and who is it for? Tell in a few sentences; an agent can write it too.')}</span><button type="button" className="ph-ghost" onClick={() => setEditing(true)}><Icon name="edit" size={14} />{t('Write the introduction')}</button></div>}
          {records && shelf.length > 0 && <div className="ph-strip">{shelf.map(item => <a key={item.href} className="ph-shot" href={item.href}><img src={recordFile(records, item.page, item.cover)} alt="" loading="lazy" /><span>{item.label}</span></a>)}</div>}
        </section>
        <section className="ph-card ph-box"><div className="ph-card-head"><h2>{t('Assets')}</h2>{!!pages.length && <small>{assets.length ? t('{count} assets, {kinds} kinds', { count: assets.length, kinds: pages.length }) : t('{count} pages', { count: pages.length })}</small>}<a className="ph-more" href={entityHash(entity.id, ASSETS_STEP)}>{t('Open all')}<Icon name="arrow" size={11} /></a></div>
          {records && pages.length ? <div className="ph-tiles">{pages.map(page => <PageTile key={page.id} records={records} page={page} projectId={entity.id} tone="var(--c)" />)}</div>
            : <div className="ph-stub" style={{ padding: 20 }}><span>{t('Drop a picture or a 3D model; its page makes itself.')}</span><a className="ph-ghost" href={entityHash(entity.id, ASSETS_STEP)}><Icon name="plus" size={14} />{t('Add the first asset')}</a></div>}
        </section>
        {doc && <section className="ph-card ph-box"><div className="ph-card-head"><h2>{t('Plan Net')}</h2><a className="ph-more" href={entityHash(entity.id, PLAN_STEP)}>{t('Open the plan')}<Icon name="arrow" size={11} /></a></div>
          <FlowMini projectId={entity.id} doc={doc} />{road && <PhaseBars phases={road.phases} />}
        </section>}
      </div>
      <div className="ph-col">
        {steps.length > 0 && <section className="ph-card ph-box"><div className="ph-card-head"><h2>{t('Next step')}</h2></div><div className="ph-next">{steps.map(step => step.href
          ? <a key={step.title} href={step.href}><i><Icon name={step.icon} size={15} /></i><span><b>{step.title}</b><small>{step.line}</small></span></a>
          : <button type="button" key={step.title} onClick={step.run}><i><Icon name={step.icon} size={15} /></i><span><b>{step.title}</b><small>{step.line}</small></span></button>)}</div></section>}
        {stats.some(stat => stat[0]) && <section className="ph-card ph-box"><div className="ph-card-head"><h2>{t('Status')}</h2></div><div className="ph-nums">{stats.map(stat => <div key={stat[1]}><strong>{stat[0]}</strong><span>{stat[1]}</span></div>)}</div></section>}
        {work.length > 0 && <section className="ph-card ph-box"><div className="ph-card-head"><h2>{t('To-do')}</h2><a className="ph-more" href={entityHash(entity.id, ISSUES_STEP)}>{t('All')}<Icon name="arrow" size={11} /></a></div>{work.slice(0, 3).map(item => <div className="ph-mini-row" key={item.id}><code>{prefix}-{item.number}</code><a href={entityHash(entity.id, ISSUES_STEP)} title={item.title}>{item.title}</a></div>)}</section>}
        {chats.length > 0 && <section className="ph-card ph-box"><div className="ph-card-head"><h2>{t('Unfinished chats')}</h2><small>{chats.length}</small><a className="ph-more" href={entityHash(entity.id, CHATS_STEP)}>{t('All')}<Icon name="arrow" size={11} /></a></div>{chats.slice(0, 3).map(chat => { const mark = chat.mark ? marks.find(item => item.id === chat.mark) : undefined; return <div className="ph-mini-row" key={chat.id}><span className="ph-dot" style={{ '--m': mark ? chatMarkColor(mark) : undefined, alignSelf: 'center' } as CSSProperties} /><button type="button" className="ph-link-text" onClick={() => { openChat(chat).catch(reportError) }} title={chatLine(chat)}>{chat.name}</button></div> })}</section>}
        <section className="ph-card ph-box ph-tools-card"><div className="ph-card-head"><h2>{t('Project tools')}</h2>{entity.steps.length > 0 && <a className="ph-more" href={entityHash(entity.id, entity.defaultStep ?? 0)}>{t('Technical summary')}<Icon name="arrow" size={11} /></a>}</div>
          <ProjectActions entity={entity} compact chat={false} />
          {engine === false && entity.project?.kind !== 'workshop' && <details><summary>{t('Build and run')}</summary><BuildPanel entity={entity} /></details>}
        </section>
      </div>
    </div>
    {editing && showcase && <EditProject entity={entity} showcase={showcase} tagline={tagline} coverUrl={cover} onSaved={value => { setShowcase(value); void reload(); void reloadRecords() }} onClose={() => setEditing(false)} />}
  </ProjectPage>
}

/** The project's chats, the unfinished ones first. */
export function ProjectChats({ entity, entities }: { entity: WorkspaceEntity; entities: WorkspaceEntity[] }) {
  const { sessions, settings } = useDesktop()
  const projects = entities.filter(item => item.project)
  const mine = sessions.filter(chat => chat.agent !== 'shell' && !chat.archived && projectOf(chat.cwd, projects)?.id === entity.id)
  const open = mine.filter(isUnfinished), rest = mine.filter(chat => !isUnfinished(chat)).slice(0, 12)
  const marks = chatMarks(settings.chatTags)
  const row = (chat: typeof mine[number]) => { const mark = chat.mark ? marks.find(item => item.id === chat.mark) : undefined
    return <li key={chat.id}><span className="ph-pill" style={mark ? { '--m': chatMarkColor(mark) } as CSSProperties : undefined}><span className="ph-dot" style={{ '--m': 'inherit' } as CSSProperties} />{mark ? chatMarkName(mark) : t('Unlabeled')}</span><button type="button" className="m" onClick={() => { openChat(chat).catch(reportError) }}><b>{chat.name}</b><small>{chatLine(chat)}</small></button></li> }
  return <ProjectPage entity={entity}>
    <Trail items={[...projectTrail(entity), { label: t('Chats') }]} />
    <div className="ph-head"><div className="tx"><h1>{t('Chats')}</h1><p>{t('{count} unfinished. A new chat opens in this project’s folder.', { count: open.length })}</p></div><button type="button" className="ph-btn ph-primary" onClick={() => requestNewChat(entity.project?.path)}><Icon name="plus" size={14} />{t('Start a chat')}</button></div>
    <section className="ph-card ph-box">{open.length ? <ul className="ph-rows">{open.map(row)}</ul> : <div className="ph-empty"><h2>{t('No unfinished chat')}</h2><p>{t('Start working on this project with a chat.')}</p></div>}</section>
    {rest.length > 0 && <><div className="ph-sec-title">{t('Closed items')}</div><section className="ph-card ph-box"><ul className="ph-rows">{rest.map(row)}</ul></section></>}
  </ProjectPage>
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); onClose() } }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  return createPortal(<div className="ph-root ph-overlay" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="ph-dialog" role="dialog" aria-modal="true" aria-label={title}>
      <header><h2>{title}</h2><button type="button" className="ph-x" onClick={onClose} aria-label={t('Close')}><Icon name="close" size={15} /></button></header>
      {children}
    </div>
  </div>, document.body)
}

/** A file dropped or chosen; once chosen it shows with a way to change it. */
export function DropZone({ file, preview, hint, accept, onFile }: { file: string; preview?: string; hint: string; accept?: string; onFile: (file: File) => void }) {
  const [over, setOver] = useState(false)
  const take = (list: FileList | null | undefined) => { const first = list?.[0]; if (first) onFile(first) }
  const events = { onDragOver: (event: React.DragEvent) => { event.preventDefault(); setOver(true) }, onDragLeave: () => setOver(false), onDrop: (event: React.DragEvent) => { event.preventDefault(); setOver(false); take(event.dataTransfer.files) } }
  const input = <input type="file" hidden accept={accept} onChange={event => take(event.target.files)} />
  return file
    ? <label className={`ph-drop has${over ? ' over' : ''}`} {...events}>{preview ? <img src={preview} alt="" /> : <span className="pic"><Icon name="box" size={22} /></span>}<span><b>{file}</b></span><span style={{ color: 'var(--accent)', fontWeight: 600 }}>{t('Change')}</span>{input}</label>
    : <label className={`ph-drop${over ? ' over' : ''}`} {...events}><b>{t('Drop the file here')}</b>{hint}{input}</label>
}

function EditProject({ entity, showcase, tagline, coverUrl, onSaved, onClose }: { entity: WorkspaceEntity; showcase: Showcase; tagline: string; coverUrl: string; onSaved: (value: Showcase) => void; onClose: () => void }) {
  const [line, setLine] = useState(showcase.tagline || tagline), [about, setAbout] = useState(showcase.about), [facts, setFacts] = useState(showcase.facts.join(', '))
  const [cover, setCover] = useState<File | null>(null)
  const [preview, setPreview] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const style = useSidebarPrefs().projectStyle[entity.id] || {}
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])
  const save = async () => {
    setBusy(true); setError('')
    try {
      if (cover) {
        const response = await fetch(`/api/projects/${encodeURIComponent(entity.id)}/showcase/cover`, { method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/octet-stream' }, body: cover })
        if (!response.ok) throw new Error((await response.json()).error || t('Request failed ({status})', { status: response.status }))
      }
      onSaved(await api<Showcase>(`/projects/${encodeURIComponent(entity.id)}/showcase`, { tagline: line, about, facts: facts.split(',') }, 'PUT'))
      onClose()
    } catch (value) { setError(value instanceof Error ? value.message : String(value)); setBusy(false) }
  }
  return <Dialog title={t('Edit the project')} onClose={onClose}>
    <div className="ph-form">
      <div className="fld">{t('Cover image')}<DropZone file={cover?.name || (showcase.cover ? t('Current cover') : '')} preview={preview || (showcase.cover ? coverUrl : '')} hint={t('It shows on the project’s screen. You can add it later too.')} accept="image/*" onFile={file => { setCover(file); setPreview(URL.createObjectURL(file)) }} /></div>
      <label>{t('One-sentence introduction')}<input type="text" value={line} onChange={event => setLine(event.target.value)} placeholder={t('What is it, and who is it for?')} /></label>
      <label>{t('Introduction')}<textarea rows={5} value={about} onChange={event => setAbout(event.target.value)} placeholder={t('You can leave it empty; an agent can write it too.')} /></label>
      <label>{t('Short facts, separated by commas')}<input type="text" value={facts} onChange={event => setFacts(event.target.value)} placeholder={t('3D town, Mobile, Warm Hour style')} /></label>
      <div className="fld">{t('Icon and colour')}<LookPicker style={style} auto={autoGlyph(entity)} change={value => setProjectStyle(entity.id, value)} autoTitle={t('Automatic')} /></div>
      {error && <p className="ph-note bad" role="alert">{error}</p>}
    </div>
    <footer><small>{t('Saved in the project’s card; the game’s files stay untouched.')}</small><button type="button" className="ph-ghost" onClick={onClose}>{t('Cancel')}</button><button type="button" className="ph-btn ph-primary" disabled={busy} onClick={() => void save()}>{busy ? t('Saving…') : t('Save')}</button></footer>
  </Dialog>
}
