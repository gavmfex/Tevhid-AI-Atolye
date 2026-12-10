import type { WorkType } from './types'

/** Templates remain editable; the project is resolved from the selected cwd, never from its display title. */
export function workTypeMessage(type: Pick<WorkType, 'message' | 'skill'>, guide: string) {
  return type.message.split('{beceri}').join(type.skill).split('{projeRehberi}').join(guide)
}

export const workTypePermissions = (agent: WorkType['agent']) => agent === 'codex'
  ? [['full-access', 'Tam erişim'], ['auto', 'Otomatik'], ['read-only', 'Yalnızca oku']]
  : [['bypassPermissions', 'Tam erişim'], ['default', 'Onay iste'], ['acceptEdits', 'Düzenlemelere izin ver'], ['plan', 'Plan']]

/** Only "Serbest" (or nothing) is saved: the screens explain the area and how to fill it. */
export const workTypesEmpty = (types: WorkType[] | undefined) => !(types || []).some(type => type.id !== 'serbest')

export const WORK_TYPES_ABOUT = 'İş türü, sık yaptığın bir iş için hazır başlangıçtır: ajan, model, izin, araçlar, giriş becerisi ve ilk mesaj kalıbı seçilince yeni sohbet bunlarla dolar.'
export const WORK_TYPES_HOW = 'Ayarlar › İş türleri’nden el ile ekleyebilir ya da yapay zekâya taslak hazırlatabilirsin.'

/** Opens as an ordinary chat message: the agent drafts, the user adds the type in Settings. */
export const WORK_TYPE_AI_PROMPT = `Atölye'de bir iş türü hazırlamama yardım et. İş türü, sık yaptığım bir iş için yeni sohbetin hazır başlangıcıdır.

Önce bana bu işi kısaca sor (ne üretiyorum, hangi araçları kullanıyorum). Sonra şu alanlarla tek bir taslak yaz:
- Ad (en fazla 60 harf)
- Kısa açıklama (bir cümle)
- Ajan: Codex ya da Claude Code
- Model ve düşünme: bilmiyorsan Otomatik
- İzin: Tam erişim, Otomatik ya da Yalnızca oku
- Araç bağlantıları (MCP): gerekenlerin adları, yoksa boş
- Giriş becerisi: bu bilgisayarda varsa SKILL.md dosyasının yolu, yoksa boş
- İlk mesaj şablonu: {projeRehberi} seçili projenin rehberi, {beceri} giriş becerisinin yoluyla dolar; "Tek hedef: " ile bitsin

Ayar dosyalarına kendin yazma. Taslağı ben Ayarlar › İş türleri'ne ekleyeceğim.`
