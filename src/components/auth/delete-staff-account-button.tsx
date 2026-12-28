'use client';

import { DeleteAccountButton } from './delete-account-button';
import { useAuth } from '@/hooks/useAuth';
import { deleteAccountConsequence } from '@/lib/auth/account-deletion-text';

const SUBSCRIPTION_ENDS =
  'When a workspace is deleted, its ConvoReal subscription is cancelled at once, not at the end of the paid period, and unused credits are lost.';

interface DeleteStaffAccountButtonProps {
  appearance?: 'button' | 'link';
  className?: string;
}

export function DeleteStaffAccountButton({
  appearance,
  className,
}: DeleteStaffAccountButtonProps) {
  const { accountRole, signOut } = useAuth();
  const mayOwnWorkspace = !accountRole || accountRole === 'owner';

  return (
    <DeleteAccountButton
      endpoint="/api/account/delete"
      consequence={deleteAccountConsequence(accountRole)}
      details={[
        ...(mayOwnWorkspace ? [SUBSCRIPTION_ENDS] : []),
        'You are signed out on all your devices.',
      ]}
      onDeleted={signOut}
      appearance={appearance}
      className={className}
    />
  );
}
