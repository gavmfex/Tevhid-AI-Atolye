import { createContext, useContext, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { api, onServiceEvent, queueDraft, reportError, selectChat, useDesktop } from './client'
import type { ChatGoal, ChatSession, MadeMockup } from './types'
import { AgentLogo, Icon } from './Icons'
import { MessageQueue, PlanCard, QuestionCard, type Answer, type QueueAction, type QueueItem } from './ChatFlow'
import { beyinShown, isNotice, noticeTurnRunning } from './beyinNotice'
import AgentComposer, { type ComposerSettings, type Limits, type McpServer, type ModelOption, type SlashCommand } from './AgentComposer'
import { t } from '../i18n'
import { remarkAppEmoji } from './appEmoji'
import AppEmoji from './EmojiIcon'
import { base, describeTool, requestLabel } from './toolText'
import { openMockups } from './MockupShelf'
import { relativeTime } from './chatChoices'
import ChatRewind from './ChatRewind'
import ChatFind from './ChatFind'
import { ChatPendingQuestions } from './PendingQuestions'
import { JUMP_EVENT, takeJump } from './pendingQuestionsStore'
import { cycleChatView, useChatView, type ChatView } from './chatView'
import { changesOf, turnsOf, type DiffComment, type Patch, type Turn } from './chatChanges'
import { ChatSend, chatUrlTransform, copyText, imagePath, nativeFilePath, openInEditor, PathContext, pathStore, type Resolved } from './chatPaths'
import ReviewCard from './ReviewCard'
import { PathCode, PathLink, PathMenu } from './PathLinks'
import ChatDiff from './ChatDiff'
import ChatFile from './ChatFile'
import ChatTasks, { type ChatTask } from './ChatTasks'
import ChatTodos, { type Todo } from './ChatTodos'
import ChatWeb from './ChatWeb'
import ChatBrowser, { BrowserApprovals, useChatBrowser } from './ChatBrowser'
import ChatSide from './ChatSide'
import ChatImage from './ChatImage'
import RevisionCard from './RevisionCard'
import { splitRevisions } from './revisionText'
import { keepPathSlashes, remarkChatPaths } from './remarkChatPaths'
import { remarkLinkAnchors } from './remarkLinkAnchors'
import './chat-result.css'
import { completedResultIds, finalResultIndex, rehypeResultSections, resultDensity, resultTheme, type ChatResultTheme, type ChatResultDensity } from './chatResult'
import './agent-chat.css'
import './chat-controls.css'
import './chat-panes.css'

// Icons for the "Hızlı" prompts by title slug; a prompt the user adds gets the bolt.
const quickIcons: Record<string, string> = { 'devam-et': 'play', 'durum-ozeti': 'list', 'plan-cikar': 'tree', 'kontrol-et': 'search', 'kaydet-ve-gonder': 'push', 'gorev-ekle': 'pin', 'derle-ve-yeniden-baslat': 'refresh' }

// Visual Claude Code chat: messages instead of a terminal. The service runs the CLI headless
// and pushes `gui-message` / `gui-state` events; this view renders them and sends input back.

type Block = { type: 'text'; text: string } | { type: 'thinking'; text: string } | { type: 'image'; path: string } | { type: 'tool'; id: string; name: string; input: Record<string, unknown> | null; result?: string; isError?: boolean; done?: boolean; patch?: Patch; images?: string[] }
type Permission = { requestId: string; toolName: string; input: Record<string, unknown>; description: string; status: 'pending' | 'allowed' | 'always' | 'denied' | 'expired' | 'answered' | 'revise'; canRemember: boolean; answers?: Record<string, string[]>; feedback?: string; answeredBy?: string }
type Message = { id: string; at: string; role: 'user' | 'assistant' | 'permission' | 'error'; text?: string; blocks?: Block[]; seconds?: number | null; permission?: Permission; steered?: boolean; uuid?: string; notice?: boolean; startsTurn?: boolean }
type Status = { working: boolean; turnStarted: number | null; modelName: string | null; settings: ComposerSettings; context: { used: number; window: number } | null; mcp: McpServer[] | null; activeMode: string | null; queue: QueueItem[]; paused: boolean; canSteer: boolean; suggestions?: string[]; takeBack?: boolean; tasks?: ChatTask[]; limit?: { until: number } | null; goal?: ChatGoal | null }
type State = Status & { agent?: string; messages: Message[]; limits: Limits; commands: SlashCommand[] }

// Claude Code's panes beside the chat: what a turn (or the chat) changed, or a file the chat named.
type Side = { kind: 'diff'; scope: string } | { kind: 'file'; path: string; line: number | null } | { kind: 'tasks' } | { kind: 'web'; url: string } | { kind: 'browser' } | { kind: 'side'; first: string }
const TODOS_HIDDEN = 'atolye.chat.todosHidden'
// When each chat was last in view, for the line on what happened meanwhile (after AWAY_MS).
const SEEN = 'atolye.chat.seen', AWAY_MS = 30 * 60000
const seenAll = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(SEEN) || '{}') as Record<string, number> } catch { return {} } }
const markSeen = (id: string) => { try { const all = seenAll(); all[id] = Date.now(); localStorage.setItem(SEEN, JSON.stringify(Object.fromEntries(Object.entries(all).sort((a, b) => b[1] - a[1]).slice(0, 300)))) } catch { /* yalnızca bu oturum */ } }
const SIDE_WIDTH = 'atolye.chat.sideWidth'

const agentName = (agent?: string) => agent === 'codex' ? 'Codex' : 'Claude Code'

function ToolDetails({ name, input, result, isError }: { name: string; input: Record<string, unknown> | null; result?: string; isError?: boolean }) {
  const value = input || {}
  if (name === 'TodoWrite' && Array.isArray(value.todos)) return <ul className="agent-todos">{(value.todos as { content: string; status: string }[]).map((todo, index) => <li key={index} className={todo.status}><i />{todo.content}</li>)}</ul>
  if (name === 'FileChange' && Array.isArray(value.changes)) return <div className="agent-tool-details">{(value.changes as { path: string; diff?: string }[]).map((change, index) => <div key={index}><small>{change.path}</small><pre className="agent-diff">{String(change.diff || '').split('\n').map((line, row) => <span key={row} className={line.startsWith('+') && !line.startsWith('+++') ? 'added' : line.startsWith('-') && !line.startsWith('---') ? 'removed' : ''}>{line}{'\n'}</span>)}</pre></div>)}{result !== undefined && <pre className={isError ? 'error' : ''}>{result}</pre>}</div>
  const edits = name === 'Edit' ? [value] : name === 'MultiEdit' && Array.isArray(value.edits) ? value.edits as Record<string, unknown>[] : null
  return <div className="agent-tool-details">
    {edits ? edits.map((edit, index) => <pre key={index} className="agent-diff">{String(edit.old_string || '').split('\n').map((line, row) => <span key={`o${row}`} className="removed">- {line}{'\n'}</span>)}{String(edit.new_string || '').split('\n').map((line, row) => <span key={`n${row}`} className="added">+ {line}{'\n'}</span>)}</pre>)
      : name === 'Write' ? <pre>{String(value.content || '').slice(0, 4000)}</pre>
      : name === 'Bash' || name === 'PowerShell' ? <pre>{String(value.command || '')}</pre>
      : <pre>{JSON.stringify(value, null, 2).slice(0, 4000)}</pre>}
    {result !== undefined && <><small>{isError ? t('Error') : t('Result')}</small><pre className={isError ? 'error' : ''}>{result}</pre></>}
  </div>
}

function ToolCard({ block, defaultOpen = false }: { block: Extract<Block, { type: 'tool' }>; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  const info = describeTool(block.name, block.input)
  // A to-do update is one line with its progress; the list itself stays above the message box.
  const todos = block.name === 'TodoWrite' && Array.isArray(block.input?.todos) ? block.input.todos as { status: string }[] : null
  // The pictures a tool looked at or returned; what the agent delivers shows in its answer instead.
  const read = block.name === 'Read' && !block.isError && typeof block.input?.file_path === 'string' && imagePath(block.input.file_path) ? block.input.file_path : ''
  const images = read ? [read] : block.images || []
  return <div className={`agent-tool${block.isError ? ' failed' : ''}`}>
    <button onClick={() => setOpen(value => !value)} aria-expanded={open}>
      <Icon name={info.icon} size={13} /><strong>{info.label}</strong><span>{todos ? `${todos.filter(todo => todo.status === 'completed').length}/${todos.length}` : info.detail}</span>
      <em>{!block.done ? <i className="agent-spinner" /> : block.isError ? '✕' : '✓'}</em>
    </button>
    {open && <ToolDetails name={block.name} input={block.input} result={open ? block.result : undefined} isError={block.isError} />}
    {open && images.map(image => <ChatImage key={image} src={image} />)}
  </div>
}

function Thinking({ text, defaultOpen = false }: { text: string; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  if (!text.trim()) return <p className="agent-thinking-mark">{t('Thought it through')}</p>
  return <div className="agent-thinking"><button onClick={() => setOpen(value => !value)} aria-expanded={open}>{t('Thinking')} <Icon name="arrow" size={11} style={{ transform: open ? 'rotate(90deg)' : undefined }} /></button>{open && <p>{text}</p>}</div>
}

type ToolBlock = Extract<Block, { type: 'tool' }>
// What a run of tool calls did, by kind, for the folded summary line.
const toolKinds: [RegExp, string][] = [[/^(Read|NotebookRead)$/, '{count} reads'], [/^(Grep|Glob|LS|WebSearch|WebFetch|ToolSearch)$/, '{count} searches'], [/^(Edit|MultiEdit|Write|NotebookEdit|FileChange)$/, '{count} edits'], [/^(Bash|PowerShell|BashOutput|TaskOutput|KillShell|KillBash|TaskStop)$/, '{count} commands'], [/^(Agent|Task)$/, '{count} sub-agents']]
function toolSummary(blocks: ToolBlock[]) {
  const counts = new Map<string, number>()
  for (const block of blocks) { const kind = toolKinds.find(([pattern]) => pattern.test(block.name))?.[1] || '{count} other'; counts.set(kind, (counts.get(kind) || 0) + 1) }
  return [...counts].map(([kind, count]) => t(kind, { count })).join(' · ')
}
/** Normal and Thinking views, as in Claude Code: a run of tool calls folds into one line that opens them. */
function ToolGroup({ blocks }: { blocks: ToolBlock[] }) {
  const [open, setOpen] = useState(false)
  const running = blocks.find(block => !block.done), failed = blocks.some(block => block.isError)
  const now = running && describeTool(running.name, running.input)
  return <div className={`agent-tool agent-tool-group${failed ? ' failed' : ''}`}>
    <button onClick={() => setOpen(value => !value)} aria-expanded={open}>
      <Icon name="list" size={13} /><strong>{t('{count} steps', { count: blocks.length })}</strong><span>{now ? `${now.label} ${now.detail}` : toolSummary(blocks)}</span>
      <em>{running ? <i className="agent-spinner" /> : failed ? '✕' : '✓'}</em>
    </button>
    {open && <div className="agent-tool-group-list">{blocks.map(block => <ToolCard key={block.id} block={block} />)}</div>}
  </div>
}
/** A turn's blocks as the view shows them: in Normal and Thinking, runs of tool calls fold into one line; Normal hides thinking. */
function TurnBlocks({ blocks, view, completed }: { blocks: Block[]; view: ChatView; completed: boolean }) {
  const resultIndex = finalResultIndex(blocks, completed)
  const shown: React.ReactNode[] = []
  let run: ToolBlock[] = []
  const flush = () => {
    if (run.length > 1 && view !== 'verbose') shown.push(<ToolGroup key={`group-${run[0].id}`} blocks={run} />)
    else for (const block of run) shown.push(<ToolCard key={`${block.id}-${view}`} block={block} defaultOpen={view === 'verbose'} />)
    run = []
  }
  blocks.forEach((block, index) => {
    // The to-do list stays in sight on its own.
    // A question has its own panel; a line for the same question above it says nothing more.
    if (block.type === 'tool' && block.name === 'AskUserQuestion') return
    if (block.type === 'tool' && block.name !== 'TodoWrite' && block.name !== 'ReportFindings') { run.push(block); return }
    flush()
    if (block.type === 'tool') shown.push(block.name === 'ReportFindings' ? <ReviewCard key={block.id} id={block.id} input={block.input} /> : <ToolCard key={block.id || index} block={block} />)
    else if (block.type === 'text') { if (block.text) shown.push(<Markdown key={index} text={block.text} result={index === resultIndex} />) }
    else if (block.type === 'image') shown.push(<ChatImage key={block.path} src={block.path} />)
    else if (view !== 'normal') shown.push(<Thinking key={`${index}-${view}`} text={block.text} defaultOpen />)
  })
  flush()
  return <>{shown}</>
}

const actionPaths: Record<string, string> = { copy: 'M9 9h11v11H9ZM5 15H4V4h11v1', copied: 'm5 12 5 5 9-10', resend: 'M4 12a8 8 0 1 0 2.3-5.7M4 4v5h5', edit: 'M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4', rewind: 'M3 3v5h5M3.05 13A9 9 0 1 0 6 5.3L3 8M12 7v5l3 3', fork: 'M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM18 9a9 9 0 0 1-9 9' }
const ActionGlyph = ({ name }: { name: string }) => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={actionPaths[name]} /></svg>

function CopyButton({ text, className }: { text: () => string; className: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => copyText(text()).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500) }).catch(reportError)
  return <button className={className} onClick={copy} title={copied ? t('Copied') : t('Copy')} aria-label={copied ? t('Copied') : t('Copy')}><ActionGlyph name={copied ? 'copied' : 'copy'} /></button>
}

/** A fenced block (prompt, output, code) that wraps instead of scrolling sideways, with a copy button. */
function CodeBlock({ children }: { children?: React.ReactNode }) {
  const block = useRef<HTMLPreElement>(null)
  return <div className="agent-code">
    <pre ref={block}>{children}</pre>
    <CopyButton className="agent-copy" text={() => (block.current?.innerText || '').replace(/\n$/, '')} />
  </div>
}

const locale = () => document.documentElement.lang === 'en' ? 'en-GB' : 'tr-TR'

/** Edit and Send again work as in Claude Code: the chat goes back to this message and goes on from there. */
function UserMessage({ message, now, resend, rewind, working, last, openRewind, fork }: { message: Message; now: number; resend: (text: string) => Promise<boolean>; rewind: (messageId: string, text: string) => Promise<boolean>; working: boolean; last: boolean; openRewind: ((messageId: string) => void) | null; fork: ((messageId: string) => void) | null }) {
  const text = message.text || ''
  const [editing, setEditing] = useState<string | null>(null)
  // Messages from before rewinding existed, and Codex chats, cannot be gone back to: Send again adds them at the end.
  const canRewind = !!message.uuid
  const go = async (value: string) => {
    if (!canRewind) return resend(value)
    if (!last && !window.confirm(t('The conversation after this message will be removed. Files the agent changed stay as they are. Go on?'))) return false
    return rewind(message.id, value)
  }
  const save = async () => { const value = (editing || '').trim(); if (value && await go(value)) setEditing(null) }
  if (editing !== null) return <div className="agent-row user">
    <div className="agent-bubble editing">
      <textarea value={editing} rows={Math.min(12, Math.max(2, editing.split('\n').length))} aria-label={t('Edit')} autoFocus
        onFocus={event => { const end = event.currentTarget.value.length; event.currentTarget.setSelectionRange(end, end) }} onChange={event => setEditing(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setEditing(null) }
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void save() }
        }} />
      <div className="agent-edit-actions">
        <button onClick={() => setEditing(null)}>{t('Cancel')}</button>
        <button className="send" onClick={() => void save()} disabled={working || !editing.trim()}>{t('Send')}</button>
      </div>
    </div>
  </div>
  return <div className="agent-row user">
    <div className="agent-bubble"><UserText text={text} /></div>
    {message.steered && <small className="cf-steered" title={t('Sent while the agent was working; it read it mid-turn')}>{t('steered in')}</small>}
    <div className="agent-user-actions">
      <time dateTime={message.at} title={new Date(message.at).toLocaleString(locale())}>{relativeTime(message.at, now)}</time>
      <CopyButton className="agent-action" text={() => text} />
      {canRewind && <button className="agent-action" onClick={() => setEditing(text)} disabled={working || !text} title={t('Edit')} aria-label={t('Edit')}><ActionGlyph name="edit" /></button>}
      <button className="agent-action" onClick={() => void go(text)} disabled={working || !text} title={t('Send again')} aria-label={t('Send again')}><ActionGlyph name="resend" /></button>
      {canRewind && openRewind && <button className="agent-action" onClick={() => openRewind(message.id)} disabled={working} title={`${t('Rewind to here: code, conversation or both')} · Esc Esc`} aria-label={t('Rewind')}><ActionGlyph name="rewind" /></button>}
      {canRewind && fork && <button className="agent-action" onClick={() => fork(message.id)} disabled={working} title={t('Fork from here: a new chat goes on from just before this message')} aria-label={t('Fork from here')}><ActionGlyph name="fork" /></button>}
    </div>
  </div>
}

/** A user message: plain text as Markdown, each image revision block as one card, in their order. */
function UserText({ text }: { text: string }) {
  const parts = useMemo(() => splitRevisions(text), [text])
  if (!parts.some(part => part.kind === 'revision')) return <Markdown text={text} user />
  return <>{parts.map((part, index) => part.kind === 'text' ? <Markdown key={index} text={part.text} user /> : <RevisionCard key={index} revision={part.revision} />)}</>
}

const ResultAppearance = createContext<{ theme: ChatResultTheme; density: ChatResultDensity }>({ theme: 'liste', density: 'comfortable' })
const Markdown = memo(function Markdown({ text, user = false, result = false }: { text: string; user?: boolean; result?: boolean }) {
  const appearance = useContext(ResultAppearance)
  return <div className={user ? "agent-user-markdown" : result ? "agent-markdown chat-result" : "agent-markdown"} data-result-theme={result ? appearance.theme : undefined} data-result-density={result ? appearance.density : undefined}><ReactMarkdown rehypePlugins={result ? [[rehypeResultSections, { theme: appearance.theme }]] : []} remarkPlugins={[remarkGfm, remarkChatPaths, remarkAppEmoji, remarkLinkAnchors]} urlTransform={chatUrlTransform} components={{ a: ({ node, href, children, id }) => <PathLink id={id} href={href} embeddedImage={node?.children.some(child => child.type === 'element' && child.tagName === 'img')}>{children}</PathLink>, img: ({ src, alt }) => <ChatImage src={typeof src === 'string' ? src : ''} alt={alt} />, code: ({ node, className, children }) => { void node; const text = String(children ?? ''); return text.includes('\n') ? <code className={className}>{children}</code> : <PathCode text={text} className={className}>{children}</PathCode> }, pre: ({ children }) => <CodeBlock>{children}</CodeBlock>, span: ({ node, children, ...props }) => { void node; const emoji = (props as Record<string, unknown>)['data-emoji']; return typeof emoji === 'string' ? <AppEmoji emoji={emoji} /> : <span {...props}>{children}</span> } }}>{keepPathSlashes(text)}</ReactMarkdown></div>
})

function PermissionCard({ message, answer, agent }: { message: Message; answer: Answer; agent: string }) {
  const permission = message.permission!
  const [open, setOpen] = useState(false)
  const info = describeTool(permission.toolName, permission.input)
  const statusText: Record<string, string> = { allowed: t('Allowed'), always: t('Allowed for this chat'), denied: t('Declined'), expired: t('No longer waiting') }
  return <div className={`agent-permission ${permission.status}`}>
    <div className="agent-permission-head"><Icon name="bell" size={14} /><span><strong>{t('{agent} asks for permission: {action}', { agent: agent === 'codex' ? 'Codex' : 'Claude', action: requestLabel(permission.toolName, info.label) })}</strong>{info.detail && <small>{info.detail}</small>}{typeof permission.input.reason === 'string' && permission.input.reason && <small className="agent-reason">{permission.input.reason}</small>}</span><button className="desk-icon" onClick={() => setOpen(value => !value)} title={t('Details')}><Icon name="more" size={15} /></button></div>
    {open && <ToolDetails name={permission.toolName} input={permission.input} />}
    {permission.status === 'pending' ? <div className="agent-permission-actions">
      <button className="allow" onClick={() => void answer(permission.requestId, 'allow')}>{t('Allow')}</button>
      {permission.canRemember && <button onClick={() => void answer(permission.requestId, 'always')}>{t('Always allow in this chat')}</button>}
      <button className="deny" onClick={() => void answer(permission.requestId, 'deny')}>{t('Decline')}</button>
    </div> : <p className="agent-permission-status">{statusText[permission.status]}</p>}
  </div>
}

/** The HTML files a message's tools wrote or edited (Write/Edit/MultiEdit, Codex's FileChange): maybe mockups. */
const writtenPages = (message: Message) => (message.blocks || []).flatMap(block => block.type !== 'tool' || block.isError || block.done === false ? []
  : /^(?:Write|Edit|MultiEdit)$/.test(block.name) ? [block.input?.file_path] : block.name === 'FileChange' && Array.isArray(block.input?.changes) ? (block.input.changes as { path?: string }[]).map(change => change.path) : [])
  .filter((file): file is string => typeof file === 'string' && /\.(?:html?|css|m?js|json|png|jpe?g|webp|svg)$/i.test(file))

/** Under a message that saved or changed mockups: one button per mockup that opens it (TOA-22). */
function MadeMockups({ list, here }: { list: MadeMockup[]; here: boolean }) {
  return <div className="agent-mockups">{list.map(item => <button key={`${item.group}/${item.key}`} onClick={() => openMockups([item], here)} title={`${item.groupTitle} · ${item.title}`}>
    <span aria-hidden="true">🖼️</span><b>{t('Open the mockup')}</b><span>{item.title}</span>
  </button>)}</div>
}

function MessageView({ message, completed, answer, agent, now, resend, rewind, working, last, made, here, view, openRewind, turn, showChanges, fork }: { message: Message; completed: boolean; answer: Answer; agent: string; now: number; resend: (text: string) => Promise<boolean>; rewind: (messageId: string, text: string) => Promise<boolean>; working: boolean; last: boolean; made: Record<string, MadeMockup>; here: boolean; view: ChatView; openRewind: ((messageId: string) => void) | null; turn?: Turn; showChanges: (turnId: string) => void; fork: ((messageId: string) => void) | null }) {
  if (message.role === 'user') return <UserMessage message={message} now={now} resend={resend} rewind={rewind} working={working} last={last} openRewind={openRewind} fork={fork} />
  if (message.role === 'error') return <div className="agent-row"><p className="agent-error">{message.text}</p></div>
  const who = agent === 'codex' ? 'Codex' : 'Claude'
  if (message.role === 'permission' && message.permission?.toolName === 'ExitPlanMode') return <div className="agent-row"><PlanCard permission={message.permission} answer={answer} agent={who}><Markdown text={String(message.permission.input.plan || '')} /></PlanCard></div>
  if (message.role === 'permission' && message.permission?.toolName === 'AskUserQuestion') return <div className="agent-row"><QuestionCard permission={message.permission} answer={answer} agent={who} /></div>
  if (message.role === 'permission') return <div className="agent-row"><PermissionCard message={message} answer={answer} agent={agent} /></div>
  return <div className="agent-row assistant">
    <TurnBlocks blocks={message.blocks || []} view={view} completed={completed} />
    {(() => { const list = [...new Map(writtenPages(message).flatMap(file => made[file] ? [[`${made[file].group}/${made[file].key}`, made[file]] as const] : [])).values()]; return list.length > 0 && <MadeMockups list={list} here={here} /> })()}
    {(turn || message.seconds != null) && <div className="agent-turn-foot">
      {/* Claude Code's "+12 −1" under a turn that changed files; it opens the turn's changes beside the chat. */}
      {turn && <button className="agent-changes-chip" onClick={() => showChanges(turn.id)} title={t('See what this turn changed')}><b className="added">+{turn.added}</b><b className="deleted">−{turn.deleted}</b><span>{t('{n} files', { n: turn.changes.length })}</span></button>}
      {message.seconds != null && <small className="agent-meta">{t('{seconds} s', { seconds: message.seconds })}</small>}
    </div>}
  </div>
}

const isWaitingQuestion = (message: Message) => message.permission?.toolName === 'AskUserQuestion' && message.permission.status === 'pending'

/**
 * `pinAsk`: a waiting question leaves the conversation and stands under it, above the message box, under this title
 * (Ultra Takip's Beyin chat: "Senden beklenen"). `focusAt`: the moment to show (where Beyin started a sub-agent): the
 * last message before it is marked and scrolled to. `autoFocus`: the message box takes the focus when the chat opens.
 */
export default function AgentChat({ session, pinAsk, focusAt, autoFocus = true }: { session: ChatSession; pinAsk?: string; focusAt?: string; autoFocus?: boolean }) {
  const [state, setState] = useState<State | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [models, setModels] = useState<ModelOption[]>([])
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const stick = useRef(true)
  const id = session.id
  const load = useCallback(() => api<State>(`/gui/${id}`).then(value => { setNow(Date.now()); setState(value) }).catch(reportError), [id])
  useEffect(() => {
    void Promise.resolve().then(load)
    return onServiceEvent(event => {
      const value = event as unknown as Partial<Status> & { type: string; id?: string; agent?: string; message?: Message; limits?: Limits; commands?: SlashCommand[]; from?: string }
      if (value.type === 'connected') void load()
      // Plan limits and the command list belong to the agent, not to one chat.
      if (value.type === 'gui-limits' && value.agent === session.agent) setState(current => current && { ...current, limits: value.limits || null })
      if (value.type === 'gui-commands' && value.agent === session.agent) setState(current => current && { ...current, commands: value.commands || [] })
      if (value.id !== id) return
      if (value.type === 'gui-state') setNow(Date.now())
      if (value.type === 'gui-message' && value.message) {
        const message = value.message
        setState(current => {
          if (!current) return current
          const index = current.messages.findIndex(item => item.id === message.id)
          const messages = index < 0 ? [...current.messages, message] : current.messages.map((item, position) => position === index ? message : item)
          return { ...current, messages }
        })
      }
      if (value.type === 'gui-state') setState(current => current && { ...current, working: !!value.working, turnStarted: 'turnStarted' in value ? value.turnStarted ?? null : current.turnStarted, modelName: value.modelName ?? current.modelName, settings: value.settings || current.settings, context: value.context ?? current.context, mcp: value.mcp ?? current.mcp, activeMode: value.activeMode ?? current.activeMode, queue: value.queue ?? current.queue, paused: !!value.paused, canSteer: !!value.canSteer, suggestions: value.suggestions || [], takeBack: !!value.takeBack, tasks: value.tasks ?? current.tasks, limit: 'limit' in value ? value.limit : current.limit, goal: 'goal' in value ? value.goal : current.goal })
      // The chat went back to a message: it and everything after it leave.
      if (value.type === 'gui-rewound') setState(current => { const at = current ? current.messages.findIndex(item => item.id === value.from) : -1; return current && at >= 0 ? { ...current, messages: current.messages.slice(0, at) } : current })
    })
  }, [id, load, session.agent])
  // Follow new output unless the user scrolled up to read.
  useLayoutEffect(() => { const element = list.current; if (element && stick.current) element.scrollTop = element.scrollHeight }, [state])
  // The service owns the turn's start, so reopening this view cannot restart its clock.
  // Older running services can still supply it through the turn's original prompt.
  const turnStarted = state?.turnStarted ?? Date.parse([...(state?.messages || [])].reverse().find(message => message.role === 'user' && !message.steered)?.at || '')
  const elapsed = state?.working && Number.isFinite(turnStarted) ? Math.max(0, Math.round((now - turnStarted) / 1000)) : 0
  // One clock for the running turn and the "2 dakika önce" labels under sent messages.
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), state?.working ? 1000 : 30_000); return () => clearInterval(timer) }, [state?.working])
  // A chat name being typed in the list keeps the focus while the chat opens behind it.
  useEffect(() => { if (autoFocus && !document.activeElement?.closest('.side-chat.renaming')) input.current?.focus() }, [id, autoFocus])
  // The mockups this chat saved or changed: asked again when it writes a new page or the mockups change.
  const desktopSettings = useDesktop().settings
  const docked = desktopSettings.chatsDocked !== false
  const resultAppearance = useMemo(() => ({ theme: resultTheme(desktopSettings.chatResultTheme), density: resultDensity(desktopSettings.chatResultDensity) }), [desktopSettings.chatResultTheme, desktopSettings.chatResultDensity])
  const [made, setMade] = useState<Record<string, MadeMockup>>({})
  const pages = [...new Set((state?.messages || []).flatMap(writtenPages))].join('\n')
  useEffect(() => {
    if (!pages) return
    const ask = () => api<{ found: Record<string, MadeMockup> }>('/mockups-locate', { cwd: session.cwd, paths: pages.split('\n') }).then(value => setMade(value.found), () => {})
    void ask()
    let timer = 0
    const off = onServiceEvent(event => { if (event.type === 'mockups') { clearTimeout(timer); timer = window.setTimeout(() => void ask(), 800) } })
    return () => { off(); clearTimeout(timer) }
  }, [pages, session.cwd])
  // The "Hızlı" group of the ready-made prompts (context/hazir-komutlar.md) stays as one-click icon buttons.
  const [quick, setQuick] = useState<{ id: string; title: string; text: string }[]>([])
  useEffect(() => { api<{ groups: { name: string; prompts: { id: string; title: string; text: string }[] }[] }>('/prompts').then(library => setQuick(library.groups.find(group => group.name.toLocaleLowerCase('tr') === 'hızlı')?.prompts || [])).catch(() => setQuick([])) }, [])
  useEffect(() => { api<ModelOption[]>(`/gui/${id}/models`).then(setModels).catch(() => setModels([])) }, [id])

  const send = (text: string) => {
    // `/btw question` asks on the side, as in Claude Code: the answer stays out of the conversation.
    const aside = session.agent === 'claude' ? /^\/btw(?:\s+([\s\S]*))?$/.exec(text.trim()) : null
    if (aside) { setSide({ kind: 'side', first: aside[1] || '' }); return Promise.resolve(true) }
    stick.current = true
    return api(`/gui/${id}/send`, { text }).then(() => true, error => { reportError(error); return false })
  }
  // Claude Code's rewind: back to just before one of the user's messages, then this text goes from there.
  const rewind = (messageId: string, text: string) => {
    stick.current = true
    return api(`/gui/${id}/rewind`, { messageId, text }).then(() => true, error => { reportError(error); return false })
  }
  // Work outside this chat's task starts a chat of its own in the same folder and settings; this one stays in view.
  const spinOff = async (text: string) => {
    try {
      const made = await api<ChatSession>('/sessions', { agent, view: 'gui', cwd: session.cwd, model: settings.model, guiEffort: settings.effort, permissionMode: settings.permissionMode, focus: false })
      await api(`/gui/${made.id}/send`, { text })
      setFlash(t('Started in a new chat: {name}', { name: made.name }))
      return true
    } catch (error) { reportError(error); return false }
  }
  // Fork: a new chat goes on from a copy of this one (up to a message, whose text then waits in its box).
  const fork = (messageId?: string) => api<{ id: string; draft: string }>(`/gui/${id}/fork`, { messageId }).then(made => { if (made.draft) queueDraft(made.id, made.draft); selectChat(made.id) }).catch(reportError)
  const forkRef = useRef(fork)
  useEffect(() => { forkRef.current = fork })
  useEffect(() => {
    const whole = (event: Event) => { if ((event as CustomEvent<{ id: string }>).detail?.id === id) void forkRef.current() }
    window.addEventListener('atolye-chat-fork', whole)
    return () => window.removeEventListener('atolye-chat-fork', whole)
  }, [id])
  const answer: Answer = (requestId, decision, extra) => api(`/gui/${id}/permission`, { requestId, decision, ...extra }).then(() => true, error => { reportError(error); return false })
  // The service keeps the queue, so it survives a reload; this view only shows it and asks for changes.
  const act = (action: QueueAction, itemId: string, text?: string) => api(`/gui/${id}/queue`, { action, id: itemId, text }).then(() => true, error => { reportError(error); return false })
  const configure = (patch: Partial<ComposerSettings>) => { api(`/gui/${id}/settings`, patch).catch(reportError) }
  const agent = session.agent, name = agentName(agent)
  const settings = state?.settings || { model: 'auto', effort: 'auto', permissionMode: agent === 'codex' ? 'auto' : 'default', addDirs: [] }
  const working = !!state?.working
  const waiting = !!state?.messages.some(message => message.permission?.status === 'pending')
  // Going back to an earlier message than this one removes later turns, so that asks first.
  const lastPrompt = state ? [...state.messages].reverse().find(message => message.role === 'user' && !isNotice(message))?.id : undefined
  // Question calls that come together are asked in turn, as one question after another.
  const askingNow = state?.messages.find(isWaitingQuestion)?.id
  const asking = !!state?.messages.some(message => message.permission?.status === 'pending' && message.permission.toolName === 'AskUserQuestion')
  const pinned = pinAsk ? state?.messages.find(message => message.id === askingNow) : undefined
  const messages = state?.messages
  const shownMessages = useMemo(() => beyinShown(messages || [], { working, tools: !!session.conductor }), [messages, working, session.conductor])
  const background = noticeTurnRunning(messages || [], working) && !waiting
  const listed = shownMessages
  // Bekleyen sorular' "Sohbette aç": the moment of the question to scroll to, newer than the view's own focusAt.
  const [jump, setJump] = useState<{ at: string; n: number } | null>(() => { const at = takeJump(id); return at ? { at, n: 0 } : null })
  useEffect(() => {
    const go = (event: Event) => { const detail = (event as CustomEvent<{ chatId: string; at: string }>).detail; if (detail?.chatId === id) setJump(current => ({ at: detail.at, n: (current?.n || 0) + 1 })) }
    window.addEventListener(JUMP_EVENT, go)
    return () => window.removeEventListener(JUMP_EVENT, go)
  }, [id])
  const focusTime = jump?.at || focusAt
  const focusId = useMemo(() => {
    const time = focusTime ? Date.parse(focusTime) : NaN
    if (Number.isNaN(time) || !listed?.length) return null
    let found: string | null = null
    for (const message of listed) if (Date.parse(message.at) <= time) found = message.id
    return found || listed[0].id
  }, [focusTime, listed])
  // Scrolled once per focus; a new jump scrolls again.
  const focused = useRef('')
  const focusKey = focusId ? `${focusId}:${jump?.n ?? ''}` : ''
  useLayoutEffect(() => {
    if (!focusKey || focused.current === focusKey) return
    const row = list.current?.querySelector<HTMLElement>('.agent-focus')
    if (!row) return
    focused.current = focusKey; stick.current = false
    row.scrollIntoView({ block: 'center' })
  }, [focusKey])
  const view = useChatView()
  // Claude Code's rewind menu: 'list' picks the message (Esc Esc); a message's id opens its choices.
  const [rewinding, setRewinding] = useState<string | null>(null)
  const [finding, setFinding] = useState(false)
  // One short line on what just changed: the view (Ctrl+O) or a rewind.
  const [flash, setFlash] = useState('')
  useEffect(() => { if (!flash) return; const timer = window.setTimeout(() => setFlash(''), 3200); return () => clearTimeout(timer) }, [flash])
  const canRewind = agent === 'claude'
  const prompts = (state?.messages || []).filter(message => message.role === 'user' && message.uuid && !isNotice(message)).map(message => ({ id: message.id, text: message.text || '', at: message.at }))
  // ↑ in the message box brings back what was sent before, newest first.
  const sent = (state?.messages || []).flatMap(message => message.role === 'user' && message.text && !isNotice(message) ? [message.text] : [])
  const [side, setSide] = useState<Side | null>(null)
  const browser = useChatBrowser(id)
  const [comments, setComments] = useState<DiffComment[]>([])
  const turns = useMemo(() => turnsOf(shownMessages), [shownMessages])
  const allChanges = useMemo(() => changesOf(shownMessages), [shownMessages])
  const turnByLast = useMemo(() => new Map(turns.map(turn => [turn.last, turn])), [turns])
  // A finished turn's last answer becomes a result card only when it needs one (chatResult.ts RESULT_CARD).
  const resultMessages = useMemo(() => completedResultIds(messages || [], working, new Set(turnByLast.keys())), [messages, working, turnByLast])
  const showChanges = (scope: string) => setSide({ kind: 'diff', scope })
  const [pathMenu, setPathMenu] = useState<{ place: Resolved; x: number; y: number } | null>(null)
  // Folders open in Explorer, creative project files in their application, other files beside the chat.
  const [paths] = useState(() => pathStore(id, {
    open: place => { if (place.folder) api('/reveal', { path: place.path }).catch(reportError); else if (nativeFilePath(place.path)) void openInEditor(place); else setSide({ kind: 'file', path: place.path, line: place.line }) },
    menu: (place, x, y) => setPathMenu({ place, x, y }),
    web: url => setSide({ kind: 'web', url }),
  }))
  // Background work inside the chat (Claude Code's tasks pane) and the agent's to-do list (Ctrl+T shows or hides it).
  const tasks = state?.tasks || []
  const running = tasks.filter(task => task.status === 'running' && !task.hidden).length
  const todos = useMemo(() => { for (const message of [...(messages || [])].reverse()) for (const block of [...(message.blocks || [])].reverse()) if (block.type === 'tool' && block.name === 'TodoWrite' && Array.isArray(block.input?.todos)) return block.input.todos as Todo[]; return null }, [messages])
  const [todosHidden, setTodosHidden] = useState(() => localStorage.getItem(TODOS_HIDDEN) === '1')
  // Back after a long break: one line on what happened meanwhile, as Claude Code's recap does.
  const [recap, setRecap] = useState<string | null>(null)
  useEffect(() => {
    const since = seenAll()[id]
    let live = true
    if (since && Date.now() - since > AWAY_MS) api<{ text: string | null }>(`/gui/${id}/recap`, { since }).then(value => { if (live) setRecap(value.text) }, () => {})
    const look = () => { if (document.visibilityState === 'visible' && document.hasFocus()) markSeen(id) }
    look()
    const timer = window.setInterval(look, 20000)
    return () => { live = false; clearInterval(timer); markSeen(id) }
  }, [id])
  // The usage limit: the chat waits and carries on by itself at the given time.
  const limitUntil = state?.limit?.until || null
  const [sideWidth, setSideWidth] = useState(() => Number(localStorage.getItem(SIDE_WIDTH)) || 440)
  const resize = (event: React.PointerEvent) => {
    const startX = event.clientX, start = sideWidth, room = (root.current?.clientWidth || 1000) - 360
    const move = (next: PointerEvent) => setSideWidth(Math.round(Math.max(300, Math.min(room, start + startX - next.clientX))))
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); setSideWidth(value => { localStorage.setItem(SIDE_WIDTH, String(value)); return value }) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }
  // The chat's name menu opens the whole chat's changes or its background tasks.
  useEffect(() => {
    const changes = (event: Event) => { if ((event as CustomEvent<{ id: string }>).detail?.id === id) setSide({ kind: 'diff', scope: 'all' }) }
    const work = (event: Event) => { if ((event as CustomEvent<{ id: string }>).detail?.id === id) setSide({ kind: 'tasks' }) }
    const toggleBrowser = (event: Event) => {
      if ((event as CustomEvent<{ id: string }>).detail?.id === id) setSide(current => current?.kind === 'browser' ? null : { kind: 'browser' })
    }
    window.addEventListener('atolye-chat-browser', toggleBrowser)
    window.addEventListener('atolye-chat-changes', changes)
    window.addEventListener('atolye-chat-tasks', work)
    return () => { window.removeEventListener('atolye-chat-browser', toggleBrowser); window.removeEventListener('atolye-chat-changes', changes); window.removeEventListener('atolye-chat-tasks', work) }
  }, [id])
  const root = useRef<HTMLDivElement>(null)
  const latest = useRef({ working, rewinding, side })
  useEffect(() => { latest.current = { working, rewinding, side } })
  const lastEscape = useRef(0)
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const element = root.current, focused = document.activeElement
      if (!element || event.defaultPrevented || focused?.closest('.xterm')) return
      // The chat with the focus takes the keys; with the focus in no chat, the main one does.
      if (!element.contains(focused) && (focused?.closest('.agent-chat') || !element.closest('.chat-pane.primary'))) return
      if (event.ctrlKey && !event.shiftKey && !event.altKey && event.code === 'KeyO') { event.preventDefault(); setFlash(t('View: {view}', { view: t(cycleChatView().label) })); return }
      if (event.ctrlKey && !event.altKey && event.code === 'KeyF') { event.preventDefault(); setFinding(true); return }
      if (event.ctrlKey && !event.altKey && (event.key === ';' || event.code === 'Semicolon') && agent === 'claude') { event.preventDefault(); setSide({ kind: 'side', first: '' }); return }
      if (event.ctrlKey && !event.shiftKey && !event.altKey && event.code === 'KeyT') { event.preventDefault(); setTodosHidden(value => { localStorage.setItem(TODOS_HIDDEN, value ? '0' : '1'); return !value }); return }
      // Ctrl+B sends what the agent runs now to the background, as in Claude Code; the turn goes on.
      if (event.ctrlKey && !event.shiftKey && !event.altKey && event.code === 'KeyB' && latest.current.working && agent === 'claude') { event.preventDefault(); api(`/gui/${id}/task`, { action: 'background' }).catch(reportError); return }
      if (event.key !== 'Escape' || event.ctrlKey || event.altKey || event.shiftKey) return
      if (latest.current.rewinding) { event.preventDefault(); setRewinding(null); return }
      // In a pane beside the chat, Esc closes the pane.
      if (latest.current.side && focused?.closest('.agent-side')) { event.preventDefault(); setSide(null); input.current?.focus(); return }
      // Esc first closes what is open over the chat (menus, History, prompts); then it stops the agent.
      if (document.querySelector('.chat-history, .chat-switcher, .chat-options, .prompt-library, .changes-view, .desk-scrim, .side-menu, .chat-title-menu')) return
      if (latest.current.working) { event.preventDefault(); lastEscape.current = 0; api(`/gui/${id}/interrupt`, {}).catch(reportError); return }
      // Esc twice with an empty message box opens the rewind menu, as in Claude Code.
      if (!canRewind || input.current?.value.trim()) return
      const now = Date.now()
      if (now - lastEscape.current < 700) { lastEscape.current = 0; setRewinding('list') } else lastEscape.current = now
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [id, canRewind, agent])
  // The search button above the chat (Ctrl+Shift+F) opens the find bar of a visual chat too.
  useEffect(() => {
    const open = (event: Event) => { if ((event as CustomEvent<{ id: string }>).detail?.id === id) setFinding(true) }
    window.addEventListener('atolye-terminal-search', open)
    return () => window.removeEventListener('atolye-terminal-search', open)
  }, [id])

  return <div className={`agent-chat${side ? ' has-side' : ''}`} ref={root}>
    <div className="agent-main">
    <ChatPendingQuestions chatId={id} />
    {finding && <ChatFind list={list} version={state?.messages} close={() => { setFinding(false); input.current?.focus() }} reading={() => { stick.current = false }} />}
    {flash && <p className="agent-flash" role="status">{flash}</p>}
    <ResultAppearance.Provider value={resultAppearance}><PathContext.Provider value={paths}><ChatSend.Provider value={send}>
    <div className="agent-messages" ref={list} data-image-group="" data-view={view} onScroll={event => { const element = event.currentTarget; stick.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80 }}>
      {state && !state.messages.length && <div className="agent-empty"><AgentLogo agent={agent} size={34} /><h2>{t('Talk to {agent}', { agent: name })}</h2><p>{t('It works in {folder}. Ask it to read, change or run things there; you approve what it does.', { folder: base(session.cwd) })}</p><small>{session.cwd}</small></div>}
      {shownMessages.filter(message => (!isWaitingQuestion(message) || message.id === askingNow) && message.id !== pinned?.id).map(message => { const shown = <MessageView key={message.id} message={message} completed={resultMessages.has(message.id)} answer={answer} agent={agent} now={now} resend={send} rewind={rewind} working={working} last={message.id === lastPrompt} made={made} here={docked} view={view} openRewind={canRewind ? setRewinding : null} turn={turnByLast.get(message.id)} showChanges={showChanges} fork={canRewind ? fork : null} />
        return message.id === focusId ? <div key={message.id} className="agent-focus">{shown}</div> : shown })}
      {working && !background && <div className="agent-row"><p className={`agent-working${waiting ? ' waiting' : ''}`}>
        {agent === 'codex' ? <svg className="agent-codex-working" viewBox="0 0 20 20" aria-hidden="true"><circle className="track" cx="10" cy="10" r="6.5" /><g className="orbit"><path d="M10 3.5a6.5 6.5 0 0 1 6.5 6.5" /><circle cx="16.5" cy="10" r="1.5" /></g></svg> : <><i /><i /><i /></>}
        {waiting ? (asking ? t('Waiting for your answer') : t('Waiting for your approval')) : t('{agent} is working', { agent: name })} · {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}
      </p></div>}
    </div>
    <BrowserApprovals chat={id} approvals={browser.state.approvals} open={() => setSide({ kind: 'browser' })} />
    {pinned?.permission && <section className="agent-pinned-ask" aria-label={pinAsk}><h3><Icon name="help" size={14} />{pinAsk}</h3><QuestionCard key={pinned.id} permission={pinned.permission} answer={answer} agent={agentName(agent) === 'Codex' ? 'Codex' : 'Claude'} /></section>}
    </ChatSend.Provider></PathContext.Provider></ResultAppearance.Provider>
    {!working && !waiting && quick.length > 0 && <div className="agent-suggestions" aria-label={t('Suggested replies')}>
      {quick.map(prompt => <button key={prompt.id} className="quick" onClick={() => { void send(prompt.text) }} title={prompt.title} aria-label={prompt.title}><Icon name={quickIcons[prompt.id.split('/').pop() || ''] || 'bolt'} size={15} /></button>)}
    </div>}
    {rewinding && !working && <ChatRewind key={rewinding} chatId={id} prompts={prompts} startAt={rewinding === 'list' ? null : rewinding} close={() => { setRewinding(null); input.current?.focus() }} done={setFlash} />}
    {recap && <div className="agent-recap" role="status"><Icon name="history" size={13} /><span><b>{t('While you were away:')}</b> {recap}</span><button className="desk-icon" onClick={() => setRecap(null)} aria-label={t('Close')} title={t('Close')}><Icon name="close" size={12} /></button></div>}
    {limitUntil && !working && <div className="agent-limit" role="status"><Icon name="refresh" size={13} /><span>{t('The usage limit is reached. The chat carries on by itself at {time}.', { time: new Date(limitUntil + 30000).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) })}</span><button onClick={() => { api(`/gui/${id}/limit`, { action: 'now' }).catch(reportError) }}>{t('Try now')}</button><button onClick={() => { api(`/gui/${id}/limit`, { action: 'cancel' }).catch(reportError) }}>{t('Do not wait')}</button></div>}
    {(running > 0 || (todos && !todosHidden && (working || todos.some(todo => todo.status !== 'completed')))) && <div className="agent-above-box">
      {todos && !todosHidden && (working || todos.some(todo => todo.status !== 'completed')) && <ChatTodos todos={todos} />}
      {running > 0 && <button className="agent-tasks-chip" onClick={() => setSide({ kind: 'tasks' })} title={t('Background tasks')}><i className="agent-spinner" />{t('{n} running in the background', { n: running })}</button>}
    </div>}
    <MessageQueue items={state?.queue || []} working={working} canSteer={!!state?.canSteer} paused={!!state?.paused} act={act} />
    <AgentComposer key={id} session={session} settings={settings} modelName={state?.modelName || null} models={models} working={working} waiting={waiting}
      context={state?.context || null} limits={state?.limits || null} commands={state?.commands || []} mcp={state?.mcp || null} activeMode={state?.activeMode || null}
      configure={configure} send={send} suggestion={working || waiting ? null : state?.suggestions?.[0] || null} stop={() => { api(`/gui/${id}/interrupt`, {}).catch(reportError) }} inputRef={input}
      takeBack={state?.takeBack && !working ? () => { api(`/gui/${id}/rewind`, {}).catch(reportError) } : null} history={sent} spinOff={spinOff} goal={state?.goal || null} />
    </div>
    {side && <aside className={"agent-side" + (side.kind === "browser" ? " browser-side" : "")} style={{ width: sideWidth }}>
      <div className="agent-side-grip" onPointerDown={resize} title={t('Drag to resize')} />
      {side.kind === 'diff'
        ? <ChatDiff turns={turns} all={allChanges} scope={side.scope === 'all' || turns.some(turn => turn.id === side.scope) ? side.scope : 'all'} setScope={scope => setSide({ kind: 'diff', scope })} cwd={session.cwd}
          comments={comments} setComments={setComments} send={send} openFile={(path, line) => setSide({ kind: 'file', path, line })} close={() => { setSide(null); input.current?.focus() }} />
        : side.kind === 'tasks' ? <ChatTasks session={session} tasks={tasks} close={() => { setSide(null); input.current?.focus() }} />
        : side.kind === 'browser' ? <ChatBrowser chat={id} {...browser} close={() => { setSide(null); input.current?.focus() }} />
        : side.kind === 'web' ? <ChatWeb key={side.url} url={side.url} close={() => { setSide(null); input.current?.focus() }} />
        : side.kind === 'side' ? <ChatSide key={side.first} chatId={id} first={side.first} close={() => { setSide(null); input.current?.focus() }} />
        : <ChatFile key={`${side.path}:${side.line}`} chatId={id} path={side.path} line={side.line} close={() => { setSide(null); input.current?.focus() }} />}
    </aside>}
    {pathMenu && <PathMenu place={pathMenu.place} x={pathMenu.x} y={pathMenu.y} chatId={id} open={paths.open} close={() => setPathMenu(null)} />}
  </div>
}
