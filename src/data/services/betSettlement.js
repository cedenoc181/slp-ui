/**
 * betSettlement — settles pending tracked bets from final game results.
 *
 * Shared by the Bet Library and the Scout Desk so bets settle no matter which
 * page is open (the Bet Autopsy + P/L depend on bets actually reaching a final
 * status). Game markets grade from the final score; player props from the
 * per-game H2H box score — the exact same logic the Bet Library used inline.
 */

import betLibraryService, { isWinterBet } from './betLibraryService';
import cbpcService from './cbpcService';
import { registerUserCache } from './userCache';
import scheduleService from './scheduleService';
import gamesService from './gamesService';
import { gradeBet, gradePlayerProp, isGameFinal, isSettleDue } from './betGrader';
import { getPlayerPropActual } from './liveBetTracker';
import { aggregatePlayers, mapSeasonType } from '../../components/pages/Stats/mlb-schedule/utils';

export const isPlayerProp = (b) =>
  b?.grade?.type === 'pitcher_prop' || b?.grade?.type === 'batter_prop';

// Fetch + aggregate a game's per-player box score (away = team_a, home = team_b).
// Shared by the live tracker, settling, and the per-bet "actual" display.
// Never throws — a failed side just yields no players for that group.
export async function fetchBoxPlayers(game, gamePk, reqOptions = {}) {
  const season = game.season || new Date().getFullYear();
  const seasonType = mapSeasonType(game.season_type);
  const args = { season: String(season), seasonType, limit: 10, gamePk };
  const [batRes, pitRes] = await Promise.allSettled([
    gamesService.getHeadToHeadBatters(game.away_team_id, game.home_team_id, args, reqOptions),
    gamesService.getHeadToHeadPitchers(game.away_team_id, game.home_team_id, args, reqOptions),
  ]);
  const batGames = batRes.status === 'fulfilled' && batRes.value?.games ? batRes.value.games : [];
  const pitGames = pitRes.status === 'fulfilled' && pitRes.value?.games ? pitRes.value.games : [];
  return {
    batters:  [...aggregatePlayers(batGames, 'team_a'), ...aggregatePlayers(batGames, 'team_b')],
    pitchers: [...aggregatePlayers(pitGames, 'team_a'), ...aggregatePlayers(pitGames, 'team_b')],
  };
}

/**
 * Settle every pending bet that is due (~2.5h after first pitch) and whose game
 * is Final. Persists each settled status via betLibraryService.update.
 *
 * @returns {Promise<{changed: boolean, bets: Array}>}
 *   changed — true if any bet was settled this pass (caller should refresh)
 *   bets    — the bet list with settled statuses applied in-memory, so a caller
 *             can use it for the autopsy/summary without re-fetching.
 */
// Winter-league (CBPC) result from /cbpc/{league}/games/boxscore. Moneyline only:
// Final / Completed Early / Game Over → the side with more runs wins;
// Postponed / Cancelled → push; anything else stays pending (null).
const WINTER_FINAL = /^(final|completed early|game over)$/i;
const WINTER_VOID = /^(postponed|cancell?ed)$/i;
export function gradeWinterBet(bet, box) {
  const status = String(box?.status || '').trim();
  if (WINTER_VOID.test(status)) return 'push';
  if (!WINTER_FINAL.test(status) || bet?.grade?.type !== 'moneyline' || bet.grade.teamId == null) return null;
  const home = box.home_runs ?? box.home_runs_score;
  const away = box.away_runs ?? box.away_runs_score;
  if (home == null || away == null || home === away) return null;
  const winner = home > away ? box.home_team_id : box.away_team_id;
  return String(winner) === String(bet.grade.teamId) ? 'won' : 'lost';
}

async function settleWinterBets(due) {
  let changed = false;
  for (const bet of due) {
    const slug = String(bet.grade?.league || bet.league || '').toLowerCase();
    if (!slug) continue;
    try {
      const box = await cbpcService.getBoxscore(slug, bet.gamePk, { fresh: true });
      const status = gradeWinterBet(bet, box);
      if (status) {
        await betLibraryService.update(bet.id, { status });
        bet.status = status;
        changed = true;
      }
    } catch {
      // Not found yet / network: try again next pass.
    }
  }
  return changed;
}

// One pass at a time: overlapping callers (two pages, or React running an
// effect twice in development) share the pass in flight instead of each
// PATCHing the same bets.
let inflight = null;
registerUserCache(() => { inflight = null; }); // a pass belongs to one account
export function settlePendingBets() {
  if (!inflight) inflight = settleOnce().finally(() => { inflight = null; });
  return inflight;
}

async function settleOnce() {
  const all = await betLibraryService.list();
  const now = Date.now();
  const dueAll = all.filter(b => b.status === 'pending' && b.gamePk != null && b.grade && isSettleDue(b, now));
  if (!dueAll.length) return { changed: false, bets: all };

  // Winter bets read their own league's box score; MLB bets the MLB schedule.
  const winterChanged = await settleWinterBets(dueAll.filter(isWinterBet));
  const due = dueAll.filter(b => !isWinterBet(b));
  if (!due.length) return { changed: winterChanged, bets: all };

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

  // Player props settle from per-game H2H box scores — fetch once per final game.
  const propGamePks = [...new Set(due.filter(isPlayerProp).map(b => b.gamePk))]
    .filter(pk => byPk[pk] && isGameFinal(byPk[pk]));
  const boxByPk = {};
  await Promise.all(propGamePks.map(async (pk) => { boxByPk[pk] = await fetchBoxPlayers(byPk[pk], pk); }));

  let changed = winterChanged;
  for (const bet of due) {
    const g = byPk[bet.gamePk];
    if (!g || !isGameFinal(g)) continue;       // not final yet → try again next pass
    const status = isPlayerProp(bet)
      ? gradePlayerProp(bet.grade, getPlayerPropActual(bet, boxByPk[bet.gamePk]))
      : gradeBet(bet, g);
    if (status) {
      await betLibraryService.update(bet.id, { status });
      bet.status = status; // reflect in the returned list so the autopsy sees it
      changed = true;
    }
  }
  return { changed, bets: all };
}

export default settlePendingBets;
