'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, PencilLine, TriangleAlert } from 'lucide-react';
import { QuickAddContact } from '@/components/contacts/quick-add-contact';
import { ClearableInput } from '@/components/ui/clearable-field';
import { useAuth } from '@/hooks/useAuth';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import type { CopilotActionProposal } from '@/lib/copilot/actions';
import {
  EVENT_TIME_CHOICES,
  missingCardParts,
  type CopilotEventCard,
  type CopilotEventCardChanges,
  type CopilotEventCardPart,
} from '@/lib/copilot/commands';
import { ilikeAcross, ilikeTerm } from '@/lib/postgrest-search';
import { createClient } from '@/lib/supabase/client';

type EventAction = Extract<CopilotActionProposal, { fields: unknown }>;

const inputClass =
  'focus:border-primary/50 h-8 w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 text-xs text-white placeholder:text-slate-600 focus:outline-none';
const chipClass =
  'rounded-full border border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-primary/50 disabled:opacity-50';

/** The rows of a calendar card. Each change is stored on the card straight
 *  away; the calendar itself is only written when the card is confirmed. */
export function CopilotEventCardFields({
  action,
  event,
  locked,
  onChange,
  onEditing,
}: {
  action: EventAction;
  event: CopilotEventCard;
  locked: boolean;
  onChange: (action: CopilotActionProposal) => void;
  /** True while a change is open or being stored, so the card waits. */
  onEditing: (editing: boolean) => void;
}) {
  const [part, setPart] = useState<CopilotEventCardPart | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = useRef(false);

  // Closing the Helper drops an open editor, so the card stops waiting.
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
      onEditing(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const open = (next: CopilotEventCardPart | null) => {
    setPart(next);
    setError(null);
    onEditing(next !== null);
  };

  const save = async (changes: CopilotEventCardChanges) => {
    if (saving) return;
    setSaving(true);
    setError(null);
    onEditing(true);
    let stillOpen = part !== null;
    try {
      const response = await fetch('/api/copilot/actions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actionId: action.id,
          type: action.type,
          platform: 'web',
          changes,
        }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        data?: CopilotActionProposal;
        error?: string;
      };
      if (!response.ok || !body.data) {
        throw new Error(body.error || 'Could not change this');
      }
      onChange(body.data);
      setPart(null);
      stillOpen = false;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change this');
    } finally {
      setSaving(false);
      onEditing(stillOpen && shown.current);
    }
  };

  return (
    <div className="mt-3 space-y-2 rounded-lg bg-slate-950/60 p-2.5 text-[11px]">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
        {action.fields.map(({ label, value, edit }) => (
          <div key={label} className="contents">
            <dt className="font-semibold text-slate-500">{label}</dt>
            <dd className="min-w-0 break-words text-slate-200">
              {edit && !locked ? (
                <button
                  type="button"
                  disabled={saving}
                  aria-label={`Change ${label}: ${value}`}
                  aria-expanded={part === edit}
                  onClick={() => open(part === edit ? null : edit)}
                  className="hover:text-primary flex w-full items-start gap-1.5 text-left"
                >
                  <span className="min-w-0 flex-1 break-words">{value}</span>
                  <PencilLine className="mt-0.5 h-3 w-3 shrink-0 text-slate-500" />
                </button>
              ) : (
                value
              )}
            </dd>
          </div>
        ))}
      </dl>

      {!locked && part === null && event.timeAssumed && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold text-amber-400">What time?</span>
          {EVENT_TIME_CHOICES.map(({ time, label }) => (
            <button
              key={time}
              type="button"
              disabled={saving}
              onClick={() => void save({ time })}
              className={chipClass}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            disabled={saving}
            onClick={() => open('when')}
            className={chipClass}
          >
            Other time
          </button>
        </div>
      )}

      {!locked && part === null && event.unmatchedName && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold text-amber-400">
            {event.suggestions.length
              ? 'Did you mean?'
              : `Who is ${event.unmatchedName}?`}
          </span>
          {event.suggestions.map(({ id, name, detail }) => (
            <button
              key={id}
              type="button"
              disabled={saving}
              onClick={() => void save({ contactId: id })}
              className={chipClass}
            >
              {name}
              {detail && <span className="text-slate-500"> · {detail}</span>}
            </button>
          ))}
          <button
            type="button"
            disabled={saving}
            onClick={() => open('person')}
            className={chipClass}
          >
            Search or add
          </button>
        </div>
      )}

      {!locked && part === null && (
        <div className="flex flex-wrap gap-1.5">
          {missingCardParts(action.fields).map(({ part: missing, label }) => (
            <button
              key={missing}
              type="button"
              disabled={saving}
              onClick={() => open(missing)}
              className={chipClass}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {!locked && part === 'title' && (
        <TextEditor
          label="What"
          initial={event.title}
          maxLength={160}
          saving={saving}
          onSave={(title) => void save({ title })}
          onClose={() => open(null)}
        />
      )}
      {!locked && part === 'place' && (
        <TextEditor
          label="Where"
          initial={event.location ?? ''}
          maxLength={120}
          optional
          saving={saving}
          onSave={(location) => void save({ location: location || null })}
          onClose={() => open(null)}
        />
      )}
      {!locked && part === 'when' && (
        <WhenEditor
          event={event}
          saving={saving}
          onSave={(changes) => void save(changes)}
          onClose={() => open(null)}
        />
      )}
      {!locked && part === 'person' && (
        <PersonEditor
          event={event}
          saving={saving}
          onPick={(contactId) => void save({ contactId })}
          onClose={() => open(null)}
        />
      )}
      {error && (
        <p role="alert" className="flex items-start gap-1.5 text-rose-400">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {error}
        </p>
      )}
    </div>
  );
}

function EditorButtons({
  saving,
  disabled,
  onClose,
}: {
  saving: boolean;
  disabled: boolean;
  onClose: () => void;
}) {
  return (
    <div className="flex gap-2">
      <button
        type="submit"
        disabled={saving || disabled}
        className="bg-primary text-primary-foreground flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-bold disabled:opacity-50"
      >
        {saving && <Loader2 className="h-3 w-3 animate-spin" />}
        Update card
      </button>
      <button
        type="button"
        disabled={saving}
        onClick={onClose}
        className="px-1 font-semibold text-slate-400"
      >
        Back
      </button>
    </div>
  );
}

function TextEditor({
  label,
  initial,
  maxLength,
  optional = false,
  saving,
  onSave,
  onClose,
}: {
  label: string;
  initial: string;
  maxLength: number;
  optional?: boolean;
  saving: boolean;
  onSave: (text: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(initial);
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(text.trim());
      }}
    >
      <ClearableInput
        autoFocus
        aria-label={label}
        maxLength={maxLength}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className={inputClass}
      />
      <EditorButtons
        saving={saving}
        disabled={!optional && !text.trim()}
        onClose={onClose}
      />
    </form>
  );
}

function WhenEditor({
  event,
  saving,
  onSave,
  onClose,
}: {
  event: CopilotEventCard;
  saving: boolean;
  onSave: (changes: CopilotEventCardChanges) => void;
  onClose: () => void;
}) {
  const [date, setDate] = useState(event.date ?? '');
  const [time, setTime] = useState(event.timeAssumed ? '' : (event.time ?? ''));
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ date, ...(time ? { time } : {}) });
      }}
    >
      <div className="flex gap-2">
        <input
          type="date"
          aria-label="Date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className={inputClass}
        />
        <input
          type="time"
          aria-label="Time"
          value={time}
          onChange={(e) => setTime(e.target.value)}
          className={inputClass}
        />
      </div>
      <EditorButtons saving={saving} disabled={!date} onClose={onClose} />
    </form>
  );
}

function PersonEditor({
  event,
  saving,
  onPick,
  onClose,
}: {
  event: CopilotEventCard;
  saving: boolean;
  onPick: (contactId: string | null) => void;
  onClose: () => void;
}) {
  const { accountId } = useAuth();
  const [search, setSearch] = useState(event.unmatchedName ?? '');
  const term = ilikeTerm(useDebouncedValue(search)) ?? '';
  const results = useQuery({
    queryKey: ['copilot-card-contacts', accountId, term],
    enabled: !!accountId && term.length >= 2,
    queryFn: async () => {
      const { data, error } = await createClient()
        .from('contacts')
        .select('id, name, phone, name_tag')
        .eq('account_id', accountId!)
        .eq('is_merged', false)
        .or(ilikeAcross(['name', 'name_tag', 'phone'], term))
        .limit(6);
      if (error) throw error;
      return data;
    },
  });
  return (
    <div className="space-y-2">
      <ClearableInput
        autoFocus
        aria-label="Search contacts"
        placeholder="Search name or phone"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className={inputClass}
      />
      {results.isError ? (
        <p className="text-rose-400">Could not search contacts.</p>
      ) : results.data?.length === 0 ? (
        <p className="text-slate-500">No saved contact matches.</p>
      ) : (
        results.data?.map((contact) => (
          <button
            key={contact.id}
            type="button"
            disabled={saving}
            onClick={() => onPick(contact.id)}
            className="hover:border-primary/50 block w-full rounded-lg border border-slate-800 px-2.5 py-1.5 text-left text-slate-200 disabled:opacity-50"
          >
            {contact.name || contact.phone}
            <span className="text-slate-500">
              {[contact.name_tag, contact.name && contact.phone]
                .filter(Boolean)
                .map((detail) => ` · ${detail}`)}
            </span>
          </button>
        ))
      )}
      <QuickAddContact
        query={search}
        onCreated={(contact) => onPick(contact.id)}
      />
      <div className="flex items-center gap-3 font-semibold text-slate-400">
        <button type="button" disabled={saving} onClick={onClose}>
          Back
        </button>
        {(event.contactId || event.unmatchedName) && (
          <button type="button" disabled={saving} onClick={() => onPick(null)}>
            Remove person
          </button>
        )}
        {saving && <Loader2 className="h-3 w-3 animate-spin" />}
      </div>
    </div>
  );
}
