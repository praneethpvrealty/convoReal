import { ApiError, apiFetch } from '@/lib/api';
import type {
  ProjectShareChannel,
  ProjectShareOutcome,
  ProjectShareStatusRow,
  ProjectShareTotals,
} from '@shared/lib/projects/project-share';

export interface ProjectShareStatus {
  message: string;
  shares: ProjectShareStatusRow[];
  totals?: ProjectShareTotals;
}

export async function fetchProjectShareStatus(
  projectId: string
): Promise<ProjectShareStatus> {
  const { data } = await apiFetch<{ data: ProjectShareStatus }>(
    `/api/inventory/projects/${projectId}/share`
  );
  return data;
}

export interface ProjectShareResponse {
  sent: boolean;
  delivery?: 'free_text' | 'template' | 'personal';
  error?: string;
  message?: string;
  phone?: string | null;
  recorded?: boolean;
}

export async function shareProjectWithContact(
  projectId: string,
  contactId: string,
  channel: ProjectShareChannel,
  confirm = false
): Promise<ProjectShareResponse> {
  try {
    const { data } = await apiFetch<{ data: ProjectShareResponse }>(
      `/api/inventory/projects/${projectId}/share`,
      {
        method: 'POST',
        timeoutMs: 60_000,
        body: JSON.stringify({
          contact_id: contactId,
          channel,
          ...(confirm ? { confirm: true } : {}),
        }),
      }
    );
    return data;
  } catch (e) {
    return {
      sent: false,
      error: e instanceof ApiError ? e.message : 'Could not reach the server.',
    };
  }
}

export async function shareProjectWithContacts(
  projectId: string,
  contactIds: readonly string[],
  onProgress?: (done: number) => void
): Promise<ProjectShareOutcome[]> {
  const outcomes: ProjectShareOutcome[] = [];
  for (const contactId of contactIds) {
    const result = await shareProjectWithContact(
      projectId,
      contactId,
      'business'
    );
    outcomes.push({
      contactId,
      sent: result.sent,
      recorded: result.recorded,
      error: result.error,
    });
    onProgress?.(outcomes.length);
  }
  return outcomes;
}
