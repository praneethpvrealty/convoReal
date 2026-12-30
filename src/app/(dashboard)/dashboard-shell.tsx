'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { AuthProvider, useAuth } from '@/hooks/useAuth';
import { LocaleProvider } from '@/hooks/useLocale';
import { Sidebar } from '@/components/layout/sidebar';
import { Header } from '@/components/layout/header';
import { useOnboarding } from '@/hooks/useOnboarding';
import { OnboardingWizard } from '@/components/onboarding/onboarding-wizard';
import { SetupChecklist } from '@/components/onboarding/setup-checklist';
import { TeamMemberWelcome } from '@/components/onboarding/team-member-welcome';
import { TopupModalProvider } from '@/components/layout/topup-modal-context';
import { CreditTopup } from '@/components/settings/credit-topup';
import { DeleteStaffAccountButton } from '@/components/auth/delete-staff-account-button';
import { BugReportSheet } from '@/components/support/bug-report-sheet';
import { CopilotProvider } from '@/components/copilot/copilot-context';
import { CopilotWidget } from '@/components/copilot/copilot-widget';
import { TourOverlay } from '@/components/copilot/tour-overlay';
import { ConvoRealLoader } from '@/components/ui/convoreal-loader';
import { BRANDING } from '@/config/branding';
import { reloadTo } from '@/lib/navigation';

// Auth-gated dashboard shell. Extracted from the layout so the layout
// itself can stay a server component and export metadata (noindex) —
// client components can't export Next's metadata object.

function DashboardShellInner({ children }: { children: React.ReactNode }) {
  const {
    user,
    loading,
    profile,
    profileLoading,
    profileError,
    isAccountArchived,
    signOut,
    refreshProfile,
  } = useAuth();

  // Sidebar drawer state — only used on mobile. On lg+ the sidebar is
  // always visible and this stays at `false` (ignored by the component).
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const closeSidebar = useCallback(() => setSidebarOpen(false), []);

  const {
    shouldShow,
    status,
    allDone,
    dismissed,
    emailLeadsSkipped,
    dismiss,
    refresh,
    reopen,
    skipEmailLeads,
  } = useOnboarding();
  const pathname = usePathname();
  const showChecklist =
    pathname === '/dashboard' && !!status && dismissed && !allDone;

  useEffect(() => {
    console.log('[SHELL GATE] evaluating profile:', {
      loading,
      profileLoading,
      user: !!user,
      profile: profile
        ? { full_name: profile.full_name, email: profile.email }
        : null,
    });

    if (!loading && !user) {
      reloadTo('/login');
    } else if (!loading && !profileLoading && user) {
      if (profileError) {
        // A failed fetch is not the same as "no profile row" — redirecting
        // here is what caused the /dashboard <-> /profile-setup loop (see
        // profileError doc in useAuth.tsx). Stay put; the render below
        // shows a retry state instead.
        console.warn(
          '[SHELL GATE] profile fetch failed, holding on dashboard for retry...'
        );
      } else if (!profile) {
        console.warn('[SHELL GATE] profile not found, redirecting to setup...');
        reloadTo('/profile-setup');
      } else {
        const hasMissingName =
          !profile.full_name || profile.full_name.trim() === '';
        const hasMissingEmail = !profile.email || profile.email.trim() === '';
        if (hasMissingName || hasMissingEmail) {
          console.warn(
            '[SHELL GATE] profile incomplete, redirecting to setup...',
            {
              hasMissingName,
              hasMissingEmail,
            }
          );
          reloadTo('/profile-setup');
        } else if (!user.phone || !user.phone_confirmed_at) {
          // ConvoReal is WhatsApp-based: every account needs an
          // OTP-verified WhatsApp number. Checked on auth.users, so
          // it's once per ACCOUNT — a Google sign-in whose account
          // already verified is never asked again.
          console.warn(
            '[SHELL GATE] WhatsApp number unverified, redirecting to verify-phone...'
          );
          reloadTo('/verify-phone');
        }
      }
    }
  }, [user, loading, profile, profileLoading, profileError]);

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-950">
        <ConvoRealLoader size={30} label="Loading" />
      </div>
    );
  }

  if (!user) return null;

  if (!profileLoading && profileError) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 bg-slate-950 px-4 text-center">
        <ConvoRealLoader size={30} />
        <p className="max-w-sm text-sm text-slate-400">
          We couldn&apos;t load your profile. This is usually a brief connection
          hiccup — try again.
        </p>
        <button
          onClick={() => refreshProfile()}
          className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-700"
        >
          Retry
        </button>
        <button
          onClick={signOut}
          className="text-xs text-slate-500 hover:text-slate-300"
        >
          Sign out
        </button>
      </div>
    );
  }

  return (
    <CopilotProvider openSidebar={() => setSidebarOpen(true)}>
      <div className="relative flex h-screen overflow-hidden bg-[#070b15]">
        {/* Premium ambient background glows */}
        <div className="bg-primary/18 pointer-events-none absolute -top-60 -left-60 h-[600px] w-[600px] rounded-full blur-[150px]" />
        <div className="bg-primary/10 pointer-events-none absolute top-1/4 right-1/4 h-[600px] w-[600px] rounded-full blur-[140px]" />
        <div className="pointer-events-none absolute bottom-[-100px] left-1/3 h-[500px] w-[500px] rounded-full bg-indigo-500/10 blur-[120px]" />

        <Sidebar open={sidebarOpen} onClose={closeSidebar} />
        <div className="relative z-10 flex flex-1 flex-col overflow-hidden">
          <Header onOpenSidebar={() => setSidebarOpen(true)} />
          {/* Thinner horizontal padding on mobile so cards have room to breathe. */}
          <main
            className={`flex-1 overflow-y-auto p-4 pb-28 sm:p-6 sm:pb-28 ${isAccountArchived ? 'pointer-events-none opacity-40 select-none' : ''}`}
          >
            {showChecklist && status && (
              <SetupChecklist
                status={status}
                emailLeadsSkipped={emailLeadsSkipped}
                onResume={reopen}
              />
            )}
            {children}
          </main>
        </div>

        {/* Beta bug channel. Hidden on an archived workspace, where every
          other control is disabled too. */}
        {!isAccountArchived && <BugReportSheet />}

        {/* Archived Account Overlay — rendered above everything when the
          super-admin has archived this workspace. All content is blurred
          and non-interactive; only signing out and deleting the account
          work. */}
        {isAccountArchived && (
          <div className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm">
            <div className="mx-4 flex w-full max-w-md flex-col items-center gap-5 rounded-2xl border border-amber-500/30 bg-slate-900/95 p-8 text-center shadow-2xl">
              <div className="flex h-16 w-16 items-center justify-center rounded-full border border-amber-500/30 bg-amber-500/15">
                <svg
                  className="h-8 w-8 text-amber-400"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={1.5}
                    d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"
                  />
                </svg>
              </div>
              <div>
                <h2 className="mb-2 text-xl font-bold text-white">
                  Workspace Archived
                </h2>
                <p className="text-sm leading-relaxed text-slate-400">
                  This workspace has been archived by the administrator due to
                  an inactive or expired subscription. All your data is safe and
                  preserved.
                </p>
              </div>
              <div className="w-full space-y-1.5 rounded-xl border border-slate-700 bg-slate-800/60 p-4 text-left">
                <p className="text-xs font-semibold text-slate-300">
                  To reactivate your workspace:
                </p>
                <ul className="list-none space-y-1 text-xs text-slate-400">
                  <li>• Renew or upgrade your subscription plan</li>
                  <li>
                    • Contact support at{' '}
                    <span className="text-primary font-medium">
                      {BRANDING.supportEmail}
                    </span>
                  </li>
                  <li>• Reference your account email to speed up resolution</li>
                </ul>
              </div>
              <button
                onClick={signOut}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm font-medium text-slate-300 transition-colors hover:bg-slate-700 hover:text-white"
              >
                Sign Out
              </button>
              <DeleteStaffAccountButton appearance="link" />
            </div>
          </div>
        )}

        {shouldShow && status && (
          <OnboardingWizard
            status={status}
            onDismiss={dismiss}
            onRefresh={refresh}
            onSkipEmailLeads={skipEmailLeads}
          />
        )}

        {profile?.account_id &&
          profile.account_role &&
          profile.account_role !== 'owner' && (
            <TeamMemberWelcome
              accountId={profile.account_id}
              userId={profile.id}
              role={profile.account_role}
            />
          )}

        <CreditTopup />
        {!isAccountArchived && <CopilotWidget />}
        <TourOverlay />
      </div>
    </CopilotProvider>
  );
}

export function DashboardShell({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      {/* Inside AuthProvider: the agent's language lives on their
          profile row, so the locale provider needs the profile to
          reconcile its first-paint cache against. Inside the dashboard
          rather than the root layout for the same reason it is a
          per-agent setting — public showcase pages are read by buyers
          and must stay in the language the BUYER was sent, not
          whichever one the agent happens to run their app in. */}
      <LocaleProvider>
        <TopupModalProvider>
          <DashboardShellInner>{children}</DashboardShellInner>
        </TopupModalProvider>
      </LocaleProvider>
    </AuthProvider>
  );
}
