'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ShieldBan } from 'lucide-react';

import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useCan } from '@/hooks/useCan';
import {
  BLOCK_CONTACT_CONFIRM,
  BLOCK_CONTACT_HINT,
  BLOCK_CONTACT_LABEL,
  UNBLOCK_CONTACT_DONE,
} from '@/lib/contacts/blocked';

interface BlockContactControlProps {
  contactId: string;
}

export function BlockContactControl({ contactId }: BlockContactControlProps) {
  const queryClient = useQueryClient();
  const queryKey = ['contact-block', contactId];
  const { data: value } = useQuery({
    queryKey,
    queryFn: async () => {
      const res = await fetch(`/api/contacts/${contactId}/block`);
      if (!res.ok) throw new Error('Could not load the block state');
      const body = (await res.json()) as { data: { blocked: boolean } };
      return body.data.blocked;
    },
  });
  const canManage = useCan('make-changes');
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);

  const apply = async (next: boolean) => {
    if (saving) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/contacts/${contactId}/block`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ blocked: next }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'Could not update contact');
      queryClient.setQueryData(queryKey, next);
      setConfirming(false);
      toast.success(next ? 'Blocked.' : UNBLOCK_CONTACT_DONE);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update');
    } finally {
      setSaving(false);
    }
  };

  if (value === undefined) return null;

  return (
    <div
      className={
        value
          ? 'space-y-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3'
          : 'space-y-2 rounded-xl border border-slate-800 bg-slate-900/50 p-3'
      }
    >
      <div className="flex items-center justify-between gap-3">
        <Label
          htmlFor={`block-${contactId}`}
          className="flex items-center gap-2 text-slate-200"
        >
          <ShieldBan className="h-4 w-4 text-rose-400" />
          {BLOCK_CONTACT_LABEL}
        </Label>
        <Switch
          id={`block-${contactId}`}
          checked={value || confirming}
          disabled={!canManage || saving}
          onCheckedChange={(checked) => {
            if (checked) setConfirming(true);
            else if (confirming) setConfirming(false);
            else void apply(false);
          }}
        />
      </div>
      <p className="text-xs text-slate-400">{BLOCK_CONTACT_HINT}</p>
      {confirming && !value && (
        <div className="space-y-2">
          <p className="text-xs text-rose-300">{BLOCK_CONTACT_CONFIRM}</p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => void apply(true)}
              className="rounded-lg bg-rose-600 px-3 py-1 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-60"
            >
              {saving ? 'Saving…' : 'Block'}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => setConfirming(false)}
              className="rounded-lg border border-slate-700 px-3 py-1 text-xs text-slate-300 hover:border-slate-500"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
