import { Icon } from './Icons'
import { reportHash } from './workReportRoute'
import { dayCount, useReportWeek, useReportWeeks } from './workReportData'
import { t } from '../i18n'
import './work-report.css'

const clock = (at: string) => new Date(at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })
const shortDay = (at: string) => new Date(at).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' })

/** Home page: the small İş raporu card (this week, today's lines and the last update); a click opens the report. */
export default function WorkReportCard() {
  const weeks = useReportWeeks()
  const current = weeks?.current ?? ''
  const week = useReportWeek(current)
  const label = weeks?.weeks.find(item => item.id === current)?.label
  const today = week?.days.find(day => day.date === week.today)
  const updated = week?.updated
  const line = !weeks || !week ? t('Loading…')
    : week.missing ? t('No lines this week yet')
      : [label, t('Today {count} lines', { count: today ? dayCount(today) : 0 }), updated && (new Date(updated).toDateString() === new Date().toDateString() ? clock(updated) : shortDay(updated))].filter(Boolean).join(' · ')
  return <a className="hs-card wr-card" href={reportHash()} aria-label={t('Open the work report')}>
    <span className="wr-card-icon"><Icon name="doc" size={19} /></span>
    <span className="wr-card-text"><b>{t('Work report')}</b><small>{line}</small></span>
    <Icon name="arrow" size={16} className="wr-card-arrow" />
  </a>
}
