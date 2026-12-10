// Goal mode (2026-12-10, "atölyeye hepsini ekle"): Claude Code's own `/goal <condition>` keeps a chat working across
// turns until a small model judges the condition met (https://code.claude.com/docs/en/goal). In stream-json the
// whole goal loop is one turn: each check that says "not yet" comes back as a synthetic user message
// "Stop hook feedback: …" and the turn goes on; the turn's result ends the goal. The Workshop adds what the CLI
// leaves to the condition's wording: a hard turn limit (the turn is stopped when it is passed) and a visible state.

export const GOAL_MAX_TURNS = 20;
export const GOAL_TURN_CEILING = 200;
export const GOAL_CONDITION_LIMIT = 4000;
const CLEAR_WORDS = new Set(['clear', 'stop', 'off', 'reset', 'none', 'cancel']);

/** What a message starting with /goal asks for: set (with its condition), clear, or status; null for other messages. */
export function goalCommand(text) {
  const match = /^\/goal(?:\s+([\s\S]*))?$/.exec(String(text || '').trim());
  if (!match) return null;
  const rest = (match[1] || '').trim();
  if (!rest) return { action: 'status' };
  if (CLEAR_WORDS.has(rest.toLowerCase())) return { action: 'clear' };
  return { action: 'set', condition: rest };
}

/** A turn limit from the user or the settings: a whole number from 1 to GOAL_TURN_CEILING, else the default. */
export function goalTurns(value, fallback = GOAL_MAX_TURNS) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 && number <= GOAL_TURN_CEILING ? number : fallback;
}

/** The /goal message the Workshop sends: the condition with its turn clause, which the CLI's evaluator also reads. */
export function goalMessage(condition, maxTurns) {
  const text = String(condition || '').replace(/\s+$/g, '').trim();
  if (!text) throw new Error('empty');
  return `/goal ${text} (ya da ${maxTurns} turdan sonra dur)`;
}

/** The evaluator's reason in a "Stop hook feedback" message, or null when the message is not one. */
export function goalFeedback(message) {
  const content = message?.content;
  const text = typeof content === 'string' ? content : Array.isArray(content) ? content.filter(item => item?.type === 'text').map(item => item.text).join('\n') : '';
  if (!/^Stop hook feedback:/i.test(text.trim())) return null;
  const body = text.trim().replace(/^Stop hook feedback:\s*/i, '');
  // "[<condition>]: <reason>" — the reason is the part after the condition in brackets.
  const split = body.indexOf(']: ');
  const reason = (split >= 0 && body.startsWith('[') ? body.slice(split + 3) : body).replace(/\s+/g, ' ').trim();
  return reason.length > 300 ? `${reason.slice(0, 299)}…` : reason;
}

/** A fresh goal record. */
export const newGoal = (condition, maxTurns, now = new Date()) => ({ condition: String(condition).slice(0, GOAL_CONDITION_LIMIT), maxTurns, turns: 0, reason: '', state: 'active', startedAt: now.toISOString(), endedAt: null });
/** A goal ends: done (its turn ended by itself), limit (the Workshop stopped it), stopped (someone stopped the turn) or cleared. */
export const endGoal = (goal, state, now = new Date()) => goal ? { ...goal, state, endedAt: now.toISOString() } : null;
