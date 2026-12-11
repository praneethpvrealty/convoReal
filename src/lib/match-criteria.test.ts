import { describe, expect, it } from 'vitest';
import {
  MATCH_CRITERIA,
  matchCriteriaParam,
  matchCriteriaSummary,
  narrowedMatchCriteria,
  parseMatchCriteria,
  toggleMatchCriterion,
} from './match-criteria';
import { getMatchingContacts } from './matching';
import type { Contact, Property } from '@/types';

function buyer(id: string, overrides: Partial<Contact>): Contact {
  return {
    id,
    user_id: 'u-1',
    phone: '+919876543210',
    name: id,
    classification: 'Buyer',
    pref_extracted_at: '2026-12-01T00:00:00Z',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

const plot: Property = {
  id: 'p-1',
  account_id: 'a-1',
  user_id: 'u-1',
  title: 'Corner site',
  price: 10000000,
  location: 'HSR Layout, Bangalore',
  sublocality: 'HSR Layout',
  city: 'Bangalore',
  type: 'Residential Plot',
  status: 'Available',
  is_published: true,
  features: [],
  images: [],
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

const fitsAll = buyer('fits-all', {
  pref_property_types: ['Residential Plot'],
  areas_of_interest: ['HSR Layout'],
  min_budget: 8000000,
  max_budget: 12000000,
});
const overBudget = buyer('area-only', {
  pref_property_types: ['Residential Plot'],
  areas_of_interest: ['HSR Layout'],
  min_budget: 2000000,
  max_budget: 4000000,
});
const wrongType = buyer('wrong-type', {
  pref_property_types: ['Commercial Office Space'],
  areas_of_interest: ['HSR Layout'],
  min_budget: 8000000,
  max_budget: 12000000,
});
const noArea = buyer('no-area', {
  pref_property_types: ['Residential Plot'],
  min_budget: 8000000,
  max_budget: 12000000,
});
const pool = [fitsAll, overBudget, wrongType, noArea];

function ids(criteria?: Parameters<typeof getMatchingContacts>[3]) {
  return getMatchingContacts(plot, pool, undefined, criteria)
    .map((r) => r.contact.id)
    .sort();
}

describe('[PRP-086] match criteria selection', () => {
  it('reads a complete, empty or unknown selection as the full ranking', () => {
    expect(narrowedMatchCriteria(null)).toBeNull();
    expect(narrowedMatchCriteria([])).toBeNull();
    expect(narrowedMatchCriteria([...MATCH_CRITERIA])).toBeNull();
    expect(parseMatchCriteria('nonsense')).toBeNull();
    expect(parseMatchCriteria('budget, area,nonsense')).toEqual([
      'area',
      'budget',
    ]);
    expect(matchCriteriaParam(['budget', 'area'])).toBe('area,budget');
    expect(matchCriteriaParam([...MATCH_CRITERIA])).toBeNull();
  });

  it('toggles a criterion and never leaves none selected', () => {
    expect(toggleMatchCriterion([...MATCH_CRITERIA], 'bhk')).toEqual([
      'type',
      'area',
      'budget',
      'size',
    ]);
    expect(toggleMatchCriterion(['area'], 'area')).toEqual(['area']);
    expect(toggleMatchCriterion(['budget'], 'type')).toEqual([
      'type',
      'budget',
    ]);
  });

  it('says what a narrowed selection keeps and ignores', () => {
    expect(matchCriteriaSummary([...MATCH_CRITERIA])).toBeNull();
    expect(matchCriteriaSummary(['area'])).toBe(
      'Must fit Area. Ignoring Type, Budget, Size, BHK.'
    );
  });
});

describe('[PRP-086] the engine ranks on the selected criteria only', () => {
  it('leaves the full ranking untouched when every criterion is selected', () => {
    const full = getMatchingContacts(plot, pool);
    expect(
      getMatchingContacts(plot, pool, undefined, [...MATCH_CRITERIA])
    ).toEqual(full);
    expect(getMatchingContacts(plot, pool, undefined, null)).toEqual(full);
    expect(full.map((r) => r.contact.id).sort()).toEqual([
      'fits-all',
      'no-area',
    ]);
  });

  it('lets in a buyer who only failed an ignored criterion', () => {
    expect(ids(['type', 'area', 'size', 'bhk'])).toEqual([
      'area-only',
      'fits-all',
      'no-area',
    ]);
    expect(ids(['area', 'budget', 'size', 'bhk'])).toContain('wrong-type');
  });

  it('with only Area selected, keeps exactly the buyers whose area fits', () => {
    const results = getMatchingContacts(plot, pool, undefined, ['area']);
    expect(results.map((r) => r.contact.id).sort()).toEqual([
      'area-only',
      'fits-all',
      'wrong-type',
    ]);
    for (const row of results) {
      expect(row.score).toBe(100);
      expect(row.details.budget).toBe('unknown');
      expect(row.details.type).toBe('unknown');
    }
  });

  it('still excludes a mismatch on a criterion that stays selected', () => {
    expect(ids(['area', 'budget'])).toEqual(['fits-all', 'wrong-type']);
  });

  it('rejects a BHK mismatch once the criteria are narrowed and BHK is kept', () => {
    const flat: Property = { ...plot, type: 'Flat/ Apartment', bedrooms: 4 };
    const twoBhk = buyer('two-bhk', {
      pref_property_types: ['Flat/ Apartment'],
      pref_bhk_min: 2,
      pref_bhk_max: 2,
    });
    expect(getMatchingContacts(flat, [twoBhk])).toHaveLength(1);
    expect(
      getMatchingContacts(flat, [twoBhk], undefined, ['type', 'bhk'])
    ).toHaveLength(0);
    expect(
      getMatchingContacts(flat, [twoBhk], undefined, ['type'])
    ).toHaveLength(1);
  });

  it('does not admit a named-project buyer with no fit on a kept criterion', () => {
    const inProject: Property = { ...plot, project: 'Lake Vista' };
    const fan = buyer('project-fan', {
      projects_of_interest: ['Lake Vista'],
    });
    expect(getMatchingContacts(inProject, [fan])).toHaveLength(1);
    expect(
      getMatchingContacts(inProject, [fan], undefined, ['budget'])
    ).toHaveLength(0);
    const [byArea] = getMatchingContacts(inProject, [fan], undefined, ['area']);
    expect(byArea.details.location).toBe('match');
  });

  it('does not read an ROI fit or an any-area brief as an area fit', () => {
    const office: Property = {
      ...plot,
      type: 'Commercial Office Space',
      rental_income: 100000,
      floor_tenancies: [],
    };
    const yieldBuyer = buyer('yield', {
      pref_property_categories: ['commercial'],
      areas_of_interest: ['Devanahalli'],
      min_roi: 5,
    });
    const [full] = getMatchingContacts(office, [yieldBuyer]);
    expect(full.details.location).toBe('unknown');
    expect(full.details.location_waived).toBe(true);
    expect(
      getMatchingContacts(office, [yieldBuyer], undefined, ['area'])
    ).toHaveLength(0);
  });

  it('does not read a no-budget brief as a budget fit', () => {
    const flexible = buyer('flexible', {
      pref_property_categories: ['commercial'],
      areas_of_interest: ['Devanahalli'],
      no_budget: true,
    });
    expect(
      getMatchingContacts(plot, [flexible], undefined, ['budget'])
    ).toHaveLength(0);
  });

  it('never drops a buyer with no type on file when Area is unselected', () => {
    const noType = buyer('no-type', {
      areas_of_interest: ['HSR Layout'],
      min_budget: 8000000,
      max_budget: 12000000,
    });
    const elsewhere = buyer('no-type-elsewhere', {
      areas_of_interest: ['Devanahalli'],
      min_budget: 8000000,
      max_budget: 12000000,
    });
    expect(
      getMatchingContacts(plot, [noType, elsewhere]).map((r) => r.contact.id)
    ).toEqual(['no-type']);
    expect(
      getMatchingContacts(plot, [noType, elsewhere], undefined, [
        'type',
        'budget',
        'size',
        'bhk',
      ])
        .map((r) => r.contact.id)
        .sort()
    ).toEqual(['no-type', 'no-type-elsewhere']);
  });
});
