import { API_BASE_URL } from '../config/apiConfig';
import { getAccessToken } from './userAuthService';

/*
  War Room change log (API: docs/model_changelog.md).

  GET /api/v1/model-changelog?area=<area>&limit=100 (any signed-in user) →
  { entries[], areas, changeTypes, canEdit }, newest first, holding only the
  entries this caller may see (every entry is admin-only for now, so
  non-admins get an empty list). Areas: mlb_scout_desk, cbpc_scout_desk.

  Entry: { id, slug, changedOn "YYYY-MM-DD", area, areaLabel, changeType
  (new | model | logic | prompt | scoring), title, summary, details,
  versionFrom, versionTo, commit, visibility, updatedAt }.

  Not cached: an admin's edit in Settings shows the next time a page loads.
*/

export const CHANGELOG_AREAS = { mlb: 'mlb_scout_desk', cbpc: 'cbpc_scout_desk' };

/** The area's entries, or [] on any failure (signed out, 4xx/5xx, network). */
export async function getChangelog(area, limit = 100) {
  const token = getAccessToken();
  if (!token) return [];
  try {
    const res = await fetch(`${API_BASE_URL}/api/v1/model-changelog?area=${encodeURIComponent(area)}&limit=${limit}`, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.entries) ? data.entries : [];
  } catch {
    return [];
  }
}

const modelChangelogService = { getChangelog };
export default modelChangelogService;
