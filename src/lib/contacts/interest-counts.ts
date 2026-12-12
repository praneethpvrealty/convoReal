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

export interface InterestCountRequest {
  propertyIds: string[];
  projects: string[];
}

/** The options one call asks about: the first
 *  INTEREST_COUNT_OPTION_CAP of each kind. */
export function interestCountRequest(
  propertyIds: string[],
  projects: string[]
): InterestCountRequest {
  return {
    propertyIds: propertyIds.slice(0, INTEREST_COUNT_OPTION_CAP),
    projects: projects.slice(0, INTEREST_COUNT_OPTION_CAP),
  };
}

/** Every option asked about gets a count: zero when the aggregate
 *  returned no row for it. An option that was not asked about gets
 *  none, so it is never shown as having no contacts. */
export function toInterestCounts(
  rows: InterestCountRow[] | null | undefined,
  asked: InterestCountRequest
): InterestCounts {
  const counts: InterestCounts = {
    property: Object.fromEntries(asked.propertyIds.map((id) => [id, 0])),
    project: Object.fromEntries(asked.projects.map((name) => [name, 0])),
  };
  for (const row of rows ?? []) {
    if (
      (row.kind === 'property' || row.kind === 'project') &&
      Object.hasOwn(counts[row.kind], row.value)
    ) {
      counts[row.kind][row.value] = Number(row.contacts);
    }
  }
  return counts;
}

/** An option's count once the counts have loaded. Undefined while they
 *  are unknown or for an option the call did not ask about, when the
 *  option shows no number. */
export function interestOptionCount(
  counts: InterestCounts | null | undefined,
  kind: 'property' | 'project',
  value: string
): number | undefined {
  if (!counts || !Object.hasOwn(counts[kind], value)) return undefined;
  return counts[kind][value];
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
