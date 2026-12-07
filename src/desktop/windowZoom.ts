import { useEffect } from 'react'
import { api, desktopState, reportError, surface, useDesktop, windowAction, windowLabel } from './client'

// Ctrl + / Ctrl − / Ctrl 0 make everything in the window bigger or smaller, like Claude's app. WebView2
// zooms natively, so the layout reflows (CSS zoom would stretch the full-height screens). Each window
// keeps its own size in Settings: the window's address, and so its storage, changes every run.
const STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2]

const step = (current: number, direction: number) => {
  if (direction === 0) return 1
  const index = STEPS.findIndex(value => value >= current - 0.001)
  const at = index < 0 ? STEPS.length - 1 : index
  const next = direction > 0 ? (STEPS[at] > current + 0.001 ? at : at + 1) : at - 1
  return STEPS[Math.max(0, Math.min(STEPS.length - 1, next))]
}

// Keys by the character they type, so Turkish and US keyboards both work; the numpad by its code.
const direction = (event: KeyboardEvent) => {
  if (event.key === '+' || event.key === '=' || event.code === 'NumpadAdd') return 1
  if (event.key === '-' || event.code === 'NumpadSubtract') return -1
  if (event.key === '0' || event.code === 'Numpad0') return 0
  return null
}

export function useWindowZoom() {
  const state = useDesktop()
  const zoom = state.settings.uiZoom?.[surface] ?? 1
  useEffect(() => { if (state.ready) windowAction(windowLabel, 'zoom', zoom) }, [state.ready, zoom])
  useEffect(() => {
    // Capture first, so a terminal or a zoomable screen (Work net, image viewer) does not take the key too.
    const key = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey || event.metaKey) return
      const change = direction(event)
      if (change === null) return
      event.preventDefault(); event.stopPropagation()
      const { settings } = desktopState()
      const current = settings.uiZoom?.[surface] ?? 1
      const next = step(current, change)
      if (next === current) return
      windowAction(windowLabel, 'zoom', next)
      api('/settings', { uiZoom: { ...settings.uiZoom, [surface]: next } }).catch(reportError)
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [])
}
