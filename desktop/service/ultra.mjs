// Ultra Takip (src/desktop/UltraTakip.tsx): the chats the user follows there, the view they chose, where they put
// each chat on the free canvas, the order of the projects and the work icons they picked. Kept in
// settings.json. Following a chat changes nothing in the chat itself. With a Beyin chat marked, also whether its
// chat stands open on the right (`beyinChat`) and how wide (`beyinWidth`, 0 = the screen's own), and on the free
// canvas the places of Beyin's own node, its sub-agents and the chats it opened that are not followed (keys starting
// with "b:", TOA-184). The older `beyin` ("panel" / "tree") and `beyinOpen` are dropped (2026-11-11: two views only).
// The views (`view`): the map ("free") and İşler ("jobs", 2026-11-25, ultra-takip-is-etiketi-gorunumu-v2.html: each
// chat a row with its job's label, grouped by project). Masa went on 2026-11-23 (the user's "bir işe yaramıyor") and
// the Project clusters left from that trial on 2026-11-24: a stored "masa" or "clusters" opens the map; `desk` is dropped.
// The chat panel (2026-11-20, ultra-sohbet-paneli.html): `chatSide` ("right" unless "left") is the side the big chat
// panel stands on; any chat picked from the list on Ultra Takip opens small first and grows into that panel.
// Every new chat (2026-11-23, the user's "Başladığım bütün sohbetler Ultra Takip'e gelsin, ben dilersem buradan
// çıkartayım"): the service follows each agent chat it opens (server.mjs createChat). `left` lists the chats the user
// took out; they do not come back on their own, also not as Beyin's team on the map, until the user follows them again.
// The newest followed chats are kept when the list is full.

const MAX_CHATS = 200, MAX_ORDER = 200, MAX_TEAM = 40, FAR = 200000, MIN_WIDTH = 360, MAX_WIDTH = 1400;
const TEAM_KEY = /^b:[\w-]{1,80}$/;
const chatIds = value => [...new Set((Array.isArray(value) ? value : []).filter(id => typeof id === 'string' && /^[\w-]{1,80}$/.test(id)))].slice(-MAX_CHATS);

/** Only known fields of the expected shape stay; places and icons of chats no longer followed go. */
export function normalizeUltra(value) {
  const source = value && typeof value === 'object' ? value : {};
  const chats = chatIds(source.chats);
  const left = chatIds(source.left).filter(id => !chats.includes(id));
  const places = {}, icons = {};
  const placed = place => Number.isFinite(place?.x) && Number.isFinite(place?.y) && Math.abs(place.x) <= FAR && Math.abs(place.y) <= FAR;
  for (const id of chats) {
    const place = source.places?.[id], icon = source.icons?.[id];
    if (placed(place)) places[id] = { x: Math.round(place.x), y: Math.round(place.y) };
    if (typeof icon === 'string' && /^[a-z-]{1,24}$/.test(icon)) icons[id] = icon;
  }
  // Beyin's team on the free canvas: the newest places are kept.
  const team = Object.entries(source.places && typeof source.places === 'object' ? source.places : {}).filter(([key, place]) => TEAM_KEY.test(key) && placed(place)).slice(-MAX_TEAM);
  for (const [key, place] of team) places[key] = { x: Math.round(place.x), y: Math.round(place.y) };
  const order = [...new Set((Array.isArray(source.order) ? source.order : []).filter(key => typeof key === 'string' && key && key.length <= 500))].slice(0, MAX_ORDER);
  const width = Number(source.beyinWidth);
  const beyinWidth = Number.isFinite(width) && width > 0 ? Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width))) : 0;
  return { chats, left, view: source.view === 'jobs' ? 'jobs' : 'free', places, order, icons, beyinChat: source.beyinChat !== false, beyinWidth, framed: source.framed === true, chatSide: source.chatSide === 'left' ? 'left' : 'right' };
}

/**
 * A change to the record as the screens and Beyin's tools send it. Following is changed by id on the stored list
 * (`follow`, `unfollow`: taken out by the user, kept in `left`; `drop`: a deleted chat), so a window that has not
 * seen the newest list yet cannot drop a chat followed meanwhile (2026-11-25, U1). Other fields replace their stored value.
 */
export function applyUltra(stored, patch) {
  const { follow, unfollow, drop, ...rest } = patch && typeof patch === 'object' ? patch : {};
  const base = normalizeUltra({ ...stored, ...rest });
  let { chats, left } = base;
  for (const id of chatIds(drop)) chats = chats.filter(item => item !== id);
  for (const id of chatIds(unfollow)) { chats = chats.filter(item => item !== id); left = [...left.filter(item => item !== id), id]; }
  for (const id of chatIds(follow)) { if (!chats.includes(id)) chats = [...chats, id]; left = left.filter(item => item !== id); }
  return normalizeUltra({ ...base, chats, left });
}
