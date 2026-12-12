/** Most contacts a narrowed list is tallied over. Past it the tabs
 *  fall back to the open tab's own count, so the read stays bounded
 *  however large the account grows. */
export const NARROWED_TALLY_CAP = 500;

/** The number an active "Enquired for" chip carries: every unarchived
 *  contact of the narrowed list. A contact's status is active or
 *  pending_review, so those two tabs partition them. Undefined while
 *  the tally is unknown, when the chip shows its label alone. */
export function narrowedLiveTotal(
  counts: { active: number; pendingReview: number } | null | undefined
): number | undefined {
  return counts ? counts.active + counts.pendingReview : undefined;
}
