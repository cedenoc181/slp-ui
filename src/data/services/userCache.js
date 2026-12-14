import { getAccessToken } from './userAuthService';

/*
  Keeps one account's responses from showing up for another account.

  Two layers, used by every client-side cache that holds signed-in data:
  1. viewerKey(): the signed-in user's id (the access token's `sub`), or
     'anon'. Caches put it in their keys for requests sent with a token, so a
     cached entry is only ever served back to the account that fetched it.
     The id (not the token) keeps entries valid across silent token refreshes.
  2. registerUserCache(clear) / clearUserCaches(): every such cache registers
     a clear function; AuthContext calls clearUserCaches() on sign-in, sign-out
     and when a session ends, so nothing from the previous account lingers.
*/

function decodeSub(token) {
  try {
    const part = token.split('.')[1];
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/'));
    const payload = JSON.parse(json);
    return payload?.sub != null ? String(payload.sub) : null;
  } catch {
    return null;
  }
}

let lastToken = null;
let lastKey = 'anon';

/** The current viewer's cache-key suffix: user id, or 'anon' when signed out. */
export function viewerKey() {
  const token = getAccessToken();
  if (!token) return 'anon';
  if (token !== lastToken) {
    lastToken = token;
    lastKey = decodeSub(token) || `t${token.slice(-16)}`;
  }
  return lastKey;
}

const clearers = new Set();

/** Register a function that empties one cache of user-specific data. */
export function registerUserCache(clear) {
  clearers.add(clear);
  return () => clearers.delete(clear);
}

/** Empty every registered user cache (and per-tab remembered choices). */
export function clearUserCaches() {
  clearers.forEach(fn => { try { fn(); } catch { /* keep clearing the rest */ } });
  try {
    // Per-tab team picks (defaultTeam.js) belong to the account that made them.
    Object.keys(sessionStorage).filter(k => k.startsWith('sp-team-choice:')).forEach(k => sessionStorage.removeItem(k));
  } catch { /* storage unavailable */ }
}
