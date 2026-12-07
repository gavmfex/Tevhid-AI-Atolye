// A closing report (Kapanış raporu): when chats leave a work net for History, a short record of what they
// were asked, what was done, which files changed, how long it took and what it cost. Built from what the
// service already keeps on each chat (its last answer, its spend, its changes); no AI call, so closing costs
// nothing.

const FILE_LIMIT = 40;
const line = (value, limit) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : '';

/** What a chat did: the report it gave in its last answer, else its result's summary, else its preview. */
const doneLines = (session, answer) => {
  const said = String(answer || '').split(/\r?\n/).map(item => line(item.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').replace(/\*\*/g, ''), 300)).filter(Boolean);
  if (said.length) return said.slice(0, 12);
  const summary = Array.isArray(session.result?.summary) ? session.result.summary.map(item => line(item, 160)).filter(Boolean) : [];
  if (summary.length) return summary.slice(0, 5);
  const preview = line(session.preview, 240);
  return preview ? [preview] : [];
};

/** The report of chats closed together. files(session) gives the chat's changed files ([{ path, status }]),
 *  answer(session) the text of its last answer. */
export async function closingReport(sessions, files = async () => [], answer = async () => '') {
  const chats = [], changed = new Map();
  const spend = { ms: 0, usd: 0, tokens: 0, turns: 0 };
  let from = null;
  for (const session of sessions) {
    const list = await Promise.resolve(files(session)).catch(() => []) || [];
    for (const file of list) if (file?.path && !changed.has(file.path)) changed.set(file.path, file.status || 'M');
    const own = session.spend || {};
    spend.ms += own.ms || 0; spend.usd += own.usd || 0; spend.tokens += own.tokens || 0; spend.turns += own.turns || 0;
    if (session.createdAt && (!from || session.createdAt < from)) from = session.createdAt;
    chats.push({ id: session.id, name: line(session.name, 80), asked: line(session.firstPrompt, 200), done: doneLines(session, await Promise.resolve(answer(session)).catch(() => '')), files: list.length });
  }
  spend.usd = Math.round(spend.usd * 1e6) / 1e6;
  const at = new Date().toISOString();
  const paths = [...changed.keys()].sort();
  return {
    at, chats,
    files: paths.slice(0, FILE_LIMIT).map(item => ({ path: item, status: changed.get(item) })), fileCount: paths.length,
    // Working time is the agents' turns; elapsed is from the first chat's start to the close.
    spend, elapsedMs: from ? Math.max(0, Date.parse(at) - Date.parse(from)) : 0,
  };
}
