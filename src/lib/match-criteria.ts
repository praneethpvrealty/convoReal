export const MATCH_CRITERIA = [
  'type',
  'area',
  'budget',
  'size',
  'bhk',
] as const;

export type MatchCriterion = (typeof MATCH_CRITERIA)[number];

export const MATCH_CRITERION_LABELS: Record<MatchCriterion, string> = {
  type: 'Type',
  area: 'Area',
  budget: 'Budget',
  size: 'Size',
  bhk: 'BHK',
};

export const MATCH_CRITERION_WEIGHTS: Record<MatchCriterion, number> = {
  type: 45,
  area: 30,
  budget: 20,
  size: 15,
  bhk: 10,
};

export function narrowedMatchCriteria(
  criteria: readonly string[] | null | undefined
): MatchCriterion[] | null {
  if (!criteria) return null;
  const picked = MATCH_CRITERIA.filter((c) => criteria.includes(c));
  if (picked.length === 0 || picked.length === MATCH_CRITERIA.length)
    return null;
  return picked;
}

export function parseMatchCriteria(
  param: string | null | undefined
): MatchCriterion[] | null {
  if (!param) return null;
  return narrowedMatchCriteria(param.split(',').map((part) => part.trim()));
}

export function matchCriteriaParam(
  criteria: readonly string[] | null | undefined
): string | null {
  return narrowedMatchCriteria(criteria)?.join(',') ?? null;
}

export function toggleMatchCriterion(
  current: readonly MatchCriterion[],
  criterion: MatchCriterion
): MatchCriterion[] {
  const next = current.includes(criterion)
    ? current.filter((c) => c !== criterion)
    : [...current, criterion];
  if (next.length === 0) return [...current];
  return MATCH_CRITERIA.filter((c) => next.includes(c));
}

export function matchCriteriaSummary(
  criteria: readonly string[] | null | undefined
): string | null {
  const narrowed = narrowedMatchCriteria(criteria);
  if (!narrowed) return null;
  const names = narrowed.map((c) => MATCH_CRITERION_LABELS[c]);
  const ignored = MATCH_CRITERIA.filter((c) => !narrowed.includes(c)).map(
    (c) => MATCH_CRITERION_LABELS[c]
  );
  return `Must fit ${names.join(', ')}. Ignoring ${ignored.join(', ')}.`;
}
