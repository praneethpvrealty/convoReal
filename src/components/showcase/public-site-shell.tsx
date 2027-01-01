import type { ReactNode } from 'react';
import Link from 'next/link';
import { Phone } from 'lucide-react';
import { ShowcaseFooter } from '@/components/showcase/showcase-footer';
import { Button } from '@/components/ui/button';
import { dealFloorFontClassName } from '@/lib/showcase/deal-floor-fonts';
import {
  isAgencyShowcaseDesign,
  type ShowcaseStyle,
} from '@/lib/showcase/style';
import './showcase-designs.css';

interface PublicSiteShellProps {
  siteName: string;
  phone?: string | null;
  showcaseStyle: ShowcaseStyle;
  homeHref: string;
  children: ReactNode;
}

export function PublicSiteShell({
  siteName,
  phone,
  showcaseStyle,
  homeHref,
  children,
}: PublicSiteShellProps) {
  const agencyDesign = isAgencyShowcaseDesign(showcaseStyle);

  return (
    <div
      data-showcase-style={showcaseStyle}
      data-showcase-design={agencyDesign ? showcaseStyle : undefined}
      className={`showcase-surface selection:bg-primary relative flex min-h-screen flex-col bg-slate-950 font-sans text-slate-100 selection:text-white ${showcaseStyle === 'deal-floor' ? dealFloorFontClassName : ''}`}
    >
      <header className="sticky top-0 z-30 w-full border-b border-slate-900/60 bg-slate-950/70 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <Link
            href={homeHref}
            aria-label={`${siteName} — all properties`}
            className="flex min-w-0 items-center gap-2.5"
          >
            <span className="from-primary to-indigo-650 shadow-primary/20 flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-base font-black tracking-tighter text-white shadow-md">
              {siteName.charAt(0).toUpperCase()}
            </span>
            <span className="via-slate-150 truncate bg-gradient-to-r from-white to-slate-400 bg-clip-text text-base font-black tracking-tight text-transparent">
              {siteName}
            </span>
          </Link>

          <div className="showcase-header-actions flex shrink-0 items-center gap-4">
            {phone && (
              <a
                href={`tel:${phone.replace(/\s+/g, '')}`}
                className="hidden items-center gap-1.5 text-xs font-semibold text-slate-400 transition-all hover:text-white md:flex"
              >
                <Phone className="text-primary size-3.5 shrink-0" />
                {phone}
              </a>
            )}
            <Button
              variant="outline"
              size="sm"
              nativeButton={false}
              render={<Link href={homeHref} />}
              className="border-primary/20 bg-primary/8 hover:bg-primary/15 text-primary hover:text-primary-hover hidden cursor-pointer rounded-xl px-4 text-xs font-bold transition-all sm:inline-flex"
            >
              Browse properties
            </Button>
            <Button
              variant="outline"
              size="sm"
              nativeButton={false}
              render={<Link href="/dashboard" />}
              className="hover:bg-slate-850 cursor-pointer rounded-xl border-slate-900 bg-slate-900/40 px-4 text-xs font-bold text-slate-300 transition-all hover:text-white"
            >
              Portal Login
            </Button>
          </div>
        </div>
      </header>

      {children}

      <ShowcaseFooter siteName={siteName} phone={phone} />
    </div>
  );
}
