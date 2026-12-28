'use client';

// ============================================================
// WhatsApp Business setup — /settings/whatsapp-setup.
//
// Two paths: Connect with Meta (Embedded Signup, on ConvoReal's own
// Meta app) or a concierge form where the team does it with them.
// There is deliberately no route through the customer's own Meta
// app: Meta signs that app's webhooks with a secret we do not hold,
// so replies would never arrive (WAN-010).
// ============================================================

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  HeartHandshake,
} from 'lucide-react';

import { useAuth } from '@/hooks/useAuth';
import { StepMedia } from '@/components/onboarding/step-media';
import { WhatsAppConciergeForm } from '@/components/settings/whatsapp-concierge-form';
import {
  ConnectOwnerNote,
  EmbeddedSignupCard,
} from '@/components/settings/embedded-signup-button';
import { readStored, writeStored } from '@/lib/safe-storage';

type Mode = 'choose' | 'concierge';

const BEFORE_YOU_START = [
  'A Facebook login that manages your business. You can create the business on the way if you have none.',
  'Your business name, email, country and website.',
  'The phone for the new number beside you, ready for an SMS or a call.',
  'A payment card. Meta bills you directly for messages, and you add the card after connecting.',
];

function progressKey(accountId: string) {
  return `wa_setup_progress_${accountId}`;
}

export function WhatsAppSetupWizard() {
  const { accountId } = useAuth();
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('choose');
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    if (!accountId || restored) return;
    // Deferred so the restore never sets state synchronously inside the
    // effect body (react-hooks/set-state-in-effect).
    const timer = setTimeout(() => {
      try {
        const raw = readStored(progressKey(accountId));
        if (raw) {
          const saved = JSON.parse(raw) as { mode?: string };
          if (saved.mode === 'concierge') setMode('concierge');
        }
      } catch {
        // Corrupt progress state — start over.
      }
      setRestored(true);
    }, 0);
    return () => clearTimeout(timer);
  }, [accountId, restored]);

  const persist = useCallback(
    (nextMode: Mode) => {
      setMode(nextMode);
      if (accountId) {
        writeStored(progressKey(accountId), JSON.stringify({ mode: nextMode }));
      }
    },
    [accountId]
  );

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div>
        <Link
          href="/settings?tab=whatsapp"
          className="inline-flex items-center gap-1.5 text-sm text-slate-400 transition-colors hover:text-slate-200"
        >
          <ArrowLeft className="size-4" /> WhatsApp settings
        </Link>
        <h1 className="mt-3 text-2xl font-bold text-white">
          Get your WhatsApp Business number connected
        </h1>
        <p className="mt-1 text-sm leading-relaxed text-slate-400">
          One-time setup, and your whole business runs through it. Connect the
          number yourself in Meta&apos;s sign-up window, or have our team do it
          with you.
        </p>
      </div>

      {mode === 'choose' && (
        <>
          {/* Video-only slot: an overview of what the setup involves,
              shown before they pick a path. Renders nothing until a
              walkthrough is registered. */}
          <StepMedia
            slug="wa-setup-overview"
            title="What connecting WhatsApp involves"
          />

          <div className="flex items-start gap-3 rounded-2xl border border-amber-700/40 bg-amber-950/30 p-4 text-xs leading-relaxed text-amber-200/90">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-400" />
            <p>
              Use a new SIM or an unused number if you can. Meta refuses a
              number that is active in the WhatsApp or WhatsApp Business app.
              Moving one means deleting its WhatsApp account first, which
              permanently erases its chats and removes it from every group.
              Nothing carries over to ConvoReal, so export any chats you need
              first.
            </p>
          </div>

          <EmbeddedSignupCard
            onConnected={() => router.push('/settings?tab=whatsapp')}
          />
          <ConnectOwnerNote />

          <button
            type="button"
            onClick={() => persist('concierge')}
            className="group hover:border-primary/60 block w-full rounded-2xl border border-slate-700 bg-slate-900 p-5 text-left transition-all"
          >
            <div className="mb-3 flex size-10 items-center justify-center rounded-xl bg-emerald-500/15">
              <HeartHandshake className="size-5 text-emerald-400" />
            </div>
            <p className="font-bold text-white">Do it for me</p>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              Leave your details and our team sets everything up with you on a
              WhatsApp call. Free for beta accounts.
            </p>
            <p className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-emerald-400">
              Request setup{' '}
              <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" />
            </p>
          </button>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-5">
            <p className="text-sm font-semibold text-white">
              Have these ready before you connect
            </p>
            <ul className="mt-3 space-y-2">
              {BEFORE_YOU_START.map((item) => (
                <li
                  key={item}
                  className="flex items-start gap-2 text-xs leading-relaxed text-slate-400"
                >
                  <Check className="text-primary mt-0.5 size-3.5 shrink-0" />
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </>
      )}

      {mode === 'concierge' && (
        <div className="space-y-3">
          {/* Video-only slot: what our team does on the setup call. */}
          <StepMedia
            slug="wa-setup-concierge"
            title="What our team does for you"
          />
          <WhatsAppConciergeForm />
          <button
            type="button"
            onClick={() => persist('choose')}
            className="text-xs text-slate-500 transition-colors hover:text-slate-300"
          >
            ← Back to the ways to connect
          </button>
        </div>
      )}
    </div>
  );
}
