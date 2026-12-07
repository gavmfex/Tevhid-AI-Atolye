import { useEffect, useLayoutEffect, useRef, useState, type DragEvent as ReactDragEvent, type RefObject } from 'react'
import { t } from '../i18n'
import { assetHash } from '../lib/route'
import { MarkdownView } from '../components/MarkdownDocument'
import { contentUrl, reportError } from './client'
import { Icon } from './Icons'
import { planHash } from './planRoute'
import { addNote, removeNote } from './PlanNotes'
import { boardSteps, useAssetRecords, useShowcase, type Showcase } from './projectData'
import { decisionColumns, imageSize, isImageFile, newId, planImage, uploadPlanImage, type BoardItem, type Plan, type PlanCard, type PlanIdea, type Section } from './planData'
import type { Mark } from './PlanSections'

// The Fikir tab: what the game is (four idea fields), the board as a strip of its frames, what will be in
// the game (a picture grid per card section) and the rules (compact tiles for the remaining sections).

const FIELDS: { key: keyof PlanIdea; label: string; hint: string }[] = [
  { key: 'sentence', label: 'The game in one sentence', hint: 'What is this game? Write it in one sentence.' },
  { key: 'play', label: 'How it is played', hint: 'What does the player do, and why come back?' },
  { key: 'look', label: 'Visual language', hint: 'How will it look? A word or two is enough.' },
  { key: 'scale', label: 'Scale', hint: 'Platform, scope, size.' },
]

/** What the project's introduction says for an idea field that was never written. Shown, not saved. */
function ideaSeed(showcase: Showcase | null, summary?: string): PlanIdea {
  const paragraphs = (showcase?.about || '').split(/\n\s*\n/).map(part => part.trim()).filter(Boolean)
  const about = paragraphs.find(part => /^(görsel dil|stil)\b/i.test(part))
  const style = showcase?.facts.find(fact => /^stil\s*:/i.test(fact))?.replace(/^stil\s*:\s*/i, '')
  return { sentence: showcase?.tagline || summary, play: paragraphs.find(part => part !== about), look: about || style, scale: showcase?.facts.join(' · ') || undefined }
}

function IdeaFields({ plan, seed, update }: { plan: Plan; seed: PlanIdea; update: (plan: Plan, mark: Mark) => void }) {
  const field = ({ key, label, hint }: typeof FIELDS[number]) => <label key={key} className={`pl-paper pl-idea-field${key === 'sentence' ? ' one' : ''}`} data-field={key}>
    <span>{t(label)}</span>
    <textarea rows={key === 'sentence' ? 1 : 2} value={plan.idea?.[key] ?? seed[key] ?? ''} placeholder={t(hint)} onChange={event => update({ ...plan, idea: { ...plan.idea, [key]: event.target.value } }, `idea:${key}`)} />
  </label>
  return <section className="pl-idea">
    {field(FIELDS[0])}{field(FIELDS[1])}
    <div className="pl-idea-side">{field(FIELDS[2])}{field(FIELDS[3])}</div>
  </section>
}
function ShowcaseIdeaFields({ project, plan, update }: { project: string; plan: Plan; update: (plan: Plan, mark: Mark) => void }) {
  const { showcase } = useShowcase(project)
  return <IdeaFields plan={plan} seed={ideaSeed(showcase, plan.summary)} update={update} />
}

/** Opens the board on one frame: PlanBoard starts from the view it finds saved under its key. */
function aimBoardAt(planId: string, board: Section, item: string) {
  const frame = board.board?.items.find(entry => entry.id === item)
  const page = document.querySelector('.pl-page')?.getBoundingClientRect()
  if (!frame || !page) return
  const k = Math.max(0.08, Math.min(1.5, (page.width - 120) / frame.w, (page.height - 180) / frame.h))
  try { localStorage.setItem(`atolye.plan.${planId}.${board.id}`, JSON.stringify({ k, x: page.width / 2 - (frame.x + frame.w / 2) * k, y: (page.height - 60) / 2 - (frame.y + frame.h / 2) * k })) } catch { /* yalnızca bu oturum */ }
}

function Pano({ planId, plan, board, update, latest, openSection }: { planId: string; plan: Plan; board?: Section; update: (plan: Plan, mark?: Mark) => void; latest: () => Plan | null; openSection: (section: string) => void }) {
  const [busy, setBusy] = useState(0)
  const [over, setOver] = useState(false)
  const steps = boardSteps(board)
  const items = board?.board?.items ?? []
  const shown = steps.length ? steps : items.filter(item => item.type === 'image' && item.src).sort((a, b) => a.x - b.x).slice(0, 24).map(item => ({ id: item.id, title: item.text || '', image: item.src ?? null }))
  /** The board section, made when the plan has none. */
  const newBoard = (): Section => ({ id: newId(), title: t('Plan board'), emoji: '🗺️', kind: 'board', board: { items: [], links: [], background: 'dots', snap: true } })
  const open = () => {
    if (board) { openSection(board.id); return }
    const section = newBoard()
    update({ ...plan, sections: [section, ...plan.sections] }); openSection(section.id)
  }
  const drop = async (event: ReactDragEvent) => {
    event.preventDefault(); setOver(false)
    const pictures = [...event.dataTransfer.files].filter(isImageFile)
    if (!pictures.length) return
    setBusy(pictures.length)
    const added: BoardItem[] = []
    let x = 0
    for (const file of pictures) {
      try {
        const [size, src] = await Promise.all([imageSize(file), uploadPlanImage(planId, file, file.name || 'gorsel.png')])
        const scale = Math.min(1, 360 / Math.max(size.w, size.h))
        const item: BoardItem = { id: newId(), type: 'image', x, y: 0, w: Math.round(size.w * scale), h: Math.round(size.h * scale), z: added.length + 1, src }
        added.push(item); x += item.w + 40
      } catch (error) { reportError(error) } finally { setBusy(count => count - 1) }
    }
    const now = latest()
    if (!added.length || !now) return
    const target = now.sections.find(section => section.id === board?.id)
    const put = (section: Section): Section => { const inner = section.board || { items: [], links: [], background: 'dots' as const, snap: true }; return { ...section, board: { ...inner, items: [...inner.items, ...added] } } }
    update({ ...now, sections: target ? now.sections.map(section => section === target ? put(section) : section) : [put(newBoard()), ...now.sections] })
  }
  return <section className="pl-block-fikir">
    <div className="pl-bhead"><h2>{t('Board')}</h2><small>{t('Open the thought by drawing')}</small><span className="pl-grow" /><button type="button" className="pl-btn pl-board-open" onClick={open}>{t('Open the board')}</button></div>
    {shown.length ? <div className="pl-paper pl-strip">{shown.map(step => <button key={step.id} type="button" title={step.title} onClick={() => { if (board) aimBoardAt(planId, board, step.id); open() }}>
      {step.image ? <img src={planImage(planId, step.image)} alt="" loading="lazy" decoding="async" /> : <i aria-hidden="true">{board?.emoji}</i>}
      <span>{step.title || t('Picture')}</span>
    </button>)}</div>
      : <button type="button" className={`pl-drop${over ? ' over' : ''}`} onClick={open} onDragOver={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setOver(true) } }} onDragLeave={() => setOver(false)} onDrop={event => void drop(event)}>
        {busy > 0 ? t('Copying {count} pictures into the plan…', { count: busy }) : t('Drop the first reference or drawing here')}
      </button>}
  </section>
}

function InTheGame({ planId, plan, chip, setChip, openPanel, openCardPage, addSection, update }: { planId: string; plan: Plan; chip: string; setChip: (section: string) => void; openPanel: (section: string, card: string) => void; openCardPage: (section: string, card: string) => void; addSection: () => void; update: (plan: Plan, mark?: Mark) => void }) {
  const [withEmpty, setWithEmpty] = useState(false)
  const all = plan.sections.filter(section => section.kind === 'cards' && !section.hidden)
  const filled = all.filter(section => section.cards?.length)
  const chips = withEmpty || !filled.length ? all : filled
  const emptyCount = all.length - filled.length
  const current = chips.find(section => section.id === chip) ?? chips[0]
  const addCard = () => {
    if (!current) return
    const card: PlanCard = { id: newId(), title: t('New card'), values: {}, gallery: [], levels: [], status: 'fikir' }
    update({ ...plan, sections: plan.sections.map(section => section.id === current.id ? { ...section, cards: [...(section.cards || []), card] } : section) })
    openCardPage(current.id, card.id)
  }
  return <section className="pl-block-fikir">
    <div className="pl-bhead wrap">
      <h2>{t('What will be in the game')}</h2>
      {current && <><span className="pl-grow" /><a className="pl-link" href={planHash(planId, current.id)}>{t('Open the section')}</a></>}
      {chips.length > 0 && <div className="pl-chips" role="group" aria-label={t('Sections')}>
        {chips.map(section => <button key={section.id} type="button" aria-pressed={section.id === current?.id} title={section.note || section.title} onClick={() => setChip(section.id)}>{section.title}</button>)}
        {filled.length > 0 && emptyCount > 0 && <button type="button" className="quiet" aria-pressed={withEmpty} onClick={() => setWithEmpty(value => !value)}>{withEmpty ? t('Hide the empty ones') : t('{count} empty', { count: emptyCount })}</button>}
      </div>}
    </div>
    <div className="pl-gals">
      {current?.cards?.map(card => <button key={card.id} type="button" className="pl-paper pl-gal" title={card.line || card.title} onClick={() => openPanel(current.id, card.id)} data-card={card.id}>
        <span className="pl-gal-art" aria-hidden="true">{card.image ? <img src={planImage(planId, card.image)} alt="" loading="lazy" decoding="async" /> : card.emoji || current.emoji}</span>
        <b>{card.title}</b>
      </button>)}
      {current ? <button type="button" className="pl-gal add" onClick={addCard}><Icon name="plus" size={14} />{t('Card')}</button>
        : <button type="button" className="pl-gal add" onClick={addSection}><Icon name="plus" size={14} />{t('Section')}</button>}
    </div>
  </section>
}

/** The first line of a document that says something, for its tile. */
function docLine(text: string) {
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || /^(#|!\[|\||---|```)/.test(line)) continue
    const plain = line.replace(/^[-*>]\s+(\[[ x~]\]\s+)?/, '').replace(/^\d+\.\s+/, '').replace(/[*_`]/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim()
    if (plain) return plain
  }
  return ''
}
const sectionLine = (section: Section) => section.note
  || (section.kind === 'doc' ? docLine(section.text || '')
    : section.kind === 'list' ? section.entries?.length ? t('{count} entries', { count: section.entries.length }) : ''
    : section.kind === 'table' ? section.rows?.length ? t('{count} rows', { count: section.rows.length }) : ''
    : section.kind === 'board' ? section.board?.items.length ? t('{count} items', { count: section.board.items.length }) : '' : '')
  || t('Empty')

function Rules({ planId, sections }: { planId: string; sections: Section[] }) {
  if (!sections.length) return null
  return <section className="pl-block-fikir">
    <div className="pl-bhead"><h2>{t('Rules')}</h2><small>{t('What everything has to follow')}</small></div>
    <div className="pl-rules">{sections.map(section => <a key={section.id} className="pl-paper pl-rule" href={planHash(planId, section.id)} title={section.note || section.title}>
      <em aria-hidden="true">{section.emoji}</em>
      <span><b>{section.title}</b><small>{sectionLine(section)}</small></span>
    </a>)}</div>
  </section>
}

export function IdeaTab({ planId, plan, update, latest, chip, setChip, openPanel, openSection, openCardPage, addSection, scrollRef }: {
  planId: string; plan: Plan; update: (plan: Plan, mark?: Mark) => void; latest: () => Plan | null; chip: string; setChip: (section: string) => void
  openPanel: (section: string, card: string) => void; openSection: (section: string) => void; openCardPage: (section: string, card: string) => void; addSection: () => void
  /** Where the tab was scrolled to, to come back to the same place from a section. */
  scrollRef: RefObject<number>
}) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { if (box.current) box.current.scrollTop = scrollRef.current }, [scrollRef])
  const boards = plan.sections.filter(section => section.kind === 'board' && !section.hidden)
  const rules = plan.sections.filter(section => !section.hidden && (section.kind === 'doc' || section.kind === 'list' || section.kind === 'table' || (section.kind === 'board' && section !== boards[0])) && !decisionColumns(section))
  return <div className="pl-scroll" ref={box} onScroll={event => { scrollRef.current = event.currentTarget.scrollTop }}><div className="pl-wrap pl-fikir">
    {plan.project ? <ShowcaseIdeaFields project={plan.project} plan={plan} update={update} /> : <IdeaFields plan={plan} seed={ideaSeed(null, plan.summary)} update={update} />}
    <Pano planId={planId} plan={plan} board={boards[0]} update={update} latest={latest} openSection={openSection} />
    <InTheGame planId={planId} plan={plan} chip={chip} setChip={setChip} openPanel={openPanel} openCardPage={openCardPage} addSection={addSection} update={update} />
    <Rules planId={planId} sections={rules} />
  </div></div>
}

/** A card beside the page: its picture, words and notes, a link to its asset and the way into its full page. */
export function CardPanel({ planId, plan, section, card, update, onClose, onFull }: { planId: string; plan: Plan; section: Section; card: PlanCard; update: (plan: Plan, mark?: Mark) => void; onClose: () => void; onFull: () => void }) {
  const close = useRef<HTMLButtonElement>(null)
  const [draft, setDraft] = useState('')
  const [whole, setWhole] = useState(false)
  const long = (card.text?.length ?? 0) > 420
  const key = `${section.id}/${card.id}`
  const notes = (plan.notes || []).filter(note => note.card === key || note.card === card.id)
  const { records } = useAssetRecords(plan.project ?? null)
  const owner = `${planId}/${key}`
  const page = records?.pages.find(item => item.assets.some(asset => asset.plan === owner))
  const asset = page?.assets.find(item => item.plan === owner)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    close.current?.focus()
    return () => { if (before?.isConnected) before.focus() }
  }, [])
  return <aside className="pl-panel" aria-label={card.title} data-card={card.id}>
    <button ref={close} type="button" className="pl-panel-close" onClick={onClose} aria-label={t('Close')} title={`${t('Close')} (Esc)`}><Icon name="close" size={15} /></button>
    <div className={`pl-panel-art${card.image ? '' : ' empty'}`}>{card.image ? <img src={planImage(planId, card.image)} alt="" /> : <span aria-hidden="true">{card.emoji || section.emoji}</span>}</div>
    <div className="pl-panel-in">
      <div><h2>{card.title}</h2>{card.line && <p className="pl-panel-line">{card.line}</p>}</div>
      {card.text && <div>
        <div className={`pl-panel-text${long && !whole ? ' short' : ''}`}><MarkdownView text={card.text} baseUrl={contentUrl(`/workspace/planlar/${planId}/`)} /></div>
        {long && <button type="button" className="pl-note-card pl-panel-whole" aria-expanded={whole} onClick={() => setWhole(value => !value)}>{whole ? t('Show less') : t('Show all')}</button>}
      </div>}
      <div>
        <h3>{t('This card\'s notes')}</h3>
        {notes.length ? notes.map(note => <div key={note.id} className="pl-entry-row">
          <span className={`pl-kind${note.kind === 'karar' ? ' karar' : ''}`}>{note.kind === 'karar' ? t('Decision') : t('Note')}</span>
          <div className="pl-entry-body">{note.topic && <b>{note.topic}</b>}<p>{note.text}</p></div>
          <button type="button" className="pl-note-remove" onClick={() => update(removeNote(plan, note.id))} aria-label={t('Delete')} title={t('Delete (Ctrl+Z brings it back)')}><Icon name="close" size={13} /></button>
        </div>) : <p className="pl-muted">{t('No notes yet.')}</p>}
        <input className="pl-panel-note" value={draft} onChange={event => setDraft(event.target.value)} placeholder={t('Drop a note on this card, Enter')} aria-label={t('Drop a note on this card')}
          onKeyDown={event => { if (event.key === 'Enter' && draft.trim()) { event.preventDefault(); update(addNote(plan, { kind: 'not', text: draft.trim(), card: key })); setDraft('') } }} />
      </div>
      {page && asset && plan.project && <a className="pl-panel-link" href={assetHash(plan.project, page.id, asset.id)}><span>{t('Assets')} › {page.title} › {asset.name}</span><span aria-hidden="true">›</span></a>}
      <a className="pl-panel-link" href={planHash(planId, section.id, card.id)} onClick={event => { event.preventDefault(); onFull() }}><span>{t('Open the card page')}</span><span aria-hidden="true">›</span></a>
    </div>
  </aside>
}
