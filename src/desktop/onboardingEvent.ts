// İlk açılış tanıtımı (Onboarding.tsx) listens for this event; Settings sends it to show the tour again.
export const ONBOARDING_EVENT = 'atolye-onboarding'
/** Opens the tour again from the first step; `screens` opens the screens one by one instead. */
export const showOnboarding = (mode: 'start' | 'screens' = 'start') => window.dispatchEvent(new CustomEvent(ONBOARDING_EVENT, { detail: mode }))
