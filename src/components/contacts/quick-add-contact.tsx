'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, Loader2, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { ClearableInput } from '@/components/ui/clearable-field';
import { createClient } from '@/lib/supabase/client';
import { DUPLICATE_PHONE } from '@/lib/contacts/phone-duplicate';
import {
  quickAddContactPayload,
  quickAddedContact,
  quickAddLabel,
  quickAddPrefill,
  type QuickAddedContact,
} from '@/lib/contacts/quick-add';
import { cn } from '@/lib/utils';

interface QuickAddContactProps {
  query?: string;
  onCreated: (contact: QuickAddedContact) => void;
  withEmail?: boolean;
  classification?: string;
  className?: string;
}

const inputClass =
  'focus:ring-primary h-8.5 w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 text-xs text-white placeholder:text-slate-500 focus:ring-1 focus:outline-none';

export function QuickAddContact({
  query = '',
  onCreated,
  withEmail = false,
  classification = 'Buyer',
  className,
}: QuickAddContactProps) {
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <button
        type="button"
        aria-expanded={false}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        className={cn(
          'text-primary hover:bg-primary/10 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors',
          className
        )}
      >
        <UserPlus className="size-3.5 shrink-0" />
        <span className="truncate">{quickAddLabel(query)}</span>
        <ChevronDown className="ml-auto size-3.5 shrink-0" />
      </button>
    );
  }

  return (
    <QuickAddForm
      query={query}
      onCreated={onCreated}
      withEmail={withEmail}
      classification={classification}
      className={className}
      onClose={() => setOpen(false)}
    />
  );
}

function QuickAddForm({
  query,
  onCreated,
  withEmail,
  classification,
  className,
  onClose,
}: Required<Omit<QuickAddContactProps, 'className'>> & {
  className?: string;
  onClose: () => void;
}) {
  const [prefill] = useState(() => quickAddPrefill(query));
  const [name, setName] = useState(prefill.name);
  const [phone, setPhone] = useState(prefill.phone);
  const [email, setEmail] = useState(withEmail ? prefill.email : '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const queryClient = useQueryClient();
  const countryCodeQuery = useQuery({
    queryKey: ['account-country-code'],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error: queryError } = await createClient()
        .from('showcase_settings')
        .select('default_country_code')
        .maybeSingle();
      if (queryError) throw queryError;
      return data?.default_country_code || '91';
    },
  });
  const countryCode = countryCodeQuery.data;

  async function existingContact(id: string) {
    const { data } = await createClient()
      .from('contacts')
      .select('id, name, phone, email, name_tag, classification')
      .eq('id', id)
      .maybeSingle();
    if (!data) return null;
    return {
      ...data,
      name: data.name || data.phone || data.email || '',
    } as QuickAddedContact;
  }

  async function save() {
    if (saving || !countryCode) return;
    if (withEmail && !email.trim()) {
      setError('Enter an email address');
      return;
    }
    const result = quickAddContactPayload(
      { name, phone, email, classification },
      countryCode
    );
    if ('error' in result) {
      setError(result.error);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(result.payload),
      });
      const body = await res.json().catch(() => null);
      if (res.ok && typeof body?.id === 'string') {
        toast.success(`${result.payload.name} added to contacts`);
        void queryClient.invalidateQueries({ queryKey: ['contacts'] });
        onClose();
        onCreated(quickAddedContact(body.id, result.payload));
        return;
      }
      const existingId = body?.code === DUPLICATE_PHONE ? body?.data?.id : null;
      const existing =
        typeof existingId === 'string'
          ? await existingContact(existingId)
          : null;
      if (existing) {
        const typedEmail = result.payload.email;
        const label = existing.name || 'This number';
        toast.info(
          typedEmail && typedEmail !== existing.email
            ? `${label} is already in your contacts — selected with the email you typed, which is not saved on the contact`
            : `${label} is already in your contacts — selected`
        );
        void queryClient.invalidateQueries({ queryKey: ['contacts'] });
        onClose();
        onCreated(typedEmail ? { ...existing, email: typedEmail } : existing);
        return;
      }
      setError(body?.error || 'Could not add the contact');
    } catch {
      setError('Could not add the contact');
    } finally {
      setSaving(false);
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
    void save();
  }

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className={cn(
        'space-y-1.5 rounded-lg border border-slate-800 bg-slate-900/60 p-2',
        className
      )}
    >
      <button
        type="button"
        aria-expanded
        aria-label="Close new contact"
        disabled={saving}
        onClick={onClose}
        className="flex w-full items-center justify-between text-[11px] font-semibold text-slate-300 hover:text-white"
      >
        New contact
        <ChevronUp className="size-3.5" />
      </button>
      <ClearableInput
        autoFocus
        type="text"
        aria-label="New contact name"
        placeholder="Name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={onKeyDown}
        className={inputClass}
      />
      <ClearableInput
        type="tel"
        aria-label="New contact phone"
        placeholder="Phone number"
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        onKeyDown={onKeyDown}
        className={inputClass}
      />
      {withEmail && (
        <ClearableInput
          type="email"
          aria-label="New contact email"
          placeholder="Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onKeyDown={onKeyDown}
          className={inputClass}
        />
      )}
      {error && (
        <p role="alert" className="text-[11px] text-rose-400">
          {error}
        </p>
      )}
      {countryCodeQuery.isError && (
        <p role="alert" className="text-[11px] text-rose-400">
          Could not load your account settings.{' '}
          <button
            type="button"
            onClick={() => void countryCodeQuery.refetch()}
            className="font-semibold underline"
          >
            Try again
          </button>
        </p>
      )}
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          disabled={saving}
          onClick={onClose}
          className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-400 hover:text-white"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={saving || !countryCode}
          onClick={() => void save()}
          className="bg-primary text-primary-foreground flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-60"
        >
          {saving && <Loader2 className="size-3 animate-spin" />}
          Add contact
        </button>
      </div>
    </div>
  );
}
