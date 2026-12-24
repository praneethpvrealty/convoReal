'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ArrowLeft, MapPin, Send, Share2, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { appOrigin } from '@/lib/showcase/app-origin';
import { storagePublicUrl } from '@/lib/storage/url';
import { hasVisitorIdentity } from '@/lib/showcase/visitor-capture';
import type { Property } from '@/types';
import { ListingPhoto } from '@/components/showcase/listing-photo';
import { fullWidthPhotoSizes } from '@/lib/storage/photo-sizes';

interface VisitorGateProps {
  property: Property;
  siteName: string;
  initialName?: string;
  initialPhone?: string;
  submitting?: boolean;
  onSubmit: (name: string, phone: string) => void;
  onBack: () => void;
  onStep?: (step: 'shown' | 'started') => void;
}

export function VisitorGate({
  property,
  siteName,
  initialName = '',
  initialPhone = '',
  submitting = false,
  onSubmit,
  onBack,
  onStep,
}: VisitorGateProps) {
  const [name, setName] = useState(initialName);
  const [phone, setPhone] = useState(initialPhone);
  const stepRef = useRef(onStep);
  const startedRef = useRef(false);
  useEffect(() => {
    stepRef.current = onStep;
  });
  useEffect(() => {
    stepRef.current?.('shown');
  }, []);
  const markStarted = () => {
    if (startedRef.current) return;
    startedRef.current = true;
    stepRef.current?.('started');
  };
  const coverImage = property.images?.[0]
    ? storagePublicUrl(property.images[0])
    : null;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!hasVisitorIdentity(name, phone)) {
      toast.error('Add your name and a 10-digit WhatsApp number to continue.');
      return;
    }
    onSubmit(name.trim(), phone.trim());
  };

  return (
    <div
      data-visitor-gate
      role="dialog"
      aria-modal="true"
      aria-label="Tell us who you are to keep viewing"
      className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/80 backdrop-blur-md"
    >
      <div className="flex min-h-full items-center justify-center sm:p-4">
        <div className="animate-zoom-in relative w-full max-w-lg overflow-hidden border border-slate-800 bg-slate-900/85 shadow-2xl backdrop-blur-xl sm:rounded-3xl">
          <div className="relative flex h-40 items-center justify-center overflow-hidden bg-slate-950">
            {coverImage && (
              <>
                <ListingPhoto
                  sizes={fullWidthPhotoSizes('512px')}
                  src={coverImage}
                  alt={property.title}
                  className="h-full w-full object-cover opacity-60"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/40 to-transparent" />
              </>
            )}
            <div className="absolute right-4 bottom-3 left-4">
              <h3 className="line-clamp-2 text-base leading-snug font-bold text-white">
                {property.title}
              </h3>
              <span className="mt-1 flex items-center gap-1 text-xs text-slate-300">
                <MapPin className="size-3.5" />
                {property.location}
              </span>
            </div>
          </div>

          <div className="space-y-4 p-5">
            <div>
              <h4 className="text-sm font-bold text-white">
                Tell us who you are to keep viewing
              </h4>
              <p className="mt-1 text-[12px] leading-relaxed text-slate-400">
                {siteName} shares full details, exact locations and price
                updates with people we can reach. Add your name and WhatsApp
                number once and every listing opens.
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-2">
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
                  className="h-10 border-slate-800 bg-slate-900 text-sm text-white placeholder:text-slate-600"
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
                  className="h-10 border-slate-800 bg-slate-900 text-sm text-white placeholder:text-slate-600"
                />
              </div>
              <Button
                type="submit"
                disabled={submitting}
                className="bg-primary hover:bg-primary-hover text-primary-foreground flex h-10 w-full items-center justify-center gap-2 text-sm font-bold"
              >
                {submitting ? (
                  <div className="border-primary-foreground h-3.5 w-3.5 animate-spin rounded-full border-2 border-t-transparent" />
                ) : (
                  <Send className="size-3.5" />
                )}
                Continue viewing
              </Button>
              <p className="flex items-start gap-1.5 text-[10px] leading-relaxed text-slate-500">
                <ShieldCheck className="mt-px size-3 shrink-0" />
                Your number goes only to the agent for these listings and is not
                published anywhere.
              </p>
            </form>

            <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3.5">
              <div className="flex items-start gap-2.5">
                <Share2 className="text-primary mt-0.5 size-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <h5 className="text-[12px] font-bold text-white">
                    Are you an agent?
                  </h5>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
                    Sign up on ConvoReal to add these listings to your own
                    inventory and share them with your clients under your name.
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-bold">
                    <a
                      href={`${appOrigin()}/signup`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary hover:underline"
                    >
                      Sign up to share listings
                    </a>
                    <a
                      href={`${appOrigin()}/login`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-slate-400 hover:text-white hover:underline"
                    >
                      I already have an account
                    </a>
                  </div>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onBack}
              className="flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-slate-500 hover:text-slate-300"
            >
              <ArrowLeft className="size-3.5" />
              Back to all listings
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
