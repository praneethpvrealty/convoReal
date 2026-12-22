import { Suspense } from 'react';
import { SignupForm } from '@/components/auth/signup-form';
import { signupInviteRequired } from '@/lib/auth/signup-invite-required';
import { parseMetaPixelId } from '@/lib/marketing/meta-pixel';

export const dynamic = 'force-dynamic';

export default async function SignupPage() {
  const inviteRequired = await signupInviteRequired();

  return (
    <Suspense fallback={null}>
      <SignupForm
        inviteRequired={inviteRequired}
        metaPixelId={parseMetaPixelId(process.env.NEXT_PUBLIC_META_PIXEL_ID)}
      />
    </Suspense>
  );
}
