/*
  One classification of a game's status, shared by the schedule's tabs
  (Today / Upcoming / Final) and the game card's badge, for MLB and the winter
  leagues alike. Always classify by status, never by whether scores exist:
  postponed or suspended winter games can carry partial scores.

    final     : Final, Completed Early, Game Over (and MLB's "Completed")
    live      : In Progress, Delayed, Delayed Start, Suspended (any "Delayed"),
                plus MLB's "Live" / "… Inning" variants
    pregame   : Scheduled, Pre-Game, Warmup
    postponed : Postponed
    cancelled : Cancelled
    anything else → pregame (logged once in development)
*/

const FINAL = new Set(['final', 'completed early', 'game over', 'completed']);
const PREGAME = new Set(['scheduled', 'pre-game', 'pregame', 'warmup']);
const seen = new Set();

export function classifyStatus(status) {
  const s = String(status || '').trim().toLowerCase();
  if (FINAL.has(s)) return 'final';
  if (s === 'postponed') return 'postponed';
  if (s === 'cancelled' || s === 'canceled') return 'cancelled';
  if (s === 'in progress' || s.includes('delayed') || s === 'suspended' || s === 'live'
    || s.includes('progress') || s.includes('inning')) return 'live';
  if (PREGAME.has(s)) return 'pregame';
  if (process.env.NODE_ENV !== 'production' && s && !seen.has(s)) {
    seen.add(s);
    // eslint-disable-next-line no-console
    console.debug(`[schedule] unknown game status "${status}" treated as pregame`);
  }
  return 'pregame';
}

export const isFinalStatus = (status) => classifyStatus(status) === 'final';
export const isLiveStatus = (status) => classifyStatus(status) === 'live';
