import { generateText } from '@/lib/ai/gemini';
import { parseProjectResearch, type ProjectResearch } from './project-draft';

export interface ProjectResearchQuery {
  name: string;
  sublocality?: string;
  city?: string;
}

const RESEARCH_SYSTEM =
  'You research Indian real estate projects with Google Search and report only what the search results state. Reply with one JSON object and nothing else. Leave a field empty ("" , null or []) whenever the results do not state it; never estimate, infer or invent a value, and never invent a RERA registration number.';

export function buildProjectResearchPrompt(
  query: ProjectResearchQuery
): string {
  const where = [query.sublocality, query.city].filter(Boolean).join(', ');
  return `Search the web for the real estate project "${query.name}"${where ? ` in ${where}` : ''} and report its published details.

Return a JSON object with exactly these keys:
- builder: developer name
- possession_date: possession or completion date as YYYY-MM-DD or YYYY-MM
- total_units: total number of homes or plots in the whole project
- total_floors: floors in the tallest tower
- towers: number of towers or blocks
- total_land_acres: total land area of the project in acres
- rera_registrations: every RERA registration the project holds, one per phase or block, as a list of {"number": the registration number exactly as published, "covers": the phase, block or towers it covers, or ""}
- clubhouse: one sentence on the clubhouse (size and what it holds)
- amenities: list of amenities, each a short phrase
- highlights: up to 8 short selling points (location, open space, connectivity)
- description: two or three plain sentences describing the project

Use "" for unknown text, null for unknown numbers and [] for unknown lists. If you cannot find this project, return {}.`;
}

export async function researchProject(
  query: ProjectResearchQuery
): Promise<ProjectResearch | null> {
  let sources: string[] = [];
  const reply = await generateText(
    buildProjectResearchPrompt(query),
    RESEARCH_SYSTEM,
    {
      feature: 'project_research',
      webSearch: true,
      onSources: (found) => {
        sources = found.map((source) => source.title).filter(Boolean);
      },
    }
  );
  return parseProjectResearch(reply, sources);
}
