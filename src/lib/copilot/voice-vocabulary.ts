import type { SupabaseClient } from '@supabase/supabase-js';

export const VOICE_VOCABULARY_MAX_NAMES = 60;
export const VOICE_VOCABULARY_MAX_CHARS = 2400;
const MAX_NAME_CHARS = 120;
const LISTINGS_READ = 60;

export function buildVoiceVocabulary(
  values: Array<string | null | undefined>
): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  let used = 0;
  for (const raw of values) {
    const name = (raw ?? '')
      .replace(/[\s|"“”]+/g, ' ')
      .trim()
      .slice(0, MAX_NAME_CHARS);
    const key = name.toLowerCase();
    if (name.length < 3 || seen.has(key)) continue;
    if (
      names.length >= VOICE_VOCABULARY_MAX_NAMES ||
      used + name.length > VOICE_VOCABULARY_MAX_CHARS
    ) {
      break;
    }
    seen.add(key);
    names.push(name);
    used += name.length;
  }
  return names;
}

/** Project, area and listing names the member may say, newest listings first. */
export async function loadVoiceVocabulary(ctx: {
  supabase: SupabaseClient;
  accountId: string;
}): Promise<string[]> {
  try {
    const [projects, listings] = await Promise.all([
      ctx.supabase
        .from('projects')
        .select('name')
        .eq('account_id', ctx.accountId)
        .order('updated_at', { ascending: false })
        .limit(LISTINGS_READ),
      ctx.supabase
        .from('properties')
        .select('title, project, sublocality, location')
        .eq('account_id', ctx.accountId)
        .order('updated_at', { ascending: false })
        .limit(LISTINGS_READ),
    ]);
    const named = (projects.data ?? []) as Array<{ name: string | null }>;
    const rows = (listings.data ?? []) as Array<{
      title: string | null;
      project: string | null;
      sublocality: string | null;
      location: string | null;
    }>;
    return buildVoiceVocabulary([
      ...named.map((row) => row.name),
      ...rows.map((row) => row.project),
      ...rows.map((row) => row.sublocality ?? row.location),
      ...rows.map((row) => row.title),
    ]);
  } catch {
    return [];
  }
}
