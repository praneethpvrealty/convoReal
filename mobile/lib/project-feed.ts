import type { Project, ProjectUnitStats } from '@shared/types';

import {
  withProjectStats,
  type ProjectUnit,
  type ProjectWithStats,
} from './project-list';
import { supabase } from './supabase';

export async function fetchProjects(
  accountId: string
): Promise<ProjectWithStats[]> {
  const [rows, stats] = await Promise.all([
    supabase
      .from('projects')
      .select('*')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false }),
    supabase.rpc('project_unit_stats', { p_account_id: accountId }),
  ]);
  if (rows.error) throw rows.error;
  if (stats.error) throw stats.error;
  return withProjectStats(
    (rows.data ?? []) as Project[],
    (stats.data ?? []) as ProjectUnitStats[]
  );
}

export async function fetchProjectUnits(
  accountId: string,
  projectId: string
): Promise<ProjectUnit[]> {
  const { data, error } = await supabase
    .from('properties')
    .select(
      'id, title, price, area_sqft, bedrooms, status, unit_no, tower, floor_number, is_published, showcase_visibility'
    )
    .eq('account_id', accountId)
    .eq('project_id', projectId)
    .order('tower', { ascending: true, nullsFirst: true })
    .order('floor_number', { ascending: true, nullsFirst: true })
    .order('unit_no', { ascending: true, nullsFirst: true });
  if (error) throw error;
  return (data ?? []) as ProjectUnit[];
}

export async function setPropertyProject(
  accountId: string,
  propertyId: string,
  projectId: string | null
): Promise<boolean> {
  const { data, error } = await supabase
    .from('properties')
    .update({ project_id: projectId })
    .eq('account_id', accountId)
    .eq('id', propertyId)
    .select('id');
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}

export async function fetchProject(
  accountId: string,
  projectId: string
): Promise<Project | null> {
  const { data, error } = await supabase
    .from('projects')
    .select('*')
    .eq('account_id', accountId)
    .eq('id', projectId)
    .maybeSingle();
  if (error) throw error;
  return (data as Project | null) ?? null;
}
