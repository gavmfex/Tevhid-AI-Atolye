// What a chat is doing right now, in one short Turkish line (2026-12-10): shown beside its coloured state in the
// chat list and on Ultra Takip. It comes from the agent's latest tool call; a to-do list's step in progress wins,
// because the agent wrote that line for the user itself.

const base = value => String(value || '').replace(/\\/g, '/').split('/').filter(Boolean).pop() || '';
const squash = (value, limit = 60) => { const text = String(value || '').replace(/\s+/g, ' ').trim(); return text.length > limit ? `${text.slice(0, limit - 1)}…` : text; };

/** The line for one tool call, or '' when it says nothing worth showing. */
export function doingLine(name, input = {}) {
  const value = input && typeof input === 'object' ? input : {};
  const tool = String(name || '');
  if (tool === 'TodoWrite') {
    const step = (Array.isArray(value.todos) ? value.todos : []).find(item => item?.status === 'in_progress');
    return step ? squash(step.activeForm || step.content) : '';
  }
  if (['Edit', 'MultiEdit', 'Write', 'NotebookEdit'].includes(tool)) return `Düzenliyor: ${squash(base(value.file_path || value.notebook_path), 50)}`;
  if (tool === 'Read') return `Okuyor: ${squash(base(value.file_path), 50)}`;
  if (tool === 'Bash' || tool === 'PowerShell') return `Komut: ${squash(value.description || value.command, 50)}`;
  if (tool === 'Grep' || tool === 'Glob') return `Arıyor: ${squash(value.pattern, 50)}`;
  if (tool === 'WebFetch' || tool === 'WebSearch') return `Web: ${squash(value.query || value.url, 50)}`;
  if (tool === 'Task' || tool === 'Agent') return `Yardımcı: ${squash(value.description, 50)}`;
  if (tool === 'AskUserQuestion') return 'Sana soru soruyor';
  if (tool === 'ExitPlanMode') return 'Planını onayına sunuyor';
  const mcp = /^mcp__([^_]+(?:_[^_]+)*)__(.+)$/.exec(tool);
  if (mcp) return `Araç: ${squash(mcp[2].replace(/_/g, ' '), 40)}`;
  return tool ? `Araç: ${squash(tool, 40)}` : '';
}
