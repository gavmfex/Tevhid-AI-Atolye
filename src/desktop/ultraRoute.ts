// Ultra Takip'in adresi; ekranın kendisi (UltraTakip.tsx) tembel yüklenir.

export const ULTRA_ID = 'ultra-takip'
export const ultraFromHash = () => /^#\/?ultra-takip\/?(?:\?.*)?$/.test(window.location.hash)
