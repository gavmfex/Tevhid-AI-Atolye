// Eğitim haritası (#/egitim-haritasi): the training videos by field. The screen itself (TrainingMap.tsx) loads lazily.

export const TRAINING_MAP_ID = 'egitim-haritasi'
export const trainingHash = () => `#/${TRAINING_MAP_ID}`
export const trainingFromHash = () => /^#\/?egitim-haritasi\/?(?:\?.*)?$/.test(window.location.hash)
