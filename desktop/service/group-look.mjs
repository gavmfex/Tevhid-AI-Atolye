// A chat group's icon and colour from its name (2026-11-12, the user: "Ses adında bir grup açıldı; buna uygun grup
// ikonu konmalı"). One place for it: the chat list, Ultra Takip and the canvas badge show it for a group without its
// own icon (src/desktop/chatFolders.tsx), and a group Beyin's tools make keeps it (chat-layout.mjs). The icons are
// src/desktop/projectGlyphs.tsx's; an icon or colour the user chose always wins. A name not recognised gets nothing,
// so the list's plain folder stays.

// A word of the name matches a stem when it starts with it ("Sesler", "Mescidi"); the first rule that matches wins.
const RULES = [
  ['speaker', '#3fa7c9', ['ses', 'müzik', 'muzik', 'dublaj', 'seslendirme', 'efekt', 'audio', 'sound', 'music', 'voice']],
  ['radar', '#e5534b', ['ultra', 'takip', 'komuta', 'izleme', 'radar', 'tracking', 'monitor']],
  ['mosque', '#e0b13a', ['mescid', 'mescit', 'cami', 'minare', 'mosque']],
  ['tree', '#4cb782', ['arazi', 'harita', 'zemin', 'orman', 'ağaç', 'agac', 'bahçe', 'bahce', 'terrain']],
  ['town', '#4cb782', ['kasaba', 'köy', 'bina', 'town', 'house']],
  ['child', '#d36ba6', ['karakter', 'çocuk', 'cocuk', 'kahraman', 'character']],
  ['palette', '#d36ba6', ['konsept', 'görsel', 'gorsel', 'çizim', 'cizim', 'sanat', 'concept']],
  ['cube', '#6c7ee1', ['3b', '3d', 'model', 'blender']],
  ['code', '#3fa7c9', ['kod', 'teknik', 'yazılım', 'yazilim', 'code']],
  ['gamepad', '#a371f7', ['oyun', 'oynanış', 'oynanis', 'seviye', 'game', 'level']],
  ['book', '#e0b13a', ['plan', 'belge', 'hikaye', 'hikâye', 'senaryo', 'kitap', 'story']],
  ['rocket', '#f28c28', ['yayın', 'yayin', 'mağaza', 'magaza', 'release']],
  ['anvil', '#f28c28', ['atölye', 'atolye', 'stüdyo', 'studyo', 'workshop']],
];

/** `{ glyph, color }` for a group named `title`, or null when the name says nothing. */
export function groupLook(title) {
  const words = String(title || '').toLocaleLowerCase('tr-TR').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const rule = RULES.find(([, , stems]) => words.some(word => stems.some(stem => word.startsWith(stem))));
  return rule ? { glyph: rule[0], color: rule[1] } : null;
}
