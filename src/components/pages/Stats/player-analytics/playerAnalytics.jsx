import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import BatterStats from './batterStats';
import PitcherStats from './pitcherStats';
import {
  TEAMS,
  SEASONS,
  ACTIVE_SEASON,
  getTeamByAbbr,
  getTeamById,
  getTeamIdFromAbbr,
} from '../../../../data/constants/apiConstants';
import { MLB_TEAM_GROUPS, WINTER_ENABLED } from '../../../../data/constants/leagues';
import defaultLeague from '../../../../data/constants/defaultLeague';
import LeagueTabs from '../../../LeagueTabs';
import { WinterPlayersView } from '../../Winter/WinterStatsViews';
import { useDefaultTeam, rememberTeamChoice, rememberedTeamChoice } from '../../../../data/services/defaultTeam';
import '../../../../styles/stats-page-styling/player-analytics.css';

function PlayerAnalytics() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [metricType, setMetricType] = useState(() => {
    const tabParam = searchParams.get('tab');
    return tabParam === 'pitching' ? 'pitching' : 'batting';
  });
  
  // ========== TRANSITION LOADING STATE ==========
  const [transitionLoading, setTransitionLoading] = useState(true); // Start with overlay visible
  const [transitionMessage, setTransitionMessage] = useState('Loading Player Analytics...');
  const transitionTimeoutRef = useRef(null);
  
  // Show initial loading overlay on mount, then hide after page renders
  useEffect(() => {
    const timer = setTimeout(() => {
      setTransitionLoading(false);
    }, 1200);
    return () => clearTimeout(timer);
  }, []);
  
  // Initialize state from URL params or defaults
  const [selectedTeam, setSelectedTeam] = useState(() => {
    const teamParam = searchParams.get('team');
    if (teamParam && (teamParam === 'ALL' || TEAMS.some((t) => t.id === teamParam))) {
      return teamParam;
    }
    return 'ALL';
  });
  
  const [selectedSeason, setSelectedSeason] = useState(() => {
    const seasonParam = searchParams.get('season');
    if (seasonParam && SEASONS.includes(seasonParam)) {
      return seasonParam;
    }
    return ACTIVE_SEASON;
  });

  // Default team filter (defaultTeam.js, shared with Team Analytics): the team
  // picked earlier this session → favorite → first watched MLB team → "ALL".
  // A ?team= link wins. A default applied before the watchlist loaded is
  // upgraded when it arrives, unless the user has picked a team since.
  const defaultTeam = useDefaultTeam('MLB');
  const defaultTeamKey = defaultTeam.team?.id ?? null;
  const autoTeamRef = useRef(null); // the team we set by default (not the user's pick)
  useEffect(() => {
    const urlTeam = searchParams.get('team');
    if (urlTeam && urlTeam !== autoTeamRef.current) return; // a link or the user's pick
    const chosen = rememberedTeamChoice('MLB');
    const chosenOk = chosen === 'ALL' || TEAMS.some(t => t.id === chosen);
    const target = chosenOk ? chosen : (defaultTeamKey != null ? getTeamById(defaultTeamKey)?.id : null);
    if (!target || target === urlTeam) return;
    autoTeamRef.current = chosenOk ? null : target;
    setSelectedTeam(target);
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.set('team', target);
      return next;
    }, { replace: true });
  }, [defaultTeamKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Opens on the league in season (defaultLeague.js), except a link to an MLB
  // team (?team=) stays on MLB.
  const [league, setLeague] = useState(() =>
    searchParams.get('team') ? 'mlb' : defaultLeague({ enabled: WINTER_ENABLED }));
  const isMlb = league === 'mlb';
  // Winter leagues: the club picked in the winter view, for the header logo.
  const [winterTeam, setWinterTeam] = useState(null);

  // Sync state FROM URL params when they change externally (e.g., navigation from Team Analytics)
  useEffect(() => {
    const teamParam = searchParams.get('team');
    const seasonParam = searchParams.get('season');
    const tabParam = searchParams.get('tab');

    if (teamParam) {
      const isValidTeam = teamParam === 'ALL' || TEAMS.some((t) => t.id === teamParam);
      if (isValidTeam && teamParam !== selectedTeam) {
        setSelectedTeam(teamParam);
      }
    }

    if (seasonParam && SEASONS.includes(seasonParam) && seasonParam !== selectedSeason) {
      setSelectedSeason(seasonParam);
    }

    if (tabParam === 'pitching' || tabParam === 'batting') {
      setMetricType(tabParam);
    }
  }, [searchParams, selectedTeam, selectedSeason]);

  // Listen for nav click event from Header to show loading overlay
  useEffect(() => {
    const handleNavClick = () => {
      setTransitionLoading(true);
      setTransitionMessage('Loading Player Analytics...');
      
      // Auto-hide after a short delay
      setTimeout(() => {
        setTransitionLoading(false);
      }, 500);
    };
    
    window.addEventListener('player-analytics-nav-click', handleNavClick);
    return () => window.removeEventListener('player-analytics-nav-click', handleNavClick);
  }, []);

  // Update URL when dropdown selections change
  const handleTeamChange = (newTeam) => {
    // The user's own pick: kept for the session, never replaced by a default.
    rememberTeamChoice('MLB', newTeam);
    autoTeamRef.current = null;
    // Get team name for message
    const team = newTeam === 'ALL' 
      ? { name: 'MLB Leaders' } 
      : getTeamByAbbr(newTeam);
    
    // Show transition loading overlay
    setTransitionLoading(true);
    setTransitionMessage(`Loading ${team?.name || 'team'} players...`);
    
    // Clear any existing timeout
    if (transitionTimeoutRef.current) {
      clearTimeout(transitionTimeoutRef.current);
    }
    
    setSelectedTeam(newTeam);
    const newParams = new URLSearchParams(searchParams);
    newParams.set('team', newTeam);
    setSearchParams(newParams, { replace: true });
    
    // Auto-hide after data renders
    transitionTimeoutRef.current = setTimeout(() => {
      setTransitionLoading(false);
    }, 1500);
  };

  const handleSeasonChange = (newSeason) => {
    // Show transition loading overlay
    setTransitionLoading(true);
    setTransitionMessage(`Loading ${newSeason} season...`);
    
    // Clear any existing timeout
    if (transitionTimeoutRef.current) {
      clearTimeout(transitionTimeoutRef.current);
    }
    
    setSelectedSeason(newSeason);
    const newParams = new URLSearchParams(searchParams);
    newParams.set('season', newSeason);
    setSearchParams(newParams, { replace: true });
    
    // Auto-hide after data renders
    transitionTimeoutRef.current = setTimeout(() => {
      setTransitionLoading(false);
    }, 1500);
  };

  // Get current team object
  const currentTeam = useMemo(() => {
    if (selectedTeam === 'ALL') {
      return { id: 'ALL', name: 'MLB Leaders', mlbId: null };
    }
    const team = getTeamByAbbr(selectedTeam);
    return team || null;
  }, [selectedTeam]);

  // Get team ID for API calls (null for ALL)
  const currentTeamId = useMemo(() => {
    if (selectedTeam === 'ALL') return null;
    return getTeamIdFromAbbr(selectedTeam);
  }, [selectedTeam]);

  // Get display name for child components
  const currentTeamName = currentTeam?.name || 'MLB';

  return (
    <div className="player-analytics-page">
      {/* Transition Loading Overlay - Shows during team/season change */}
      {transitionLoading && (
        <div className="pa-transition-overlay">
          <div className="pa-transition-content">
            <div className="pa-loading-spinner"></div>
            <span>{transitionMessage}</span>
          </div>
        </div>
      )}

      {/* Header - Mirrored from Team Analytics */}
      <div className="analytics-header">
        <div className="container">
          <LeagueTabs value={league} onChange={setLeague} enabled={WINTER_ENABLED} />
          <div className="header-content">
            <div className="team-selector-wrapper">
              <div className="team-header-inline">
                {isMlb && selectedTeam === 'ALL' && (
                  <img
                    src="/mlb_logo-spa.png"
                    alt="MLB logo"
                    className="team-logo-image"
                  />
                )}
                {isMlb && selectedTeam !== 'ALL' && currentTeam?.mlbId && (
                  <img
                    src={`https://www.mlbstatic.com/team-logos/${currentTeam.mlbId}.svg`}
                    alt={`${currentTeam.name} logo`}
                    className="team-logo-image"
                    onError={(e) => {
                      e.target.style.display = 'none';
                    }}
                  />
                )}
                {!isMlb && winterTeam?.logoUrl && (
                  <img
                    key={winterTeam.id}
                    src={winterTeam.logoUrl}
                    alt={`${winterTeam.name} logo`}
                    className="team-logo-image"
                    onError={(e) => { e.target.style.display = 'none'; }}
                  />
                )}
                <h1>Player Analytics</h1>
              </div>
              {/* Winter leagues pick league and season in the page body. */}
              {isMlb && (
              <div className="selectors-row">
                <div className="team-selector">
                  <select
                    value={selectedTeam}
                    onChange={(e) => handleTeamChange(e.target.value)}
                    className="team-dropdown"
                    aria-label="Team"
                  >
                    <option value="ALL">MLB Leaders</option>
                    {MLB_TEAM_GROUPS.map((group) => (
                      <optgroup key={group.key} label={group.label}>
                        {group.teams.map((team) => (
                          <option key={team.id} value={team.id}>
                            {team.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>

                <div className="season-selector">
                  <select
                    value={selectedSeason}
                    onChange={(e) => handleSeasonChange(e.target.value)}
                    className="season-dropdown"
                    aria-label="Season"
                  >
                    {SEASONS.map((season) => (
                      <option key={season} value={season}>
                        {season}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              )}
            </div>

            <div className="timeframe-tabs">
              <button
                type="button"
                className={`tab ${metricType === 'batting' ? 'active' : ''}`}
                onClick={() => setMetricType('batting')}
              >
                Batting
              </button>
              <button
                type="button"
                className={`tab ${metricType === 'pitching' ? 'active' : ''}`}
                onClick={() => setMetricType('pitching')}
              >
                Pitching
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="analytics-content container">
        {!isMlb ? (
          <WinterPlayersView group={metricType} onTeam={setWinterTeam} />
        ) : metricType === 'batting' ? (
          <BatterStats 
            key={`batter-${selectedTeam}-${selectedSeason}`}
            teamId={selectedTeam}
            teamDbId={currentTeamId}
            season={selectedSeason} 
            teamName={currentTeamName}
          />
        ) : (
          <PitcherStats 
            key={`pitcher-${selectedTeam}-${selectedSeason}`}
            teamId={selectedTeam}
            teamDbId={currentTeamId}
            season={selectedSeason} 
            teamName={currentTeamName}
          />
        )}
      </div>
    </div>
  );
}

export default PlayerAnalytics;
