export interface GeminiWebSource {
  title: string;
  uri: string;
}

export function webSourcesFromCandidate(candidate: unknown): GeminiWebSource[] {
  const chunks = (
    candidate as {
      groundingMetadata?: { groundingChunks?: unknown };
    } | null
  )?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];
  const seen = new Set<string>();
  const out: GeminiWebSource[] = [];
  for (const chunk of chunks) {
    const web = (chunk as { web?: { uri?: unknown; title?: unknown } } | null)
      ?.web;
    const uri = typeof web?.uri === 'string' ? web.uri : '';
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    out.push({ title: typeof web?.title === 'string' ? web.title : '', uri });
  }
  return out;
}
