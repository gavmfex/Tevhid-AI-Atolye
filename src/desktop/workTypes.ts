import type { WorkType } from './types'

/** Templates remain editable; the project is resolved from the selected cwd, never from its display title. */
export function workTypeMessage(type: Pick<WorkType, 'message' | 'skill'>, guide: string) {
  return type.message.split('{beceri}').join(type.skill).split('{projeRehberi}').join(guide)
}

export const workTypePermissions = (agent: WorkType['agent']) => agent === 'codex'
  ? [['full-access', 'Tam erişim'], ['auto', 'Otomatik'], ['read-only', 'Yalnızca oku']]
  : [['bypassPermissions', 'Tam erişim'], ['default', 'Onay iste'], ['acceptEdits', 'Düzenlemelere izin ver'], ['plan', 'Plan']]
