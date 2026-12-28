'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, Search, UserPlus } from 'lucide-react';
import { NameTagBadge } from '@/components/contacts/name-tag-badge';
import { Button } from '@/components/ui/button';
import { ClearableInput } from '@/components/ui/clearable-field';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { LoadError } from '@/components/ui/load-error';
import type { AudienceConfig } from '@/hooks/useBroadcastSending';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import {
  MAX_SEND_LIST,
  NO_SEND_LIST_EDITS,
  SEND_LIST_SKIP_LABELS,
  addSendListPeople,
  canUseSendList,
  filterSendList,
  sendListCountLabel,
  sendListLeftOutNote,
  sendListPeople,
  sendListSaveLabel,
  sendListSummary,
  splitSendListPicks,
  toggleSendListPerson,
  type SendList,
} from '@/lib/broadcasts/send-list';
import { rankContactSearchResults } from '@/lib/contacts/contact-search-rank';
import { contactFullName } from '@/lib/contacts/full-name';
import { ilikeAcross, ilikeTerm } from '@/lib/postgrest-search';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

interface SendListDialogProps {
  audience: AudienceConfig;
  optedInOnly: boolean;
  skipLimited: boolean;
  onClose: () => void;
  onSave: (contactIds: string[]) => void;
}

interface FoundContact {
  id: string;
  name: string | null;
  second_name: string | null;
  name_tag: string | null;
  phone: string | null;
}

class SendListRefusal extends Error {}

async function readSendList(
  audience: AudienceConfig,
  optedInOnly: boolean,
  skipLimited: boolean,
  signal?: AbortSignal
): Promise<SendList> {
  const res = await fetch('/api/broadcasts/audience-list', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ audience, optedInOnly, skipLimited }),
    signal,
  });
  const body = (await res.json().catch(() => ({}))) as {
    data?: SendList;
    error?: string;
  };
  if (res.status === 400) throw new SendListRefusal(body.error);
  if (!res.ok || !body.data) {
    throw new Error(body.error || 'Could not load the send list');
  }
  return body.data;
}

async function searchContacts(query: string): Promise<FoundContact[]> {
  const term = ilikeTerm(query);
  if (!term) return [];
  const digits = query.replace(/\D/g, '');
  const filters = [
    ilikeAcross(['name', 'second_name', 'name_tag', 'phone'], term),
  ];
  if (digits.length >= 4) filters.push(`phone.ilike."%${digits}%"`);
  const { data, error } = await createClient()
    .from('contacts')
    .select('id, name, second_name, name_tag, phone')
    .eq('is_merged', false)
    .or(filters.join(','))
    .limit(50);
  if (error) throw error;
  return rankContactSearchResults((data ?? []) as FoundContact[], query);
}

const FOUND_LIMIT = 8;

/**
 * Everyone behind the chosen audience by name, to take people off or add
 * more before a broadcast is sent. Nothing changes in the wizard until
 * the agent uses the list. Mobile parity: SendListSheet.
 */
export function SendListDialog({
  audience,
  optedInOnly,
  skipLimited,
  onClose,
  onSave,
}: SendListDialogProps) {
  const [edits, setEdits] = useState(NO_SEND_LIST_EDITS);
  const [search, setSearch] = useState('');
  const [addingId, setAddingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const debounced = useDebouncedValue(search.trim(), 250);

  const listQuery = useQuery({
    queryKey: ['broadcast-send-list', audience, optedInOnly, skipLimited],
    queryFn: ({ signal }) =>
      readSendList(audience, optedInOnly, skipLimited, signal),
    staleTime: Infinity,
    gcTime: 0,
    retry: (count, err) => count < 2 && !(err instanceof SendListRefusal),
  });

  const foundQuery = useQuery({
    queryKey: ['broadcast-send-list-search', debounced],
    queryFn: () => searchContacts(debounced),
    enabled: listQuery.isSuccess && debounced.length >= 2,
    staleTime: 30_000,
  });

  const loaded = listQuery.data?.people ?? [];
  const people = sendListPeople(loaded, edits);
  const summary = sendListSummary(loaded, edits);
  const removed = new Set(edits.removedIds);
  const shown = filterSendList(people, search);
  const listedIds = new Set(people.map((person) => person.id));
  const found =
    debounced.length >= 2
      ? (foundQuery.data ?? [])
          .filter((contact) => !listedIds.has(contact.id))
          .slice(0, FOUND_LIMIT)
      : [];
  const message = notice ?? sendListLeftOutNote(listQuery.data?.leftOut ?? 0);
  const full = summary.ids.length >= MAX_SEND_LIST;

  function requestClose() {
    if (
      summary.changed &&
      !window.confirm('Discard your changes to the send list?')
    ) {
      return;
    }
    onClose();
  }

  async function addPerson(id: string) {
    const { newIds } = splitSendListPicks(people, [id]);
    if (newIds.length === 0) return;
    setAddingId(id);
    setNotice(null);
    try {
      const result = await readSendList(
        {
          type: 'contacts',
          contactIds: newIds,
          excludeTagIds: audience.excludeTagIds,
        },
        optedInOnly,
        skipLimited
      );
      setEdits((prev) => addSendListPeople(prev, result.people));
      setNotice(sendListLeftOutNote(result.leftOut));
    } catch {
      setNotice(
        'Could not add them. Check your connection and try again. The list is unchanged.'
      );
    } finally {
      setAddingId(null);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) requestClose();
      }}
    >
      <DialogContent className="flex max-h-[85vh] flex-col border-slate-700 bg-slate-900 text-slate-200 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-white">Send list</DialogTitle>
          <DialogDescription className="text-xs text-slate-400">
            Untick anyone who should not get this broadcast, or search to add
            someone.
          </DialogDescription>
        </DialogHeader>

        {listQuery.data ? (
          <>
            <div className="relative">
              <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-slate-500" />
              <ClearableInput
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Find someone on the list, or a contact to add"
                aria-label="Find or add people"
                className="focus:ring-primary h-9 w-full rounded-lg border border-slate-800 bg-slate-950 pl-8 text-xs text-white placeholder:text-slate-500 focus:ring-1 focus:outline-none"
              />
            </div>

            <div aria-live="polite" className="space-y-1">
              <p className="text-xs font-semibold text-white">
                {sendListCountLabel(summary)}
              </p>
              {message && <p className="text-xs text-slate-400">{message}</p>}
            </div>

            <div className="min-h-24 flex-1 space-y-1 overflow-y-auto">
              {shown.map((person) => {
                const kept = !removed.has(person.id);
                return (
                  <label
                    key={person.id}
                    className={cn(
                      'flex cursor-pointer items-center gap-3 rounded-lg border border-slate-800 px-3 py-2 text-xs hover:bg-slate-800',
                      !kept && 'opacity-50'
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={kept}
                      onChange={() =>
                        setEdits((prev) =>
                          toggleSendListPerson(prev, person.id)
                        )
                      }
                      className="accent-primary h-4 w-4 shrink-0"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate font-bold text-slate-200">
                          {person.name ?? person.phone ?? 'No name'}
                        </span>
                        <NameTagBadge tag={person.name_tag} />
                      </span>
                      {person.name && (
                        <span className="mt-0.5 block truncate text-[11px] text-slate-400">
                          {person.phone}
                        </span>
                      )}
                    </span>
                    {person.skip && (
                      <span className="shrink-0 rounded border border-amber-500/20 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-400">
                        {SEND_LIST_SKIP_LABELS[person.skip]}
                      </span>
                    )}
                  </label>
                );
              })}
              {shown.length === 0 && (
                <p className="py-4 text-center text-xs text-slate-500">
                  {search.trim()
                    ? 'Nobody on this list matches.'
                    : 'Nobody in this audience can receive a broadcast. Search to add people.'}
                </p>
              )}

              {found.length > 0 && (
                <p className="pt-3 text-xs font-semibold text-slate-400">
                  Not on the list
                </p>
              )}
              {found.map((contact) => {
                const label =
                  contactFullName(contact) || contact.phone || 'No name';
                return (
                  <button
                    key={contact.id}
                    type="button"
                    disabled={full || addingId !== null}
                    onClick={() => void addPerson(contact.id)}
                    aria-label={`Add ${label} to the send list`}
                    className="flex w-full items-center gap-3 rounded-lg border border-dashed border-slate-700 px-3 py-2 text-left text-xs hover:bg-slate-800 disabled:opacity-50"
                  >
                    {addingId === contact.id ? (
                      <Loader2 className="text-primary size-4 shrink-0 animate-spin" />
                    ) : (
                      <UserPlus className="text-primary size-4 shrink-0" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate font-bold text-slate-200">
                          {label}
                        </span>
                        <NameTagBadge tag={contact.name_tag} />
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] text-slate-400">
                        {contact.phone ?? 'No WhatsApp number'}
                      </span>
                    </span>
                  </button>
                );
              })}
              {foundQuery.isError && debounced.length >= 2 && (
                <p className="py-2 text-center text-xs text-red-400">
                  Couldn&apos;t search your contacts. Try again.
                </p>
              )}
            </div>

            <Button
              disabled={!canUseSendList(summary) || addingId !== null}
              onClick={() =>
                summary.changed ? onSave(summary.ids) : onClose()
              }
              className="bg-primary text-primary-foreground hover:bg-primary/90 w-full"
            >
              {sendListSaveLabel(summary)}
            </Button>
          </>
        ) : listQuery.error instanceof SendListRefusal ? (
          <p className="py-6 text-center text-sm text-slate-300">
            {listQuery.error.message}
          </p>
        ) : listQuery.isError ? (
          <LoadError
            what="the send list"
            onRetry={() => void listQuery.refetch()}
            retrying={listQuery.isFetching}
          />
        ) : (
          <div className="flex justify-center py-10">
            <Loader2 className="text-primary h-5 w-5 animate-spin" />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
