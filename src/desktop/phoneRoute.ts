// Telefon Ekranı sayfasının adresi (#/telefon); sayfanın kendisi (PhoneScreen.tsx) tembel yüklenir.

export const PHONE_ID = 'telefon'
export const phoneFromHash = () => /^#\/?telefon\/?(?:\?.*)?$/.test(window.location.hash)
