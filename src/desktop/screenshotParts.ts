// Shared pieces of the Screenshots screen (Screenshots.tsx) and Telefon Ekranı (PhoneScreen.tsx): the files in
// inbox/attachments, their kinds and how dates and sizes read.
import { useCallback, useEffect, useState } from 'react'
import { t } from '../i18n'
import type { ServiceEvent } from './types'
import { api, onServiceEvent } from './client'

export type Kind = 'capture' | 'marked' | 'pasted' | 'recording' | 'frames' | 'phone'
export interface Shot { name: string; path: string; url: string; folder: string; kind: Kind; size: number; modifiedAt: string }
export const KINDS: Record<Kind, { label: string; color: string }> = {
  capture: { label: 'Area capture', color: '#38bdf8' },
  phone: { label: 'Phone', color: '#22c55e' },
  marked: { label: 'Marked up', color: '#f59e0b' },
  pasted: { label: 'Pasted', color: '#a78bfa' },
  recording: { label: 'Recording', color: '#f472b6' },
  frames: { label: 'Recording frames', color: '#f472b6' },
}
export const ACCENT = '#38bdf8'
const message = (value: unknown) => value instanceof Error ? value.message : String(value)
const pad = (value: number) => String(value).padStart(2, '0')
/** The local date a file was saved on; the folders on disk are named by the UTC date. */
export const dayOf = (iso: string) => { const date = new Date(iso); return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` }
export function dayLabel(day: string) {
  const today = dayOf(new Date().toISOString()), yesterday = dayOf(new Date(Date.now() - 86400000).toISOString())
  if (day === today) return t('Today')
  if (day === yesterday) return t('Yesterday')
  const [year, month, date] = day.split('-').map(Number)
  return new Date(year, month - 1, date).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', weekday: 'long' })
}
export const sizeText = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024)).toLocaleString('tr-TR')} KB` : `${(bytes / (1024 * 1024)).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} MB`
export const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })
export const isVideo = (shot: Shot) => shot.kind === 'recording'

/** Every file, reloaded when one is saved or deleted on disk. */
export function useShots() {
  const [data, setData] = useState<{ folder: string; items: Shot[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => api<{ folder: string; items: Shot[] }>('/screenshots').then(value => { setData(value); setError(null) }, value => setError(message(value))), [])
  useEffect(() => {
    void load()
    let timer = 0
    const off = onServiceEvent((event: ServiceEvent) => { if (event.type === 'screenshots') { clearTimeout(timer); timer = window.setTimeout(() => void load(), 300) } })
    return () => { off(); clearTimeout(timer) }
  }, [load])
  return { data, error, reload: load }
}
