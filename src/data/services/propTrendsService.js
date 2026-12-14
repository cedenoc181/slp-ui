import { API_BASE_URL } from '../config/apiConfig';
import { getAccessToken } from './userAuthService';
import { registerUserCache, viewerKey } from './userCache';

/*
  Prop trends (premium): a player's recent games against the current
  sportsbook line, with home / road splits. One response shape for both kinds:

  Pitchers  GET /api/v1/predictions/pitcher-props/{player_id}/trends
            last 5 / 10 / 15 starts, season; strikeouts, outs, hits_allowed, earned_runs
  Batters   GET /api/v1/predictions/batter-props/{player_id}/trends
            last 10 / 20 / 30 games, season; hits, total_bases, home_runs, rbis

  player_id = our players.id; optional stat, line (custom line), season.
  Premium, admins or the early-access allowlist; anyone else gets 403 (show the
  upsell). Unknown player 404, unknown stat 400.

  Contract: docs/pitcher_prop_trends_contract.md in the API repo.
*/

export const TREND_STATS = {
  pitcher: ['strikeouts', 'outs', 'hits_allowed', 'earned_runs'],
  batter: ['hits', 'total_bases', 'home_runs', 'rbis'],
};
const ROUTE = { pitcher: 'pitcher-props', batter: 'batter-props' };

const TTL = 5 * 60 * 1000; // the server caches 5 minutes too
const cache = new Map();   // viewer|url → { data, expiresAt }
// Premium-gated per viewer: kept per account, dropped on sign-in / sign-out.
registerUserCache(() => cache.clear());

export class TrendsError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function qs(params) {
  const parts = Object.entries(params)
    .filter(([, v]) => v != null && v !== '')
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

/**
 * kind: 'pitcher' | 'batter'.
 * @returns {Promise<object>} the trends response (all four props unless `stat`).
 */
export async function getPropTrends(kind, playerId, { stat, line, season } = {}) {
  const path = `/api/v1/predictions/${ROUTE[kind]}/${encodeURIComponent(playerId)}/trends${qs({ stat, line, season })}`;
  const key = `${viewerKey()}|${path}`;
  const hit = cache.get(key);
  if (hit && Date.now() < hit.expiresAt) return hit.data;
  const token = getAccessToken();
  const res = await fetch(`${API_BASE_URL}${path}`, {
    headers: { Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new TrendsError(res.status, typeof body.detail === 'string' ? body.detail : `Request failed (${res.status})`);
  }
  const data = await res.json();
  cache.set(key, { data, expiresAt: Date.now() + TTL });
  return data;
}
