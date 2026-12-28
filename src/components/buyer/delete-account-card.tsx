'use client';

import { useBuyer } from './buyer-provider';
import { DeleteAccountButton } from '@/components/auth/delete-account-button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

const CONSEQUENCE =
  'Your Portfolio and shortlist are deleted permanently, and WhatsApp property alerts from your agencies stop.';

const DETAILS = [
  'Your login is deleted too, unless you also use it for a ConvoReal workspace or as a property owner. Then it stays, with everything else it opens.',
  'You are signed out on all your devices either way.',
  'Agencies keep their own record of you, including your number and what you asked for. Contact them to have it removed.',
];

export function DeleteBuyerAccountCard() {
  const { signOut } = useBuyer();

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">Delete account</CardTitle>
        <CardDescription className="text-xs">
          Permanently delete your Portfolio and your shortlist.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <DeleteAccountButton
          endpoint="/api/buyer/account"
          consequence={CONSEQUENCE}
          details={DETAILS}
          onDeleted={signOut}
        />
      </CardContent>
    </Card>
  );
}
