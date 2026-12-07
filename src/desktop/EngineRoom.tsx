import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { t } from '../i18n'
import type { WorkspaceEntity } from '../types'
import { api, reportError } from './client'
import './assets-screen.css'
import './engine-room.css'

// The Engine Room (Motor Odası) of a project: the rules and algorithms behind its games in plain
// Turkish (workspace/<card>/motor-odasi/motor.json), checked against the game's code on every
// visit by desktop/service/engine-room.mjs — examples run through the game's own answer checker,
// settings are read from its config modules, "kuralı bozma" comments and before-release switches
// are collected, and each rule's history comes from git. Nothing here costs AI tokens.

interface Game { title: string; short: string; color: string; emoji: string; lead?: string; shared?: string[] }
interface Example { tester: string; input: string; letter?: string; answers: string[]; voice?: boolean; expect: 'correct' | 'wrong'; note?: string; got?: string | null; spelling?: string | null; decided?: string | null; ok: boolean | null; error?: string }
interface Rule { step?: string; title: string; text: string; where?: string; examples: Example[] }
interface Commit { hash: string; date: string; subject: string; body: string }
interface FileState { file: string; state: 'same' | 'changed' | 'missing' | 'unstamped' }
interface Section { id: string; game: string; tab: 'rules' | 'platform'; emoji: string; title: string; lead: string; rules: Rule[]; files: FileState[]; stale: boolean; changedSince: Commit[]; uncommitted: string[]; history: Commit[] }
interface Setting { id: string; game: string; title: string; file: string; export: string; note?: string; columns?: Record<string, string> | string[]; labels?: Record<string, string>; value: unknown; error?: string }
interface RedLine { file: string; line: number; game: string; kind: 'keep' | 'removed' | 'fixed'; text: string; title: string | null; plain: string | null }
interface Flag { file: string; line: number; name: string; value: string; want: string; ready: boolean; text: string }
interface Finding { game: string; title: string; text: string; file?: string; line?: number }
interface Room {
  available: boolean; written?: string | null; basedOn?: string | null; head?: string | null; root?: string
  games: Record<string, Game>; sections: Section[]; settings: Setting[]; redLines: RedLine[]; releaseFlags: Flag[]; findings: Finding[]
  testers: Record<string, { title: string; game: string | null; letterRule: boolean; error: string | null }>
}
interface Step { id: string; state: 'hit' | 'miss' | 'blocked' | 'skip' | 'stop' | 'unknown'; answer?: string | null; letter?: string; allowance?: number | null; known?: boolean }
interface TryResult { result: 'correct' | 'wrong' | null; spelling: string | null; normalized: string; steps: Step[] }
interface Question { id: string; letter: string | null; length: number | null; question: string; answers: string[]; specialContains: boolean }

type Tab = 'rules' | 'try' | 'settings' | 'history'
const TABS: { id: Tab; emoji: string; label: string }[] = [
  { id: 'rules', emoji: '\u{1F4DC}', label: 'Rules' },
  { id: 'try', emoji: '\u{1F9EA}', label: 'Answer tester' },
  { id: 'settings', emoji: '\u{1F39B}\u{FE0F}', label: 'Settings and red lines' },
  { id: 'history', emoji: '\u{1F570}\u{FE0F}', label: 'Why is it so?' },
]
const FALLBACK: Game = { title: '', short: '··', color: '#FF8A3D', emoji: '⚙️' }
const GREEN = '#22c55e', RED = '#f43f5e', AMBER = '#f5b400', BLUE = '#3b82f6'
const projectUrl = (entity: WorkspaceEntity, rest = '') => `/projects/${encodeURIComponent(entity.id)}/engine${rest}`
const winPath = (root: string, rel: string) => `${root.replace(/[\\/]+$/, '')}\\${rel.replace(/\//g, '\\')}`

function Markdown({ text }: { text: string }) {
  return <div className="er-md"><ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a> }}>{text}</ReactMarkdown></div>
}
function Lamp({ color }: { color: string }) { return <i className="as-lamp" style={{ '--c': color } as CSSProperties} aria-hidden="true" /> }
function Swatch({ game }: { game: Game }) { return <span className="as-sw" style={{ '--c': game.color } as CSSProperties}>{game.short}</span> }

export default function EngineRoom({ entity }: { entity: WorkspaceEntity }) {
  const [room, setRoom] = useState<Room | null>(null)
  const [error, setError] = useState('')
  const [page, setPage] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('rules')
  const [preset, setPreset] = useState<Example | null>(null)
  const fetchRoom = useCallback(() => api<Room>(projectUrl(entity)), [entity])
  useEffect(() => {
    let live = true
    fetchRoom().then(value => { if (live) setRoom({ ...value, root: entity.project?.path }) }).catch(value => { if (live) setError(value instanceof Error ? value.message : String(value)) })
    return () => { live = false }
  }, [fetchRoom, entity.project?.path])
  const reload = useCallback((value?: Room) => value ? setRoom({ ...value, root: entity.project?.path }) : fetchRoom().then(next => setRoom({ ...next, root: entity.project?.path })).catch(reportError), [fetchRoom, entity.project?.path])
  const openTester = useCallback((example: Example) => { setPreset(example); setTab('try') }, [])
  const openPage = (id: string | null) => { setPage(id); setTab('rules'); setPreset(null) }

  if (error) return <div className="assets-screen engine-room"><p className="as-note bad" role="alert">{error}</p></div>
  if (!room) return <div className="assets-screen engine-room"><p className="as-note">{t('Reading the rules and checking them against the code…')}</p></div>
  if (!room.available) return <div className="assets-screen engine-room"><div className="as-catalog"><Hero /><p className="as-note">{t('This project has no Engine Room yet. Ask an agent to write workspace/{folder}/motor-odasi/motor.json from the game code; the page then checks it against the code by itself.', { folder: entity.folder })}</p></div></div>

  const gameOf = (id: string) => room.games[id] || { ...FALLBACK, title: id }
  // A shared group (answer checking for Harf Çemberi + Bul Bakalım) shows on each member's page.
  const inPage = (id: string, target: string) => id === target || !!room.games[id]?.shared?.includes(target)
  const flagGame = (flag: Flag) => /^src\/games\/([^/]+)\//.exec(flag.file)?.[1] || 'platform'
  const pages = Object.keys(room.games).filter(id => !room.games[id].shared)

  if (page && room.games[page]) {
    const game = gameOf(page)
    const pick = (id: string) => inPage(id, page)
    const testerIds = Object.keys(room.testers).filter(id => pick(room.testers[id].game || id))
    const flags = room.releaseFlags.filter(flag => flagGame(flag) === page)
    const tabs = TABS.filter(item => item.id !== 'try' || testerIds.length > 0)
    const sections = room.sections.filter(section => pick(section.game))
    return <div className="assets-screen engine-room" aria-label={t('Engine Room')} style={{ '--c': game.color } as CSSProperties}>
      <div className="as-catalog">
        <div className="as-crumbs">
          <button type="button" className="as-back" onClick={() => openPage(null)} aria-label={t('Back')} title={t('Back')}>←</button>
          <button type="button" className="as-crumb" onClick={() => openPage(null)}>⚙️ {t('Engine Room')}</button><span aria-hidden="true">/</span>
          <span className="as-crumb" aria-current="page">{game.emoji} {game.title}</span>
        </div>
        <div className="as-hero">
          <h1 className="as-h1"><span className="as-h1-icon" style={{ '--c': game.color } as CSSProperties} aria-hidden="true">{game.emoji}</span>{game.title}</h1>
          {game.lead && <p className="as-lead">{game.lead}</p>}
        </div>
        <div className="as-bar">
          <div className="as-seg" role="tablist" aria-label={t('View')}>
            {tabs.map(item => <button key={item.id} type="button" role="tab" aria-pressed={tab === item.id} aria-selected={tab === item.id} onClick={() => { setTab(item.id); if (item.id !== 'try') setPreset(null) }}><span aria-hidden="true">{item.emoji}</span>{t(item.label)}{item.id === 'settings' && flags.some(flag => !flag.ready) && <Lamp color={RED} />}</button>)}
          </div>
        </div>
        {tab === 'rules' && <SectionsView key={page} sections={sections} page={page} gameOf={gameOf} room={room} entity={entity} reload={reload} openTester={openTester} />}
        {tab === 'try' && <Tester key={preset ? `${preset.tester}-${preset.input}-${preset.answers.join()}` : `free-${page}`} room={room} entity={entity} preset={preset} gameOf={gameOf} testerIds={preset && !testerIds.includes(preset.tester) ? [...testerIds, preset.tester] : testerIds} />}
        {tab === 'settings' && <SettingsView room={room} gameOf={gameOf} pick={pick} flags={flags} />}
        {tab === 'history' && <HistoryView room={room} gameOf={gameOf} pick={pick} />}
        <Foot room={room} />
      </div>
    </div>
  }

  const examples = room.sections.flatMap(section => section.rules.flatMap(rule => rule.examples))
  const verified = examples.filter(example => example.ok === true).length
  const broken = examples.filter(example => example.ok === false).length
  const stale = room.sections.filter(section => section.stale)
  const openFlags = room.releaseFlags.filter(flag => !flag.ready)
  const ruleCount = room.sections.reduce((sum, section) => sum + section.rules.length, 0)
  return <div className="assets-screen engine-room" aria-label={t('Engine Room')}>
    <div className="as-catalog">
      <Hero />
      <div className="as-lamp-stats">
        <div className="as-lamp-stat"><Lamp color={BLUE} /><div><b>{ruleCount}</b><span>{t('rules in {count} sections', { count: room.sections.length })}</span></div></div>
        <div className="as-lamp-stat"><Lamp color={broken ? RED : GREEN} /><div><b>{verified}/{examples.length}</b><span>{broken ? t('{count} examples no longer hold', { count: broken }) : t('examples checked with the game code')}</span></div></div>
        <div className="as-lamp-stat"><Lamp color={stale.length ? AMBER : GREEN} /><div><b>{stale.length}</b><span>{stale.length ? t('sections may be out of date') : t('sections up to date with the code')}</span></div></div>
        <div className="as-lamp-stat"><Lamp color={openFlags.length ? RED : GREEN} /><div><b>{openFlags.length}</b><span>{openFlags.length ? t('test switches still on (before release)') : t('test switches off')}</span></div></div>
      </div>
      {openFlags.length > 0 && <button type="button" className="er-alert" onClick={() => { openPage(flagGame(openFlags[0])); setTab('settings') }}>
        <Lamp color={RED} /><span><b>{t('Before release')}:</b> {openFlags.map(flag => `${flag.name} = ${flag.value}`).join(', ')} — {t('must be changed before release.')}</span><span className="er-alert-go">{t('Show')} →</span>
      </button>}
      <div className="er-tiles">{pages.map(id => {
        const game = gameOf(id)
        const own = room.sections.filter(section => inPage(section.game, id))
        const ownExamples = own.flatMap(section => section.rules.flatMap(rule => rule.examples))
        const lines = room.redLines.filter(item => inPage(item.game, id)).length
        const notes = room.findings.filter(item => inPage(item.game, id)).length
        const staleCount = own.filter(section => section.stale).length
        const flagsOpen = room.releaseFlags.filter(flag => !flag.ready && flagGame(flag) === id).length
        const failing = ownExamples.filter(example => example.ok === false).length
        return <button key={id} type="button" className="er-tile" style={{ '--c': game.color } as CSSProperties} onClick={() => openPage(id)}>
          <span className="er-tile-icon" aria-hidden="true">{game.emoji}</span>
          <span className="er-tile-body">
            <b>{game.title}</b>
            {game.lead && <span className="er-tile-lead">{game.lead}</span>}
            <span className="er-tile-stats">
              <span>📜 {t('{count} rules', { count: own.reduce((sum, section) => sum + section.rules.length, 0) })}</span>
              {ownExamples.length > 0 && <span className={failing ? 'bad' : ''}>✅ {t('{ok}/{total} examples', { ok: ownExamples.length - failing, total: ownExamples.length })}</span>}
              {lines > 0 && <span>🚧 {t('{count} red lines', { count: lines })}</span>}
              {notes > 0 && <span>🔍 {t('{count} worth a look', { count: notes })}</span>}
              {staleCount > 0 && <span className="warn">⚠️ {t('{count} out of date', { count: staleCount })}</span>}
              {flagsOpen > 0 && <span className="bad">🚦 {t('{count} switches on', { count: flagsOpen })}</span>}
            </span>
          </span>
          <span className="er-tile-go" aria-hidden="true">→</span>
        </button>
      })}</div>
      <Foot room={room} />
    </div>
  </div>
}

function Foot({ room }: { room: Room }) {
  return <p className="as-foot">{t('Written {date} against commit {commit}. Checked now against {head}. The explanations are written by hand; numbers, examples, warnings and history come from the code on every visit.', { date: room.written || '—', commit: room.basedOn || '—', head: room.head || '—' })}</p>
}

function Hero() {
  return <div className="as-hero">
    <h1 className="as-h1"><span className="as-h1-icon" style={{ '--c': '#FF8A3D' } as CSSProperties} aria-hidden="true">⚙️</span>{t('Engine Room')}</h1>
    <p className="as-lead">{t('The rules and algorithms that run behind the games, in plain words. Pick a game to see its rules, try answers, read its settings and red lines. Every visit checks the page against the game code.')}</p>
  </div>
}

// ── Rules ──

/** A game's sections, one open at a time: the game's own first, then the ones it shares. */
function SectionsView({ sections, page, gameOf, room, entity, reload, openTester }: { sections: Section[]; page: string; gameOf: (id: string) => Game; room: Room; entity: WorkspaceEntity; reload: (value?: Room) => unknown; openTester: (example: Example) => void }) {
  const ordered = [...sections.filter(section => section.game === page), ...sections.filter(section => section.game !== page)]
  const [open, setOpen] = useState<string | null>(ordered[0]?.id ?? null)
  if (!ordered.length) return <p className="as-note">{t('Nothing here yet.')}</p>
  let lastGroup = ''
  return <div className="er-accordion">{ordered.map(section => {
    const group = section.game === page ? '' : section.game
    const heading = group && group !== lastGroup ? <h2 key={`h-${group}`} className="er-group-title"><Swatch game={gameOf(group)} />{gameOf(group).title}</h2> : null
    lastGroup = group
    return <div key={section.id}>{heading}<SectionCard section={section} color={gameOf(page).color} room={room} entity={entity} reload={reload} openTester={openTester} open={open === section.id} onToggle={() => setOpen(value => value === section.id ? null : section.id)} /></div>
  })}</div>
}

function SectionCard({ section, color, room, entity, reload, openTester, open, onToggle }: { section: Section; color: string; room: Room; entity: WorkspaceEntity; reload: (value?: Room) => unknown; openTester: (example: Example) => void; open: boolean; onToggle: () => void }) {
  const [why, setWhy] = useState(false)
  const [busy, setBusy] = useState(false)
  const stamp = () => { setBusy(true); api<Room>(projectUrl(entity, '/stamp'), { section: section.id }).then(value => reload(value)).catch(reportError).finally(() => setBusy(false)) }
  const examples = section.rules.flatMap(rule => rule.examples)
  return <article className={`er-section${section.stale ? ' stale' : ''}${open ? ' open' : ''}`} style={{ '--c': color } as CSSProperties} id={`er-${section.id}`}>
    <button type="button" className="er-section-head" aria-expanded={open} onClick={onToggle}>
      <span className="er-section-icon" aria-hidden="true">{section.emoji}</span>
      <span className="er-section-title"><h3>{section.title}</h3>
        <small>{t('{count} rules', { count: section.rules.length })}{examples.length > 0 ? ` · ${t('{ok}/{total} examples', { ok: examples.filter(example => example.ok === true).length, total: examples.length })}` : ''}</small>
      </span>
      {section.stale && <span className="er-badge amber" title={t('The code this section describes changed after it was written')}>{t('Code changed')}</span>}
      <span className="er-chevron" aria-hidden="true">{open ? '▾' : '▸'}</span>
    </button>
    {open && <>
    {section.stale && <div className="er-stale">
      <p>{t('These files changed after this section was written. Read the section again and compare:')}</p>
      <ul>{section.files.filter(file => file.state !== 'same').map(file => <li key={file.file}><code>{file.file}</code> {file.state === 'missing' ? t('(file removed)') : section.uncommitted.includes(file.file) ? t('(uncommitted change)') : ''}</li>)}</ul>
      {section.changedSince.length > 0 && <ul className="er-commits">{section.changedSince.map(commit => <li key={commit.hash}><code>{commit.hash}</code> {commit.date} · {commit.subject}</li>)}</ul>}
      <button type="button" className="as-chip" disabled={busy} onClick={stamp}>{busy ? t('Saving…') : t('I checked it, still true')}</button>
    </div>}
    <Markdown text={section.lead} />
    <div className="er-rules">
      {section.rules.map((rule, index) => <div key={index} className="er-rule">
        <div className="er-rule-head"><b>{rule.title}</b>{rule.where && <span className="er-where">{rule.where}</span>}</div>
        <Markdown text={rule.text} />
        {rule.examples.length > 0 && <div className="er-examples">{rule.examples.map((example, at) => <ExampleChip key={at} example={example} onOpen={() => openTester(example)} />)}</div>}
      </div>)}
    </div>
    <footer className="er-section-foot">
      <span className="er-sources">{section.files.map(file => <button key={file.file} type="button" className="er-file" title={t('Show in Explorer')} onClick={() => room.root && api('/reveal', { path: winPath(room.root, file.file) }).catch(reportError)}>{file.file.split('/').pop()}</button>)}</span>
      {section.history.length > 0 && <button type="button" className="er-why" aria-expanded={why} onClick={() => setWhy(value => !value)}>{t('Why is it so? ({count} changes)', { count: section.history.length })}</button>}
    </footer>
    {why && <Commits commits={section.history} />}
    </>}
  </article>
}

function ExampleChip({ example, onOpen }: { example: Example; onOpen: () => void }) {
  const accepted = example.got === 'correct'
  const status = example.ok === true ? t('Checked with the game code just now') : example.ok === false ? t('No longer holds: the game now says {result}', { result: example.got === 'correct' ? t('correct') : t('wrong') }) : example.error || ''
  return <button type="button" className={`er-example ${accepted ? 'yes' : 'no'}${example.ok === false ? ' broken' : ''}`} title={`${status}\n${t('Click to try it in the answer tester')}`} onClick={onOpen}>
    <span className="er-example-mark" aria-hidden="true">{example.ok === false ? '⚠️' : accepted ? '✅' : '❌'}</span>
    <span className="er-example-text"><b>{example.input}</b>{example.voice && <span className="er-voice" title={t('Spoken answer')}>🎙️</span>}<span className="er-arrow">→</span>{example.answers.join(' / ')}{example.letter && <span className="er-letter">{example.letter}</span>}</span>
    {example.note && <span className="er-example-note">{example.note}</span>}
  </button>
}

function Commits({ commits }: { commits: Commit[] }) {
  return <ol className="er-history">{commits.map(commit => <li key={commit.hash}>
    <div><code>{commit.hash}</code><time>{commit.date}</time><b>{commit.subject}</b></div>
    {commit.body && <pre>{commit.body}</pre>}
  </li>)}</ol>
}

// ── Answer tester ──

const STEP_LABELS: Record<string, string> = {
  empty: 'Empty answer', contains: 'Letter appears in the answer', freeLetter: 'Starts with the letter (any word)', startLetter: 'Starts with the letter',
  exact: '1 · Exact match', narrow: '2 · Narrow vowel between consonants', verb: '3 · Verb pattern (-mak → -ma)', typo: '4 · Typo allowance',
  voiceOnly: '5–6 · Spoken answers only', phonetic: '5 · Sound-alike (spoken)', voiceEdit: '6 · Small hearing difference (spoken)',
}
const STATE_MARK: Record<Step['state'], string> = { hit: '✅', miss: '·', blocked: '🛡️', skip: '⏭️', stop: '⛔', unknown: '?' }

function stepNote(step: Step) {
  if (step.state === 'blocked') return t('Close to “{answer}”, but the written word is a real word (shield), so it is not corrected.', { answer: step.answer || '' })
  if (step.id === 'typo' && step.state === 'skip') return t('Skipped: the answer does not start with the letter.')
  if (step.id === 'typo' && typeof step.allowance === 'number') return step.allowance ? t('Allowed for this length: {value} point(s).', { value: String(step.allowance).replace('.', ',') }) : t('No allowance for words of 4 letters or fewer.')
  if (step.id === 'voiceOnly') return t('Steps 5 and 6 only run for spoken answers.')
  if (step.state === 'hit' && step.answer) return t('Matched “{answer}”.', { answer: step.answer })
  return ''
}

function Tester({ room, entity, preset, gameOf, testerIds }: { room: Room; entity: WorkspaceEntity; preset: Example | null; gameOf: (id: string) => Game; testerIds: string[] }) {
  const [tester, setTester] = useState(preset?.tester || testerIds[0] || '')
  const [letter, setLetter] = useState(preset?.letter || '')
  const [answers, setAnswers] = useState((preset?.answers || []).join(', '))
  const [question, setQuestion] = useState('')
  const [input, setInput] = useState(preset?.input || '')
  const [voice, setVoice] = useState(!!preset?.voice)
  const [result, setResult] = useState<TryResult | null>(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<{ questions: Question[]; total: number; pool?: number } | null>(null)
  const info = room.testers[tester]
  const list = useMemo(() => answers.split(',').map(item => item.trim()).filter(Boolean), [answers])
  const seq = useRef(0)

  useEffect(() => {
    if (!tester || !input.trim() || !list.length && !(info?.letterRule && letter)) return
    const id = ++seq.current
    const timer = window.setTimeout(() => {
      api<TryResult>(projectUrl(entity, '/try'), { tester, input, voice, question: { letter: info?.letterRule ? letter : undefined, answers: list } })
        .then(value => { if (id === seq.current) { setResult(value); setError('') } })
        .catch(value => { if (id === seq.current) setError(value instanceof Error ? value.message : String(value)) })
    }, 220)
    return () => window.clearTimeout(timer)
  }, [tester, input, voice, letter, list, info?.letterRule, entity])

  useEffect(() => {
    if (!tester) return
    let live = true
    const timer = window.setTimeout(() => {
      api<{ questions: Question[]; total: number; pool?: number }>(projectUrl(entity, `/questions?tester=${encodeURIComponent(tester)}&q=${encodeURIComponent(query)}`)).then(value => { if (live) setFound(value) }).catch(() => { if (live) setFound(null) })
    }, 250)
    return () => { live = false; window.clearTimeout(timer) }
  }, [tester, query, entity])

  const choose = (item: Question) => { setLetter(item.letter || ''); setAnswers(item.answers.join(', ')); setQuestion(item.question) }
  const ready = input.trim() && (list.length || (info?.letterRule && letter))
  const shown = ready ? result : null
  return <div className="er-tester">
    <p className="as-lead">{t('Pick a question (or type the accepted answers yourself), then type an answer. The result comes from the game\'s own code; the steps show which rule decided.')}</p>
    <div className="er-tester-grid">
      <div className="er-panel">
        {testerIds.length > 1 && <div className="as-seg">{testerIds.map(id => <button key={id} type="button" aria-pressed={tester === id} onClick={() => { setTester(id); setResult(null); setQuery(''); setLetter(''); setAnswers(''); setQuestion('') }}><Lamp color={gameOf(room.testers[id].game || id).color} />{room.testers[id].title}</button>)}</div>}
        {info?.error && <p className="as-note bad">{info.error}</p>}
        <label className="as-search er-search"><span aria-hidden="true">🔎</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder={info?.letterRule ? t('A letter (H) or a word from a question') : t('A word from a question or answer')} aria-label={t('Search questions')} /></label>
        {found && <p className="as-muted">{t('{shown} of {total} questions (pool: {pool})', { shown: found.questions.length, total: found.total, pool: found.pool ?? found.total })}</p>}
        <ul className="er-questions">{found?.questions.map(item => <li key={`${item.id}-${item.question}`}><button type="button" aria-pressed={question === item.question} onClick={() => choose(item)}>
          {item.letter && <span className="er-letter">{item.letter}</span>}{item.length && <span className="er-letter">{item.length}</span>}<span className="er-q">{item.question}</span><b>{item.answers.join(' / ')}</b>
        </button></li>)}</ul>
      </div>
      <div className="er-panel">
        {question && <p className="er-question-text">“{question}”</p>}
        <div className="er-fields">
          {info?.letterRule && <label className="er-field small"><span>{t('Letter')}</span><input value={letter} maxLength={2} onChange={event => setLetter(event.target.value.toLocaleUpperCase('tr'))} /></label>}
          <label className="er-field"><span>{t('Accepted answers (comma-separated)')}</span><input value={answers} onChange={event => setAnswers(event.target.value)} /></label>
        </div>
        <label className="er-field big"><span>{t('Player\'s answer')}</span><input value={input} autoFocus onChange={event => setInput(event.target.value)} placeholder={t('Type as a child would…')} /></label>
        <div className="as-seg">
          <button type="button" aria-pressed={!voice} onClick={() => setVoice(false)}>⌨️ {t('Typed')}</button>
          <button type="button" aria-pressed={voice} onClick={() => setVoice(true)}>🎙️ {t('Spoken (as heard)')}</button>
        </div>
        {error && <p className="as-note bad">{error}</p>}
        {shown && <div className={`er-verdict ${shown.result === 'correct' ? 'yes' : 'no'}`}>
          <div className="er-verdict-head"><span aria-hidden="true">{shown.result === 'correct' ? '✅' : '❌'}</span><b>{shown.result === 'correct' ? t('Accepted') : shown.result === null ? t('Ignored (empty)') : t('Not accepted')}</b></div>
          {shown.spelling && <p>{t('The game shows: “You wrote: {given} / Correct spelling: {spelling}”', { given: input, spelling: shown.spelling })}</p>}
          <p className="as-muted">{t('Cleaned form compared: {value}', { value: shown.normalized || '—' })}</p>
          <ol className="er-steps">{shown.steps.map((step, index) => <li key={index} className={`er-step ${step.state}`}>
            <span className="er-step-mark" aria-hidden="true">{STATE_MARK[step.state]}</span>
            <span><b>{t(STEP_LABELS[step.id] || step.id)}{step.id === 'startLetter' && step.letter ? ` (${step.letter})` : ''}</b>{stepNote(step) && <small>{stepNote(step)}</small>}</span>
          </li>)}</ol>
        </div>}
        {!shown && !error && <p className="as-note">{t('Type an answer to see what the game decides.')}</p>}
      </div>
    </div>
  </div>
}

// ── Settings, warnings, release switches ──

const fmt = (value: unknown): string => typeof value === 'number' ? value.toLocaleString('tr-TR', { maximumFractionDigits: 3 }) : typeof value === 'boolean' ? (value ? t('yes') : t('no')) : value === null || value === undefined ? '—' : typeof value === 'object' ? ((value as { __fn?: unknown }).__fn ? t('(calculation)') : JSON.stringify(value)) : String(value)
const isPlain = (value: unknown) => value === null || typeof value !== 'object' || !!(value as { __fn?: unknown }).__fn
const RED_KINDS: Record<RedLine['kind'], string> = { keep: 'Do not break', removed: 'Do not add back', fixed: 'Never change' }
const HIDDEN_KEYS = new Set(['id', 'color', 'imageKey', 'description', 'shortName'])

function ValueView({ setting }: { setting: Setting }) {
  const { value, labels = {} } = setting
  const label = (key: string) => labels[key] || key
  if (isPlain(value)) return <b className="er-big">{fmt(value)}</b>
  if (Array.isArray(value)) {
    if (value.every(isPlain)) return <div className="er-chips">{value.map((item, index) => <span key={index}>{fmt(item)}</span>)}</div>
    if (value.every(Array.isArray)) {
      const heads = Array.isArray(setting.columns) ? setting.columns : (value[0] as unknown[]).map((_, index) => `#${index + 1}`)
      return <Table heads={heads} rows={(value as unknown[][]).map(row => row.map(fmt))} />
    }
    const rows = value as Record<string, unknown>[]
    const keys = setting.columns && !Array.isArray(setting.columns) ? Object.keys(setting.columns) : [...new Set(rows.flatMap(row => Object.keys(row)))].filter(key => !HIDDEN_KEYS.has(key))
    const heads = keys.map(key => setting.columns && !Array.isArray(setting.columns) ? setting.columns[key] : label(key))
    return <Table heads={heads} rows={rows.map(row => keys.map(key => fmt(row[key])))} />
  }
  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.every(([, item]) => isPlain(item))) return <Table heads={[]} rows={entries.map(([key, item]) => [label(key), fmt(item)])} pairs />
  const keys = setting.columns && !Array.isArray(setting.columns) ? Object.keys(setting.columns) : [...new Set(entries.flatMap(([, item]) => Object.keys(item as object)))].filter(key => !HIDDEN_KEYS.has(key))
  const heads = ['', ...keys.map(key => setting.columns && !Array.isArray(setting.columns) ? setting.columns[key] : label(key))]
  return <Table heads={heads} rows={entries.map(([key, item]) => [label(key), ...keys.map(column => fmt((item as Record<string, unknown>)[column]))])} />
}

function Table({ heads, rows, pairs }: { heads: string[]; rows: string[][]; pairs?: boolean }) {
  return <div className="er-table-wrap"><table className={`er-table${pairs ? ' pairs' : ''}`}>
    {heads.length > 0 && <thead><tr>{heads.map((head, index) => <th key={index}>{head}</th>)}</tr></thead>}
    <tbody>{rows.map((row, index) => <tr key={index}>{row.map((cell, at) => <td key={at}>{cell}</td>)}</tr>)}</tbody>
  </table></div>
}

function Group({ title, emoji, count, children, lead }: { title: string; emoji: string; count: number; children: ReactNode; lead?: string }) {
  return <section className="as-sec"><h2><span aria-hidden="true">{emoji}</span>{title}<em>{count}</em></h2>{lead && <p className="as-muted">{lead}</p>}{children}</section>
}

function SettingsView({ room, gameOf, pick, flags }: { room: Room; gameOf: (id: string) => Game; pick: (id: string) => boolean; flags: Flag[] }) {
  const findings = room.findings.filter(item => pick(item.game))
  const lines = room.redLines.filter(item => pick(item.game))
  const settings = room.settings.filter(item => pick(item.game))
  const reveal = (rel: string) => room.root && api('/reveal', { path: winPath(room.root, rel) }).catch(reportError)
  const where = (file?: string, line?: number) => file ? <button type="button" className="er-file" title={t('Show in Explorer')} onClick={() => reveal(file)}>{file}{line ? `:${line}` : ''}</button> : null
  return <>
    {flags.length > 0 && <Group title={t('Before release')} emoji="🚦" count={flags.length} lead={t('Switches whose comment says to change them before release. Read from the code just now.')}>
      <div className="er-cards">{flags.map(flag => <div key={`${flag.file}-${flag.name}`} className={`er-card ${flag.ready ? 'ok' : 'bad'}`}>
        <div className="er-card-head"><Lamp color={flag.ready ? GREEN : RED} /><code>{flag.name} = {flag.value}</code></div>
        <p>{flag.ready ? t('Ready for release.') : t('Must be {want} before release.', { want: flag.want })}</p>
        <details><summary>{t('Comment in the code')}</summary><pre>{flag.text}</pre></details>
        {where(flag.file, flag.line)}
      </div>)}</div>
    </Group>}
    {findings.length > 0 && <Group title={t('Worth a look')} emoji="🔍" count={findings.length} lead={t('Things noticed while writing this page: unused settings, mismatches with comments, likely bugs. Not changed in the game.')}>
      <div className="er-cards">{findings.map((item, index) => <div key={index} className="er-card" style={{ '--c': gameOf(item.game).color } as CSSProperties}>
        <div className="er-card-head"><Swatch game={gameOf(item.game)} /><b>{item.title}</b></div>
        <p>{item.text}</p>
        {where(item.file, item.line)}
      </div>)}</div>
    </Group>}
    <Group title={t('Red lines')} emoji="🚧" count={lines.length} lead={t('Every “kuralı bozma”, “geri ekleme” and “asla değiştirme” warning in the code, found on each visit. New ones appear here by themselves.')}>
      <div className="er-cards">{lines.map(item => <div key={`${item.file}:${item.line}`} className="er-card red" style={{ '--c': gameOf(item.game).color } as CSSProperties}>
        <div className="er-card-head">{room.games[item.game] ? <Swatch game={gameOf(item.game)} /> : <span className="er-where">{item.game}</span>}<b>{item.title || item.text.split('\n')[0].replace(/[─—-]{2,}/g, '').trim().slice(0, 90)}</b><span className={`er-kind ${item.kind}`}>{t(RED_KINDS[item.kind] || RED_KINDS.keep)}</span></div>
        {item.plain ? <p>{item.plain}</p> : <p className="as-muted">{t('No plain explanation yet; the comment below is the original.')}</p>}
        <details open={!item.plain}><summary>{t('Comment in the code')}</summary><pre>{item.text}</pre></details>
        {where(item.file, item.line)}
      </div>)}</div>
    </Group>
    {[...new Set(settings.map(item => item.game))].map(id => <Group key={id} title={`${gameOf(id).title} · ${t('Settings')}`} emoji={gameOf(id).emoji} count={settings.filter(item => item.game === id).length} lead={t('Read from the code just now; change them in the game, not here.')}>
      <div className="er-settings">{settings.filter(item => item.game === id).map(item => <div key={item.id} className="er-setting">
        <div className="er-card-head"><b>{item.title}</b><code className="er-export">{item.export}</code></div>
        {item.error ? <p className="as-note bad">{item.error}</p> : <ValueView setting={item} />}
        {item.note && <p className="as-muted">{item.note}</p>}
      </div>)}</div>
    </Group>)}
  </>
}

// ── History ──

function HistoryView({ room, gameOf, pick }: { room: Room; gameOf: (id: string) => Game; pick: (id: string) => boolean }) {
  const merged = useMemo(() => {
    const byHash = new Map<string, Commit & { sections: Section[] }>()
    for (const section of room.sections.filter(item => pick(item.game))) for (const commit of section.history) {
      const entry = byHash.get(commit.hash) || { ...commit, sections: [] }
      entry.sections.push(section); byHash.set(commit.hash, entry)
    }
    return [...byHash.values()].sort((a, b) => b.date.localeCompare(a.date))
  }, [room.sections, pick])
  if (!merged.length) return <p className="as-note">{t('No git history for these files.')}</p>
  return <>
    <p className="as-lead">{t('The changes that shaped these rules, newest first, with the reasons written in each commit.')}</p>
    <ol className="er-history big">{merged.map(commit => <li key={commit.hash}>
      <div><code>{commit.hash}</code><time>{commit.date}</time><b>{commit.subject}</b></div>
      <div className="er-touched">{commit.sections.map(section => <a key={section.id} href={`#er-${section.id}`} className="er-where" style={{ '--c': gameOf(section.game).color } as CSSProperties} onClick={event => event.preventDefault()}>{section.emoji} {section.title}</a>)}</div>
      {commit.body && <pre>{commit.body}</pre>}
    </li>)}</ol>
  </>
}
