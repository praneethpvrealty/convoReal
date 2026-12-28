'use client';

import { useId, useState } from 'react';
import { Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

interface DeleteAccountButtonProps {
  endpoint: '/api/account/delete' | '/api/den/account' | '/api/buyer/account';
  consequence: string;
  details: string[];
  onDeleted: () => Promise<void>;
  appearance?: 'button' | 'link';
  className?: string;
}

export function DeleteAccountButton({
  endpoint,
  consequence,
  details,
  onDeleted,
  appearance = 'button',
  className,
}: DeleteAccountButtonProps) {
  const inputId = useId();
  const [open, setOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);

  const changeOpen = (next: boolean) => {
    if (deleting) return;
    setConfirmText('');
    setOpen(next);
  };

  const handleDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeleting(true);
    const res = await fetch(endpoint, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: 'DELETE' }),
    }).catch(() => null);
    if (!res?.ok) {
      const body = await res?.json().catch(() => null);
      toast.error(body?.error || 'Could not delete your account');
      setDeleting(false);
      return;
    }
    await onDeleted();
  };

  return (
    <>
      {appearance === 'link' ? (
        <button
          type="button"
          onClick={() => changeOpen(true)}
          className={cn(
            'inline-flex items-center gap-1.5 text-xs text-slate-500 transition-colors hover:text-red-400',
            className
          )}
        >
          <Trash2 className="size-3.5" aria-hidden />
          Delete my account
        </button>
      ) : (
        <Button
          type="button"
          variant="destructive"
          className={cn('text-xs font-bold', className)}
          onClick={() => changeOpen(true)}
        >
          Delete my account
        </Button>
      )}

      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <form onSubmit={handleDelete} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Delete your account?</DialogTitle>
              <DialogDescription className="whitespace-pre-line">
                {consequence}
              </DialogDescription>
            </DialogHeader>
            <ul className="text-muted-foreground list-disc space-y-1.5 pl-4 text-xs">
              {details.map((detail) => (
                <li key={detail}>{detail}</li>
              ))}
              <li>This cannot be undone.</li>
            </ul>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={inputId} className="text-xs font-bold">
                Type DELETE to confirm
              </Label>
              <Input
                id={inputId}
                autoCapitalize="characters"
                autoComplete="off"
                placeholder="DELETE"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={deleting}
                onClick={() => changeOpen(false)}
              >
                Keep my account
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={
                  deleting || confirmText.trim().toUpperCase() !== 'DELETE'
                }
              >
                {deleting && <Loader2 className="mr-2 size-4 animate-spin" />}
                Delete forever
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
