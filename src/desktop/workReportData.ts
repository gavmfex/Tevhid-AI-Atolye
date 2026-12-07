import { useEffect, useState } from 'react'
import { api, onServiceEvent } from './client'

// The weekly work reports (desktop/service/is-raporu.mjs): one Markdown per week in workspace/is-raporu, written by
// Beyin, read here. Both hooks reload when a file there changes.
export type ReportWeek = { id: string; label: string; title: string; count: number; updated: string | null; current: boolean; missing?: boolean }
export type ReportWeeks = { today: string; current: string; dir: string; weeks: ReportWeek[] }
export type ReportItem = { lead: string; text: string }
export type ReportGroup = { name: string; items: ReportItem[] }
export type ReportDay = { heading: string; date: string | null; groups: ReportGroup[] }
export type ReportFull = {
  id: string; label: string; title: string; file: string; missing: boolean; updated: string | null; text: string; count: number; today: string
  /** The file's own "# …" line. */
  heading: string; note: string; days: ReportDay[]; summary: string[]
}

export const dayCount = (day: ReportDay) => day.groups.reduce((sum, group) => sum + group.items.length, 0)

function useLive<T>(load: () => Promise<T>, key: string) {
  const [value, setValue] = useState<T | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    const read = () => load().then(next => { if (live) setValue(next) }, () => { if (live) setValue(current => current ?? null) })
    void read()
    const stop = onServiceEvent(event => { if (event.type === 'is-raporu-changed' || event.type === 'connected') void read() })
    return () => { live = false; stop() }
    // `key` says when the request changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return value
}

/** The weeks, newest first (this week always there); undefined while loading, null when the service is away. */
export const useReportWeeks = () => useLive(() => api<ReportWeeks>('/is-raporu'), 'weeks')
/** One week in full. */
export const useReportWeek = (id: string) => useLive(() => api<ReportFull>(`/is-raporu/week?id=${encodeURIComponent(id)}`), id)
