'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Building2, Loader2, Search, Send, Smartphone } from 'lucide-react';

import { ClearInputButton } from '@/components/ui/clear-input-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { postProjectShare } from '@/components/inventory/project-share-dialog';
import { useCan } from '@/hooks/useCan';
import {
  projectPickerRows,
  projectPickerWhere,
  projectShareContactResult,
  projectSharePreviewCaption,
  projectShareWasRecorded,
  PROJECT_SHARE_NOT_RECORDED_MESSAGE,
  type ProjectPickerRow,
} from '@/lib/projects/project-share';
import { createClient } from '@/lib/supabase/client';

interface ProjectShareForContactProps {
  accountId: string | null | undefined;
  contact: { id: string; name: string | null; phone: string | null };
}

export function ProjectShareForContact({
  accountId,
  contact,
}: ProjectShareForContactProps) {
  const canSend = useCan('make-changes');
  const [projectId, setProjectId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState<'business' | 'personal' | null>(null);

  const projects = useQuery({
    queryKey: ['project-share-picker', accountId],
    enabled: Boolean(accountId),
    queryFn: async () => {
      const { data, error } = await createClient()
        .from('projects')
        .select('id, name, sublocality, city')
        .eq('account_id', accountId as string)
        .order('name');
      if (error) throw error;
      return (data ?? []) as ProjectPickerRow[];
    },
  });

  const preview = useQuery({
    queryKey: ['project-share', projectId],
    enabled: Boolean(projectId),
    queryFn: async () => {
      const res = await fetch(`/api/inventory/projects/${projectId}/share`);
      const json = (await res.json().catch(() => null)) as {
        data?: { message: string };
        error?: string;
      } | null;
      if (!res.ok || !json?.data) {
        throw new Error(json?.error ?? 'Could not load the project message.');
      }
      return json.data;
    },
  });

  const rows = projectPickerRows(projects.data ?? [], search);

  async function sendFromBusiness() {
    if (!projectId || busy) return;
    setBusy('business');
    const result = await postProjectShare(projectId, contact.id, 'business');
    setBusy(null);
    const outcome = projectShareContactResult(result);
    toast[outcome.tone](outcome.message);
    void preview.refetch();
  }

  async function sendPersonally() {
    if (!projectId || busy) return;
    const tab = window.open('', '_blank');
    setBusy('personal');
    const result = await postProjectShare(projectId, contact.id, 'personal');
    if (!result.sent || !result.message) {
      setBusy(null);
      tab?.close();
      toast.error(result.error ?? 'Could not prepare the message.');
      return;
    }
    const url = `https://wa.me/${(result.phone ?? contact.phone ?? '').replace(/\D/g, '')}?text=${encodeURIComponent(result.message)}`;
    if (tab) tab.location.href = url;
    const confirmed = await postProjectShare(
      projectId,
      contact.id,
      'personal',
      fetch,
      true
    );
    setBusy(null);
    if (!projectShareWasRecorded(confirmed)) {
      toast.warning(PROJECT_SHARE_NOT_RECORDED_MESSAGE);
    }
    if (!tab) window.location.href = url;
  }

  return (
    <div className="space-y-3" data-testid="project-share-for-contact">
      {(projects.data?.length ?? 0) > 6 && (
        <div className="relative">
          <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-slate-500" />
          <Input
            clearable={false}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search your projects"
            aria-label="Search your projects"
            className="h-9 border-slate-800 bg-slate-950 pr-9 pl-8 text-xs"
          />
          <ClearInputButton value={search} onClear={() => setSearch('')} />
        </div>
      )}

      {projects.isPending ? (
        <div className="flex justify-center py-6">
          <Loader2 className="text-primary size-4 animate-spin" />
        </div>
      ) : projects.isError ? (
        <button
          type="button"
          onClick={() => void projects.refetch()}
          className="cursor-pointer text-left text-xs text-rose-400 underline-offset-2 hover:underline"
        >
          Could not load your projects. Click to retry.
        </button>
      ) : rows.length === 0 ? (
        <p className="text-xs text-slate-500">
          {projects.data.length === 0
            ? 'No projects yet. Create one from Inventory → Projects.'
            : 'No project matches that search.'}
        </p>
      ) : (
        <div
          role="radiogroup"
          aria-label="Project to share"
          className="max-h-52 space-y-1.5 overflow-y-auto"
        >
          {rows.map((project) => {
            const checked = project.id === projectId;
            return (
              <button
                key={project.id}
                type="button"
                role="radio"
                aria-checked={checked}
                onClick={() => setProjectId(project.id)}
                className={`flex w-full cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-all ${
                  checked
                    ? 'border-primary bg-primary/15'
                    : 'border-slate-800 bg-slate-950 hover:border-slate-700'
                }`}
              >
                <Building2
                  className={`size-4 shrink-0 ${checked ? 'text-primary' : 'text-slate-500'}`}
                />
                <span className="min-w-0">
                  <span className="block truncate text-xs font-bold text-white">
                    {project.name}
                  </span>
                  {projectPickerWhere(project) && (
                    <span className="block truncate text-[11px] text-slate-500">
                      {projectPickerWhere(project)}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {projectId &&
        (preview.isPending ? (
          <div className="flex justify-center py-4">
            <Loader2 className="text-primary size-4 animate-spin" />
          </div>
        ) : preview.isError ? (
          <button
            type="button"
            onClick={() => void preview.refetch()}
            className="cursor-pointer text-left text-xs text-rose-400 underline-offset-2 hover:underline"
          >
            Could not load the project message. Click to retry.
          </button>
        ) : (
          <div className="space-y-1.5">
            <pre className="max-h-48 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-sans text-xs leading-relaxed whitespace-pre-wrap text-slate-300">
              {preview.data.message}
            </pre>
            <p className="text-[11px] text-slate-500">
              {projectSharePreviewCaption(contact.name)}
            </p>
          </div>
        ))}

      {canSend ? (
        <div className="flex gap-2">
          <Button
            type="button"
            onClick={() => void sendFromBusiness()}
            disabled={!projectId || busy !== null || !contact.phone}
            className="bg-primary text-primary-foreground hover:bg-primary/90 flex flex-1 items-center justify-center gap-2 py-2.5 text-xs font-bold"
          >
            {busy === 'business' ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Send className="size-3.5" />
            )}
            Send from business number
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => void sendPersonally()}
            disabled={!projectId || busy !== null || !contact.phone}
            className="flex items-center justify-center gap-2 border-emerald-600 px-4 py-2.5 text-xs font-semibold text-emerald-400 hover:bg-emerald-600/20"
          >
            {busy === 'personal' ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Smartphone className="size-3.5" />
            )}
            Personal WhatsApp
          </Button>
        </div>
      ) : (
        <p className="text-[11px] text-slate-500">
          Your access is read-only, so you cannot send from here.
        </p>
      )}
    </div>
  );
}
