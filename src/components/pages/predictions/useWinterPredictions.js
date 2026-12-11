import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import cbpcAdminService, { MONEYLINE_LEAGUES } from '../../../data/services/cbpcAdminService';
import { CBPC_LEAGUES } from '../../../data/constants/cbpcConstants';
import { isUnreleased, useReleaseRefetch } from '../../../data/utils/releaseWindows';

/*
  Any signed-in user (winter leagues are free): today's winter-league
  moneyline predictions (LIDOM, LVBP, LMP, LBPRC) from
  /cbpc/{league}/admin/predictions/moneyline. Graded performance stays admins
  only. A 403 (the server not serving this tier) leaves the list empty; only a 401
  (signed out) sends to the login page. Used by the Game Props board, the Predictions overview and the
  Terminal's Model Board. Each game gets slug, leagueShort and threshold.

  Release windows are the server's: a game with released === false comes back
  with pick / scout / win probabilities removed and a releaseAt; it stays in the
  list so pages can show it locked. The list is refetched once at the earliest
  releaseAt (and when the tab comes back), never revealed from the client clock.
*/

// Sort by first pitch; a TBD start (first_pitch null) follows the same
// matchup's other game that day, else sinks to the end.
function winterStartKey(g, all) {
  if (g.first_pitch) return new Date(g.first_pitch).getTime();
  const sibling = all.find(o => o !== g && o.first_pitch && o.slug === g.slug
    && o.home.team_id === g.home.team_id && o.away.team_id === g.away.team_id);
  return sibling ? new Date(sibling.first_pitch).getTime() + 1 : Number.MAX_SAFE_INTEGER;
}

// Today's winter games across the four leagues, open (undecided) ones only,
// like the MLB board. enabled=false fetches nothing: null stays
// "loading" only while enabled. A 401 sends to sign in. `error` is set when
// every league failed (403 shouldn't happen any more; any failure shows the
// generic error state, never the premium paywall).
export function useWinterPredictionsState(enabled) {
  const navigate = useNavigate();
  const location = useLocation();
  const [state, setState] = useState({ games: enabled ? null : [], error: null });
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!enabled) { setState({ games: [], error: null }); return undefined; }
    let alive = true;
    const opts = reload > 0 ? { fresh: true } : undefined;
    Promise.allSettled(MONEYLINE_LEAGUES.map(slug => cbpcAdminService.getMoneyline(slug, undefined, opts)
      .then(d => (d?.games || []).map(g => ({ ...g, slug, leagueShort: CBPC_LEAGUES[slug].short, threshold: d.confident_threshold })))))
      .then(settled => {
        if (!alive) return;
        if (settled.some(r => r.status === 'rejected' && r.reason?.status === 401)) {
          navigate('/account', { replace: true, state: { from: location } });
          return;
        }
        const failed = settled.filter(r => r.status === 'rejected');
        const all = settled.flatMap(r => (r.status === 'fulfilled' ? r.value : []));
        const open = all.filter(g => !g.result && !/^(final|game over|completed)/i.test(g.status || ''));
        setState({
          games: open.sort((a, b) => (winterStartKey(a, all) - winterStartKey(b, all)) || ((a.game_number ?? 1) - (b.game_number ?? 1))),
          error: failed.length === settled.length ? 'Winter predictions couldn\'t load right now. Try again in a few minutes.' : null,
        });
      });
    return () => { alive = false; };
  }, [enabled, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  // One refetch when the next locked game releases (admins' previews too).
  const pendingReleases = (state.games || [])
    .filter(g => isUnreleased(g) || g.isPreview)
    .map(g => g.releaseAt);
  useReleaseRefetch(enabled ? pendingReleases : [], () => setReload(n => n + 1));

  return state;
}

// Just the games (null while loading); failures read as an empty list.
export default function useWinterPredictions(enabled) {
  return useWinterPredictionsState(enabled).games;
}
