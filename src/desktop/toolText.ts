import { t } from '../i18n'
import { commandText } from '../i18n/commands'

// A tool call in words, for a visual chat (AgentChat.tsx) and the Work net desk (WorkDesk.tsx).

export const base = (value: unknown) => String(value || '').split(/[\\/]/).filter(Boolean).pop() || String(value || '')
export const firstLine = (value: unknown, limit = 90) => { const line = String(value || '').split('\n')[0]; return line.length > limit ? line.slice(0, limit - 1) + '…' : line }

/** One-line description of a tool call, e.g. "Edited · Player.cs". */
export function describeTool(name: string, input: Record<string, unknown> | null): { icon: string; label: string; detail: string } {
  const value = input || {}
  if (name === 'Read') return { icon: 'files', label: t('Read'), detail: base(value.file_path) }
  if (name === 'Write') return { icon: 'files', label: t('Wrote'), detail: base(value.file_path) }
  if (name === 'Edit' || name === 'MultiEdit' || name === 'NotebookEdit') return { icon: 'files', label: t('Edited'), detail: base(value.file_path || value.notebook_path) }
  if (name === 'Bash' || name === 'PowerShell') return { icon: 'terminal', label: t('Command'), detail: firstLine(value.description || value.command) }
  if (name === 'Grep') return { icon: 'search', label: t('Searched'), detail: firstLine(value.pattern) }
  if (name === 'Glob') return { icon: 'search', label: t('Found files'), detail: firstLine(value.pattern) }
  if (name === 'WebFetch') return { icon: 'external', label: t('Opened page'), detail: firstLine(value.url) }
  if (name === 'WebSearch') return { icon: 'search', label: t('Web search'), detail: firstLine(value.query) }
  if (name === 'ImageGeneration') return { icon: 'bolt', label: t('Image generation'), detail: firstLine(value.prompt) }
  if (name === 'Task' || name === 'Agent') return { icon: 'chats', label: t('Sub-agent'), detail: firstLine(value.description || value.prompt) }
  if (name === 'TodoWrite') return { icon: 'clean', label: t('To-do list'), detail: '' }
  if (name === 'FileChange') { const changes = Array.isArray(value.changes) ? value.changes as { path: string }[] : []; return { icon: 'files', label: t('Changed files'), detail: changes.length > 1 ? `${base(changes[0]?.path)} +${changes.length - 1}` : base(changes[0]?.path) } }
  if (name === 'ExitPlanMode') return { icon: 'arrow', label: t('Plan ready'), detail: '' }
  if (name === 'Skill') { const skill = String(value.skill || value.command || ''); return { icon: 'skills', label: t('Skill'), detail: commandText(skill)?.title || skill } }
  if (name === 'ToolSearch') return { icon: 'search', label: t('Loaded tools'), detail: firstLine(value.query) }
  if (name === 'AskUserQuestion') return { icon: 'chats', label: t('Question for you'), detail: '' }
  if (name === 'BashOutput' || name === 'TaskOutput') return { icon: 'terminal', label: t('Command output'), detail: '' }
  if (name === 'KillShell' || name === 'KillBash' || name === 'TaskStop') return { icon: 'stop', label: t('Stopped a command'), detail: '' }
  if (name === 'EnterPlanMode') return { icon: 'arrow', label: t('Planning'), detail: '' }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name)
  if (mcp) return { icon: 'mcp', label: `MCP · ${mcp[1]}`, detail: mcp[2].replace(/_/g, ' ') }
  return { icon: 'terminal', label: name, detail: firstLine(value.description || value.file_path || value.command || '') }
}

// What a pending request asks for, in the present: "Write a file" rather than "Wrote".
const requestLabels: Record<string, string> = { FileChange: 'Change files', Read: 'Read a file', Write: 'Write a file', Edit: 'Edit a file', MultiEdit: 'Edit a file', NotebookEdit: 'Edit a notebook', Bash: 'Run a command', PowerShell: 'Run a command', WebFetch: 'Open a web page', WebSearch: 'Search the web', Task: 'Start a sub-agent', Agent: 'Start a sub-agent', Glob: 'List files', Grep: 'Search in files' }
export const requestLabel = (name: string, fallback: string) => requestLabels[name] ? t(requestLabels[name]) : fallback
