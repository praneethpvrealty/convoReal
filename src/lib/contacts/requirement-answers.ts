import type { ExtractedPreferences } from '@/lib/ai/preference-types';
import { ASSISTANT_NOTE_PREFIX } from '@/lib/showcase/assistant-note';
import { isRentOnlyIntent } from '@/lib/whatsapp/budget-band';

export const SAVED_BRIEF_COLUMNS =
  'requirements, min_budget, max_budget, pref_budget_min, pref_budget_max, pref_bhk_min, pref_bhk_max, pref_floor_min, pref_floor_max, pref_excluded_areas, pref_listing_types';

type Bound = number | string | null | undefined;
type Range = { min: number | null; max: number | null };

export interface SavedBrief {
  requirements?: string | null;
  min_budget?: Bound;
  max_budget?: Bound;
  pref_budget_min?: Bound;
  pref_budget_max?: Bound;
  pref_bhk_min?: Bound;
  pref_bhk_max?: Bound;
  pref_floor_min?: Bound;
  pref_floor_max?: Bound;
  pref_excluded_areas?: string[] | null;
  pref_listing_types?: string[] | null;
}

const NO_RANGE: Range = { min: null, max: null };

function range(min: Bound, max: Bound): Range {
  const read = (value: Bound) => (value == null ? null : Number(value));
  return { min: read(min), max: read(max) };
}

const hasBound = ({ min, max }: Range) => min !== null || max !== null;

/** A blank end keeps the saved one, unless it contradicts the end given. */
export function keepSavedRange(saved: Range, given: Range): Range {
  if (!hasBound(given)) return saved;
  const min = given.min ?? saved.min;
  const max = given.max ?? saved.max;
  return min !== null && max !== null && min > max ? given : { min, max };
}

export function answered<T extends Record<string, unknown>>(
  fields: T
): Partial<T> {
  return Object.fromEntries(
    Object.entries(fields).filter(
      ([, value]) =>
        value != null &&
        value !== false &&
        !(typeof value === 'string' && !value.trim()) &&
        !(Array.isArray(value) && value.length === 0)
    )
  ) as Partial<T>;
}

/** Rent is a monthly figure, so a saved budget does not carry across. */
function budgetScaleChanged(
  saved: SavedBrief,
  listingTypes: string[]
): boolean {
  return (
    listingTypes.length > 0 &&
    isRentOnlyIntent(listingTypes) !==
      isRentOnlyIntent(saved.pref_listing_types)
  );
}

function budgetColumns(
  saved: SavedBrief,
  given: Range,
  listingTypes: string[]
) {
  const changed = budgetScaleChanged(saved, listingTypes);
  if (!changed && !hasBound(given)) return {};
  const explicit = keepSavedRange(
    changed ? NO_RANGE : range(saved.min_budget, saved.max_budget),
    given
  );
  const learned = keepSavedRange(
    changed ? NO_RANGE : range(saved.pref_budget_min, saved.pref_budget_max),
    given
  );
  return {
    min_budget: explicit.min,
    max_budget: explicit.max,
    pref_budget_min: learned.min,
    pref_budget_max: learned.max,
  };
}

export function requirementAnswersUpdate(
  saved: SavedBrief,
  form: {
    budget: Range;
    listingTypes: string[];
    areas: string[];
    categories: string[];
    minRoi: number | null;
    notes: string | null;
  }
): Record<string, unknown> {
  const generatedNote =
    form.notes?.startsWith(ASSISTANT_NOTE_PREFIX) && saved.requirements?.trim();
  return {
    ...answered({
      areas_of_interest: form.areas,
      property_interests: form.categories,
      min_roi: form.minRoi,
      requirements: generatedNote ? null : form.notes,
      pref_listing_types: form.listingTypes,
    }),
    ...budgetColumns(saved, form.budget, form.listingTypes),
  };
}

export function learnedPreferencesUpdate(
  saved: SavedBrief,
  prefs: ExtractedPreferences,
  form: { budget: Range; areas: string[] }
): Record<string, unknown> {
  const wantedAreas = new Set(
    [...form.areas, ...prefs.areas].map((area) => area.trim().toLowerCase())
  );
  const bhk = keepSavedRange(
    range(saved.pref_bhk_min, saved.pref_bhk_max),
    range(prefs.bhk_min, prefs.bhk_max)
  );
  const floor = keepSavedRange(
    range(saved.pref_floor_min, saved.pref_floor_max),
    range(prefs.floor_min, prefs.floor_max)
  );
  const statesType =
    prefs.property_types.length > 0 || prefs.property_categories.length > 0;
  return {
    ...answered({
      pref_areas: prefs.areas,
      pref_projects: prefs.projects,
      pref_suggested_tags: prefs.suggested_tags,
      pref_min_roi: prefs.min_roi,
      pref_requires_tenanted: prefs.requires_tenanted,
      pref_facing: prefs.facing,
      pref_towers: prefs.towers,
      pref_listing_types: prefs.listing_types,
    }),
    ...(statesType
      ? {
          pref_property_types: prefs.property_types,
          pref_property_categories: prefs.property_categories,
        }
      : {}),
    ...budgetColumns(
      saved,
      hasBound(form.budget)
        ? form.budget
        : range(prefs.budget_min, prefs.budget_max),
      prefs.listing_types
    ),
    pref_bhk_min: bhk.min,
    pref_bhk_max: bhk.max,
    pref_floor_min: floor.min,
    pref_floor_max: floor.max,
    pref_excluded_areas:
      prefs.excluded_areas.length > 0
        ? prefs.excluded_areas
        : (saved.pref_excluded_areas ?? []).filter(
            (area) => !wantedAreas.has(area.trim().toLowerCase())
          ),
  };
}
