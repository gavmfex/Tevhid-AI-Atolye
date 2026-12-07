import { t } from '../i18n'
import type { ClosingReport } from './types'

/** A working time in words: "1 h 20 min", "12 min", "40 s". */
export function spanText(ms: number) {
  const minutes = Math.round(ms / 60000)
  if (ms < 60000) return t('{n} s', { n: Math.round(ms / 1000) })
  return minutes < 60 ? t('{n} min', { n: minutes }) : minutes % 60 ? t('{h} h {m} min', { h: Math.floor(minutes / 60), m: minutes % 60 }) : t('{n} h', { n: minutes / 60 })
}

/** A closing report in one line for History: "12 min of work · ≈ $0.42 · 5 files changed". */
export function reportLine(report: ClosingReport) {
  return [report.spend.turns ? t('{span} of work', { span: spanText(report.spend.ms) }) : '', report.spend.usd > 0 ? `≈ $${report.spend.usd.toFixed(2)}` : '',
    t('{count} files changed', { count: report.fileCount })].filter(Boolean).join(' · ')
}
