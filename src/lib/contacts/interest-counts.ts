/** Ceiling on the contact ids an interest filter feeds into `.in()`,
 *  so the filter never builds an unbounded URL. The list under an
 *  "Enquired for" filter therefore holds at most this many contacts. */
export const INTEREST_CONTACT_CAP = 150;

/** Most listings, and most project names, one contacts_interest_counts
 *  call may ask about. */
export const INTEREST_COUNT_OPTION_CAP = 100;

export interface InterestCountRow {
  kind: string;
  value: string;
  contacts: number;
}

export interface InterestCounts {
  property: Record<string, number>;
  project: Record<string, number>;
}

export function toInterestCounts(
  rows: InterestCountRow[] | null | undefined
): InterestCounts {
  const counts: InterestCounts = { property: {}, project: {} };
  for (const row of rows ?? []) {
    if (row.kind === 'property' || row.kind === 'project') {
      counts[row.kind][row.value] = Number(row.contacts);
    }
  }
  return counts;
}

/** An option's count once the counts have loaded: an option the
 *  aggregate returned no row for has no contacts. Undefined while they
 *  are unknown, when the option shows no number. */
export function interestOptionCount(
  counts: InterestCounts | null | undefined,
  kind: 'property' | 'project',
  value: string
): number | undefined {
  return counts ? (counts[kind][value] ?? 0) : undefined;
}

/** The list a filter opens holds at most INTEREST_CONTACT_CAP contacts,
 *  so a larger count reads as "150+" rather than promising more. */
export function interestCountText(count: number): string {
  return count > INTEREST_CONTACT_CAP
    ? `${INTEREST_CONTACT_CAP}+`
    : String(count);
}

export function interestContactsLabel(count: number): string {
  return `${interestCountText(count)} ${count === 1 ? 'contact' : 'contacts'}`;
}
