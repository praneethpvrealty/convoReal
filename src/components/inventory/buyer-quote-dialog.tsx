'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  BUDGET_UNIT_OPTIONS,
  budgetToRupees,
} from '@/lib/contacts/budget-amount';
import { quoteInput } from '@/lib/owners/report-rules';
import { cn } from '@/lib/utils';

interface BuyerQuoteDialogProps {
  propertyId: string;
  contactId: string;
  contactName: string;
  currentAmount: number | null;
  onClose: () => void;
  onSaved: () => void;
}

export function BuyerQuoteDialog({
  propertyId,
  contactId,
  contactName,
  currentAmount,
  onClose,
  onSaved,
}: BuyerQuoteDialogProps) {
  const initial = quoteInput(currentAmount);
  const [amount, setAmount] = useState(initial.amount);
  const [unit, setUnit] = useState(initial.unit);
  const [saving, setSaving] = useState(false);

  async function save(value: number | null) {
    if (saving) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/properties/${propertyId}/quotes`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contact_id: contactId, amount: value }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not save the quote');
      toast.success(value === null ? 'Quote removed' : 'Quote saved');
      onSaved();
      onClose();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not save the quote'
      );
    } finally {
      setSaving(false);
    }
  }

  function submit() {
    const rupees = budgetToRupees(amount, unit);
    if (!rupees) {
      toast.error('Enter the amount they quoted.');
      return;
    }
    void save(rupees);
  }

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-sm rounded-2xl border border-slate-800 bg-slate-900 p-6 text-white">
        <DialogHeader>
          <DialogTitle>Quote from {contactName}</DialogTitle>
          <DialogDescription className="text-xs text-slate-400">
            The amount goes in the owner&apos;s report, without the name.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Input
            autoFocus
            type="number"
            min="0"
            step="any"
            inputMode="decimal"
            aria-label="Quoted amount"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                submit();
              }
            }}
            className="border-slate-700 bg-slate-800 text-white"
          />
          <div className="grid grid-cols-3 gap-2">
            {BUDGET_UNIT_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={unit === option.value}
                onClick={() => setUnit(option.value)}
                className={cn(
                  'rounded-lg border px-2 py-1.5 text-xs font-semibold',
                  unit === option.value
                    ? 'border-primary/40 bg-primary/10 text-primary'
                    : 'border-slate-800 text-slate-400 hover:bg-slate-800'
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            {currentAmount !== null ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => void save(null)}
                disabled={saving}
                className="flex-1 border-slate-700"
              >
                Remove
              </Button>
            ) : null}
            <Button
              type="button"
              onClick={submit}
              disabled={saving}
              className="flex-1"
            >
              {saving ? <Loader2 className="size-4 animate-spin" /> : null}
              Save quote
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
