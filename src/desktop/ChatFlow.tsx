import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Icon } from './Icons'
import ChatImage from './ChatImage'
import { chatUrlTransform } from './chatPaths'
import { PathCode, PathLink } from './PathLinks'
import { keepPathSlashes, remarkChatPaths } from './remarkChatPaths'
import { keepLines, recommended, splitQuestion, withoutMark } from './questionContext'
import { captureRegion, pickFiles, reportError, uploadAttachment, uploadImage } from './client'
import { fileUrl } from './fileUrl'
import { imagePath } from './linkTargets'
import { draggedPaths, draggingOwn, fileName, markable, takeDragged } from './sendToChat'
import { t } from '../i18n'
import './chatflow.css'

// The flow around a visual chat's turn: messages waiting in the queue above the composer, the plan
// card for ExitPlanMode and the question panel for AskUserQuestion / Codex request_user_input.
// Adapted from Genex Desktop (MIT, Copyright (c) 2026 genex.games): src/renderer/panels/QueuedMessage.tsx,
// src/renderer/chat/ChatQuestion.tsx and src/renderer/chat/PlanQuestion.tsx.

export type QueueItem = { id: string; text: string; at: string; state: 'queued' | 'steering'; notice?: boolean }
export type QueueAction = 'edit' | 'remove' | 'send' | 'steer'
export type FlowPermission = { requestId: string; toolName: string; input: Record<string, unknown>; status: string; answers?: Record<string, string[]>; feedback?: string; answeredBy?: string }
type Option = { label: string; description?: string; preview?: string }
type Question = { id?: string; question: string; header?: string; options?: Option[]; multiSelect?: boolean; other?: boolean; secret?: boolean }
export type Answer = (requestId: string, decision: string, extra?: { answers?: Record<string, string[]>; feedback?: string }) => Promise<boolean>

const glyphs: Record<string, string> = { steer: 'M5 4v7a4 4 0 0 0 4 4h10M15 11l4 4-4 4', check: 'm5 12 5 5 9-10', edit: 'M4 20h4L19 9l-4-4L4 16ZM13 7l4 4' }
const Glyph = ({ name, size = 13 }: { name: string; size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={glyphs[name]} /></svg>

/** One action at a time per card: a second click while one runs does nothing (Genex's useSingleAction). */
function useBusy() {
  const running = useRef(false)
  const [busy, setBusy] = useState(false)
  const run = async (action: () => Promise<unknown>) => {
    if (running.current) return
    running.current = true; setBusy(true)
    try { await action() } finally { running.current = false; setBusy(false) }
  }
  return { busy, run }
}

function QueueRow({ item, working, canSteer, act }: { item: QueueItem; working: boolean; canSteer: boolean; act: (action: QueueAction, id: string, text?: string) => Promise<boolean> }) {
  const [editing, setEditing] = useState<string | null>(null)
  const { busy, run } = useBusy()
  const steering = item.state === 'steering'
  const save = () => run(async () => { if (editing !== null && editing.trim() && await act('edit', item.id, editing)) setEditing(null) })
  if (editing !== null) return <li className="cf-queue-item editing">
    <textarea value={editing} autoFocus rows={Math.min(6, Math.max(2, editing.split('\n').length))} aria-label={t('Edit queued message')} onChange={event => setEditing(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void save() } if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setEditing(null) } }} />
    <div className="cf-row-actions"><button className="cf-btn" onClick={() => setEditing(null)}>{t('Cancel')}</button><button className="cf-btn primary" disabled={busy || !editing.trim()} onClick={() => void save()}>{t('Save')}</button></div>
  </li>
  return <li className={`cf-queue-item${steering ? ' steering' : ''}`}>
    <p title={item.text}>{item.text}</p>
    <div className="cf-row-actions">
      {steering ? <span className="cf-state"><i className="cf-pulse" />{t('Handing to the agent…')}</span> : <>
        <button className="cf-icon" disabled={busy} onClick={() => setEditing(item.text)} title={t('Edit')} aria-label={t('Edit')}><Glyph name="edit" /></button>
        <button className="cf-icon" disabled={busy} onClick={() => void run(() => act('remove', item.id))} title={t('Remove from queue')} aria-label={t('Remove from queue')}><Icon name="trash" size={13} /></button>
        {working && canSteer && <button className="cf-btn" disabled={busy} onClick={() => void run(() => act('steer', item.id))} title={t('The agent reads it during this turn, at its next step')}><Glyph name="steer" />{t('Steer in')}</button>}
        <button className="cf-btn" disabled={busy} onClick={() => void run(() => act('send', item.id))} title={working ? t('Stops the current turn and sends this message') : t('Send this message now')}><Icon name="send" size={12} />{working ? t('Send now') : t('Send')}</button>
      </>}
    </div>
  </li>
}

/** Messages written while the agent works: they wait here, in order, until the turn ends. */
export function MessageQueue({ items, working, canSteer, paused, act }: { items: QueueItem[]; working: boolean; canSteer: boolean; paused: boolean; act: (action: QueueAction, id: string, text?: string) => Promise<boolean> }) {
  // Workshop notices wait too (they wake the agent after the turn), but in the background (2026-12-06): not shown.
  const mine = items.filter(item => !item.notice)
  return <>
    {mine.length > 0 && <section className="cf-queue" aria-label={t('Message queue')}>
      <header><strong>{t('Queue')}</strong><span>{t('{count} waiting', { count: mine.length })}</span>
        <small>{paused && !working ? t('Stopped: these wait until you send one.') : working ? t('Each one is sent in order when the current turn ends.') : ''}</small>
      </header>
      <ol>{mine.map(item => <QueueRow key={item.id} item={item} working={working} canSteer={canSteer} act={act} />)}</ol>
    </section>}
  </>
}

/** ExitPlanMode: the plan, rendered, with approve / change with feedback / reject always in view. */
export function PlanCard({ permission, answer, agent, children }: { permission: FlowPermission; answer: Answer; agent: string; children: ReactNode }) {
  const [revising, setRevising] = useState(false)
  const [feedback, setFeedback] = useState('')
  const { busy, run } = useBusy()
  const titleId = useId()
  const pending = permission.status === 'pending'
  const decide = (decision: string, extra?: { feedback?: string }) => run(() => answer(permission.requestId, decision, extra))
  const statusText: Record<string, string> = { allowed: t('Approved; the agent started working'), denied: t('Plan rejected'), revise: t('Changes requested'), expired: t('No longer waiting') }
  return <section className={`cf-card cf-plan ${permission.status}`} aria-labelledby={titleId} aria-busy={busy}>
    <header><Icon name="arrow" size={14} /><h3 id={titleId}>{pending ? t('{agent} has a plan and is waiting for your approval', { agent }) : t('Plan')}</h3>{!pending && <span className={`cf-badge ${permission.status}`}>{statusText[permission.status] || permission.status}</span>}</header>
    <div className="cf-plan-body" tabIndex={0} role="region" aria-label={t('Plan')}>{children}</div>
    {permission.feedback && <p className="cf-note"><strong>{t('Your feedback')}:</strong> {permission.feedback}</p>}
    {pending && (revising ? <div className="cf-revise">
      <textarea value={feedback} autoFocus rows={3} placeholder={t('What should change in the plan?')} aria-label={t('What should change in the plan?')} onChange={event => setFeedback(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && feedback.trim()) { event.preventDefault(); void decide('deny', { feedback }) } if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setRevising(false) } }} />
      <footer><button className="cf-btn" disabled={busy} onClick={() => setRevising(false)}>{t('Cancel')}</button><button className="cf-btn primary" disabled={busy || !feedback.trim()} onClick={() => void decide('deny', { feedback })}>{t('Send feedback')}</button></footer>
    </div> : <footer>
      <button className="cf-btn primary" disabled={busy} onClick={() => void decide('allow')}>{t('Approve and start')}</button>
      <button className="cf-btn" disabled={busy} onClick={() => setRevising(true)}>{t('Change…')}</button>
      <button className="cf-btn danger" disabled={busy} onClick={() => void decide('deny')}>{t('Reject')}</button>
      <button className="cf-link" disabled={busy} onClick={() => void decide('allow-edits')} title={t('Approves the plan and accepts file edits without asking')}>{t('Approve and accept edits')}</button>
    </footer>)}
  </section>
}

const OTHER = '\u0000other'
// A preview is HTML the model wrote: the empty sandbox runs nothing in it and keeps it away from the app.
const previewPage = (html: string) => `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:10px;background:#fff;color:#1e293b;font:13px system-ui,sans-serif">${html}</body></html>`
type AnswerFile = { path: string; name: string; preview?: string }
/** A sent answer: its words, its pictures drawn, other attached files by name. */
function AnswerValue({ value }: { value: string }) {
  return <span className="cf-answer">{value.split('\n').filter(Boolean).map((line, index) => {
    const path = line.trim().replace(/^"(.*)"$/, '$1')
    if (!/^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(path)) return <span key={index}>{line}</span>
    return imagePath(path) ? <ChatImage key={index} src={path} /> : <span key={index} title={path}>{fileName(path)}</span>
  })}</span>
}
// The context's parts are made once, outside the card. Written inline they were new components on every render, so
// each render (the "more below" check, a click) remounted every picture: its large view closed as soon as it opened,
// and a picture back at "Loading…" changed the height, flipped the check and rendered again, so the area blinked.
const CONTEXT_PLUGINS = [remarkGfm, remarkChatPaths]
const CONTEXT_PARTS: Components = {
  a: ({ node, href, children }) => <PathLink href={href} embeddedImage={node?.children.some(child => child.type === 'element' && child.tagName === 'img')}>{children}</PathLink>,
  img: ({ src, alt }) => <ChatImage src={typeof src === 'string' ? src : ''} alt={alt} />,
  code: ({ node, className, children }) => { void node; const words = String(children ?? ''); return words.includes('\n') ? <code className={className}>{children}</code> : <PathCode text={words} className={className}>{children}</PathCode> },
}
/** The context an agent wrote into its question: Markdown with pictures (click to enlarge), mockups and links that open here. */
function QuestionContext({ text }: { text: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState(false)
  useEffect(() => {
    const element = box.current
    if (!element) return
    const check = () => setMore(element.scrollHeight - element.clientHeight - element.scrollTop > 4)
    check()
    element.addEventListener('scroll', check, { passive: true })
    const watch = new ResizeObserver(check)
    watch.observe(element); Array.from(element.children).forEach(child => watch.observe(child))
    return () => { element.removeEventListener('scroll', check); watch.disconnect() }
  }, [text])
  return <>
    <div ref={box} className="cf-context" data-image-group="" tabIndex={0} role="region" aria-label={t('Status')}>
      <div className="cf-eyebrow"><Icon name="files" size={13} />{t('Status')}</div>
      <div className="agent-markdown cf-context-md"><ReactMarkdown remarkPlugins={CONTEXT_PLUGINS} urlTransform={chatUrlTransform} components={CONTEXT_PARTS}>{keepPathSlashes(keepLines(text))}</ReactMarkdown></div>
    </div>
    <div className="cf-scroll-hint" aria-hidden={!more}>{more ? <>{t('More context below · the question and choices stay here.')}<button type="button" className="cf-link" onClick={() => box.current?.scrollBy({ top: 180, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}>{t('Down ↓')}</button></> : t('End of the context')}</div>
  </>
}

/**
 * An answered question stays in the chat (2026-11-26, the user: "cevap verince her şey yok oluyor, o soruya geri
 * dönemiyorum"). Folded, each question shows with its answer; opened, the whole question as it was asked: its
 * context with the pictures, the choices with the one taken marked, and the answer.
 */
function AnsweredQuestion({ permission, questions, titleId }: { permission: FlowPermission; questions: Question[]; titleId: string }) {
  const [open, setOpen] = useState(false)
  const bodyId = useId()
  const keyOf = (question: Question) => String(question.id ?? question.question)
  const given = (question: Question) => permission.answers?.[keyOf(question)]
  const answerOf = (question: Question) => given(question)?.length ? given(question)!.map((value, index) => <AnswerValue key={index} value={value} />) : given(question) ? t('Skipped') : '—'
  const title = permission.status === 'answered' ? (permission.answeredBy === 'beyin' ? t('Beyin answered') : t('You answered')) : permission.status === 'denied' ? t('Question skipped') : t('No longer waiting')
  return <section className={`cf-card cf-question done ${permission.status}${open ? ' open' : ''}`} aria-labelledby={titleId} data-question-id={permission.requestId} data-question-status={permission.status}>
    <header><Icon name="chats" size={14} /><h3 id={titleId}>{title}</h3>
      {questions.length > 0 && <button type="button" className="cf-link cf-fold" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>{open ? t('Hide the question') : t('Show the question')}</button>}
    </header>
    {!open && <dl className="cf-answers">{questions.map(question => <div key={keyOf(question)}><dt>{splitQuestion(question.question).question}</dt><dd>{answerOf(question)}</dd></div>)}</dl>}
    {open && <div id={bodyId} className="cf-asked" data-image-group="">{questions.map(question => {
      const parts = splitQuestion(question.question), chosen = given(question) || []
      return <div key={keyOf(question)} className="cf-asked-one">
        {parts.context && <div className="cf-asked-context">
          <div className="cf-eyebrow"><Icon name="files" size={13} />{t('Status')}</div>
          <div className="agent-markdown cf-context-md"><ReactMarkdown remarkPlugins={CONTEXT_PLUGINS} urlTransform={chatUrlTransform} components={CONTEXT_PARTS}>{keepPathSlashes(keepLines(parts.context))}</ReactMarkdown></div>
        </div>}
        <p className="cf-asked-question">{question.header && <span className="cf-tag">{question.header}</span>}<span className="cf-ask-text">{parts.question}</span></p>
        {!!question.options?.length && <ul className="cf-asked-options">{question.options.map(option => <li key={option.label} className={chosen.includes(option.label) ? 'on' : undefined} aria-current={chosen.includes(option.label) || undefined}>
          {chosen.includes(option.label) ? <Glyph name="check" size={11} /> : <i />}<span className="cf-chip-text"><span>{withoutMark(option.label)}{recommended(option.label) && <em className="cf-recommended">{t('Recommended')}</em>}</span>{option.description && <small>{option.description}</small>}</span>
        </li>)}</ul>}
        <div className="cf-asked-answer"><span className="cf-eyebrow decision">{t('Your answer')}</span><div>{answerOf(question)}</div></div>
      </div>
    })}</div>}
  </section>
}

/** AskUserQuestion / request_user_input, one question at a time: its options as chips, several when multiSelect, and "Other" for own words. */
export function QuestionCard({ permission, answer, agent }: { permission: FlowPermission; answer: Answer; agent: string }) {
  const questions = (Array.isArray(permission.input.questions) ? permission.input.questions : []) as Question[]
  const keyOf = (question: Question) => String(question.id ?? question.question)
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const [own, setOwn] = useState<Record<string, string>>({})
  const { busy, run } = useBusy()
  const titleId = useId()
  const pending = permission.status === 'pending'
  const [files, setFiles] = useState<Record<string, AnswerFile[]>>({})
  const [dragging, setDragging] = useState(false)
  const card = useRef<HTMLFormElement>(null)
  // Own words and attached files read as a message does: the words, then the paths on their own lines.
  const ownAnswer = (question: Question) => [(own[keyOf(question)] || '').trim(), (files[keyOf(question)] || []).map(file => /\s/.test(file.path) ? `"${file.path}"` : file.path).join('\n')].filter(Boolean).join('\n\n')
  // One question of several can be skipped: it goes back empty and the others' answers still reach the agent.
  const [skipped, setSkipped] = useState<Record<string, boolean>>({})
  const valuesOf = (question: Question) => skipped[keyOf(question)] ? [] : (picked[keyOf(question)] || []).map(value => value === OTHER ? ownAnswer(question) : value).filter(Boolean)
  const ready = questions.length > 0 && questions.every(question => valuesOf(question).length > 0 || skipped[keyOf(question)]) && questions.some(question => valuesOf(question).length > 0)
  const toggle = (question: Question, value: string) => {
    setSkipped(current => ({ ...current, [keyOf(question)]: false }))
    setPicked(current => {
      const key = keyOf(question), list = current[key] || []
      return { ...current, [key]: question.multiSelect ? (list.includes(value) ? list.filter(item => item !== value) : [...list, value]) : list.includes(value) && value !== OTHER ? [] : [value] }
    })
  }
  const submit = (skip?: string) => run(() => answer(permission.requestId, 'answer', { answers: Object.fromEntries(questions.map(question => [keyOf(question), keyOf(question) === skip ? [] : valuesOf(question)])) }))
  const [step, setStep] = useState(0)
  const body = useRef<HTMLDivElement>(null)
  // The option that was clicked leaves with its question: the keyboard carries on in the next one.
  useEffect(() => { if (step) body.current?.querySelector<HTMLElement>('.cf-ask button, .cf-ask input')?.focus() }, [step])
  const lastStep = step >= questions.length - 1
  const answered = (index: number) => !!questions[index] && valuesOf(questions[index]).length > 0
  const passed = (index: number) => answered(index) || (!!questions[index] && !!skipped[keyOf(questions[index])])
  // A single choice is the whole answer, so it moves on by itself; several picks or own words wait for Next.
  const choose = (question: Question, value: string) => {
    const again = (picked[keyOf(question)] || []).includes(value)
    toggle(question, value)
    if (!question.multiSelect && value !== OTHER && !again && !lastStep) setStep(step + 1)
  }
  // Files go with "Other": a file dropped on the card chooses it. Secrets stay words only.
  const current = questions[Math.min(step, questions.length - 1)]
  const takesFiles = !!current && !current.secret && (current.other !== false || !current.options?.length)
  const addFiles = async (paths: string[]) => {
    if (!takesFiles || !paths.length) return
    const key = keyOf(current)
    const items = await Promise.all(paths.map(async path => ({ path, name: fileName(path), preview: markable(path) ? await fileUrl(path) ?? undefined : undefined })))
    setFiles(all => ({ ...all, [key]: [...(all[key] || []), ...items.filter(item => !(all[key] || []).some(file => file.path === item.path))] }))
    setSkipped(all => ({ ...all, [key]: false }))
    setPicked(all => { const list = all[key] || []; return list.includes(OTHER) ? all : { ...all, [key]: current.multiSelect ? [...list, OTHER] : [OTHER] } })
  }
  const addBrowserFiles = async (dropped: File[]) => {
    const paths: string[] = []
    for (const file of dropped) paths.push((await (file.type.startsWith('image/') ? uploadImage(file) : uploadAttachment(file))).path)
    await addFiles(paths)
  }
  // The last question skipped sends the rest; with none of them answered the card is skipped as a whole.
  const skipOne = () => {
    if (!current) return
    const key = keyOf(current)
    setSkipped(all => ({ ...all, [key]: true }))
    if (!lastStep) setStep(step + 1)
    else if (questions.some(question => keyOf(question) !== key && valuesOf(question).length > 0)) void submit(key)
    else void run(() => answer(permission.requestId, 'deny'))
  }
  const capture = async () => {
    const saved = await captureRegion(true)
    if (!('cancelled' in saved)) await addFiles([saved.path])
  }
  const dropped = (event: React.DragEvent) => {
    setDragging(false)
    if (!takesFiles) return
    const paths = draggedPaths(event), list = Array.from(event.dataTransfer.files)
    if (!paths && !list.length) return
    event.preventDefault()
    void (paths ? addFiles(paths) : addBrowserFiles(list)).catch(reportError)
  }
  // The Chats window gets drops natively, with each file's own path (as the message box does).
  const addFilesNow = useRef(addFiles)
  useEffect(() => { addFilesNow.current = addFiles })
  useEffect(() => {
    if (!pending) return
    const nativeDrop = (event: Event) => {
      const detail = (event as CustomEvent<{ phase: string; paths?: string[]; x?: number; y?: number }>).detail
      if (!detail) return
      if (detail.phase === 'leave') { setDragging(false); return }
      if (!Number.isFinite(detail.x) || !Number.isFinite(detail.y)) return
      const target = document.elementFromPoint(detail.x!, detail.y!)
      const inside = !!target && !!card.current?.contains(target)
      setDragging(detail.phase !== 'drop' && inside)
      const paths = detail.phase === 'drop' && inside ? detail.paths?.length ? detail.paths : takeDragged() : []
      if (paths.length) addFilesNow.current(paths).catch(reportError)
    }
    window.addEventListener('atolye-file-drop', nativeDrop)
    return () => window.removeEventListener('atolye-file-drop', nativeDrop)
  }, [pending])
  // The Workshop's other panels find a card by its request: [data-question-id="<requestId>"].
  if (!pending) return <AnsweredQuestion permission={permission} questions={questions} titleId={titleId} />
  const parts = current ? splitQuestion(current.question) : { context: '', question: '' }
  return <form ref={card} className={`cf-card cf-question${dragging ? ' dragging' : ''}${parts.context ? ' has-context' : ''}`} aria-labelledby={titleId} aria-busy={busy} data-question-id={permission.requestId} data-question-status={permission.status}
    onDragOver={event => { if (takesFiles && (draggingOwn(event) || Array.from(event.dataTransfer.items).some(item => item.kind === 'file'))) { event.preventDefault(); setDragging(true) } }} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false) }} onDrop={dropped}
    onPaste={event => { const images = Array.from(event.clipboardData.files).filter(file => file.type.startsWith('image/')); if (takesFiles && images.length) { event.preventDefault(); void addBrowserFiles(images).catch(reportError) } }}
    onSubmit={event => { event.preventDefault(); if (!lastStep) { if (answered(step)) setStep(step + 1) } else if (ready) void submit() }}>
    <header><Icon name="chats" size={14} /><h3 id={titleId}>{t('{agent} is asking you', { agent })}</h3>{questions.length > 1 && <span className="cf-step-count">{t('Question {n} of {total}', { n: step + 1, total: questions.length })}</span>}</header>
    {questions.length > 1 && <nav className="cf-steps" aria-label={t('Questions')}>
      {questions.map((question, index) => <button type="button" key={keyOf(question)} className={`cf-step${index === step ? ' on' : ''}${answered(index) ? ' done' : passed(index) ? ' skipped' : ''}`} aria-current={index === step ? 'step' : undefined} disabled={busy || (index > step && !questions.slice(0, index).every((_, before) => passed(before)))} title={splitQuestion(question.question).question} onClick={() => setStep(index)}>
        {answered(index) ? <Glyph name="check" size={11} /> : <i>{passed(index) ? '–' : index + 1}</i>}{question.header || t('Question {n}', { n: index + 1 })}
      </button>)}
    </nav>}
    {parts.context && <QuestionContext key={step} text={parts.context} />}
    <div className="cf-question-body" ref={body}>
      {questions.slice(step, step + 1).map(question => {
        const key = keyOf(question), chosen = picked[key] || []
        const allowOther = question.other !== false || !question.options?.length
        const previewed = (question.options || []).filter(option => option.preview)
        const plain = previewed.length ? (question.options || []).filter(option => !option.preview) : question.options || []
        return <fieldset key={key} className="cf-ask" disabled={busy}>
          <legend>{parts.context && <span className="cf-eyebrow decision">{t('Your decision')}</span>}{question.header && questions.length < 2 && <span className="cf-tag">{question.header}</span>}<span className="cf-ask-text">{parts.question}</span>{question.multiSelect && <small>{t('Choose one or more')}</small>}</legend>
          {previewed.length > 0 && <div className="cf-previews" role={question.multiSelect ? 'group' : 'radiogroup'}>
            {previewed.map(option => <div key={option.label} className={`cf-preview${chosen.includes(option.label) ? ' on' : ''}`}>
              <iframe sandbox="" srcDoc={previewPage(option.preview || '')} title={option.label} tabIndex={-1} referrerPolicy="no-referrer" />
              <button type="button" role={question.multiSelect ? 'checkbox' : 'radio'} aria-checked={chosen.includes(option.label)} onClick={() => choose(question, option.label)}>
                <b>{withoutMark(option.label)}{recommended(option.label) && <em className="cf-recommended">{t('Recommended')}</em>}</b>{option.description && <small>{option.description}</small>}
              </button>
            </div>)}
          </div>}
          {/* What each option means stays in view: with descriptions the options are rows, not chips. */}
          <div className={`cf-chips${plain.some(option => option.description) ? ' rows' : ''}`} role={question.multiSelect ? 'group' : 'radiogroup'}>
            {plain.map(option => <button type="button" key={option.label} role={question.multiSelect ? 'checkbox' : 'radio'} aria-checked={chosen.includes(option.label)} className={`cf-chip${chosen.includes(option.label) ? ' on' : ''}`} onClick={() => choose(question, option.label)}>
              {question.multiSelect && <i className="cf-box">{chosen.includes(option.label) && <Glyph name="check" size={10} />}</i>}<span className="cf-chip-text"><span>{withoutMark(option.label)}{recommended(option.label) && <em className="cf-recommended">{t('Recommended')}</em>}</span>{option.description && <small>{option.description}</small>}</span>
            </button>)}
            {allowOther && question.options?.length ? <button type="button" role={question.multiSelect ? 'checkbox' : 'radio'} aria-checked={chosen.includes(OTHER)} className={`cf-chip cf-other${chosen.includes(OTHER) ? ' on' : ''}`} onClick={() => toggle(question, OTHER)}>{t('Other')}</button> : null}
          </div>
          {allowOther && (chosen.includes(OTHER) || !question.options?.length) && <input className="cf-own" type={question.secret ? 'password' : 'text'} autoFocus={!!question.options?.length} value={own[key] || ''} placeholder={t('Write your own answer…')} aria-label={t('Write your own answer…')}
            onChange={event => { const value = event.target.value; setOwn(current => ({ ...current, [key]: value })); if (!chosen.includes(OTHER)) toggle(question, OTHER) }} />}
          {takesFiles && (chosen.includes(OTHER) || !question.options?.length) && <div className="cf-own-files">
            {!!files[key]?.length && <div className="ac-attachments">
              {files[key].map(file => <div key={file.path} className={`ac-attachment${file.preview ? ' image' : ''}`} title={file.path}>
                {file.preview ? <img src={file.preview} alt={file.name} /> : <><Icon name="files" size={14} /><span>{file.name}</span></>}
                <button type="button" onClick={() => setFiles(all => ({ ...all, [key]: all[key].filter(item => item.path !== file.path) }))} title={t('Remove')} aria-label={t('Remove')}><Icon name="close" size={10} /></button>
              </div>)}
            </div>}
            <div className="cf-own-tools">
              <button type="button" className="cf-link" onClick={() => void pickFiles().then(addFiles).catch(reportError)}>{t('Choose a file')}</button>
              <button type="button" className="cf-link" onClick={() => void capture().catch(reportError)}>{t('Capture an area')}</button>
              <small>{t('or drag and paste it here')}</small>
            </div>
          </div>}
        </fieldset>
      })}
    </div>
    <footer>
      <button type="button" className="cf-btn" disabled={busy} onClick={() => void run(() => answer(permission.requestId, 'deny'))}>{questions.length > 1 ? t('Skip all') : t('Skip')}</button>
      {questions.length > 1 && <button type="button" className="cf-btn" disabled={busy} onClick={skipOne}>{t('Skip question')}</button>}
      {step > 0 && <button type="button" className="cf-btn" disabled={busy} onClick={() => setStep(step - 1)}>{t('Back')}</button>}
      {lastStep ? <button key="answer" type="submit" className="cf-btn primary" disabled={busy || !ready}>{busy ? t('Sending…') : t('Answer')}</button>
        : <button key="next" type="submit" className="cf-btn primary" disabled={busy || !answered(step)}>{t('Next')}</button>}
    </footer>
  </form>
}
