// Plan Ağı ekranının adresi; ekranın kendisi (Plans.tsx) tembel yüklenir.

export const PLANS_ID = 'plan-agi'
export type PlanTab = 'fikir' | 'yol' | 'notlar'
export const PLAN_TABS: PlanTab[] = ['fikir', 'yol', 'notlar']
/** #/plan-agi[/<plan>[/<section | tab>[/<card>]]] */
export const planHash = (plan?: string, section?: string, card?: string) => `#/${PLANS_ID}${plan ? `/${plan}${section ? `/${section}${card ? `/${card}` : ''}` : ''}` : ''}`
/** null = not on the Plan Ağı screen; otherwise the open plan, section and card ('' = none). */
export function planFromHash(): { plan: string; section: string; card: string } | null {
  const match = /^#\/?plan-agi(?:\/([a-z0-9][a-z0-9-]*)(?:\/([\w-]+)(?:\/([\w-]+))?)?)?\/?(?:\?.*)?$/.exec(window.location.hash)
  return match ? { plan: match[1] ?? '', section: match[2] ?? '', card: match[3] ?? '' } : null
}
/** The tab a route names. A section whose id is the same word keeps the plain route, so an old link
 *  still opens it; the tab then answers to `_notlar`. */
export function planTabOf(part: string, sectionIds: string[]): PlanTab | null {
  const word = part.replace(/^_/, '') as PlanTab
  return PLAN_TABS.includes(word) && (part.startsWith('_') || !sectionIds.includes(part)) ? word : null
}
export const planTabHash = (plan: string, tab: PlanTab, sectionIds: string[]) => planHash(plan, tab === 'fikir' ? undefined : sectionIds.includes(tab) ? `_${tab}` : tab)
