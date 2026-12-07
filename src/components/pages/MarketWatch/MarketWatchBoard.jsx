import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  CartesianGrid, Legend, ReferenceArea, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis,
} from 'recharts';
import NotFound from '../../NotFound';
import marketWatchService from '../../../data/services/marketWatchService';
import {
  DEFAULT_MIN_EDGE, LEAGUE_COLOR, MARKETS, MARKET_COLOR, MARKET_LABEL, RUN_TYPE_LABEL, WINTER_LEAGUES,
  boardRows, dayChipLabel, edgeClass, fmtAsk, fmtEdge, fmtLine, fmtPrice, fmtStart, matchupLabel, moveArrow, relTime, startersLabel,
} from './marketWatchUtils';
import '../../../styles/market-watch-styling/market-watch.css';

/*
  Market Watch board (/market-watch), admins only: MLB games up to 3 days out,
  one row per game × market, best edge first, with the market map above it.

  One fetch per page load (and on Refresh). Every filter is client-side and
  kept in the query string so a filtered view can be shared:
    ?day=YYYY-MM-DD  &market=moneyline|total|run_line  &min=0..10  &confirmed=1
  The min-edge slider only moves the green-badge threshold and the map's
  reference line; it never refetches.

  Winter leagues (?sport=cbpc): moneyline only, priced against Kalshi, 1 day
  ahead. A league chip (?league=lidom…) refetches with that league; there is
  no market filter, rows link to /market-watch/cbpc/:gamePk, and the map
  colours dots by league. With no ?sport, the page opens on MLB, or on the
  winter leagues when MLB has no games and the winter board does.
*/

const AXIS = 'rgba(255,255,255,0.45)';
const GRID = 'rgba(255,255,255,0.06)';

// Winter starters that aren't both announced are the model's guess: "Projected".
export function ConfirmedChip({ confirmed, winter = false }) {
  return confirmed
    ? <span className="mw-chip mw-chip--confirmed">Confirmed</span>
    : <span className="mw-chip mw-chip--probable">{winter ? 'Projected' : 'Probable'}</span>;
}

export function LeagueBadge({ league }) {
  if (!league) return null;
  const c = LEAGUE_COLOR[league] || '#9ca3af';
  return <span className="mw-league" style={{ color: c, borderColor: `${c}66` }}>{league}</span>;
}

export function RunChip({ type }) {
  if (!type) return null;
  return <span className={`mw-chip mw-chip--run-${type}`}>{RUN_TYPE_LABEL[type] || type}</span>;
}

export function EdgeBadge({ pct, minEdge }) {
  return <span className={`mw-edge mw-edge--${edgeClass(pct, minEdge)}`}>{fmtEdge(pct)}</span>;
}

// "−110" with the line beside it for totals and run line ("8.5", "-1.5").
function PriceCell({ point, market }) {
  if (!point || point.price == null) return <span className="mw-dash">—</span>;
  const line = market === 'moneyline' || point.line == null ? null : (market === 'run_line' ? fmtLine(point.line) : point.line);
  return (
    <span className="mw-price">
      {line != null && <span className="mw-price-line">{line}</span>}
      <strong>{fmtPrice(point.price)}</strong>
      {point.ask != null && <span className="mw-ask">{fmtAsk(point.ask)}</span>}
    </span>
  );
}

function Arrow({ dir }) {
  if (!dir) return null;
  return dir === 'up'
    ? <span className="mw-arrow mw-arrow--up" title="More expensive since open (market moved toward this side)">▲</span>
    : <span className="mw-arrow mw-arrow--down" title="Cheaper since open">▼</span>;
}

// ── Market map ────────────────────────────────────────────────────────────────

function MapTip({ active, payload }) {
  const p = active && payload?.[0]?.payload;
  if (!p) return null;
  const { row } = p;
  return (
    <div className="mw-map-tip">
      <div className="mw-map-tip-head">{row.game.league ? `${row.game.league} · ` : ''}{matchupLabel(row.game)} · {MARKET_LABEL[row.market]}</div>
      <div>{row.label}</div>
      <div>{fmtPrice(row.mk.opening?.price)} → {fmtPrice(row.mk.current?.price)} · Fair {fmtPrice(row.mk.fairPrice)}</div>
      <div>Edge {fmtEdge(row.edge)} · Move {row.move >= 0 ? '+' : '−'}{Math.abs(row.move).toFixed(1)} pts</div>
    </div>
  );
}

// Phone width: the quadrant labels get short names so they don't collide.
function useNarrow() {
  const q = '(max-width: 600px)';
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(q).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(q);
    if (!mq) return undefined;
    const on = () => setNarrow(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return narrow;
}

function MarketMap({ rows, minEdge, onPick, winter }) {
  const narrow = useNarrow();
  const points = rows.map(r => ({ x: Number(r.edge.toFixed(2)), y: Number(r.move.toFixed(2)), key: r.key, market: r.market, league: r.game.league, confirmed: !!r.game.startersConfirmed, row: r }));
  // MLB: one series per market. Winter (moneyline only): one per league.
  const series = winter
    ? [...WINTER_LEAGUES, ...new Set(points.map(p => p.league).filter(l => l && !WINTER_LEAGUES.includes(l)))]
      .map(l => ({ key: l, name: l, color: LEAGUE_COLOR[l] || '#9ca3af', data: points.filter(p => p.league === l) }))
      .filter(sr => sr.data.length)
    : MARKETS.map(m => ({ key: m, name: MARKET_LABEL[m], color: MARKET_COLOR[m], data: points.filter(p => p.market === m) }));
  const xs = points.map(p => p.x);
  const ys = points.map(p => Math.abs(p.y));
  const xMin = Math.min(-2, Math.floor(Math.min(0, ...xs)) - 1);
  const xMax = Math.max(minEdge + 3, Math.ceil(Math.max(0, ...xs)) + 1);
  const yLim = Math.max(3, Math.ceil(Math.max(0, ...ys)) + 1);

  const shape = (color) => (props) => {
    const { cx, cy, payload } = props;
    if (cx == null || cy == null) return null;
    return (
      <circle cx={cx} cy={cy} r={payload.confirmed ? 7 : 5} fill={color} fillOpacity={0.85}
        stroke="#0a0e14" strokeWidth={1} style={{ cursor: 'pointer' }} />
    );
  };
  const quadLabel = (value, position) => ({ value, position, fill: 'rgba(255,255,255,0.45)', fontSize: narrow ? 9 : 10, fontWeight: 700 });
  const Q = narrow
    ? { agree: 'Agreeing', fade: 'Fading', caught: 'Caught up', none: 'No edge' }
    : { agree: 'Edge, market agreeing', fade: 'Edge, market fading', caught: 'Market caught up', none: 'No edge' };

  return (
    <section className="mw-card mw-map">
      <div className="mw-card-head">
        <h2 className="mw-card-title">Market map</h2>
        <span className="mw-muted">Each dot is a board row below. Larger dots: starters confirmed.</span>
      </div>
      {points.length === 0 ? (
        <p className="mw-muted mw-map-empty">No rows match these filters.</p>
      ) : (
        <ResponsiveContainer width="100%" height={340}>
          <ScatterChart margin={{ top: 12, right: 16, bottom: 28, left: 8 }}>
            <CartesianGrid stroke={GRID} />
            {/* Quadrants: split at the min-edge line and at no market move. */}
            <ReferenceArea x1={minEdge} x2={xMax} y1={0} y2={yLim} fill="#22c55e" fillOpacity={0.06} label={quadLabel(Q.agree, 'insideTopRight')} />
            <ReferenceArea x1={minEdge} x2={xMax} y1={-yLim} y2={0} fill="#67e8f9" fillOpacity={0.05} label={quadLabel(Q.fade, 'insideBottomRight')} />
            <ReferenceArea x1={xMin} x2={minEdge} y1={0} y2={yLim} fill="#fbbf24" fillOpacity={0.04} label={quadLabel(Q.caught, 'insideTopLeft')} />
            <ReferenceArea x1={xMin} x2={minEdge} y1={-yLim} y2={0} fill="#ffffff" fillOpacity={0.02} label={quadLabel(Q.none, 'insideBottomLeft')} />
            <XAxis type="number" dataKey="x" domain={[xMin, xMax]} stroke={AXIS} tick={{ fill: AXIS, fontSize: 11 }}
              tickFormatter={v => `${v}%`} allowDecimals={false}
              label={{ value: 'Edge vs current line (%)', position: 'insideBottom', offset: -16, fill: AXIS, fontSize: 11 }} />
            <YAxis type="number" dataKey="y" domain={[-yLim, yLim]} stroke={AXIS} tick={{ fill: AXIS, fontSize: 11 }} allowDecimals={false}
              label={{ value: 'Market move since open (pts)', angle: -90, position: 'insideLeft', offset: 14, fill: AXIS, fontSize: 11, style: { textAnchor: 'middle' } }} />
            <ReferenceLine y={0} stroke="rgba(255,255,255,0.25)" />
            <ReferenceLine x={minEdge} stroke="#22c55e" strokeDasharray="4 4"
              label={{ value: `Min edge ${minEdge}%`, position: 'insideTopLeft', fill: '#4ade80', fontSize: 10, offset: 18 }} />
            <Tooltip content={<MapTip />} cursor={{ strokeDasharray: '3 3', stroke: 'rgba(255,255,255,0.2)' }} />
            <Legend verticalAlign="top" align="left" height={28} iconType="circle" wrapperStyle={{ fontSize: 11, color: AXIS, paddingLeft: 56 }} />
            {series.map(sr => (
              <Scatter key={sr.key} name={sr.name} data={sr.data} fill={sr.color}
                shape={shape(sr.color)} isAnimationActive={false}
                onClick={(d) => onPick(d?.payload?.key ?? d?.key)} />
            ))}
          </ScatterChart>
        </ResponsiveContainer>
      )}
    </section>
  );
}

// ── Board list ────────────────────────────────────────────────────────────────

function BoardRow({ row, minEdge, highlighted, now, winter }) {
  const { game, market, mk } = row;
  const dir = moveArrow(mk.opening, mk.current);
  return (
    <Link
      id={`mw-row-${row.key}`}
      to={winter ? `/market-watch/cbpc/${game.gamePk}` : `/market-watch/${game.gamePk}?market=${market}`}
      className={`mw-row${highlighted ? ' mw-row--hl' : ''}`}
    >
      {/* Desktop columns */}
      <div className="mw-col mw-col-match">
        <strong className="mw-matchup"><LeagueBadge league={game.league} />{matchupLabel(game)}</strong>
        <span className="mw-muted">{fmtStart(game)}</span>
        <span className="mw-starters">
          {startersLabel(game.awayStarter, game.homeStarter)}
          <ConfirmedChip confirmed={game.startersConfirmed === true} winter={winter} />
        </span>
      </div>
      <div className="mw-col mw-col-market">
        <span className="mw-market-name" style={{ color: MARKET_COLOR[market] }}>{MARKET_LABEL[market]}</span>
        <span>{row.label}</span>
      </div>
      <div className="mw-col mw-col-open">
        <PriceCell point={mk.opening} market={market} />
        {mk.opening?.capturedAt && <span className="mw-muted mw-small">opened {relTime(mk.opening.capturedAt, now)}</span>}
      </div>
      <div className="mw-col mw-col-cur">
        <span className="mw-cur"><PriceCell point={mk.current} market={market} /><Arrow dir={dir} /></span>
        {mk.book === 'kalshi' && <span className="mw-muted mw-small">Kalshi</span>}
      </div>
      <div className="mw-col mw-col-fair"><strong>{fmtPrice(mk.fairPrice)}</strong></div>
      <div className="mw-col mw-col-edge"><EdgeBadge pct={row.edge} minEdge={minEdge} /></div>
      <div className="mw-col mw-col-upd">
        <span className="mw-muted mw-small">{game.lastRun?.createdAt ? relTime(game.lastRun.createdAt, now) : '—'}</span>
        <RunChip type={game.lastRun?.runType} />
      </div>

      {/* Mobile card */}
      <div className="mw-card-row">
        <div className="mw-card-row-top">
          <span className="mw-matchup"><LeagueBadge league={game.league} /><strong>{matchupLabel(game)}</strong> <span className="mw-muted">· {row.label}</span></span>
          <EdgeBadge pct={row.edge} minEdge={minEdge} />
        </div>
        <div className="mw-card-row-bot">
          <span>
            {fmtPrice(mk.opening?.price)} → {fmtPrice(mk.current?.price)}
            {mk.current?.ask != null && <span className="mw-ask">{fmtAsk(mk.current.ask)}</span>} <Arrow dir={dir} />
          </span>
          <span className="mw-muted">Fair {fmtPrice(mk.fairPrice)}</span>
        </div>
        <div className="mw-card-row-meta mw-muted mw-small">
          {fmtStart(game)} · {startersLabel(game.awayStarter, game.homeStarter)} <ConfirmedChip confirmed={game.startersConfirmed === true} winter={winter} />
        </div>
      </div>
    </Link>
  );
}

function SkeletonRows() {
  return Array.from({ length: 6 }, (_, i) => <div key={i} className="mw-row mw-row--skeleton" aria-hidden="true" />);
}

export function MarketWatchError({ onRetry }) {
  return (
    <div className="mw-card mw-error">
      <p>Couldn't load Market Watch</p>
      <button type="button" className="mw-btn" onClick={onRetry}>Retry</button>
    </div>
  );
}

export default function MarketWatchBoard() {
  const [params, setParams] = useSearchParams();
  const [state, setState] = useState({ data: null, error: null, loading: true, forbidden: false });
  const [highlight, setHighlight] = useState(null);
  const hlTimer = useRef(null);
  const loadedKey = useRef(null); // "sport|league" of the data on screen
  const [now, setNow] = useState(() => Date.now());
  // With no ?sport, the page opens on MLB unless MLB is empty and winter isn't.
  const [autoSport, setAutoSport] = useState(null);

  // Filters from the query string.
  const sportParam = ['mlb', 'cbpc'].includes(params.get('sport')) ? params.get('sport') : null;
  const sport = sportParam ?? autoSport ?? 'mlb';
  const winter = sport === 'cbpc';
  const leagueParam = (params.get('league') || '').toUpperCase();
  const league = winter && WINTER_LEAGUES.includes(leagueParam) ? leagueParam : null;
  const day = params.get('day') || 'all';
  const market = !winter && MARKETS.includes(params.get('market')) ? params.get('market') : 'all';
  const minRaw = Number(params.get('min'));
  const minEdge = params.get('min') != null && Number.isFinite(minRaw) ? Math.min(10, Math.max(0, minRaw)) : DEFAULT_MIN_EDGE;
  const confirmedOnly = params.get('confirmed') === '1';
  const setParam = (key, value, fallback) => {
    const next = new URLSearchParams(params);
    if (value == null || String(value) === String(fallback)) next.delete(key);
    else next.set(key, String(value));
    setParams(next, { replace: true });
  };
  // Switching sport clears the filters that belong to the other board.
  const chooseSport = (next) => {
    const q = new URLSearchParams(params);
    ['day', 'market', 'league'].forEach(k => q.delete(k));
    q.set('sport', next);
    setParams(q, { replace: true });
  };

  const fetchBoard = (sp, lg) => (sp === 'cbpc'
    ? marketWatchService.getCbpcBoard({ league: lg ? lg.toLowerCase() : null, days: 1, minEdge: DEFAULT_MIN_EDGE })
    : marketWatchService.getBoard({ days: 3, minEdge: DEFAULT_MIN_EDGE }));

  const load = useCallback(async (sp, lg, { detect = false } = {}) => {
    loadedKey.current = `${sp}|${lg || ''}`; // claimed up front so a second effect run doesn't refetch
    setState(s => ({ ...s, loading: true, error: null }));
    try {
      let data = await fetchBoard(sp, lg);
      let used = sp;
      if (detect && sp === 'mlb' && !(data?.games?.length)) {
        const w = await fetchBoard('cbpc', null).catch(() => null);
        if (w?.games?.length) { data = w; used = 'cbpc'; }
      }
      loadedKey.current = `${used}|${used === 'cbpc' ? (lg || '') : ''}`;
      if (used !== sp) setAutoSport(used);
      setState({ data, error: null, loading: false, forbidden: false });
      setNow(Date.now());
    } catch (err) {
      setState({ data: null, error: err, loading: false, forbidden: err?.status === 403 });
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // One fetch per board (sport + winter league); filters never refetch.
  useEffect(() => {
    const key = `${sport}|${league || ''}`;
    if (loadedKey.current === key) return;
    load(sport, league, { detect: !sportParam && !autoSport });
  }, [sport, league]); // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = () => load(sport, league);
  useEffect(() => { window.scrollTo(0, 0); }, []);
  useEffect(() => () => clearTimeout(hlTimer.current), []);

  const games = useMemo(() => state.data?.games ?? [], [state.data]);
  const days = useMemo(() => [...new Set(games.map(g => g.date).filter(Boolean))].sort(), [games]);
  const allRows = useMemo(() => boardRows(games), [games]);
  const rows = useMemo(() => allRows.filter(r =>
    (day === 'all' || r.game.date === day)
    && (market === 'all' || r.market === market)
    && (!confirmedOnly || r.game.startersConfirmed === true)), [allRows, day, market, confirmedOnly]);

  const pick = useCallback((key) => {
    if (!key) return;
    document.getElementById(`mw-row-${key}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlight(key);
    clearTimeout(hlTimer.current);
    hlTimer.current = setTimeout(() => setHighlight(null), 2000);
  }, []);

  if (state.forbidden) return <NotFound />;

  return (
    <div className="mw-page">
      <header className="mw-head">
        <div>
          <span className="mw-eyebrow">Admin · Market Watch</span>
          <h1 className="mw-title">Market Watch</h1>
          <p className="mw-muted mw-sub">
            {winter
              ? "Winter-league moneylines (LIDOM, LVBP, LMP, LBPRC) through tomorrow: the model's fair price against Kalshi's tradable price, and where the model sees edge before the market moves."
              : "MLB games up to 3 days out: the model's fair price, the opening and current lines, and where the model sees edge before the market moves."}
            {' '}<Link to="/glossary" className="mw-link">Terms</Link>
          </p>
        </div>
        <button type="button" className="mw-btn" onClick={refresh} disabled={state.loading}>{state.loading ? 'Loading…' : 'Refresh'}</button>
      </header>

      <div className="mw-sport" role="tablist" aria-label="Board">
        <button type="button" role="tab" aria-selected={!winter} className={`mw-tab${!winter ? ' active' : ''}`} onClick={() => chooseSport('mlb')}>MLB</button>
        <button type="button" role="tab" aria-selected={winter} className={`mw-tab${winter ? ' active' : ''}`} onClick={() => chooseSport('cbpc')}>Winter leagues</button>
      </div>

      <div className="mw-filters">
        {winter && (
          <div className="mw-chips" role="group" aria-label="League">
            {[null, ...WINTER_LEAGUES].map(l => (
              <button key={l || 'all'} type="button" className={`mw-fchip${league === l ? ' active' : ''}`} aria-pressed={league === l}
                onClick={() => setParam('league', l ? l.toLowerCase() : null, null)}>{l || 'All'}</button>
            ))}
          </div>
        )}
        <div className="mw-chips" role="group" aria-label="Game day">
          {['all', ...days].map(d => (
            <button key={d} type="button" className={`mw-fchip${day === d ? ' active' : ''}`} aria-pressed={day === d}
              onClick={() => setParam('day', d, 'all')}>{d === 'all' ? 'All' : dayChipLabel(d)}</button>
          ))}
        </div>
        {!winter && (
          <div className="mw-chips" role="group" aria-label="Market">
            {['all', ...MARKETS].map(m => (
              <button key={m} type="button" className={`mw-fchip${market === m ? ' active' : ''}`} aria-pressed={market === m}
                onClick={() => setParam('market', m, 'all')}>{m === 'all' ? 'All' : MARKET_LABEL[m]}</button>
            ))}
          </div>
        )}
        <label className="mw-slider">
          <span>Min edge <strong>{minEdge}%</strong></span>
          <input type="range" min={0} max={10} step={0.5} value={minEdge}
            onChange={e => setParam('min', e.target.value, DEFAULT_MIN_EDGE)} />
        </label>
        <label className="mw-toggle">
          <input type="checkbox" checked={confirmedOnly} onChange={e => setParam('confirmed', e.target.checked ? '1' : null, null)} />
          <span>Starters confirmed only</span>
        </label>
      </div>

      {state.error && !state.loading ? (
        <MarketWatchError onRetry={refresh} />
      ) : (
        <>
          {!state.loading && allRows.length > 0 && <MarketMap rows={rows} minEdge={minEdge} onPick={pick} winter={winter} />}

          <section className="mw-card mw-board">
            <div className="mw-board-head" aria-hidden="true">
              <span>Matchup</span><span>Market</span><span>Opening</span><span>Current</span><span>Fair</span><span>Edge</span><span>Updated</span>
            </div>
            {state.loading ? <SkeletonRows /> : allRows.length === 0 ? (
              <p className="mw-empty">
                {winter
                  ? 'No winter-league games priced yet. Kalshi usually posts tradable prices on game day.'
                  : 'No games priced yet. Lines usually post 1–3 days before first pitch.'}
              </p>
            ) : rows.length === 0 ? (
              <p className="mw-empty">No rows match these filters.</p>
            ) : rows.map(r => (
              <BoardRow key={r.key} row={r} minEdge={minEdge} highlighted={highlight === r.key} now={now} winter={winter} />
            ))}
          </section>
          {state.data?.from && (
            <p className="mw-muted mw-small mw-foot">
              Games {state.data.from} to {state.data.to}.{' '}
              {winter
                ? "Edge is the model's probability minus Kalshi's ask."
                : "Edge is the model's probability minus the market's (vig removed)."}
            </p>
          )}
        </>
      )}
    </div>
  );
}
