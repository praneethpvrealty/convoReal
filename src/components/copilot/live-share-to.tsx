'use client';

import { useState } from 'react';
import { ChevronRight, Loader2, Share2, X } from 'lucide-react';
import { QuickAddContact } from '@/components/contacts/quick-add-contact';
import { CopilotEntityPicker } from '@/components/copilot/copilot-entity-picker';
import { ClearableInput } from '@/components/ui/clearable-field';
import {
  LIVE_SHARE_SKIP,
  LIVE_SHARE_WHO,
  LIVE_SHARE_WHO_HINT,
} from '@/lib/copilot/live/share-text';

interface LiveShareToProps {
  busy: boolean;
  onPick: (contactId: string) => void;
  onSkip: () => void;
  onClose: () => void;
}

export function LiveShareTo({
  busy,
  onPick,
  onSkip,
  onClose,
}: LiveShareToProps) {
  const [query, setQuery] = useState('');
  const typed = query.trim();
  return (
    <div
      role="group"
      aria-label={LIVE_SHARE_WHO}
      className="flex min-h-0 flex-col overflow-y-auto border-t border-slate-800/80 bg-slate-950 px-5 py-4"
    >
      <div className="flex shrink-0 items-start justify-between gap-3">
        <div>
          <p className="text-sm font-bold text-white">{LIVE_SHARE_WHO}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-400">
            {LIVE_SHARE_WHO_HINT}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Back to the result"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {busy ? (
        <p className="flex items-center justify-center gap-2 py-10 text-xs text-slate-400">
          <Loader2 className="text-primary h-4 w-4 animate-spin" />
          Preparing the message
        </p>
      ) : (
        <>
          <ClearableInput
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search name or phone"
            aria-label="Search contacts"
            className="focus:border-primary mt-3 h-10 w-full shrink-0 rounded-lg border border-slate-800 bg-slate-900 px-3 text-sm text-white placeholder:text-slate-500 focus:outline-none"
          />
          <div className="min-h-32 overflow-y-auto">
            <CopilotEntityPicker
              active={{
                symbol: '@',
                query: typed,
                start: 0,
                end: typed.length,
              }}
              onSelect={(entity) => onPick(entity.id)}
            />
          </div>
          <div className="shrink-0">
            <QuickAddContact
              query={query}
              onCreated={(contact) => onPick(contact.id)}
            />
          </div>
          <button
            type="button"
            onClick={onSkip}
            className="mt-2 flex w-full shrink-0 items-center gap-2 rounded-lg border border-slate-800 px-3 py-2.5 text-left text-xs font-semibold text-slate-200 hover:bg-slate-900"
          >
            <Share2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span className="flex-1">{LIVE_SHARE_SKIP}</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
          </button>
        </>
      )}
    </div>
  );
}
