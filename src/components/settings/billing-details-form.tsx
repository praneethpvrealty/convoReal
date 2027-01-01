'use client';

import { useId, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  OUTSIDE_INDIA,
  billingDetailsFormFrom,
  readBillingDetailsForm,
  type BillingDetails,
  type BillingDetailsForm as FormState,
} from '@/lib/invoices/billing-details';
import { GST_STATE_CODES } from '@/lib/invoices/gst';

interface BillingDetailsFormProps {
  details?: BillingDetails | null;
  submitLabel: string;
  onSaved: () => void;
  onCancel: () => void;
}

export const BILLING_DETAILS_KEY = ['billing-details'];

async function saveBillingDetails(form: FormState): Promise<BillingDetails> {
  const read = readBillingDetailsForm(form);
  if ('error' in read) throw new Error(read.error);
  const res = await fetch('/api/billing/details', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(read.details),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(json?.error ?? 'Could not save your billing details.');
  }
  return json.data;
}

export function BillingDetailsForm({
  details = null,
  submitLabel,
  onSaved,
  onCancel,
}: BillingDetailsFormProps) {
  const id = useId();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(() => billingDetailsFormFrom(details));
  const set = (key: keyof FormState, value: string) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const save = useMutation({
    mutationFn: () => saveBillingDetails(form),
    onSuccess: (saved) => {
      queryClient.setQueryData(BILLING_DETAILS_KEY, saved);
      toast.success('Billing details saved.');
      onSaved();
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-name`}>Billing name</Label>
        <Input
          id={`${id}-name`}
          value={form.name}
          onChange={(e) => set('name', e.target.value)}
          autoComplete="organization"
        />
        <p className="text-muted-foreground text-xs">
          Your firm&apos;s registered name, or your own name if you pay as an
          individual.
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${id}-address`}>Address (one line per row)</Label>
        <Textarea
          id={`${id}-address`}
          rows={3}
          value={form.address}
          onChange={(e) => set('address', e.target.value)}
        />
        <p className="text-muted-foreground text-xs">
          Include the city and PIN code.
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${id}-state`}>State</Label>
        <select
          id={`${id}-state`}
          value={form.state}
          onChange={(e) => set('state', e.target.value)}
          className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
        >
          <option value="">Choose a State</option>
          {GST_STATE_CODES.map(({ code, name }) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
          <option value={OUTSIDE_INDIA}>Outside India</option>
        </select>
      </div>
      {form.state === OUTSIDE_INDIA ? (
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-country`}>Country</Label>
          <Input
            id={`${id}-country`}
            value={form.country}
            onChange={(e) => set('country', e.target.value)}
            autoComplete="country-name"
          />
        </div>
      ) : (
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-gstin`}>GSTIN (optional)</Label>
          <Input
            id={`${id}-gstin`}
            value={form.gstin}
            onChange={(e) => set('gstin', e.target.value.toUpperCase())}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
      )}

      {save.error && (
        <p role="alert" className="text-sm text-red-500">
          {save.error.message}
        </p>
      )}

      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          disabled={save.isPending}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? 'Saving…' : submitLabel}
        </Button>
      </div>
    </form>
  );
}
