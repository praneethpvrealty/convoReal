'use client';

// ============================================================
// /verify-phone — the staff WhatsApp gate.
//
// Every ConvoReal account needs an OTP-verified WhatsApp number: the
// platform's enquiries, alerts and listing sync all run on WhatsApp.
// The dashboard shell redirects here when the signed-in user has no
// verified phone (fresh email/Google signup, or an existing account
// from before this rule). Verification happens ONCE per account —
// signing in with Google later never asks again, because the check is
// auth.users.phone_confirmed_at, not the sign-in method.
// ============================================================

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { MessageSquare } from 'lucide-react';

import { createClient } from '@/lib/supabase/client';
import { isAuthRetryableFetchError } from '@supabase/supabase-js';
import { WhatsappPhoneVerify } from '@/components/auth/whatsapp-phone-verify';
import { DeleteStaffAccountButton } from '@/components/auth/delete-staff-account-button';
import { HelpCentreLink } from '@/components/auth/help-centre-link';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { AuthProvider } from '@/hooks/useAuth';
import { reloadTo } from '@/lib/navigation';
import { LoadError } from '@/components/ui/load-error';

export default function VerifyPhonePage() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [requiredPhone, setRequiredPhone] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const supabase = createClient();
        const {
          data: { user },
          error,
        } = await supabase.auth.getUser();
        if (cancelled) return;
        if (!user) {
          if (isAuthRetryableFetchError(error)) throw error;
          router.replace('/login');
          return;
        }
        if (user.phone && user.phone_confirmed_at) {
          router.replace('/dashboard');
          return;
        }
        const requirement = await fetch('/api/beta-invites/required-phone', {
          cache: 'no-store',
        });
        if (requirement.status >= 500) {
          throw new Error(`required-phone failed (${requirement.status})`);
        }
        if (requirement.ok) {
          const data = (await requirement.json()) as { phone: string | null };
          if (!cancelled) setRequiredPhone(data.phone);
        }
        if (!cancelled) setReady(true);
      } catch (err) {
        console.error('[verify-phone] load failed:', err);
        if (!cancelled) setLoadFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-slate-950 px-4">
      <div className="bg-primary/10 pointer-events-none absolute top-1/4 left-1/4 h-[500px] w-[500px] -translate-x-1/2 -translate-y-1/2 rounded-full blur-[120px]" />
      <Card className="relative z-10 w-full max-w-md overflow-hidden rounded-3xl border border-slate-800/80 bg-slate-900/60 p-2 shadow-2xl backdrop-blur-xl">
        <CardHeader className="items-center pb-2 text-center">
          <div className="border-primary/20 bg-primary/10 mb-2 flex h-12 w-12 items-center justify-center rounded-2xl border shadow-inner">
            <MessageSquare className="text-primary h-6 w-6" />
          </div>
          <CardTitle className="text-2xl font-black tracking-tight text-white">
            Verify your WhatsApp number
          </CardTitle>
          <CardDescription className="font-medium text-slate-400">
            ConvoReal runs on WhatsApp — client enquiries, alerts and listing
            sync all reach you there. Verify the WhatsApp number you use for
            business to continue. You&apos;ll only do this once.
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-2">
          {ready ? (
            <WhatsappPhoneVerify
              idPrefix="staff-verify"
              initialPhone={requiredPhone || undefined}
              lockedPhone={Boolean(requiredPhone)}
              onVerified={() => {
                // The DB trigger has already mirrored the verified
                // number onto profiles.phone; hard navigation so the
                // shell re-reads a fresh session.
                reloadTo('/dashboard');
              }}
            />
          ) : loadFailed ? (
            <LoadError
              what="your verification details"
              onRetry={() => {
                setLoadFailed(false);
                setAttempt((n) => n + 1);
              }}
            />
          ) : (
            <p className="py-6 text-center text-sm font-medium text-slate-400">
              Loading…
            </p>
          )}
          <HelpCentreLink className="mt-4" />
          {(ready || loadFailed) && (
            <AuthProvider>
              <DeleteStaffAccountButton
                appearance="link"
                className="mt-4 w-full justify-center"
              />
            </AuthProvider>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
