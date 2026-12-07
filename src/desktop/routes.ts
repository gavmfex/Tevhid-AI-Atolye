import { api, reportError, surface } from './client'

// Bağlantılar (#/hazirlik[/<project>]): is this computer ready for the user's own tools and agents.
export const READY_ID = 'hazirlik'
export const readyHash = (project?: string) => `#/${READY_ID}${project ? `/${project}` : ''}`
/** null = not on the screen; otherwise the project in the address ('' = the default one). */
export function readyFromHash(): { project: string } | null {
  const match = new RegExp(`^#\\/?${READY_ID}(?:\\/([\\w-]+))?\\/?(?:\\?.*)?$`).exec(window.location.hash)
  return match ? { project: match[1] ?? '' } : null
}
/** Goes to a Workshop screen: here when the chats share the Workshop's window, else in the Workshop window. */
export const openRoute = (route: string) => { if (surface === 'workspace') window.location.hash = route; else api('/workspace/show', { route }).catch(reportError) }
