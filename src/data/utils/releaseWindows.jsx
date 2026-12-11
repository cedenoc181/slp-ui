import { useEffect, useRef, useState } from 'react';

/*
  Winter-league (CBPC) release windows are decided by the server: each item
  carries releaseAt (ISO UTC | null), released (boolean) and, for admins,
  isPreview. The client never computes a window and never reveals content from
  its own clock; it only shows what the server returned, formats releaseAt for
  banners, and refetches once at release time (and when the tab comes back).
  MLB pages keep their own logic and don't use this.
*/

/** "4:05 PM EST" in the viewer's time zone, or null. */
export function fmtReleaseTime(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
}

/**
 * True when the item is held back from this viewer: released === false and
 * not an admin preview (a preview carries the full content plus isPreview).
 */
export const isUnreleased = (item) => item?.released === false && item?.isPreview !== true;

const RELEASE_GRACE_MS = 5_000;
const FOCUS_MIN_GAP_MS = 30_000;
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/**
 * Refetch once at the earliest future releaseAt (+5 s), and whenever the tab
 * regains focus (at most every 30 s). `releaseAts` are the releaseAt values of
 * the items currently shown locked. `refetch` must bypass any client cache.
 */
export function useReleaseRefetch(releaseAts, refetch) {
  const refetchRef = useRef(refetch);
  refetchRef.current = refetch;
  const next = (releaseAts || [])
    .map(r => (r ? Date.parse(r) : NaN))
    .filter(t => Number.isFinite(t) && t > Date.now())
    .sort((a, b) => a - b)[0] ?? null;

  useEffect(() => {
    if (next == null) return undefined;
    const delay = Math.min(MAX_TIMEOUT_MS, next - Date.now() + RELEASE_GRACE_MS);
    const id = setTimeout(() => refetchRef.current?.(), Math.max(0, delay));
    return () => clearTimeout(id);
  }, [next]);

  useEffect(() => {
    let last = Date.now();
    const onBack = () => {
      if (document.visibilityState === 'hidden' || Date.now() - last < FOCUS_MIN_GAP_MS) return;
      last = Date.now();
      refetchRef.current?.();
    };
    window.addEventListener('focus', onBack);
    document.addEventListener('visibilitychange', onBack);
    return () => {
      window.removeEventListener('focus', onBack);
      document.removeEventListener('visibilitychange', onBack);
    };
  }, []);
}

// ── Live countdown (cosmetic) ──────────────────────────────────────────────
// Ticks down to the server's releaseAt. Never reveals anything: content only
// changes when the scheduled refetch returns it. Re-renders every 30 s, every
// second in the last minute.
export function fmtCountdown(ms) {
  if (ms <= 0) return 'releasing now…';
  const s = Math.ceil(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.ceil(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem ? `${h}h ${rem}m` : `${h}h`;
}

export function useCountdown(iso) {
  const target = iso ? Date.parse(iso) : NaN;
  const [now, setNow] = useState(() => Date.now());
  const left = Number.isFinite(target) ? target - now : null;
  useEffect(() => {
    if (left == null || left <= 0) return undefined;
    const step = left <= 60_000 ? 1_000 : 30_000;
    const id = setTimeout(() => setNow(Date.now()), Math.min(step, left));
    return () => clearTimeout(id);
  }, [now, left]);
  return left;
}

/** "releases in 42 min" (or nothing when releaseAt is unknown / past). */
export function ReleaseCountdown({ at, prefix = 'releases in ', className = 'release-countdown' }) {
  const left = useCountdown(at);
  if (left == null) return null;
  return (
    <span className={className} aria-live="off">
      {left > 0 ? `${prefix}${fmtCountdown(left)}` : fmtCountdown(left)}
    </span>
  );
}
