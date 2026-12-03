import '../styles/predictions-page-styling/scout-desk.css';
import '../styles/predictions-page-styling/trust-ledger.css';

// The premium upsell card shown where a premium-only endpoint answers 403
// (Trust Ledger, Pitcher Prop Trends).
export default function PremiumLocked({ title, sub, onUpgrade }) {
  return (
    <div className="tl-locked">
      <span className="tl-locked-icon">🔒</span>
      <h3 className="tl-locked-title">{title}</h3>
      {sub && <p className="tl-locked-sub">{sub}</p>}
      <button type="button" className="sd-btn primary tl-locked-btn" onClick={onUpgrade}>
        Upgrade to Premium
      </button>
    </div>
  );
}
