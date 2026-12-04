import { getLeague } from './leagues';
import { isOffseason } from './salesWindow';
import { isWinterOffseason } from './cbpcConstants';

/*
  Which league a page opens on: the first league in season, by priority
  MLB → NCAA → NPB → KBO. The Caribbean winter leagues play during those
  leagues' offseason, so when none of them is in season the page opens on the
  Serie del Caribe (if the page carries winter data and winter ball is on),
  else MLB.

  In season: MLB outside the offseason window (salesWindow.js); NCAA / NPB /
  KBO once their tab goes 'live' in leagues.js (they're 'soon' today, with no
  data yet). Winter ball: October through February (cbpcConstants.js).
*/
const PRIORITY = ['mlb', 'ncaa', 'npb', 'kbo'];

function inSeason(id, now) {
  if (id === 'mlb') return !isOffseason(now);
  return getLeague(id)?.status === 'live';
}

export default function defaultLeague({ enabled = [], now = new Date() } = {}) {
  const active = PRIORITY.find(id => inSeason(id, now));
  if (active) return active;
  if (enabled.includes('sdc') && !isWinterOffseason(now)) return 'sdc';
  return 'mlb';
}
