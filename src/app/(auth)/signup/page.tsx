import { Suspense } from 'react';
import { SignupForm } from '@/components/auth/signup-form';
import { signupInviteRequired } from '@/lib/auth/signup-invite-required';

export const dynamic = 'force-dynamic';

export default async function SignupPage() {
  const inviteRequired = await signupInviteRequired();

  return (
    <Suspense fallback={null}>
      <SignupForm inviteRequired={inviteRequired} />
    </Suspense>
  );
}
