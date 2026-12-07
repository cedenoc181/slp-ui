import { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import watchlistService from './watchlistService';

/*
  Which team Team Analytics and Player Analytics open on, per league section.
  Both pages use useDefaultTeam(), so they always resolve the same team.

  MLB:   the favorite team (users.favorite_team_id) → else the first MLB team
         on the watchlist (team_ids[0]) → else null (the page's own default).
  Other leagues: the first team in that league's watchlist array → else null.
         The favorite is MLB only and never used here.
  CBPC:  cbpc_team_ids spans all four winter leagues; the team's league comes
         from its item (entity_type "cbpc_team" → item.league). With a `scope`
         (a winter league the user picked), the first watched team in that
         league is used instead.

  Only TEAM arrays count (a user who watches only players has no watchlist
  default). MLB and CBPC ids overlap numerically, so each league reads its own
  array only. Order is the user's display order, as returned. A premium-locked
  item only hides metrics, so its id is used anyway.

  A new league needs one line in TEAM_DEFAULT_LEAGUES once its watchlist array
  exists.

  A team the user picks by hand is remembered for the session (sessionStorage,
  per league section) and wins over the default; see rememberTeamChoice.
*/

export const TEAM_DEFAULT_LEAGUES = {
  MLB:  { favorite: true,  watchlistKey: 'team_ids' },
  CBPC: { favorite: false, watchlistKey: 'cbpc_team_ids' },
  NCAA: { favorite: false, watchlistKey: 'ncaa_team_ids' },
  KBO:  { favorite: false, watchlistKey: 'kbo_team_ids' },
  NPB:  { favorite: false, watchlistKey: 'npb_team_ids' },
};

// The league slug of each watched winter team, from items[].
function cbpcLeagues(watchlist) {
  const map = {};
  (Array.isArray(watchlist?.items) ? watchlist.items : []).forEach(it => {
    if (it?.entity_type === 'cbpc_team' && it.entity_id != null) map[it.entity_id] = it.league ? String(it.league).toLowerCase() : null;
  });
  return map;
}

/**
 * @param {'MLB'|'CBPC'|'NCAA'|'KBO'|'NPB'} league
 * @param {object|null} user        the signed-in user (favoriteTeamId)
 * @param {object|null} watchlist   the raw GET /users/me/watchlist response
 * @param {{ scope?: string }} [opts] CBPC: only teams in this winter league (slug)
 * @returns {{ id: number, league?: string } | null}
 */
export function resolveDefaultTeam(league, user, watchlist, { scope } = {}) {
  const cfg = TEAM_DEFAULT_LEAGUES[league];
  if (!cfg) return null;
  if (cfg.favorite && user?.favoriteTeamId != null) return { id: Number(user.favoriteTeamId) };
  const ids = Array.isArray(watchlist?.[cfg.watchlistKey]) ? watchlist[cfg.watchlistKey] : [];
  if (!ids.length) return null;
  if (league === 'CBPC') {
    const leagues = cbpcLeagues(watchlist);
    const id = scope ? ids.find(x => leagues[x] === scope) : ids[0];
    return id != null ? { id, league: leagues[id] ?? null } : null;
  }
  return { id: ids[0] };
}

// ── Session memory of a hand-picked team ─────────────────────────────────────
const choiceKey = (key) => `sp-team-choice:${key}`;
/** key: 'MLB', or 'CBPC:<slug>' for a winter league. */
export function rememberTeamChoice(key, id) {
  try { sessionStorage.setItem(choiceKey(key), JSON.stringify(id)); } catch {}
}
export function rememberedTeamChoice(key) {
  try { const v = sessionStorage.getItem(choiceKey(key)); return v == null ? null : JSON.parse(v); } catch { return null; }
}

/**
 * The signed-in user's default for a league section, resolved the same way on
 * both analytics pages. Never blocks: `team` is the best answer so far (the
 * MLB favorite right away; the watchlist once it loads). `ready` turns true
 * once nothing more is coming. Signed out → { team: null, ready: true }.
 * For CBPC, `watchlist` is also returned so a page can re-resolve per league.
 */
export function useDefaultTeam(league, { scope } = {}) {
  const { user, isAuthenticated, loading } = useAuth();
  const [watchlist, setWatchlist] = useState(null);
  const [done, setDone] = useState(false);
  const cfg = TEAM_DEFAULT_LEAGUES[league];
  const favoriteWins = !!cfg?.favorite && user?.favoriteTeamId != null;

  useEffect(() => {
    if (loading) return undefined;
    if (!isAuthenticated || !cfg || favoriteWins) { setDone(true); return undefined; }
    let alive = true;
    watchlistService.getRaw()
      .then(w => { if (alive) setWatchlist(w); })
      .catch(() => {})
      .finally(() => { if (alive) setDone(true); });
    return () => { alive = false; };
  }, [loading, isAuthenticated, favoriteWins, league]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) return { team: null, ready: false, watchlist: null };
  if (!isAuthenticated) return { team: null, ready: true, watchlist: null };
  return { team: resolveDefaultTeam(league, user, watchlist, { scope }), ready: done, watchlist };
}
