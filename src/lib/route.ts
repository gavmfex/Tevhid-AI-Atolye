// Hash routing: #/<entityId>/<stepIndex>. Step -1 uses the card's default.
// A "?…" after the path (e.g. #/prototipler?proje=<id>) is a screen's own filter, not part of the route.
// Plain <a href> hash links do the navigation; App listens to hashchange.

export interface Route {
  id: string | null
  step: number
}

/** A project's Assets screen: #/<entityId>/varliklar. */
export const ASSETS_STEP = -2
/** A project's Engine Room (rules and algorithms behind its games): #/<entityId>/motor. */
export const ENGINE_STEP = -3
/** A project's Reward Map (what stars and tasks unlock): #/<entityId>/odul. */
export const REWARDS_STEP = -4
/** A project's to-do list (issues sent to the AIs): #/<entityId>/yapilacaklar. */
export const ISSUES_STEP = -5
/** A project's plan: its roadmap, diagram and sections: #/<entityId>/plan. */
export const PLAN_STEP = -6
/** A project's chats: #/<entityId>/sohbetler. */
export const CHATS_STEP = -7
/** The cards, shelves and task board that were the home page before the Home screen: #/kartlar. */
export const CARDS_ID = 'kartlar'

export function parseHash(): Route {
  const raw = window.location.hash.replace(/^#\/?/, '').split('?')[0]
  if (!raw) return { id: null, step: -1 }
  const [id, stepRaw] = raw.split('/')
  const step = Number(stepRaw)
  return {
    id: (() => { try { return decodeURIComponent(id) } catch { return id } })(),
    step: stepRaw === 'varliklar' ? ASSETS_STEP : stepRaw === 'motor' ? ENGINE_STEP : stepRaw === 'odul' ? REWARDS_STEP : stepRaw === 'yapilacaklar' ? ISSUES_STEP : stepRaw === 'plan' ? PLAN_STEP : stepRaw === 'sohbetler' ? CHATS_STEP : Number.isInteger(step) && step >= 0 ? step : -1,
  }
}

export function entityHash(id: string, step = -1): string {
  const base = `#/${encodeURIComponent(id)}`
  return step === ASSETS_STEP ? `${base}/varliklar` : step === ENGINE_STEP ? `${base}/motor` : step === REWARDS_STEP ? `${base}/odul` : step === ISSUES_STEP ? `${base}/yapilacaklar` : step === PLAN_STEP ? `${base}/plan` : step === CHATS_STEP ? `${base}/sohbetler` : step >= 0 ? `${base}/${step}` : base
}

/** One of a project's registered asset pages, also addressable from agent replies. */
export const assetPageHash = (id: string, page?: string | null) => {
  // The older files screen (?dosyalar=1) keeps its place while one of its pages opens and closes.
  const files = assetParam('dosyalar') ? 'dosyalar=1' : ''
  const query = [files, page ? `sayfa=${encodeURIComponent(page)}` : ''].filter(Boolean).join('&')
  return `${entityHash(id, ASSETS_STEP)}${query ? `?${query}` : ''}`
}
export const assetParam = (name: string) => new URLSearchParams(window.location.hash.split('?')[1] || '').get(name)
export const assetPageFromHash = () => assetParam('sayfa')
/** One asset on a project's Assets screen; `unity` narrows a list by its state in the game. */
export const assetHash = (id: string, page?: string | null, asset?: string | null, unity?: string | null) => {
  const query = [page ? `sayfa=${encodeURIComponent(page)}` : '', asset ? `varlik=${encodeURIComponent(asset)}` : '', unity ? `unity=${encodeURIComponent(unity)}` : ''].filter(Boolean).join('&')
  return `${entityHash(id, ASSETS_STEP)}${query ? `?${query}` : ''}`
}

export function resolveStep(count: number, requested: number, preferred?: number): number {
  const valid = (value: number | undefined): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < count
  return valid(requested) ? requested : valid(preferred) ? preferred : count - 1
}
