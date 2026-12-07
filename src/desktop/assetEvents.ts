import { onServiceEvent } from './client'

/** Calls `run` when the service says this project's asset folders changed (desktop/service/asset-watch.mjs). */
export function onAssetsChanged(projectId: string, run: () => void) {
  return onServiceEvent(event => { if (event.type === 'assets-changed' && (event as { projectId?: string }).projectId === projectId) run() })
}
