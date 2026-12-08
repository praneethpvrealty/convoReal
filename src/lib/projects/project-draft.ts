import type { ProjectReraRegistration, Property } from '@/types';

export interface ProjectDraft {
  name: string;
  builder: string;
  sublocality: string;
  city: string;
  possession_date: string;
  total_units: string;
  total_floors: string;
  towers: string;
  total_land_acres: string;
  rera_registrations: ProjectReraRegistration[];
  clubhouse: string;
  description: string;
  amenities: string[];
  highlights: string[];
  detail_sources: string[];
}

export const BLANK_PROJECT_DRAFT: ProjectDraft = {
  name: '',
  builder: '',
  sublocality: '',
  city: '',
  possession_date: '',
  total_units: '',
  total_floors: '',
  towers: '',
  total_land_acres: '',
  rera_registrations: [],
  clubhouse: '',
  description: '',
  amenities: [],
  highlights: [],
  detail_sources: [],
};

export interface ProjectResearch {
  builder: string;
  possession_date: string;
  total_units: number | null;
  total_floors: number | null;
  towers: number | null;
  total_land_acres: number | null;
  rera_number: string;
  rera_registrations: ProjectReraRegistration[];
  clubhouse: string;
  description: string;
  amenities: string[];
  highlights: string[];
  sources: string[];
}

export interface ProjectDraftPayload {
  name: string;
  builder: string | null;
  sublocality: string | null;
  city: string | null;
  possession_date: string | null;
  total_units: number | null;
  total_floors: number | null;
  towers: number | null;
  total_land_acres: number | null;
  rera_number: string | null;
  rera_registrations: ProjectReraRegistration[];
  clubhouse: string | null;
  description: string | null;
  amenities: string[];
  highlights: string[];
  detail_sources: string[];
}

export const MAX_PROJECT_LIST = 200;
export const MAX_PROJECT_LIST_ENTRY = 200;
export const MAX_PROJECT_NAME = 200;
export const MAX_PROJECT_RERA = 20;
const MAX_INTEGER = 2147483647;
export const MAX_PROJECT_DESCRIPTION = 20000;
const MAX_SOURCES = 8;

function text(value: unknown, max = 200): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function positive(value: unknown): number | null {
  const n =
    typeof value === 'string' ? Number(value.replace(/[,\s]/g, '')) : value;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;
}

function whole(value: unknown): number | null {
  const n = positive(value);
  return n === null ? null : Math.round(n);
}

export function cleanList(value: unknown, max = MAX_PROJECT_LIST): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    const entry = text(item, MAX_PROJECT_LIST_ENTRY);
    const key = entry.toLowerCase();
    if (!entry || seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
    if (out.length === max) break;
  }
  return out;
}

export function cleanReraRegistrations(
  value: unknown,
  fallbackNumber?: unknown
): ProjectReraRegistration[] {
  const rows = Array.isArray(value) ? value : [];
  const seen = new Set<string>();
  const out: ProjectReraRegistration[] = [];
  for (const row of rows) {
    const r =
      row && typeof row === 'object' ? (row as Record<string, unknown>) : {};
    const number = text(typeof row === 'string' ? row : r.number, 80);
    const key = number.toLowerCase();
    if (!number || seen.has(key)) continue;
    seen.add(key);
    out.push({ number, covers: text(r.covers, 80) });
    if (out.length === MAX_PROJECT_RERA) break;
  }
  if (out.length === 0) {
    const number = text(fallbackNumber, 80);
    if (number) out.push({ number, covers: '' });
  }
  return out;
}

export function withPrimaryReraNumber(
  current: unknown,
  value: unknown
): ProjectReraRegistration[] {
  const number = text(value, 80);
  if (!number) return [];
  const list = cleanReraRegistrations(current);
  const at = list.findIndex(
    (row) => row.number.toLowerCase() === number.toLowerCase()
  );
  if (at >= 0) {
    return [list[at], ...list.filter((_, index) => index !== at)];
  }
  if (list.length === 0) return [{ number, covers: '' }];
  return [{ ...list[0], number }, ...list.slice(1)];
}

export function withReraSuggestion(
  list: readonly ProjectReraRegistration[],
  found: ProjectReraRegistration
): ProjectReraRegistration[] | null {
  const blank = list.findIndex(
    (row) => !row.number.trim() && !row.covers.trim()
  );
  if (blank >= 0) {
    return list.map((row, index) => (index === blank ? { ...found } : row));
  }
  if (list.length >= MAX_PROJECT_RERA) return null;
  return [...list, { ...found }];
}

export function projectReraRegistrations(project: {
  rera_number?: string | null;
  rera_registrations?: ProjectReraRegistration[] | null;
}): ProjectReraRegistration[] {
  return cleanReraRegistrations(
    project.rera_registrations,
    project.rera_number
  );
}

export function newReraSuggestions(
  draft: ProjectDraft,
  research: ProjectResearch
): ProjectReraRegistration[] {
  const held = new Set(
    cleanReraRegistrations(draft.rera_registrations).map((r) =>
      r.number.toLowerCase()
    )
  );
  return research.rera_registrations.filter(
    (r) => !held.has(r.number.toLowerCase())
  );
}

export function splitLines(value: string, max = MAX_PROJECT_LIST): string[] {
  return cleanList(value.split('\n'), max);
}

function isoDate(value: unknown): string {
  const raw = text(value, 20);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const parsed = new Date(`${raw}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) &&
      parsed.toISOString().slice(0, 10) === raw
      ? raw
      : '';
  }
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) return `${raw}-01`;
  return '';
}

function sourceNames(value: unknown): string[] {
  return cleanList(value, MAX_SOURCES);
}

export function projectDraftFromListing(
  property: Pick<Property, 'project' | 'sublocality' | 'city'>
): ProjectDraft {
  return {
    ...BLANK_PROJECT_DRAFT,
    name: text(property.project),
    sublocality: text(property.sublocality),
    city: text(property.city),
  };
}

export function toProjectResearch(
  raw: unknown,
  sources: string[] = []
): ProjectResearch | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const research: ProjectResearch = {
    builder: text(r.builder),
    possession_date: isoDate(r.possession_date),
    total_units: whole(r.total_units),
    total_floors: whole(r.total_floors),
    towers: whole(r.towers),
    total_land_acres: positive(r.total_land_acres),
    rera_number: text(r.rera_number, 80),
    rera_registrations: cleanReraRegistrations(
      r.rera_registrations,
      r.rera_number
    ),
    clubhouse: text(r.clubhouse, 400),
    description: text(r.description, 1200),
    amenities: cleanList(r.amenities),
    highlights: cleanList(r.highlights, 10),
    sources: sourceNames(sources),
  };
  research.rera_number = research.rera_registrations[0]?.number ?? '';
  const found =
    research.builder ||
    research.possession_date ||
    research.total_units ||
    research.total_floors ||
    research.towers ||
    research.total_land_acres ||
    research.rera_number ||
    research.clubhouse ||
    research.description ||
    research.amenities.length ||
    research.highlights.length;
  return found ? research : null;
}

export function parseProjectResearch(
  reply: string,
  sources: string[] = []
): ProjectResearch | null {
  const start = reply.indexOf('{');
  const end = reply.lastIndexOf('}');
  if (start < 0 || end <= start) {
    throw new Error('The project lookup reply held no JSON object.');
  }
  return toProjectResearch(JSON.parse(reply.slice(start, end + 1)), sources);
}

const RESEARCH_TEXT_FIELDS = [
  ['builder', 'Builder'],
  ['possession_date', 'Possession'],
  ['clubhouse', 'Clubhouse'],
  ['description', 'Description'],
] as const;

const RESEARCH_NUMBER_FIELDS = [
  ['total_units', 'Total units'],
  ['total_floors', 'Floors'],
  ['towers', 'Towers'],
  ['total_land_acres', 'Land area'],
] as const;

export function applyProjectResearch(
  draft: ProjectDraft,
  research: ProjectResearch
): { draft: ProjectDraft; filled: string[] } {
  const next: ProjectDraft = { ...draft };
  const filled: string[] = [];
  for (const [key, label] of RESEARCH_TEXT_FIELDS) {
    if (!draft[key].trim() && research[key]) {
      next[key] = research[key];
      filled.push(label);
    }
  }
  for (const [key, label] of RESEARCH_NUMBER_FIELDS) {
    const value = research[key];
    if (!draft[key].trim() && value !== null) {
      next[key] = String(value);
      filled.push(label);
    }
  }
  const amenities = cleanList([...draft.amenities, ...research.amenities]);
  if (amenities.length > draft.amenities.length) filled.push('Amenities');
  next.amenities = amenities;
  const highlights = cleanList(
    [...draft.highlights, ...research.highlights],
    10
  );
  if (highlights.length > draft.highlights.length) filled.push('Highlights');
  next.highlights = highlights;
  if (filled.length > 0) {
    next.detail_sources = sourceNames([
      ...draft.detail_sources,
      ...research.sources,
    ]);
  }
  return { draft: next, filled };
}

export function projectDraftPayload(
  draft: ProjectDraft
): { payload: ProjectDraftPayload } | { error: string } {
  const name = text(draft.name, MAX_PROJECT_NAME);
  if (!name) return { error: 'A project needs a name.' };
  for (const [key, label] of RESEARCH_NUMBER_FIELDS) {
    const typed = Number(draft[key].replace(/[,\s]/g, ''));
    if (!Number.isFinite(typed) || typed < 0) {
      return { error: `${label} must be a number.` };
    }
    if (key !== 'total_land_acres' && typed > MAX_INTEGER) {
      return { error: `${label} is too large.` };
    }
  }
  const possession = draft.possession_date.trim();
  if (possession && !isoDate(possession)) {
    return { error: 'Possession date must be a valid date.' };
  }
  const registrations = cleanReraRegistrations(draft.rera_registrations);
  return {
    payload: {
      name,
      builder: text(draft.builder) || null,
      sublocality: text(draft.sublocality) || null,
      city: text(draft.city) || null,
      possession_date: isoDate(possession) || null,
      total_units: whole(draft.total_units),
      total_floors: whole(draft.total_floors),
      towers: whole(draft.towers),
      total_land_acres: positive(draft.total_land_acres),
      rera_number: registrations[0]?.number ?? null,
      rera_registrations: registrations,
      clubhouse: text(draft.clubhouse, 400) || null,
      description: text(draft.description, MAX_PROJECT_DESCRIPTION) || null,
      amenities: cleanList(draft.amenities),
      highlights: cleanList(draft.highlights, 10),
      detail_sources: sourceNames(draft.detail_sources),
    },
  };
}

export function toProjectDraft(value: unknown): ProjectDraft {
  const r =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const field = (key: keyof ProjectDraft, max = 200) => {
    const v = r[key];
    return typeof v === 'number' ? String(v) : text(v, max);
  };
  return {
    name: field('name', MAX_PROJECT_NAME),
    builder: field('builder'),
    sublocality: field('sublocality'),
    city: field('city'),
    possession_date: field('possession_date', 20),
    total_units: field('total_units', 20),
    total_floors: field('total_floors', 20),
    towers: field('towers', 20),
    total_land_acres: field('total_land_acres', 20),
    rera_registrations: cleanReraRegistrations(
      r.rera_registrations,
      r.rera_number
    ),
    clubhouse: field('clubhouse', 400),
    description: field('description', MAX_PROJECT_DESCRIPTION),
    amenities: cleanList(r.amenities),
    highlights: cleanList(r.highlights, 10),
    detail_sources: sourceNames(r.detail_sources),
  };
}

export function changedProjectFields(
  before: ProjectDraft,
  after: ProjectDraft
): Partial<ProjectDraft> {
  const changed: Partial<ProjectDraft> = {};
  for (const key of Object.keys(
    BLANK_PROJECT_DRAFT
  ) as (keyof ProjectDraft)[]) {
    const was = before[key];
    const now = after[key];
    const same =
      typeof was === 'string' && typeof now === 'string'
        ? was.trim() === now.trim()
        : key === 'rera_registrations'
          ? JSON.stringify(cleanReraRegistrations(was)) ===
            JSON.stringify(cleanReraRegistrations(now))
          : JSON.stringify(was) === JSON.stringify(now);
    if (!same) Object.assign(changed, { [key]: now });
  }
  return changed;
}
