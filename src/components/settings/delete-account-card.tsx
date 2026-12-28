'use client';

import { Trash2 } from 'lucide-react';

import { DeleteStaffAccountButton } from '@/components/auth/delete-staff-account-button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

export function DeleteAccountCard() {
  return (
    <Card className="border-slate-800 bg-slate-900/40">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-white">
          <Trash2 className="size-4 text-red-400" />
          Delete account
        </CardTitle>
        <CardDescription className="text-slate-400">
          Permanently delete your ConvoReal login. If you own the workspace, it
          is deleted with you.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <DeleteStaffAccountButton />
      </CardContent>
    </Card>
  );
}
