import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import cbpcService from '../../../data/services/cbpcService';
import { CBPC_LEAGUES, isNationsLeague, isWinterOffseason, seasonLabel } from '../../../data/constants/cbpcConstants';
import { useWinterSelection, WinterPicker, WinterEmbed } from './WinterEmbed';
import { CurrentGames, Standings, PostseasonResults, SeriesNations } from './LeagueHome';
import CbpcTeamAnalytics from './CbpcTeamAnalytics';
import CbpcPlayerAnalytics from './CbpcPlayerAnalytics';
import { WinterSearch } from './WinterLayout';
import { useCbpc, Loading, Empty } from './winterUi';
import { useDefaultTeam, resolveDefaultTeam, rememberTeamChoice, rememberedTeamChoice } from '../../../data/services/defaultTeam';

/*
  The winter Team Analytics / Player Analytics team, shared by both views
  (defaultTeam.js resolves the same team for both):
  - on open: a team picked earlier this session in that league, else the first
    watched winter team (cbpc_team_ids[0]); the section switches to that
    team's league with the team selected;
  - when the user picks a league: their session pick there, else their first
    watched team in that league, else the page's own default (null);
  - a team the user picks is kept for the session and never replaced.
  The pick remembers its league, so switching leagues never loads the old team
  id under the new league (which would 404).
*/
function useWinterTeam(sel) {
  const { team, ready, watchlist } = useDefaultTeam('CBPC');
  const [pick, setPick] = useState({ league: null, id: null });
  const applied = useRef(false);   // the open-time default has been decided
  const touched = useRef(false);   // the user changed league or team

  useEffect(() => {
    if (applied.current || touched.current) return;
    if (!team && !ready) return;   // the watchlist may still bring a team
    applied.current = true;
    const league = team?.league || sel.league;
    const id = rememberedTeamChoice(`CBPC:${league}`) ?? team?.id ?? null;
    if (id == null) return;
    if (league !== sel.league) sel.setLeague(league);
    setPick({ league, id });
  }, [team?.id, team?.league, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  const setLeague = useCallback((slug) => {
    touched.current = true;
    sel.setLeague(slug);
    const id = rememberedTeamChoice(`CBPC:${slug}`) ?? resolveDefaultTeam('CBPC', null, watchlist, { scope: slug })?.id ?? null;
    setPick(id != null ? { league: slug, id } : { league: null, id: null });
  }, [sel, watchlist]);

  // pickTeam: the user's choice; setDefaultTeam: the page's own fallback.
  const pickTeam = useCallback((id) => {
    touched.current = true;
    if (id != null) rememberTeamChoice(`CBPC:${sel.league}`, id);
    setPick({ league: sel.league, id });
  }, [sel.league]);
  const setDefaultTeam = useCallback((id) => setPick({ league: sel.league, id }), [sel.league]);

  return {
    sel: { ...sel, setLeague },
    teamId: pick.league === sel.league ? pick.id : null,
    pickTeam,
    setDefaultTeam,
  };
}

/*
  What Schedule, Standings, Team Analytics and Player Analytics show when their
  "Serie del Caribe" league tab (the umbrella for all winter leagues) is on.
  Each view has its own winter league + season picker; links lead into the
  /winter detail pages for games, teams and players.
*/

export function WinterScheduleView() {
  const sel = useWinterSelection();
  const { league, season, isCurrentSeason } = sel;
  const live = isCurrentSeason && !isWinterOffseason();
  return (
    <WinterEmbed sel={sel}>
      <WinterPicker sel={sel} />
      {isNationsLeague(league) ? (
        <>
          {live && <CurrentGames league="cs" hideEmpty />}
          <SeriesNations season={season} part="games" />
        </>
      ) : live ? (
        <CurrentGames league={league} />
      ) : (
        <>
          <PostseasonResults league={league} season={season} />
          <Empty>Regular-season results for {seasonLabel(season)} are in each club's game log in Team Analytics.</Empty>
        </>
      )}
    </WinterEmbed>
  );
}

export function WinterStandingsView() {
  const sel = useWinterSelection();
  const { league, season, isCurrentSeason } = sel;
  return (
    <WinterEmbed sel={sel}>
      <WinterPicker sel={sel} />
      {isNationsLeague(league) ? (
        <SeriesNations season={season} part="standings" />
      ) : (
        <>
          <Standings league={league} season={season} />
          {(!isCurrentSeason || isWinterOffseason()) && <PostseasonResults league={league} season={season} />}
        </>
      )}
    </WinterEmbed>
  );
}

function TeamPicker({ league, season, value, onChange, onFallback = onChange }) {
  const { data, loading, error } = useCbpc(() => cbpcService.getTeams(league, season), [league, season]);
  const teams = useMemo(() => (data ? [...data].sort((a, b) => a.team_name.localeCompare(b.team_name)) : []), [data]);

  // Keep a valid team selected as the league or season changes.
  useEffect(() => {
    if (teams.length && !teams.some(t => t.id === value)) onFallback(teams[0].id);
  }, [teams, value, onFallback]);

  if (loading || error || !teams.length) return null;
  return (
    <select className="wb-season-select wb-team-select" aria-label="Team" value={value ?? ''} onChange={(e) => onChange(Number(e.target.value))}>
      {teams.map(t => <option key={t.id} value={t.id}>{t.team_name}</option>)}
    </select>
  );
}

export function WinterTeamView() {
  const { sel, teamId, pickTeam, setDefaultTeam } = useWinterTeam(useWinterSelection());
  const { league, season, isCurrentSeason } = sel;
  return (
    <WinterEmbed sel={sel}>
      <WinterPicker sel={sel}>
        {season && <TeamPicker league={league} season={season} value={teamId} onChange={pickTeam} onFallback={setDefaultTeam} />}
      </WinterPicker>
      {teamId
        ? <CbpcTeamAnalytics key={`${league}-${teamId}`} league={league} teamId={teamId} season={season} isCurrentSeason={isCurrentSeason} />
        : <Loading rows={4} />}
    </WinterEmbed>
  );
}

// The MLB Player Analytics layout for winter leagues, with a league-wide /
// club filter like the MLB page's team dropdown. onTeam reports the selected
// club ({ id, name, logoUrl }, or null for league leaders) so the page header
// can show its logo.
export function WinterPlayersView({ group, onTeam }) {
  const { sel, teamId, pickTeam } = useWinterTeam(useWinterSelection());
  const { league, season } = sel;
  const teams = useCbpc(() => (season ? cbpcService.getTeams(league, season) : Promise.resolve([])), [league, season]);
  const sorted = useMemo(() => [...(teams.data || [])].sort((a, b) => a.team_name.localeCompare(b.team_name)), [teams.data]);
  const selected = sorted.find(t => t.id === teamId) || null;
  const teamName = selected?.team_name || '';
  useEffect(() => {
    onTeam?.(selected ? { id: selected.id, name: selected.team_name, logoUrl: selected.logo_url || null } : null);
  }, [selected?.id, selected?.logo_url]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <WinterEmbed sel={sel}>
      <WinterPicker sel={sel}>
        <select
          className="wb-season-select wb-team-select"
          aria-label="Team"
          value={teamId ?? ''}
          onChange={(e) => pickTeam(e.target.value ? Number(e.target.value) : null)}
        >
          <option value="">{`${CBPC_LEAGUES[league].short} Leaders`}</option>
          {sorted.map(t => <option key={t.id} value={t.id}>{t.team_name}</option>)}
        </select>
        <WinterSearch />
      </WinterPicker>
      {season && (
        <CbpcPlayerAnalytics
          key={`${league}-${season}-${group}-${teamId}`}
          league={league}
          season={season}
          group={group}
          teamId={teamId}
          teamName={teamName}
        />
      )}
    </WinterEmbed>
  );
}

