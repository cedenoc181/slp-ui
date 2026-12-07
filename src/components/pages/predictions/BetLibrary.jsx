import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import betLibraryService, { unitProfit, betPL, summarize, WINTER_BET_LEAGUES, betLeague, isWinterBet, CORR_LABEL } from '../../../data/services/betLibraryService';
import predictionsService from '../../../data/services/predictionsService';
import scheduleService from '../../../data/services/scheduleService';
import gamesService from '../../../data/services/gamesService';
import { buildMatchupCandidates, buildWinterCandidates } from '../../../data/services/matchupBets';
import cbpcService, { getTradableKalshi } from '../../../data/services/cbpcService';
import cbpcAdminService from '../../../data/services/cbpcAdminService';
import { CBPC_LEAGUES, CBPC_SLUGS } from '../../../data/constants/cbpcConstants';
import { isGameFinal, gameStartEpoch } from '../../../data/services/betGrader';
import { buildLiveTracker, getPlayerPropActual, getPitcherLineWatch, isGameLive } from '../../../data/services/liveBetTracker';
import { fetchBoxPlayers, settlePendingBets } from '../../../data/services/betSettlement';
import { getTeamById } from '../../../data/constants/apiConstants';
import LiveBetTracker from './LiveBetTracker';
import '../../../styles/predictions-page-styling/predictions.css';
import '../../../styles/predictions-page-styling/bet-library.css';

// Merges /pitchers/today/odds (ungated lines, every game) with /pitchers/today
// (gated model output, released starters only) by game_pk + side. The odds
// side is the base so a still-gated (null) prediction never wipes out real
// sportsbook/DFS lines already available for that starter.
function mergePitcherNodes(oddsRows, predRows) {
  const oddsList = Array.isArray(oddsRows) ? oddsRows : [];
  const predByPk = new Map((Array.isArray(predRows) ? predRows : []).map(g => [g.game_pk ?? g.id, g]));
  const mergeSide = (oddsSide, predSide) => (oddsSide ? { ...oddsSide, ...(predSide || {}) } : predSide || null);
  return oddsList.map(g => {
    const pred = predByPk.get(g.game_pk) ?? null;
    return {
      ...g,
      away_pitcher: mergeSide(g.away_pitcher, pred?.away_pitcher),
      home_pitcher: mergeSide(g.home_pitcher, pred?.home_pitcher),
    };
  });
}

// ── Display helpers ───────────────────────────────────────────────────────────

function fmtOdds(n) {
  if (n == null || Number.isNaN(n)) return '—';
  return n > 0 ? `+${n}` : String(n);
}

function fmtUnits(n) {
  const v = Number(n) || 0;
  const sign = v > 0 ? '+' : '';
  return `${sign}${v.toFixed(2)}u`;
}

function fmtPct(n) {
  if (n == null || Number.isNaN(n)) return '—';
  return `${n >= 0 ? '' : ''}${n.toFixed(1)}%`;
}

function plClass(n) {
  if (n > 0) return 'pos';
  if (n < 0) return 'neg';
  return 'flat';
}

const STATUS_META = {
  pending: { label: 'Pending', cls: 'pending' },
  won:     { label: 'Won',     cls: 'won' },
  lost:    { label: 'Lost',    cls: 'lost' },
  push:    { label: 'Push',    cls: 'push' },
};

const MARKETS = [
  'Moneyline', 'Run Line', 'Total', 'F5 Moneyline', 'NRFI',
  'Strikeouts', 'Pitcher Outs', 'Earned Runs', 'Hits Allowed',
  'Hits', 'Total Bases', 'Home Run', 'RBIs', 'Stolen Bases',
];

// ── Confidence dots (reused visual from the overview/prop pages) ──────────────

function ConfidenceDots({ value }) {
  const v = Math.max(0, Math.min(5, Number(value) || 0));
  return (
    <span className="bl-conf-dots" aria-label={`Confidence ${v} of 5`}>
      {Array.from({ length: 5 }, (_, i) => (
        <span key={i} className={`bl-conf-dot${i < v ? ' filled' : ''}`} />
      ))}
    </span>
  );
}

// ── Summary stat card ─────────────────────────────────────────────────────────

function StatCard({ label, value, sub, tone }) {
  return (
    <div className={`bl-stat-card${tone ? ` tone-${tone}` : ''}`}>
      <span className="bl-stat-label">{label}</span>
      <span className="bl-stat-value">{value}</span>
      {sub != null && <span className="bl-stat-sub">{sub}</span>}
    </div>
  );
}

// ── Add-bet modal ─────────────────────────────────────────────────────────────

const EMPTY_FORM = {
  correlation: 'taken',
  matchup: '',
  gamePk: null,
  market: 'Moneyline',
  selection: '',
  odds: '',
  modelProb: '',
  ev: '',
  confidence: '',          // fixed by Scout AI on selection — not user-editable
  scoutPrompt: '',
  isFade: false,
  gradeMeta: null,         // how to auto-settle this bet (set on selection)
};

// Winter-league games (today only, ET, every league incl. the Serie del
// Caribe) offered in the matchup picker. Moneyline is the only market.
const winterStart = (g) => (g.start_time_tbd ? null : (Date.parse(g.game_datetime_utc) || null));

function AddBetModal({ onClose, onSave, matchups = [], gamesById = {}, winterMatchups = [], winterById = {} }) {
  const { isPremium } = useAuth();
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [matchupMode, setMatchupMode] = useState(matchups.length || winterMatchups.length ? 'select' : 'custom');
  const winterGame = form.gamePk != null ? winterById[form.gamePk] : null;

  // Selection typeahead — candidate bets for the chosen matchup
  const [candidates, setCandidates] = useState([]);
  const [candLoading, setCandLoading] = useState(false);
  const [selOpen, setSelOpen] = useState(false);
  // Only filter by the input text while the user is actively typing. After a
  // pick (or before typing) the full list is shown so they can swap selection.
  const [selTyping, setSelTyping] = useState(false);

  const set = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.value }));

  const onMatchupSelect = (e) => {
    const val = e.target.value;
    // Changing the matchup invalidates everything below it — clear the prior game's data.
    const cleared = { selection: '', odds: '', modelProb: '', ev: '', confidence: '', scoutPrompt: '', isFade: false, gradeMeta: null, oddsNote: null };
    setSelTyping(false);
    setSelOpen(false);
    if (val === '__custom') {
      setMatchupMode('custom');
      setForm(f => ({ ...f, ...cleared, matchup: '', gamePk: null }));
      return;
    }
    const g = matchups.find(m => String(m.gamePk) === val) || winterMatchups.find(m => String(m.gamePk) === val);
    // Winter games: moneyline only.
    setForm(f => ({ ...f, ...cleared, matchup: g ? g.value : '', gamePk: g ? g.gamePk : null, ...(g?.winter ? { market: 'Moneyline' } : {}) }));
  };

  // Fetch + build candidate bets whenever the selected game changes.
  // Pitcher props: /pitchers/today/odds (ungated, every game) merged with
  // /pitchers/today (gated model output) — so a game within 2h of first pitch
  // isn't the only one offering pitcher-prop candidates.
  useEffect(() => {
    if (form.gamePk == null) { setCandidates([]); return; }
    let cancelled = false;
    setCandLoading(true);
    // Winter game: both moneylines, with the Scout AI report's side flagged.
    // Kalshi's tradable price pre-fills the odds for premium users and admins.
    const wg = winterById[form.gamePk];
    if (wg) {
      const hasModel = isPremium && wg.slug !== 'cs';
      Promise.all([
        hasModel ? cbpcAdminService.getMoneyline(wg.slug, wg.date).catch(() => null) : Promise.resolve(null),
        isPremium ? getTradableKalshi(wg.slug, wg.game_pk) : Promise.resolve(null),
      ])
        .then(([data, kalshi]) => {
          if (cancelled) return;
          const prediction = (data?.games || []).find(x => String(x.game_pk) === String(wg.game_pk)) || null;
          setCandidates(buildWinterCandidates({ game: wg, prediction, kalshi }));
          setCandLoading(false);
          setSelOpen(true);
        });
      return () => { cancelled = true; };
    }
    Promise.allSettled([
      predictionsService.getPitchersTodayOdds(),
      predictionsService.getPitchersToday(),
      predictionsService.getBattersByGamePk(form.gamePk),
    ]).then(([oddsRes, predRes, battersRes]) => {
      if (cancelled) return;
      const pitchers = mergePitcherNodes(
        oddsRes.status === 'fulfilled' ? oddsRes.value : [],
        predRes.status === 'fulfilled' ? predRes.value : []
      );
      const batters = battersRes.status === 'fulfilled' ? battersRes.value : null;
      setCandidates(buildMatchupCandidates({ game: gamesById[form.gamePk], pitchers, batters }));
      setCandLoading(false);
    });
    return () => { cancelled = true; };
  }, [form.gamePk, gamesById, winterById, isPremium]);

  const selQuery = form.selection.trim().toLowerCase();
  // Scope suggestions to the chosen market, then narrow by the typed query.
  const marketCands = useMemo(
    () => candidates.filter(c => c.market === form.market),
    [candidates, form.market]
  );
  const filteredCands = useMemo(() => {
    if (!marketCands.length) return [];
    const q = selTyping ? selQuery : '';
    const list = q ? marketCands.filter(c => c.search.includes(q)) : marketCands;
    return list.slice(0, 40);
  }, [marketCands, selQuery, selTyping]);

  const pickCandidate = (c) => {
    setForm(f => ({
      ...f,
      selection:  c.selection,
      market:     c.market || f.market,
      odds:       c.odds != null ? String(c.odds) : '',
      modelProb:  c.modelProb != null ? String(c.modelProb) : '',
      ev:         c.ev != null ? String(c.ev) : '',
      // Scout AI reasoning + confidence for this market, auto-populated (fixed)
      scoutPrompt: c.scoutPrompt ?? '',
      confidence:  c.scoutConfidence != null ? String(c.scoutConfidence) : '',
      // Muted (0) confidence means this side fades Scout AI's recommendation
      isFade:      c.scoutConfidence === 0,
      gradeMeta:   c.grade ?? null,
      oddsNote:    c.oddsNote ?? null,
    }));
    setSelTyping(false);
    setSelOpen(false);
  };

  const oddsOk = form.odds !== '' && !Number.isNaN(Number(form.odds)) && Math.abs(Number(form.odds)) >= 100;
  const valid = form.selection.trim() && oddsOk;
  // Why Track bet is off (shown in the footer), so an empty odds box isn't a mystery.
  const blockedBy = !form.selection.trim() ? 'Pick a selection to track.'
    : !oddsOk ? (form.odds === '' ? 'Enter the odds you got to track this bet.' : 'Odds must be American odds, e.g. +120 or -135.')
    : null;
  const needOdds = !!form.selection.trim() && !oddsOk;

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [onClose]);

  const submit = async () => {
    if (!valid || saving) return;
    setSaving(true);
    const game = form.gamePk != null && !winterGame ? gamesById[form.gamePk] : null;
    await onSave({
      ...(winterGame ? { league: (CBPC_LEAGUES[winterGame.slug]?.code || winterGame.slug).toUpperCase() } : {}),
      correlation: form.correlation,
      matchup:     form.matchup.trim(),
      market:      form.market,
      selection:   form.selection.trim(),
      odds:        Number(form.odds),
      modelProb:   form.modelProb !== '' ? Number(form.modelProb) : null,
      ev:          form.ev !== '' ? Number(form.ev) : null,
      confidence:  form.confidence !== '' ? Number(form.confidence) : null,
      scoutPrompt: form.scoutPrompt.trim(),
      gamePk:      form.gamePk ?? null,
      isFade:      form.isFade,
      grade:       form.gradeMeta,
      gameStartEpoch: winterGame ? winterStart(winterGame) : game ? gameStartEpoch(game) : null,
      status:      'pending',
    });
    setSaving(false);
    onClose();
  };

  // Live P/L preview if this bet were to win at the entered odds
  const previewProfit = form.odds !== '' && !Number.isNaN(Number(form.odds))
    ? unitProfit(Number(form.odds))
    : null;

  return createPortal(
    <div className="bl-modal-overlay" onClick={onClose} role="dialog" aria-modal="true">
      <div className="bl-modal" onClick={e => e.stopPropagation()}>
        <div className="bl-modal-header">
          <h2>Track a bet</h2>
          <button className="bl-modal-close" onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className="bl-modal-body">
          {/* Correlation toggle */}
          <div className="bl-field">
            <label className="bl-field-label">Your correlation</label>
            <div className="bl-seg">
              {['taken', 'watchlist'].map(c => (
                <button
                  key={c}
                  type="button"
                  className={`bl-seg-btn${form.correlation === c ? ' active' : ''} corr-${c}`}
                  onClick={() => setForm(f => ({ ...f, correlation: c }))}
                >
                  {c === 'taken' ? `✓ ${CORR_LABEL.taken}` : `👁 ${CORR_LABEL.watchlist}`}
                </button>
              ))}
            </div>
            <span className="bl-field-hint">
              {form.correlation === 'taken'
                ? 'Counts toward your tracked P/L.'
                : "Tracking (not placed): a bet you were interested in but didn't place. Not counted in your taken P/L."}
            </span>
          </div>

          <div className="bl-field-row">
            <div className="bl-field">
              <label className="bl-field-label">Matchup</label>
              {matchupMode === 'select' ? (
                <select
                  className="bl-input"
                  value={form.gamePk != null ? String(form.gamePk) : ''}
                  onChange={onMatchupSelect}
                >
                  <option value="">Select today's matchup…</option>
                  {matchups.length > 0 && (
                    <optgroup label="MLB · today">
                      {matchups.map(m => (
                        <option key={m.gamePk} value={String(m.gamePk)}>{m.label}</option>
                      ))}
                    </optgroup>
                  )}
                  {/* Winter games grouped by league, like the Standings league picker. */}
                  {CBPC_SLUGS.map(slug => {
                    const games = winterMatchups.filter(m => m.slug === slug);
                    if (!games.length) return null;
                    const lg = CBPC_LEAGUES[slug];
                    return (
                      <optgroup key={slug} label={lg.isNations ? `${lg.name} · moneyline` : `${lg.code} · ${lg.country} · moneyline`}>
                        {games.map(m => (
                          <option key={`w-${m.gamePk}`} value={String(m.gamePk)}>{m.label}</option>
                        ))}
                      </optgroup>
                    );
                  })}
                  <option value="__custom">＋ Custom matchup…</option>
                </select>
              ) : (
                <div className="bl-matchup-custom">
                  <input className="bl-input" placeholder="NYY @ BOS" value={form.matchup} onChange={set('matchup')} />
                  {(matchups.length > 0 || winterMatchups.length > 0) && (
                    <button type="button" className="bl-link-btn" onClick={() => setMatchupMode('select')}>
                      Use today's list
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className="bl-field">
              <label className="bl-field-label">Market</label>
              {winterGame ? (
                // Winter leagues: moneyline is the only market offered.
                <div className="bl-input bl-input-static" aria-readonly="true">Moneyline</div>
              ) : (
              <select
                className="bl-input"
                value={form.market}
                onChange={(e) => {
                  // Switching market resets the selection (and its auto-filled
                  // odds/prob/EV + scout reasoning) so the field reflects the new market.
                  setForm(f => ({ ...f, market: e.target.value, selection: '', odds: '', modelProb: '', ev: '', scoutPrompt: '', confidence: '', isFade: false, gradeMeta: null }));
                  setSelTyping(false);
                  if (form.gamePk != null) setSelOpen(true);
                }}
              >
                {MARKETS.map(m => <option key={m} value={m}>{m}</option>)}
              </select>
              )}
            </div>
          </div>

          <div className="bl-field">
            <label className="bl-field-label">Selection *</label>
            <div className="bl-combo">
              <input
                className="bl-input"
                placeholder={winterGame ? 'Pick a team…' : form.gamePk != null ? 'Type a team, pitcher, or batter…' : 'Boston Red Sox ML · Over 7.5 · Skubal Over 6.5 K'}
                value={form.selection}
                onChange={(e) => { setForm(f => ({ ...f, selection: e.target.value, isFade: false, gradeMeta: null, oddsNote: null })); setSelTyping(true); setSelOpen(true); }}
                onFocus={() => setSelOpen(true)}
                onBlur={() => setTimeout(() => setSelOpen(false), 130)}
                autoComplete="off"
              />
              {selOpen && form.gamePk != null && (
                <div className="bl-combo-list">
                  {candLoading ? (
                    <div className="bl-combo-empty">Loading matchup bets…</div>
                  ) : filteredCands.length === 0 ? (
                    <div className="bl-combo-empty">
                      {candidates.length === 0
                        ? 'No prediction bets found for this matchup yet.'
                        : marketCands.length === 0
                          ? `No ${form.market} bets for this matchup.`
                          : 'No match — keep typing or enter manually.'}
                    </div>
                  ) : (
                    filteredCands.map((c, i) => (
                      <button
                        key={`${c.selection}-${i}`}
                        type="button"
                        className={`bl-combo-item${c.scoutPick ? ' is-scout' : ''}`}
                        onMouseDown={(e) => { e.preventDefault(); pickCandidate(c); }}
                      >
                        <span className="bl-combo-item-main">
                          <span className="bl-combo-item-sel">
                            {c.selection}
                            {c.scoutPick && <span className="bl-combo-scout-tag">✨ Scout AI lean</span>}
                          </span>
                          {!winterGame && <span className="bl-combo-item-market">{c.market}</span>}
                        </span>
                        <span className="bl-combo-item-nums">
                          {c.odds != null && <span className={`bl-combo-odds ${c.odds > 0 ? 'pos' : 'neg'}`}>{fmtOdds(c.odds)}</span>}
                          {c.modelProb != null && <span className="bl-combo-prob">{c.modelProb}%</span>}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
            {form.isFade ? (
              <span className="bl-fade-flag">⚠ Fade — this bet is against Scout AI's recommended side</span>
            ) : winterGame ? (
              <span className="bl-field-hint">
                Winter-league moneyline. ✨ marks the team the Scout AI report lines up with.
                {candidates.length > 0 && candidates.every(c => c.odds == null) ? ' Enter the odds you actually got.' : ''}
              </span>
            ) : form.gamePk != null && (
              <span className="bl-field-hint">
                Suggestions from this matchup's predictions — picking one auto-fills odds, probability, and EV.
              </span>
            )}
          </div>

          <div className="bl-field-row">
            <div className="bl-field">
              <label className="bl-field-label" htmlFor="bl-odds">Odds *</label>
              <input
                id="bl-odds"
                className={`bl-input${needOdds ? ' bl-input--required' : ''}`}
                placeholder="e.g. +120"
                value={form.odds}
                onChange={set('odds')}
                inputMode="numeric"
                aria-invalid={needOdds}
              />
              {needOdds && form.odds === '' && (
                <span className="bl-field-hint bl-field-hint--warn">
                  {form.oddsNote === 'placeholder'
                    ? 'Kalshi only has a placeholder quote for this team (no trades). Enter the price you got.'
                    : winterGame ? 'No tradable Kalshi price to pre-fill. Enter the price you got.' : 'Enter the price you got.'}
                </span>
              )}
            </div>
            <div className="bl-field">
              <label className="bl-field-label">Model prob %</label>
              <input className="bl-input" placeholder="65" value={form.modelProb} onChange={set('modelProb')} inputMode="numeric" />
            </div>
            <div className="bl-field">
              <label className="bl-field-label">EV %</label>
              <input className="bl-input" placeholder="12.4" value={form.ev} onChange={set('ev')} inputMode="numeric" />
            </div>
          </div>

          <div className="bl-field">
            <label className="bl-field-label">Scout AI confidence</label>
            <div className="bl-conf-readonly">
              {Number(form.confidence) > 0 ? (
                <>
                  <ConfidenceDots value={form.confidence} />
                  <span className="bl-conf-readonly-num">{form.confidence}/5</span>
                </>
              ) : (
                <span className="bl-conf-readonly-none">
                  {form.isFade ? 'Muted — fading Scout AI' : 'No Scout AI rating for this pick'}
                </span>
              )}
            </div>
          </div>

          <div className="bl-field">
            <label className="bl-field-label">Scout AI prompt / reasoning</label>
            <textarea
              className="bl-input bl-textarea"
              rows={4}
              placeholder="Paste the Scout AI prompt or reasoning that led to this pick…"
              value={form.scoutPrompt}
              onChange={set('scoutPrompt')}
            />
          </div>

          {previewProfit != null && (
            <div className="bl-preview">
              <span>If this wins (1u): </span>
              <strong className="pos">{fmtUnits(previewProfit)}</strong>
            </div>
          )}
        </div>

        <div className="bl-modal-footer">
          {blockedBy && <span className="bl-footer-why">{blockedBy}</span>}
          <button className="bl-btn ghost" onClick={onClose}>Cancel</button>
          <button className="bl-btn primary" onClick={submit} disabled={!valid || saving} title={blockedBy || undefined}>
            {saving ? 'Saving…' : 'Track bet'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ── Bet row ───────────────────────────────────────────────────────────────────

// Market-line movement for a pending pitcher_prop bet — independent of
// liveTracker (which only renders once the game itself is in progress).
function PitcherLineWatch({ watch }) {
  if (!watch) return null;
  const { currentLine, currentPrice, preferredBookPrice, preferredBookTitle, dfsLines, trackedLine, trackedOdds, lineMoved, priceMoved } = watch;
  if (currentLine == null && currentPrice == null && !dfsLines.length) return null;

  return (
    <div className="bl-live watch" role="status">
      <span className="bl-live-badge">Line Watch</span>
      <div className="bl-live-body">
        {currentLine != null && (
          <span className="bl-live-metric">
            Line <strong>{currentLine}</strong>
            {lineMoved && <span className="bl-live-note"> (tracked {trackedLine})</span>}
          </span>
        )}
        {currentPrice != null && (
          <span className="bl-live-target">
            {fmtOdds(currentPrice)}
            {priceMoved && <span className="bl-live-note"> (was {fmtOdds(trackedOdds)})</span>}
          </span>
        )}
        {preferredBookPrice != null && (
          <span className="bl-live-tag">{preferredBookTitle} {fmtOdds(preferredBookPrice)}</span>
        )}
        {dfsLines.map(d => (
          <span key={`${d.title}-${d.line}`} className="bl-live-tag">DFS · {d.title} {d.line}</span>
        ))}
      </div>
    </div>
  );
}

function BetRow({ bet, onStatus, onRemove, liveTracker, actual, lineWatch }) {
  const [open, setOpen] = useState(false);
  const isPlayerProp = bet.grade?.type === 'pitcher_prop' || bet.grade?.type === 'batter_prop';
  const pl = betPL(bet);
  const settled = bet.status === 'won' || bet.status === 'lost' || bet.status === 'push';
  const status = STATUS_META[bet.status] ?? STATUS_META.pending;

  return (
    <div className={`bl-row corr-${bet.correlation} status-${bet.status}${liveTracker ? ' is-live' : ''}`}>
      {liveTracker && <LiveBetTracker tracker={liveTracker} />}
      <PitcherLineWatch watch={lineWatch} />
      <div className="bl-row-main">
        {/* Correlation badge */}
        <span className={`bl-corr-badge corr-${bet.correlation}`}>
          {bet.correlation === 'taken' ? `✓ ${CORR_LABEL.taken}` : `👁 ${CORR_LABEL.watchlist}`}
        </span>
        {bet.isFade && <span className="bl-fade-tag">FADE</span>}

        {/* Identity */}
        <div className="bl-row-identity">
          <span className="bl-row-selection">{bet.selection || '—'}</span>
          <span className="bl-row-meta">
            {bet.market && <span className="bl-row-market">{bet.market}</span>}
            <span className={`bl-league-badge${isWinterBet(bet) ? ' winter' : ''}`}>{betLeague(bet)}</span>
            {bet.matchup && <span className="bl-row-matchup">{bet.matchup}</span>}
          </span>
        </div>

        {/* Numbers */}
        <div className="bl-row-nums">
          <div className="bl-num">
            <span className="bl-num-label">Odds</span>
            <span className={`bl-num-value ${bet.odds > 0 ? 'pos' : 'neg'}`}>{fmtOdds(bet.odds)}</span>
          </div>
          <div className="bl-num">
            <span className="bl-num-label">Prob</span>
            <span className="bl-num-value">{bet.modelProb != null ? `${bet.modelProb}%` : '—'}</span>
          </div>
          <div className="bl-num">
            <span className="bl-num-label">EV</span>
            <span className={`bl-num-value ${bet.ev > 0 ? 'pos' : bet.ev < 0 ? 'neg' : ''}`}>
              {bet.ev != null ? `${bet.ev > 0 ? '+' : ''}${bet.ev}%` : '—'}
            </span>
          </div>
          <div className="bl-num bl-num-conf">
            <span className="bl-num-label">Conf</span>
            <ConfidenceDots value={bet.confidence} />
          </div>
          <div className="bl-num">
            <span className="bl-num-label">P/L</span>
            <span className={`bl-num-value ${plClass(pl)}`}>
              {settled && bet.status !== 'push' ? fmtUnits(pl) : settled ? '0.00u' : '—'}
            </span>
          </div>
        </div>

        {/* Status pill */}
        <span className={`bl-status-pill ${status.cls}`}>{status.label}</span>

        {/* Expand toggle */}
        <button
          className="bl-row-expand"
          onClick={() => setOpen(o => !o)}
          aria-expanded={open}
          aria-label={open ? 'Collapse' : 'Expand'}
        >
          {open ? '▴' : '▾'}
        </button>
      </div>

      {open && (
        <div className="bl-row-detail">
          <div className="bl-detail-grid">
            <div className="bl-detail-cell">
              <span className="bl-detail-label">Tracked</span>
              <span className="bl-detail-value">{new Date(bet.createdAt).toLocaleString()}</span>
            </div>
            {bet.settledAt && (
              <div className="bl-detail-cell">
                <span className="bl-detail-label">Settled</span>
                <span className="bl-detail-value">{new Date(bet.settledAt).toLocaleString()}</span>
              </div>
            )}
            {isPlayerProp && actual != null && (
              <div className="bl-detail-cell">
                <span className="bl-detail-label">
                  {bet.status === 'pending' ? 'Current' : 'Final'} {bet.market || 'result'}
                </span>
                <span className="bl-detail-value bl-detail-actual">{actual}</span>
              </div>
            )}
          </div>

          {bet.scoutPrompt && (
            <div className="bl-detail-scout">
              <span className="bl-detail-label">✨ Scout AI prompt</span>
              <p className="bl-detail-scout-text">{bet.scoutPrompt}</p>
            </div>
          )}

          <div className="bl-row-actions">
            <div className="bl-settle-group">
              <span className="bl-settle-label">Settle:</span>
              {['won', 'lost', 'push', 'pending'].map(s => (
                <button
                  key={s}
                  className={`bl-settle-btn ${STATUS_META[s].cls}${bet.status === s ? ' active' : ''}`}
                  onClick={() => onStatus(bet.id, s)}
                >
                  {STATUS_META[s].label}
                </button>
              ))}
            </div>
            <button className="bl-remove-btn" onClick={() => onRemove(bet.id)}>Remove</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

// League scopes: ALL, MLB, CBPC (every winter league) or one winter league.
const SCOPES = ['ALL', 'MLB', 'CBPC', ...WINTER_BET_LEAGUES];
const scopeLabel = (sc) => (sc === 'ALL' ? 'All leagues' : sc === 'CBPC' ? 'Winter leagues' : sc);
function inScope(bet, sc) {
  if (sc === 'ALL') return true;
  if (sc === 'CBPC') return isWinterBet(bet);
  return betLeague(bet) === sc;
}
// Local fallback in the server summary's shape (used if /summary fails).
function localRecord(list) {
  const s = summarize(list);
  const settled = s.wins + s.losses + s.pushes;
  return {
    bets: s.total, won: s.wins, lost: s.losses, push: s.pushes, pending: s.pending,
    winRate: s.winRate, units: Math.round(s.units * 100) / 100,
    roi: settled ? (s.units / settled) * 100 : null,
  };
}
const EMPTY_RECORD = { bets: 0, won: 0, lost: 0, push: 0, pending: 0, winRate: null, units: 0, roi: null };
const recordStr = (r) => `${r.won ?? 0}-${r.lost ?? 0}-${r.push ?? 0}`;

const CORR_FILTERS = [
  { key: 'taken',     label: 'Taken' },
  { key: 'watchlist', label: CORR_LABEL.watchlist },
  { key: 'all',       label: 'All' },
];

export default function BetLibrary() {
  const navigate = useNavigate();
  const { isAuthenticated, loading, user } = useAuth();

  const [bets, setBets]       = useState([]);
  const [busy, setBusy]       = useState(true);
  const [corr, setCorr]       = useState('taken');
  const [statusFilter, setStatusFilter] = useState('all');
  const [adding, setAdding]   = useState(false);
  const [matchups, setMatchups] = useState([]);
  const [gamesById, setGamesById] = useState({});
  const [loadError, setLoadError] = useState(null);
  const [liveByPk, setLiveByPk] = useState({}); // gamePk → { game, boxscore, batters, pitchers }
  const [propActuals, setPropActuals] = useState({}); // betId → actual stat the player got
  const [pitcherOddsByPk, setPitcherOddsByPk] = useState({}); // gamePk → /pitchers/today/odds game node
  const [winterMatchups, setWinterMatchups] = useState([]);
  const [winterById, setWinterById] = useState({});
  // League filter (?league=MLB|CBPC|LIDOM…) and the per-league summary.
  const [params, setParams] = useSearchParams();
  const scopeParam = (params.get('league') || '').toUpperCase();
  const scope = SCOPES.includes(scopeParam) ? scopeParam : 'ALL';
  const setScope = (sc) => {
    const next = new URLSearchParams(params);
    if (sc === 'ALL') next.delete('league'); else next.set('league', sc);
    setParams(next, { replace: true });
  };
  const [sumCorr, setSumCorr] = useState('taken'); // summary: taken | watchlist
  const sumCorrRef = useRef(sumCorr);
  sumCorrRef.current = sumCorr;
  const [serverSummary, setServerSummary] = useState(null);
  const loadSummary = useCallback(async (c = sumCorrRef.current) => {
    try { setServerSummary(await betLibraryService.summary(c)); }
    catch { setServerSummary(null); }
  }, []);
  useEffect(() => { loadSummary(sumCorr); }, [sumCorr, loadSummary]);

  useEffect(() => { window.scrollTo(0, 0); }, []);

  // Today's slate → matchup suggestions + game rows for the Track-a-bet modal.
  // The full slate + odds come from the ungated /today/odds; released /today
  // rows (prediction + scout_ai, 2h pre-pitch) are layered on top per game.
  useEffect(() => {
    const isFinalRow = (s = '') => ['final', 'game over', 'completed'].includes(s.toLowerCase());
    Promise.allSettled([predictionsService.getTodayOdds(), predictionsService.getToday()])
      .then(([oddsRes, predRes]) => {
        const asList = res => (res.status === 'fulfilled' && Array.isArray(res.value) ? res.value : []);
        const merged = new Map(); // insertion order = API slate order
        for (const r of [...asList(oddsRes), ...asList(predRes)]) {
          const pk = r.game_pk ?? r.id;
          if (pk != null) merged.set(pk, { ...merged.get(pk), ...r });
        }
        const list = [...merged.values()];
        setGamesById(Object.fromEntries(merged));
        const seen = new Set();
        const opts = list
          .filter(r => r.away_team_id && r.home_team_id &&
            r.season_type !== 'spring' && r.season_type !== 'S' && !isFinalRow(r.status))
          .map(r => {
            const away = getTeamById(r.away_team_id)?.id || r.away_team_name || 'AWY';
            const home = getTeamById(r.home_team_id)?.id || r.home_team_name || 'HOM';
            const value = `${away} @ ${home}`;
            const time  = r.game_time_et || r.game_time || '';
            return { gamePk: r.game_pk ?? r.id, value, label: time ? `${value} · ${time}` : value };
          })
          .filter(o => o.gamePk != null && !seen.has(o.gamePk) && seen.add(o.gamePk));
        setMatchups(opts);
      })
      .catch(() => { setMatchups([]); setGamesById({}); });
  }, []);

  // Winter-league games for the Track-a-bet modal: today's (ET) only, like the
  // MLB list, in every league (moneyline only), unfinished, by first pitch.
  useEffect(() => {
    let alive = true;
    const isOver = (s = '') => /^(final|game over|completed|postponed|cancell?ed)/i.test(s);
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    Promise.all(CBPC_SLUGS.map(slug => cbpcService.getTodayGames(slug)
      .then(list => (Array.isArray(list) ? list : []).map(g => ({ ...g, slug })))
      .catch(() => [])))
      .then(lists => {
        if (!alive) return;
        const byPk = {};
        lists.flat().forEach(g => {
          if (g.game_pk != null && !isOver(g.status) && (!g.date || g.date === today) && !byPk[g.game_pk]) byPk[g.game_pk] = g;
        });
        const sorted = Object.values(byPk).sort((a, b) =>
          (Date.parse(a.game_datetime_utc) || 0) - (Date.parse(b.game_datetime_utc) || 0) || ((a.game_number ?? 1) - (b.game_number ?? 1)));
        setWinterById(byPk);
        setWinterMatchups(sorted.map(g => {
          const value = `${g.away_team_abbr} @ ${g.home_team_abbr}`;
          const code = CBPC_LEAGUES[g.slug]?.code || g.slug.toUpperCase();
          const when = g.start_time_tbd || !g.game_datetime_utc ? 'Time TBD'
            : new Date(g.game_datetime_utc).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
          return { gamePk: g.game_pk, value, winter: true, slug: g.slug, code, label: `${value}${g.game_number === 2 ? ' (G2)' : ''} · ${when}` };
        }));
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  // Auth gate — every signed-in user has their own library.
  useEffect(() => {
    if (loading) return;
    if (!isAuthenticated) {
      navigate('/account', { state: { from: { pathname: '/predictions/bet-library' } } });
    }
  }, [loading, isAuthenticated, navigate]);

  // Reloads the list and the per-league summary (after any create, status
  // change, delete, clear or auto-settle).
  const refresh = useCallback(async () => {
    loadSummary();
    try {
      const all = await betLibraryService.list();
      setBets(all);
      setLoadError(null);
    } catch (err) {
      setLoadError(err?.message || 'Failed to load your bet library.');
    } finally {
      setBusy(false);
    }
  }, [loadSummary]);

  useEffect(() => { refresh(); }, [refresh]);

  // Auto-settle pending bets ~2.5h after first pitch (shared with the Scout Desk
  // so bets settle no matter which page is open).
  const attemptGrading = useCallback(async () => {
    try {
      const { changed } = await settlePendingBets();
      if (changed) await refresh();
    } catch {
      // Non-fatal — grading retries on the next pass.
    }
  }, [refresh]);

  // Run on load, then re-check every 10 min while the page stays open.
  useEffect(() => {
    attemptGrading();
    const id = setInterval(attemptGrading, 10 * 60 * 1000);
    return () => clearInterval(id);
  }, [attemptGrading]);

  // ── Live tracking: poll live game + H2H box scores for pending bets ───────────
  // Reads current bets via a ref so unrelated bet edits don't restart the timer;
  // the effect only re-subscribes when the set of pending games/markets changes.
  const betsRef = useRef(bets);
  betsRef.current = bets;
  const liveSig = useMemo(
    () => bets
      .filter(b => b.status === 'pending' && b.gamePk != null)
      .map(b => `${b.gamePk}:${b.grade?.type || ''}`)
      .sort()
      .join('|'),
    [bets]
  );

  useEffect(() => {
    const pending = betsRef.current.filter(b => b.status === 'pending' && b.gamePk != null);
    if (!pending.length) { setLiveByPk({}); return; }

    let cancelled = false;
    // Bypass the API TTL cache so each poll reflects the latest in-game state.
    const fresh = { ttl: 0 };

    const poll = async () => {
      try {
        const todays = await scheduleService.getTodayGames(fresh).catch(() => []);
        const byPk = {};
        for (const g of (Array.isArray(todays) ? todays : [])) {
          const pk = g.game_pk ?? g.id;
          if (pk != null) byPk[pk] = g;
        }
        const livePks = [...new Set(pending.map(b => b.gamePk))]
          .filter(pk => byPk[pk] && isGameLive(byPk[pk]));
        if (!livePks.length) { if (!cancelled) setLiveByPk({}); return; }

        // Only games carrying a player-prop bet need the per-player H2H box scores.
        const needPlayers = new Set(
          pending
            .filter(b => b.grade?.type === 'pitcher_prop' || b.grade?.type === 'batter_prop')
            .map(b => b.gamePk)
        );

        const entries = await Promise.all(livePks.map(async (pk) => {
          const game = byPk[pk];
          const wantPlayers = needPlayers.has(pk);
          const [boxRes, players] = await Promise.all([
            gamesService.getBoxscore(pk, fresh).catch(() => null),
            wantPlayers ? fetchBoxPlayers(game, pk, fresh) : Promise.resolve({ batters: [], pitchers: [] }),
          ]);
          return [pk, { game, boxscore: boxRes, batters: players.batters, pitchers: players.pitchers }];
        }));
        if (!cancelled) setLiveByPk(Object.fromEntries(entries));
      } catch {
        // Non-fatal — the next poll retries.
      }
    };

    poll();
    const id = setInterval(poll, 60_000);
    return () => { cancelled = true; clearInterval(id); };
  }, [liveSig]);

  // ── Per-bet actual: the metric total the player got, for player-prop bets ─────
  // Derived from the same per-game H2H box scores (final → the settled total).
  // Recomputed (from the API-cached payloads) whenever the prop-bet set changes.
  const propSig = useMemo(
    () => bets
      .filter(b => b.gamePk != null && (b.grade?.type === 'pitcher_prop' || b.grade?.type === 'batter_prop'))
      .map(b => `${b.id}:${b.gamePk}:${b.status}`)
      .sort()
      .join('|'),
    [bets]
  );

  useEffect(() => {
    const propBets = betsRef.current.filter(
      b => b.gamePk != null && (b.grade?.type === 'pitcher_prop' || b.grade?.type === 'batter_prop')
    );
    if (!propBets.length) { setPropActuals({}); return; }

    let cancelled = false;
    (async () => {
      try {
        const year = new Date().getFullYear();
        const [todayRes, priorRes] = await Promise.allSettled([
          scheduleService.getTodayGames(),
          scheduleService.getPriorGames({ season: year, seasonType: 'R', limit: 100 }),
        ]);
        const games = [
          ...(todayRes.status === 'fulfilled' && Array.isArray(todayRes.value) ? todayRes.value : []),
          ...(priorRes.status === 'fulfilled' && Array.isArray(priorRes.value) ? priorRes.value : []),
        ];
        const byPk = {};
        for (const g of games) {
          const pk = g.game_pk ?? g.id;
          if (pk != null && !(pk in byPk)) byPk[pk] = g;
        }
        // Pull box scores for any prop game that has started (live or final);
        // scheduled games have no stats yet so we skip them.
        const playPks = [...new Set(propBets.map(b => b.gamePk))]
          .filter(pk => byPk[pk] && (isGameFinal(byPk[pk]) || isGameLive(byPk[pk])));
        if (!playPks.length) { if (!cancelled) setPropActuals({}); return; }

        const boxByPk = {};
        await Promise.all(playPks.map(async (pk) => { boxByPk[pk] = await fetchBoxPlayers(byPk[pk], pk); }));

        const next = {};
        for (const b of propBets) {
          const box = boxByPk[b.gamePk];
          if (!box) continue;
          const v = getPlayerPropActual(b, box);
          if (v != null) next[b.id] = v;
        }
        if (!cancelled) setPropActuals(next);
      } catch {
        // Non-fatal — recomputed on the next change.
      }
    })();
    return () => { cancelled = true; };
  }, [propSig]);

  // ── Pitcher line watch: current market lines for pending pitcher_prop bets ───
  // Independent of game live/final status — a line can move before first pitch
  // too. Polls at most every 5 min, stops once every relevant game is final.
  const pitcherLineSig = useMemo(
    () => bets
      .filter(b => b.status === 'pending' && b.gamePk != null && b.grade?.type === 'pitcher_prop')
      .map(b => b.gamePk)
      .sort()
      .join('|'),
    [bets]
  );

  useEffect(() => {
    const pendingGamePks = new Set(
      betsRef.current
        .filter(b => b.status === 'pending' && b.gamePk != null && b.grade?.type === 'pitcher_prop')
        .map(b => b.gamePk)
    );
    if (!pendingGamePks.size) { setPitcherOddsByPk({}); return; }

    let cancelled = false;
    let id = null;

    const poll = async () => {
      try {
        const [oddsRows, todayGames] = await Promise.all([
          predictionsService.getPitchersTodayOdds().catch(() => []),
          scheduleService.getTodayGames({ ttl: 0 }).catch(() => []),
        ]);
        if (cancelled) return;
        const byPk = {};
        for (const g of (Array.isArray(oddsRows) ? oddsRows : [])) {
          if (g?.game_pk != null) byPk[g.game_pk] = g;
        }
        setPitcherOddsByPk(byPk);

        // Stop polling once every pending pitcher-prop bet's game is final.
        const gamesByPk = {};
        for (const g of (Array.isArray(todayGames) ? todayGames : [])) {
          const pk = g.game_pk ?? g.id;
          if (pk != null) gamesByPk[pk] = g;
        }
        const allFinal = [...pendingGamePks].every(pk => gamesByPk[pk] && isGameFinal(gamesByPk[pk]));
        if (allFinal && id != null) clearInterval(id);
      } catch {
        // Non-fatal — next poll retries.
      }
    };

    poll();
    id = setInterval(poll, 5 * 60 * 1000);
    return () => { cancelled = true; clearInterval(id); };
  }, [pitcherLineSig]);

  const handleAdd = useCallback(async (data) => {
    try { await betLibraryService.add(data); }
    catch (err) { setLoadError(err?.message || 'Failed to save the bet.'); }
    await refresh();
  }, [refresh]);

  const handleStatus = useCallback(async (id, status) => {
    try { await betLibraryService.update(id, { status }); }
    catch (err) { setLoadError(err?.message || 'Failed to update the bet.'); }
    await refresh();
  }, [refresh]);

  const handleRemove = useCallback(async (id) => {
    try { await betLibraryService.remove(id); }
    catch (err) { setLoadError(err?.message || 'Failed to remove the bet.'); }
    await refresh();
  }, [refresh]);

  // League scope first, then correlation; the status filter is view-only.
  const leagueBets = useMemo(() => bets.filter(b => inScope(b, scope)), [bets, scope]);
  const corrBets = useMemo(
    () => corr === 'all' ? leagueBets : leagueBets.filter(b => b.correlation === corr),
    [leagueBets, corr]
  );

  const visible = useMemo(
    () => statusFilter === 'all' ? corrBets : corrBets.filter(b => b.status === statusFilter),
    [corrBets, statusFilter]
  );

  // Performance for the selected scope from /summary (local fallback if it failed).
  const record = useMemo(() => {
    if (serverSummary) {
      if (scope === 'ALL') return serverSummary.overall || EMPTY_RECORD;
      if (scope === 'CBPC') return serverSummary.winterLeagues || EMPTY_RECORD;
      return serverSummary.byLeague?.[scope] || EMPTY_RECORD;
    }
    return localRecord(leagueBets.filter(b => b.correlation === sumCorr));
  }, [serverSummary, scope, leagueBets, sumCorr]);
  const byLeague = useMemo(() => {
    const order = ['MLB', ...WINTER_BET_LEAGUES];
    if (serverSummary?.byLeague) {
      return Object.entries(serverSummary.byLeague)
        .sort(([a], [b]) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
    }
    const mine = bets.filter(b => b.correlation === sumCorr);
    return order.map(code => [code, mine.filter(b => betLeague(b) === code)])
      .filter(([, list]) => list.length).map(([code, list]) => [code, localRecord(list)]);
  }, [serverSummary, bets, sumCorr]);
  const leagueChips = ['ALL', 'MLB', 'CBPC', ...WINTER_BET_LEAGUES.filter(code => code === scope || bets.some(b => betLeague(b) === code))];
  const chooseCorr = (c) => { setCorr(c); if (c !== 'all') setSumCorr(c); };

  if (loading || !isAuthenticated) return null;

  return (
    <div className="predictions-page">
      <div className="predictions-content">
        <div className="bl-toolbar">
          <div className="bl-toolbar-copy">
            <span className="bl-admin-tag">Your P&amp;L Tracker</span>
            <p className="bl-toolbar-sub">
              A library of the bets you've taken or are tracking without placing — with the Scout AI prompt, odds, and
              model probability captured at pick time. Flat 1-unit staking; ROI is computed from the odds.
            </p>
          </div>
          <button className="bl-btn primary" onClick={() => setAdding(true)}>+ Track a bet</button>
        </div>

        {loadError && (
          <div className="bl-error-banner">
            <span>⚠ {loadError}</span>
            <button className="bl-btn ghost" onClick={() => { setBusy(true); refresh(); }}>Retry</button>
          </div>
        )}

        {/* League filter: every league lives on this one page. */}
        <div className="bl-league-chips" role="group" aria-label="League">
          {leagueChips.map(sc => (
            <button key={sc} type="button" className={`bl-filter-btn${scope === sc ? ' active' : ''}`} aria-pressed={scope === sc}
              onClick={() => setScope(sc)}>
              {sc === 'ALL' ? 'All' : sc === 'CBPC' ? 'Winter leagues' : sc}
            </button>
          ))}
        </div>

        {/* Performance for the selected league scope (server /summary), taken or watchlist */}
        <div className="bl-perf-head">
          <span className="bl-perf-title">Performance · {scopeLabel(scope)}</span>
          <div className="bl-seg bl-perf-toggle" role="group" aria-label="Summary correlation">
            {['taken', 'watchlist'].map(c => (
              <button key={c} type="button" className={`bl-seg-btn${sumCorr === c ? ' active' : ''} corr-${c}`}
                onClick={() => { setSumCorr(c); setCorr(c); }}>
                {CORR_LABEL[c]}
              </button>
            ))}
          </div>
        </div>
        <div className="bl-summary">
          <StatCard
            label={`Net P/L · ${CORR_LABEL[sumCorr]}`}
            value={fmtUnits(record.units ?? 0)}
            sub={record.won + record.lost + record.push ? `${record.won + record.lost + record.push} settled` : 'no settled bets'}
            tone={plClass(record.units ?? 0)}
          />
          <StatCard
            label="ROI"
            value={record.roi != null ? fmtPct(record.roi) : '—'}
            sub="per unit staked"
            tone={record.roi == null ? null : plClass(record.roi)}
          />
          <StatCard label="Record" value={recordStr(record)} sub="W-L-P" />
          <StatCard
            label="Win rate"
            value={record.winRate != null ? fmtPct(record.winRate) : '—'}
            sub="excl. pushes"
          />
          <StatCard label="Pending" value={record.pending ?? 0} sub={`${record.bets ?? 0} tracked`} />
        </div>

        {byLeague.length > 0 && (
          <div className="bl-by-league">
            <div className="bl-by-league-title">By league</div>
            <div className="bl-by-league-wrap">
              <table>
                <thead>
                  <tr><th>League</th><th>W-L-P</th><th>Win %</th><th>Units</th><th>ROI</th><th>Pending</th></tr>
                </thead>
                <tbody>
                  {byLeague.map(([code, r]) => (
                    <tr key={code} className={scope === code ? 'active' : ''} tabIndex={0} role="button"
                      aria-label={`Show ${code} bets`}
                      onClick={() => setScope(code)}
                      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setScope(code); } }}>
                      <td><span className={`bl-league-badge${code !== 'MLB' ? ' winter' : ''}`}>{code}</span></td>
                      <td>{recordStr(r)}</td>
                      <td>{r.winRate != null ? fmtPct(r.winRate) : '—'}</td>
                      <td className={plClass(r.units ?? 0)}>{fmtUnits(r.units ?? 0)}</td>
                      <td className={r.roi == null ? '' : plClass(r.roi)}>{r.roi != null ? fmtPct(r.roi) : '—'}</td>
                      <td>{r.pending ?? 0}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Filters */}
        <div className="bl-filters">
          <div className="bl-filter-group">
            {CORR_FILTERS.map(f => (
              <button
                key={f.key}
                className={`bl-filter-btn${corr === f.key ? ' active' : ''}`}
                onClick={() => chooseCorr(f.key)}
              >
                {f.label}
                <span className="bl-filter-count">
                  {f.key === 'all' ? leagueBets.length : leagueBets.filter(b => b.correlation === f.key).length}
                </span>
              </button>
            ))}
          </div>
          <div className="bl-filter-group">
            {['all', 'pending', 'won', 'lost', 'push'].map(s => (
              <button
                key={s}
                className={`bl-filter-btn status${statusFilter === s ? ' active' : ''}`}
                onClick={() => setStatusFilter(s)}
              >
                {s === 'all' ? 'All status' : STATUS_META[s].label}
              </button>
            ))}
          </div>
        </div>

        {/* List */}
        {busy ? (
          <div className="bl-loading">
            <span className="pp-loading-spinner" />
            <span>Loading your bet library…</span>
          </div>
        ) : visible.length === 0 ? (
          <div className="bl-empty">
            <span className="bl-empty-icon">📒</span>
            <p className="bl-empty-title">
              {bets.length === 0 ? 'No bets tracked yet'
                : leagueBets.length === 0 ? `No ${scope === 'CBPC' ? 'winter-league' : scope} bets tracked yet.`
                : 'Nothing matches this filter'}
            </p>
            <p className="bl-empty-sub">
              {bets.length === 0
                ? 'Track a pick you like to start building your P/L record.'
                : leagueBets.length === 0
                  ? 'Bets you track for this league will show up here.'
                  : 'Try a different correlation or status filter.'}
            </p>
            {bets.length === 0 && (
              <button className="bl-btn primary" onClick={() => setAdding(true)}>+ Track your first bet</button>
            )}
          </div>
        ) : (
          <div className="bl-list">
            {visible.map(bet => (
              <BetRow
                key={bet.id}
                bet={bet}
                onStatus={handleStatus}
                onRemove={handleRemove}
                liveTracker={bet.gamePk != null && bet.status === 'pending'
                  ? buildLiveTracker(bet, liveByPk[bet.gamePk])
                  : null}
                actual={(bet.gamePk != null && liveByPk[bet.gamePk]
                  ? getPlayerPropActual(bet, liveByPk[bet.gamePk])
                  : null) ?? propActuals[bet.id] ?? null}
                lineWatch={bet.status === 'pending' && bet.grade?.type === 'pitcher_prop'
                  ? getPitcherLineWatch(bet, pitcherOddsByPk, user?.preferredBook)
                  : null}
              />
            ))}
          </div>
        )}

        <p className="bl-disclaimer">
          * Bets auto-settle ~2.5h after first pitch once the game is Final — game bets (moneyline,
          run line, total) from the final score, and player props from the player's box-score line.
          Anything without a resolvable result stays pending to settle manually. Flat 1-unit P/L is
          model bookkeeping for informational purposes only. Please gamble responsibly.
        </p>
      </div>

      {adding && (
        <AddBetModal onClose={() => setAdding(false)} onSave={handleAdd} matchups={matchups} gamesById={gamesById}
          winterMatchups={winterMatchups} winterById={winterById} />
      )}
    </div>
  );
}
