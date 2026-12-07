/*
  Shared Market Watch helpers: odds math, labels, times and the board rows.

  Terms (also in the glossary):
  - Opening line: the first price a book posts for a game.
  - Current line: the latest price.
  - Fair price: the model's price, from its win or cover probability.
  - Edge: the gap between the model's probability and the market's (vig
    removed), in percentage points.
  - CLV: how much better an early price was than the closing price (later phase).
*/

export const MARKETS = ['moneyline', 'total', 'run_line'];
export const MARKET_LABEL = { moneyline: 'Moneyline', total: 'Total', run_line: 'Run line' };
export const MARKET_COLOR = { moneyline: '#67e8f9', total: '#fbbf24', run_line: '#a78bfa' };
export const RUN_TYPE_LABEL = { early: 'Early', update: 'Update', final: 'Final' };
export const DEFAULT_MIN_EDGE = 3;

// Winter leagues (moneyline only, priced against Kalshi).
export const WINTER_LEAGUES = ['LIDOM', 'LVBP', 'LMP', 'LBPRC'];
export const LEAGUE_COLOR = { LIDOM: '#67e8f9', LVBP: '#fbbf24', LMP: '#a78bfa', LBPRC: '#f472b6' };

/** Kalshi contract price: 0.52 → "52¢". */
export function fmtAsk(ask) {
  if (ask == null || !Number.isFinite(Number(ask))) return '';
  return `${Math.round(Number(ask) * 100)}¢`;
}

/** Implied probability of an American price: -150 → 0.6, +150 → 0.4. */
export function impliedProb(price) {
  const n = Number(price);
  if (price == null || !Number.isFinite(n) || n === 0) return null;
  return n < 0 ? -n / (-n + 100) : 100 / (n + 100);
}

/** Probability → American price (for chart ticks): 0.6 → -150, 0.4 → +150. */
export function probToAmerican(p) {
  if (p == null || p <= 0 || p >= 1) return null;
  return p >= 0.5 ? -Math.round((100 * p) / (1 - p)) : Math.round((100 * (1 - p)) / p);
}

/** "+130", "-150"; 100 → "+100"; null → "—". */
export function fmtPrice(price) {
  if (price == null || price === '') return '—';
  const n = Math.round(Number(price));
  if (!Number.isFinite(n)) return '—';
  return n > 0 ? `+${n}` : String(n);
}

/** Edge in points: 2.17 → "+2.2%". */
export function fmtEdge(pct) {
  if (pct == null || !Number.isFinite(Number(pct))) return '—';
  const n = Number(pct);
  return `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(1)}%`;
}

export function fmtLine(line) {
  if (line == null) return '';
  const n = Number(line);
  return n > 0 ? `+${n}` : String(n);
}

export function fmtPct(p) {
  return p == null ? '—' : `${(Number(p) * 100).toFixed(1)}%`;
}

/** Edge badge class: green at/above the threshold, grey 0..threshold, red below 0. */
export function edgeClass(pct, minEdge) {
  if (pct == null) return 'none';
  if (pct >= minEdge) return 'good';
  if (pct >= 0) return 'flat';
  return 'bad';
}

/**
 * Side label. moneyline: "NYY ML"; total: "Over 8.5"; run line: "NYY -1.5".
 * `line` is the side's line (the total, or that side's run-line point).
 */
export function sideLabel(market, side, game, line) {
  const abbr = side === 'home' ? game?.home?.abbreviation : side === 'away' ? game?.away?.abbreviation : null;
  if (market === 'moneyline') return `${abbr ?? side} ML`;
  if (market === 'total') return `${side === 'over' ? 'Over' : 'Under'}${line != null ? ` ${line}` : ''}`;
  if (market === 'run_line') return `${abbr ?? side}${line != null ? ` ${fmtLine(line)}` : ''}`;
  return side;
}

export const SIDES = { moneyline: ['away', 'home'], total: ['over', 'under'], run_line: ['away', 'home'] };

/**
 * First pitch as a Date. gameTime is UTC "HH:MM" on the game's US date; a UTC
 * time before 10:00 is the evening before in US time, so its UTC date is the
 * next calendar day.
 */
export function gameStart(game) {
  // Winter games send a full ISO UTC startTime (null when the time is TBD).
  if (game && 'startTime' in game) {
    const t = game.startTime ? new Date(game.startTime) : null;
    return t && !Number.isNaN(t.getTime()) ? t : null;
  }
  if (!game?.date || !game?.gameTime) return null;
  const [y, m, d] = game.date.split('-').map(Number);
  const [hh, mm] = game.gameTime.split(':').map(Number);
  if ([y, m, d, hh, mm].some(n => !Number.isFinite(n))) return null;
  return new Date(Date.UTC(y, m - 1, d + (hh < 10 ? 1 : 0), hh, mm));
}

export function fmtStart(game) {
  const s = gameStart(game);
  if (!s && game && 'startTime' in game) {
    if (!game.date) return 'Time TBD';
    const [y, m, d] = game.date.split('-').map(Number);
    return `${new Date(y, m - 1, d).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} · Time TBD`;
  }
  if (!s) return game?.date ?? '';
  return s.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** "just now", "5m ago", "2h ago", "3d ago". */
export function relTime(iso, now = Date.now()) {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

const pad = (n) => String(n).padStart(2, '0');
export const localDateKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Game-day chip: "Today", "Tomorrow", else "Thu Jun 11" (from the plain date string). */
export function dayChipLabel(key, now = new Date()) {
  const today = localDateKey(now);
  const tmr = new Date(now); tmr.setDate(tmr.getDate() + 1);
  if (key === today) return 'Today';
  if (key === localDateKey(tmr)) return 'Tomorrow';
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return `${dt.toLocaleDateString('en-US', { weekday: 'short' })} ${dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
}

/** "Sale vs Cole" (last names), TBD for a missing starter. */
export function startersLabel(away, home) {
  const last = (s) => (s?.name ? s.name.trim().split(/\s+/).slice(-1)[0] : 'TBD');
  return `${last(away)} vs ${last(home)}`;
}

export function matchupLabel(game) {
  return `${game?.away?.abbreviation ?? 'AWAY'} @ ${game?.home?.abbreviation ?? 'HOME'}`;
}

/** Market move since open for the row's side, in probability points (0 when missing). */
export function moveSinceOpen(opening, current) {
  const a = impliedProb(opening?.price);
  const b = impliedProb(current?.price);
  if (a == null || b == null) return 0;
  return (b - a) * 100;
}

/** ▲ (side got more expensive), ▼ (cheaper), or null. */
export function moveArrow(opening, current) {
  const a = impliedProb(opening?.price);
  const b = impliedProb(current?.price);
  if (a == null || b == null || Math.abs(b - a) < 1e-9) return null;
  return b > a ? 'up' : 'down';
}

/** One row per game × market with an edge, highest edge first. */
export function boardRows(games) {
  const rows = [];
  (games || []).forEach(g => {
    MARKETS.forEach(m => {
      const mk = g.markets?.[m];
      if (!mk || mk.edgePct == null) return;
      const line = mk.current?.line ?? mk.opening?.line ?? null;
      rows.push({
        key: `${g.gamePk}-${m}`,
        game: g,
        market: m,
        mk,
        side: mk.side,
        label: sideLabel(m, mk.side, g, line),
        edge: Number(mk.edgePct),
        move: moveSinceOpen(mk.opening, mk.current),
      });
    });
  });
  return rows.sort((a, b) => b.edge - a.edge);
}
