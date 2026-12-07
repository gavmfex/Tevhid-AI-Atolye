// Kullanıcının tema paletleri (ayarlar → palettes). Kimlik → { name, colors: [vurgu, destek, derinlik, zemin], isaret }.
// Hazır bir paletin kimliğiyle saklanan kayıt o paletin düzenlenmiş sürümüdür.
const hex = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toUpperCase() : null;

export function normalizePalettes(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const palettes = {};
  for (const [id, palette] of Object.entries(value).slice(0, 40)) {
    if (!/^[a-z0-9-]{1,40}$/.test(id) || !palette || typeof palette !== 'object') continue;
    const colors = Array.isArray(palette.colors) ? palette.colors.map(hex) : [];
    if (colors.length !== 4 || colors.some(color => !color)) continue;
    const name = typeof palette.name === 'string' ? palette.name.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
    palettes[id] = { name: name || id, colors, isaret: hex(palette.isaret) };
  }
  return palettes;
}
