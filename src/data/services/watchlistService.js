/**
 * watchlistService — client for the per-user watchlist (Terminal panel).
 * A watchlist holds whole teams and individual players.
 *
 * API (full field reference: docs/watchlist_api_contract.md in the API repo):
 *   GET /api/v1/users/me/watchlist                → Watchlist
 *   PUT /api/v1/users/me/watchlist  { team_ids?, player_ids? } → Watchlist
 *     Each key sent replaces that whole type; an omitted key is left alone, so
 *     we only ever send the type that changed. Array order = display order.
 *   Watchlist = { team_ids, player_ids, items: [{ entity_type, entity_id, name,
 *     team_id, mlb_id, name_slug, position, active, added_at, locked, ... }] }
 *
 * team_ids are internal team ids (users.favorite_team_id); player_ids are
 * internal players.id (the `id` from /players/search), not mlb_id. A player's
 * team_id is their CURRENT team, read live server-side.
 *
 * Errors: 404 = endpoint not deployed yet → callers use the on-device store
 * below. 401 = auth failure (no local fallback). 422 = { detail } — nothing
 * was saved; err.message carries the detail for the UI.
 *
 * Caribbean winter leagues (CBPC) share the same watchlist under their own
 * keys: cbpc_team_ids / cbpc_player_ids (CBPC ids, a separate id space that
 * overlaps MLB's), with items of entity_type 'cbpc_team' / 'cbpc_player' that
 * carry their league slug and the /cbpc image URLs. The Terminal shows MLB
 * entries on its MLB tab and winter entries on its Serie del Caribe tab.
 * `limits` gives the cap per type; winter entries don't use MLB slots.
 *
 * For a user who never saved, GET returns their favorite team (added_at null)
 * without saving it, so the client must not seed it again when on the server.
 * The response to every write is the new source of truth; GET is cached
 * ~60s server-side and cleared on writes, so don't re-fetch after a write.
 */

import { API_BASE_URL } from '../config/apiConfig';
import { getAccessToken } from './userAuthService';
import { registerUserCache, viewerKey } from './userCache';

const ENDPOINT = '/api/v1/users/me/watchlist';

// Fallbacks; the server's `limits` wins when present.
export const WATCHLIST_LIMITS = { teams: 30, players: 50, cbpc_teams: 30, cbpc_players: 50 };

async function watchlistFetch(method = 'GET', body = null) {
  const token = getAccessToken();
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${API_BASE_URL}${ENDPOINT}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.detail || data.message || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// Normalises a Watchlist response. Players carry their display fields from
// `items`; any id without an item comes back as { id } and the caller fills
// it in. Team items keep the server's premium flag (`locked`).
function parse(data) {
  const teamIds = Array.isArray(data?.team_ids) ? data.team_ids : [];
  const playersSupported = Array.isArray(data?.player_ids);
  const items = Array.isArray(data?.items) ? data.items : [];
  const details = {};
  const teamMeta = {};
  const winterTeams = {};
  const winterPlayers = {};
  items.forEach(it => {
    if (it?.entity_type === 'player') {
      details[it.entity_id] = {
        id: it.entity_id,
        name: it.name ?? null,
        teamId: it.team_id ?? null,
        mlbId: it.mlb_id ?? null,
        slug: it.name_slug ?? null,
        position: it.position ?? null,
        active: it.active !== false,
        addedAt: it.added_at ?? null,
      };
    } else if (it?.entity_type === 'team') {
      teamMeta[it.entity_id] = { locked: !!it.locked, addedAt: it.added_at ?? null };
    } else if (it?.entity_type === 'cbpc_team') {
      winterTeams[it.entity_id] = {
        id: it.entity_id,
        league: it.league ?? null,
        name: it.name ?? null,
        abbr: it.abbreviation ?? null,
        logoUrl: it.logo_url ?? null,
      };
    } else if (it?.entity_type === 'cbpc_player') {
      winterPlayers[it.entity_id] = {
        id: it.entity_id,
        name: it.name ?? null,
        position: it.position ?? null,
        headshotUrl: it.headshot_url ?? null,
        teamId: it.team_id ?? null,
        teamName: it.team_name ?? null,
        teamAbbr: it.team_abbreviation ?? null,
        teamLogoUrl: it.team_logo_url ?? null,
        teamLeague: it.team_league ?? null,
        active: it.active !== false,
      };
    }
  });
  const players = (playersSupported ? data.player_ids : []).map(id => details[id] || { id });
  // A server without the winter keys can't store winter entries yet.
  const winterSupported = Array.isArray(data?.cbpc_team_ids) && Array.isArray(data?.cbpc_player_ids);
  const cbpcTeams = (winterSupported ? data.cbpc_team_ids : []).map(id => winterTeams[id] || { id });
  const cbpcPlayers = (winterSupported ? data.cbpc_player_ids : []).map(id => winterPlayers[id] || { id });
  const limits = { ...WATCHLIST_LIMITS, ...(data?.limits || {}) };
  return { teamIds, players, playersSupported, teamMeta, cbpcTeams, cbpcPlayers, winterSupported, limits };
}

// ── On-device fallback (until the endpoint ships) ───────────────────────────
function localKey(userId) {
  return `slt-watchlist:${userId ?? 'guest'}`;
}

function loadLocal(userId, favoriteTeamId) {
  try {
    const saved = JSON.parse(localStorage.getItem(localKey(userId)));
    if (saved && Array.isArray(saved.teamIds) && Array.isArray(saved.players)) {
      return { teamIds: saved.teamIds, players: saved.players, playersSupported: true };
    }
  } catch {}
  return { teamIds: favoriteTeamId != null ? [favoriteTeamId] : [], players: [], playersSupported: true };
}

function saveLocal(userId, { teamIds, players }) {
  try { localStorage.setItem(localKey(userId), JSON.stringify({ teamIds, players })); } catch {}
}

// Raw GET, shared and kept ~60s (the server caches as long). Used to pick a
// default team on the analytics pages; any write below clears it.
let rawCache = null; // { at, viewer, promise }
registerUserCache(() => { rawCache = null; });
function getRawCached() {
  const viewer = viewerKey();
  if (rawCache && rawCache.viewer === viewer && Date.now() - rawCache.at < 60_000) return rawCache.promise;
  const promise = watchlistFetch('GET').catch(err => { rawCache = null; throw err; });
  rawCache = { at: Date.now(), viewer, promise };
  return promise;
}
const invalidate = (result) => { rawCache = null; return result; };

const watchlistService = {
  /** @returns {Promise<{ teamIds: number[], players: Array, playersSupported: boolean }>} */
  async get() {
    return parse(await watchlistFetch('GET'));
  },

  /** The unparsed GET response (team_ids, cbpc_team_ids, items…), cached ~60s. */
  getRaw: getRawCached,

  /** Replace the watched teams only (players untouched). */
  async setTeams(teamIds) {
    return invalidate(parse(await watchlistFetch('PUT', { team_ids: teamIds })));
  },

  /** Replace the watched players only (teams untouched). */
  async setPlayers(playerIds) {
    return invalidate(parse(await watchlistFetch('PUT', { player_ids: playerIds })));
  },

  /** Replace the watched winter-league teams only (CBPC ids). */
  async setCbpcTeams(teamIds) {
    return invalidate(parse(await watchlistFetch('PUT', { cbpc_team_ids: teamIds })));
  },

  /** Replace the watched winter-league players only (CBPC ids). */
  async setCbpcPlayers(playerIds) {
    return invalidate(parse(await watchlistFetch('PUT', { cbpc_player_ids: playerIds })));
  },

  loadLocal,
  saveLocal,
};

export default watchlistService;
