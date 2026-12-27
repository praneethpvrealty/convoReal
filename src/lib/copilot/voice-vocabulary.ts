import type { SupabaseClient } from '@supabase/supabase-js';

export const VOICE_VOCABULARY_MAX_NAMES = 140;
export const VOICE_VOCABULARY_MAX_CHARS = 4000;
const MAX_NAME_CHARS = 120;
const LISTINGS_READ = 60;
const PEOPLE_READ = 40;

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

/** Projects, areas, people and listings the member may say, newest first. */
export async function loadVoiceVocabulary(ctx: {
  supabase: SupabaseClient;
  accountId: string;
}): Promise<string[]> {
  try {
    const people = (classification?: string) => {
      const scoped = ctx.supabase
        .from('contacts')
        .select('name, second_name')
        .eq('account_id', ctx.accountId)
        .is('merged_into_id', null);
      return (
        classification ? scoped.eq('classification', classification) : scoped
      )
        .order('updated_at', { ascending: false })
        .limit(PEOPLE_READ);
    };
    const [projects, listings, agents, recent] = await Promise.all([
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
      people('Agent'),
      people(),
    ]);
    const named = (projects.data ?? []) as Array<{ name: string | null }>;
    const rows = (listings.data ?? []) as Array<{
      title: string | null;
      project: string | null;
      sublocality: string | null;
      location: string | null;
    }>;
    const persons = [...(agents.data ?? []), ...(recent.data ?? [])] as Array<{
      name: string | null;
      second_name: string | null;
    }>;
    return buildVoiceVocabulary([
      ...named.map((row) => row.name),
      ...rows.map((row) => row.project),
      ...rows.map((row) => row.sublocality ?? row.location),
      ...persons.map((row) =>
        [row.name, row.second_name].filter(Boolean).join(' ')
      ),
      ...rows.map((row) => row.title),
    ]);
  } catch {
    return [];
  }
}
