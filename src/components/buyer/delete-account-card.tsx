'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { useBuyer } from './buyer-provider';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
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

export function DeleteBuyerAccountCard() {
  const { signOut } = useBuyer();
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
    const res = await fetch('/api/buyer/account', {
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
    await signOut();
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">Delete account</CardTitle>
        <CardDescription className="text-xs">
          Permanently delete your Portfolio and your shortlist.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Button
          type="button"
          variant="destructive"
          className="text-xs font-bold"
          onClick={() => changeOpen(true)}
        >
          Delete my account
        </Button>
      </CardContent>

      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogContent>
          <form onSubmit={handleDelete} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Delete your account?</DialogTitle>
              <DialogDescription>
                Your Portfolio and shortlist are deleted permanently, and
                WhatsApp property alerts from your agencies stop. This cannot be
                undone.
              </DialogDescription>
            </DialogHeader>
            <ul className="text-muted-foreground list-disc space-y-1.5 pl-4 text-xs">
              <li>
                Your login is deleted too, unless you also use it for a
                ConvoReal workspace or as a property owner. Then it stays, with
                everything else it opens.
              </li>
              <li>You are signed out on all your devices either way.</li>
              <li>
                Agencies keep their own record of you, including your number and
                what you asked for. Contact them to have it removed.
              </li>
            </ul>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="delete-confirm" className="text-xs font-bold">
                Type DELETE to confirm
              </Label>
              <Input
                id="delete-confirm"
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
    </Card>
  );
}
