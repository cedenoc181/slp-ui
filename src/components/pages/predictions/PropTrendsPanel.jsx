import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ComposedChart, Bar, Cell, Scatter, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine, LabelList, ResponsiveContainer,
} from 'recharts';
import { getPropTrends } from '../../../data/services/propTrendsService';
import PremiumLocked from '../../PremiumLocked';
import '../../../styles/predictions-page-styling/prop-trends.css';

/*
  Prop Trends: the "Trends" tab of a prop in the Pitcher Props and Batter
  Props modals. A player's recent games against the sportsbook line, one bar
  per game, for one prop. Premium: the API answers 403 to anyone else and the
  panel shows the premium upsell. playerId is our internal players.id.

  kind = 'pitcher' (last 5 / 10 / 15 starts) or 'batter' (last 10 / 20 / 30
  games); everything else is shared and set by KINDS below.

  The full response (all four props) is loaded once per player and cached by
  the service, so switching props doesn't refetch. A custom line (offered only
  when no book has posted one) refetches that one prop with ?stat=&line= and
  overlays it, so the other props keep their book lines.

  Contract: docs/pitcher_prop_trends_contract.md in the API repo.
*/

const SPLITS = [
  { id: 'all', label: 'All' },
  { id: 'home', label: 'Home' },
  { id: 'road', label: 'Road' },
];

const KINDS = {
  pitcher: {
    windows: [
      { id: 'last5', label: 'L5', n: 5 },
      { id: 'last10', label: 'L10', n: 10 },
      { id: 'last15', label: 'L15', n: 15 },
      { id: 'season', label: 'Season', n: null },
    ],
    summary: [['L5', 'last5'], ['L10', 'last10'], ['L15', 'last15'], ['Season', 'season'], ['Home L10', 'home', 'last10'], ['Road L10', 'road', 'last10']],
    fallbackLabel: { strikeouts: 'Strikeouts', outs: 'Pitcher Outs', hits_allowed: 'Hits Allowed', earned_runs: 'Earned Runs' },
    unit: 'starts',
    labelEvery: null, // as many as fit
    maxBarSize: 44,
    upsellTitle: 'Pitcher Prop Trends is a Premium feature',
    upsellSub: "Upgrade to see every starter's last 5, 10 and 15 starts, season and home / road splits against today's sportsbook line.",
    notFound: 'No trend data for this pitcher.',
    foot: 'Regular-season starts only. The line is the one posted by the most sportsbooks for the next start; hit rates exclude pushes.',
  },
  batter: {
    windows: [
      { id: 'last10', label: 'L10', n: 10 },
      { id: 'last20', label: 'L20', n: 20 },
      { id: 'last30', label: 'L30', n: 30 },
      { id: 'season', label: 'Season', n: null },
    ],
    summary: [['L10', 'last10'], ['L20', 'last20'], ['L30', 'last30'], ['Season', 'season'], ['Home L20', 'home', 'last20'], ['Road L20', 'road', 'last20']],
    fallbackLabel: { hits: 'Hits', total_bases: 'Total Bases', home_runs: 'Home Runs', rbis: 'RBIs' },
    unit: 'games',
    labelEvery: 5, // up to 30 bars: label every 5th, full label in the tooltip
    maxBarSize: 18,
    upsellTitle: 'Batter Prop Trends is a Premium feature',
    upsellSub: "Upgrade to see every hitter's last 10, 20 and 30 games, season and home / road splits against today's sportsbook line.",
    notFound: 'No trend data for this batter.',
    foot: 'Regular-season games with a plate appearance (pinch-hit games count). The line is the one posted by the most sportsbooks for the next game; hit rates exclude pushes.',
  },
};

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

function BookLineMarker({ cx, cy, half = 9 }) {
  if (cx == null || cy == null) return null;
  return <line x1={cx - half} x2={cx + half} y1={cy} y2={cy} stroke="#fbbf24" strokeWidth={2} strokeLinecap="round" />;
}

function TrendTooltip({ active, payload, statLabel }) {
  if (!active || !payload?.length) return null;
  const g = payload[0].payload;
  return (
    <div className="pt-tip">
      <div className="pt-tip-head">{g.dateLabel} · {g.opp}</div>
      <div><span>{statLabel}</span><strong>{fmtNum(g.value)}</strong></div>
      {g.plateAppearances != null ? (
        <div><span>PA / AB</span><strong>{g.plateAppearances} PA, {g.atBats ?? '—'} AB{g.ph ? ' · PH' : ''}</strong></div>
      ) : g.inningsPitched != null ? (
        <div><span>Innings</span><strong>{fmtNum(g.inningsPitched)}</strong></div>
      ) : null}
      <div><span>Book line that day</span><strong>{g.bookLine != null ? fmtNum(g.bookLine) : '—'}</strong></div>
    </div>
  );
}

// Small "PH" tag above a pinch-hit game's bar (one plate appearance), drawn
// as a scatter point at the bar's top; lifted clear of the value label.
function PhTag({ cx, cy, lift }) {
  if (cx == null || cy == null) return null;
  return (
    <g transform={`translate(${cx},${cy - lift})`}>
      <rect x={-9} y={-8} width={18} height={11} rx={3} fill="rgba(251,191,36,0.18)" stroke="rgba(251,191,36,0.55)" strokeWidth={0.75} />
      <text x={0} y={0.5} textAnchor="middle" fill="#fbbf24" fontSize={7} fontWeight={800}>PH</text>
    </g>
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

function TrendChart({ games, line, label, cfg }) {
  const [ref, width] = useWidth();
  const data = games.map((g, i) => ({
    i,
    value: g.value,
    inningsPitched: g.inningsPitched,
    plateAppearances: g.plateAppearances,
    atBats: g.atBats,
    ph: g.plateAppearances === 1,
    phY: g.plateAppearances === 1 ? (g.value ?? 0) : null,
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
  // Batters' long windows label every labelEvery-th bar; 10 or fewer bars get
  // every label that fits, like pitchers.
  const minEvery = cfg.labelEvery && data.length > 10 ? cfg.labelEvery : 1;
  const every = Math.max(minEvery, Math.ceil(data.length / fit));
  const showValues = width ? (width - 40) / data.length >= 26 : data.length <= 15;
  const hasPh = data.some(d => d.ph);
  // Book-line tick a little wider than the bar, never wider than 18px.
  const slot = width ? (width - 40) / Math.max(1, data.length) : cfg.maxBarSize;
  const half = Math.max(3, Math.min(9, Math.min(cfg.maxBarSize, slot * 0.8) / 2 + 2));

  return (
    <div className="pt-chart" ref={ref}>
      {!data.length ? <div className="pt-empty">No {cfg.unit} in this window.</div> : (
      <>
      <ResponsiveContainer width="100%" height={280}>
        <ComposedChart data={data} margin={{ top: hasPh ? 30 : 18, right: 8, bottom: 8, left: -18 }}>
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
          <Bar dataKey="value" radius={[cfg.maxBarSize < 30 ? 3 : 4, cfg.maxBarSize < 30 ? 3 : 4, 0, 0]} maxBarSize={cfg.maxBarSize} minPointSize={3} isAnimationActive={false}>
            {data.map(d => (
              <Cell key={d.i} fill={lineValue == null ? NEUTRAL : (RESULT_COLOR[d.result] || NEUTRAL)} />
            ))}
            {showValues && <LabelList dataKey="value" position="top" fill="rgba(255,255,255,0.75)" fontSize={11} />}
          </Bar>
          <Scatter dataKey="bookLine" shape={<BookLineMarker half={half} />} isAnimationActive={false} legendType="none" />
          {hasPh && <Scatter dataKey="phY" shape={<PhTag lift={showValues ? 22 : 7} />} isAnimationActive={false} legendType="none" />}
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
        {hasPh && <span><i className="sw ph">PH</i>Pinch-hit (1 PA)</span>}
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

function HitRateBox({ w, line, unit }) {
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
        {w.games != null && <span className="pt-muted"> · {w.games} {unit}</span>}
      </div>
    </div>
  );
}

function SummaryStrip({ windows, cells: spec }) {
  if (!windows) return null;
  const cells = spec.map(([lbl, a, b]) => [lbl, b ? windows[a]?.[b] : windows[a]]);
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

// ── Panel ────────────────────────────────────────────────────────────────────

// kind: 'pitcher' | 'batter'
// stat: pitcher strikeouts | outs | hits_allowed | earned_runs;
//       batter  hits | total_bases | home_runs | rbis
export default function PropTrendsPanel({ kind = 'pitcher', playerId, stat }) {
  const navigate = useNavigate();
  const cfg = KINDS[kind] || KINDS.pitcher;
  const WINDOWS = cfg.windows;
  const [state, setState] = useState({ data: null, error: null, status: null, loading: true });
  const [win, setWin] = useState('last10');
  const [split, setSplit] = useState('all');
  const [custom, setCustom] = useState({}); // stat → { line, prop } from a ?line= refetch
  const [customBusy, setCustomBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    setState(s => ({ ...s, loading: true, error: null, status: null }));
    setCustom({});
    getPropTrends(kind, playerId)
      .then(data => { if (alive) setState({ data, error: null, status: null, loading: false }); })
      .catch(err => { if (alive) setState({ data: null, error: err?.message || 'Failed to load trends.', status: err?.status ?? null, loading: false }); });
    return () => { alive = false; };
  }, [kind, playerId]);

  const changeSplit = (s) => {
    setSplit(s);
    if (s !== 'all' && win === 'season') setWin('last10'); // last10 exists for both kinds
  };

  const applyCustomLine = (value) => {
    setCustomBusy(true);
    getPropTrends(kind, playerId, { stat, line: value })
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
  }, [prop, split, win, data?.season, WINDOWS]);

  if (loading) {
    return <div className="pt-loading"><span className="pp-loading-spinner" /><span>Loading prop trends…</span></div>;
  }
  if (status === 403) {
    return (
      <PremiumLocked
        title={cfg.upsellTitle}
        sub={cfg.upsellSub}
        onUpgrade={() => navigate('/upgrade')}
      />
    );
  }
  if (error || !data) {
    return <div className="pt-error">⚠ {status === 404 ? cfg.notFound : error}</div>;
  }
  if (!prop) return <div className="pt-empty">No trend data for this prop.</div>;

  const label = prop.label || cfg.fallbackLabel[stat];
  const windowOptions = split === 'all' ? WINDOWS : WINDOWS.filter(w => w.id !== 'season');
  const currentWindow = windowFor(prop.windows, win, split);

  return (
    <div className="pt-embed">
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
        <HitRateBox w={currentWindow} line={prop.line} unit={cfg.unit} />
        <TrendChart games={bars} line={prop.line} label={label} cfg={cfg} />
      </div>

      <SummaryStrip windows={prop.windows} cells={cfg.summary} />

      <p className="pt-foot pt-muted">
        {cfg.foot}
      </p>
    </div>
  );
}
