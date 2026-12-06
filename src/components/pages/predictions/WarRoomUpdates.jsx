import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { getChangelog } from '../../../data/services/modelChangelogService';

/*
  War Room updates on the Scout Desk record calendars (MLB and winter).

  useWarRoomUpdates(area) loads the area's change log once and groups it by
  changedOn ("YYYY-MM-DD", matched to a cell as a plain string, never through
  a Date, so no timezone can move it a day). A failure or an empty list means
  no highlights, never an error. Admins only: callers pass enabled = isAdmin,
  and nothing is fetched or shown for anyone else (the API also returns an
  empty list to non-admins).

  <UpdateDay> wraps a calendar cell: a green ring on the cell (the calendar
  already tints winning days green, so no fill), a corner dot with the count
  when 2+, and a tooltip:
  - desktop: opens on hover and on keyboard focus;
  - touch: tapping the cell still selects the day (shows its picks), so the
    tooltip opens from the dot; a second tap or a tap outside closes it;
  - Esc, a click outside, or moving to another day closes it.
  The calendar owns which day's tooltip is open (openKey), so only one shows.
*/

export function useWarRoomUpdates(area, enabled = false) {
  const [byDate, setByDate] = useState(() => new Map());
  useEffect(() => {
    if (!enabled) { setByDate(new Map()); return undefined; }
    let alive = true;
    getChangelog(area).then(entries => {
      if (!alive) return;
      const map = new Map();
      entries.forEach(e => {
        if (typeof e?.changedOn !== 'string') return;
        const key = e.changedOn.slice(0, 10);
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(e);
      });
      setByDate(map);
    });
    return () => { alive = false; };
  }, [area, enabled]);
  return byDate;
}

const TYPE_LABEL = { new: 'New', model: 'Model', logic: 'Logic', prompt: 'Prompt', scoring: 'Scoring' };

// "2026-12-02" → "Dec 2", built from the parts (no Date, no timezone).
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function updateDayLabel(key) {
  const [, m, d] = key.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}`;
}

export function updatesAriaLabel(key, n) {
  return `${updateDayLabel(key)}: ${n} War Room update${n === 1 ? '' : 's'}`;
}

function clip(s, n) {
  if (!s) return '';
  return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s;
}

function Entry({ e, expanded }) {
  const versions = e.versionTo ? `${e.versionFrom ? `${e.versionFrom} ` : ''}→ ${e.versionTo}` : null;
  return (
    <div className="wr-tip-entry">
      <div className="wr-tip-entry-head">
        <span className={`wr-chip wr-chip--${e.changeType}`}>{TYPE_LABEL[e.changeType] || e.changeType}</span>
        <strong className="wr-tip-entry-title">{e.title}</strong>
      </div>
      <p className="wr-tip-summary">{expanded ? e.summary : clip(e.summary, 120)}</p>
      {expanded && (
        <>
          {e.details && <p className="wr-tip-details">{e.details}</p>}
          {versions && <div className="wr-tip-versions">{versions}</div>}
          {e.commit && <div className="wr-tip-commit">Commit {e.commit}</div>}
          {e.slug && (
            <Link className="wr-tip-link" to={`/account/settings#${encodeURIComponent(e.slug)}`}>View in change log</Link>
          )}
        </>
      )}
    </div>
  );
}

// Position the tooltip by the anchor: below it if it fits, else above;
// clamped to the viewport horizontally.
function useTipPosition(anchorRef, tipRef, open, deps) {
  const [pos, setPos] = useState(null);
  useLayoutEffect(() => {
    if (!open) { setPos(null); return undefined; }
    const place = () => {
      const a = anchorRef.current?.getBoundingClientRect();
      const t = tipRef.current;
      if (!a || !t) return;
      const gap = 6, margin = 8;
      const w = t.offsetWidth, h = t.offsetHeight;
      const vw = window.innerWidth, vh = window.innerHeight;
      const below = a.bottom + gap + h <= vh - margin || a.top - gap - h < margin;
      const top = below ? Math.min(a.bottom + gap, vh - margin - h) : a.top - gap - h;
      const left = Math.max(margin, Math.min(a.left + a.width / 2 - w / 2, vw - margin - w));
      setPos({ top: Math.max(margin, top), left });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  return pos;
}

/**
 * One calendar cell with War Room updates. `children` is the cell button
 * itself; pass it className/aria-label via `cellProps(...)` from the caller.
 * openKey / setOpenKey: the calendar's single open tooltip.
 */
export function UpdateDay({ dateKey, entries, openKey, setOpenKey, children }) {
  const wrapRef = useRef(null);
  const tipRef = useRef(null);
  const closeTimer = useRef(null);
  const refocusing = useRef(false); // Esc puts focus back on the dot without reopening
  const [expanded, setExpanded] = useState(false);
  const [pinned, setPinned] = useState(false); // opened by a tap/click: stays until closed
  const open = openKey === dateKey;
  const n = entries.length;

  const cancelClose = () => { clearTimeout(closeTimer.current); };
  const show = useCallback(() => { cancelClose(); setOpenKey(dateKey); }, [dateKey, setOpenKey]);
  const close = useCallback(() => {
    cancelClose();
    setOpenKey(k => (k === dateKey ? null : k));
  }, [dateKey, setOpenKey]);
  const closeSoon = () => {
    if (pinned || expanded) return;
    cancelClose();
    closeTimer.current = setTimeout(close, 140);
  };

  // Reset when closed (moving to another day closes this one).
  useEffect(() => { if (!open) { setExpanded(false); setPinned(false); } }, [open]);
  useEffect(() => () => clearTimeout(closeTimer.current), []);

  // Esc and outside clicks close it.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      close();
      refocusing.current = true;
      wrapRef.current?.querySelector('.wr-dot')?.focus();
      refocusing.current = false;
    };
    const onDown = (e) => {
      if (wrapRef.current?.contains(e.target) || tipRef.current?.contains(e.target)) return;
      close();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open, close]);

  const pos = useTipPosition(wrapRef, tipRef, open, [expanded]);

  const header = `${n > 1 ? `${n} War Room updates` : 'War Room update'} · ${updateDayLabel(dateKey)}`;

  return (
    <div
      ref={wrapRef}
      className="sd-week-wrap"
      // Mouse only: a touch tap fires pointerenter too, and a tap on the cell
      // must keep selecting the day.
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') show(); }}
      onPointerLeave={(e) => { if (e.pointerType === 'mouse') closeSoon(); }}
      // Keyboard focus only (a tap focuses the button without :focus-visible).
      onFocus={(e) => { if (!refocusing.current && e.target.matches?.(':focus-visible')) show(); }}
      onBlur={(e) => {
        const next = e.relatedTarget;
        if (next && (wrapRef.current?.contains(next) || tipRef.current?.contains(next))) return;
        closeSoon();
      }}
    >
      {children}
      <button
        type="button"
        className="wr-dot"
        aria-label={`${updatesAriaLabel(dateKey, n)}: ${open ? 'hide' : 'show'} details`}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          if (open && pinned) { close(); return; }
          setPinned(true);
          show();
        }}
      >
        {n > 1 ? n : ''}
      </button>
      {open && createPortal(
        <div
          ref={tipRef}
          className="wr-tip"
          role="dialog"
          aria-label={header}
          style={pos ? { top: pos.top, left: pos.left } : { top: -9999, left: -9999 }}
          onPointerEnter={cancelClose}
          onPointerLeave={(e) => { if (e.pointerType === 'mouse') closeSoon(); }}
          onPointerDown={() => setPinned(true)}
        >
          <div className="wr-tip-head">{header}</div>
          {entries.map((e, i) => <Entry key={e.id ?? e.slug ?? i} e={e} expanded={expanded} />)}
          <button type="button" className="wr-tip-more" onClick={() => { setPinned(true); setExpanded(x => !x); }}>
            {expanded ? 'Show less' : 'Show more'}
          </button>
        </div>,
        document.body,
      )}
    </div>
  );
}
