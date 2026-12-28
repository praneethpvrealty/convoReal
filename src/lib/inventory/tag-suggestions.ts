export interface PropertyTagSuggestion {
  tag: string;
  uses: number;
}

/**
 * One suggestion per tag whatever its capitals, shown in its most-used
 * spelling with the uses of every spelling added up.
 */
export function mergeTagSpellings(
  rows: PropertyTagSuggestion[]
): PropertyTagSuggestion[] {
  const merged = new Map<string, PropertyTagSuggestion & { top: number }>();
  for (const row of rows) {
    const tag = row.tag.trim();
    if (!tag) continue;
    const key = tag.toLowerCase();
    const seen = merged.get(key);
    if (!seen) {
      merged.set(key, { tag, uses: row.uses, top: row.uses });
      continue;
    }
    seen.uses += row.uses;
    if (row.uses > seen.top) {
      seen.tag = tag;
      seen.top = row.uses;
    }
  }
  return [...merged.values()]
    .sort((a, b) => b.uses - a.uses)
    .map(({ tag, uses }) => ({ tag, uses }));
}
