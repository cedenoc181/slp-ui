// The model's fair American odds for a win probability (0–1): 0.6 → -150,
// 0.4 → +150. Winter picks show this to non-admins in place of Kalshi's price
// (Kalshi's display terms aren't reviewed; see featureFlags.js).
export default function fairOdds(p) {
  const prob = Number(p);
  if (!Number.isFinite(prob) || prob <= 0 || prob >= 1) return null;
  return prob >= 0.5 ? -Math.round((100 * prob) / (1 - prob)) : Math.round((100 * (1 - prob)) / prob);
}
