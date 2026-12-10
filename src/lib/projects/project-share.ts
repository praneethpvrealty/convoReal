import type { Project } from '@/types';
import {
  projectBhkRange,
  projectPriceHeadline,
  projectRateHeadline,
  unitDetailParts,
  unitLabel,
  unitStatsFromProperties,
} from '../inventory/project-pricing';
import { slugifyProject } from '../inventory/project-slug';
import { projectReraRegistrations } from './project-draft';

export interface ProjectShareUnit {
  id?: string | null;
  title?: string | null;
  price?: number | null;
  area_sqft?: number | null;
  bedrooms?: number | null;
  status?: string | null;
  unit_no?: string | null;
  tower?: string | null;
  is_published?: boolean | null;
  showcase_visibility?: string | null;
}

const MAX_SHARED_LISTINGS = 12;
const MAX_SHARED_HIGHLIGHTS = 6;

export function projectFacts(project: Project): string[] {
  return [
    project.builder ? `By ${project.builder}` : '',
    project.total_units ? `${project.total_units} units` : '',
    project.towers
      ? `${project.towers} tower${project.towers === 1 ? '' : 's'}`
      : '',
    project.total_floors ? `${project.total_floors} floors` : '',
    project.total_land_acres ? `${project.total_land_acres} acres` : '',
  ].filter(Boolean);
}

export function shareableProjectUnits<T extends ProjectShareUnit>(
  units: readonly T[]
): T[] {
  return units.filter(
    (unit) =>
      unit.is_published === true &&
      unit.status === 'Available' &&
      unit.showcase_visibility !== 'teaser'
  );
}

export function sharedProjectListingIds(
  units: readonly ProjectShareUnit[]
): string[] {
  return shareableProjectUnits(units)
    .slice(0, MAX_SHARED_LISTINGS)
    .flatMap((unit) => (unit.id ? [unit.id] : []));
}

export function confidentialProjectUnitCount(
  units: readonly ProjectShareUnit[]
): number {
  return units.filter(
    (unit) =>
      unit.is_published === true &&
      unit.status === 'Available' &&
      unit.showcase_visibility === 'teaser'
  ).length;
}

export function projectPageUrl(
  showcaseBaseUrl: string,
  projectName: string
): string {
  const slug = slugifyProject(projectName);
  if (!slug) return '';
  const url = new URL(showcaseBaseUrl);
  url.pathname = `/projects/${slug}`;
  return url.toString();
}

export function withProjectVisitor(url: string, contactId: string): string {
  if (!url) return '';
  const tracked = new URL(url);
  tracked.searchParams.set('v', contactId);
  return tracked.toString();
}

export function projectTemplateButtonSuffix(
  url: string,
  accountId: string
): string {
  const target = new URL(url);
  if (!target.searchParams.has('ref')) {
    target.searchParams.set('ref', accountId);
  }
  return `${target.pathname.replace(/^\/+/, '')}${target.search}`;
}

export function projectShareTemplateLine(input: {
  project: Project;
  units: readonly ProjectShareUnit[];
}): string {
  const { project } = input;
  const listed = shareableProjectUnits(input.units);
  const stats = unitStatsFromProperties(project.id, listed);
  const where = [project.sublocality, project.city].filter(Boolean).join(', ');
  const count = `${listed.length} available listing${listed.length === 1 ? '' : 's'}`;
  return [
    [project.name, where].filter(Boolean).join(', '),
    [count, projectPriceHeadline(stats), projectBhkRange(stats)]
      .filter(Boolean)
      .join(' · '),
  ].join(' — ');
}

export type ProjectShareChannel = 'business' | 'personal';

export function projectShareOfferedToContact(input: {
  hasContact: boolean;
  audience: 'client' | 'agent';
}): boolean {
  return input.hasContact && input.audience === 'client';
}

export interface ProjectPickerRow {
  id: string;
  name: string;
  sublocality?: string | null;
  city?: string | null;
}

export function projectPickerWhere(project: ProjectPickerRow): string {
  return [project.sublocality, project.city].filter(Boolean).join(', ');
}

export function projectPickerRows<T extends ProjectPickerRow>(
  projects: readonly T[],
  query: string
): T[] {
  const needle = query.trim().toLowerCase();
  return projects
    .filter(
      (project) =>
        !needle ||
        [project.name, project.sublocality, project.city].some((value) =>
          (value ?? '').toLowerCase().includes(needle)
        )
    )
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function projectSharePreviewCaption(name?: string | null): string {
  const first = (name ?? '').trim().split(/\s+/)[0] || 'This contact';
  return `${first} gets this with a greeting and their own tracked link, so their opens show under the project's Shared with list. A contact who has not messaged in the last 24 hours gets the approved project share template from the business number.`;
}

export function projectShareContactResult(outcome: {
  sent: boolean;
  recorded?: boolean;
  delivery?: 'free_text' | 'template' | 'personal';
  error?: string;
}): { tone: 'success' | 'warning' | 'error'; message: string } {
  if (!outcome.sent) {
    return { tone: 'error', message: outcome.error ?? 'Could not send.' };
  }
  if (!projectShareWasRecorded(outcome)) {
    return {
      tone: 'warning',
      message:
        'Sent from the business number, but not recorded here, so this contact will not show under Shared with.',
    };
  }
  return {
    tone: 'success',
    message:
      outcome.delivery === 'template'
        ? 'Project sent from the business number on the approved template.'
        : 'Project sent from the business number.',
  };
}

export interface ProjectShareStatusRow {
  contact_id: string;
  name: string | null;
  phone: string | null;
  channel: ProjectShareChannel;
  share_count: number;
  first_shared_at: string;
  last_shared_at: string;
  opens: number;
  listing_views: number;
  last_opened_at: string | null;
}

export interface ProjectShareTotals {
  shared: number;
  opened: number;
  listingViews: number;
}

export function projectShareTotals(
  rows: readonly ProjectShareStatusRow[]
): ProjectShareTotals {
  return {
    shared: rows.length,
    opened: rows.filter((row) => row.opens + row.listing_views > 0).length,
    listingViews: rows.reduce((sum, row) => sum + row.listing_views, 0),
  };
}

export function projectShareEngagement(row: ProjectShareStatusRow): string {
  if (row.opens + row.listing_views === 0) return 'Not opened yet';
  const parts = [
    row.opens > 0
      ? `Opened ${row.opens} time${row.opens === 1 ? '' : 's'}`
      : 'Opened',
    row.listing_views > 0
      ? `${row.listing_views} listing view${row.listing_views === 1 ? '' : 's'}`
      : '',
  ];
  return parts.filter(Boolean).join(' · ');
}

export const MAX_PROJECT_SHARE_RECIPIENTS = 25;

export const PROJECT_SHARE_NOT_RECORDED_MESSAGE =
  'WhatsApp opened with the message, but the share could not be recorded here.';

export function projectShareWasRecorded(result: {
  sent: boolean;
  recorded?: boolean;
}): boolean {
  return result.sent === true && result.recorded !== false;
}

export function projectShareResultTitle(
  outcomes: readonly { sent: boolean }[]
): string {
  const sent = outcomes.filter((outcome) => outcome.sent).length;
  if (sent === 0) return 'Could not share';
  return sent === outcomes.length ? 'Project shared' : 'Not all sent';
}

export interface ProjectShareOutcome {
  contactId: string;
  sent: boolean;
  recorded?: boolean;
  error?: string;
}

export function projectShareSummary(
  outcomes: readonly ProjectShareOutcome[]
): string {
  const sent = outcomes.filter((outcome) => outcome.sent).length;
  const failed = outcomes.length - sent;
  const unrecorded = outcomes.filter(
    (outcome) => outcome.sent && outcome.recorded === false
  ).length;
  const untracked =
    unrecorded > 0
      ? ` ${unrecorded} sent but not recorded here, so ${unrecorded === 1 ? 'that contact' : 'those contacts'} will not show under Shared with.`
      : '';
  if (failed === 0) {
    return `Sent to ${sent} contact${sent === 1 ? '' : 's'}.${untracked}`;
  }
  const reason = outcomes.find((outcome) => !outcome.sent)?.error;
  return `Sent to ${sent} of ${outcomes.length}. ${failed} not sent${reason ? `: ${reason}` : '.'}${untracked}`;
}

function sqft(area: number | null | undefined): string {
  const n = Number(area);
  return n > 0 && isFinite(n)
    ? `${Math.round(n).toLocaleString('en-IN')} sq ft`
    : '';
}

export function buildProjectShareMessage(input: {
  project: Project;
  units: readonly ProjectShareUnit[];
  showcaseBaseUrl?: string | null;
  recipient?: { id: string; name?: string | null } | null;
}): string {
  const { project } = input;
  const listed = shareableProjectUnits(input.units);
  const stats = unitStatsFromProperties(project.id, listed);
  const where = [project.sublocality, project.city].filter(Boolean).join(', ');
  const blocks: string[] = [];

  if (input.recipient) {
    const first = (input.recipient.name ?? '').trim().split(/\s+/)[0];
    blocks.push(first ? `Hi ${first},` : 'Hi,');
  }

  const head = [`*${project.name}*`];
  if (where) head.push(where);
  const facts = projectFacts(project).join(' · ');
  if (facts) head.push(facts);
  if (listed.length > 0) {
    const pricing = [
      projectPriceHeadline(stats),
      projectRateHeadline(stats),
      projectBhkRange(stats),
    ]
      .filter(Boolean)
      .join(' · ');
    if (pricing) head.push(pricing);
  }
  blocks.push(head.join('\n'));

  const registrations = projectReraRegistrations(project);
  if (registrations.length > 0) {
    blocks.push(
      [
        registrations.length > 1 ? 'RERA numbers:' : 'RERA number:',
        ...registrations.map((r) =>
          r.covers ? `• ${r.covers}: ${r.number}` : `• ${r.number}`
        ),
      ].join('\n')
    );
  }

  const highlights = (project.highlights ?? []).slice(0, MAX_SHARED_HIGHLIGHTS);
  if (highlights.length > 0) {
    blocks.push(
      ['Highlights:', ...highlights.map((item) => `• ${item}`)].join('\n')
    );
  }

  if (listed.length > 0) {
    const shown = listed.slice(0, MAX_SHARED_LISTINGS);
    const lines = shown.map((unit, index) => {
      const name = unitLabel(unit) || unit.title || 'Listing';
      const details = [
        ...unitDetailParts({ ...unit, status: null }),
        sqft(unit.area_sqft),
      ]
        .filter(Boolean)
        .join(' · ');
      return `${index + 1}. ${name}${details ? ` — ${details}` : ''}`;
    });
    const more = listed.length - shown.length;
    if (more > 0) lines.push(`+ ${more} more`);
    blocks.push(
      [`Available listings (${listed.length}):`, ...lines].join('\n')
    );
  }

  const confidential = confidentialProjectUnitCount(input.units);
  if (confidential > 0) {
    blocks.push(
      `${confidential} more ${confidential === 1 ? 'listing is' : 'listings are'} available on request.`
    );
  }

  const link =
    listed.length > 0 && input.showcaseBaseUrl
      ? projectPageUrl(input.showcaseBaseUrl, project.name)
      : '';
  if (link) {
    blocks.push(
      `Photos and full details:\n${
        input.recipient ? withProjectVisitor(link, input.recipient.id) : link
      }`
    );
  }

  return blocks.join('\n\n');
}
