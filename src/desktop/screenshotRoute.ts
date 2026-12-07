// Ekran görüntüleri ekranının adresi; ekranın kendisi (Screenshots.tsx) tembel yüklenir.

export const SCREENSHOTS_ID = 'ekran-goruntuleri'
/** #/ekran-goruntuleri[/<YYYY-MM-DD>] — the day is the local date the files were saved on. */
export const screenshotHash = (day?: string) => `#/${SCREENSHOTS_ID}${day ? `/${day}` : ''}`
/** null = not on the Screenshots screen; otherwise the open day ('' for the day list). */
export function screenshotFromHash(): { day: string } | null {
  const match = /^#\/?ekran-goruntuleri(?:\/(\d{4}-\d{2}-\d{2}))?\/?(?:\?.*)?$/.exec(window.location.hash)
  return match ? { day: match[1] ?? '' } : null
}
