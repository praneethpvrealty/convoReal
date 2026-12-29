import { randomInt } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

import { UserFacingError } from '@/lib/auth/account';
import {
  isReportReason,
  REPORT_DETAILS_MAX,
  type ReportReason,
} from '@/lib/moderation/report-reasons';

const REFERENCE_ALPHABET = '23456789BCDFGHJKMNPQRSTVWXYZ';
const REFERENCE_LENGTH = 6;
const REFERENCE_ATTEMPTS = 3;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_MAX = 254;

export type ReportTargetType =
  'property' | 'message' | 'bid' | 'requirement_share';

export interface ReportInput {
  reason: ReportReason;
  details: string | null;
  email: string | null;
}

interface NewContentReport extends ReportInput {
  accountId: string;
  targetType: ReportTargetType;
  targetId: string;
  snapshot: Record<string, unknown>;
  authorAccountId: string | null;
  reporterAccountId?: string | null;
  reporterUserId?: string | null;
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

export function parseReportInput(body: unknown): ReportInput {
  const { reason, details, email } = (body ?? {}) as Record<string, unknown>;
  if (!isReportReason(reason)) {
    throw new UserFacingError('Choose a reason for the report');
  }
  const cleanEmail = typeof email === 'string' ? email.trim() : '';
  if (
    cleanEmail &&
    (cleanEmail.length > EMAIL_MAX || !EMAIL_RE.test(cleanEmail))
  ) {
    throw new UserFacingError('Enter a valid email address or leave it empty');
  }
  return {
    reason,
    details:
      typeof details === 'string'
        ? details.trim().slice(0, REPORT_DETAILS_MAX) || null
        : null,
    email: cleanEmail || null,
  };
}

function reportReference(): string {
  let body = '';
  for (let i = 0; i < REFERENCE_LENGTH; i++) {
    body += REFERENCE_ALPHABET[randomInt(REFERENCE_ALPHABET.length)];
  }
  return `RPT-${body}`;
}

export async function createContentReport(
  admin: SupabaseClient,
  report: NewContentReport
): Promise<{ reference: string }> {
  if (report.reporterUserId) {
    const { data: existing, error } = await admin
      .from('content_reports')
      .select('reference')
      .eq('target_type', report.targetType)
      .eq('target_id', report.targetId)
      .eq('reporter_user_id', report.reporterUserId)
      .in('status', ['open', 'reviewing'])
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (existing) return { reference: existing.reference as string };
  }

  for (let attempt = 1; ; attempt++) {
    const reference = reportReference();
    const { error } = await admin.from('content_reports').insert({
      account_id: report.accountId,
      reference,
      target_type: report.targetType,
      target_id: report.targetId,
      reason: report.reason,
      details: report.details,
      content_snapshot: report.snapshot,
      author_account_id: report.authorAccountId,
      reporter_account_id: report.reporterAccountId ?? null,
      reporter_user_id: report.reporterUserId ?? null,
      reporter_email: report.email,
    });
    if (!error) return { reference };
    if (error.code !== '23505' || attempt === REFERENCE_ATTEMPTS) throw error;
  }
}
