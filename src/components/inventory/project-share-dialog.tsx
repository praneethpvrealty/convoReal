'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatDistanceToNowStrict } from 'date-fns';
import { toast } from 'sonner';
import { Building2, Copy, Loader2, MessageCircle } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { SearchableContactMultiSelect } from '@/components/ui/searchable-contact-multi-select';
import { useAuth } from '@/hooks/useAuth';
import { useCan } from '@/hooks/useCan';
import { shareOrCopyText } from '@/lib/inventory/share-or-copy';
import {
  MAX_PROJECT_SHARE_RECIPIENTS,
  projectShareEngagement,
  projectShareSummary,
  projectShareTotals,
  projectShareWasRecorded,
  PROJECT_SHARE_NOT_RECORDED_MESSAGE,
  type ProjectShareChannel,
  type ProjectShareOutcome,
  type ProjectShareStatusRow,
  type ProjectShareTotals,
} from '@/lib/projects/project-share';
import { createClient } from '@/lib/supabase/client';
import type { Project } from '@/types';

interface ProjectShareDialogProps {
  project: Project | null;
  onOpenChange: (open: boolean) => void;
}

interface PickerContact {
  id: string;
  name: string;
  phone: string | null;
  name_tag?: string | null;
  classification?: string | null;
}

interface ShareStatus {
  message: string;
  shares: ProjectShareStatusRow[];
  totals?: ProjectShareTotals;
}

interface ShareResponse {
  sent: boolean;
  error?: string;
  message?: string;
  phone?: string | null;
  recorded?: boolean;
}

const PICKER_PAGE_SIZE = 1000;
const PICKER_MAX_PAGES = 50;

export async function loadAllPickerContacts<T>(
  fetchPage: (from: number, to: number) => Promise<T[]>
): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 0; page < PICKER_MAX_PAGES; page += 1) {
    const from = page * PICKER_PAGE_SIZE;
    const batch = await fetchPage(from, from + PICKER_PAGE_SIZE - 1);
    rows.push(...batch);
    if (batch.length < PICKER_PAGE_SIZE) break;
  }
  return rows;
}

export async function postProjectShare(
  projectId: string,
  contactId: string,
  channel: ProjectShareChannel,
  fetcher: typeof fetch = fetch,
  confirm = false
): Promise<ShareResponse> {
  try {
    const res = await fetcher(`/api/inventory/projects/${projectId}/share`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contact_id: contactId,
        channel,
        ...(confirm ? { confirm: true } : {}),
      }),
    });
    const json = (await res.json().catch(() => null)) as {
      data?: ShareResponse;
      error?: string;
    } | null;
    if (!res.ok || !json?.data) {
      return { sent: false, error: json?.error ?? 'Could not send.' };
    }
    return json.data;
  } catch {
    return { sent: false, error: 'Could not reach the server.' };
  }
}

export function ProjectShareDialog({
  project,
  onOpenChange,
}: ProjectShareDialogProps) {
  const { accountId } = useAuth();
  const canSend = useCan('make-changes');
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const projectId = project?.id ?? null;

  const status = useQuery({
    queryKey: ['project-share', projectId],
    enabled: Boolean(projectId),
    queryFn: async (): Promise<ShareStatus> => {
      const res = await fetch(`/api/inventory/projects/${projectId}/share`);
      const json = (await res.json().catch(() => null)) as {
        data?: ShareStatus;
        error?: string;
      } | null;
      if (!res.ok || !json?.data) {
        throw new Error(json?.error ?? 'Could not load the share details.');
      }
      return json.data;
    },
  });

  const contacts = useQuery({
    queryKey: ['project-share-contacts', accountId],
    enabled: Boolean(projectId && accountId && canSend),
    queryFn: () =>
      loadAllPickerContacts(async (from, to) => {
        const { data, error } = await createClient()
          .from('contacts')
          .select('id, name, phone, name_tag, classification')
          .eq('account_id', accountId as string)
          .eq('status', 'active')
          .order('name')
          .order('id')
          .range(from, to);
        if (error) throw error;
        return (data ?? []) as PickerContact[];
      }),
  });

  const shares = status.data?.shares ?? [];
  const totals = status.data?.totals ?? projectShareTotals(shares);
  const overLimit = selected.length > MAX_PROJECT_SHARE_RECIPIENTS;

  async function sendFromBusiness() {
    if (!projectId || selected.length === 0 || overLimit) return;
    const outcomes: ProjectShareOutcome[] = [];
    for (const contactId of selected) {
      setBusy(`Sending ${outcomes.length + 1} of ${selected.length}`);
      const result = await postProjectShare(projectId, contactId, 'business');
      outcomes.push({
        contactId,
        sent: result.sent,
        recorded: result.recorded,
        error: result.error,
      });
    }
    setBusy(null);
    const summary = projectShareSummary(outcomes);
    if (!outcomes.every((outcome) => outcome.sent)) toast.error(summary);
    else if (outcomes.every(projectShareWasRecorded)) toast.success(summary);
    else toast.warning(summary);
    setSelected(
      outcomes.filter((outcome) => !outcome.sent).map((o) => o.contactId)
    );
    void status.refetch();
  }

  async function sendPersonally() {
    if (!projectId || selected.length !== 1) return;
    const tab = window.open('', '_blank');
    setBusy('Preparing your message');
    const result = await postProjectShare(projectId, selected[0], 'personal');
    setBusy(null);
    if (!result.sent || !result.message) {
      tab?.close();
      toast.error(result.error ?? 'Could not prepare the message.');
      return;
    }
    const url = `https://wa.me/${(result.phone ?? '').replace(/\D/g, '')}?text=${encodeURIComponent(result.message)}`;
    if (tab) tab.location.href = url;
    const confirmed = await postProjectShare(
      projectId,
      selected[0],
      'personal',
      fetch,
      true
    );
    if (!projectShareWasRecorded(confirmed)) {
      toast.warning(PROJECT_SHARE_NOT_RECORDED_MESSAGE);
    }
    setSelected([]);
    void status.refetch();
    if (!tab) window.location.href = url;
  }

  async function copyMessage() {
    if (!status.data?.message) return;
    try {
      const outcome = await shareOrCopyText(status.data.message, navigator);
      if (outcome === 'copied') {
        toast.success('Project details copied. Paste them into a chat.');
      }
    } catch {
      toast.error('Could not copy the message.');
    }
  }

  return (
    <Dialog
      open={Boolean(project)}
      onOpenChange={(open) => {
        if (!open) setSelected([]);
        onOpenChange(open);
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Share {project?.name}</DialogTitle>
          <DialogDescription>
            Send the project and its available listings to saved contacts. Each
            contact gets their own link, so you can see who opened it.
          </DialogDescription>
        </DialogHeader>

        {canSend && (
          <div className="space-y-3">
            <SearchableContactMultiSelect
              contacts={contacts.data ?? []}
              value={selected}
              onChange={setSelected}
              placeholder={
                contacts.isLoading ? 'Loading contacts...' : 'Choose contacts'
              }
              disabled={Boolean(busy)}
              quickAdd={false}
            />
            {overLimit && (
              <p className="text-xs text-amber-400">
                Choose up to {MAX_PROJECT_SHARE_RECIPIENTS} contacts at a time.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={() => void sendFromBusiness()}
                disabled={Boolean(busy) || selected.length === 0 || overLimit}
              >
                {busy ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Building2 className="size-4" />
                )}
                {busy ?? 'Send from the business number'}
              </Button>
              <Button
                variant="outline"
                onClick={() => void sendPersonally()}
                disabled={Boolean(busy) || selected.length !== 1}
              >
                <MessageCircle className="size-4" />
                Send on my WhatsApp
              </Button>
            </div>
            <p className="text-xs text-slate-400">
              From the business number, a contact who has not messaged in the
              last 24 hours gets the approved project share template, or the
              listings update template until that one is approved. Your own
              WhatsApp sends to one contact at a time.
            </p>
          </div>
        )}

        <Button
          variant="ghost"
          className="justify-start"
          onClick={() => void copyMessage()}
          disabled={!status.data?.message}
        >
          <Copy className="size-4" />
          Share or copy the message (opens are not tracked)
        </Button>

        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Shared with</h3>
          {status.isLoading ? (
            <Loader2 className="size-4 animate-spin text-slate-400" />
          ) : status.isError ? (
            <p className="text-xs text-amber-400">
              Could not load who this was shared with.
            </p>
          ) : shares.length === 0 ? (
            <p className="text-xs text-slate-400">
              Nobody yet. Send it to a saved contact to see who opens it.
            </p>
          ) : (
            <>
              <p className="text-xs text-slate-400">
                {totals.shared} shared · {totals.opened} opened ·{' '}
                {totals.listingViews} listing view
                {totals.listingViews === 1 ? '' : 's'}
              </p>
              <ul className="max-h-64 space-y-1.5 overflow-y-auto">
                {shares.map((row) => (
                  <li
                    key={row.contact_id}
                    className="rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium">
                        {row.name || row.phone || 'Unknown'}
                      </span>
                      <span className="shrink-0 text-slate-400">
                        {row.channel === 'business'
                          ? 'Business number'
                          : 'My WhatsApp'}{' '}
                        ·{' '}
                        {formatDistanceToNowStrict(
                          new Date(row.last_shared_at),
                          { addSuffix: true }
                        )}
                      </span>
                    </div>
                    <p
                      className={
                        row.opens + row.listing_views > 0
                          ? 'text-primary font-medium'
                          : 'text-slate-500'
                      }
                    >
                      {projectShareEngagement(row)}
                      {row.last_opened_at
                        ? ` · ${formatDistanceToNowStrict(new Date(row.last_opened_at), { addSuffix: true })}`
                        : ''}
                    </p>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
