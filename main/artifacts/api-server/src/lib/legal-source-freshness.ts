// Operational review cadence for the pilot. A recent review alone does not establish legal currency.
export const LEGAL_SOURCE_REVIEW_DAYS = 90;
const reviewWindowMs = LEGAL_SOURCE_REVIEW_DAYS * 24 * 60 * 60 * 1000;

export function legalSourceReviewCutoff(now = new Date()): Date {
  return new Date(now.getTime() - reviewWindowMs);
}

export function legalSourceNeedsReview(reviewedAt: Date | null, now = new Date()): boolean {
  return !reviewedAt || reviewedAt <= legalSourceReviewCutoff(now) || reviewedAt > now;
}
