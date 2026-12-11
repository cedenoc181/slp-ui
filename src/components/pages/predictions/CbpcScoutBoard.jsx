import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import cbpcAdminService from '../../../data/services/cbpcAdminService';
import { toPct } from '../../../data/services/scoutDesk';
import fairOdds from '../../../data/utils/fairOdds';
import { useAuth } from '../../../context/AuthContext';
import { UpdateDay, updatesAriaLabel, useWarRoomUpdates } from './WarRoomUpdates';
import { fmtReleaseTime, ReleaseCountdown, useReleaseRefetch } from '../../../data/utils/releaseWindows';
import TrackWinterBet from './TrackWinterBet';
import { WinterUpsell, MarketNote } from '../../WinterUpsell';
import { CHANGELOG_AREAS } from '../../../data/services/modelChangelogService';
import { DrawerShell, AnalystPanel, ConvictionDots, fmtOdds, plCls, fmtUnits, teamName as mlbTeamName } from './ScoutWarRoom';
import profitAndLossIcon from '../../../assets/icons/profit-and-loss.png';
import '../../../styles/predictions-page-styling/cbpc-scout-desk.css';

/*
  CBPC Scout Desk: the Winter filter of the Scout Desk (/predictions/scout-desk
  ?league=winter), free for any signed-in user (MLB stays premium). The
  response's `upsell` (null for premium) shows as a non-blocking upgrade card
  and `marketNote` as muted text by the odds (WinterUpsell.jsx). Kalshi's numbers (market odds,
  break-even, edge) are admins only: Kalshi's display terms aren't reviewed
  (featureFlags.js), so everyone else sees the model's own odds.
  The winter-league version of the MLB War Room: the day's best moneyline plays
  across LIDOM, LVBP, LMP and LBPRC.

  GET /api/v1/predictions/scout-desk/cbpc/board?date=YYYY-MM-DD (bearer token;
  403 while the server serves admins only) → { date, season, record, board }. board is null
  until the day's board is built; otherwise { picks[], shortlist[], cut[],
  warRoom, llmModel, builtAt }. The cut list (honorable mentions) and the
  model name aren't shown. Picks carry the MLB game-prop pick shape plus
  league, home/away teams, firstPitch and result.

  Reuses the MLB War Room drawer shell, analyst panel, conviction dots and card
  styles. The MLB drawer body itself isn't reused: its matchup panel, betslip
  link and game link all read MLB-only data.
*/

// CBPC picks carry the /cbpc team brief (team_name, team_abbreviation); the
// shared MLB helper only reads name / abbreviation, so read the CBPC keys first.
const teamName = (t) => (t && typeof t === 'object' ? (t.team_name || mlbTeamName(t)) : mlbTeamName(t));
const teamAbbr = (t) => (t && typeof t === 'object' ? (t.team_abbreviation || teamName(t)) : mlbTeamName(t));

const etToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());

function shiftDate(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

// Edge arrives as a probability difference (0.042) → "+4.2 pts".
function fmtEdge(v) {
  if (v == null || Number.isNaN(Number(v))) return '—';
  const pts = Number(v) * 100;
  return `${pts >= 0 ? '+' : '−'}${Math.abs(pts).toFixed(1)} pts`;
}

// Board style chip: "Balanced · +110 to -130", "Favorites · -150 to -250".
const signedOdds = (n) => (n == null ? '' : n > 0 ? `+${n}` : String(n));
function bandRange(band) {
  return band ? `${signedOdds(band.maxOdds)} to ${signedOdds(band.minOdds)}` : '';
}

function StyleChip({ board }) {
  if (!board?.style) return null;
  const band = board.styleBand;
  const label = band?.label || board.style.charAt(0).toUpperCase() + board.style.slice(1);
  return <span className={`cbpc-style-chip ${board.style}`}>{label}{band ? ` · ${bandRange(band)}` : ''}</span>;
}

// consensus.level: strong = green, lean = amber.
const CONSENSUS_CLS = { strong: 'strong', lean: 'lean' };

// The picked side: the server's `side` when present, else matched from the
// selection ("Tigres del Licey ML").
function pickSide(play) {
  if (play.side === 'home' || play.side === 'away') return play.side;
  const sel = String(play.selection || '').toLowerCase();
  const home = teamName(play.home).toLowerCase();
  const away = teamName(play.away).toLowerCase();
  if (home && sel.includes(home)) return 'home';
  if (away && sel.includes(away)) return 'away';
  return null;
}

function firstPitchLabel(play) {
  if (play.startTimeTbd) return play.gameNumber === 2 ? 'Game 2 · follows Game 1' : 'Time TBD';
  if (!play.firstPitch) return '';
  const d = new Date(play.firstPitch);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
}

// result may be an object ({ status, homeScore, awayScore, units }) or a bare
// status with the scores on the pick.
function readResult(play) {
  const r = play.result;
  if (!r) return null;
  if (typeof r === 'string') return { status: r, homeScore: play.homeScore, awayScore: play.awayScore, units: play.units };
  return r;
}

function TeamLogo({ team }) {
  const [failed, setFailed] = useState(false);
  if (!team?.logo_url || failed) return null;
  return <img src={team.logo_url} alt={teamName(team)} className="cbpc-logo" onError={() => setFailed(true)} />;
}

function ResultTag({ play }) {
  const r = readResult(play);
  if (!r || !r.status || r.status === 'pending') return null;
  const score = r.homeScore != null && r.awayScore != null ? `${r.homeScore}-${r.awayScore}` : null;
  if (r.status === 'won') {
    return (
      <span className="cbpc-result won">
        ✓ Won{score && ` · ${score}`}{r.units != null && <span className={plCls(r.units)}> · {fmtUnits(r.units)}</span>}
      </span>
    );
  }
  if (r.status === 'lost') {
    return (
      <span className="cbpc-result lost">
        ✕ Lost{score && ` · ${score}`}{r.units != null && <span className={plCls(r.units)}> · {fmtUnits(r.units)}</span>}
      </span>
    );
  }
  if (r.status === 'void') return <span className="cbpc-result void">Postponed</span>;
  return null;
}

function AiAgreement({ ai }) {
  if (ai == null) return <span className="cbpc-ai none">No Scout AI report</span>;
  const conf = ai.confidence != null ? ` (confidence ${ai.confidence}/5)` : '';
  return ai.agrees
    ? <span className="cbpc-ai agrees">Scout AI agrees{conf}</span>
    : <span className="cbpc-ai disagrees">Scout AI disagrees{conf}</span>;
}

// Props for the Track bet button on a pick. The button loads Kalshi's
// tradable price itself (premium and admins) to pre-fill the odds.
function trackProps(play) {
  const side = pickSide(play);
  const team = (t) => ({ id: t?.team_id, abbr: teamAbbr(t), name: teamName(t) });
  const hwp = play.homeWinProb ?? (play.modelProb != null && side ? (side === 'home' ? play.modelProb : 1 - play.modelProb) : null);
  const conv = play.conviction;
  return {
    game: { league: play.league, gamePk: play.gamePk, startUtc: play.firstPitch, tbd: play.startTimeTbd === true, home: team(play.home), away: team(play.away) },
    side: side || 'home',
    modelProb: hwp != null ? { home: hwp, away: 1 - hwp } : null,
    scoutPrompt: play.reasoning?.rationale || play.scoutReasoning || '',
    confidence: conv != null ? Math.max(1, Math.min(5, Math.round(conv <= 1 ? conv * 5 : conv))) : null,
  };
}
const isOpenPick = (play) => { const r = readResult(play); return !r || !r.status || r.status === 'pending'; };

// ── Pick card ─────────────────────────────────────────────────────────────────

function PickCard({ play, onOpen, reason, showMarket }) {
  const side = pickSide(play);
  const picked = side ? play[side] : null;
  const consensusCls = CONSENSUS_CLS[play.consensus?.level] || 'pass';
  const time = firstPitchLabel(play);
  // Kalshi's numbers are admins only (showMarket); everyone else gets the
  // model's odds and no break-even / edge (both are measured against Kalshi).
  const hasMarket = showMarket && play.odds != null;
  // bandOdds: the odds the board's band was judged on, Kalshi's tradable price
  // or (bandSource "model") the model's fair price. Older boards don't have it.
  const modelBand = play.bandOdds != null && play.bandSource === 'model';
  const shownOdds = showMarket ? (play.bandOdds ?? play.odds)
    : modelBand ? play.bandOdds : fairOdds(play.modelProb);
  const oddsSource = !showMarket ? 'Model odds'
    : play.bandOdds != null ? (modelBand ? 'Model odds' : 'Kalshi') : (hasMarket ? 'Kalshi' : null);
  return (
    <div className={`sd-bp-card cbpc-card ${consensusCls}`}>
      <div className="sd-bp-card-top">
        <span className="cbpc-league">{play.league}</span>
        {play.consensus?.label && <span className={`cbpc-consensus ${consensusCls}`}>{play.consensus.label}</span>}
        <ResultTag play={play} />
      </div>

      <div className="cbpc-title">
        {/* Only the team the pick is on. */}
        {picked && <span className="cbpc-logos"><TeamLogo team={picked} /></span>}
        {/* The picked team, with the market under it (the opponent is in the War Room). */}
        <span className="cbpc-title-text">
          <span className="sd-bp-sel">{picked ? teamName(picked) : play.selection}</span>
          <span className="sd-bp-subject">Moneyline</span>
        </span>
      </div>

      <div className="cbpc-time">
        {time}
        {Number(play.scheduledInnings) === 7 && <span className="cbpc-inn">7 inn</span>}
      </div>

      <div className="sd-bp-stats cbpc-nums">
        <div className="sd-bp-stat">
          <span>Model</span>
          <strong>{play.modelProb != null ? `${toPct(play.modelProb)}%` : '—'}</strong>
        </div>
        {shownOdds != null ? (
          <div className="sd-bp-stat">
            <span>Odds</span>
            <strong className={shownOdds > 0 ? 'pos' : 'neg'}>{fmtOdds(shownOdds)}</strong>
            {oddsSource && <small className="cbpc-odds-src">{oddsSource}</small>}
          </div>
        ) : showMarket ? (
          <div className="sd-bp-stat"><span>Market</span><strong className="cbpc-nomarket">No Kalshi market</strong></div>
        ) : null}
        {hasMarket && play.breakEven != null && (
          <div className="sd-bp-stat">
            <span>Break-even</span>
            <strong>{toPct(play.breakEven)}%</strong>
          </div>
        )}
        {showMarket && (
          <div className="sd-bp-stat">
            <span>Edge</span>
            <strong className={plCls(play.edge)}>{fmtEdge(play.edge)}</strong>
          </div>
        )}
        {play.conviction != null && (
          <div className="sd-bp-stat">
            <span>Conviction</span>
            <ConvictionDots n={play.conviction} />
          </div>
        )}
      </div>

      <AiAgreement ai={play.aiAgreement} />
      {reason && <p className="cbpc-reason">{reason}</p>}

      <div className="cbpc-actions">
        <button type="button" className="sd-bp-cta cbpc-cta" onClick={() => onOpen(play)}>War Room →</button>
        {isOpenPick(play) && <TrackWinterBet {...trackProps(play)} className="cbpc-track" label="+ Track bet" />}
      </div>
    </div>
  );
}

// ── War Room drawer ───────────────────────────────────────────────────────────

function CbpcWarRoom({ play, onClose, showMarket }) {
  // Votes are home / away / pass: show the team voted for.
  const voteMeta = (vote) => {
    if (vote === 'home' || vote === 'away') {
      return { cls: pickSide(play) === vote ? 'play' : 'fade', label: teamName(play[vote]) || vote.toUpperCase() };
    }
    return { cls: 'pass', label: 'Pass' };
  };
  return (
    <DrawerShell onClose={onClose}>
      <div className="sd-drawer-head">
        <span className="cbpc-league">{play.league}</span>
        <h2 className="sd-drawer-sel">{play.selection}</h2>
        <div className="sd-drawer-meta">
          <span className="sd-subject">{teamName(play.away)} @ {teamName(play.home)}</span>
          {play.consensus?.label && (
            <span className={`cbpc-consensus ${CONSENSUS_CLS[play.consensus.level] || 'pass'}`}>{play.consensus.label}</span>
          )}
        </div>
        <div className="sd-drawer-nums">
          <div><span className="sd-num-lbl">Model</span><span className="sd-num">{play.modelProb != null ? `${toPct(play.modelProb)}%` : '—'}</span></div>
          {showMarket ? (
            <>
              <div><span className="sd-num-lbl">Odds</span><span className={`sd-num ${play.odds > 0 ? 'pos' : 'neg'}`}>{play.odds != null ? fmtOdds(play.odds) : 'No market'}</span></div>
              <div><span className="sd-num-lbl">Edge</span><span className={`sd-num ${plCls(play.edge)}`}>{fmtEdge(play.edge)}</span></div>
            </>
          ) : fairOdds(play.modelProb) != null && (
            <div><span className="sd-num-lbl">Model odds</span><span className={`sd-num ${fairOdds(play.modelProb) > 0 ? 'pos' : 'neg'}`}>{fmtOdds(fairOdds(play.modelProb))}</span></div>
          )}
        </div>
      </div>

      {play.reasoning?.rationale && (
        <div className="sd-verdict"><strong>Why this, now:</strong> {play.reasoning.rationale}</div>
      )}
      {play.scoutReasoning && <p className="cbpc-scout-reasoning">{play.scoutReasoning}</p>}

      <AnalystPanel analysts={play.analysts} voteMeta={voteMeta} />
      {isOpenPick(play) && (
        <div className="cbpc-drawer-track">
          <TrackWinterBet {...trackProps(play)} className="sd-btn primary" label="+ Track bet" />
        </div>
      )}
    </DrawerShell>
  );
}

// ── Season record strip ───────────────────────────────────────────────────────

function RecordStrip({ record, season, children }) {
  if (!record) return null;
  const win = toPct(record.winRate);
  return (
    <div className="sd-record cbpc-record">
      <div className="sd-record-head">
        <span className="sd-record-title">
          <img src={profitAndLossIcon} alt="" className="sd-record-title-icon" />
          CBPC Scout Desk record{season ? ` · ${season}` : ''}
        </span>
        <span className="sd-muted">
          {[record.void ? `${record.void} postponed` : null, record.pending ? `${record.pending} pending` : null].filter(Boolean).join(' · ')}
        </span>
      </div>
      <div className="sd-record-stats">
        <div className="sd-rstat"><span className="sd-rstat-lbl">Record</span><span className="sd-rstat-val">{record.won ?? 0}-{record.lost ?? 0}</span></div>
        <div className="sd-rstat"><span className="sd-rstat-lbl">Win rate</span><span className="sd-rstat-val">{win != null ? `${win}%` : '—'}</span></div>
        <div className="sd-rstat">
          <span className="sd-rstat-lbl">Units{record.pricedPicks != null ? ` (${record.pricedPicks} priced)` : ''}</span>
          <span className={`sd-rstat-val ${plCls(record.units)}`}>{record.units != null ? fmtUnits(record.units) : '—'}</span>
        </div>
      </div>
      {children}
    </div>
  );
}

// ── Daily log (inside the record card, like the MLB Track Record) ──────────
// There's no history endpoint for the CBPC desk, so the week on screen is read
// from each day's board (/scout-desk/cbpc/board?date=); a day without a board
// isn't shown. Results come off each pick (won / lost / void / pending).

const WEEK = 7;
const dayDate = (iso) => new Date(`${iso}T12:00:00`);
const shortDow = (iso) => dayDate(iso).toLocaleDateString('en-US', { weekday: 'short' });
const monthDay = (iso) => dayDate(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const longDate = (iso) => dayDate(iso).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

function daySummary(picks) {
  let won = 0, lost = 0, pending = 0, units = null;
  picks.forEach(p => {
    const r = readResult(p);
    const st = r?.status || 'pending';
    if (st === 'won') won += 1;
    else if (st === 'lost') lost += 1;
    else if (st !== 'void') pending += 1;
    if (r?.units != null) units = (units ?? 0) + Number(r.units);
  });
  return { won, lost, pending, units };
}

function DailyLog({ onOpen, updates }) {
  const today = etToday();
  const [weekEnd, setWeekEnd] = useState(today);
  const [boardDays, setDays] = useState(null);
  const [selected, setSelected] = useState(null);
  const [openKey, setOpenKey] = useState(null); // the War Room update tooltip showing

  // Days with a board, plus War Room update days in this week that had no
  // board (an empty day, still highlighted). Updates outside the week are ignored.
  const days = useMemo(() => {
    if (!boardDays) return null;
    const start = shiftDate(weekEnd, -(WEEK - 1));
    const have = new Set(boardDays.map(d => d.date));
    const extra = (updates ? [...updates.keys()] : [])
      .filter(k => k >= start && k <= weekEnd && !have.has(k))
      .map(k => ({ date: k, picks: [], won: 0, lost: 0, pending: 0, units: null, noBoard: true }));
    return [...boardDays, ...extra].sort((a, b) => (a.date < b.date ? -1 : 1));
  }, [boardDays, updates, weekEnd]);

  useEffect(() => {
    let alive = true;
    setDays(null);
    const dates = Array.from({ length: WEEK }, (_, i) => shiftDate(weekEnd, i - (WEEK - 1)));
    Promise.all(dates.map(d => cbpcAdminService.getScoutDeskBoard(d).then(res => ({ date: d, board: res?.board })).catch(() => ({ date: d, board: null }))))
      .then(list => {
        if (!alive) return;
        const withBoards = list
          .filter(x => Array.isArray(x.board?.picks))
          .map(x => ({ date: x.date, picks: x.board.picks, ...daySummary(x.board.picks) }));
        setDays(withBoards);
        setSelected(withBoards.length ? withBoards[withBoards.length - 1].date : null);
      });
    return () => { alive = false; };
  }, [weekEnd]);

  const sel = days?.find(d => d.date === selected) || null;
  const rangeLabel = `${monthDay(shiftDate(weekEnd, -(WEEK - 1)))} – ${monthDay(weekEnd)}`;

  return (
    <div className="sd-record-daily">
      <div className="sd-record-daily-head">
        <span className="sd-record-daily-title">Daily log</span>
        <span className="sd-muted">{boardDays ? `${boardDays.length} day${boardDays.length === 1 ? '' : 's'} with a board` : 'Loading…'}</span>
      </div>
      <div className="sd-cal">
        <div className="sd-cal-head">
          <button className="sd-cal-nav" onClick={() => setWeekEnd(d => shiftDate(d, -WEEK))} aria-label="Earlier week">‹</button>
          <span className="sd-cal-title">{rangeLabel}</span>
          <button className="sd-cal-nav" onClick={() => setWeekEnd(d => { const n = shiftDate(d, WEEK); return n > today ? today : n; })} disabled={weekEnd >= today} aria-label="Later week">›</button>
        </div>

        <div className="sd-week-strip">
          {(days || []).map(d => {
            const tint = d.noBoard ? 'none' : d.units > 0 ? 'win' : d.units < 0 ? 'loss' : 'even';
            const ups = updates?.get(d.date);
            const rec = d.noBoard ? '—' : `${d.won}-${d.lost}${d.pending ? ` · ${d.pending}p` : ''}`;
            const cell = (
              <button
                key={d.date}
                className={`sd-week-box sd-cal-cell--${tint}${selected === d.date ? ' sd-cal-cell--sel' : ''}${ups ? ' sd-cal-cell--update' : ''}`}
                aria-label={ups ? `${updatesAriaLabel(d.date, ups.length)}. ${d.noBoard ? 'No board' : `Record ${d.won}-${d.lost}`}` : undefined}
                onClick={() => { setSelected(d.date); setOpenKey(k => (k === d.date ? k : null)); }}
              >
                <span className="sd-week-dow">{shortDow(d.date)}</span>
                <span className="sd-week-date">{monthDay(d.date)}</span>
                <span className="sd-cal-rec">{rec}</span>
                {d.units != null && <span className={`sd-cal-u ${plCls(d.units)}`}>{fmtUnits(d.units)}</span>}
              </button>
            );
            return ups ? (
              <UpdateDay key={d.date} dateKey={d.date} entries={ups} openKey={openKey} setOpenKey={setOpenKey}>{cell}</UpdateDay>
            ) : cell;
          })}
          {days && days.length === 0 && <div className="sd-muted sd-cal-nopicks">No CBPC boards this week.</div>}
        </div>

        {sel && (
          <div className="sd-cal-detail">
            <div className="sd-cal-detail-head">
              <span className="sd-cal-detail-date">{longDate(sel.date)}</span>
              <span className="sd-muted">{sel.noBoard ? 'No board' : `${sel.won}-${sel.lost}${sel.pending ? ` · ${sel.pending} pending` : ''}`}</span>
              {sel.units != null && <span className={`sd-day-u ${plCls(sel.units)}`}>{fmtUnits(sel.units)}</span>}
            </div>
            {sel.picks.length === 0 ? <div className="sd-muted sd-cal-nopicks">{sel.noBoard ? 'No CBPC board this day.' : 'No picks on this board.'}</div> : sel.picks.map((p, j) => {
              const r = readResult(p);
              const st = r?.status || 'pending';
              const score = r?.homeScore != null && r?.awayScore != null ? `${teamAbbr(p.away)} ${r.awayScore} · ${teamAbbr(p.home)} ${r.homeScore}` : null;
              return (
                <button key={p.id || j} type="button" className="sd-day-pick sd-day-pick--button" onClick={() => onOpen(p)} title="Open the War Room for this pick">
                  <span className="sd-day-sel">{p.selection} <span className="sd-muted">({p.league})</span></span>
                  <span className="sd-muted">{score || firstPitchLabel(p) || '—'}</span>
                  <span className={`sd-day-status ${st === 'void' ? 'push' : st}`}>{st === 'void' ? 'postponed' : st}</span>
                  {r?.units != null && <span className={`sd-day-pnl ${plCls(r.units)}`}>{fmtUnits(r.units)}</span>}
                  <span className="sd-day-matchup" aria-hidden="true">War Room →</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Board (the Scout Desk's Winter filter) ──────────────────────────────────

export function CbpcBoard() {
  const navigate = useNavigate();
  const { isAdmin } = useAuth();
  const location = useLocation();
  // War Room updates for the record calendar (admins only): loaded once with the board.
  const cbpcUpdates = useWarRoomUpdates(CHANGELOG_AREAS.cbpc, !!isAdmin);
  // Always today's board: past days live in the daily log (no date picker).
  const date = etToday();
  const [state, setState] = useState({ data: null, error: null, busy: true });
  const [openPlay, setOpenPlay] = useState(null);
  // Release windows are the server's (releaseAt / message / isPreview): the
  // board is refetched once at release time and when the tab comes back; the
  // client never reveals picks from its own clock.
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    if (reload === 0) setState(s => ({ ...s, busy: true, error: null }));
    cbpcAdminService.getScoutDeskBoard(date, reload > 0 ? { fresh: true } : undefined)
      .then(data => { if (alive) setState({ data, error: null, busy: false }); })
      .catch(err => {
        if (!alive) return;
        if (err?.status === 401) {
          navigate('/account', { replace: true, state: { from: location } });
          return;
        }
        // 403: the server isn't serving this account's tier the board yet.
        if (err?.status === 403) {
          setState({ data: null, error: 'Winter picks aren\'t available for your account yet.', busy: false });
          return;
        }
        setState({ data: null, error: err?.message || 'Failed to load the board.', busy: false });
      });
    return () => { alive = false; };
  }, [date, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  const closeDrawer = useCallback(() => setOpenPlay(null), []);
  const held = !state.data?.board && !!state.data?.message; // built, not released to this viewer
  useReleaseRefetch(held || state.data?.isPreview ? [state.data?.releaseAt] : [], () => setReload(n => n + 1));

  const { data, error, busy } = state;
  const board = data?.board ?? null;
  const picks = Array.isArray(board?.picks) ? board.picks : [];
  const upsell = data?.upsell ?? null;
  const record = data?.record;
  const proofWin = record ? toPct(record.winRate) : null;

  return (
    <>
      <WinterUpsell upsell={upsell} />
      {error ? (
        <div className="sd-error">⚠ {error}</div>
      ) : busy ? (
        <div className="sd-loading"><span className="pp-loading-spinner" /><span>Loading the CBPC board…</span></div>
      ) : held ? (
        // Before release: the server's banner text as-is (the record stays below).
        <div className="sd-empty cbpc-release">
          <span className="sd-empty-icon">🔒</span>
          <p>{data.message}</p>
          <ReleaseCountdown at={data.releaseAt} prefix="Picks release in " className="release-countdown cbpc-release-countdown" />
        </div>
      ) : !board ? (
        <div className="sd-empty">
          <span className="sd-empty-icon">🗓️</span>
          <p>Today's CBPC board isn't ready yet. It's built about an hour before the first game.</p>
        </div>
      ) : (
        <>
          <div className="sd-board-head cbpc-board-head">
            <span className="sd-board-title">Today's board</span>
            <StyleChip board={board} />
            {data?.isPreview && (
              <span className="cbpc-preview" title="Only admins can see this board until it's released">
                Preview — not public until {fmtReleaseTime(data.releaseAt) || 'release'}
              </span>
            )}
            {record && (record.won || record.lost) ? (
              <span className="cbpc-proof">
                <span>Season <strong>{record.won ?? 0}-{record.lost ?? 0}</strong></span>
                {proofWin != null && <span><strong>{proofWin}%</strong> win rate</span>}
                {record.units != null && <span className={plCls(record.units)}><strong>{fmtUnits(record.units)}</strong></span>}
              </span>
            ) : null}
          </div>
          <MarketNote note={data?.marketNote} />
          {board.warRoom === 'unavailable' && <div className="cbpc-note">War Room offline: deterministic picks</div>}
          {picks.length > 0 ? (
            <div className="sd-bp-grid cbpc-grid">
              {picks.map((p, i) => <PickCard key={p.id || i} play={p} onOpen={setOpenPlay} showMarket={isAdmin} />)}
            </div>
          ) : (
            <div className="sd-empty">
              <span className="sd-empty-icon">🗓️</span>
              <p>{board.style === 'favorites'
                ? `No games reached favorites odds today${board.styleBand ? ` (${bandRange(board.styleBand)})` : ''}`
                : board.warRoom === 'answered' ? 'No edge today: the War Room passed on every game.' : 'No picks on this board.'}</p>
            </div>
          )}
          {board.builtAt && (
            <div className="cbpc-footer sd-muted">
              <span>Built {new Date(board.builtAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
            </div>
          )}
        </>
      )}

      {/* Season record under the day's picks, with the daily log inside it. */}
      <RecordStrip record={data?.record} season={data?.season}>
        <DailyLog onOpen={setOpenPlay} updates={cbpcUpdates} />
      </RecordStrip>

      {openPlay && <CbpcWarRoom play={openPlay} onClose={closeDrawer} showMarket={isAdmin} />}
    </>
  );
}

export default CbpcBoard;
