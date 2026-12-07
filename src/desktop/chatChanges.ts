import { t } from '../i18n'

// What a visual chat's turns did to files, as in Claude Code's "+12 −1" under a turn and its diff view.
// Claude Code reports each edit with line numbers (the service keeps it as `patch`); older edits and
// Codex's file changes are read from the tool call itself.

export type Hunk = { oldStart: number; newStart: number; lines: string[] }
export type Patch = { created: boolean; added: number; deleted: number; hunks: Hunk[]; cut: boolean }
export type FileChange = { path: string; added: number; deleted: number; created: boolean; hunks: Hunk[]; cut: boolean; numbered: boolean }
type BlockLike = { type: string; name?: string; input?: Record<string, unknown> | null; patch?: Patch; isError?: boolean; done?: boolean }
type MessageLike = { id: string; role: string; blocks?: BlockLike[] }
export type DiffComment = { id: string; path: string; line: number | null; kind: 'add' | 'del' | 'ctx'; code: string; text: string }
export type Turn = { id: string; prompt: string | null; at: string; last: string; changes: FileChange[]; added: number; deleted: number }

const split = (text: unknown) => String(text ?? '').replace(/\r\n/g, '\n').split('\n')

/** An edit without line numbers: what it took out and put in, leaving out the lines both share at the ends. */
function guess(before: string, after: string, created = false): Patch {
  const old = before ? split(before) : [], next = after ? split(after.replace(/\n$/, '')) : []
  let start = 0
  while (start < old.length && start < next.length && old[start] === next[start]) start++
  let end = 0
  while (end < old.length - start && end < next.length - start && old[old.length - 1 - end] === next[next.length - 1 - end]) end++
  const removed = old.slice(start, old.length - end), added = next.slice(start, next.length - end)
  return { created, added: added.length, deleted: removed.length, cut: false, hunks: [{ oldStart: 0, newStart: 0, lines: [...removed.map(line => `-${line}`), ...added.map(line => `+${line}`)] }] }
}

/** Codex reports a file change as a unified diff. */
function parseDiff(diff: string): Patch & { numbered: boolean } {
  const hunks: Hunk[] = []
  let added = 0, deleted = 0, current: Hunk | null = null
  for (const line of split(diff)) {
    const head = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (head) { current = { oldStart: Number(head[1]), newStart: Number(head[2]), lines: [] }; hunks.push(current); continue }
    if (/^(?:---|\+\+\+|diff |index |\\)/.test(line)) continue
    if (!/^[ +-]/.test(line)) continue
    if (!current) { current = { oldStart: 0, newStart: 0, lines: [] }; hunks.push(current) }
    current.lines.push(line)
    if (line.startsWith('+')) added++; else if (line.startsWith('-')) deleted++
  }
  return { created: false, added, deleted, hunks, cut: false, numbered: hunks.some(hunk => hunk.newStart > 0) }
}

function patchesOf(block: BlockLike): { path: string; patch: Patch; numbered: boolean }[] {
  if (block.type !== 'tool' || block.isError || block.done === false) return []
  const input = block.input || {}, file = typeof input.file_path === 'string' ? input.file_path : ''
  if (block.patch && file) return [{ path: file, patch: block.patch, numbered: block.patch.hunks.some(hunk => hunk.newStart > 0 || hunk.oldStart > 0) }]
  if (block.name === 'Edit' && file) return [{ path: file, patch: guess(String(input.old_string ?? ''), String(input.new_string ?? '')), numbered: false }]
  if (block.name === 'MultiEdit' && file && Array.isArray(input.edits)) return (input.edits as Record<string, unknown>[]).map(edit => ({ path: file, patch: guess(String(edit.old_string ?? ''), String(edit.new_string ?? '')), numbered: false }))
  if (block.name === 'Write' && file) return [{ path: file, patch: guess('', String(input.content ?? '')), numbered: false }]
  if (block.name === 'FileChange' && Array.isArray(input.changes)) return (input.changes as { path?: string; diff?: string }[]).flatMap(change => {
    if (typeof change.path !== 'string') return []
    const { numbered, ...patch } = parseDiff(String(change.diff || ''))
    return [{ path: change.path, patch, numbered }]
  })
  return []
}

const key = (file: string) => file.replace(/\\/g, '/').toLowerCase()

/** Every file the messages changed, in the order first touched; a file's edits follow one another. */
export function changesOf(messages: MessageLike[]): FileChange[] {
  const files = new Map<string, FileChange>()
  for (const message of messages) for (const block of message.blocks || []) for (const { path, patch, numbered } of patchesOf(block)) {
    const kept = files.get(key(path))
    if (!kept) { files.set(key(path), { path, added: patch.added, deleted: patch.deleted, created: patch.created, hunks: [...patch.hunks], cut: patch.cut, numbered }); continue }
    kept.added += patch.added; kept.deleted += patch.deleted; kept.hunks.push(...patch.hunks); kept.cut ||= patch.cut; kept.numbered &&= numbered
  }
  return [...files.values()]
}

/** The chat's turns that changed files: from one of the user's messages to the next, with the last answer of each. */
export function turnsOf(messages: (MessageLike & { text?: string; at: string })[]): Turn[] {
  const turns: Turn[] = []
  let start = 0
  const close = (end: number) => {
    const part = messages.slice(start, end), last = [...part].reverse().find(message => message.role === 'assistant')
    if (!last) return
    const changes = changesOf(part)
    if (!changes.length) return
    const first = part[0]
    turns.push({ id: first.id, prompt: first.role === 'user' ? first.text || '' : null, at: first.at, last: last.id, changes, added: changes.reduce((sum, file) => sum + file.added, 0), deleted: changes.reduce((sum, file) => sum + file.deleted, 0) })
  }
  messages.forEach((message, index) => { if (message.role === 'user' && index > start) { close(index); start = index } })
  close(messages.length)
  return turns
}

/** A path as the chat shows it: inside the chat's folder it is relative, with forward slashes. */
export function shortPath(file: string, cwd: string) {
  const full = file.replace(/\\/g, '/'), root = cwd.replace(/\\/g, '/').replace(/\/$/, '')
  return full.toLowerCase().startsWith(`${root.toLowerCase()}/`) ? full.slice(root.length + 1) : full
}

/** The comments as one message for the agent: where each one is, the line it is about, and what to do. */
export function commentMessage(comments: DiffComment[], cwd: string) {
  return [t('My comments on the changes:'), '', ...comments.flatMap(comment => {
    const place = `${shortPath(comment.path, cwd)}${comment.line ? `:${comment.line}` : ''}`
    const code = comment.code.trim() ? ` — ${comment.kind === 'del' ? t('removed line') + ': ' : ''}\`${comment.code.trim().slice(0, 160)}\`` : ''
    return [`- \`${place}\`${code}`, `  ${comment.text.replace(/\n/g, '\n  ')}`]
  })].join('\n')
}
