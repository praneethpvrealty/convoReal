'use client';

import { useDen } from './den-provider';
import { DeleteAccountButton } from '@/components/auth/delete-account-button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { PORTFOLIO_DELETE_CONSEQUENCE } from '@/lib/auth/account-deletion-text';

const DETAILS = [
  'You are signed out on all your devices either way.',
  'Agencies keep their own record of you and your properties. Contact them to have it removed.',
];

export function DeleteDenAccountCard() {
  const { signOut } = useDen();

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">Delete account</CardTitle>
        <CardDescription className="text-xs">
          Permanently delete your Portfolio and its links to your agencies.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <DeleteAccountButton
          endpoint="/api/den/account"
          consequence={PORTFOLIO_DELETE_CONSEQUENCE}
          details={DETAILS}
          onDeleted={signOut}
        />
      </CardContent>
    </Card>
  );
}
