import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import scheduleService from '../../../../data/services/scheduleService';
import gamesService from '../../../../data/services/gamesService';
import predictionsService from '../../../../data/services/predictionsService';
import { getTeamById } from '../../../../data/constants/apiConstants';
import { WINTER_ENABLED } from '../../../../data/constants/leagues';
import defaultLeague from '../../../../data/constants/defaultLeague';
import LeagueTabs from '../../../LeagueTabs';
import cbpcService from '../../../../data/services/cbpcService';
import { CBPC_LEAGUES, CBPC_SLUGS, DEFAULT_LEAGUE } from '../../../../data/constants/cbpcConstants';
import { WinterPicker } from '../../Winter/WinterEmbed';
import { classifyStatus } from './scheduleStatus';
import '../../../../styles/stats-page-styling/mlb-schedule.css';

/*
 * GameLogSchema fields (from backend):
 *   id, date, game_time (HH:MM, already local time), game_pk,
 *   season, season_type ("spring" | "regular" | "postseason"), status,
 *   home_team_id, away_team_id, home_team_name, away_team_name,
 *   home_sp_id, away_sp_id, home_sp_name, away_sp_name,
 *   home_runs_score, away_runs_score, home_hits, away_hits,
 *   home_errors, away_errors, home_lob, away_lob,
 *   winning_team_id, run_diff, postseason_round,
 *   series_game_number, series_winner_team_id, inning_stats
 */

// Look up the MLB logo ID from the backend's internal team_id
function getTeamMlbId(teamId) {
  if (!teamId) return null;
  return getTeamById(teamId)?.mlbId || null;
}

function logoUrl(mlbId) {
  return `https://www.mlbstatic.com/team-logos/${mlbId}.svg`;
}

// Format a game date string for display
function formatGameDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr + (dateStr.includes('T') ? '' : 'T12:00:00'));
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

// Static opening day / night labels keyed by YYYY-MM-DD date
const OPENING_DAY_LABELS = {
  '2026-03-25': 'Opening Night 2026 🎉',
  '2026-03-26': 'Opening Day 2026 🎉',
};

function getDateGroupLabel(dateStr) {
  const baseLabel = formatGameDate(dateStr);
  const special   = OPENING_DAY_LABELS[dateStr?.slice(0, 10)];
  return special ? `${baseLabel} · ${special}` : baseLabel;
}

// Format pitcher name as "J. Smith"
function formatPitcherName(fullName) {
  if (!fullName) return 'TBD';
  const parts = fullName.trim().split(/\s+/);
  if (parts.length < 2) return fullName;
  const firstInitial = parts[0].charAt(0).toUpperCase();
  const lastName = parts.slice(1).join(' ');
  return `${firstInitial}. ${lastName}`;
}

// Format moneyline as "+150" / "-130"
function formatMoneyline(value) {
  if (value == null) return null;
  const num = Math.round(value);
  return num >= 0 ? `+${num}` : String(num);
}

// Format over/under as "O/U 8.5"
function formatTotal(value) {
  if (value == null) return null;
  return `O/U ${value}`;
}

// Derive current inning from boxscore innings array
function getCurrentInning(boxscore) {
  if (!boxscore?.innings?.length) return null;
  const last = boxscore.innings[boxscore.innings.length - 1];
  const num  = last.inning ?? boxscore.innings.length;
  const half = (last.home_runs > 0) ? 'Bot' : 'Top';
  return { num, half };
}

// ─── Matchup Row ─────────────────────────────────────────────────────────────
// eslint-disable-next-line no-unused-vars
function MatchupRow({ game, onClick, showDate, boxscore }) {
  const awayMlbId = getTeamMlbId(game.away_team_id);
  const homeMlbId = getTeamMlbId(game.home_team_id);
  const awayAbbr = getTeamById(game.away_team_id)?.id || game.away_team_name;
  const homeAbbr = getTeamById(game.home_team_id)?.id || game.home_team_name;

  const statusLower = game.status?.toLowerCase() || '';
  const isFinal = statusLower === 'final' || statusLower === 'game over' || statusLower === 'completed' || statusLower === 'completed early';
  const isLive = statusLower.includes('progress') || statusLower === 'live' || statusLower.includes('inning');
  const isScheduled = !isFinal && !isLive;

  const inning = isLive ? getCurrentInning(boxscore) : null;
  const statusLabel = isFinal
    ? `F: ${game.away_runs_score} - ${game.home_runs_score}`
    : isLive
      ? inning
        ? `${inning.half} ${inning.num} · ${game.away_runs_score ?? 0}-${game.home_runs_score ?? 0}`
        : `Live · ${game.away_runs_score ?? 0}-${game.home_runs_score ?? 0}`
      : game.game_time || 'TBD';

  const hasPitchers = game.away_sp_name || game.home_sp_name;

  return (
    <div
      className="matchup-row"
      onClick={() => onClick(game.id ?? game.game_pk)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && onClick(game.id ?? game.game_pk)}
    >
      {/* Away Team */}
      <div className="matchup-team away-team">
        {awayMlbId && (
          <img src={logoUrl(awayMlbId)} alt={game.away_team_name} className="matchup-team-logo" />
        )}
        <div className="matchup-team-info">
          <span className="matchup-team-name">
            <span className="team-name-full">{game.away_team_name || 'Away'}</span>
            <span className="team-name-abbr">{awayAbbr}</span>
          </span>
          {isFinal && (
            <span className={`matchup-team-score ${game.winning_team_id === game.away_team_id ? 'score-win' : 'score-loss'}`}>
              {game.away_runs_score}
            </span>
          )}
        </div>
      </div>

      {/* Center: Status / Time */}
      <div className="matchup-center">
        <div className={`matchup-status ${isLive ? 'status-live' : ''}`}>{statusLabel}</div>
        {isFinal && statusLower === 'completed early' && (
          <span className="hero-badge-sub">Completed Early</span>
        )}
        <div className="matchup-vs">@</div>
        {showDate && <div className="matchup-venue">{formatGameDate(game.date)}</div>}
        {game.season_type === 'spring' && (
          <div className="matchup-venue">Spring Training</div>
        )}
        {game.season_type === 'postseason' && (
          <div className="matchup-venue">Postseason</div>
        )}
      </div>

      {/* Home Team */}
      <div className="matchup-team home-team">
        <div className="matchup-team-info home-info">
          <span className="matchup-team-name">
            <span className="team-name-full">{game.home_team_name || 'Home'}</span>
            <span className="team-name-abbr">{homeAbbr}</span>
          </span>
          {isFinal && (
            <span className={`matchup-team-score ${game.winning_team_id === game.home_team_id ? 'score-win' : 'score-loss'}`}>
              {game.home_runs_score}
            </span>
          )}
        </div>
        {homeMlbId && (
          <img src={logoUrl(homeMlbId)} alt={game.home_team_name} className="matchup-team-logo" />
        )}
      </div>

      {/* Pitchers */}
      {(hasPitchers || isScheduled) && (
        <div className="matchup-meta">
          <div className="matchup-pitchers">
            <span className="pitcher-label">SP:</span>
            <span className="pitcher-name">{game.away_sp_name ? formatPitcherName(game.away_sp_name) : 'TBD'}</span>
            <span className="pitcher-sep">vs</span>
            <span className="pitcher-name">{game.home_sp_name ? formatPitcherName(game.home_sp_name) : 'TBD'}</span>
          </div>
        </div>
      )}

      <div className="matchup-arrow">›</div>
    </div>
  );
}

// ─── Winter-league card helpers ───────────────────────────────────────────────
// Winter games carry their own logos/abbreviations and a UTC start time
// (game_datetime_utc), shown in the viewer's local time; "TBD" when
// start_time_tbd (Game 2 of a doubleheader: "Game 2 · follows Game 1").
function winterStartLabel(game) {
  if (game.start_time_tbd || !game.game_datetime_utc) {
    return game.game_number === 2 && game.double_header && game.double_header !== 'N' ? 'Game 2 · follows Game 1' : 'TBD';
  }
  const d = new Date(game.game_datetime_utc);
  return Number.isNaN(d.getTime()) ? 'TBD' : d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
const INNING_SHORT = { Top: 'T', Bottom: 'B', Middle: 'Mid ', End: 'End ' };
function winterInning(game) {
  if (!game.current_inning) return null;
  const half = INNING_SHORT[game.inning_state] ?? (game.inning_state ? `${game.inning_state} ` : '');
  return `${half}${game.current_inning}`;
}

// ─── Compact Card (Alternative Layout) ────────────────────────────────────────
// `winter` renders a /cbpc game (same game-log keys plus logos, abbreviations,
// the live inning and outs); the status comes from classifyStatus either way.
function GameCardCompact({ game, onClick, boxscore, prediction, winter = false }) {
  const awayMlbId = winter ? null : getTeamMlbId(game.away_team_id);
  const homeMlbId = winter ? null : getTeamMlbId(game.home_team_id);
  const awayLogo = winter ? game.away_team_logo_url : awayMlbId && logoUrl(awayMlbId);
  const homeLogo = winter ? game.home_team_logo_url : homeMlbId && logoUrl(homeMlbId);
  const awayAbbr = winter ? game.away_team_abbr : getTeamById(game.away_team_id)?.id;
  const homeAbbr = winter ? game.home_team_abbr : getTeamById(game.home_team_id)?.id;

  const kind = classifyStatus(game.status);
  const isFinal = kind === 'final';
  const isLive = kind === 'live';
  const isOff = kind === 'postponed' || kind === 'cancelled';

  const inning = isLive && !winter ? getCurrentInning(boxscore) : null;
  const winterInn = isLive && winter ? winterInning(game) : null;
  // Winter finals: "F", or "F/7" when the game ended before its scheduled innings.
  const short = winter && game.innings_played && game.scheduled_innings && game.innings_played < game.scheduled_innings;
  // Winner: winning_team_id when sent, else the higher score.
  const awayWon = isFinal && (game.winning_team_id != null
    ? game.winning_team_id === game.away_team_id
    : (game.away_runs_score ?? 0) > (game.home_runs_score ?? 0));
  const homeWon = isFinal && (game.winning_team_id != null
    ? game.winning_team_id === game.home_team_id
    : (game.home_runs_score ?? 0) > (game.away_runs_score ?? 0));

  // Outs only mid-half-inning (between halves "3 out" says nothing).
  const showOuts = winter && winterInn && game.outs != null && (game.inning_state === 'Top' || game.inning_state === 'Bottom');
  // A playoff round or series name; "Regular Season" on every card is noise.
  const winterTag = winter
    ? (game.postseason_round || (game.series_description && !/regular season/i.test(game.series_description) ? game.series_description : null))
    : null;
  const timeClass = isFinal ? 'final' : isLive ? 'live' : isOff ? 'off' : '';
  const timeLabel = isFinal
    ? (winter ? (short ? `F/${game.innings_played}` : 'F') : 'FINAL')
    : isLive
      ? (winter
        ? `LIVE${winterInn ? ` · ${winterInn}` : ''}${showOuts ? ` · ${game.outs} out` : ''}`
        : inning ? `LIVE · ${inning.half} ${inning.num}` : 'LIVE')
      : isOff
        ? kind.toUpperCase()
        : winter ? winterStartLabel(game) : game.game_time || 'TBD';
  const probable = winter && (game.away_sp_probable || game.home_sp_probable);

  // Extract odds from prediction data
  const odds = prediction?.odds;
  const homeML = formatMoneyline(odds?.home_moneyline_game);
  const awayML = formatMoneyline(odds?.away_moneyline_game);
  const total = formatTotal(odds?.over_under_line_game);
  const hasOdds = !isFinal && (homeML || awayML || total);

  return (
    <div
      className={`game-card-compact${isOff ? ' is-off' : ''}`}
      onClick={() => onClick(winter ? game.game_pk : (game.id ?? game.game_pk))}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && onClick(winter ? game.game_pk : (game.id ?? game.game_pk))}
    >
      {/* Header: Time + Venue */}
      <div className="compact-header">
        <span className={`compact-time ${timeClass}`}>{timeLabel}</span>
        {game.season_type === 'spring' && <span className="compact-venue">Spring Training</span>}
        {game.season_type === 'postseason' && <span className="compact-venue">Postseason</span>}
        {winterTag && <span className="compact-venue">{winterTag}</span>}
      </div>

      {/* Teams Matchup */}
      <div className="compact-matchup">
        <div className="compact-team away">
          {awayLogo && <img src={awayLogo} alt={game.away_team_name} onError={(e) => { e.target.style.visibility = 'hidden'; }} />}
          <div className="compact-team-info">
            <span className="compact-team-name">{game.away_team_name || 'Away'}</span>
            <span className="compact-team-record">{awayAbbr || ''}</span>
          </div>
        </div>

        <div className="compact-center">
          {(isFinal || isLive) ? (
            <>
              <div className="compact-score">
                <span className={`compact-score-num ${awayWon ? 'winner' : ''}`}>
                  {game.away_runs_score ?? 0}
                </span>
                <span className="compact-score-divider">-</span>
                <span className={`compact-score-num ${homeWon ? 'winner' : ''}`}>
                  {game.home_runs_score ?? 0}
                </span>
              </div>
              {isLive && inning && <span className="compact-inning">{inning.half} {inning.num}</span>}
              {isLive && winterInn && <span className="compact-inning">{winterInn}</span>}
            </>
          ) : (
            <span className="compact-vs">@</span>
          )}
        </div>

        <div className="compact-team home">
          {homeLogo && <img src={homeLogo} alt={game.home_team_name} onError={(e) => { e.target.style.visibility = 'hidden'; }} />}
          <div className="compact-team-info">
            <span className="compact-team-name">{game.home_team_name || 'Home'}</span>
            <span className="compact-team-record">{homeAbbr || ''}</span>
          </div>
        </div>
      </div>

      {/* Footer: Pitchers + Odds */}
      <div className="compact-footer">
        {(game.away_sp_name || game.home_sp_name) && (
          <div className="compact-pitchers">
            <span>{formatPitcherName(game.away_sp_name)}</span>
            <span style={{ color: '#555' }}>vs</span>
            <span>{formatPitcherName(game.home_sp_name)}</span>
            {probable && <span className="compact-probable">probable</span>}
          </div>
        )}
        {hasOdds && (
          <div className="compact-odds">
            {awayML && <span className={`compact-odds-item ${awayML.startsWith('+') ? 'positive' : 'negative'}`}>{awayML}</span>}
            {homeML && <span className={`compact-odds-item ${homeML.startsWith('+') ? 'positive' : 'negative'}`}>{homeML}</span>}
            {total && <span className="compact-odds-item">{total}</span>}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Skeleton Card ────────────────────────────────────────────────────────────
function SkeletonCard() {
  return (
    <div className="game-card-compact skeleton-card" aria-hidden="true">
      <div className="compact-header">
        <div className="skeleton skeleton-text-sm" style={{ width: '60px' }} />
        <div className="skeleton skeleton-text-sm" style={{ width: '80px' }} />
      </div>
      <div className="compact-matchup">
        <div className="compact-team away">
          <div className="skeleton skeleton-logo-sm" />
          <div className="compact-team-info">
            <div className="skeleton skeleton-text" style={{ width: '70px' }} />
            <div className="skeleton skeleton-text-sm" style={{ width: '30px' }} />
          </div>
        </div>
        <div className="compact-center">
          <div className="skeleton skeleton-text-sm" style={{ width: '20px' }} />
        </div>
        <div className="compact-team home">
          <div className="skeleton skeleton-logo-sm" />
          <div className="compact-team-info">
            <div className="skeleton skeleton-text" style={{ width: '70px' }} />
            <div className="skeleton skeleton-text-sm" style={{ width: '30px' }} />
          </div>
        </div>
      </div>
      <div className="compact-footer">
        <div className="skeleton skeleton-text" style={{ width: '120px' }} />
      </div>
    </div>
  );
}

// ─── Date-grouped list with pagination ───────────────────────────────────────
const DATES_PER_PAGE = 3;

function groupGamesByDate(games, showOpeningDay = true) {
  const groups = [];
  let current = null;
  for (const game of games) {
    const dateKey = game.date ? game.date.slice(0, 10) : 'unknown';
    if (!current || current.dateKey !== dateKey) {
      current = { dateKey, games: [] };
      groups.push(current);
    }
    current.games.push(game);
  }
  groups.forEach(group => {
    const special = showOpeningDay && OPENING_DAY_LABELS[group.dateKey];
    group.label        = showOpeningDay ? getDateGroupLabel(group.dateKey) : formatGameDate(group.games[0]?.date);
    group.isOpeningDay = !!special;
  });
  return groups;
}

function GroupedGamesList({ games, onClick, prevLabel = '← Prev', nextLabel = 'Next →', showOpeningDay = true, winter = false }) {
  const [page, setPage] = useState(0);

  const allGroups = groupGamesByDate(games, showOpeningDay);
  const totalPages = Math.ceil(allGroups.length / DATES_PER_PAGE);
  const pageGroups = allGroups.slice(page * DATES_PER_PAGE, (page + 1) * DATES_PER_PAGE);

  const goTo = (p) => {
    setPage(p);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <>
      {pageGroups.map(group => (
        <div key={group.dateKey} className="date-group" style={{ marginBottom: '1rem' }}>
          <div className={`date-group-header ${group.isOpeningDay ? 'opening-night' : ''}`}>{group.label}</div>
          <div className="schedule-card-grid">
            {group.games.map(game => (
              <GameCardCompact
                key={game.id ?? game.game_pk}
                game={game}
                onClick={onClick}
                boxscore={null}
                winter={winter}
              />
            ))}
          </div>
        </div>
      ))}

      {totalPages > 1 && (
        <div className="pagination">
          <button
            className="pagination-btn"
            onClick={() => goTo(page - 1)}
            disabled={page === 0}
          >
            {prevLabel}
          </button>
          <span className="pagination-info">Page {page + 1} of {totalPages}</span>
          <button
            className="pagination-btn"
            onClick={() => goTo(page + 1)}
            disabled={page === totalPages - 1}
          >
            {nextLabel}
          </button>
        </div>
      )}
    </>
  );
}

// ─── Prior Results (grouped by date, newest first) ───────────────────────────
function PriorResults({ games, onClick }) {
  return (
    <GroupedGamesList
      games={games}
      onClick={onClick}
      prevLabel="← Newer"
      nextLabel="Older →"
    />
  );
}

// ─── Winter leagues (CBPC): same tabs, /cbpc routes ──────────────────────────
/*
  LIDOM, LVBP, LMP, LBPRC and the Caribbean Series (cs) on the same three tabs
  and cards as MLB; only the data source changes. All /cbpc routes are public.
    Today    : /cbpc/{league}/scheduled-games/today (server order); re-polled
               every 60 s while a game is live.
    Upcoming : /upcoming?days=N — starts tomorrow; pregame / postponed only.
    Final    : /prior?days=N plus today's finished games; final only.
  N starts at 7; "Load more" adds 7 days, up to 60. Tabs classify by status
  (scheduleStatus.js), never by scores.
*/
const WINTER_DAYS = 7;
const WINTER_MAX_DAYS = 60;
const WINTER_POLL_MS = 60_000;

const etDayStr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
const startMs = (g) => { const t = Date.parse(g.game_datetime_utc); return Number.isNaN(t) ? Number.MAX_SAFE_INTEGER : t; };
const byStart = (a, b) => (startMs(a) - startMs(b)) || ((a.game_number ?? 1) - (b.game_number ?? 1));
const dayOf = (g) => String(g.date || '').slice(0, 10);

async function loadWinterTab(league, tab, days, { fresh = false } = {}) {
  const today = etDayStr();
  if (tab === 'today') {
    const list = await cbpcService.getTodayGames(league, { fresh });
    return Array.isArray(list) ? list : [];
  }
  if (tab === 'upcoming') {
    const list = await cbpcService.getUpcomingGames(league, days);
    return (Array.isArray(list) ? list : [])
      .filter(g => dayOf(g) > today && ['pregame', 'postponed'].includes(classifyStatus(g.status)))
      .sort((a, b) => dayOf(a).localeCompare(dayOf(b)) || byStart(a, b));
  }
  // Final: /prior stops at yesterday, so today's finished games are added.
  const [prior, todays] = await Promise.all([
    cbpcService.getPriorGames(league, days),
    cbpcService.getTodayGames(league, { fresh }).catch(() => []),
  ]);
  const seen = new Set();
  return [...(Array.isArray(todays) ? todays : []), ...(Array.isArray(prior) ? prior : [])]
    .filter(g => classifyStatus(g.status) === 'final' && !seen.has(g.game_pk) && seen.add(g.game_pk))
    .sort((a, b) => dayOf(b).localeCompare(dayOf(a)) || byStart(a, b));
}

function WinterSchedule({ tab, onTodayEmpty, league, setLeague }) {
  const navigate = useNavigate();
  const [days, setDays] = useState({ upcoming: WINTER_DAYS, prior: WINTER_DAYS });
  const [state, setState] = useState({ key: null, games: [], loading: true, error: null });
  const [nextDate, setNextDate] = useState(null);
  const cacheRef = useRef({}); // key → games
  const leagueName = league === 'cs' ? 'Serie del Caribe' : CBPC_LEAGUES[league].code;
  const tabDays = tab === 'today' ? 0 : days[tab];
  const key = `${league}|${tab}|${tabDays}`;

  const load = useCallback(async ({ silent = false, fresh = false } = {}) => {
    if (!silent) setState(st => ({ ...st, key, loading: true, error: null }));
    try {
      const games = await loadWinterTab(league, tab, tabDays, { fresh });
      cacheRef.current[key] = games;
      setState({ key, games, loading: false, error: null });
      if (tab === 'today') {
        if (games.length) setNextDate(null);
        else {
          onTodayEmpty?.();
          // "No games today" says when the next game is, if one is scheduled.
          loadWinterTab(league, 'upcoming', WINTER_DAYS)
            .then(up => setNextDate(up[0] ? dayOf(up[0]) : null)).catch(() => setNextDate(null));
        }
      }
    } catch (err) {
      if (!silent) setState({ key, games: [], loading: false, error: err?.message || 'Failed to load the schedule.' });
    }
  }, [league, tab, tabDays, key]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const cached = cacheRef.current[key];
    if (cached) {
      setState({ key, games: cached, loading: false, error: null });
      load({ silent: true });
    } else {
      load();
    }
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Live games refresh every 60 s (no page reload); polling stops when none are live.
  const anyLive = tab === 'today' && state.key === key && state.games.some(g => classifyStatus(g.status) === 'live');
  useEffect(() => {
    if (!anyLive) return undefined;
    const id = setInterval(() => load({ silent: true, fresh: true }), WINTER_POLL_MS);
    return () => clearInterval(id);
  }, [anyLive, load]);

  const games = state.key === key ? state.games : [];
  const loading = state.loading || state.key !== key;
  // The matchup page's Back returns here (this page, league and tab are in the URL).
  const openGame = (pk) => navigate(`/winter/${league}/games/${pk}`, { state: { from: 'schedule' } });
  const canMore = tab !== 'today' && days[tab] < WINTER_MAX_DAYS;
  const loadMore = () => setDays(d => ({ ...d, [tab]: Math.min(WINTER_MAX_DAYS, d[tab] + WINTER_DAYS) }));
  const moreButton = canMore && (
    <button type="button" className="pagination-btn schedule-load-more" onClick={loadMore}>
      Load more ({Math.min(WINTER_MAX_DAYS, days[tab] + WINTER_DAYS)} days)
    </button>
  );

  const emptyText = tab === 'today'
    ? `No ${leagueName} games today.${nextDate ? ` Next game: ${formatGameDate(nextDate)}.` : ''}`
    : tab === 'upcoming'
      ? `No ${leagueName} games scheduled in the next ${days.upcoming} days.`
      : `No ${leagueName} results in the last ${days.prior} days.`;

  return (
    <>
      <WinterPicker sel={{ league, setLeague, leagueInfo: null }} />
      {loading ? (
        <div className="schedule-card-grid">{[...Array(4)].map((_, i) => <SkeletonCard key={i} />)}</div>
      ) : state.error ? (
        <div className="schedule-empty">
          <div className="empty-icon">⚾</div>
          <p className="empty-title">Schedule unavailable</p>
          <p className="empty-subtitle">Unable to load the {leagueName} schedule right now.</p>
        </div>
      ) : games.length === 0 ? (
        <div className="schedule-empty">
          <div className="empty-icon">⚾</div>
          <p className="empty-title">No games found</p>
          <p className="empty-subtitle">{emptyText}</p>
          {league === 'cs' && <p className="empty-subtitle">The Serie del Caribe is played in early February.</p>}
          {moreButton}
        </div>
      ) : (
        <>
          <p className="game-count">{games.length} game{games.length !== 1 ? 's' : ''}</p>
          {tab === 'today' ? (
            <>
              <div className="date-group-header" style={{ marginBottom: '0.75rem' }}>{formatGameDate(etDayStr())}</div>
              <div className="schedule-card-grid">
                {games.map(g => <GameCardCompact key={g.game_pk} game={g} onClick={openGame} boxscore={null} winter />)}
              </div>
            </>
          ) : (
            <GroupedGamesList
              games={games}
              onClick={openGame}
              showOpeningDay={false}
              winter
              {...(tab === 'prior' ? { prevLabel: '← Newer', nextLabel: 'Older →' } : {})}
            />
          )}
          {moreButton && <div className="schedule-load-more-row">{moreButton}</div>}
        </>
      )}
    </>
  );
}

// ─── Tabs ─────────────────────────────────────────────────────────────────────
const TABS = [
  { key: 'today',    label: 'Today' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'prior',    label: 'Final' },
];

// Parse a game_time string to minutes from midnight for numeric sorting.
// Handles 24h "10:10" / "4:10" and 12h "10:10 PM ET" / "4:10 PM" formats.
function parseTimeToMinutes(timeStr) {
  if (!timeStr) return 9999;
  const str = String(timeStr).trim();
  const ampm = str.match(/(\d+):(\d+)\s*(AM|PM)/i);
  if (ampm) {
    let h = parseInt(ampm[1], 10);
    const m = parseInt(ampm[2], 10);
    const mer = ampm[3].toUpperCase();
    if (mer === 'PM' && h !== 12) h += 12;
    if (mer === 'AM' && h === 12) h = 0;
    return h * 60 + m;
  }
  const parts = str.split(':');
  if (parts.length >= 2) return parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
  return 9999;
}

// Sort today's games: live first, then scheduled (by game time), then final
function sortTodayGames(games) {
  const priority = (g) => {
    const s = (g.status || '').toLowerCase();
    if (s.includes('progress') || s === 'live' || s.includes('inning')) return 0;
    if (s === 'final' || s === 'game over' || s === 'completed' || s === 'completed early') return 2;
    return 1; // scheduled
  };
  return [...games].sort((a, b) => {
    const pd = priority(a) - priority(b);
    if (pd !== 0) return pd;
    return parseTimeToMinutes(a.game_time) - parseTimeToMinutes(b.game_time);
  });
}

// ─── Season type helper ───────────────────────────────────────────────────────
// Jan–Feb  → Spring only            ['S']
// Mar–Sep  → Spring + Regular       ['S', 'R']  (Opening Day can be late March)
// Oct+     → Spring + Regular + PS  ['S', 'R', 'P']
function getPriorSeasonTypes() {
  const month = new Date().getMonth() + 1; // 1–12
  if (month <= 2) return ['S'];
  if (month <= 9) return ['S', 'R'];
  return ['S', 'R', 'P'];
}

// ─── Main Component ───────────────────────────────────────────────────────────
function MLBSchedule() {
  const navigate = useNavigate();
  // Non-MLB leagues have no data yet; they swap the page body for a preview.
  // Opens on the league in season (MLB → NCAA → NPB → KBO); in their offseason,
  // the Serie del Caribe.
  // League (?league=mlb|sdc), winter league (?winter=lidom…) and tab (?tab=)
  // live in the URL, so Back from a matchup lands on the same view, and links
  // like /schedule?winter=lvbp open a winter league directly.
  const [params, setParams] = useSearchParams();
  const winterParam = CBPC_SLUGS.includes(params.get('winter')) ? params.get('winter') : null;
  const leagueParam = params.get('league');
  const [leagueId, setLeagueIdState] = useState(() => (
    leagueParam === 'mlb' ? 'mlb' : (leagueParam === 'sdc' || winterParam) ? 'sdc' : defaultLeague({ enabled: WINTER_ENABLED })));
  const winterLeague = winterParam || DEFAULT_LEAGUE;
  const setParam = useCallback((key, value) => {
    setParams(prev => {
      const next = new URLSearchParams(prev);
      if (value == null) next.delete(key); else next.set(key, value);
      return next;
    }, { replace: true });
  }, [setParams]);
  const setLeagueId = (id) => { setLeagueIdState(id); setParam('league', id); };
  const setWinterLeague = (slug) => setParam('winter', slug);
  const isMlb = leagueId === 'mlb';
  const tabParam = ['today', 'upcoming', 'prior'].includes(params.get('tab')) ? params.get('tab') : null;
  const [activeTab, setActiveTabState] = useState(tabParam || 'today');
  const setActiveTab = useCallback((tab) => { setActiveTabState(tab); setParam('tab', tab === 'today' ? null : tab); }, [setParam]);
  // The user picked a tab: an empty Today then stays on Today.
  const tabTouched = useRef(!!tabParam);
  const onWinterTodayEmpty = useCallback(() => {
    if (!tabTouched.current) { tabTouched.current = true; setActiveTab('upcoming'); }
  }, [setActiveTab]);
  const [games, setGames] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [liveBoxscores, setLiveBoxscores] = useState({});
  const [predictions, setPredictions] = useState({});

  // Per-tab cache so switching back is instant (no spinner, no re-fetch flash)
  const tabCacheRef  = useRef({}); // { [tab]: games[] }
  const predCacheRef = useRef(null); // today's predictions map

  const fetchGames = useCallback(async (tab, { silent = false } = {}) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      let data;
      if (tab === 'today') {
        data = await scheduleService.getTodayGames();
        data = Array.isArray(data) ? data : [];

        // If the backend has rolled over to tomorrow, check for any live games
        // still running from today's ET date and prepend them.
        const etToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
        const backendDate = (data[0]?.date ?? '').slice(0, 10);
        if (backendDate > etToday) {
          try {
            const prior = await scheduleService.getPriorGames({ season: new Date().getFullYear(), seasonType: 'R', limit: 30 });
            const todayLive = (Array.isArray(prior) ? prior : []).filter(g => {
              const s = (g.status || '').toLowerCase();
              return g.date?.slice(0, 10) === etToday &&
                (s.includes('progress') || s === 'live' || s.includes('inning'));
            });
            if (todayLive.length > 0) data = [...todayLive, ...data];
          } catch { /* ignore — tomorrow's slate still shown */ }
        }

        data = sortTodayGames(data);
      } else if (tab === 'upcoming') {
        const yr    = new Date().getFullYear();
        const month = new Date().getMonth() + 1;
        const st    = month <= 2 ? 'S' : month <= 9 ? 'R' : 'P';
        data = await scheduleService.getUpcomingGames({ season: yr, seasonType: st, limit: 50 });
        const etToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
        data = Array.isArray(data) ? data.filter(g => (g.date ?? '').slice(0, 10) > etToday) : [];
      } else {
        const seasonTypes = getPriorSeasonTypes();
        const results = await Promise.all(
          seasonTypes.map(st => scheduleService.getPriorGames({ season: 2026, seasonType: st, limit: null }))
        );
        data = results.flat().sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
      }
      const result = Array.isArray(data) ? data : [];
      setGames(result);
      tabCacheRef.current[tab] = result;
    } catch (err) {
      if (!silent) {
        setError(err?.message || 'Failed to load schedule.');
        setGames([]);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []); // eslint-disable-line

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    if (!isMlb) return; // the winter leagues load their own data
    const cached = tabCacheRef.current[activeTab];
    if (cached) {
      setGames(cached);
      setLoading(false);
      fetchGames(activeTab, { silent: true }); // background refresh
    } else {
      fetchGames(activeTab);
    }
  }, [activeTab, fetchGames, isMlb]);

  // Poll today's games every 60 s so in-progress statuses stay current
  useEffect(() => {
    if (activeTab !== 'today' || !isMlb) return;
    const id = setInterval(() => fetchGames('today', { silent: true }), 60_000);
    return () => clearInterval(id);
  }, [activeTab, fetchGames, isMlb]);

  // Fetch boxscores for live games whenever today's game list updates
  useEffect(() => {
    if (activeTab !== 'today') return;
    const liveGames = games.filter(g => {
      const s = (g.status || '').toLowerCase();
      return s.includes('progress') || s === 'live' || s.includes('inning');
    });
    if (liveGames.length === 0) { setLiveBoxscores({}); return; }

    Promise.allSettled(
      liveGames.map(g => gamesService.getBoxscore(g.game_pk ?? g.id))
    ).then(results => {
      const map = {};
      liveGames.forEach((g, i) => {
        const res = results[i];
        if (res.status === 'fulfilled' && res.value?.innings?.length) {
          map[g.game_pk ?? g.id] = res.value;
        }
      });
      setLiveBoxscores(map);
    });
  }, [games, activeTab]);

  // Fetch predictions for today's games
  useEffect(() => {
    if (activeTab !== 'today') {
      setPredictions({});
      return;
    }

    // Show cached predictions instantly, then refresh in background
    if (predCacheRef.current) {
      setPredictions(predCacheRef.current);
    }

    // Odds-only, ungated endpoint — shows the full day's slate instead of
    // only games within 2h of first pitch (getToday()'s release gate).
    predictionsService.getTodayOdds().then(data => {
      if (!Array.isArray(data)) return;
      const map = {};
      data.forEach(p => { if (p.game_pk) map[p.game_pk] = p; });
      predCacheRef.current = map;
      setPredictions(map);
    }).catch(() => {
      if (!predCacheRef.current) setPredictions({});
    });
  }, [activeTab]);

  const handleMatchupClick = (gameId) => {
    const selectedGame = games.find(g => (g.id ?? g.game_pk) === gameId);
    navigate(`/schedule/${gameId}`, { state: { game: selectedGame ?? null } });
  };

  const handleTabChange = (tab) => {
    tabTouched.current = true;
    if (tab === activeTab) return;
    setActiveTab(tab);
  };

  // Use ET timezone so rollover detection is accurate regardless of UTC offset
  const etTodayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  const isTomorrow = isMlb && activeTab === 'today' && games.length > 0 && (games[0]?.date ?? '').slice(0, 10) > etTodayStr;

  const emptyMessage = {
    today:    'No games scheduled for today.',
    upcoming: 'No upcoming games found.',
    prior:    'No recent completed games found.',
  }[activeTab];

  return (
    <div className="mlb-schedule-page">
      {/* Header */}
      <div className="schedule-header">
        <div className="container">
          <LeagueTabs value={leagueId} onChange={setLeagueId} enabled={WINTER_ENABLED} />
          <h1>Schedule</h1>
          <p className="header-subtitle">
            {isMlb
              ? <>Game matchups, probable starters &amp; results</>
              : 'Caribbean winter leagues: LIDOM, LVBP, LMP, LBPRC and the Serie del Caribe'}
          </p>

          {/* Tab Navigation */}
          {/* Same tabs for MLB and the winter leagues; the tab stays when the league changes. */}
          <div className="schedule-tabs">
            {TABS.map(tab => (
              <button
                key={tab.key}
                className={`schedule-tab ${activeTab === tab.key ? 'active' : ''}`}
                onClick={() => handleTabChange(tab.key)}
              >
                {tab.key === 'today' ? (isTomorrow ? 'Tomorrow' : 'Today') : tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="schedule-content">
        <div className="container">
          {!isMlb ? (
            <div className="wb-schedule">
              <WinterSchedule tab={activeTab} onTodayEmpty={onWinterTodayEmpty} league={winterLeague} setLeague={setWinterLeague} />
            </div>
          ) : (<>
          {loading && (
            <div className="schedule-card-grid">
              {[...Array(6)].map((_, i) => <SkeletonCard key={i} />)}
            </div>
          )}

          {!loading && error && (
            <div className="schedule-empty">
              <div className="empty-icon">⚾</div>
              <p className="empty-title">Schedule unavailable</p>
              <p className="empty-subtitle">
                Unable to load the schedule right now. The backend endpoint may still be deploying.
              </p>
            </div>
          )}

          {!loading && !error && games.length === 0 && (
            <div className="schedule-empty">
              <div className="empty-icon">⚾</div>
              <p className="empty-title">No games found</p>
              <p className="empty-subtitle">{emptyMessage}</p>
            </div>
          )}

          {!loading && !error && games.length > 0 && (
            <>
              <p className="game-count">{games.length} game{games.length !== 1 ? 's' : ''}</p>
              {activeTab === 'prior' ? (
                <PriorResults games={games} onClick={handleMatchupClick} />
              ) : activeTab === 'upcoming' ? (
                <GroupedGamesList games={games} onClick={handleMatchupClick} showOpeningDay={false} />
              ) : (
                // Today tab — Card Grid Layout
                (() => {
                  const todayDateKey     = games[0]?.date?.slice(0, 10);
                  const todayIsOpeningDay = !!OPENING_DAY_LABELS[todayDateKey];
                  return (
                    <>
                      <div className={`date-group-header ${todayIsOpeningDay ? 'opening-night' : ''}`} style={{ marginBottom: '0.75rem' }}>
                        {getDateGroupLabel(games[0]?.date)}
                      </div>
                      <div className="schedule-card-grid">
                        {games.map((game) => (
                          <GameCardCompact
                            key={game.id ?? game.game_pk}
                            game={game}
                            onClick={handleMatchupClick}
                            boxscore={liveBoxscores[game.game_pk ?? game.id] ?? null}
                            prediction={predictions[game.game_pk ?? game.id] ?? null}
                          />
                        ))}
                      </div>
                    </>
                  );
                })()
              )}
            </>
          )}
          </>)}
        </div>
      </div>
    </div>
  );
}

export default MLBSchedule;
