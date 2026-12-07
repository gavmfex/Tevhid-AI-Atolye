// İş raporu ekranının adresi: #/is-raporu (bu hafta) ya da #/is-raporu/<pazartesi> (o hafta). Ekranın kendisi
// (WorkReport.tsx) tembel yüklenir; ana sayfadaki küçük kart WorkReportCard.tsx'te.

export const REPORT_ID = 'is-raporu'
export const reportHash = (week?: string) => `#/${REPORT_ID}${week ? `/${week}` : ''}`
/** null = not on the screen; otherwise the week in the address ('' = this week). */
export function reportFromHash(): { week: string } | null {
  const match = /^#\/?is-raporu(?:\/(\d{4}-\d{2}-\d{2}))?\/?(?:\?.*)?$/.exec(window.location.hash)
  return match ? { week: match[1] ?? '' } : null
}
