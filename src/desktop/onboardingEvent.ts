// İlk açılış tanıtımı (Onboarding.tsx) listens for this event; Settings sends it to show the tour again.
export const ONBOARDING_EVENT = 'atolye-onboarding'
/** Opens the tour again from the first step. */
export const showOnboarding = () => window.dispatchEvent(new Event(ONBOARDING_EVENT))
