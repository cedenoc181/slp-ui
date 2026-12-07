import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  CartesianGrid, Line, LineChart, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import NotFound from '../../NotFound';
import marketWatchService from '../../../data/services/marketWatchService';
import {
  DEFAULT_MIN_EDGE, MARKETS, MARKET_LABEL, RUN_TYPE_LABEL, SIDES,
  fmtAsk, fmtEdge, fmtLine, fmtPct, fmtPrice, fmtStart, fmtTime, impliedProb, probToAmerican, sideLabel,
} from './marketWatchUtils';
import { ConfirmedChip, EdgeBadge, LeagueBadge, MarketWatchError, RunChip } from './MarketWatchBoard';
import TrackWinterBet from '../predictions/TrackWinterBet';
import '../../../styles/market-watch-styling/market-watch.css';

/*
  Market Watch game page (/market-watch/:gamePk?market=moneyline|total|run_line),
  admins only. GET /api/v1/admin/market-watch/games/{gamePk}?books=true; 403 →
  the normal Page not found view, 404 → "Game not found". Read-only, with a
  Refresh button. Everything under the tabs follows the selected market.

  Winter leagues (/market-watch/cbpc/:gamePk, sport="cbpc"): GET
  /api/v1/admin/market-watch/cbpc/games/{gamePk}. Moneyline only (no tabs),
  priced against Kalshi: prices show the ask in cents beside the odds, the
  books table is a single Kalshi row, and the header's Confirmed / Projected
  chip comes from the game (runs carry startersConfirmed: null there).
*/

const AXIS = 'rgba(255,255,255,0.45)';
const GRID = 'rgba(255,255,255,0.06)';
const SIDE_COLORS = ['#67e8f9', '#fbbf24'];
const RUN_COLOR = { early: '#60a5fa', update: '#fbbf24', final: '#a78bfa' };
const EVENT_ICON = { starter: '⚾', lineup: '📋', line_move: '↕' };
const BOOK_NAMES = {
  draftkings: 'DraftKings', fanduel: 'FanDuel', betmgm: 'BetMGM', caesars: 'Caesars', williamhill_us: 'Caesars',
  pointsbetus: 'PointsBet', betrivers: 'BetRivers', espnbet: 'ESPN BET', fanatics: 'Fanatics', bovada: 'Bovada',
  betonlineag: 'BetOnline', mybookieag: 'MyBookie', lowvig: 'LowVig', betus: 'BetUS', kalshi: 'Kalshi', polymarket: 'Polymarket',
};
const bookName = (k) => BOOK_NAMES[k] || k.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
const name = (s) => (typeof s === 'string' ? s : s?.name) || 'TBD';
const ts = (iso) => { const t = new Date(iso).getTime(); return Number.isNaN(t) ? null : t; };

// The side of the market with the higher edge in one run.
function bestSide(run, market) {
  const sides = SIDES[market];
  const m = run?.markets?.[market];
  if (!m) return null;
  return sides.reduce((best, s) => {
    const e = m[s]?.edgePct;
    if (e == null) return best;
    return best == null || e > (m[best]?.edgePct ?? -Infinity) ? s : best;
  }, null);
}

// ── Line movement chart ───────────────────────────────────────────────────────

function useChartData(lines, market, endTime) {
  return useMemo(() => {
    const sides = SIDES[market];
    const hist = Object.fromEntries(sides.map(s => [s, (lines?.[market]?.[s] || [])
      .map(p => ({ ...p, t: ts(p.capturedAt) })).filter(p => p.t != null).sort((a, b) => a.t - b.t)]));
    const closing = sides.flatMap(s => hist[s].filter(p => p.isClosing).map(p => p.t));
    const end = closing.length ? Math.max(...closing) : endTime;
    const times = [...new Set(sides.flatMap(s => hist[s].map(p => p.t)))].filter(t => t <= end).sort((a, b) => a - b);
    if (!times.length) return { rows: [], hist, end, start: null };
    if (times[times.length - 1] < end) times.push(end); // hold flat to now / the close
    const rows = times.map(t => {
      const row = { t };
      sides.forEach(s => {
        const cur = [...hist[s]].reverse().find(p => p.t <= t);
        if (cur) { row[s] = impliedProb(cur.price); row[`${s}Price`] = cur.price; row[`${s}Line`] = cur.line; row[`${s}Ask`] = cur.ask; }
      });
      return row;
    });
    return { rows, hist, end, start: times[0] };
  }, [lines, market, endTime]);
}

function LineTip({ active, payload, label, market, game }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return (
    <div className="mw-map-tip">
      <div className="mw-map-tip-head">{fmtTime(new Date(label).toISOString())}</div>
      {SIDES[market].map(s => row[`${s}Price`] != null && (
        <div key={s}>
          {sideLabel(market, s, game, row[`${s}Line`])}: <strong>{fmtPrice(row[`${s}Price`])}</strong>
          {row[`${s}Ask`] != null && <span className="mw-ask">{fmtAsk(row[`${s}Ask`])}</span>}
        </div>
      ))}
    </div>
  );
}

function LineMovementChart({ data, market, runs, events, latestRun }) {
  const [endTime] = useState(() => Date.now());
  const { rows, hist, end, start } = useChartData(data.lines, market, endTime);
  const sides = SIDES[market];
  if (!rows.length) return <p className="mw-muted mw-chart-empty">No line history for this market yet.</p>;

  const fair = sides.map(s => impliedProb(latestRun?.markets?.[market]?.[s]?.fairPrice));
  const probs = [...rows.flatMap(r => sides.map(s => r[s])), ...fair].filter(v => v != null);
  const lo = Math.max(0.02, Math.min(...probs) - 0.04);
  const hi = Math.min(0.98, Math.max(...probs) + 0.06);
  const inRange = (t) => t != null && t >= start && t <= end;
  const ticks = Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * i) / 4);

  return (
    <ResponsiveContainer width="100%" height={300}>
      <LineChart data={rows} margin={{ top: 18, right: 16, bottom: 8, left: 4 }}>
        <CartesianGrid stroke={GRID} />
        <XAxis dataKey="t" type="number" scale="time" domain={[start, end]} stroke={AXIS} tick={{ fill: AXIS, fontSize: 11 }}
          tickFormatter={t => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric' })} />
        {/* Plotted as implied probability so +100 / -100 sit together; ticks read as American odds. */}
        <YAxis type="number" domain={[lo, hi]} ticks={ticks} stroke={AXIS} tick={{ fill: AXIS, fontSize: 11 }} width={48}
          tickFormatter={p => fmtPrice(probToAmerican(p))} />
        <Tooltip content={<LineTip market={market} game={data} />} />
        {sides.map((s, i) => fair[i] != null && (
          <ReferenceLine key={`fair-${s}`} y={fair[i]} stroke={SIDE_COLORS[i]} strokeDasharray="5 5" strokeOpacity={0.7}
            label={{ value: `Fair ${fmtPrice(latestRun.markets[market][s].fairPrice)}`, position: 'insideRight', fill: SIDE_COLORS[i], fontSize: 10 }} />
        ))}
        {sides.map((s, i) => (
          <Line key={s} dataKey={s} name={sideLabel(market, s, data)} type="stepAfter" stroke={SIDE_COLORS[i]} strokeWidth={2}
            dot={false} connectNulls isAnimationActive={false} />
        ))}
        {/* Opening and closing points. */}
        {sides.flatMap((s, i) => hist[s].filter(p => (p.isOpening || p.isClosing) && inRange(p.t)).map(p => (
          <ReferenceDot key={`${s}-${p.t}-${p.isOpening ? 'o' : 'c'}`} x={p.t} y={impliedProb(p.price)} r={4}
            fill={SIDE_COLORS[i]} stroke="#0a0e14"
            label={{ value: p.isOpening ? 'Open' : 'Close', position: 'top', fill: SIDE_COLORS[i], fontSize: 10 }} />
        )))}
        {/* Model runs (diamonds) and news events (dots) along the top. */}
        {runs.filter(r => inRange(ts(r.createdAt))).map(r => (
          <ReferenceDot key={`run-${r.runId}`} x={ts(r.createdAt)} y={hi} r={5} ifOverflow="visible"
            shape={({ cx, cy }) => (
              <g>
                <title>{`${RUN_TYPE_LABEL[r.runType] || r.runType} run · ${fmtTime(r.createdAt)}${r.note ? ` · ${r.note}` : ''}`}</title>
                <polygon points={`${cx},${cy - 6} ${cx + 5},${cy} ${cx},${cy + 6} ${cx - 5},${cy}`} fill={RUN_COLOR[r.runType] || '#fff'} />
              </g>
            )} />
        ))}
        {events.filter(e => inRange(ts(e.occurredAt))).map((e, i) => (
          <ReferenceDot key={`ev-${i}`} x={ts(e.occurredAt)} y={hi - (hi - lo) * 0.05} r={3} ifOverflow="visible"
            shape={({ cx, cy }) => (
              <g>
                <title>{`${fmtTime(e.occurredAt)} · ${e.detail}`}</title>
                <circle cx={cx} cy={cy} r={3.5} fill="rgba(255,255,255,0.75)" />
              </g>
            )} />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

// ── Prediction timeline ───────────────────────────────────────────────────────

// An event that triggered a run (a starter change or lineups posted) is told by
// that run's note; it's "attached" when a run follows it within 15 minutes.
function isAttached(e, runs) {
  if (e.type !== 'starter' && e.type !== 'lineup') return false;
  const t = ts(e.occurredAt);
  return runs.some(r => { const rt = ts(r.createdAt); return rt != null && t != null && rt >= t && rt - t <= 15 * 60 * 1000; });
}

function RunCard({ run, prev, market, game, winter }) {
  return (
    <div className="mw-tl-run">
      <div className="mw-tl-run-head">
        <RunChip type={run.runType} />
        <span className="mw-muted mw-small">{fmtTime(run.createdAt)}</span>
        {run.note && <span className="mw-tl-note">{run.note}</span>}
      </div>
      {SIDES[market].map(s => {
        const m = run.markets?.[market]?.[s];
        if (!m) return null;
        const p0 = prev?.markets?.[market]?.[s]?.probability;
        const delta = m.probability != null && p0 != null ? (m.probability - p0) * 100 : null;
        return (
          <div key={s} className="mw-tl-side">
            <strong>{sideLabel(market, s, game, m.line)}:</strong> {fmtPct(m.probability)} · fair {fmtPrice(m.fairPrice)}
            {' '}· line then {fmtPrice(m.marketPrice)}{winter && m.marketProb != null ? ` (${fmtAsk(m.marketProb)})` : ''} · edge {fmtEdge(m.edgePct)}
            {delta != null && Math.abs(delta) >= 0.05 && (
              <span className={`mw-delta ${delta > 0 ? 'up' : 'down'}`}>{delta > 0 ? '+' : '−'}{Math.abs(delta).toFixed(1)} pts</span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Timeline({ data, market, side, winter }) {
  const runs = data.runs || [];
  const finalRun = [...runs].reverse().find(r => r.runType === 'final');
  const items = [
    ...runs.map((r, i) => ({ kind: 'run', t: ts(r.createdAt) ?? 0, run: r, prev: runs[i - 1] })),
    ...(data.events || []).filter(e => !isAttached(e, runs)).map(e => ({ kind: 'event', t: ts(e.occurredAt) ?? 0, e })),
  ].sort((a, b) => b.t - a.t);

  // Game day, once the final run exists: early vs final, opened vs now/closed.
  let pinned = null;
  if (finalRun && side) {
    const hist = data.lines?.[market]?.[side] || [];
    const open = hist.find(p => p.isOpening) || hist[0];
    const last = hist[hist.length - 1];
    pinned = (
      <div className="mw-tl-pin">
        <div><span className="mw-muted">{sideLabel(market, side, data, finalRun.markets?.[market]?.[side]?.line)}</span></div>
        <div>Early <strong>{fmtPct(runs[0]?.markets?.[market]?.[side]?.probability)}</strong> → Final <strong>{fmtPct(finalRun.markets?.[market]?.[side]?.probability)}</strong></div>
        {open && last && (
          <div>Opened <strong>{fmtPrice(open.price)}</strong> → {last.isClosing ? 'Closed' : 'Now'} <strong>{fmtPrice(last.price)}</strong></div>
        )}
      </div>
    );
  }

  if (!items.length) return <p className="mw-muted">No model runs yet.</p>;
  return (
    <div className="mw-tl">
      {pinned}
      {items.map((it, i) => it.kind === 'run'
        ? <RunCard key={`r-${it.run.runId ?? i}`} run={it.run} prev={it.prev} market={market} game={data} winter={winter} />
        : (
          <div key={`e-${i}`} className="mw-tl-event">
            <span className="mw-tl-icon" aria-hidden="true">{EVENT_ICON[it.e.type] || '•'}</span>
            <span>{it.e.detail}</span>
            <span className="mw-muted mw-small">{fmtTime(it.e.occurredAt)}</span>
          </div>
        ))}
    </div>
  );
}

// ── Books table ───────────────────────────────────────────────────────────────

const SPORTSBOOK = (t) => !t || /sportsbook|book/i.test(t);
const platformGroupLabel = (t) => (SPORTSBOOK(t) ? 'Sportsbooks' : /predict|exchange/i.test(t) ? 'Prediction markets' : t.replace(/_/g, ' '));

function BooksTable({ data, market }) {
  const sides = SIDES[market];
  const rows = Object.entries(data.books || {})
    .map(([key, b]) => ({ key, m: b?.[market] }))
    .filter(r => r.m && sides.some(s => r.m[s]?.price != null))
    .map(r => ({ ...r, type: sides.map(s => r.m[s]?.platformType).find(Boolean) || 'sportsbook' }));
  if (!rows.length) return <p className="mw-muted">No book prices for this market.</p>;

  const groups = [...new Set(rows.map(r => platformGroupLabel(r.type)))]
    .sort((a, b) => (a === 'Sportsbooks' ? -1 : b === 'Sportsbooks' ? 1 : a.localeCompare(b)));

  // Best price per side within a group, among books on the most common line.
  const bestFor = (list, s) => {
    const withPrice = list.filter(r => r.m[s]?.price != null);
    const counts = {};
    withPrice.forEach(r => { const l = String(r.m[s].line ?? ''); counts[l] = (counts[l] || 0) + 1; });
    const modal = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
    const pool = withPrice.filter(r => String(r.m[s].line ?? '') === modal);
    return pool.length ? { price: Math.max(...pool.map(r => r.m[s].price)), line: modal } : null;
  };
  const cell = (r, s, best) => {
    const p = r.m[s];
    if (p?.price == null) return <td key={s} className="mw-dash">—</td>;
    const line = market === 'moneyline' || p.line == null ? '' : `${market === 'run_line' ? fmtLine(p.line) : p.line} `;
    const isBest = best != null && p.price === best.price && String(p.line ?? '') === best.line;
    return <td key={s}>{isBest ? <strong>{line}{fmtPrice(p.price)}</strong> : <>{line}{fmtPrice(p.price)}</>}</td>;
  };

  return (
    <>
      {groups.map(g => {
        const list = rows.filter(r => platformGroupLabel(r.type) === g).sort((a, b) => bookName(a.key).localeCompare(bookName(b.key)));
        const best = Object.fromEntries(sides.map(s => [s, bestFor(list, s)]));
        return (
          <div key={g} className="mw-books-group">
            <div className="mw-books-title">{g}</div>
            <div className="mw-table-wrap">
              <table className="mw-books">
                <thead>
                  <tr><th>Book</th>{sides.map(s => <th key={s}>{sideLabel(market, s, data)}</th>)}<th>Updated</th></tr>
                </thead>
                <tbody>
                  {list.map(r => (
                    <tr key={r.key}>
                      <td>{bookName(r.key)}</td>
                      {sides.map(s => cell(r, s, best[s]))}
                      <td className="mw-muted mw-small">{fmtTime(sides.map(s => r.m[s]?.capturedAt).filter(Boolean).sort().pop())}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
      <p className="mw-muted mw-small">Prices for prediction markets (Kalshi etc.) are shown separately. Best price per side in bold.</p>
    </>
  );
}

// Winter: a single Kalshi row with each side's latest tradable ask.
function KalshiBook({ data }) {
  const k = data.books?.kalshi?.moneyline || {};
  const sides = SIDES.moneyline;
  if (!sides.some(s => k[s]?.price != null)) return <p className="mw-muted">No tradable Kalshi price for this game yet.</p>;
  return (
    <div className="mw-table-wrap">
      <table className="mw-books">
        <thead><tr><th>Book</th>{sides.map(s => <th key={s}>{sideLabel('moneyline', s, data)}</th>)}<th>Updated</th></tr></thead>
        <tbody>
          <tr>
            <td>Kalshi</td>
            {sides.map(s => (
              <td key={s}>
                {k[s]?.price != null ? <>{fmtPrice(k[s].price)} <span className="mw-ask">{fmtAsk(k[s].ask)}</span></> : <span className="mw-dash">—</span>}
              </td>
            ))}
            <td className="mw-muted mw-small">{fmtTime(sides.map(s => k[s]?.capturedAt).filter(Boolean).sort().pop())}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function MarketWatchGame({ sport = 'mlb' }) {
  const winter = sport === 'cbpc';
  const { gamePk } = useParams();
  const [params, setParams] = useSearchParams();
  const market = !winter && MARKETS.includes(params.get('market')) ? params.get('market') : 'moneyline';
  const boardPath = winter ? '/market-watch?sport=cbpc' : '/market-watch';
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [loadKey, setLoadKey] = useState(0);

  const load = useCallback(() => {
    setState(s => ({ ...s, loading: true, error: null }));
    (winter ? marketWatchService.getCbpcGame(gamePk) : marketWatchService.getGame(gamePk))
      .then(data => { setState({ data, error: null, loading: false }); setLoadKey(k => k + 1); })
      .catch(err => setState({ data: null, error: err, loading: false }));
  }, [gamePk, winter]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { window.scrollTo(0, 0); }, [gamePk]);

  const { data, error, loading } = state;
  if (error?.status === 403) return <NotFound />;
  if (error?.status === 404) {
    return (
      <div className="mw-page">
        <div className="mw-card mw-error">
          <p>Game not found</p>
          <Link to={boardPath} className="mw-btn">Back to Market Watch</Link>
        </div>
      </div>
    );
  }

  const runs = data?.runs || [];
  const latestRun = runs[runs.length - 1] || null;
  const side = bestSide(latestRun, market);
  const sm = side ? latestRun.markets[market][side] : null;
  const homeSp = latestRun?.homeStarter ?? data?.homeStarter;
  const awaySp = latestRun?.awayStarter ?? data?.awayStarter;

  return (
    <div className="mw-page">
      <Link to={boardPath} className="mw-back">← Market Watch</Link>
      {error ? <MarketWatchError onRetry={load} /> : !data ? (
        <div className="mw-card"><div className="mw-row mw-row--skeleton" /><div className="mw-row mw-row--skeleton" /></div>
      ) : (
        <>
          <header className="mw-head mw-game-head">
            <div>
              <span className="mw-eyebrow">Admin · Market Watch</span>
              <h1 className="mw-title">{winter && <LeagueBadge league={data.league} />}{data.away?.teamName ?? data.away?.abbreviation} @ {data.home?.teamName ?? data.home?.abbreviation}</h1>
              <p className="mw-muted mw-sub">
                {fmtStart(data)}{data.status ? ` · ${data.status}` : ''}
              </p>
              <p className="mw-starters">
                {name(awaySp)} vs {name(homeSp)}{' '}
                <ConfirmedChip confirmed={(winter ? data.startersConfirmed : latestRun?.startersConfirmed) === true} winter={winter} />
              </p>
              {sm ? (
                <p className="mw-summary">
                  <span className="mw-muted">{sideLabel(market, side, data, sm.line)}</span>
                  {' '}Fair <strong>{fmtPrice(sm.fairPrice)}</strong> · Current <strong>{fmtPrice(sm.marketPrice)}</strong>
                  {winter && sm.marketProb != null && <span className="mw-ask">{fmtAsk(sm.marketProb)}</span>} · Edge{' '}
                  <EdgeBadge pct={sm.edgePct} minEdge={DEFAULT_MIN_EDGE} />
                </p>
              ) : <p className="mw-muted">No model price for this market yet.</p>}
            </div>
            <div className="mw-head-actions">
              {/* Winter: track this moneyline in the Bet Tracker, Kalshi's tradable price pre-filled. */}
              {winter && data.status !== 'Final' && (
                <TrackWinterBet
                  game={{
                    league: data.league, gamePk: data.gamePk, date: data.date, startUtc: data.startTime, tbd: !data.startTime,
                    home: { id: data.home?.teamId, abbr: data.home?.abbreviation, name: data.home?.teamName },
                    away: { id: data.away?.teamId, abbr: data.away?.abbreviation, name: data.away?.teamName },
                  }}
                  side={side || 'home'}
                  kalshi={{
                    home: data.books?.kalshi?.moneyline?.home?.price ?? null,
                    away: data.books?.kalshi?.moneyline?.away?.price ?? null,
                  }}
                  modelProb={latestRun?.markets?.moneyline?.home?.probability != null ? {
                    home: latestRun.markets.moneyline.home.probability,
                    away: latestRun.markets.moneyline.away?.probability ?? 1 - latestRun.markets.moneyline.home.probability,
                  } : null}
                  className="mw-btn"
                  label="+ Track bet"
                />
              )}
              <button type="button" className="mw-btn" onClick={load} disabled={loading}>{loading ? 'Loading…' : 'Refresh'}</button>
            </div>
          </header>

          {!winter && <div className="mw-tabs" role="tablist" aria-label="Market">
            {MARKETS.map(m => (
              <button key={m} type="button" role="tab" aria-selected={market === m} className={`mw-tab${market === m ? ' active' : ''}`}
                onClick={() => setParams({ market: m }, { replace: true })}>{MARKET_LABEL[m]}</button>
            ))}
          </div>}

          <section className="mw-card">
            <div className="mw-card-head">
              <h2 className="mw-card-title">Line movement</h2>
              <span className="mw-muted mw-small">{winter ? 'Kalshi price' : 'Consensus price'} · dashed: fair price · ◆ model runs · • news</span>
            </div>
            <LineMovementChart key={loadKey} data={data} market={market} runs={runs} events={data.events || []} latestRun={latestRun} />
            {winter && (
              <p className="mw-muted mw-small mw-chart-note">
                Only tradable Kalshi quotes are shown (bid-ask spread of 10¢ or less); placeholder quotes are left out.
              </p>
            )}
          </section>

          <div className="mw-game-grid">
            <section className="mw-card">
              <div className="mw-card-head"><h2 className="mw-card-title">Prediction timeline</h2></div>
              <Timeline data={data} market={market} side={side} winter={winter} />
            </section>
            <section className="mw-card">
              <div className="mw-card-head"><h2 className="mw-card-title">Books</h2></div>
              {winter ? <KalshiBook data={data} /> : <BooksTable data={data} market={market} />}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
