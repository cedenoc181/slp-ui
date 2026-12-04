import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { winterPaths } from '../../../data/constants/cbpcConstants';

/*
  Shared pieces for the Winter Ball (CBPC) pages. Images always come from the
  URLs the API returns; MLB logo/headshot builders don't work for these teams
  and players.
*/

// ── Data ────────────────────────────────────────────────────────────────────
// Runs `loader` when `deps` change. Errors keep their CbpcError status so
// pages can tell "not found" (404) from other failures.
export function useCbpc(loader, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  useEffect(() => {
    let alive = true;
    setState(s => ({ ...s, loading: true, error: null }));
    Promise.resolve()
      .then(loader)
      .then(data => { if (alive) setState({ data, error: null, loading: false }); })
      .catch(error => { if (alive) setState({ data: null, error, loading: false }); });
    return () => { alive = false; };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

// ── Formatting ──────────────────────────────────────────────────────────────
// Game times arrive in UTC (game_datetime_utc, or date + game_time "HH:MM");
// everything is shown in the viewer's own time zone.
//
// TBD start times: when start_time_tbd is true, game_datetime_utc is only a
// placeholder (game 2 of a doubleheader is listed 5 minutes after game 1;
// other TBD games at 08:33 UTC). It still sorts correctly but is never shown
// as a time, and the day comes from the game's date, not the placeholder.
export function gameDate(game) {
  if (game?.game_datetime_utc) return new Date(game.game_datetime_utc);
  if (game?.date && game?.game_time) return new Date(`${game.date}T${game.game_time}:00Z`);
  return game?.date ? new Date(`${game.date}T12:00:00Z`) : null;
}

export const isTimeTbd = (game) => game?.start_time_tbd === true;
export const isDoubleheader = (game) => game?.double_header === 'Y' || game?.double_header === 'S';
// "Game 1" / "Game 2" for a doubleheader, else null.
export const doubleheaderLabel = (game) => (isDoubleheader(game) && game?.game_number ? `Game ${game.game_number}` : null);

// The start time to show: the local time, or the TBD wording.
// short: no time-zone name ("6:30 PM" rather than "6:30 PM EST").
export function fmtTime(game, { short = false } = {}) {
  if (isTimeTbd(game)) {
    return isDoubleheader(game) && game.game_number === 2 ? 'Game 2 · follows Game 1' : 'Time TBD';
  }
  const d = gameDate(game);
  return d ? d.toLocaleTimeString([], short ? { hour: 'numeric', minute: '2-digit' } : { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) : '';
}

// The day a game is on: from its date when the time is a TBD placeholder.
function dayDate(game) {
  if (isTimeTbd(game) && game?.date) return new Date(`${game.date}T12:00:00`);
  return gameDate(game);
}

export function fmtDay(game, opts = { weekday: 'short', month: 'short', day: 'numeric' }) {
  const d = dayDate(game);
  return d ? d.toLocaleDateString([], opts) : '';
}

// YYYY-MM-DD in the viewer's time zone, for grouping games by day.
export function localDayKey(game) {
  const d = dayDate(game);
  return d ? d.toLocaleDateString('en-CA') : '';
}

// Schedule order: start time (the placeholder keeps Game 1 before Game 2),
// then game number.
export function byStart(a, b) {
  return ((gameDate(a)?.getTime() ?? 0) - (gameDate(b)?.getTime() ?? 0)) || ((a.game_number ?? 1) - (b.game_number ?? 1));
}

export const fmtRate = (v, digits = 3) =>
  v == null ? '—' : Number(v).toFixed(digits).replace(/^0(?=\.)/, '');
export const fmtNum = (v, digits = 2) => (v == null ? '—' : Number(v).toFixed(digits));
export const orDash = (v) => (v == null || v === '' ? '—' : v);

export const isFinal = (g) => g?.status === 'Final' || g?.status === 'Completed Early';

// ── Images with fallbacks ───────────────────────────────────────────────────
function initials(text) {
  return String(text || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
}

// Some guest nations (e.g. Panama) have a logo URL that 404s; fall back to the
// abbreviation in a badge.
export function TeamLogo({ src, abbr, name, size = 28 }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (!src || failed) {
    return (
      <span className="wb-logo wb-logo--fallback" style={{ width: size, height: size, fontSize: size * 0.34 }} aria-label={name}>
        {abbr || initials(name)}
      </span>
    );
  }
  return <img className="wb-logo" src={src} alt={name ? `${name} logo` : ''} width={size} height={size} onError={() => setFailed(true)} />;
}

export function PlayerPhoto({ src, name, size = 40 }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (!src || failed) {
    return <span className="wb-photo wb-photo--fallback" style={{ width: size, height: size }} aria-hidden="true">{initials(name)}</span>;
  }
  return <img className="wb-photo" src={src} alt="" width={size} height={size} onError={() => setFailed(true)} />;
}

// ── States ──────────────────────────────────────────────────────────────────
export function Loading({ rows = 3 }) {
  return <div className="wb-loading" aria-busy="true">{Array.from({ length: rows }, (_, i) => <div key={i} className="wb-skeleton" />)}</div>;
}

export function ErrorState({ error, notFound = 'Not found in this league.' }) {
  if (error?.status === 404) return <div className="wb-empty">{notFound}</div>;
  return <div className="wb-empty wb-empty--error">Couldn't load this right now. {error?.message}</div>;
}

export function Empty({ children }) {
  return <div className="wb-empty">{children}</div>;
}

export function Section({ title, aside, children }) {
  return (
    <section className="wb-section">
      <header className="wb-section-head">
        <h2 className="wb-section-title">{title}</h2>
        {aside && <span className="wb-section-aside">{aside}</span>}
      </header>
      {children}
    </section>
  );
}

// ── Games ───────────────────────────────────────────────────────────────────
// The server refreshes games in progress about every 15 minutes, so a live
// game shows its score and inning ("LIVE · B5").
export const isLiveGame = (g) => !isFinal(g) && /progress|delay|challenge|review/i.test(g?.status || '');

function inningLabel(g) {
  if (!g?.inning_state || !g?.current_inning) return null;
  const short = { Top: 'T', Bottom: 'B', Middle: 'Mid ', End: 'End ' }[g.inning_state] ?? `${g.inning_state} `;
  return `${short}${g.current_inning}`;
}

function GameStatus({ game }) {
  if (isFinal(game)) {
    return <span className="wb-game-status">{game.status === 'Completed Early' ? 'Final (early)' : 'Final'}{game.innings_played && game.innings_played !== 9 ? `/${game.innings_played}` : ''}</span>;
  }
  if (isLiveGame(game)) {
    const inning = inningLabel(game);
    const extra = inning || (/progress/i.test(game.status) ? null : game.status);
    return <span className="wb-game-status wb-game-status--live">LIVE{extra ? ` · ${extra}` : ''}</span>;
  }
  if (game.status === 'Scheduled') return <span className="wb-game-status">{fmtTime(game)}</span>;
  return <span className="wb-game-status wb-game-status--muted">{game.status}</span>;
}

function GameTeam({ name, abbr, logo, score, won, showScore }) {
  return (
    <div className={`wb-game-team${won ? ' wb-game-team--won' : ''}`}>
      <TeamLogo src={logo} abbr={abbr} name={name} size={24} />
      <span className="wb-game-team-name">{name}</span>
      {showScore && <span className="wb-game-score">{score ?? '—'}</span>}
    </div>
  );
}

export function GameCard({ league, game, showDate = false }) {
  const final = isFinal(game);
  const showScore = final || isLiveGame(game);
  const tag = game.season_type === 'postseason' || game.game_type !== 'R'
    ? (game.series_description || game.postseason_round)
    : (game.series_description && game.series_description !== 'Regular Season' ? game.series_description : null);
  return (
    <Link to={winterPaths.game(league, game.game_pk, game.season)} className="wb-game">
      <div className="wb-game-meta">
        {/* "Game 2 · follows Game 1" already names the game in the status. */}
        <span>{[showDate ? fmtDay(game) : tag, !isFinal(game) && isTimeTbd(game) && game.game_number === 2 ? null : doubleheaderLabel(game)].filter(Boolean).join(' · ')}</span>
        <GameStatus game={game} />
      </div>
      <GameTeam name={game.away_team_name} abbr={game.away_team_abbr} logo={game.away_team_logo_url}
        score={game.away_runs_score} won={final && game.winning_team_id === game.away_team_id} showScore={showScore} />
      <GameTeam name={game.home_team_name} abbr={game.home_team_abbr} logo={game.home_team_logo_url}
        score={game.home_runs_score} won={final && game.winning_team_id === game.home_team_id} showScore={showScore} />
      {showDate && tag && <div className="wb-game-tag">{tag}</div>}
    </Link>
  );
}

export function GameGrid({ league, games, showDate }) {
  return (
    <div className="wb-game-grid">
      {games.map(g => <GameCard key={g.game_pk} league={league} game={g} showDate={showDate} />)}
    </div>
  );
}

// ── Standings ───────────────────────────────────────────────────────────────
export function StandingsTable({ league, rows, season, compact = false }) {
  return (
    <div className="wb-table-scroll">
      <table className="wb-table">
        <thead>
          <tr>
            <th className="wb-th-left">Team</th>
            <th>W</th><th>L</th><th>PCT</th><th>GB</th>
            {!compact && <><th>Home</th><th>Away</th><th>L10</th><th>Strk</th><th>RS</th><th>RA</th><th>Diff</th></>}
          </tr>
        </thead>
        <tbody>
          {rows.map(t => (
            <tr key={t.team_id}>
              <td className="wb-td-team">
                <Link to={winterPaths.team(league, t.team_id, season)}>
                  <TeamLogo src={t.logo_url} abbr={t.team_abbreviation} name={t.team_name} size={22} />
                  <span>{t.team_name}</span>
                </Link>
              </td>
              <td>{t.wins}</td><td>{t.losses}</td><td>{fmtRate(t.w_l_pct)}</td><td>{t.games_back}</td>
              {!compact && (
                <>
                  <td>{t.home_wins}-{t.home_losses}</td>
                  <td>{t.away_wins}-{t.away_losses}</td>
                  <td>{t.last_ten_wins}-{t.last_ten_losses}</td>
                  <td>{orDash(t.streak_code)}</td>
                  <td>{t.runs_scored}</td>
                  <td>{t.runs_allowed}</td>
                  <td className={t.run_differential > 0 ? 'wb-pos' : t.run_differential < 0 ? 'wb-neg' : ''}>
                    {t.run_differential > 0 ? `+${t.run_differential}` : t.run_differential}
                  </td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Leaders ─────────────────────────────────────────────────────────────────
export function qualifierText(q) {
  if (!q) return '';
  if (q.min_pa != null) return `Min. ${q.min_pa} PA`;
  if (q.min_ip != null) return `Min. ${q.min_ip} IP`;
  return '';
}

export function LeadersList({ league, season, data, format }) {
  if (!data?.leaders?.length) return <Empty>No qualified players yet.</Empty>;
  return (
    <ol className="wb-leaders">
      {data.leaders.map(p => (
        <li key={p.player_id}>
          <span className="wb-leader-rank">{p.rank}</span>
          <PlayerPhoto src={p.headshot_url} name={p.player_name} size={32} />
          <span className="wb-leader-name">
            <Link to={winterPaths.player(league, p.player_id, season)}>{p.player_name}</Link>
            <span className="wb-faint">{p.team_name}</span>
          </span>
          <span className="wb-leader-value">{format(p.value)}</span>
        </li>
      ))}
    </ol>
  );
}
