import { useState, type CSSProperties } from 'react'
import type { WorkspaceEntity } from '../types'
import { api, reportError } from './client'
import { Icon } from './Icons'
import ProjectMark from './ProjectMark'
import { reportHash } from './workReportRoute'
import { dayCount, useReportWeek, useReportWeeks, type ReportDay, type ReportFull, type ReportWeek } from './workReportData'
import { t } from '../i18n'
import './work-report.css'

// İş raporu (#/is-raporu[/<monday>]): the user's weekly report, one file per week in workspace/is-raporu that Beyin
// writes each evening (desktop/service/is-raporu.mjs). Weeks on the left stay in view while the report scrolls; the
// chosen week's days are tabs (today open), its project groups in the middle and the week's summary on the right.
// Look: workspace/maketler/atolye/rapor-is-raporu-hafta-listesi.html ("Hafta listesi", approved 2026-11-27).

const TONES = ['#ffca56', '#ff947e', '#ed9bc5', '#b4a5ff', '#78b4f5', '#75ddd0', '#9ed58c']
const toneOf = (name: string) => TONES[[...name].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7) % TONES.length]
const SHORT_DAYS = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt']
const dateOf = (id: string) => new Date(`${id}T12:00:00`)
const stamp = (at: string) => new Date(at).toLocaleString('tr-TR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
const fold = (text: string) => text.toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ').trim()

function GroupMark({ name, projects, size }: { name: string; projects: WorkspaceEntity[]; size: number }) {
  const project = projects.find(item => fold(item.title) === fold(name))
  if (project) return <span className="wr-mark wr-mark-project"><ProjectMark entity={project} size={size} /></span>
  return <span className="wr-mark" style={{ '--tone': toneOf(name || '-'), width: size, height: size } as CSSProperties}><Icon name={name ? 'folder' : 'list'} size={Math.round(size * 0.58)} /></span>
}

function DayTabs({ days, today, chosen, onChoose }: { days: ReportDay[]; today: string; chosen: number; onChoose: (index: number) => void }) {
  return <div className="wr-days" role="tablist" aria-label={t('Days of the week')}>
    {days.map((day, index) => {
      const date = day.date ? dateOf(day.date) : null
      const name = date ? `${date.getDate()} ${date.toLocaleDateString('tr-TR', { month: 'short' })}` : day.heading
      const sub = [date ? SHORT_DAYS[date.getDay()] : '', day.date === today ? t('Today') : ''].filter(Boolean).join(' · ')
      const count = dayCount(day)
      return <button type="button" role="tab" key={`${day.heading}-${index}`} aria-selected={index === chosen} className={`wr-day${count ? '' : ' empty'}`} onClick={() => onChoose(index)} title={day.heading}>
        <span>{name}</span><small>{sub || (count ? t('{count} lines', { count }) : '')}</small>
      </button>
    })}
  </div>
}

function DayView({ day, today, projects }: { day: ReportDay; today: string; projects: WorkspaceEntity[] }) {
  const count = dayCount(day)
  return <div className="wr-day-view" role="tabpanel" aria-label={day.heading}>
    <header className="wr-day-head"><h2>{day.heading}</h2><span>{t('{count} lines', { count })}</span></header>
    {count === 0 ? <p className="wr-empty-day">{day.date === today ? t('No lines for today yet.') : t('No lines were written for this day.')}</p>
      : day.groups.filter(group => group.items.length).map((group, index) => <section className="wr-group" key={`${group.name}-${index}`}>
        <h3><GroupMark name={group.name} projects={projects} size={22} /><span className="wr-group-name">{group.name || t('Other')}</span><span className="wr-group-count">{group.items.length}</span></h3>
        <ul>{group.items.map((item, line) => <li key={line}>{item.lead && <><strong>{item.lead}</strong>{item.text ? ': ' : ''}</>}{item.text}</li>)}</ul>
      </section>)}
  </div>
}

function WeekSummary({ week, projects }: { week: ReportFull; projects: WorkspaceEntity[] }) {
  const totals = new Map<string, number>()
  for (const day of week.days) for (const group of day.groups) if (group.items.length) totals.set(group.name || t('Other'), (totals.get(group.name || t('Other')) ?? 0) + group.items.length)
  const rows = [...totals].sort((a, b) => b[1] - a[1])
  const days = week.days.filter(day => dayCount(day) > 0).length
  return <aside className="wr-summary" aria-label={t('Week summary')}>
    <h2>{t('Week summary')}</h2>
    <div className="wr-totals"><span><b>{week.count}</b><small>{t('lines')}</small></span><span><b>{days}</b><small>{t('days written')}</small></span></div>
    {rows.length > 0 && <ul className="wr-totals-list">{rows.map(([name, count]) => <li key={name}><GroupMark name={name} projects={projects} size={20} /><span>{name}</span><b>{count}</b></li>)}</ul>}
    {week.summary.length > 0 && <div className="wr-summary-notes">{week.summary.map((line, index) => <p key={index}>{line}</p>)}</div>}
  </aside>
}

function WeekList({ weeks, chosen }: { weeks: ReportWeek[]; chosen: string }) {
  const years = [...new Set(weeks.map(week => week.id.slice(0, 4)))]
  return <nav className="wr-weeks" aria-label={t('Weeks')}>
    {years.map((year, index) => <div key={year} className="wr-year">
      <h2>{index === 0 ? t('Weeks') : ''}<span>{year}</span></h2>
      <div className="wr-week-stack">{weeks.filter(week => week.id.startsWith(year)).map(week => <a key={week.id} className={`wr-week${week.current ? ' current' : ''}`} href={reportHash(week.current ? undefined : week.id)} aria-current={week.id === chosen ? 'page' : undefined}>
        <Icon name={week.current ? 'doc' : 'history'} size={16} />
        <span><b>{week.label}</b><small>{week.current ? t('This week') : t('{count} lines', { count: week.count })}</small></span>
        {week.id === chosen && <Icon name="check" size={14} className="wr-week-check" />}
      </a>)}</div>
    </div>)}
  </nav>
}

function WeekBody({ week, projects }: { week: ReportFull; projects: WorkspaceEntity[] }) {
  const todayAt = week.days.findIndex(day => day.date === week.today)
  const lastWritten = week.days.reduce((found, day, index) => dayCount(day) ? index : found, -1)
  const [chosen, setChosen] = useState(todayAt >= 0 ? todayAt : Math.max(0, lastWritten))
  const day = week.days[Math.min(chosen, week.days.length - 1)]
  return <>
    <div className="wr-reading">
      {week.missing && <p className="wr-missing">{t('Nothing has been written for this week yet. Beyin writes the day’s work here each evening.')}</p>}
      <DayTabs days={week.days} today={week.today} chosen={chosen} onChoose={setChosen} />
      {day && <DayView day={day} today={week.today} projects={projects} />}
    </div>
    <WeekSummary week={week} projects={projects} />
  </>
}

export default function WorkReport({ week: wanted, projects }: { week: string; projects: WorkspaceEntity[] }) {
  const weeks = useReportWeeks()
  const id = wanted || weeks?.current || ''
  const week = useReportWeek(id)
  const [copied, setCopied] = useState(false)
  const copy = () => { if (week) navigator.clipboard.writeText(week.text || '').then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1600) }).catch(reportError) }
  const reveal = () => { if (week && !week.missing) api('/reveal', { path: week.file }).catch(reportError) }
  const shown = week && week.id === id ? week : null
  return <div className="wr-root">
    <header className="wr-head">
      <nav className="wr-back" aria-label={t('Where you are')}><a href="#/"><Icon name="back" size={13} />{t('Home page')}</a><span>/</span><a href={reportHash()}>{t('Work report')}</a></nav>
      <div className="wr-title">
        <span className="wr-title-icon"><Icon name="doc" size={22} /></span>
        <div><h1>{shown?.title ?? (weeks?.weeks.find(item => item.id === id)?.title || t('Work report'))}</h1>
          <p><Icon name="clock" size={13} />{shown?.updated ? t('Last update · {when}', { when: stamp(shown.updated) }) : t('Not written yet')}</p></div>
        <div className="wr-actions">
          <button type="button" className="wr-btn" onClick={reveal} disabled={!shown || shown.missing} title={shown?.file}><Icon name="folder" size={15} />{t('Show the file')}</button>
          <button type="button" className="wr-btn wr-primary" onClick={copy} disabled={!shown || shown.missing}><Icon name={copied ? 'check' : 'clipboard'} size={15} />{copied ? t('Copied') : t('Copy the week')}</button>
        </div>
      </div>
    </header>
    <div className="wr-body">
      {weeks ? <WeekList weeks={weeks.weeks.some(item => item.id === id) || !id ? weeks.weeks : [...weeks.weeks, { id, label: id, title: id, count: 0, updated: null, current: false, missing: true }].sort((a, b) => b.id.localeCompare(a.id))} chosen={id} /> : <nav className="wr-weeks" />}
      {shown ? <WeekBody key={shown.id} week={shown} projects={projects} />
        : week === null || weeks === null ? <p className="wr-missing">{t('The work report could not be read. It comes back when the connection does.')}</p>
          : <p className="wr-loading">{t('Loading…')}</p>}
    </div>
  </div>
}
