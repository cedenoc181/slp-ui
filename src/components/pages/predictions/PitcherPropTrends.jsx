import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ComposedChart, Bar, Cell, Scatter, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine, LabelList, ResponsiveContainer,
} from 'recharts';
import { getPitcherPropTrends, TREND_STATS } from '../../../data/services/pitcherPropTrendsService';
import { TEAM_METADATA } from '../../../data/constants/apiConstants';
import { headshotUrl, logoUrl } from '../Stats/mlb-schedule/utils/matchupUtils';
import PremiumLocked from '../../PremiumLocked';
import '../../../styles/predictions-page-styling/predictions.css';
import '../../../styles/predictions-page-styling/pitcher-trends.css';

/*
  Pitcher Prop Trends (/predictions/pitchers/:playerId/trends): a starter's
  recent starts against the sportsbook line, one bar per start, for the four
  pitcher props. Premium: the API answers 403 to anyone else and the page shows
  the premium upsell. :playerId is our internal players.id.

  The full response (all four props) is loaded once. A custom line (offered
  only when no book has posted one) refetches that one prop with ?stat=&line=
  and overlays it, so the other props keep their book lines.

  Contract: docs/pitcher_prop_trends_contract.md in the API repo.
*/

const WINDOWS = [
  { id: 'last5', label: 'L5', n: 5 },
  { id: 'last10', label: 'L10', n: 10 },
  { id: 'last15', label: 'L15', n: 15 },
  { id: 'season', label: 'Season', n: null },
];
const SPLITS = [
  { id: 'all', label: 'All' },
  { id: 'home', label: 'Home' },
  { id: 'road', label: 'Road' },
];
const FALLBACK_LABEL = { strikeouts: 'Strikeouts', outs: 'Pitcher Outs', hits_allowed: 'Hits Allowed', earned_runs: 'Earned Runs' };

const RESULT_COLOR = { over: '#4ade80', under: '#f87171', push: '#94a3b8' };
const NEUTRAL = 'rgba(255, 255, 255, 0.28)';
const GRID = 'rgba(255, 255, 255, 0.06)';
const AXIS = 'rgba(255, 255, 255, 0.55)';

// ── Formatting ───────────────────────────────────────────────────────────────

const fmtPrice = (n) => (n == null ? '—' : n > 0 ? `+${n}` : String(n));
const fmtNum = (n) => (n == null ? '—' : Number.isInteger(n) ? String(n) : Number(n).toFixed(1));
const fmtRate = (n) => (n == null ? '—' : `${Math.round(n)}%`);
const mmdd = (iso) => (iso ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}` : '');
const vsAt = (homeAway) => (homeAway === 'home' ? 'vs' : '@');

// nextGame.date is the ET calendar day and gameTime is "HH:MM" UTC, so an ET
// evening game is stored as a small-hour UTC time that belongs to the NEXT
// UTC day (8:10 PM ET = 00:10 UTC). Same rollover the API applies.
function nextGameDate(g) {
  if (!g?.date) return null;
  const [y, m, d] = g.date.split('-').map(Number);
  if (!g.gameTime) return { date: new Date(y, m - 1, d), hasTime: false };
  const [hh, mm] = g.gameTime.split(':').map(Number);
  const dayShift = hh < 10 ? 1 : 0;
  return { date: new Date(Date.UTC(y, m - 1, d + dayShift, hh, mm)), hasTime: true };
}

function NextGame({ game }) {
  if (!game) return null;
  const when = nextGameDate(game);
  const day = when?.date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  const time = when?.hasTime ? when.date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null;
  return (
    <span className="pt-next">
      <span className="pt-next-opp">{vsAt(game.homeAway)} {game.opponent?.abbreviation || '—'}</span>
      {day && <span className="pt-muted">{day}{time ? ` · ${time}` : ''}</span>}
    </span>
  );
}

// ── Controls ─────────────────────────────────────────────────────────────────

function Segmented({ options, value, onChange, label }) {
  return (
    <div className="pt-seg" role="tablist" aria-label={label}>
      {options.map(o => (
        <button
          key={o.id}
          type="button"
          role="tab"
          aria-selected={value === o.id}
          className={`pt-seg-btn${value === o.id ? ' active' : ''}`}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function LineChip({ line, customLine, onCustomLine, onClearCustom, busy }) {
  const [draft, setDraft] = useState('');
  if (!line) {
    const submit = (e) => {
      e.preventDefault();
      const v = Number(draft);
      if (draft !== '' && Number.isFinite(v) && v >= 0) onCustomLine(v);
    };
    return (
      <div className="pt-line">
        <span className="pt-line-chip none">No line posted yet</span>
        <form className="pt-line-form" onSubmit={submit}>
          <input
            type="number"
            inputMode="decimal"
            step="0.5"
            min="0"
            className="pt-line-input"
            placeholder="Try a line"
            value={draft}
            onChange={e => setDraft(e.target.value)}
            aria-label="Custom line"
          />
          <button type="submit" className="pt-line-go" disabled={busy || draft === ''}>Apply</button>
        </form>
      </div>
    );
  }
  const isCustom = line.source === 'override';
  return (
    <div className="pt-line">
      <span className="pt-line-chip">
        Line {fmtNum(line.value)}
        {isCustom && <span className="pt-line-custom">Custom line</span>}
      </span>
      {isCustom ? (
        customLine != null && <button type="button" className="pt-line-clear" onClick={onClearCustom}>Clear</button>
      ) : (
        <span className="pt-line-books">
          {line.booksAtLine ?? '—'} of {line.books ?? '—'} books · O {fmtPrice(line.medianOverPrice)} / U {fmtPrice(line.medianUnderPrice)}
          {Array.isArray(line.otherLines) && line.otherLines.length > 0 && (
            <> · Other lines: {line.otherLines.map(fmtNum).join(', ')}</>
          )}
        </span>
      )}
    </div>
  );
}

// ── Chart ────────────────────────────────────────────────────────────────────

function AxisTick({ x, y, payload, data }) {
  const g = data[payload.index];
  if (!g) return null;
  return (
    <g transform={`translate(${x},${y})`}>
      <text x={0} y={0} dy={12} textAnchor="middle" fill={AXIS} fontSize={10}>{g.opp}</text>
      <text x={0} y={0} dy={24} textAnchor="middle" fill="rgba(255,255,255,0.35)" fontSize={9}>{g.mmdd}</text>
    </g>
  );
}

function BookLineMarker({ cx, cy }) {
  if (cx == null || cy == null) return null;
  return <line x1={cx - 9} x2={cx + 9} y1={cy} y2={cy} stroke="#fbbf24" strokeWidth={2} strokeLinecap="round" />;
}

function TrendTooltip({ active, payload, statLabel }) {
  if (!active || !payload?.length) return null;
  const g = payload[0].payload;
  return (
    <div className="pt-tip">
      <div className="pt-tip-head">{g.dateLabel} · {g.opp}</div>
      <div><span>{statLabel}</span><strong>{fmtNum(g.value)}</strong></div>
      <div><span>Innings</span><strong>{fmtNum(g.inningsPitched)}</strong></div>
      <div><span>Book line that day</span><strong>{g.bookLine != null ? fmtNum(g.bookLine) : '—'}</strong></div>
    </div>
  );
}

// Chart width, for spacing the two-line x-axis labels.
function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

const LABEL_WIDTH = 46; // px one "vs BOS" / "08/15" label needs

function TrendChart({ games, line, label }) {
  const [ref, width] = useWidth();
  const data = games.map((g, i) => ({
    i,
    value: g.value,
    inningsPitched: g.inningsPitched,
    bookLine: g.bookLineThatDay,
    result: g.resultVsLine,
    opp: `${vsAt(g.homeAway)} ${g.opponent?.abbreviation || '—'}`,
    mmdd: mmdd(g.date),
    dateLabel: g.date ? new Date(`${g.date}T12:00:00`).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : '',
  }));

  const lineValue = line?.value ?? null;
  const top = Math.max(lineValue ?? 0, ...data.map(d => d.value ?? 0), ...data.map(d => d.bookLine ?? 0));
  // Show every label when they fit, else every k-th; value labels only when
  // the bars are wide enough to carry them.
  const fit = width ? Math.max(1, Math.floor((width - 40) / LABEL_WIDTH)) : data.length;
  const every = Math.ceil(data.length / fit);
  const showValues = width ? (width - 40) / data.length >= 26 : data.length <= 15;

  return (
    <div className="pt-chart" ref={ref}>
      {!data.length ? <div className="pt-empty">No starts in this window.</div> : (
      <>
      <ResponsiveContainer width="100%" height={280}>
        <ComposedChart data={data} margin={{ top: 18, right: 8, bottom: 8, left: -18 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis
            dataKey="i"
            stroke={AXIS}
            tickLine={false}
            interval={every - 1}
            height={36}
            tick={<AxisTick data={data} />}
          />
          <YAxis domain={[0, Math.ceil(top + 1)]} allowDecimals={false} stroke={AXIS} tick={{ fill: AXIS, fontSize: 11 }} tickLine={false} />
          <Tooltip content={<TrendTooltip statLabel={label} />} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
          <Bar dataKey="value" radius={[4, 4, 0, 0]} maxBarSize={44} isAnimationActive={false}>
            {data.map(d => (
              <Cell key={d.i} fill={lineValue == null ? NEUTRAL : (RESULT_COLOR[d.result] || NEUTRAL)} />
            ))}
            {showValues && <LabelList dataKey="value" position="top" fill="rgba(255,255,255,0.75)" fontSize={11} />}
          </Bar>
          <Scatter dataKey="bookLine" shape={<BookLineMarker />} isAnimationActive={false} legendType="none" />
          {lineValue != null && (
            <ReferenceLine
              y={lineValue}
              stroke="#e5e7eb"
              strokeDasharray="5 4"
              label={{ value: `Line ${fmtNum(lineValue)}`, position: 'insideTopRight', fill: '#e5e7eb', fontSize: 10 }}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>
      <div className="pt-legend">
        <span><i className="sw over" />Over</span>
        <span><i className="sw under" />Under</span>
        <span><i className="sw push" />Push</span>
        {data.some(d => d.bookLine != null) && <span><i className="sw book" />Book line that day</span>}
      </div>
      </>
      )}
    </div>
  );
}

// ── Hit rates ────────────────────────────────────────────────────────────────

function windowFor(windows, win, split) {
  if (!windows) return null;
  if (split === 'all') return windows[win] || null;
  return windows[split]?.[win] || null;
}

function HitRateBox({ w, line }) {
  if (!w) return null;
  const hasRate = w.overRate != null;
  return (
    <div className="pt-hit">
      {hasRate ? (
        <div className="pt-hit-rates">
          <span className="pt-hit-big over">{fmtRate(w.overRate)} Over <em>({w.overCount})</em></span>
          <span className="pt-hit-big under">{fmtRate(w.underRate)} Under <em>({w.underCount})</em></span>
        </div>
      ) : null}
      <div className="pt-hit-sub">
        Avg {fmtNum(w.average)}
        {hasRate && line?.value != null && <> vs line {fmtNum(line.value)}</>}
        {hasRate && w.pushes > 0 && <> · {w.pushes} push</>}
        {w.games != null && <span className="pt-muted"> · {w.games} starts</span>}
      </div>
    </div>
  );
}

function SummaryStrip({ windows }) {
  if (!windows) return null;
  const cells = [
    ['L5', windows.last5], ['L10', windows.last10], ['L15', windows.last15], ['Season', windows.season],
    ['Home L10', windows.home?.last10], ['Road L10', windows.road?.last10],
  ];
  return (
    <div className="pt-strip">
      {cells.map(([lbl, w]) => (
        <div key={lbl} className="pt-strip-cell">
          <span className="pt-strip-lbl">{lbl}</span>
          <span className="pt-strip-val">
            {w?.overRate != null ? `${fmtRate(w.overRate)} · ${w.overCount}` : '—'}
          </span>
        </div>
      ))}
    </div>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function PitcherPropTrends() {
  const { playerId } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const statParam = params.get('stat');
  const stat = TREND_STATS.includes(statParam) ? statParam : 'strikeouts';

  const [state, setState] = useState({ data: null, error: null, status: null, loading: true });
  const [win, setWin] = useState('last10');
  const [split, setSplit] = useState('all');
  const [custom, setCustom] = useState({}); // stat → { line, prop } from a ?line= refetch
  const [customBusy, setCustomBusy] = useState(false);

  useEffect(() => { window.scrollTo(0, 0); }, []);

  useEffect(() => {
    let alive = true;
    setState(s => ({ ...s, loading: true, error: null, status: null }));
    setCustom({});
    getPitcherPropTrends(playerId)
      .then(data => { if (alive) setState({ data, error: null, status: null, loading: false }); })
      .catch(err => { if (alive) setState({ data: null, error: err?.message || 'Failed to load trends.', status: err?.status ?? null, loading: false }); });
    return () => { alive = false; };
  }, [playerId]);

  const setStat = (s) => setParams(p => { const n = new URLSearchParams(p); n.set('stat', s); return n; }, { replace: true });
  const changeSplit = (s) => {
    setSplit(s);
    if (s !== 'all' && win === 'season') setWin('last10');
  };

  const applyCustomLine = (value) => {
    setCustomBusy(true);
    getPitcherPropTrends(playerId, { stat, line: value })
      .then(res => setCustom(c => ({ ...c, [stat]: { line: value, prop: res?.props?.[stat] ?? null } })))
      .catch(() => { /* keep the book view */ })
      .finally(() => setCustomBusy(false));
  };
  const clearCustomLine = () => setCustom(c => { const n = { ...c }; delete n[stat]; return n; });

  const { data, error, status, loading } = state;
  const prop = custom[stat]?.prop || data?.props?.[stat] || null;

  // Bars: filter by home/road, then the first N (games are newest first), or
  // the response's season; reversed so the newest start is on the right.
  const bars = useMemo(() => {
    const games = Array.isArray(prop?.games) ? prop.games : [];
    let list = split === 'all' ? games : games.filter(g => g.homeAway === (split === 'home' ? 'home' : 'away'));
    const w = WINDOWS.find(x => x.id === win);
    list = w?.n ? list.slice(0, w.n) : list.filter(g => g.season === data?.season);
    return [...list].reverse();
  }, [prop, split, win, data?.season]);

  if (loading) {
    return (
      <div className="predictions-page">
        <div className="predictions-content">
          <div className="pt-loading"><span className="pp-loading-spinner" /><span>Loading prop trends…</span></div>
        </div>
      </div>
    );
  }

  if (status === 403) {
    return (
      <div className="predictions-page">
        <div className="predictions-content">
          <PremiumLocked
            title="Pitcher Prop Trends is a Premium feature"
            sub="Upgrade to see every starter's last 5, 10 and 15 starts, season and home / road splits against today's sportsbook line."
            onUpgrade={() => navigate('/upgrade')}
          />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="predictions-page">
        <div className="predictions-content">
          <div className="pt-error">⚠ {status === 404 ? 'Pitcher not found.' : error}</div>
          <Link to="/predictions/pitchers" className="pt-back">← Pitcher Props</Link>
        </div>
      </div>
    );
  }

  const teamAbbr = data.team?.abbreviation;
  const teamMlbId = TEAM_METADATA[teamAbbr]?.mlbId;
  const label = prop?.label || FALLBACK_LABEL[stat];
  const windowOptions = split === 'all' ? WINDOWS : WINDOWS.filter(w => w.id !== 'season');
  const currentWindow = windowFor(prop?.windows, win, split);

  return (
    <div className="predictions-page">
      <div className="predictions-content pt-page">
        <Link to="/predictions/pitchers" className="pt-back">← Pitcher Props</Link>

        <div className="pt-head">
          {data.playerMlbId && <img src={headshotUrl(data.playerMlbId)} alt="" className="pt-headshot" onError={e => { e.currentTarget.style.display = 'none'; }} />}
          <div className="pt-head-info">
            <span className="pt-eyebrow">Pitcher Prop Trends</span>
            <h1 className="pt-name">{data.playerName}</h1>
            <div className="pt-head-meta">
              {teamMlbId && <img src={logoUrl(teamMlbId)} alt="" className="pt-team-logo" />}
              {teamAbbr && <span className="pt-team">{teamAbbr}</span>}
              <NextGame game={data.nextGame} />
            </div>
          </div>
        </div>

        <div className="pt-tabs" role="tablist" aria-label="Prop">
          {TREND_STATS.map(s => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={stat === s}
              className={`pt-tab${stat === s ? ' active' : ''}`}
              onClick={() => setStat(s)}
            >
              {data.props?.[s]?.label || FALLBACK_LABEL[s]}
            </button>
          ))}
        </div>

        {!prop ? (
          <div className="pt-empty">No data for this prop.</div>
        ) : (
          <>
            <LineChip
              line={prop.line}
              customLine={custom[stat]?.line ?? null}
              onCustomLine={applyCustomLine}
              onClearCustom={clearCustomLine}
              busy={customBusy}
            />

            <div className="pt-controls">
              <Segmented options={windowOptions} value={win} onChange={setWin} label="Window" />
              <Segmented options={SPLITS} value={split} onChange={changeSplit} label="Home or road" />
            </div>

            <div className="pt-panel">
              <HitRateBox w={currentWindow} line={prop.line} />
              <TrendChart games={bars} line={prop.line} label={label} />
            </div>

            <SummaryStrip windows={prop.windows} />
          </>
        )}

        <p className="pt-foot pt-muted">
          Regular-season starts only. The line is the one posted by the most sportsbooks for the next start; hit rates exclude pushes.
        </p>
      </div>
    </div>
  );
}
