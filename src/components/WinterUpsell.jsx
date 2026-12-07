import { Link } from 'react-router-dom';
import '../styles/winter-upsell.css';

/*
  Winter leagues (LIDOM, LVBP, LMP, LBPRC) are free for any signed-in user;
  MLB stays premium. Every winter response (CBPC War Room board, Trust Ledger,
  Scout AI reports) carries:
    upsell:     null for premium users, else { product, message, features[] }
    marketNote: one line saying winter Kalshi markets are thin

  WinterUpsell is a small, non-blocking card shown next to the winter content,
  never in front of it. MarketNote is muted text placed near any Kalshi price,
  odds or edge on a winter page.
*/

export function WinterUpsell({ upsell, className = '' }) {
  if (!upsell) return null;
  const features = Array.isArray(upsell.features) ? upsell.features.filter(Boolean) : [];
  return (
    <aside className={`winter-upsell ${className}`.trim()} aria-label={`${upsell.product || 'MLB Premium'} upgrade`}>
      <div className="winter-upsell__body">
        <span className="winter-upsell__eyebrow">
          <span className="tier-tag tier-tag--free">Free</span> Winter leagues are on us
        </span>
        {upsell.message && <p className="winter-upsell__msg">{upsell.message}</p>}
        {features.length > 0 && (
          <ul className="winter-upsell__features">
            {features.map((f, i) => <li key={i}>{f}</li>)}
          </ul>
        )}
      </div>
      <Link to="/upgrade" className="winter-upsell__cta">Upgrade to {upsell.product || 'MLB Premium'}</Link>
    </aside>
  );
}

export function MarketNote({ note, className = '' }) {
  if (!note) return null;
  return <p className={`winter-market-note ${className}`.trim()}>{note}</p>;
}

// "Free" / "Premium" chip for league switchers and nav.
export function TierTag({ tier }) {
  if (!tier) return null;
  const free = tier === 'free';
  return <span className={`tier-tag tier-tag--${free ? 'free' : 'premium'}`}>{free ? 'Free' : 'Premium'}</span>;
}

export default WinterUpsell;
