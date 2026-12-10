import type { Kurgu, Palette } from '../theme-engine'
import type { ChatStyle, Appearance, ColorScheme } from '../appearance'
/** Klasik tema (turuncu, mavi …) ya da palet kimliği (hazır ya da kullanıcının paleti). */
export type ThemeId = string
export type AgentId = 'codex' | 'claude' | 'kimi' | 'shell'
export interface AgentInfo { id: AgentId; label: string; color: string; available: boolean; subscription: boolean }
export interface ChatSession {
  id: string; name: string; agent: AgentId; cwd: string; bypass: boolean
  effort?: 'medium' | 'high' | 'xhigh' | 'max'
  role?: string; roleName?: string; mcpDeny?: string[]
  status: 'starting' | 'running' | 'stopped' | 'exited'; createdAt: string
  lastOutputAt: string | null; lastInputAt: string | null; nativeId: string | null
  attention: boolean; cols: number; rows: number; exitCode?: number | null
  activity: 'idle' | 'working' | 'waiting'; unread: boolean; completionVersion: number
  tabOrder: number; tabColor: string | null
  open: boolean; pinned: boolean; mark?: ChatMark | null; tags?: ChatTag[]; labels?: string[]; updatedAt: string; view?: 'gui' | 'terminal'; model?: string; guiEffort?: string; permissionMode?: string; preview?: string; hasConversation?: boolean; restoreError?: string | null
  /** Work net membership (WorkNet.tsx): the net, the chat it branched from (null = the net's goal), hidden = a closed branch. */
  netId?: string | null; parentId?: string | null; netHidden?: boolean; archived?: boolean
  /** The chat's first message: what it was asked to do. */
  firstPrompt?: string
  /** The last finished task in a work net: a picture of its last state (where it came from), what was done and
   *  the last build or run the agent did (desktop/service/results.mjs lastRun). */
  result?: { at: string; version?: number; image: string | null; source: string | null; summary: string[] | null; run?: RunResult | null; mockups?: MadeMockup[] } | null
  /** Sub-agents the chat's agent handed work to (desktop/service/helpers.mjs), and the model the chat itself runs on. */
  helpers?: Helper[]; runModel?: string | null
  /** Work the chat has running in the background, as its chip counts it (desktop/service/gui-chat.mjs countTasks). */
  backgroundTasks?: number
  /** A work-net follow-up waiting for the chat it follows (its first message goes when that chat finishes a turn). */
  queued?: { after: string; text: string; at: string } | null
  /** How many files this chat's turns changed (undone turns left out); set for chats in a work net. */
  changes?: number | null
  /** What the chat's visual turns cost so far: working time (ms), the agent's own USD estimate (Claude only),
   *  tokens (input + output) and the number of turns. */
  spend?: { ms: number; usd: number; tokens: number; turns: number } | null
  /** The closing report written when the chat left its work net for History (null while it is in the work). */
  report?: ClosingReport | null
  /** Beyin (desktop/service/conductor.mjs): the one chat the user marked to have the chat tools, and the Beyin chat that opened this one. */
  conductor?: boolean; openedBy?: { id: string; name: string; beyin?: boolean } | null
  /** The link to Beyin (desktop/service/beyin-notify.mjs linkedToBeyin): false cut, true set; absent: the default. */
  beyinLink?: boolean
  /** Who stopped the last turn (2026-12-10): the user, Beyin, another chat, the assistant or the system (an error, the goal's turn limit). */
  stopInfo?: StopInfo | null
  /** What the chat does now, in one line (desktop/service/chat-doing.mjs); empty when it is not working. */
  doing?: string
}
export interface StopInfo { kind: 'user' | 'beyin' | 'chat' | 'assistant' | 'system'; id?: string; name?: string; reason?: string; at: string }
/** Goal mode (desktop/service/chat-goal.mjs): Claude Code's /goal with the Workshop's turn limit. */
export interface ChatGoal { condition: string; maxTurns: number; turns: number; reason: string; state: 'active' | 'done' | 'limit' | 'stopped' | 'cleared'; startedAt: string; endedAt: string | null }
/** What chats closed together did (desktop/service/closing-report.mjs): each chat's ask and result, the files
 *  they changed (the first 40 of fileCount), their working time and cost, and the time since the first one started. */
export interface ClosingReport {
  at: string; chats: { id: string; name: string; asked: string; done: string[]; files: number }[]
  files: { path: string; status: string }[]; fileCount: number
  spend: { ms: number; usd: number; tokens: number; turns: number }; elapsedMs: number
}
/** A mockup a chat saved or changed (desktop/service/mockups.mjs locate): its group, its key in the group and names. */
export interface MadeMockup { group: string; key: string; title: string; groupTitle: string; path?: string }
/** One sub-agent: its kind, the model asked for and the one that ran, its task and how it ended. */
export interface Helper {
  id: string; agentId: string | null
  /** The agent it runs on when that is not the chat's own (a shell command running the other agent's CLI). */
  agent?: AgentId | null
  kind: string; task: string; prompt: string; model: string | null; ranModel: string | null
  background: boolean; state: 'working' | 'done' | 'failed' | 'stopped'; startedAt: string; endedAt: string | null; result: string
  /** When the chat last resumed it after it had ended (SendMessage), and how many times. */
  resumedAt?: string; resumes?: number
}
/** A project's work net (projectId null: the Workshop's); its chats keep netId and parentId themselves. */
export interface WorkNet { id: string; kind?: 'project'; title: string; goal: string; images?: string[]; projectId: string | null; cwd: string | null; createdAt: string; updatedAt: string; closedAt: string | null }
/** Ultra Takip's views: the map (a free canvas) and İşler (each chat a row with its job's label, by project). */
export type UltraView = 'free' | 'jobs'
/** Ultra Takip (UltraTakip.tsx, desktop/service/ultra.mjs): the chats followed, the view (the map or İşler), where each sits on the free canvas, the projects' order and the chosen work icons.
 *  With a Beyin chat: `beyinChat` whether its chat stands open on the right and `beyinWidth` its width (0: the screen's own). */
export interface UltraSettings { chats: string[]
  /** Chats the user took out of Ultra Takip: they do not come back on their own (2026-11-23). */
  left?: string[]; view: UltraView; places: Record<string, { x: number; y: number }>; order: string[]; icons: Record<string, string>; beyinChat: boolean; beyinWidth: number
  /** The free canvas's "Grupla": each chat group's nodes in a frame of their own (off: every node free on its own). */
  framed?: boolean
  /** The side the big chat panel stands on (Ultra Takip's chat list, 2026-11-20); right unless "left". */
  chatSide?: 'left' | 'right' }
/** Chats the user picked from any project to see on one screen (Havuz); taking a chat out deletes nothing. */
export interface WorkPool { id: string; title: string; chats: string[]; createdAt: string; updatedAt: string }
export interface Notice {
  id: string; sessionId: string; name: string; kind: string; text: string; at: string
}
export interface Operation { id: string; text: string; status: string; result?: string; at: string; }
export interface Settings { chatResultTheme?: 'liste' | 'kartlar' | 'oncelik' | 'cizgi' | 'sade'; chatResultDensity?: 'comfortable' | 'compact'; appearance?: Appearance; colorScheme?: ColorScheme; accentColor?: string; defaultAgent: AgentId; defaultBypass: boolean; terminalFontSize?: number; terminalAppearance?: 'focus' | 'original'; uiZoom?: Partial<Record<'workspace' | 'chats' | 'chat', number>>; chatWindows?: string[]; theme?: ThemeId; kurgu?: Kurgu; palettes?: Record<string, Palette>; chatStyle?: ChatStyle; language?: 'tr' | 'en'; workspaceRoute?: string | null; selectedId?: string | null; coordinatorEffort?: 'medium' | 'high'; coordinatorAgent?: 'claude' | 'codex'; voiceName?: string; voiceStyle?: string; notifications?: boolean; beyinNotify?: boolean; resumeInterruptedChats?: boolean; snapHotkey?: boolean; lightMode?: boolean; chatsDocked?: boolean; claudeView?: 'gui' | 'terminal'; codexView?: 'gui' | 'terminal'; claudeChatTheme?: boolean; codexChatTheme?: boolean; kimiChatTheme?: boolean; roles?: AgentRole[]; workTypes?: WorkType[]; mcpAllow?: string[] | null; aiTitles?: boolean; aiSummaries?: boolean; aiSuggestions?: boolean; aiJournal?: boolean; aiRecords?: boolean; chatTags?: ChatTagSettings; ultra?: Partial<UltraSettings> }
/** A kind of work and the agent, model, effort and MCP servers it uses (null = every server). */
export interface WorkType { id: string; name: string; description: string; agent: 'claude' | 'codex'; model: string; effort: string; permissionMode: string; mcp: string[]; skill: string; message: string }
export interface AgentRole { id: string; name: string; agent: 'claude' | 'codex'; model: string; effort: string; mcp: string[] | null; permissionMode?: string }
export interface VoiceOwner { clientId: string; surface: 'chats' | 'workspace' }
export interface FileEntry { name: string; path: string; directory: boolean; size: number; modifiedAt: string | null }
export interface Folder { path: string; parent: string; entries: FileEntry[]; truncated: boolean; mode: string }
export interface Preview { path: string; name: string; size: number; kind: 'document' | 'image' | 'video' | 'audio' | 'text' | 'unsupported'; url?: string; text?: string; revision?: string; reason?: string }
export interface DesktopState {
  ready: boolean; connected: boolean; error: string | null; repo: string; contentBase: string
  /** The folder chats without a project work in (made with the first one). */
  scratch?: string
  agents: AgentInfo[]; sessions: ChatSession[]; selectedId: string | null; notices: Notice[]
  settings: Settings; coordinator: string; voice: { configured: boolean; owner: VoiceOwner | null }
  operations: Operation[]; preview: Preview | null
  voiceHistory: { id: string; at: string; captions: { role: 'user' | 'assistant'; text: string; start: number; end: number }[] }[]
}
export interface ServiceEvent {
  type: string; id?: string; data?: string; sequence?: number; session?: ChatSession; sessions?: ChatSession[]
  selectedId?: string; sessionId?: string; state?: string; error?: string; notice?: Notice
  /** On a selection: the service moved it because the picked chat closed. */
  closed?: boolean
  operation?: Operation; settings?: Settings; owner?: VoiceOwner | null; window?: string; route?: string; preview?: Preview; dock?: boolean; newChat?: { cwd?: string; attach?: string[] }; cardId?: string
  /** Screenshots (snap-pick, clipboard-image): see ScreenSnap.tsx. */
  path?: string; name?: string; surface?: string; seq?: number; at?: string
  file?: string; prompt?: string; sent?: boolean; fallback?: boolean; run?: BuildRun
  /** Read-only performance profile progress (desktop/service/perf.mjs); `profile` arrives with state 'done'. */
  perf?: PerfUpdate
  networks?: WorkNet[]
  /** Chat groups the service removed because no chat was left in them (chat-layout.mjs). */
  swept?: { id: string; place: string; title: string; glyph?: string; emoji?: string; color?: string; initials?: boolean }[]
  pools?: WorkPool[]
}
/** One build → run attempt for a project (desktop/service/builds.mjs). */
export interface BuildRun {
  id: string; projectId: string; title: string; recipe: BuildRecipe
  state: 'running' | 'succeeded' | 'failed' | 'cancelled'; stage: 'checking' | 'building' | 'installing' | 'launching' | 'capturing'
  startedAt: string; endedAt: string | null; updatedAt?: string; error: string | null; summary: string[]; exitCode: number | null
  source: { commit: string | null; changes: number | null; label: string } | null
  artifact: { path: string; size: number; modified: string; sha256: string; fresh: boolean } | null
  device: { serial: string; model: string; emulator: boolean } | null; package?: string | null; screenshot: string | null; unbuilt?: boolean
}
export interface BuildRecipe {
  build: { command: string; output: string; timeoutMinutes: number }
  run: { target: 'none' | 'android'; serial: string; capture: boolean; waitSeconds: number }
}
export type AssetStage = 'concept' | 'source' | 'export' | 'prefab' | 'evidence'
export interface AssetCheck { format: string; triangles?: number; materials?: number; textures?: number; largestTexture?: number | null; missingFiles?: string[]; rig?: boolean; animations?: number; size?: number[] | null; hint?: boolean; references?: number; brokenReferences?: string[]; valid?: boolean; width?: number; height?: number; error?: string }
export interface AssetVersion { id: string; stage: AssetStage; number: number; path: string; sha256: string; size: number; modified: string; at: string; from: string | null; note: string; build: string | null; tool?: string | null; job?: string | null; prompt?: string | null; check?: AssetCheck; state?: 'ok' | 'changed' | 'missing'; findings?: string[] }
/** One asset in a project's register (desktop/service/assets.mjs), with live file state. */
export interface Asset {
  id: string; name: string; kind: string; created: string
  budget: { triangles?: number; materials?: number; textureSize?: number; heightMin?: number; heightMax?: number; rig?: boolean }
  versions: AssetVersion[]; approved: Partial<Record<AssetStage, { version: string; sha256: string; at: string }>>; inGame: { version: string; sha256: string; at: string } | null
  status: Record<AssetStage, { latest: string | null; approved: string | null; approvalValid: boolean; newerThanApproved: boolean }>
  inGameState: 'ok' | 'changed' | 'missing' | 'unknown' | null; noSource: boolean
}
/** One step of a performance profile run; the saved profile's full shape is in PerfPanel.tsx. */
export interface PerfUpdate {
  id: string; state: 'starting' | 'sampling' | 'done' | 'failed' | 'cancelled'; serial: string; package: string
  seconds?: number; elapsed?: number; frames?: number; fps?: number | null; error?: string | null; profile?: unknown
}
/** A review state plus independent personal labels. Old colour IDs remain compatible. */
export type ChatTag = 'blue' | 'reference' | `mf-${string}`
export type BuiltInMark = 'yellow' | 'green' | 'blue' | 'cyan' | 'red' | 'reference' | 'blocked' | 'dropped'
export type ChatMark = BuiltInMark | `ms-${string}` | `mf-${string}`
export type ChatTopView = 'icons' | 'agent' | 'strip' | 'inline'
export type ChatListView = 'off' | 'lines' | 'chips'
export interface ChatLabelGroup { id: string; name: string; glyph: string; multi: boolean; builtin?: boolean; off?: boolean }
export interface ChatLabel { id: string; group: string; name: string; glyph: string; color: string; project?: string; archived?: boolean }
export interface ChatMarkStyle { name?: string; glyph?: string; color?: string }
export interface CustomChatMark { id: `ms-${string}` | `mf-${string}`; name: string; glyph: string; color: string; archived?: boolean }
export interface ChatTagSettings { marks?: Partial<Record<BuiltInMark, ChatMarkStyle>>; customMarks?: CustomChatMark[]; top: ChatTopView; list: ChatListView; topNames?: boolean; topCompact?: boolean; topGroups?: string[]; listNames?: boolean; listGroups: string[]; groups: ChatLabelGroup[]; labels: ChatLabel[]; views: { id: string; name: string; filters: Record<string, string[]> }[] }
/** A build or run an agent did: what it ran, whether it worked and, when not, its first error line. */
export interface RunResult { kind: 'build' | 'run'; command: string; ok: boolean; error: string | null }
