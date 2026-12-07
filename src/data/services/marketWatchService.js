import { API_BASE_URL } from '../config/apiConfig';
import { getAccessToken } from './userAuthService';

/*
  Market Watch (admins only while Phase 1 collects data; API docs:
  docs/market_watch.md). Every call sends the signed-in user's bearer token;
  the server answers 403 to anyone who isn't an admin.

  GET /api/v1/admin/market-watch/board?days=3&min_edge=3
  GET /api/v1/admin/market-watch/games/{gamePk}?books=true   (404: unknown game)
  Winter leagues (moneyline only, priced against Kalshi):
  GET /api/v1/admin/market-watch/cbpc/board?league=<lidom|lvbp|lmp|lbprc>&days=1&min_edge=3
  GET /api/v1/admin/market-watch/cbpc/games/{gamePk}

  Not cached: each page load (and the Refresh button) reads fresh data.
*/

export class MarketWatchError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function get(path) {
  const token = getAccessToken();
  const res = await fetch(`${API_BASE_URL}${path}`, {
    headers: { Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new MarketWatchError(res.status, typeof body.detail === 'string' ? body.detail : `Request failed (${res.status})`);
  }
  return res.json();
}

const marketWatchService = {
  getBoard: ({ days = 3, minEdge = 3 } = {}) =>
    get(`/api/v1/admin/market-watch/board?days=${days}&min_edge=${minEdge}`),
  getGame: (gamePk) =>
    get(`/api/v1/admin/market-watch/games/${encodeURIComponent(gamePk)}?books=true`),
  getCbpcBoard: ({ league, days = 1, minEdge = 3 } = {}) =>
    get(`/api/v1/admin/market-watch/cbpc/board?${league ? `league=${encodeURIComponent(league)}&` : ''}days=${days}&min_edge=${minEdge}`),
  getCbpcGame: (gamePk) =>
    get(`/api/v1/admin/market-watch/cbpc/games/${encodeURIComponent(gamePk)}`),
};

export default marketWatchService;
