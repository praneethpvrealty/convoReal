/**
 * The Contacts "Enquired for" filter as a multi-select: any number of
 * listings and projects, listing everyone who enquired about any of
 * them (contacts_listable_interested_any). Shared by the web page and
 * the mobile tab through @shared, so both bound and read a selection
 * the same way.
 */

/** Most listings, and most projects, one selection may hold. The SQL
 *  function refuses past 100 of each; the pickers stop well before. */
export const INTEREST_SELECTION_CAP = 20;

export interface InterestSelection {
  propertyIds: string[];
  projects: string[];
}

export function interestSelectionSize(selection: InterestSelection): number {
  return selection.propertyIds.length + selection.projects.length;
}

export const EMPTY_INTEREST_SELECTION: InterestSelection = {
  propertyIds: [],
  projects: [],
};

/** Adds the option when it is not chosen and removes it when it is. A
 *  selection already at the cap gains nothing. */
export function toggleInterest(
  selection: InterestSelection,
  kind: 'property' | 'project',
  value: string
): InterestSelection {
  const key = kind === 'property' ? 'propertyIds' : 'projects';
  const values = selection[key];
  if (values.includes(value)) {
    return { ...selection, [key]: values.filter((v) => v !== value) };
  }
  if (interestSelectionSize(selection) >= INTEREST_SELECTION_CAP) {
    return selection;
  }
  return { ...selection, [key]: [...values, value] };
}

/** Rows are labelled with the listing they matched unless the
 *  selection is one listing alone, where every row matched it. */
export function labelsMatchedListing(selection: InterestSelection): boolean {
  return !(
    selection.propertyIds.length === 1 && selection.projects.length === 0
  );
}

export function interestListArgs(selection: InterestSelection): {
  p_property_ids: string[];
  p_projects: string[];
} {
  return {
    p_property_ids: selection.propertyIds.slice(0, INTEREST_SELECTION_CAP),
    p_projects: selection.projects.slice(0, INTEREST_SELECTION_CAP),
  };
}
