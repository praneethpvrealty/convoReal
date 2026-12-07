import type { Project, ProjectUnitStats } from '@shared/types';

export interface ProjectWithStats extends Project {
  stats: ProjectUnitStats;
}

export interface ProjectUnit {
  id: string;
  title: string;
  price: number | null;
  area_sqft: number | null;
  bedrooms: number | null;
  status: string | null;
  unit_no: string | null;
  tower: string | null;
  floor_number: number | null;
}

export function withProjectStats(
  projects: Project[],
  statRows: ProjectUnitStats[]
): ProjectWithStats[] {
  const byId = new Map(statRows.map((s) => [s.project_id, s]));
  return projects.map((project) => ({
    ...project,
    stats: byId.get(project.id) ?? {
      project_id: project.id,
      units: 0,
      available: 0,
      sold_or_contract: 0,
      min_price: null,
      max_price: null,
      min_rate_per_sqft: null,
      max_rate_per_sqft: null,
      min_bedrooms: null,
      max_bedrooms: null,
    },
  }));
}

export function projectWhere(project: {
  sublocality?: string | null;
  city?: string | null;
}): string {
  return [project.sublocality, project.city].filter(Boolean).join(', ');
}

export function filterProjects<T extends Project>(
  projects: T[],
  search: string
): T[] {
  const term = search.trim().toLowerCase();
  if (!term) return projects;
  return projects.filter((project) =>
    [project.name, project.builder, project.sublocality, project.city]
      .filter(Boolean)
      .some((field) => String(field).toLowerCase().includes(term))
  );
}
