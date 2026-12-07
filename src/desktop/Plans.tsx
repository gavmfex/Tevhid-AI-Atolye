import { PRODUCT_NAME } from '@/lib/product'
import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n'
import type { WorkspaceEntity } from '../types'
import { api, onServiceEvent, reportError } from './client'
import { Icon } from './Icons'
import { PLAN_TABS, planHash, planTabHash, planTabOf, type PlanTab } from './planRoute'
import PlanBoard from './PlanBoard'
import { CardPanel, IdeaTab } from './PlanIdea'
import { NotesTab } from './PlanNotes'
import PlanRoad from './PlanRoad'
import { CardPage, CardsSection, DocSection, ListSection, TableSection, type Mark } from './PlanSections'
import { KINDS, PLAN_COLORS, decisionColumns, message, newId, planImage, typing, uploadPlanImage, type Plan, type PlanDoc, type PlanSummary, type Section, type SectionKind } from './planData'
import './prototypes.css'
import './emojis.css'
import './assets-screen.css'
import './plans.css'

// Plan Ağı (#/plan-agi): every game's plan in one place. The list shows the plans as compact buttons;
// a plan opens under one thin header with three tabs: Fikir (what the game is, PlanIdea.tsx), Yol (the
// road, PlanRoad.tsx) and Notlar (notes and decisions, PlanNotes.tsx). A section or card id in the route
// still opens that section or card page. The menu holds Present, plan settings, asking an agent, undo
// and redo, and the sections dialog (add, rename, reorder, hide, remove). Changes save by themselves
// (workspace/planlar/<id>/plan.json, desktop/service/plans.mjs); Ctrl+Z undoes.

const goTo = (hash: string) => { window.location.hash = hash }
const TAB_LABEL: Record<PlanTab, string> = { fikir: 'Idea', yol: 'Road', notlar: 'Notes' }

export default function PlansScreen({ plan, section, card, projects }: { plan: string; section: string; card: string; projects: WorkspaceEntity[] }) {
  useEffect(() => { document.title = `${PRODUCT_NAME} — ${t('Plan Net')}`; return () => { document.title = PRODUCT_NAME } }, [])
  return plan ? <PlanPage key={plan} id={plan} sectionId={section} cardId={card} projects={projects} /> : <PlanList projects={projects} />
}

function usePlanList() {
  const [data, setData] = useState<{ folder: string; plans: PlanSummary[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const load = () => api<{ folder: string; plans: PlanSummary[] }>('/plans').then(value => { setData(value); setError(null) }, value => setError(message(value)))
    void load()
    let timer = 0
    const off = onServiceEvent(event => { if (event.type === 'plans') { clearTimeout(timer); timer = window.setTimeout(() => void load(), 250) } })
    return () => { off(); clearTimeout(timer) }
  }, [])
  return { data, error }
}

function PlanList({ projects }: { projects: WorkspaceEntity[] }) {
  const { data, error } = usePlanList()
  const [creating, setCreating] = useState(false)
  return <div className="pt-screen pt-list pl-screen">
    <div className="pt-list-inner">
      <header className="pt-hero">
        <h1><span className="pt-hero-icon pl-hero-icon" aria-hidden="true">🗺️</span>{t('Plan Net')}</h1>
        <p>{t('Each game\'s plan in one place: a board to lay out concept drawings like Miro, pages for buildings, characters, avatars and screens with their levels and rewards, the style language, prompts, skills and rules. Every section can be renamed, reordered, coloured or hidden.')}</p>
        {data && <div className="em-head-row">
          <span className="em-summary">{t('{count} plans', { count: data.plans.length })}</span>
          <button type="button" className="pt-tool" onClick={() => setCreating(true)}><Icon name="plus" size={14} />{t('New plan')}</button>
          <button type="button" className="pt-tool" onClick={() => api('/reveal', { path: data.folder }).catch(reportError)} title={data.folder}><Icon name="folder" size={14} />{t('Show the folder')}</button>
        </div>}
      </header>
      {error && <p className="pt-note bad">{error}</p>}
      {data && !data.plans.length && <button type="button" className="pl-first" onClick={() => setCreating(true)}><span>🗺️</span><strong>{t('Make your first game plan')}</strong><small>{t('It starts with ready sections; change them as you like.')}</small></button>}
      {data && data.plans.length > 0 && <div className="pt-tiles pl-plan-tiles">{data.plans.map(item => {
        const project = projects.find(entry => entry.id === item.project)
        return <a key={item.id} className="pt-tile" href={planHash(item.id)} style={{ '--c': item.color } as CSSProperties} title={item.summary || item.title}>
          <span className="pt-tile-art pl-plan-art" style={{ background: `color-mix(in srgb, ${item.color} 18%, transparent)` }} aria-hidden="true">{item.cover ? <img src={planImage(item.id, item.cover)} alt="" /> : item.emoji}</span>
          <span className="pt-tile-body"><strong>{item.title}</strong><span>{project ? `${project.title} · ` : ''}{t('{count} sections', { count: item.sections })} · {t('{count} items', { count: item.items })}</span></span>
          <span className="pt-tile-go" aria-hidden="true">›</span>
        </a>
      })}</div>}
    </div>
    {creating && <NewPlanDialog close={() => setCreating(false)} projects={projects} />}
  </div>
}

function Dialog({ title, close, children, onSubmit, wide = false }: { title: string; close: () => void; children: ReactNode; onSubmit?: (event: FormEvent) => void; wide?: boolean }) {
  useEffect(() => { const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); close() } }; window.addEventListener('keydown', onKey, true); return () => window.removeEventListener('keydown', onKey, true) }, [close])
  const heading = <div className="desk-dialog-heading"><div><h2>{title}</h2></div><button type="button" className="desk-icon" onClick={close} aria-label={t('Close')}><Icon name="close" /></button></div>
  const className = `desk-dialog pt-dialog pl-dialog${wide ? ' wide' : ''}`
  return createPortal(<div className="desk-scrim settings-scrim" onClick={close}>{onSubmit
    ? <form className={className} onClick={event => event.stopPropagation()} onSubmit={onSubmit}>{heading}{children}</form>
    : <div className={className} role="dialog" aria-label={title} onClick={event => event.stopPropagation()}>{heading}{children}</div>}</div>, document.body)
}

const EMOJIS = ['🎮', '🏘️', '🕌', '🌙', '⭐', '🧒', '🐪', '🌴', '📚', '🎨', '🧩', '🚀']
function EmojiRow({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <div className="pt-emojis">{EMOJIS.map(emoji => <button key={emoji} type="button" className={value === emoji ? 'on' : ''} onClick={() => onChange(emoji)}>{emoji}</button>)}
    <input className="pl-emoji-input" value={value} onChange={event => onChange([...event.target.value.trim()].slice(-2).join(''))} aria-label={t('Type an emoji')} /></div>
}
function ColorRow({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <div className="pl-colors">
    {PLAN_COLORS.map(color => <button key={color} type="button" className={value === color ? 'on' : ''} onClick={() => onChange(color)} aria-label={color}><i style={{ background: color }} /></button>)}
    <label className="pl-color-pick" title={t('Any colour')}><input type="color" value={value || '#f5b54a'} onChange={event => onChange(event.target.value)} /></label>
  </div>
}

function NewPlanDialog({ close, projects }: { close: () => void; projects: WorkspaceEntity[] }) {
  const [title, setTitle] = useState('')
  const [emoji, setEmoji] = useState('🎮')
  const [color, setColor] = useState(PLAN_COLORS[0])
  const [project, setProject] = useState('')
  const [empty, setEmpty] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async (event: FormEvent) => {
    event.preventDefault()
    try { const doc = await api<PlanDoc>('/plans', { title, emoji, color, project: project || undefined, empty }); close(); window.location.hash = planHash(doc.id) } catch (value) { setError(message(value)) }
  }
  return <Dialog title={t('New plan')} close={close} onSubmit={save}>
    <label className="desk-field">{t('Game name')}<input autoFocus value={title} onChange={event => setTitle(event.target.value)} maxLength={120} required placeholder={t('e.g. Örnek Oyun')} /></label>
    <div className="desk-field">{t('Emoji icon')}<EmojiRow value={emoji} onChange={setEmoji} /></div>
    <div className="desk-field">{t('Colour')}<ColorRow value={color} onChange={setColor} /></div>
    {projects.length > 0 && <label className="desk-field">{t('Project (optional)')}<select value={project} onChange={event => setProject(event.target.value)}><option value="">{t('None')}</option>{projects.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>}
    <div className="pt-seg pl-start"><button type="button" aria-pressed={!empty} onClick={() => setEmpty(false)}>{t('With ready sections')}</button><button type="button" aria-pressed={empty} onClick={() => setEmpty(true)}>{t('Only a board')}</button></div>
    <p className="pt-dialog-lead">{empty ? t('Starts with one empty board; add sections when you need them.') : t('Plan board, general plan, buildings, characters, avatars, screens and UI, style language, prompts, skills, rules, levels and rewards.')}</p>
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
    <button className="desk-primary" disabled={!title.trim()}>{t('Create the plan')}<Icon name="arrow" size={16} /></button>
  </Dialog>
}

/** Loads a plan, keeps the edits, saves them a moment later and keeps an undo history. */
function usePlanDoc(id: string) {
  const [doc, setDoc] = useState<PlanDoc | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<'saved' | 'saving' | 'waiting' | 'error'>('saved')
  const [flash, setFlash] = useState('')
  const current = useRef<PlanDoc | null>(null)
  const dirty = useRef(false), saving = useRef(false), timer = useRef(0)
  const undo = useRef<Plan[]>([]), redo = useRef<Plan[]>([])
  const lastMark = useRef<{ key: string; at: number }>({ key: '', at: 0 })
  const later = useRef<() => void>(() => {})
  const [steps, setSteps] = useState({ undo: 0, redo: 0 })
  const counted = () => setSteps({ undo: undo.current.length, redo: redo.current.length })

  const load = useCallback((force = false) => api<PlanDoc>(`/plans/${encodeURIComponent(id)}`).then(value => {
    if (!force && (dirty.current || saving.current)) return
    if (current.current && current.current.rev === value.rev && !force) return
    current.current = value; setDoc(value); setError(null)
  }, value => setError(message(value))), [id])

  const save = useCallback(async () => {
    window.clearTimeout(timer.current)
    const value = current.current
    if (!value || !dirty.current || saving.current) return
    saving.current = true; dirty.current = false; setStatus('saving')
    try {
      const result = await api<{ rev: number; updated: string }>(`/plans/${encodeURIComponent(id)}`, { plan: value.plan, rev: value.rev }, 'PUT')
      if (current.current) current.current = { ...current.current, rev: result.rev }
      setStatus(dirty.current ? 'waiting' : 'saved')
    } catch (failure) {
      const text = message(failure)
      if (/409|başka bir yerde|elsewhere/i.test(text)) { setFlash(text); undo.current = []; redo.current = []; counted(); saving.current = false; await load(true); setStatus('saved'); return }
      dirty.current = true; setStatus('error'); reportError(failure)
    } finally { saving.current = false }
    if (dirty.current) timer.current = window.setTimeout(() => later.current(), 700)
  }, [id, load])
  useEffect(() => { later.current = () => void save() }, [save])

  const apply = useCallback((plan: Plan) => {
    if (!current.current) return
    current.current = { ...current.current, plan }; setDoc(current.current)
    dirty.current = true; setStatus('waiting')
    window.clearTimeout(timer.current); timer.current = window.setTimeout(() => later.current(), 700)
  }, [])
  /** mark: true starts a new undo step, a string groups the keystrokes of one field, false joins the last step. */
  const update = useCallback((plan: Plan, mark: Mark = true) => {
    const before = current.current?.plan
    if (!before) return
    const now = Date.now()
    const fresh = mark === true || (typeof mark === 'string' && (lastMark.current.key !== mark || now - lastMark.current.at > 1500))
    if (typeof mark === 'string') lastMark.current = { key: mark, at: now }
    else if (mark) lastMark.current = { key: '', at: 0 }
    if (fresh) { undo.current = [...undo.current.slice(-80), before]; redo.current = []; counted() }
    apply(plan)
  }, [apply])
  const step = useCallback((back: boolean) => {
    const from = back ? undo.current : redo.current, to = back ? redo.current : undo.current
    const plan = from.pop(), now = current.current?.plan
    if (!plan || !now) return
    to.push(now); lastMark.current = { key: '', at: 0 }
    apply(plan); counted()
  }, [apply])

  useEffect(() => {
    void load(true)
    let wait = 0
    const off = onServiceEvent(event => { if (event.type === 'plans') { clearTimeout(wait); wait = window.setTimeout(() => void load(), 400) } })
    const leave = () => { if (dirty.current) void save() }
    window.addEventListener('beforeunload', leave)
    return () => { off(); clearTimeout(wait); window.removeEventListener('beforeunload', leave); leave() }
  }, [load, save])
  useEffect(() => { if (!flash) return; const wait = window.setTimeout(() => setFlash(''), 5000); return () => window.clearTimeout(wait) }, [flash])

  /** The plan as it is now, for work that finishes after a wait. */
  const latest = useCallback(() => current.current?.plan ?? null, [])
  return { doc, error, status, flash, update, latest, undo: () => step(true), redo: () => step(false), canUndo: steps.undo > 0, canRedo: steps.redo > 0 }
}

function PlanPage({ id, sectionId, cardId, projects }: { id: string; sectionId: string; cardId: string; projects: WorkspaceEntity[] }) {
  const { doc, error, status, flash, update, latest, undo, redo, canUndo, canRedo } = usePlanDoc(id)
  const [dialog, setDialog] = useState<'plan' | 'sections' | 'new-section' | 'ask' | null>(null)
  const [editing, setEditing] = useState<{ section: string; fromList: boolean } | null>(null)
  const [presenting, setPresenting] = useState(false)
  const [menu, setMenu] = useState(false)
  const [panel, setPanel] = useState<{ section: string; card: string; tab: PlanTab } | null>(null)
  const [draft, setDraft] = useState('')
  const [focusTick, setFocusTick] = useState(0)
  const [chip, setChip] = useState('')
  const ideaScroll = useRef(0)
  const root = useRef<HTMLDivElement>(null), menuButton = useRef<HTMLButtonElement>(null)
  const plan = doc?.plan
  const sectionIds = plan ? plan.sections.map(item => item.id) : []
  const section = plan?.sections.find(item => item.id === sectionId) ?? null
  const card = section?.kind === 'cards' && cardId ? section.cards?.find(item => item.id === cardId) ?? null : null
  // A section belongs under a tab: the decision record under Notlar, the rest under Fikir.
  const tab: PlanTab = section ? decisionColumns(section) ? 'notlar' : 'fikir' : planTabOf(sectionId, sectionIds) ?? 'fikir'
  const go = (next?: string, nextCard?: string) => goTo(planHash(id, next, nextCard))
  const goTab = (next: PlanTab) => goTo(planTabHash(id, next, sectionIds))
  // Back from a card goes to the panel it was opened from, else to its section; opened by a link, no panel waits.
  const panelOwnsCard = !!panel && !!card && panel.section === section?.id && panel.card === card.id
  if (panel && section && !panelOwnsCard) setPanel(null)
  const panelSection = panel && !section ? plan?.sections.find(item => item.id === panel.section) : null
  const panelCard = panel && panelSection ? panelSection.cards?.find(item => item.id === panel.card) ?? null : null
  const noteFocused = useCallback(() => setFocusTick(0), [])
  // Stable: a new function would make Present leave and re-enter full screen, which closes it.
  const closePresenting = useCallback(() => setPresenting(false), [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (typing(event.target) || document.querySelector('.desk-scrim') || presenting) return
      const ctrl = event.ctrlKey || event.metaKey, key = event.key.toLowerCase()
      if (ctrl && key === 'z' && !event.shiftKey) { event.preventDefault(); undo() }
      else if (ctrl && (key === 'y' || (key === 'z' && event.shiftKey))) { event.preventDefault(); redo() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo, redo, presenting])

  // Esc goes one level back: menu, panel, section, plan list. It runs before the board's own keys, which
  // keep Esc while something is selected there; a card page handles Esc itself.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || presenting || document.querySelector('.desk-scrim, dialog.mak-lightbox[open]')) return
      if (menu) { setMenu(false); menuButton.current?.focus(); return }
      const target = event.target as HTMLElement | null
      // The road's name fields and small menus take Esc themselves.
      if (target?.closest?.('[data-own-esc]') || document.querySelector('.plr-pop')) return
      if (panelCard && (!typing(target) || target?.closest('.pl-panel'))) { setPanel(null); return }
      if (typing(target)) { if (root.current?.contains(target)) target?.blur(); return }
      if (card || document.querySelector('.pl-page .pb-item.selected, .pl-page .pb-surface.placing, .pl-page .pb-link.on')) return
      window.location.hash = section ? planTabHash(id, tab, plan?.sections.map(item => item.id) ?? []) : planHash()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [menu, presenting, panelCard, card, section, id, tab, plan])

  useEffect(() => {
    if (!menu) return
    const away = (event: PointerEvent) => { if (!(event.target as HTMLElement).closest?.('.pl-menu-wrap')) setMenu(false) }
    window.addEventListener('pointerdown', away, true)
    return () => window.removeEventListener('pointerdown', away, true)
  }, [menu])

  if (error && !plan) return <div className="pt-screen pt-list"><div className="pt-list-inner"><p className="pt-note bad">{error}</p><a className="pt-tool" href={planHash()}>{t('Back to the plans')}</a></div></div>
  if (!plan || !doc) return <div className="pt-screen pt-list"><div className="pt-list-inner"><p className="pt-note">{t('Opening the plan…')}</p></div></div>

  const setSection = (next: Section, mark: Mark) => update({ ...plan, sections: plan.sections.map(item => item.id === next.id ? next : item) }, mark)
  const cardLinks = plan.sections.filter(item => item.kind === 'cards').flatMap(item => (item.cards || []).map(entry => ({ key: `${item.id}/${entry.id}`, label: `${item.emoji} ${item.title} › ${entry.title}` })))
  const openCard = (key: string) => { const [s, c] = key.split('/'); go(s, c) }
  const openPanel = (next: string, nextCard: string) => { setPanel({ section: next, card: nextCard, tab }); setMenu(false) }
  const writeNote = () => { setMenu(false); setPanel(null); setFocusTick(value => value + 1); goTab('notlar') }
  const backFromCard = () => { if (panelOwnsCard) goTab(panel.tab); else go(section?.id) }
  const moveSection = (target: Section, by: number) => { const index = plan.sections.findIndex(item => item.id === target.id), next = [...plan.sections]; next.splice(index, 1); next.splice(Math.max(0, Math.min(next.length, index + by)), 0, target); update({ ...plan, sections: next }) }
  const removeSection = (target: Section) => { update({ ...plan, sections: plan.sections.filter(item => item.id !== target.id) }); if (section?.id === target.id) goTab(tab) }
  const edited = editing ? plan.sections.find(item => item.id === editing.section) : null
  const closeEditing = () => { if (editing?.fromList) setDialog('sections'); setEditing(null) }
  const act = (run: () => void) => () => { setMenu(false); run() }
  const statusText = status === 'saving' ? t('Saving…') : status === 'waiting' ? t('Changed') : status === 'error' ? t('Not saved') : t('Saved')
  const stepMenu = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')], at = items.indexOf(document.activeElement as HTMLButtonElement)
    items[(at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
  }

  return <div className="pl-page" ref={root}>
    <header className="pl-head">
      <div className="pl-head-side">
        <a className="pt-back" href={section ? planTabHash(id, tab, sectionIds) : planHash()} onClick={event => { if (card) { event.preventDefault(); backFromCard() } }} title={section ? t('Back') : t('All plans')} aria-label={section ? t('Back') : t('All plans')}><Icon name="back" size={16} /></a>
        <span className="pl-head-art" aria-hidden="true">{plan.cover ? <img src={planImage(id, plan.cover)} alt="" /> : plan.emoji}</span>
        <h1 title={plan.summary || plan.title}>{plan.title}</h1>
      </div>
      <nav className="pl-tabs" role="tablist" aria-label={t('Plan Net')} onKeyDown={event => {
        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
        const next = PLAN_TABS[(PLAN_TABS.indexOf(tab) + (event.key === 'ArrowRight' ? 1 : 2)) % 3]
        event.preventDefault(); setPanel(null); goTab(next)
        window.setTimeout(() => root.current?.querySelector<HTMLElement>('.pl-tabs [aria-selected="true"]')?.focus(), 30)
      }}>
        {PLAN_TABS.map(item => <a key={item} role="tab" aria-selected={tab === item && !section} tabIndex={tab === item ? 0 : -1} data-tab={item} className={tab === item ? 'on' : ''} href={planTabHash(id, item, sectionIds)} onClick={() => setPanel(null)}>{t(TAB_LABEL[item])}</a>)}
      </nav>
      <div className="pl-head-side end">
        {status === 'error' && <span className="pl-save error" role="status">{statusText}</span>}
        <button type="button" className="pl-btn primary pl-write" onClick={writeNote}><Icon name="plus" size={14} />{t('Drop a note')}</button>
        <div className="pt-menu-wrap pl-menu-wrap">
          <button ref={menuButton} type="button" className="pl-btn icon pl-menu-open" onClick={() => setMenu(value => !value)} aria-haspopup="menu" aria-expanded={menu} aria-label={t('More')} title={t('More')}><Icon name="more" size={16} /></button>
          {menu && <div className="pt-menu pl-menu" role="menu" onKeyDown={stepMenu}>
            <button type="button" role="menuitem" autoFocus className="pl-menu-present" onClick={act(() => setPresenting(true))}><Icon name="play" size={14} />{t('Present')}</button>
            <button type="button" role="menuitem" onClick={act(() => setDialog('ask'))}><Icon name="chats" size={14} />{t('Ask an agent')}</button>
            <button type="button" role="menuitem" onClick={act(() => setDialog('plan'))}><Icon name="settings" size={14} />{t('Plan settings')}</button>
            <button type="button" role="menuitem" className="pl-menu-sections" onClick={act(() => setDialog('sections'))}><Icon name="list" size={14} />{t('Edit the sections')}</button>
            <i />
            <button type="button" role="menuitem" className="pl-menu-undo" onClick={undo} disabled={!canUndo}><Icon name="undo" size={14} />{t('Undo (Ctrl+Z)')}</button>
            <button type="button" role="menuitem" className="pl-menu-redo" onClick={redo} disabled={!canRedo}><Icon name="undo" size={14} className="pl-redo" />{t('Redo (Ctrl+Y)')}</button>
            <i />
            <p className={`pl-save ${status}`} role="status">{statusText}</p>
          </div>}
        </div>
      </div>
    </header>
    {flash && <div className="pt-flash" role="status">{flash}</div>}
    <main className="pl-main">
      {card && section ? <div className="pl-scroll"><CardPage planId={id} section={section} card={card} onChange={setSection} readOnly={false} onBack={backFromCard} onOpen={next => { if (panelOwnsCard) setPanel({ ...panel, card: next }); go(section.id, next) }} /></div>
        : section ? <>
          <div className={`pl-section-head${section.kind === 'board' ? ' over' : ''}`}>
            <h2><span>{section.emoji}</span>{section.title}</h2>
            {section.note && section.kind !== 'table' && <p>{section.note}</p>}
            <button type="button" className="pt-icon" onClick={() => setEditing({ section: section.id, fromList: false })} title={t('Section settings')} aria-label={t('Section settings')}><Icon name="settings" size={15} /></button>
          </div>
          <SectionBody planId={id} section={section} onChange={setSection} readOnly={false} cardLinks={cardLinks} openCard={openCard} onCard={next => go(section.id, next)} />
        </>
        : tab === 'yol' ? <PlanRoad plan={plan} onChange={update} />
        : tab === 'notlar' ? <NotesTab planId={id} plan={plan} update={update} draft={draft} setDraft={setDraft} focusTick={focusTick} onFocused={noteFocused} onOpenCard={openPanel} />
        : <IdeaTab planId={id} plan={plan} update={update} latest={latest} chip={chip} setChip={setChip} scrollRef={ideaScroll} openPanel={openPanel} openSection={next => go(next)} openCardPage={(next, nextCard) => go(next, nextCard)} addSection={() => setDialog('new-section')} />}
      {panelCard && panelSection && <CardPanel key={`${panelSection.id}/${panelCard.id}`} planId={id} plan={plan} section={panelSection} card={panelCard} update={update} onClose={() => setPanel(null)} onFull={() => go(panelSection.id, panelCard.id)} />}
    </main>
    {dialog === 'plan' && <PlanDialog id={id} folder={doc.folder} plan={plan} projects={projects} close={() => setDialog(null)} onChange={next => update(next)} />}
    {dialog === 'sections' && <SectionsDialog id={id} plan={plan} close={() => setDialog(null)} update={update} onSettings={item => { setDialog(null); setEditing({ section: item, fromList: true }) }} onNew={() => setDialog('new-section')} onMove={moveSection} onRemove={removeSection} />}
    {edited && <SectionDialog section={edited} close={closeEditing} onChange={next => setSection(next, true)} onMove={by => moveSection(edited, by)} onRemove={() => { removeSection(edited); closeEditing() }} />}
    {dialog === 'new-section' && <NewSectionDialog close={() => setDialog(null)} onCreate={next => { update({ ...plan, sections: [...plan.sections, next] }); setDialog(null); go(next.id) }} />}
    {dialog === 'ask' && <AskDialog id={id} plan={plan} section={section} close={() => setDialog(null)} />}
    {presenting && <Presentation id={id} plan={plan} start={section?.id} close={closePresenting} cardLinks={cardLinks} />}
  </div>
}

function SectionBody({ planId, section, onChange, readOnly, cardLinks, openCard, onCard }: { planId: string; section: Section; onChange: (section: Section, mark: Mark) => void; readOnly: boolean; cardLinks: { key: string; label: string }[]; openCard: (key: string) => void; onCard: (card: string) => void }) {
  if (section.kind === 'board') return <PlanBoard planId={planId} board={section.board || { items: [], links: [], background: 'dots', snap: true }} readOnly={readOnly} viewKey={`atolye.plan.${planId}.${section.id}${readOnly ? '.sunum' : ''}`}
    onChange={(board, mark) => onChange({ ...section, board }, mark)} cards={cardLinks} onOpenCard={openCard} />
  const props = { planId, section, onChange, readOnly }
  return <div className="pl-scroll"><div className="pl-section">
    {section.kind === 'cards' ? <CardsSection {...props} onOpen={onCard} /> : section.kind === 'doc' ? <DocSection key={section.id} {...props} /> : section.kind === 'list' ? <ListSection {...props} /> : <TableSection {...props} />}
  </div></div>
}

function PlanDialog({ id, folder, plan, projects, close, onChange }: { id: string; folder: string; plan: Plan; projects: WorkspaceEntity[]; close: () => void; onChange: (plan: Plan) => void }) {
  const [armed, setArmed] = useState(false)
  const cover = useRef<HTMLInputElement>(null)
  const set = (value: Partial<Plan>) => onChange({ ...plan, ...value })
  const remove = () => { if (!armed) { setArmed(true); return } api(`/plans/${encodeURIComponent(id)}/delete`, {}).then(() => { close(); window.location.hash = planHash() }).catch(reportError) }
  return <Dialog title={t('Plan settings')} close={close}>
    <label className="desk-field">{t('Game name')}<input value={plan.title} onChange={event => set({ title: event.target.value })} maxLength={120} /></label>
    <label className="desk-field">{t('One line')}<input value={plan.summary || ''} onChange={event => set({ summary: event.target.value || undefined })} maxLength={400} placeholder={t('e.g. A town of mini-games for ages 3–8')} /></label>
    <div className="desk-field">{t('Emoji icon')}<EmojiRow value={plan.emoji} onChange={emoji => set({ emoji: emoji || '🎮' })} /></div>
    <div className="desk-field">{t('Colour')}<ColorRow value={plan.color} onChange={color => set({ color: color || PLAN_COLORS[0] })} /></div>
    <div className="desk-field">{t('Cover picture')}<div className="pl-cover-row">
      {plan.cover && <img src={planImage(id, plan.cover)} alt="" />}
      <button type="button" className="pt-tool" onClick={() => cover.current?.click()}><Icon name="camera" size={13} />{plan.cover ? t('Change') : t('Choose a picture')}</button>
      {plan.cover && <button type="button" className="pt-tool" onClick={() => set({ cover: undefined })}>{t('Remove')}</button>}
    </div></div>
    {projects.length > 0 && <label className="desk-field">{t('Project')}<select value={plan.project || ''} onChange={event => set({ project: event.target.value || undefined })}><option value="">{t('None')}</option>{projects.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>}
    <div className="em-actions">
      <button type="button" className="pt-tool" onClick={() => api('/reveal', { path: folder }).catch(reportError)} title={folder}><Icon name="folder" size={14} />{t('Show the folder')}</button>
      <button type="button" className={`pt-tool em-delete${armed ? ' armed' : ''}`} onClick={remove}><Icon name="trash" size={14} />{armed ? t('Click again: the plan moves to the bin') : t('Delete the plan')}</button>
    </div>
    <input ref={cover} type="file" accept="image/*" hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) uploadPlanImage(id, file, file.name).then(src => set({ cover: src })).catch(reportError) }} />
  </Dialog>
}

/** Every section of the plan in one list: rename, reorder, hide, remove, open or go to its settings. */
function SectionsDialog({ id, plan, close, update, onSettings, onNew, onMove, onRemove }: { id: string; plan: Plan; close: () => void; update: (plan: Plan, mark?: Mark) => void; onSettings: (section: string) => void; onNew: () => void; onMove: (section: Section, by: number) => void; onRemove: (section: Section) => void }) {
  const [dragged, setDragged] = useState<string | null>(null)
  const [armed, setArmed] = useState('')
  const patch = (target: Section, value: Partial<Section>, mark?: Mark) => update({ ...plan, sections: plan.sections.map(item => item.id === target.id ? { ...item, ...value } : item) }, mark)
  const drop = (target: string) => {
    if (!dragged || dragged === target) return
    const next = plan.sections.filter(item => item.id !== dragged), at = next.findIndex(item => item.id === target)
    next.splice(at, 0, plan.sections.find(item => item.id === dragged)!)
    update({ ...plan, sections: next }); setDragged(null)
  }
  return <Dialog title={t('Edit the sections')} close={close} wide>
    <ol className="pl-sections">{plan.sections.map((item, index) => <li key={item.id} data-section={item.id} className={`${item.hidden ? 'hidden' : ''}${dragged === item.id ? ' dragging' : ''}`} draggable onDragStart={() => setDragged(item.id)} onDragOver={event => { if (dragged) event.preventDefault() }} onDrop={event => { event.preventDefault(); drop(item.id) }} onDragEnd={() => setDragged(null)}>
      <span className="pl-sections-grip" aria-hidden="true" title={t('Drag to reorder.')}><Icon name="grip" size={14} /></span>
      <span className="pl-sections-emoji" aria-hidden="true">{item.emoji}</span>
      <input value={item.title} onChange={event => patch(item, { title: event.target.value }, `section-name:${item.id}`)} maxLength={120} aria-label={t('Name')} />
      <span className="pl-sections-tools">
        <button type="button" onClick={() => onMove(item, -1)} disabled={!index} aria-label={t('Move up')} title={t('Move up')}><Icon name="up" size={14} /></button>
        <button type="button" onClick={() => onMove(item, 1)} disabled={index === plan.sections.length - 1} aria-label={t('Move down')} title={t('Move down')}><Icon name="down" size={14} /></button>
        <button type="button" className="pl-sections-hide" onClick={() => patch(item, { hidden: item.hidden ? undefined : true })} aria-pressed={!!item.hidden} aria-label={item.hidden ? t('Show the section') : t('Hide the section')} title={item.hidden ? t('Show the section') : t('Hide the section')}><Icon name={item.hidden ? 'eyeoff' : 'eye'} size={14} /></button>
        <button type="button" onClick={() => onSettings(item.id)} aria-label={t('Section settings')} title={t('Section settings')}><Icon name="settings" size={14} /></button>
        <a href={planHash(id, item.id)} onClick={close} aria-label={t('Open the section')} title={t('Open the section')}><Icon name="arrow" size={14} /></a>
        <button type="button" className={`danger${armed === item.id ? ' armed' : ''}`} onClick={() => { if (armed === item.id) { onRemove(item); setArmed('') } else setArmed(item.id) }} aria-label={armed === item.id ? t('Click again to delete (Ctrl+Z brings it back)') : t('Delete the section')} title={armed === item.id ? t('Click again to delete (Ctrl+Z brings it back)') : t('Delete the section')}><Icon name="trash" size={14} /></button>
      </span>
    </li>)}</ol>
    {!plan.sections.length && <p className="pt-note">{t('This plan has no sections yet.')}</p>}
    <button type="button" className="pl-btn pl-sections-add" onClick={onNew}><Icon name="plus" size={14} />{t('New section')}</button>
  </Dialog>
}

function SectionDialog({ section, close, onChange, onMove, onRemove }: { section: Section; close: () => void; onChange: (section: Section) => void; onMove: (by: number) => void; onRemove: () => void }) {
  const [armed, setArmed] = useState(false)
  const set = (value: Partial<Section>) => onChange({ ...section, ...value })
  const kind = KINDS.find(item => item.id === section.kind)
  return <Dialog title={t('Section settings')} close={close}>
    <p className="pt-dialog-lead">{kind ? `${kind.emoji} ${t(kind.label)} · ${t(kind.line)}` : ''}</p>
    <label className="desk-field">{t('Name')}<input value={section.title} onChange={event => set({ title: event.target.value })} maxLength={120} /></label>
    <div className="desk-field">{t('Emoji icon')}<input className="pl-emoji-input wide" value={section.emoji} onChange={event => set({ emoji: [...event.target.value.trim()].slice(-2).join('') || '📄' })} aria-label={t('Type an emoji')} /></div>
    <label className="desk-field">{t('Note under the title')}<input value={section.note || ''} onChange={event => set({ note: event.target.value || undefined })} maxLength={600} placeholder={t('Optional')} /></label>
    {section.kind === 'list' && <div className="pl-checks">
      <label><input type="checkbox" checked={!!section.copy} onChange={event => set({ copy: event.target.checked || undefined })} />{t('Copy button and code font (prompts, skills)')}</label>
      <label><input type="checkbox" checked={!!section.numbered} onChange={event => set({ numbered: event.target.checked || undefined })} />{t('Numbered (rules)')}</label>
    </div>}
    {section.kind === 'cards' && <div className="desk-field">{t('Fields on every card')}<div className="pl-field-list">
      {(section.fields || []).map((field, index) => <span key={field.id}><input value={field.label} onChange={event => set({ fields: (section.fields || []).map(item => item.id === field.id ? { ...item, label: event.target.value } : item) })} />
        <button type="button" onClick={() => set({ fields: (section.fields || []).filter((_, at) => at !== index) })} aria-label={t('Remove')}>×</button></span>)}
      <button type="button" className="pt-tool" onClick={() => set({ fields: [...(section.fields || []), { id: newId(), label: t('New field') }] })}><Icon name="plus" size={12} />{t('Field')}</button>
    </div></div>}
    <div className="em-actions">
      <button type="button" className={`pt-tool${section.hidden ? ' on' : ''}`} onClick={() => set({ hidden: section.hidden ? undefined : true })}><Icon name={section.hidden ? 'eye' : 'eyeoff'} size={14} />{section.hidden ? t('Show the section') : t('Hide the section')}</button>
      <button type="button" className="pt-tool" onClick={() => onMove(-1)}><Icon name="up" size={14} />{t('Move up')}</button>
      <button type="button" className="pt-tool" onClick={() => onMove(1)}><Icon name="down" size={14} />{t('Move down')}</button>
      <button type="button" className={`pt-tool em-delete${armed ? ' armed' : ''}`} onClick={() => { if (armed) onRemove(); else setArmed(true) }}><Icon name="trash" size={14} />{armed ? t('Click again to delete (Ctrl+Z brings it back)') : t('Delete the section')}</button>
    </div>
  </Dialog>
}

function NewSectionDialog({ close, onCreate }: { close: () => void; onCreate: (section: Section) => void }) {
  const [kind, setKind] = useState<SectionKind>('cards')
  const [title, setTitle] = useState('')
  const [emoji, setEmoji] = useState('')
  const chosen = KINDS.find(item => item.id === kind)!
  const save = (event: FormEvent) => {
    event.preventDefault()
    const base = { id: newId(), title: title.trim() || t(chosen.label), emoji: emoji || chosen.emoji, kind }
    onCreate(kind === 'board' ? { ...base, board: { items: [], links: [], background: 'dots', snap: true } }
      : kind === 'cards' ? { ...base, fields: [], levelColumns: [], cards: [] }
      : kind === 'doc' ? { ...base, text: '' }
      : kind === 'list' ? { ...base, entries: [] }
      : { ...base, columns: ['Seviye', 'Kazanç'], rows: [['1', '']] })
  }
  return <Dialog title={t('New section')} close={close} onSubmit={save}>
    <div className="pl-kinds">{KINDS.map(item => <button key={item.id} type="button" className={kind === item.id ? 'on' : ''} onClick={() => setKind(item.id)}><span>{item.emoji}</span><strong>{t(item.label)}</strong><small>{t(item.line)}</small></button>)}</div>
    <label className="desk-field">{t('Name')}<input autoFocus value={title} onChange={event => setTitle(event.target.value)} maxLength={120} placeholder={t(chosen.label)} /></label>
    <div className="desk-field">{t('Emoji icon')}<input className="pl-emoji-input wide" value={emoji} onChange={event => setEmoji([...event.target.value.trim()].slice(-2).join(''))} placeholder={chosen.emoji} aria-label={t('Type an emoji')} /></div>
    <button className="desk-primary">{t('Add the section')}<Icon name="arrow" size={16} /></button>
  </Dialog>
}

function AskDialog({ id, plan, section, close }: { id: string; plan: Plan; section: Section | null; close: () => void }) {
  const [text, setText] = useState('')
  const [target, setTarget] = useState(section?.id || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ask = async (agent: 'claude' | 'codex') => {
    setBusy(true); setError(null)
    try { await api(`/plans/${encodeURIComponent(id)}/ask`, { text, agent, section: target || undefined }); close() } catch (value) { setError(message(value)); setBusy(false) }
  }
  return <Dialog title={t('Ask an agent')} close={close} onSubmit={event => { event.preventDefault(); void ask('claude') }}>
    <p className="pt-dialog-lead">{t('A new chat works on this plan: it fills a section, writes prompts or rules, lists levels and rewards. It writes into the plan file and the page updates by itself.')}</p>
    <label className="desk-field">{t('Section')}<select value={target} onChange={event => setTarget(event.target.value)}><option value="">{t('The whole plan')}</option>{plan.sections.map(item => <option key={item.id} value={item.id}>{item.emoji} {item.title}</option>)}</select></label>
    <label className="desk-field">{t('What should it do?')}<textarea autoFocus rows={4} value={text} onChange={event => setText(event.target.value)} maxLength={4000} required placeholder={t('e.g. Write five buildings for the town with three levels each, what they cost and what they give')} /></label>
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
    <div className="em-actions"><button className="desk-primary" disabled={busy || !text.trim()}>{t('Ask Claude')}</button><button type="button" className="desk-secondary" disabled={busy || !text.trim()} onClick={() => void ask('codex')}>{t('Ask Codex')}</button></div>
  </Dialog>
}

/** The plan full screen, one section at a time: ← → change section, Esc leaves. Nothing can be changed here. */
function Presentation({ id, plan, start, close, cardLinks }: { id: string; plan: Plan; start?: string; close: () => void; cardLinks: { key: string; label: string }[] }) {
  const sections = plan.sections.filter(item => !item.hidden)
  const [index, setIndex] = useState(() => Math.max(0, sections.findIndex(item => item.id === start)))
  const [card, setCard] = useState<string | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const section = sections[index]
  const shown = section?.kind === 'cards' && card ? section.cards?.find(item => item.id === card) ?? null : null
  useEffect(() => {
    root.current?.requestFullscreen?.().catch(() => {})
    const onFull = () => { if (!document.fullscreenElement) close() }
    document.addEventListener('fullscreenchange', onFull)
    return () => { document.removeEventListener('fullscreenchange', onFull); if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}) }
  }, [close])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); if (card) setCard(null); else close() }
      else if (card) return
      else if (['ArrowRight', 'PageDown'].includes(event.key) || (event.key === ' ' && section?.kind !== 'board')) { event.preventDefault(); setIndex(value => Math.min(sections.length - 1, value + 1)) }
      else if (['ArrowLeft', 'PageUp'].includes(event.key)) { event.preventDefault(); setIndex(value => Math.max(0, value - 1)) }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [card, close, section, sections.length])
  const noop = () => {}
  const openCard = (key: string) => { const [s, c] = key.split('/'); const at = sections.findIndex(item => item.id === s); if (at >= 0) { setIndex(at); setCard(c) } }
  return createPortal(<div ref={root} className="pl-present">
    <header className="pl-present-head">
      <span className="pl-present-plan">{plan.emoji} {plan.title}</span>
      <h1><span>{section?.emoji}</span>{shown ? `${section?.title} › ${shown.title}` : section?.title}</h1>
      <span className="pl-present-count">{index + 1} / {sections.length}</span>
      <button type="button" className="pt-icon" onClick={close} title={`${t('Close')} (Esc)`} aria-label={t('Close')}><Icon name="close" size={16} /></button>
    </header>
    <div className="pl-present-body">
      {section && (shown ? <div className="pl-scroll"><CardPage planId={id} section={section} card={shown} onChange={noop} readOnly onBack={() => setCard(null)} onOpen={setCard} /></div>
        : <SectionBody key={section.id} planId={id} section={section} onChange={noop} readOnly cardLinks={cardLinks} openCard={openCard} onCard={setCard} />)}
    </div>
    <nav className="pl-present-dots">{sections.map((item, at) => <button key={item.id} type="button" className={at === index ? 'on' : ''} onClick={() => { setIndex(at); setCard(null) }} title={item.title}>{item.emoji}</button>)}</nav>
  </div>, document.body)
}
