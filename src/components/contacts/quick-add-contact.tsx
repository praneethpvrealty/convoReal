'use client';

import { useEffect, useState } from 'react';
import { Loader2, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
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
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [countryCode, setCountryCode] = useState('91');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    createClient()
      .from('showcase_settings')
      .select('default_country_code')
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled && data?.default_country_code) {
          setCountryCode(data.default_country_code);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  function start() {
    const prefill = quickAddPrefill(query);
    setName(prefill.name);
    setPhone(prefill.phone);
    setEmail(withEmail ? prefill.email : '');
    setError(null);
    setOpen(true);
  }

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
    if (saving) return;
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
        setOpen(false);
        onCreated(quickAddedContact(body.id, result.payload));
        return;
      }
      const existingId = body?.code === DUPLICATE_PHONE ? body?.data?.id : null;
      const existing =
        typeof existingId === 'string'
          ? await existingContact(existingId)
          : null;
      if (existing) {
        toast.info(
          `${existing.name || 'This number'} is already in your contacts — selected`
        );
        setOpen(false);
        onCreated(existing);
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

  if (!open) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          start();
        }}
        className={cn(
          'text-primary hover:bg-primary/10 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors',
          className
        )}
      >
        <UserPlus className="size-3.5 shrink-0" />
        <span className="truncate">{quickAddLabel(query)}</span>
      </button>
    );
  }

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className={cn(
        'space-y-1.5 rounded-lg border border-slate-800 bg-slate-900/60 p-2',
        className
      )}
    >
      <p className="text-[11px] font-semibold text-slate-300">New contact</p>
      <input
        autoFocus
        type="text"
        aria-label="New contact name"
        placeholder="Name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={onKeyDown}
        className={inputClass}
      />
      <input
        type="tel"
        aria-label="New contact phone"
        placeholder="Phone number"
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        onKeyDown={onKeyDown}
        className={inputClass}
      />
      {withEmail && (
        <input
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
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          disabled={saving}
          onClick={() => setOpen(false)}
          className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-400 hover:text-white"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={saving}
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
