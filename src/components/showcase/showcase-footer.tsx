import {
  OWN_PORTAL_LINK_LABEL,
  ownPortalSignupUrl,
} from '@/lib/showcase/own-portal-link';

interface ShowcaseFooterProps {
  siteName: string;
  phone?: string | null;
  className?: string;
}

export function ShowcaseFooter({
  siteName,
  phone,
  className = 'mt-16',
}: ShowcaseFooterProps) {
  return (
    <footer
      className={`w-full border-t border-slate-900 bg-slate-950 py-6 ${className}`}
    >
      <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-4 sm:px-6 md:flex-row lg:px-8">
        <p className="text-xs text-slate-500">
          © 2026 {siteName}. Powered by ConvoReal. All rights reserved.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-xs text-slate-500">
          {phone && <span>Inquire: {phone}</span>}
          <span className="text-slate-700">|</span>
          <a
            href={ownPortalSignupUrl()}
            target="_blank"
            rel="noopener"
            className="text-primary hover:text-primary/85 font-semibold transition-colors hover:underline"
          >
            {OWN_PORTAL_LINK_LABEL}
          </a>
          <span className="text-slate-700">|</span>
          <a
            href="/login"
            className="hover:text-primary transition-colors hover:underline"
          >
            Agent Portal
          </a>
        </div>
      </div>
    </footer>
  );
}
