'use client';

import { AlertTriangle, Eye, Loader2, Send } from 'lucide-react';

import { NameTagBadge } from '@/components/contacts/name-tag-badge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { TabsContent } from '@/components/ui/tabs';
import { formatAuditDateTime } from '@/lib/audit-timestamps';
import {
  sharedChannelLabel,
  type SharedContact,
} from '@/lib/inventory/shared-contacts';

interface PropertySharedTabProps {
  contacts: SharedContact[];
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
}

export function PropertySharedTab({
  contacts,
  isLoading,
  isError,
  onRetry,
}: PropertySharedTabProps) {
  return (
    <TabsContent
      value="shared"
      className="m-0 flex min-h-0 flex-1 flex-col px-6 py-4 focus:outline-none"
    >
      <div className="min-h-[30vh] flex-1 space-y-3 overflow-y-auto pr-1">
        {isLoading ? (
          <div className="flex items-center justify-center py-12 text-slate-500">
            <Loader2 className="text-primary mr-2 size-6 animate-spin" />
            Loading shares…
          </div>
        ) : isError ? (
          <div className="rounded-xl border border-dashed border-rose-900/50 bg-rose-950/10 py-12 text-center">
            <AlertTriangle className="mx-auto mb-2 size-8 text-rose-400" />
            <p className="text-sm font-medium text-slate-300">
              Could not load who this was shared with
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRetry}
              className="mt-3 border-slate-700"
            >
              Try again
            </Button>
          </div>
        ) : contacts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/30 py-12 text-center">
            <Send className="mx-auto mb-2 size-8 text-slate-600" />
            <p className="text-sm font-medium text-slate-400">
              Not shared with anyone yet
            </p>
          </div>
        ) : (
          contacts.map((contact) => (
            <div
              key={contact.contactId}
              className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900 p-3.5"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="truncate text-sm font-bold text-white">
                    {contact.name || contact.phone || 'Unnamed contact'}
                  </h4>
                  <NameTagBadge tag={contact.nameTag} />
                  {contact.classification && (
                    <Badge className="rounded border border-emerald-500/20 bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-bold text-emerald-400">
                      {contact.classification}
                    </Badge>
                  )}
                </div>
                {contact.phone && (
                  <p className="mt-0.5 font-mono text-xs text-slate-400">
                    {contact.phone}
                  </p>
                )}
                <p className="mt-1 text-xs text-slate-500">
                  {sharedChannelLabel(contact.channel)}
                  {contact.sharedAt
                    ? ` · ${formatAuditDateTime(contact.sharedAt)}`
                    : ''}
                </p>
              </div>
              <a
                href={`/contacts?contactId=${encodeURIComponent(contact.contactId)}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-semibold text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <Eye className="size-3.5" /> View contact
              </a>
            </div>
          ))
        )}
      </div>
    </TabsContent>
  );
}
