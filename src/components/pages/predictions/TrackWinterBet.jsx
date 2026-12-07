import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import betLibraryService, { unitProfit, CORR_LABEL } from '../../../data/services/betLibraryService';
import { getTradableKalshi } from '../../../data/services/cbpcService';
import '../../../styles/predictions-page-styling/bet-library.css';

/*
  "Track bet" for a winter-league (CBPC) moneyline: a button that opens a small
  dialog to save the bet to the Bet Tracker. Used on the winter War Room picks,
  the winter game pages and Market Watch (winter mode).

  The saved bet: league = the game's league code (uppercase), matchup
  "ESC @ LIC", market "Moneyline", selection "Tigres del Licey ML", the Stats
  API gamePk, gameStartEpoch from the first pitch (omitted when the time is
  TBD), and grade { type: 'moneyline', teamId, league (lowercase) } so the
  settler can read /cbpc/{league}/games/boxscore.

  Only today's games (ET) can be tracked: for any other day the button
  doesn't render. The game's day is game.date, else its first pitch in ET.

  Odds: for premium users and admins, pre-filled with Kalshi's tradable price
  (as American odds), loaded on open from /cbpc/{league}/games/kalshi unless
  the caller passes `kalshi`. A placeholder quote (no trades) never pre-fills;
  the hint says so. Otherwise the field starts empty and the user types the
  price they actually got. Never defaults to -110. Free users: no pre-fill.

  Props:
    game: { league: 'lidom' | 'LIDOM', gamePk, date (YYYY-MM-DD), startUtc (ISO | null), tbd,
            home: { id, abbr, name }, away: { id, abbr, name } }
    side: 'home' | 'away' (the preselected side; the user can switch)
    kalshi: { home: number|null, away: number|null } American odds, optional
            (e.g. Market Watch, which already has the tradable price)
    modelProb: { home: 0-1, away: 0-1 }, optional
    scoutPrompt, confidence (0-5), optional
    label: button text (default "Track bet"), className: button class
*/

function fmtAmerican(n) {
  if (n == null || Number.isNaN(Number(n))) return '';
  const v = Math.round(Number(n));
  return v > 0 ? `+${v}` : String(v);
}

// Why a side has no pre-filled price.
const NOTE_HINT = {
  placeholder: 'Kalshi only has a placeholder quote for this team (no trades). Enter the price you got.',
  none: 'No Kalshi price for this team. Enter the price you got.',
};

function TrackDialog({ game, side: initialSide, kalshi, loadKalshi, modelProb, scoutPrompt, confidence, onClose, onSaved }) {
  const [side, setSide] = useState(initialSide || 'home');
  const [correlation, setCorrelation] = useState('taken');
  const [prices, setPrices] = useState(kalshi || { home: null, away: null });
  const [odds, setOdds] = useState(() => fmtAmerican(kalshi?.[initialSide || 'home']));
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  // Kalshi's tradable price, fetched on open (premium and admins).
  useEffect(() => {
    if (!loadKalshi) return undefined;
    let alive = true;
    loadKalshi().then(p => {
      if (!alive || !p) return;
      setPrices(p);
      setOdds(o => (touched || o ? o : fmtAmerican(p[side])));
    }).catch(() => {});
    return () => { alive = false; };
  }, [loadKalshi]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const chooseSide = (s) => {
    setSide(s);
    // Re-fill from Kalshi when the user hasn't typed their own price.
    if (!touched) setOdds(fmtAmerican(prices?.[s]));
  };

  const team = game[side];
  const n = Number(odds);
  const oddsValid = odds.trim() !== '' && Number.isFinite(n) && Math.abs(n) >= 100;
  const prob = modelProb?.[side];
  const evPct = prob != null && oddsValid ? Math.round(((prob * unitProfit(n)) - (1 - prob)) * 1000) / 10 : null;
  const fromKalshi = !touched && prices?.[side] != null && fmtAmerican(prices[side]) === odds;
  const noPriceHint = !fromKalshi && !touched && !odds ? NOTE_HINT[prices?.note?.[side]] : null;
  const leagueCode = String(game.league || '').toUpperCase();

  const submit = async () => {
    if (!oddsValid || saving) return;
    setSaving(true);
    setError(null);
    const start = game.startUtc && !game.tbd ? Date.parse(game.startUtc) : NaN;
    try {
      await betLibraryService.add({
        league: leagueCode,
        correlation,
        matchup: `${game.away.abbr} @ ${game.home.abbr}`,
        market: 'Moneyline',
        selection: `${team.name} ML`,
        odds: n,
        modelProb: prob != null ? Math.round(prob * 1000) / 10 : null,
        ev: evPct,
        confidence: confidence ?? null,
        scoutPrompt: scoutPrompt || '',
        gamePk: game.gamePk,
        isFade: false,
        grade: { type: 'moneyline', teamId: team.id, league: leagueCode.toLowerCase() },
        ...(Number.isFinite(start) ? { gameStartEpoch: start } : {}),
        status: 'pending',
      });
      onSaved(correlation);
    } catch (e) {
      setError(e?.message || 'Could not track the bet.');
      setSaving(false);
    }
  };

  return createPortal(
    // stopPropagation: the dialog is portalled, but React events still bubble to
    // the button's ancestors (a card or a link), which mustn't see these clicks.
    <div className="bl-modal-overlay" onClick={(e) => { e.stopPropagation(); onClose(); }} role="dialog" aria-modal="true" aria-label="Track a winter-league bet">
      <div className="bl-modal" onClick={e => e.stopPropagation()}>
        <div className="bl-modal-header">
          <h2>Track bet · {leagueCode}</h2>
          <button className="bl-modal-close" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="bl-modal-body">
          <div className="bl-field">
            <label className="bl-field-label">{game.away.abbr} @ {game.home.abbr} · Moneyline</label>
            <div className="bl-seg">
              {['away', 'home'].map(s => (
                <button key={s} type="button" className={`bl-seg-btn${side === s ? ' active' : ''}`} onClick={() => chooseSide(s)}>
                  {game[s].name} ML
                </button>
              ))}
            </div>
          </div>

          <div className="bl-field">
            <label className="bl-field-label">Your correlation</label>
            <div className="bl-seg">
              {['taken', 'watchlist'].map(c => (
                <button key={c} type="button" className={`bl-seg-btn${correlation === c ? ' active' : ''} corr-${c}`} onClick={() => setCorrelation(c)}>
                  {c === 'taken' ? `✓ ${CORR_LABEL.taken}` : `👁 ${CORR_LABEL.watchlist}`}
                </button>
              ))}
            </div>
          </div>

          <div className="bl-field">
            <label className="bl-field-label" htmlFor="twb-odds">Odds you got (American)</label>
            <input
              id="twb-odds"
              className="bl-input"
              inputMode="numeric"
              placeholder="e.g. +120 or -135"
              value={odds}
              onChange={e => { setTouched(true); setOdds(e.target.value.replace(/[^\d+-]/g, '')); }}
            />
            <span className="bl-field-hint">
              {fromKalshi
                ? 'Pre-filled with the tradable Kalshi price. Change it to the price you actually got.'
                : noPriceHint || 'Enter the price you actually got. Required.'}
            </span>
          </div>

          {(prob != null || evPct != null) && (
            <div className="bl-preview">
              {prob != null && <span>Model {Math.round(prob * 1000) / 10}%</span>}
              {evPct != null && <span> · EV <strong className={evPct >= 0 ? 'pos' : 'neg'}>{evPct > 0 ? '+' : ''}{evPct}%</strong></span>}
            </div>
          )}
          {error && <p className="bl-field-hint" style={{ color: '#f87171' }}>{error}</p>}
        </div>
        <div className="bl-modal-footer">
          <button className="bl-btn ghost" onClick={onClose}>Cancel</button>
          <button className="bl-btn primary" onClick={submit} disabled={!oddsValid || saving}>
            {saving ? 'Saving…' : 'Track bet'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// Today's date in ET (YYYY-MM-DD), and a game's ET day.
const ET = { timeZone: 'America/New_York' };
export const etDay = (d = new Date()) => d.toLocaleDateString('en-CA', ET);
export function gameDay(game) {
  if (game?.date) return String(game.date).slice(0, 10);
  const t = game?.startUtc ? new Date(game.startUtc) : null;
  return t && !Number.isNaN(t.getTime()) ? etDay(t) : null;
}

export default function TrackWinterBet({ label = 'Track bet', className = 'bl-btn ghost', ...props }) {
  const { isAuthenticated, isPremium } = useAuth();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(null); // 'taken' | 'watchlist' once saved
  if (!isAuthenticated || !props.game?.gamePk || !props.game.home || !props.game.away) return null;
  // Today's games only; a game on another day can't be tracked yet.
  const day = gameDay(props.game);
  if (day && day !== etDay()) return null;
  if (done) {
    return (
      <span className="twb-done">
        ✓ Tracked{done === 'watchlist' ? ' (not placed)' : ''} · <Link to="/predictions/bet-library?league=CBPC">Bet Tracker</Link>
      </span>
    );
  }
  return (
    <>
      <button
        type="button"
        className={className}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}
      >
        {label}
      </button>
      {open && (
        <TrackDialog
          {...props}
          // Premium and admins get Kalshi's tradable price unless the caller has it already.
          loadKalshi={isPremium && !props.kalshi ? () => getTradableKalshi(props.game.league, props.game.gamePk) : undefined}
          onClose={() => setOpen(false)}
          onSaved={(c) => { setOpen(false); setDone(c); }}
        />
      )}
    </>
  );
}
