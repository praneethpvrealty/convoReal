'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Share2, UserPlus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { appOrigin } from '@/lib/showcase/app-origin';
import { hasVisitorIdentity } from '@/lib/showcase/visitor-capture';

interface ShareGateProps {
  propertyTitle: string;
  identified: boolean;
  initialName?: string;
  initialPhone?: string;
  submitting?: boolean;
  onShare: (identity: { name: string; phone: string } | null) => void;
  onClose: () => void;
  onStep?: (step: 'shown' | 'started') => void;
}

export function ShareGate({
  propertyTitle,
  identified,
  initialName = '',
  initialPhone = '',
  submitting = false,
  onShare,
  onClose,
  onStep,
}: ShareGateProps) {
  const [name, setName] = useState(initialName);
  const [phone, setPhone] = useState(initialPhone);
  const stepRef = useRef(onStep);
  const startedRef = useRef(false);
  useEffect(() => {
    stepRef.current = onStep;
  });
  useEffect(() => {
    if (identified) return;
    stepRef.current?.('shown');
  }, [identified]);
  const markStarted = () => {
    if (startedRef.current) return;
    startedRef.current = true;
    stepRef.current?.('started');
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (identified) {
      onShare(null);
      return;
    }
    if (!hasVisitorIdentity(name, phone)) {
      toast.error('Add your name and a 10-digit WhatsApp number to share.');
      return;
    }
    onShare({ name: name.trim(), phone: phone.trim() });
  };

  return (
    <div
      data-share-gate
      role="dialog"
      aria-modal="true"
      aria-label="Share this property"
      className="fixed inset-0 z-[60] overflow-y-auto bg-slate-950/80 backdrop-blur-md"
    >
      <div
        className="flex min-h-full items-center justify-center p-4"
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <div className="animate-zoom-in relative w-full max-w-md space-y-4 rounded-3xl border border-slate-800 bg-slate-900/90 p-5 shadow-2xl backdrop-blur-xl">
          <button
            type="button"
            onClick={onClose}
            aria-label="Cancel sharing"
            className="absolute top-3 right-3 cursor-pointer rounded-full border border-slate-800/80 bg-slate-950/80 p-1.5 text-slate-400 hover:text-white"
          >
            <X className="size-4" />
          </button>

          <div className="pr-8">
            <h4 className="text-sm font-bold text-white">
              Share this property
            </h4>
            <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-slate-400">
              {propertyTitle}
            </p>
          </div>

          <div className="border-primary/30 bg-primary/10 rounded-xl border p-3.5">
            <div className="flex items-start gap-2.5">
              <UserPlus className="text-primary mt-0.5 size-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <h5 className="text-[12px] font-bold text-white">
                  Agents share from their own account
                </h5>
                <p className="mt-0.5 text-[11px] leading-relaxed text-slate-300">
                  Sign up on ConvoReal, add this listing to your inventory and
                  send it to your clients under your name. Their enquiries come
                  to you.
                </p>
                <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2">
                  <a
                    href={`${appOrigin()}/signup`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="bg-primary text-primary-foreground hover:bg-primary-hover inline-flex h-8 items-center rounded-lg px-3 text-[11px] font-bold"
                  >
                    Sign up to share listings
                  </a>
                  <a
                    href={`${appOrigin()}/login`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[11px] font-bold text-slate-300 hover:text-white hover:underline"
                  >
                    I already have an account
                  </a>
                </div>
              </div>
            </div>
          </div>

          <form
            onSubmit={handleSubmit}
            className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/50 p-3.5"
          >
            <h5 className="text-[12px] font-bold text-white">
              Buying for yourself?
            </h5>
            <p className="text-[11px] leading-relaxed text-slate-400">
              {identified
                ? 'You are all set. Send this listing to your family or a friend.'
                : 'Add your name and WhatsApp number to send this listing to your family or a friend.'}
            </p>
            {!identified && (
              <div className="grid grid-cols-2 gap-2">
                <Input
                  required
                  maxLength={120}
                  autoComplete="name"
                  value={name}
                  onChange={(event) => {
                    markStarted();
                    setName(event.target.value);
                  }}
                  placeholder="Your name"
                  aria-label="Your name"
                  className="h-9 border-slate-800 bg-slate-900 text-xs text-white placeholder:text-slate-600"
                />
                <Input
                  required
                  type="tel"
                  maxLength={30}
                  autoComplete="tel"
                  value={phone}
                  onChange={(event) => {
                    markStarted();
                    setPhone(event.target.value);
                  }}
                  placeholder="WhatsApp number"
                  aria-label="WhatsApp number"
                  className="h-9 border-slate-800 bg-slate-900 text-xs text-white placeholder:text-slate-600"
                />
              </div>
            )}
            <Button
              type="submit"
              disabled={submitting}
              className="hover:bg-slate-850 flex h-9 w-full cursor-pointer items-center justify-center gap-2 border border-slate-700 bg-slate-900 text-xs font-bold text-white"
            >
              {submitting ? (
                <div className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
              ) : (
                <Share2 className="size-3.5" />
              )}
              {identified
                ? 'Share with family or a friend'
                : 'Save and continue'}
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
