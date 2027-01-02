import type { ReportReason } from '@shared/lib/moderation/report-reasons';

import { apiFetch } from './api';

export type ReportTarget = {
  kind: 'message' | 'requirement_share' | 'bid';
  id: string;
};

export async function sendReport(
  target: ReportTarget,
  reason: ReportReason,
  details: string
): Promise<string> {
  const { data } = await apiFetch<{ data: { reference: string } }>(
    target.kind === 'bid'
      ? `/api/den/bids/${target.id}/report`
      : '/api/content-reports',
    {
      method: 'POST',
      body: JSON.stringify({
        reason,
        details,
        ...(target.kind === 'bid'
          ? {}
          : { target_type: target.kind, target_id: target.id }),
      }),
    }
  );
  return data.reference;
}

export async function fetchContactBlocked(contactId: string): Promise<boolean> {
  const { data } = await apiFetch<{ data: { blocked: boolean } }>(
    `/api/contacts/${contactId}/block`
  );
  return data.blocked;
}

function setBlocked(path: string, blocked: boolean): Promise<unknown> {
  return apiFetch(path, {
    method: 'PATCH',
    body: JSON.stringify({ blocked }),
  });
}

export const setContactBlocked = (contactId: string, blocked: boolean) =>
  setBlocked(`/api/contacts/${contactId}/block`, blocked);

export const setRequirementSenderBlocked = (
  shareId: string,
  blocked: boolean
) => setBlocked(`/api/requirement-account-shares/${shareId}/block`, blocked);

export const setBidderBlocked = (bidId: string, blocked: boolean) =>
  setBlocked(`/api/den/bids/${bidId}/block`, blocked);
