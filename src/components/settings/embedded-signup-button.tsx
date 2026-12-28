'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Plus, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import {
  EMBEDDED_SIGNUP_SDK_VERSION,
  embeddedSignupLoginOptions,
  isFacebookOrigin,
  parseEmbeddedSignupMessage,
  type EmbeddedSignupEvent,
} from '@/lib/whatsapp/embedded-signup-event';

interface EmbeddedSignupButtonProps {
  onConnected: () => void;
  className?: string;
  secondary?: boolean;
}

interface EmbeddedSignupCardProps {
  onConnected: () => void;
  liveNumber?: string | null;
}

interface FacebookLoginResponse {
  authResponse?: { code?: string } | null;
}

interface FacebookSdk {
  init: (options: Record<string, unknown>) => void;
  login: (
    callback: (response: FacebookLoginResponse) => void,
    options: Record<string, unknown>
  ) => void;
}

type SdkWindow = Window & { FB?: FacebookSdk; fbAsyncInit?: () => void };

type FinishedSession = Extract<EmbeddedSignupEvent, { kind: 'finished' }>;

const SDK_SCRIPT_ID = 'facebook-jssdk';
const SESSION_WAIT_MS = 5000;

let sdkReady: Promise<FacebookSdk> | null = null;

function loadFacebookSdk(appId: string): Promise<FacebookSdk> {
  if (sdkReady) return sdkReady;
  sdkReady = new Promise<FacebookSdk>((resolve, reject) => {
    const w = window as SdkWindow;
    w.fbAsyncInit = () => {
      if (!w.FB) {
        reject(new Error('Facebook SDK did not load'));
        return;
      }
      w.FB.init({
        appId,
        autoLogAppEvents: true,
        xfbml: true,
        version: EMBEDDED_SIGNUP_SDK_VERSION,
      });
      resolve(w.FB);
    };
    const script = document.createElement('script');
    script.id = SDK_SCRIPT_ID;
    script.src = 'https://connect.facebook.net/en_US/sdk.js';
    script.async = true;
    script.defer = true;
    script.crossOrigin = 'anonymous';
    script.onerror = () => {
      sdkReady = null;
      script.remove();
      reject(new Error('Facebook SDK did not load'));
    };
    document.head.appendChild(script);
  });
  return sdkReady;
}

export function embeddedSignupClientConfig(): {
  appId: string;
  configId: string;
} | null {
  const appId = process.env.NEXT_PUBLIC_WHATSAPP_ESU_APP_ID?.trim();
  const configId = process.env.NEXT_PUBLIC_WHATSAPP_ESU_CONFIG_ID?.trim();
  if (!appId || !configId) return null;
  return { appId, configId };
}

export function connectedNumberLabel(
  config:
    | {
        integration_type?: string | null;
        status?: string | null;
        phone_number_id?: string | null;
        display_phone_number?: string | null;
      }
    | null
    | undefined
): string | null {
  if (
    !config ||
    config.integration_type === 'sandbox' ||
    config.status !== 'connected' ||
    !config.phone_number_id
  ) {
    return null;
  }
  return config.display_phone_number || 'The current number';
}

export function EmbeddedSignupButton({
  onConnected,
  className,
  secondary = false,
}: EmbeddedSignupButtonProps) {
  const config = embeddedSignupClientConfig();
  const appId = config?.appId ?? null;
  const configId = config?.configId ?? null;

  const [sdk, setSdk] = useState<FacebookSdk | null>(null);
  const [busy, setBusy] = useState(false);
  const activeRef = useRef(false);
  const codeRef = useRef<string | null>(null);
  const sessionRef = useRef<FinishedSession | null>(null);
  const waitRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const finish = useCallback(() => {
    activeRef.current = false;
    codeRef.current = null;
    sessionRef.current = null;
    if (waitRef.current) clearTimeout(waitRef.current);
    waitRef.current = null;
    setBusy(false);
  }, []);

  const complete = useCallback(async () => {
    const code = codeRef.current;
    const session = sessionRef.current;
    if (!activeRef.current || !code || !session) return;
    activeRef.current = false;
    if (waitRef.current) clearTimeout(waitRef.current);
    try {
      const res = await fetch('/api/whatsapp/embedded-signup/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          phone_number_id: session.phoneNumberId,
          waba_id: session.wabaId,
          business_id: session.businessId,
          waba_ids: session.additionalWabaIds,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        saved?: boolean;
        registered?: boolean;
        registration_error?: string;
      };
      if (!res.ok) {
        toast.error(data.error || 'Could not connect WhatsApp.');
      } else if (data.registered) {
        toast.success(
          'WhatsApp connected. Add a payment method in WhatsApp Manager so Meta can bill template messages.'
        );
        onConnected();
      } else {
        toast.warning(
          `The number was saved, but Meta has not activated it: ${data.registration_error ?? 'unknown error'}`
        );
        onConnected();
      }
    } catch {
      toast.error('Could not reach ConvoReal to finish the connection.');
    } finally {
      finish();
    }
  }, [finish, onConnected]);

  useEffect(() => {
    if (!appId) return;
    let cancelled = false;
    loadFacebookSdk(appId)
      .then((loaded) => {
        if (!cancelled) setSdk(loaded);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [appId]);

  useEffect(() => {
    if (!appId) return;
    function onMessage(event: MessageEvent) {
      if (!activeRef.current || !isFacebookOrigin(event.origin)) return;
      const parsed = parseEmbeddedSignupMessage(event.origin, event.data);
      if (!parsed) return;
      if (parsed.kind === 'finished') {
        sessionRef.current = parsed;
        void complete();
      } else if (parsed.kind === 'cancelled') {
        toast.info('WhatsApp connection was not finished.');
        finish();
      } else if (parsed.kind === 'unsupported') {
        toast.error(
          'This kind of WhatsApp connection is not supported here yet. Contact support and we will set it up with you.'
        );
        finish();
      } else {
        toast.error(
          parsed.sessionId
            ? `${parsed.message} (Meta session ${parsed.sessionId})`
            : parsed.message
        );
        finish();
      }
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [appId, complete, finish]);

  useEffect(
    () => () => {
      if (waitRef.current) clearTimeout(waitRef.current);
    },
    []
  );

  if (!appId || !configId) return null;

  function start() {
    if (!sdk || !configId || activeRef.current) return;
    activeRef.current = true;
    codeRef.current = null;
    sessionRef.current = null;
    setBusy(true);
    sdk.login((response) => {
      if (!activeRef.current) return;
      const code = response.authResponse?.code;
      if (!code) {
        finish();
        return;
      }
      codeRef.current = code;
      if (sessionRef.current) {
        void complete();
        return;
      }
      waitRef.current = setTimeout(() => {
        if (!activeRef.current) return;
        toast.error(
          'Meta did not return the number details. Start the connection again.'
        );
        finish();
      }, SESSION_WAIT_MS);
    }, embeddedSignupLoginOptions(configId));
  }

  return (
    <Button
      type="button"
      variant={secondary ? 'outline' : 'default'}
      onClick={start}
      disabled={!sdk || busy}
      className={className}
    >
      {busy ? (
        <Loader2 className="mr-2 size-4 animate-spin" />
      ) : secondary ? (
        <Plus className="mr-2 size-4" />
      ) : (
        <Zap className="mr-2 size-4" />
      )}
      {busy
        ? 'Connecting…'
        : secondary
          ? 'Add another number'
          : 'Connect with Meta'}
    </Button>
  );
}

export function ConnectOwnerNote() {
  const { isOwner } = useAuth();
  if (isOwner || !embeddedSignupClientConfig()) return null;
  return (
    <p className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-xs leading-relaxed text-slate-400">
      Only the account owner can connect a number through Meta. Ask them to open
      this page, or ask us to set it up with you.
    </p>
  );
}

export function EmbeddedSignupCard({
  onConnected,
  liveNumber,
}: EmbeddedSignupCardProps) {
  const { isOwner } = useAuth();
  if (!isOwner || !embeddedSignupClientConfig()) return null;
  if (liveNumber) {
    return (
      <div className="rounded-2xl border border-slate-700 bg-slate-900 p-5">
        <p className="font-bold text-white">Add another number</p>
        <p className="mt-1 text-xs leading-relaxed text-slate-400">
          {liveNumber} is this workspace&apos;s live number. Connecting another
          number through Meta makes the new one live in its place: messages are
          then sent and received on the new number, not on {liveNumber}. The
          current number is kept under Saved numbers, so you can switch back.
          Use a number that is not active on WhatsApp.
        </p>
        <EmbeddedSignupButton
          onConnected={onConnected}
          secondary
          className="mt-4 border-slate-600 text-slate-200"
        />
      </div>
    );
  }
  return (
    <div className="border-primary/40 bg-primary/5 rounded-2xl border p-5">
      <p className="font-bold text-white">Connect in one step</p>
      <p className="mt-1 text-xs leading-relaxed text-slate-400">
        Sign in to Meta, enter your business name and the number you want to
        use, and verify it with a code. Use a number that is not active on
        WhatsApp. ConvoReal connects it for you, with nothing to copy or paste.
      </p>
      <EmbeddedSignupButton onConnected={onConnected} className="mt-4" />
    </div>
  );
}
