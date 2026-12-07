// A question that carries its own context (2026-11-13, soru-karti-baglam.html option A): the agent writes a
// Markdown status summary, picture paths and links into the question text itself (Claude's AskUserQuestion
// `question`, Codex's request_user_input `question`), and the card shows that part above the choices.
// Only the display is split: the answer stays keyed by the original text. Since 2026-11-26 agents write the status
// and pictures in the reply before the question and keep only a short sentence here; older and longer questions still split.

export type QuestionParts = { context: string; question: string }

/** `## Soru` / `## ❓ Soru` / `## Question` / `## Kararın`: what follows is the question. */
const ASK_HEADING = /^#{1,6}\s*(?:❓\s*)?(?:soru|question|karar(?:ın)?|decision)\s*:?\s*$/iu
/** A leading `## 📊 Durum` the card already shows as its own label. */
const STATUS_HEADING = /^(?:#{1,6}\s*)?(?:📊\s*)?(?:\*\*)?(?:durum|status)(?:\*\*)?\s*:?\s*(?:\*\*)?\s*$/iu
const ENDS_ASKING = /[?？]\s*(?:\*\*|__)?\s*$/u

/** Lines outside fenced code, by index; a question mark inside code never makes a question. */
function proseLines(lines: string[]) {
  const prose: boolean[] = []
  let fenced = false
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; prose.push(false); continue }
    prose.push(!fenced)
  }
  return prose
}

const lastIndex = (lines: string[], test: (line: string, index: number) => boolean) => {
  for (let index = lines.length - 1; index >= 0; index--) if (test(lines[index], index)) return index
  return -1
}

const cleanQuestion = (line: string) => line.trim().replace(/^#{1,6}\s+/, '').replace(/^❓\s*/u, '').replace(/^(\*\*|__)(.+)\1$/, '$2').trim()
const cleanContext = (lines: string[]) => {
  const kept = lines.join('\n').trim().split('\n')
  if (kept.length > 1 && STATUS_HEADING.test(kept[0].trim())) kept.shift()
  return kept.join('\n').trim()
}

/**
 * Splits a question's text into the context shown above it and the question itself. A single line stays a plain
 * question as before. Otherwise the part after a `## Soru` heading is the question; without one, the last line
 * that asks (ends with ?) is, or else the last line; everything around it is the context.
 */
export function splitQuestion(text: string): QuestionParts {
  const plain = { context: '', question: text }
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n')
  if (lines.filter(line => line.trim()).length < 2) return plain
  const prose = proseLines(lines)
  const heading = lastIndex(lines, (line, index) => prose[index] && ASK_HEADING.test(line.trim()))
  if (heading >= 0) {
    const question = lines.slice(heading + 1).join('\n').trim()
    const context = cleanContext(lines.slice(0, heading))
    if (question && context) return { context, question: cleanQuestion(question) || question }
    if (question) return { context: '', question }
  }
  let at = lastIndex(lines, (line, index) => prose[index] && ENDS_ASKING.test(line))
  if (at < 0) at = lastIndex(lines, (line, index) => prose[index] && !!line.trim() && !/^\s*(?:!\[|[A-Za-z]:[\\/]|\/|atolye:\/\/)/.test(line))
  if (at < 0) return plain
  const context = cleanContext([...lines.slice(0, at), ...lines.slice(at + 1)])
  const question = cleanQuestion(lines[at])
  return context && question ? { context, question } : plain
}

/** A context is written line by line (Yapılan / Sonuç / Önerim): each line stays its own line, outside code. */
export function keepLines(text: string) {
  const lines = text.split('\n'), prose = proseLines(lines)
  return lines.map((line, index) => prose[index] && line.trim() && lines[index + 1]?.trim() && prose[index + 1] && !/\s{2}$|\\$/.test(line) ? `${line}  ` : line).join('\n')
}

/** The mark an agent puts on its recommended option ("… (Önerilen)"); the label is sent as written. */
const RECOMMENDED = /\s*\((?:önerilen|recommended)\)\s*$/iu
export const recommended = (label: string) => RECOMMENDED.test(label)
export const withoutMark = (label: string) => label.replace(RECOMMENDED, '')
