import { describe, expect, it } from 'vitest';

import type { Project, ProjectUnitStats } from '@shared/types';
import {
  projectAvailabilityLine,
  projectPriceHeadline,
  projectSoldPercent,
  unitDetailParts,
  unitLabel,
} from '@shared/lib/inventory/project-pricing';

import {
  filterProjects,
  listingsHeading,
  projectFacts,
  projectLinkMessage,
  projectMenuLabel,
  projectWhere,
  withProjectStats,
} from './project-list';

function project(over: Partial<Project> = {}): Project {
  return {
    id: 'proj-1',
    account_id: 'acc-1',
    name: 'Sattva Exotic',
    slug: 'sattva-exotic',
    builder: 'Sattva',
    sublocality: 'Sarjapur',
    city: 'Bengaluru',
    is_published: true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...over,
  };
}

const STATS: ProjectUnitStats = {
  project_id: 'proj-1',
  units: 12,
  available: 9,
  sold_or_contract: 3,
  min_price: 18500000,
  max_price: 32000000,
  min_rate_per_sqft: 8200,
  max_rate_per_sqft: 11400,
  min_bedrooms: 2,
  max_bedrooms: 4,
};

describe('[PRP-075] the mobile Projects list', () => {
  it('reads a project card through the web pricing rules', () => {
    const [row] = withProjectStats([project()], [STATS]);
    expect(projectPriceHeadline(row.stats)).toBe('From ₹1.85 Cr');
    expect(projectAvailabilityLine(row.stats)).toBe('3 of 12 units sold');
    expect(projectSoldPercent(row.stats)).toBe(25);
  });

  it('gives a project with no units empty stats rather than none', () => {
    const [row] = withProjectStats([project({ id: 'proj-2' })], [STATS]);
    expect(row.stats.units).toBe(0);
    expect(row.stats.project_id).toBe('proj-2');
    expect(projectAvailabilityLine(row.stats)).toBe('No units added yet');
    expect(projectPriceHeadline(row.stats)).toBe('Price on request');
  });

  it('says where a project is from its locality and city', () => {
    expect(projectWhere(project())).toBe('Sarjapur, Bengaluru');
    expect(projectWhere(project({ sublocality: null }))).toBe('Bengaluru');
    expect(projectWhere(project({ sublocality: null, city: null }))).toBe('');
  });

  it('searches by name, builder, locality or city', () => {
    const rows = [
      project(),
      project({
        id: 'proj-2',
        name: 'Prestige City',
        builder: 'Prestige',
        sublocality: 'Whitefield',
      }),
    ];
    expect(filterProjects(rows, '  ')).toHaveLength(2);
    expect(filterProjects(rows, 'prestige').map((p) => p.id)).toEqual([
      'proj-2',
    ]);
    expect(filterProjects(rows, 'SARJAPUR').map((p) => p.id)).toEqual([
      'proj-1',
    ]);
    expect(filterProjects(rows, 'bengaluru')).toHaveLength(2);
    expect(filterProjects(rows, 'mumbai')).toHaveLength(0);
  });

  it('labels a unit by tower and number and lists only the facts it has', () => {
    expect(unitLabel({ tower: 'B', unit_no: '402' })).toBe('B 402');
    expect(unitLabel({ tower: null, unit_no: null })).toBe('');
    expect(
      unitDetailParts({
        price: 22500000,
        area_sqft: 1500,
        bedrooms: 3,
        status: 'Available',
      })
    ).toEqual(['₹2.25 Cr', '₹15,000/sqft', '3 BHK', 'Available']);
    expect(
      unitDetailParts({ price: null, area_sqft: null, status: 'Sold' })
    ).toEqual(['Sold']);
  });
});

describe('[PRP-076] adding a listing to a project from mobile', () => {
  it('offers Add for an unlinked listing and Change for a linked one', () => {
    expect(projectMenuLabel(null)).toBe('Add to project');
    expect(projectMenuLabel(undefined)).toBe('Add to project');
    expect(projectMenuLabel('proj-1')).toBe('Change project');
  });

  it('says which project the listing joined or left', () => {
    expect(projectLinkMessage('Sattva Exotic', null)).toBe(
      'Added to Sattva Exotic'
    );
    expect(projectLinkMessage(null, 'Sattva Exotic')).toBe(
      'Removed from Sattva Exotic'
    );
    expect(projectLinkMessage(null, null)).toBe('Removed from project');
  });
});

describe('[PRP-077] project details on the mobile units screen', () => {
  it('lists only the project facts that are recorded', () => {
    expect(
      projectFacts(
        project({
          total_units: 480,
          towers: 1,
          total_floors: 24,
          total_land_acres: 9.5,
        })
      )
    ).toEqual(['By Sattva', '480 units', '1 tower', '24 floors', '9.5 acres']);
    expect(projectFacts(project({ builder: null }))).toEqual([]);
  });
});

describe('[PRP-079] headings on the mobile project screen', () => {
  it('heads the listings with how many the project holds', () => {
    expect(listingsHeading(3)).toBe('Listings in this project (3)');
  });
});
