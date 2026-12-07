// Etiketler sayfasının adresi; sayfanın kendisi (ChatLabelsPage.tsx) tembel yüklenir.

export const CHAT_LABELS_ID = 'etiketler'
export const chatLabelsFromHash = () => /^#\/?etiketler\/?(?:\?.*)?$/.test(window.location.hash)
