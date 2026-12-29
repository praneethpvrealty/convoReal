'use client';

import { useState, useEffect, useCallback } from 'react';
import { toast } from 'sonner';
import { formatDistanceToNow } from 'date-fns';
import {
  Shield,
  Activity,
  Building,
  Users,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Save,
  Info,
  Archive,
  ArchiveRestore,
  Trash2,
  RefreshCw,
  ShieldCheck,
  ArrowLeft,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
} from 'lucide-react';
import { ClearableInput } from '@/components/ui/clearable-field';
import { useAuth } from '@/hooks/useAuth';
import {
  nextLastActiveSort,
  sortByLastActive,
  type LastActiveSort,
} from '@/lib/admin/sort-by-last-active';
import dynamic from 'next/dynamic';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { PLAN_ORDER, PLAN_CONFIG } from '@/lib/billing/plan-config';
import { ConvoRealLoader } from '@/components/ui/convoreal-loader';

const MarketplaceTab = dynamic(() => import('./marketplace-tab'), {
  ssr: false,
  loading: () => (
    <div className="flex h-96 items-center justify-center">
      <ConvoRealLoader size={26} label="Loading Marketplace" />
    </div>
  ),
});

const BugsTab = dynamic(() => import('./bugs-tab'), {
  ssr: false,
  loading: () => (
    <div className="flex h-96 items-center justify-center">
      <ConvoRealLoader size={26} label="Loading Bugs" />
    </div>
  ),
});

const ContentReportsTab = dynamic(() => import('./content-reports-tab'), {
  ssr: false,
  loading: () => (
    <div className="flex h-96 items-center justify-center">
      <ConvoRealLoader size={26} label="Loading reports" />
    </div>
  ),
});

const SupportTab = dynamic(() => import('./support-tab'), {
  ssr: false,
  loading: () => (
    <div className="flex h-96 items-center justify-center">
      <ConvoRealLoader size={26} label="Loading Support" />
    </div>
  ),
});

const SignupFunnelTab = dynamic(() => import('./signup-funnel-tab'), {
  ssr: false,
  loading: () => (
    <div className="flex h-96 items-center justify-center">
      <ConvoRealLoader size={26} label="Loading Sign-ups" />
    </div>
  ),
});

const DemandTab = dynamic(() => import('./demand-tab'), {
  ssr: false,
  loading: () => (
    <div className="flex h-96 items-center justify-center">
      <ConvoRealLoader size={26} label="Loading Demand" />
    </div>
  ),
});

const BillingTab = dynamic(() => import('./billing-tab'), {
  ssr: false,
  loading: () => (
    <div className="flex h-96 items-center justify-center">
      <ConvoRealLoader size={26} label="Loading Billing" />
    </div>
  ),
});

const GuidanceValuesTab = dynamic(() => import('./guidance-values-tab'), {
  ssr: false,
  loading: () => (
    <div className="flex h-96 items-center justify-center">
      <ConvoRealLoader size={26} label="Loading Guidance values" />
    </div>
  ),
});

const AiKeysTab = dynamic(() => import('./ai-keys-tab'), {
  ssr: false,
  loading: () => (
    <div className="flex h-96 items-center justify-center">
      <ConvoRealLoader size={26} label="Loading AI keys" />
    </div>
  ),
});

const ExtensionsTab = dynamic(() => import('./extensions-tab'), {
  ssr: false,
  loading: () => (
    <div className="flex h-96 items-center justify-center">
      <ConvoRealLoader size={26} label="Loading Extensions" />
    </div>
  ),
});

const BotRepliesTab = dynamic(() => import('./bot-replies-tab'), {
  ssr: false,
  loading: () => (
    <div className="flex h-96 items-center justify-center">
      <ConvoRealLoader size={26} label="Loading bot replies" />
    </div>
  ),
});
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { readStored, removeStored, writeStored } from '@/lib/safe-storage';

interface WhatsappConfig {
  account_id: string;
  phone_number_id: string | null;
  waba_id?: string | null;
  verify_token?: string | null;
  status: string;
  integration_type: string;
  owner_name: string;
  owner_email: string;
}

interface Organization {
  id: string;
  name: string;
  created_at: string;
  owner_name: string;
  owner_email: string;
  status: string;
  archived_at?: string | null;
  plan: string;
  last_active_at?: string | null;
}

export default function AdminDashboardPage() {
  const { user, profileLoading } = useAuth();
  const [activeTab, setActiveTab] = useState<
    | 'overview'
    | 'settings'
    | 'sandbox'
    | 'analytics'
    | 'organizations'
    | 'marketplace'
    | 'billing'
    | 'extensions'
    | 'bugs'
    | 'demand'
    | 'signups'
    | 'support'
    | 'reports'
    | 'guidance'
    | 'ai-keys'
    | 'bot-replies'
  >('overview');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Organization action state
  const [orgActionId, setOrgActionId] = useState<string | null>(null);
  const [confirmDeleteOrg, setConfirmDeleteOrg] = useState<Organization | null>(
    null
  );

  // Admin plan-override state (WhatsApp OTP step-up — see
  // src/app/api/admin/organizations/[id]/plan/{challenge,}/route.ts)
  const [planChangeOrg, setPlanChangeOrg] = useState<Organization | null>(null);
  const [planChangeTarget, setPlanChangeTarget] = useState<string | null>(null);
  const [otpChallengeId, setOtpChallengeId] = useState<string | null>(null);
  const [otpValues, setOtpValues] = useState<string[]>(Array(6).fill(''));
  const [otpSending, setOtpSending] = useState(false);
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [otpError, setOtpError] = useState<string | null>(null);
  const [otpResendCountdown, setOtpResendCountdown] = useState(0);

  // DB Data State
  const [whatsappConfigs, setWhatsappConfigs] = useState<WhatsappConfig[]>([]);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [lastActiveSort, setLastActiveSort] = useState<LastActiveSort>(null);
  const sortedOrganizations = sortByLastActive(organizations, lastActiveSort);
  const [metrics, setMetrics] = useState({ usersCount: 0, orgsCount: 0 });
  const [fallbackConfigAccountId, setFallbackConfigAccountId] = useState<
    string | null
  >(null);
  const [featureToggles, setFeatureToggles] = useState<Record<string, boolean>>(
    {
      selfRegistrationEnabled: true,
      sandboxTrialsEnabled: true,
    }
  );

  // Sandbox Config State
  const [sandboxPhoneNumberId, setSandboxPhoneNumberId] = useState('');
  const [sandboxWabaId, setSandboxWabaId] = useState('');
  const [sandboxAccessToken, setSandboxAccessToken] = useState('');
  const [sandboxVerifyToken, setSandboxVerifyToken] = useState('');
  const [sandboxDisplayName, setSandboxDisplayName] =
    useState('ConvoReal Sandbox');
  const [sandboxEnabled, setSandboxEnabled] = useState(false);
  const [testingSandbox, setTestingSandbox] = useState(false);
  const [sandboxIsEditing, setSandboxIsEditing] = useState(false);
  const [sandboxConnectionStatus, setSandboxConnectionStatus] = useState<
    'connected' | 'disconnected' | 'not_configured' | 'loading'
  >('loading');

  // Sandbox Analytics State
  const [sandboxTenants, setSandboxTenants] = useState<
    Array<Record<string, unknown>>
  >([]);
  const [sandboxAnalyticsLoading, setSandboxAnalyticsLoading] = useState(false);
  const [sandboxStats, setSandboxStats] = useState({
    activeTrials: 0,
    expiredTrials: 0,
    totalMessagesUsed: 0,
    avgMessagesPerTenant: 0,
    conversionRate: 0,
  });

  useEffect(() => {
    async function fetchAdminData() {
      try {
        const res = await fetch('/api/admin/settings');
        if (!res.ok) {
          if (res.status === 403) {
            toast.error('Access Denied: Super Admin role required');
          } else {
            toast.error('Failed to load admin settings');
          }
          setLoading(false);
          return;
        }

        const data = await res.json();
        setWhatsappConfigs(data.whatsappConfigs || []);
        setOrganizations(data.organizations || []);
        setMetrics(data.metrics || { usersCount: 0, orgsCount: 0 });
        setFallbackConfigAccountId(
          data.settings?.fallback_whatsapp_account_id || null
        );
        if (data.settings?.feature_toggles) {
          setFeatureToggles(data.settings.feature_toggles);
        }
        // Load sandbox config if present (and has at least a phone_number_id)
        const sc = data.settings?.sandbox_config;
        const hasSandboxConfig = sc && (sc.phone_number_id || sc.access_token);
        if (hasSandboxConfig) {
          setSandboxPhoneNumberId(sc.phone_number_id || '');
          setSandboxWabaId(sc.waba_id || '');
          setSandboxAccessToken(sc.access_token ? '••••••••••••••••' : '');
          setSandboxVerifyToken(sc.verify_token || '');
          setSandboxDisplayName(sc.display_name || 'ConvoReal Sandbox');
          setSandboxEnabled(sc.enabled || false);
          setSandboxIsEditing(false);
        } else {
          // Auto-fill from the admin's own Official API config so they don't
          // have to duplicate credentials. Use the first official_api config
          // that has a phone_number_id as the default sandbox number.
          const officialConfigs = (data.whatsappConfigs || []).filter(
            (c: WhatsappConfig) =>
              c.integration_type === 'official_api' && c.phone_number_id
          );
          if (officialConfigs.length > 0) {
            const cfg = officialConfigs[0];
            setSandboxPhoneNumberId(cfg.phone_number_id || '');
            setSandboxEnabled(true);
            setSandboxIsEditing(true);
            const seenKey = 'sandbox_autofill_seen';
            if (typeof window !== 'undefined' && !readStored(seenKey)) {
              toast.info(
                'Sandbox credentials auto-filled from your Official API config. Review and save.'
              );
              writeStored(seenKey, '1');
            }
          } else {
            setSandboxIsEditing(true);
          }
        }
        // Check sandbox connection status
        try {
          const sbRes = await fetch('/api/admin/sandbox-config', {
            method: 'GET',
          });
          const sbData = await sbRes.json();
          if (sbData.connected) {
            setSandboxConnectionStatus('connected');
          } else if (sbData.message?.includes('not configured')) {
            setSandboxConnectionStatus('not_configured');
          } else {
            setSandboxConnectionStatus('disconnected');
          }
        } catch {
          setSandboxConnectionStatus('disconnected');
        }

        setLoading(false);
      } catch (err) {
        console.error('Error fetching admin settings:', err);
        toast.error('Internal server error loading settings');
        setLoading(false);
      }
    }

    if (!profileLoading && user) {
      fetchAdminData();
    }
  }, [user, profileLoading]);

  const refreshOrganizations = useCallback(async () => {
    const res = await fetch('/api/admin/settings');
    if (res.ok) {
      const data = await res.json();
      setOrganizations(data.organizations || []);
    }
  }, []);

  useEffect(() => {
    if (otpResendCountdown <= 0) return;
    const timer = setInterval(() => setOtpResendCountdown((c) => c - 1), 1000);
    return () => clearInterval(timer);
  }, [otpResendCountdown]);

  function closeOtpModal() {
    setPlanChangeOrg(null);
    setPlanChangeTarget(null);
    setOtpChallengeId(null);
    setOtpValues(Array(6).fill(''));
    setOtpError(null);
    setOtpResendCountdown(0);
  }

  async function handleIssueOtp(
    accountId: string,
    plan: string,
    isResend = false
  ) {
    setOtpSending(true);
    setOtpError(null);
    try {
      const res = await fetch(
        `/api/admin/organizations/${accountId}/plan/challenge`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ plan }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to send verification code');
      }
      setOtpChallengeId(data.challengeId);
      setOtpValues(Array(6).fill(''));
      setOtpResendCountdown(60);
      toast.success(
        isResend
          ? 'New code sent to your WhatsApp'
          : 'Verification code sent to your WhatsApp'
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send code');
      if (!isResend) closeOtpModal();
    } finally {
      setOtpSending(false);
    }
  }

  // Triggered from the plan <select> in the organizations table —
  // issues a WhatsApp OTP to the ACTING ADMIN's own phone before any
  // plan change is applied.
  async function handleRequestPlanChange(org: Organization, newPlan: string) {
    if (newPlan === org.plan) return;
    setPlanChangeOrg(org);
    setPlanChangeTarget(newPlan);
    await handleIssueOtp(org.id, newPlan);
  }

  async function handleVerifyPlanOtp(e: React.FormEvent) {
    e.preventDefault();
    if (!planChangeOrg || !planChangeTarget || !otpChallengeId) return;
    const code = otpValues.join('');
    if (code.length !== 6) return;

    setOtpVerifying(true);
    setOtpError(null);
    try {
      const res = await fetch(
        `/api/admin/organizations/${planChangeOrg.id}/plan`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            challengeId: otpChallengeId,
            code,
            plan: planChangeTarget,
          }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setOtpError(data.error || 'Verification failed');
        setOtpValues(Array(6).fill(''));
        return;
      }
      toast.success(
        `"${planChangeOrg.name}" moved to the ${PLAN_CONFIG[planChangeTarget as keyof typeof PLAN_CONFIG]?.name ?? planChangeTarget} plan`
      );
      closeOtpModal();
      await refreshOrganizations();
    } catch (err) {
      setOtpError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setOtpVerifying(false);
    }
  }

  const handleOtpChange = (index: number, val: string) => {
    const digit = val.replace(/\D/g, '');
    const nextOtp = [...otpValues];
    nextOtp[index] = digit.slice(-1);
    setOtpValues(nextOtp);

    if (digit && index < 5) {
      document.getElementById(`admin-otp-${index + 1}`)?.focus();
    }

    const finalOtp = nextOtp.join('');
    if (finalOtp.length === 6) {
      setTimeout(() => {
        const form = document.getElementById(
          'admin-otp-form'
        ) as HTMLFormElement | null;
        form?.requestSubmit();
      }, 50);
    }
  };

  const handleOtpKeyDown = (
    index: number,
    e: React.KeyboardEvent<HTMLInputElement>
  ) => {
    if (e.key === 'Backspace' && !otpValues[index] && index > 0) {
      const nextOtp = [...otpValues];
      nextOtp[index - 1] = '';
      setOtpValues(nextOtp);
      document.getElementById(`admin-otp-${index - 1}`)?.focus();
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasteData = e.clipboardData
      .getData('text')
      .replace(/\D/g, '')
      .slice(0, 6);
    if (pasteData.length > 0) {
      const newOtp = [...otpValues];
      pasteData.split('').forEach((digit, idx) => {
        if (idx < 6) newOtp[idx] = digit;
      });
      setOtpValues(newOtp);
      const targetIndex = Math.min(pasteData.length, 5);
      document.getElementById(`admin-otp-${targetIndex}`)?.focus();
    }
  };

  async function handleArchiveOrg(org: Organization) {
    try {
      setOrgActionId(org.id);
      const action = org.status === 'archived' ? 'reactivate' : 'archive';
      const res = await fetch(`/api/admin/organizations/${org.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Failed to update account status');
      }
      const label = action === 'archive' ? 'archived' : 'reactivated';
      toast.success(`Workspace "${org.name}" ${label} successfully`);
      await refreshOrganizations();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setOrgActionId(null);
    }
  }

  async function handleDeleteOrg(org: Organization) {
    setConfirmDeleteOrg(null);
    try {
      setOrgActionId(org.id);
      const res = await fetch(`/api/admin/organizations/${org.id}`, {
        method: 'DELETE',
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Failed to delete account');
      const loginsKept = d.membersRemoved - d.loginsDeleted;
      toast.success(`Workspace "${org.name}" permanently deleted`, {
        description:
          loginsKept > 0
            ? `Member logins not deleted: ${loginsKept}. Each is also used for Portfolio or another workspace, or could not be deleted.`
            : undefined,
      });
      await refreshOrganizations();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setOrgActionId(null);
    }
  }

  async function handleSaveSettings() {
    try {
      setSaving(true);
      const res = await fetch('/api/admin/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fallback_whatsapp_account_id: fallbackConfigAccountId,
          feature_toggles: featureToggles,
        }),
      });

      if (!res.ok) {
        throw new Error('Failed to update settings');
      }

      toast.success('Admin settings successfully updated');
    } catch (err) {
      console.error('Error saving settings:', err);
      toast.error('Failed to save settings changes');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveSandboxConfig() {
    try {
      setSaving(true);
      const payload: Record<string, unknown> = {
        phone_number_id: sandboxPhoneNumberId.trim() || null,
        waba_id: sandboxWabaId.trim() || null,
        verify_token: sandboxVerifyToken.trim() || null,
        display_name: sandboxDisplayName.trim() || 'ConvoReal Sandbox',
        enabled: sandboxEnabled,
      };
      // Only send token if it was changed (not masked)
      if (sandboxAccessToken && sandboxAccessToken !== '••••••••••••••••') {
        payload.access_token = sandboxAccessToken.trim();
      }

      const res = await fetch('/api/admin/sandbox-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to update sandbox config');
      }

      toast.success('Sandbox configuration saved successfully');
      if (typeof window !== 'undefined') {
        removeStored('sandbox_autofill_seen');
      }
    } catch (err) {
      console.error('Error saving sandbox config:', err);
      toast.error(
        err instanceof Error ? err.message : 'Failed to save sandbox config'
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleTestSandboxConnection() {
    try {
      setTestingSandbox(true);
      const res = await fetch('/api/admin/sandbox-config', { method: 'GET' });
      const data = await res.json();

      if (data.connected) {
        toast.success(
          `Sandbox connected: ${data.phone_info?.verified_name || 'API OK'}`
        );
      } else {
        toast.error(data.message || 'Sandbox connection failed');
      }
    } catch (err) {
      console.error('Error testing sandbox:', err);
      toast.error('Failed to test sandbox connection');
    } finally {
      setTestingSandbox(false);
    }
  }

  async function fetchSandboxAnalytics() {
    try {
      setSandboxAnalyticsLoading(true);
      const res = await fetch(
        '/api/admin/sandbox-tenants?include_expired=true'
      );
      if (!res.ok) throw new Error('Failed to fetch sandbox tenants');
      const data = await res.json();
      const tenants = (data.tenants || []) as Array<Record<string, unknown>>;
      setSandboxTenants(tenants);

      // Calculate stats
      const now = new Date().getTime();
      const active = tenants.filter((t) => {
        const endsAt = t.trial_ends_at as string | null;
        return endsAt ? new Date(endsAt).getTime() > now : true;
      });
      const expired = tenants.filter((t) => {
        const endsAt = t.trial_ends_at as string | null;
        return endsAt ? new Date(endsAt).getTime() <= now : false;
      });
      const totalMessages = tenants.reduce(
        (sum, t) => sum + ((t.sandbox_message_count as number) || 0),
        0
      );
      const migratedCount = tenants.filter(
        (t) => !!t.migrated_from_sandbox_at
      ).length;
      const totalCount = tenants.length;

      setSandboxStats({
        activeTrials: active.length,
        expiredTrials: expired.length,
        totalMessagesUsed: totalMessages,
        avgMessagesPerTenant:
          totalCount > 0 ? Math.round(totalMessages / totalCount) : 0,
        conversionRate:
          totalCount > 0 ? Math.round((migratedCount / totalCount) * 100) : 0,
      });
    } catch (err) {
      console.error('Error fetching sandbox analytics:', err);
      toast.error('Failed to load sandbox analytics');
    } finally {
      setSandboxAnalyticsLoading(false);
    }
  }

  if (loading) {
    return (
      <div className="flex h-96 items-center justify-center">
        <ConvoRealLoader size={26} label="Loading Admin Dashboard" />
      </div>
    );
  }

  const selectedFallback = whatsappConfigs.find(
    (c) => c.account_id === fallbackConfigAccountId
  );

  return (
    <div className="space-y-6">
      {/* Admin Title */}
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <Shield className="text-primary h-6 w-6" />
          <h1 className="text-2xl font-black tracking-tight text-white uppercase">
            Global Admin Control Center
          </h1>
        </div>
        <p className="text-sm text-slate-400">
          Manage system configurations, organizations, feature toggles, and
          dynamic fallbacks.
        </p>
      </div>

      {/* Admin Navigation Tabs */}
      <div className="flex gap-2 border-b border-slate-800">
        <button
          onClick={() => setActiveTab('overview')}
          className={`border-b-2 px-4 py-2.5 text-sm font-semibold transition-all ${
            activeTab === 'overview'
              ? 'border-primary bg-primary/5 text-white'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          Overview
        </button>
        <button
          onClick={() => setActiveTab('settings')}
          className={`border-b-2 px-4 py-2.5 text-sm font-semibold transition-all ${
            activeTab === 'settings'
              ? 'border-primary bg-primary/5 text-white'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          Fallback & Settings
        </button>
        <button
          onClick={() => setActiveTab('sandbox')}
          className={`border-b-2 px-4 py-2.5 text-sm font-semibold transition-all ${
            activeTab === 'sandbox'
              ? 'border-primary bg-primary/5 text-white'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          Sandbox Config
        </button>
        <button
          onClick={() => {
            setActiveTab('analytics');
            fetchSandboxAnalytics();
          }}
          className={`border-b-2 px-4 py-2.5 text-sm font-semibold transition-all ${
            activeTab === 'analytics'
              ? 'border-primary bg-primary/5 text-white'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          Sandbox Analytics
        </button>
        <button
          onClick={() => setActiveTab('organizations')}
          className={`border-b-2 px-4 py-2.5 text-sm font-semibold transition-all ${
            activeTab === 'organizations'
              ? 'border-primary bg-primary/5 text-white'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          Organizations
        </button>
        <button
          onClick={() => setActiveTab('extensions')}
          className={`border-b-2 px-4 py-2.5 text-sm font-semibold transition-all ${
            activeTab === 'extensions'
              ? 'border-primary bg-primary/5 text-white'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          Extensions
        </button>
        <button
          onClick={() => setActiveTab('marketplace')}
          className={`border-b-2 px-4 py-2.5 text-sm font-semibold transition-all ${
            activeTab === 'marketplace'
              ? 'border-primary bg-primary/5 text-white'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          Marketplace
        </button>
        <button
          onClick={() => setActiveTab('billing')}
          className={`border-b-2 px-4 py-2.5 text-sm font-semibold transition-all ${
            activeTab === 'billing'
              ? 'border-primary bg-primary/5 text-white'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          Billing
        </button>
        <button
          onClick={() => setActiveTab('bugs')}
          className={`border-b-2 px-4 py-2.5 text-sm font-semibold transition-all ${
            activeTab === 'bugs'
              ? 'border-primary bg-primary/5 text-white'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          Bugs
        </button>
        <button
          onClick={() => setActiveTab('signups')}
          className={`border-b-2 px-4 py-2.5 text-sm font-semibold transition-all ${
            activeTab === 'signups'
              ? 'border-primary bg-primary/5 text-white'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          Sign-ups
        </button>
        <button
          onClick={() => setActiveTab('demand')}
          className={`border-b-2 px-4 py-2.5 text-sm font-semibold transition-all ${
            activeTab === 'demand'
              ? 'border-primary bg-primary/5 text-white'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          Demand
        </button>
        <button
          onClick={() => setActiveTab('support')}
          className={`border-b-2 px-4 py-2.5 text-sm font-semibold transition-all ${
            activeTab === 'support'
              ? 'border-primary bg-primary/5 text-white'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          Support
        </button>
        <button
          onClick={() => setActiveTab('reports')}
          className={`border-b-2 px-4 py-2.5 text-sm font-semibold transition-all ${
            activeTab === 'reports'
              ? 'border-primary bg-primary/5 text-white'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          Reports
        </button>
        <button
          onClick={() => setActiveTab('guidance')}
          className={`border-b-2 px-4 py-2.5 text-sm font-semibold transition-all ${
            activeTab === 'guidance'
              ? 'border-primary bg-primary/5 text-white'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          Guidance values
        </button>
        <button
          onClick={() => setActiveTab('ai-keys')}
          className={`border-b-2 px-4 py-2.5 text-sm font-semibold transition-all ${
            activeTab === 'ai-keys'
              ? 'border-primary bg-primary/5 text-white'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          AI keys
        </button>
        <button
          onClick={() => setActiveTab('bot-replies')}
          className={`border-b-2 px-4 py-2.5 text-sm font-semibold transition-all ${
            activeTab === 'bot-replies'
              ? 'border-primary bg-primary/5 text-white'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          Bot replies
        </button>
      </div>

      {/* Tab Contents */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Metrics Grid */}
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
            <Card className="border-slate-700 bg-slate-900 ring-0 ring-transparent">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-semibold text-slate-400">
                  Total Users
                </CardTitle>
                <Users className="text-primary h-4 w-4" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-black text-white">
                  {metrics.usersCount}
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Platform-wide registered profiles
                </p>
              </CardContent>
            </Card>

            <Card className="border-slate-700 bg-slate-900 ring-0 ring-transparent">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-semibold text-slate-400">
                  Organizations
                </CardTitle>
                <Building className="text-primary h-4 w-4" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-black text-white">
                  {metrics.orgsCount}
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Active business tenants
                </p>
              </CardContent>
            </Card>

            <Card className="border-slate-700 bg-slate-900 ring-0 ring-transparent">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-semibold text-slate-400">
                  WhatsApp Senders
                </CardTitle>
                <Activity className="text-primary h-4 w-4" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-black text-white">
                  {whatsappConfigs.length}
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Configured account credentials
                </p>
              </CardContent>
            </Card>

            <Card className="border-slate-700 bg-slate-900 ring-0 ring-transparent">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-semibold text-slate-400">
                  Sandbox Status
                </CardTitle>
                {sandboxConnectionStatus === 'connected' ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                ) : sandboxConnectionStatus === 'loading' ? (
                  <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-amber-400" />
                )}
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-black text-white">
                  {sandboxConnectionStatus === 'connected' && (
                    <span className="text-emerald-400">Active</span>
                  )}
                  {sandboxConnectionStatus === 'disconnected' && (
                    <span className="text-amber-400">Disconnected</span>
                  )}
                  {sandboxConnectionStatus === 'not_configured' && (
                    <span className="text-slate-400">Not Configured</span>
                  )}
                  {sandboxConnectionStatus === 'loading' && (
                    <span className="text-slate-400">Checking...</span>
                  )}
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  {sandboxConnectionStatus === 'connected'
                    ? 'Shared sandbox number is ready for trial users'
                    : sandboxConnectionStatus === 'disconnected'
                      ? 'Sandbox config exists but Meta connection failed'
                      : sandboxConnectionStatus === 'not_configured'
                        ? 'Go to Sandbox Config tab to set up'
                        : 'Checking sandbox configuration...'}
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Current Fallback Status Alert */}
          {selectedFallback ? (
            <Alert className="border-emerald-600/30 bg-emerald-950/30 text-slate-200">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              <AlertTitle className="font-bold text-emerald-400">
                Active Fallback OTP Sender Configured
              </AlertTitle>
              <AlertDescription className="mt-1 text-xs text-slate-400">
                System OTP login codes will be sent from account:{' '}
                <strong className="text-slate-200">
                  {selectedFallback.owner_name} ({selectedFallback.owner_email})
                </strong>{' '}
                using method{' '}
                <strong className="text-slate-200">
                  {selectedFallback.integration_type}
                </strong>{' '}
                (Phone ID: {selectedFallback.phone_number_id || 'N/A'}).
              </AlertDescription>
            </Alert>
          ) : (
            <Alert className="border-amber-600/30 bg-amber-950/30 text-slate-200">
              <AlertTriangle className="h-4 w-4 text-amber-400" />
              <AlertTitle className="font-bold text-amber-400">
                No Explicit Fallback Sender Configured
              </AlertTitle>
              <AlertDescription className="mt-1 text-xs text-slate-400">
                The system is currently defaulting to the very first registered
                config row in the database. Go to the{' '}
                <button
                  onClick={() => setActiveTab('settings')}
                  className="text-primary cursor-pointer font-semibold underline"
                >
                  Fallback & Settings
                </button>{' '}
                tab to configure one explicitly.
              </AlertDescription>
            </Alert>
          )}
        </div>
      )}

      {activeTab === 'settings' && (
        <div className="max-w-3xl space-y-6">
          <Card className="border-slate-700 bg-slate-900 ring-0 ring-transparent">
            <CardHeader>
              <CardTitle className="text-base text-white">
                OTP Fallback Routing Configuration
              </CardTitle>
              <CardDescription className="text-slate-400">
                Choose which account&apos;s Meta credentials will send the
                system-wide login OTP verification codes.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <label className="text-sm font-semibold text-slate-300">
                  Selected Sender Account
                </label>
                <select
                  value={fallbackConfigAccountId || ''}
                  onChange={(e) =>
                    setFallbackConfigAccountId(e.target.value || null)
                  }
                  className="focus:ring-primary w-full cursor-pointer rounded-xl border border-slate-700 bg-slate-800 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:ring-1 focus:outline-none"
                >
                  <option value="">
                    -- No Fallback Config Selected (Use database default) --
                  </option>
                  {whatsappConfigs.map((cfg) => (
                    <option key={cfg.account_id} value={cfg.account_id}>
                      {cfg.owner_name} ({cfg.owner_email}) -{' '}
                      {cfg.integration_type.toUpperCase()} [ID:{' '}
                      {cfg.phone_number_id || 'N/A'}]
                    </option>
                  ))}
                </select>
                <p className="flex items-start gap-1.5 pt-1 text-xs leading-relaxed text-slate-500">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                  Ensure the selected sender account has an approved Utility
                  Template named{' '}
                  <code className="text-slate-300">whatsapp_otp</code> to
                  deliver OTP codes to Indian (+91) recipients without getting
                  blocked by Meta.
                </p>
              </div>
            </CardContent>
          </Card>

          <Card className="border-slate-700 bg-slate-900 ring-0 ring-transparent">
            <CardHeader>
              <CardTitle className="text-base text-white">
                Global Feature Toggles
              </CardTitle>
              <CardDescription className="text-slate-400">
                Enable or disable specific modules and trials globally across
                the platform.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Toggle Self-registration */}
              <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/40 p-3">
                <div className="space-y-0.5">
                  <div className="text-sm font-semibold text-white">
                    Self Sign-up Registration
                  </div>
                  <p className="text-xs text-slate-500">
                    Allow new clients to create accounts on this Engine
                    instance.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={featureToggles.selfRegistrationEnabled}
                  onChange={(e) =>
                    setFeatureToggles((prev) => ({
                      ...prev,
                      selfRegistrationEnabled: e.target.checked,
                    }))
                  }
                  className="text-primary h-4 w-4 cursor-pointer rounded border-slate-700 bg-slate-800 focus:ring-0 focus:ring-offset-0"
                />
              </div>

              {/* Toggle Sandbox mode */}
              <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/40 p-3">
                <div className="space-y-0.5">
                  <div className="text-sm font-semibold text-white">
                    Sandbox Mode Trials
                  </div>
                  <p className="text-xs text-slate-500">
                    Enable 7-day sandbox trials for new connections.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={featureToggles.sandboxTrialsEnabled}
                  onChange={(e) =>
                    setFeatureToggles((prev) => ({
                      ...prev,
                      sandboxTrialsEnabled: e.target.checked,
                    }))
                  }
                  className="text-primary h-4 w-4 cursor-pointer rounded border-slate-700 bg-slate-800 focus:ring-0 focus:ring-offset-0"
                />
              </div>
            </CardContent>
          </Card>

          <div className="flex items-center gap-2">
            <Button
              onClick={handleSaveSettings}
              disabled={saving}
              className="rounded-xl px-5"
            >
              {saving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Saving Settings...
                </>
              ) : (
                <>
                  <Save className="h-4 w-4" />
                  Save Admin Settings
                </>
              )}
            </Button>
          </div>
        </div>
      )}

      {activeTab === 'sandbox' && (
        <div className="max-w-3xl space-y-6">
          <Card className="border-slate-700 bg-slate-900 ring-0 ring-transparent">
            <CardHeader>
              <CardTitle className="text-base text-white">
                Shared Sandbox WhatsApp Configuration
              </CardTitle>
              <CardDescription className="text-slate-400">
                Configure the system-wide WhatsApp Business number that all
                sandbox trial tenants will share. This requires a dedicated Meta
                Cloud API phone number.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Edit mode banner */}
              {!sandboxIsEditing && sandboxPhoneNumberId && (
                <div className="flex items-center justify-between rounded-xl border border-amber-800/40 bg-amber-950/20 p-3">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-amber-400" />
                    <span className="text-xs text-amber-300">
                      Sandbox config is saved and active. Click Edit to modify.
                    </span>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setSandboxIsEditing(true)}
                    className="rounded-lg border-amber-700/50 text-xs text-amber-300 hover:bg-amber-900/30 hover:text-white"
                  >
                    Edit
                  </Button>
                </div>
              )}

              {/* Enable Toggle */}
              <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/40 p-3">
                <div className="space-y-0.5">
                  <div className="text-sm font-semibold text-white">
                    Enable Sandbox Mode
                  </div>
                  <p className="text-xs text-slate-500">
                    Allow users to start 7-day sandbox trials.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={sandboxEnabled}
                  disabled={!sandboxIsEditing}
                  onChange={(e) => setSandboxEnabled(e.target.checked)}
                  className="text-primary h-4 w-4 cursor-pointer rounded border-slate-700 bg-slate-800 focus:ring-0 focus:ring-offset-0 disabled:cursor-not-allowed disabled:opacity-50"
                />
              </div>

              {/* Auto-fill from Official API */}
              {sandboxIsEditing &&
                whatsappConfigs.filter(
                  (c) =>
                    c.integration_type === 'official_api' && c.phone_number_id
                ).length > 0 && (
                  <div className="rounded-xl border border-blue-800/40 bg-blue-950/20 p-3">
                    <p className="mb-2 text-xs text-blue-300">
                      We detected your Official API credentials. You can
                      auto-fill the sandbox config with the same number.
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const cfg = whatsappConfigs.find(
                          (c) =>
                            c.integration_type === 'official_api' &&
                            c.phone_number_id
                        );
                        if (cfg) {
                          setSandboxPhoneNumberId(cfg.phone_number_id || '');
                          setSandboxWabaId(cfg.waba_id || '');
                          setSandboxVerifyToken(cfg.verify_token || '');
                          setSandboxEnabled(true);
                          toast.success(
                            'Auto-filled from your Official API config. Add token and save.'
                          );
                        }
                      }}
                      className="rounded-lg border-blue-700/50 text-xs text-blue-300 hover:bg-blue-900/30 hover:text-white"
                    >
                      Use My Official API Credentials
                    </Button>
                  </div>
                )}

              <div className="space-y-2">
                <label className="text-sm font-semibold text-slate-300">
                  Display Name
                </label>
                <ClearableInput
                  type="text"
                  value={sandboxDisplayName}
                  disabled={!sandboxIsEditing}
                  onChange={(e) => setSandboxDisplayName(e.target.value)}
                  placeholder="ConvoReal Sandbox"
                  className="focus:ring-primary w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:ring-1 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-900 disabled:opacity-50"
                />
                <p className="text-xs text-slate-500">
                  This name appears to leads when they receive messages from the
                  shared number.
                </p>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-semibold text-slate-300">
                  Phone Number ID
                </label>
                <ClearableInput
                  type="text"
                  value={sandboxPhoneNumberId}
                  disabled={!sandboxIsEditing}
                  onChange={(e) => setSandboxPhoneNumberId(e.target.value)}
                  placeholder="e.g. 100234567890123"
                  className="focus:ring-primary w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:ring-1 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-900 disabled:opacity-50"
                />
              </div>

              <div className="space-y-2">
                <label className="text-sm font-semibold text-slate-300">
                  WABA ID (Optional)
                </label>
                <ClearableInput
                  type="text"
                  value={sandboxWabaId}
                  disabled={!sandboxIsEditing}
                  onChange={(e) => setSandboxWabaId(e.target.value)}
                  placeholder="e.g. 100234567890456"
                  className="focus:ring-primary w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:ring-1 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-900 disabled:opacity-50"
                />
              </div>

              <div className="space-y-2">
                <label className="text-sm font-semibold text-slate-300">
                  Permanent Access Token
                </label>
                <ClearableInput
                  type="password"
                  value={sandboxAccessToken}
                  disabled={!sandboxIsEditing}
                  onChange={(e) => setSandboxAccessToken(e.target.value)}
                  placeholder={
                    sandboxIsEditing
                      ? 'Enter Meta access token'
                      : '••••••••••••••••'
                  }
                  className="focus:ring-primary w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:ring-1 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-900 disabled:opacity-50"
                />
                <p className="text-xs text-slate-500">
                  {sandboxIsEditing
                    ? 'This token will be encrypted before storage.'
                    : 'Token is hidden. Click Edit to update.'}
                </p>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-semibold text-slate-300">
                  Webhook Verify Token
                </label>
                <ClearableInput
                  type="text"
                  value={sandboxVerifyToken}
                  disabled={!sandboxIsEditing}
                  onChange={(e) => setSandboxVerifyToken(e.target.value)}
                  placeholder="Create a custom verify token"
                  className="focus:ring-primary w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:ring-1 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-900 disabled:opacity-50"
                />
                <p className="text-xs text-slate-500">
                  Must match the verify token configured in Meta webhook
                  settings for this number.
                </p>
              </div>
            </CardContent>
          </Card>

          <div className="flex items-center gap-3">
            <Button
              onClick={handleSaveSandboxConfig}
              disabled={saving}
              className="rounded-xl px-5"
            >
              {saving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Save className="h-4 w-4" />
                  Save Sandbox Config
                </>
              )}
            </Button>
            <Button
              variant="outline"
              onClick={handleTestSandboxConnection}
              disabled={testingSandbox}
              className="rounded-xl border-slate-700 px-5 text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              {testingSandbox ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Testing...
                </>
              ) : (
                <>
                  <Activity className="h-4 w-4" />
                  Test Connection
                </>
              )}
            </Button>
          </div>

          <Alert className="border-blue-600/30 bg-blue-950/30 text-slate-200">
            <Info className="h-4 w-4 text-blue-400" />
            <AlertTitle className="font-bold text-blue-400">
              Important Configuration Notes
            </AlertTitle>
            <AlertDescription className="mt-1 space-y-1 text-xs text-slate-400">
              <p>
                1. This phone number must be dedicated to sandbox use and not
                used by any tenant directly.
              </p>
              <p>
                2. Ensure Meta webhooks for this number point to:{' '}
                <code className="text-slate-300">
                  {typeof window !== 'undefined' ? window.location.origin : ''}
                  /api/whatsapp/webhook
                </code>
              </p>
              <p>
                3. All sandbox conversations are billed to this account. Monitor
                usage and costs carefully.
              </p>
              <p>
                4. Maximum 5 unique recipient numbers can be added per Meta test
                number in sandbox mode.
              </p>
            </AlertDescription>
          </Alert>
        </div>
      )}

      {activeTab === 'analytics' && (
        <div className="space-y-6">
          {/* Stats Grid */}
          <div className="grid grid-cols-1 gap-6 md:grid-cols-4">
            <Card className="border-slate-700 bg-slate-900 ring-0 ring-transparent">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-semibold text-slate-400">
                  Active Trials
                </CardTitle>
                <Activity className="h-4 w-4 text-emerald-400" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-black text-white">
                  {sandboxStats.activeTrials}
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Currently active sandbox tenants
                </p>
              </CardContent>
            </Card>

            <Card className="border-slate-700 bg-slate-900 ring-0 ring-transparent">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-semibold text-slate-400">
                  Expired Trials
                </CardTitle>
                <AlertTriangle className="h-4 w-4 text-amber-400" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-black text-white">
                  {sandboxStats.expiredTrials}
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Trials that have ended
                </p>
              </CardContent>
            </Card>

            <Card className="border-slate-700 bg-slate-900 ring-0 ring-transparent">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-semibold text-slate-400">
                  Messages Used
                </CardTitle>
                <Users className="h-4 w-4 text-blue-400" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-black text-white">
                  {sandboxStats.totalMessagesUsed}
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Avg {sandboxStats.avgMessagesPerTenant} per tenant
                </p>
              </CardContent>
            </Card>

            <Card className="border-slate-700 bg-slate-900 ring-0 ring-transparent">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-semibold text-slate-400">
                  Conversion Rate
                </CardTitle>
                <CheckCircle2 className="text-primary h-4 w-4" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-black text-white">
                  {sandboxStats.conversionRate}%
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Upgraded to Official API
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Sandbox Tenants Table */}
          <Card className="border-slate-700 bg-slate-900 ring-0 ring-transparent">
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle className="text-base text-white">
                  Sandbox Tenants
                </CardTitle>
                <CardDescription className="text-slate-400">
                  All sandbox accounts and their usage statistics.
                </CardDescription>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={fetchSandboxAnalytics}
                disabled={sandboxAnalyticsLoading}
                className="border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white"
              >
                {sandboxAnalyticsLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Activity className="h-4 w-4" />
                )}
                Refresh
              </Button>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto rounded-xl border border-slate-800">
                <table className="w-full border-collapse text-left text-sm text-slate-300">
                  <thead className="border-slate-850 border-b bg-slate-950/50 text-xs font-bold tracking-wider text-slate-400 uppercase">
                    <tr>
                      <th className="px-4 py-3">Code</th>
                      <th className="px-4 py-3">Owner</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Messages</th>
                      <th className="px-4 py-3">Expiry</th>
                      <th className="px-4 py-3">Contacts</th>
                      <th className="px-4 py-3">Migrated</th>
                    </tr>
                  </thead>
                  <tbody className="divide-slate-850 divide-y">
                    {sandboxTenants.map((tenant: Record<string, unknown>) => {
                      const owner = tenant.owner as
                        Record<string, unknown> | undefined;
                      const stats = tenant.stats as
                        Record<string, number> | undefined;
                      const isExpired = tenant.trial_ends_at
                        ? new Date(tenant.trial_ends_at as string).getTime() <=
                          Date.now()
                        : false;
                      const isMigrated = !!tenant.migrated_from_sandbox_at;

                      return (
                        <tr
                          key={tenant.account_id as string}
                          className="hover:bg-slate-950/20"
                        >
                          <td className="px-4 py-3">
                            <code className="text-primary bg-primary/10 rounded px-2 py-1 font-mono text-xs">
                              #{(tenant.sandbox_code as string) || 'N/A'}
                            </code>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-medium text-white">
                              {(owner?.full_name as string) || 'Unknown'}
                            </div>
                            <div className="text-xs text-slate-500">
                              {(owner?.email as string) || ''}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            {isMigrated ? (
                              <span className="inline-flex items-center gap-1 rounded bg-blue-400/10 px-2 py-1 text-xs font-medium text-blue-400">
                                <CheckCircle2 className="size-3" />
                                Migrated
                              </span>
                            ) : isExpired ? (
                              <span className="inline-flex items-center gap-1 rounded bg-red-400/10 px-2 py-1 text-xs font-medium text-red-400">
                                <AlertTriangle className="size-3" />
                                Expired
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded bg-emerald-400/10 px-2 py-1 text-xs font-medium text-emerald-400">
                                <Activity className="size-3" />
                                Active
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <div className="text-white">
                              {(tenant.sandbox_message_count as number) || 0} /{' '}
                              {(tenant.sandbox_message_limit as number) || 50}
                            </div>
                            <div className="mt-1 h-1.5 w-24 overflow-hidden rounded-full bg-slate-800">
                              <div
                                className="bg-primary h-full rounded-full"
                                style={{
                                  width: `${Math.min(100, (((tenant.sandbox_message_count as number) || 0) / ((tenant.sandbox_message_limit as number) || 50)) * 100)}%`,
                                }}
                              />
                            </div>
                          </td>
                          <td className="px-4 py-3 text-xs">
                            {tenant.trial_ends_at
                              ? new Date(
                                  tenant.trial_ends_at as string
                                ).toLocaleDateString()
                              : 'N/A'}
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-400">
                            {stats?.contacts || 0}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            {isMigrated ? (
                              <span className="text-blue-400">
                                {new Date(
                                  tenant.migrated_from_sandbox_at as string
                                ).toLocaleDateString()}
                              </span>
                            ) : (
                              <span className="text-slate-500">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {/* Sibling of the table, not a colSpan cell — a block
                    sibling sizes to the scroll container's VISIBLE
                    width, so the text centers on screen even when the
                    table overflows horizontally on mobile. */}
                {sandboxTenants.length === 0 && (
                  <div className="px-6 py-12 text-center text-slate-500">
                    {sandboxAnalyticsLoading
                      ? 'Loading...'
                      : 'No sandbox tenants found.'}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {activeTab === 'organizations' && (
        <>
          <Card className="border-slate-700 bg-slate-900 ring-0 ring-transparent">
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base text-white">
                    Registered Engine Tenants
                  </CardTitle>
                  <CardDescription className="text-slate-400">
                    Manage all organizations on the platform. Archive inactive
                    accounts or permanently delete after archiving.
                  </CardDescription>
                </div>
                <button
                  onClick={refreshOrganizations}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-300 transition-colors hover:bg-slate-700 hover:text-white"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Refresh
                </button>
              </div>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto rounded-xl border border-slate-800">
                <table className="w-full border-collapse text-left text-sm text-slate-300">
                  <thead className="border-b border-slate-800 bg-slate-950/50 text-xs font-bold tracking-wider text-slate-400 uppercase">
                    <tr>
                      <th className="px-6 py-4">Organization Name</th>
                      <th className="px-6 py-4">Owner</th>
                      <th className="px-6 py-4">Status</th>
                      <th className="px-6 py-4">Plan</th>
                      <th className="px-6 py-4">Created</th>
                      <th
                        className="px-6 py-4"
                        aria-sort={
                          lastActiveSort === 'desc'
                            ? 'descending'
                            : lastActiveSort === 'asc'
                              ? 'ascending'
                              : 'none'
                        }
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setLastActiveSort(
                              nextLastActiveSort(lastActiveSort)
                            )
                          }
                          title={
                            lastActiveSort === 'desc'
                              ? 'Most recently active first'
                              : lastActiveSort === 'asc'
                                ? 'Least recently active first'
                                : 'Sort by last active'
                          }
                          className={`inline-flex items-center gap-1 font-bold tracking-wider uppercase transition-colors hover:text-white ${
                            lastActiveSort ? 'text-white' : ''
                          }`}
                        >
                          Last Active
                          {lastActiveSort === 'desc' ? (
                            <ArrowDown className="text-primary size-3" />
                          ) : lastActiveSort === 'asc' ? (
                            <ArrowUp className="text-primary size-3" />
                          ) : (
                            <ArrowUpDown className="size-3 text-slate-600" />
                          )}
                        </button>
                      </th>
                      <th className="px-6 py-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {sortedOrganizations.map((org) => {
                      const isActioning = orgActionId === org.id;
                      const isArchived = org.status === 'archived';
                      return (
                        <tr
                          key={org.id}
                          className={`transition-colors hover:bg-slate-950/30 ${isArchived ? 'opacity-70' : ''}`}
                        >
                          <td className="px-6 py-4">
                            <div className="font-bold text-white">
                              {org.name || 'Personal Account'}
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            <div className="text-sm text-slate-200">
                              {org.owner_name}
                            </div>
                            <div className="text-xs text-slate-500">
                              {org.owner_email}
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            {isArchived ? (
                              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-400">
                                <Archive className="h-3 w-3" />
                                Archived
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-400">
                                <CheckCircle2 className="h-3 w-3" />
                                Active
                              </span>
                            )}
                            {isArchived && org.archived_at && (
                              <div className="mt-1 text-xs text-slate-500">
                                {new Date(org.archived_at).toLocaleDateString()}
                              </div>
                            )}
                          </td>
                          <td className="px-6 py-4">
                            <select
                              value={org.plan}
                              disabled={
                                isActioning ||
                                otpSending ||
                                planChangeOrg?.id === org.id
                              }
                              onChange={(e) =>
                                handleRequestPlanChange(org, e.target.value)
                              }
                              title="Change plan (requires WhatsApp OTP confirmation)"
                              className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 disabled:opacity-50"
                            >
                              {PLAN_ORDER.map((p) => (
                                <option key={p} value={p}>
                                  {PLAN_CONFIG[p].name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-6 py-4 text-xs text-slate-500">
                            {new Date(org.created_at).toLocaleDateString()}
                          </td>
                          <td
                            className="px-6 py-4 text-xs text-slate-500"
                            title={
                              org.last_active_at
                                ? new Date(org.last_active_at).toLocaleString()
                                : undefined
                            }
                          >
                            {org.last_active_at
                              ? formatDistanceToNow(
                                  new Date(org.last_active_at),
                                  { addSuffix: true }
                                )
                              : org.last_active_at === null
                                ? 'Never'
                                : '—'}
                          </td>
                          <td className="px-6 py-4">
                            <div className="flex items-center justify-end gap-2">
                              {/* Archive / Reactivate */}
                              <button
                                onClick={() => handleArchiveOrg(org)}
                                disabled={isActioning}
                                title={
                                  isArchived
                                    ? 'Reactivate workspace'
                                    : 'Archive workspace'
                                }
                                className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                                  isArchived
                                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20'
                                    : 'border-amber-500/30 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20'
                                }`}
                              >
                                {isActioning ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : isArchived ? (
                                  <ArchiveRestore className="h-3 w-3" />
                                ) : (
                                  <Archive className="h-3 w-3" />
                                )}
                                {isArchived ? 'Reactivate' : 'Archive'}
                              </button>

                              {/* Delete — only enabled when archived */}
                              <button
                                onClick={() => setConfirmDeleteOrg(org)}
                                disabled={!isArchived || isActioning}
                                title={
                                  isArchived
                                    ? 'Permanently delete workspace'
                                    : 'Archive before deleting'
                                }
                                className="flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-400 transition-colors hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-30"
                              >
                                <Trash2 className="h-3 w-3" />
                                Delete
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {/* Sibling of the table for on-screen centering — see
                    the sandbox-tenants empty state above. */}
                {organizations.length === 0 && (
                  <div className="px-6 py-12 text-center text-slate-500">
                    No organizations found in database.
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Confirm Delete Modal */}
          {confirmDeleteOrg && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm">
              <div className="mx-4 flex w-full max-w-md flex-col gap-4 rounded-2xl border border-red-500/30 bg-slate-900/95 p-6 shadow-2xl">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-red-500/30 bg-red-500/15">
                    <Trash2 className="h-5 w-5 text-red-400" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-white">
                      Permanently Delete Workspace
                    </h3>
                    <p className="text-xs text-slate-400">
                      This action cannot be undone
                    </p>
                  </div>
                </div>

                <div className="space-y-2 rounded-xl border border-slate-700 bg-slate-800/60 p-4">
                  <p className="text-sm font-medium text-slate-200">
                    {confirmDeleteOrg.name || 'Personal Account'}
                  </p>
                  <p className="text-xs text-slate-400">
                    {confirmDeleteOrg.owner_email}
                  </p>
                </div>

                <p className="text-sm leading-relaxed text-slate-400">
                  All contacts, properties, messages, automations, and
                  configurations belonging to this workspace will be{' '}
                  <strong className="text-white">permanently deleted</strong>{' '}
                  and cannot be recovered. Its members&apos; logins are deleted
                  too, except any that is also used for Portfolio or another
                  workspace.
                </p>

                <div className="flex gap-3 pt-1">
                  <button
                    onClick={() => setConfirmDeleteOrg(null)}
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm font-medium text-slate-300 transition-colors hover:bg-slate-700 hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={() => handleDeleteOrg(confirmDeleteOrg)}
                    className="flex-1 rounded-lg border border-red-500/40 bg-red-500/15 px-4 py-2.5 text-sm font-bold text-red-400 transition-colors hover:bg-red-500/25"
                  >
                    Delete Permanently
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Plan-Change OTP Modal — WhatsApp step-up before an admin
              plan override is applied. */}
          {planChangeOrg && planChangeTarget && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm">
              <div className="border-primary/30 mx-4 flex w-full max-w-md flex-col gap-4 rounded-2xl border bg-slate-900/95 p-6 shadow-2xl">
                <div className="flex items-center gap-3">
                  <div className="bg-primary/15 border-primary/30 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border">
                    <ShieldCheck className="text-primary h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-white">
                      Confirm Plan Change
                    </h3>
                    <p className="text-xs text-slate-400">
                      Verify with the code sent to your WhatsApp
                    </p>
                  </div>
                </div>

                <div className="space-y-1 rounded-xl border border-slate-700 bg-slate-800/60 p-4">
                  <p className="text-sm font-medium text-slate-200">
                    {planChangeOrg.name || 'Personal Account'}
                  </p>
                  <p className="text-xs text-slate-400">
                    {PLAN_CONFIG[planChangeOrg.plan as keyof typeof PLAN_CONFIG]
                      ?.name ?? planChangeOrg.plan}
                    {' → '}
                    <span className="text-primary font-semibold">
                      {PLAN_CONFIG[planChangeTarget as keyof typeof PLAN_CONFIG]
                        ?.name ?? planChangeTarget}
                    </span>
                  </p>
                </div>

                {otpSending && !otpChallengeId ? (
                  <div className="flex items-center justify-center gap-2 py-4 text-sm text-slate-400">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Sending code to your WhatsApp…
                  </div>
                ) : (
                  <form
                    id="admin-otp-form"
                    onSubmit={handleVerifyPlanOtp}
                    className="flex flex-col gap-4"
                  >
                    <div className="flex flex-col gap-2">
                      <Label className="text-xs font-bold text-slate-300">
                        Verification Code
                      </Label>
                      <div className="flex justify-between gap-2">
                        {Array.from({ length: 6 }).map((_, idx) => (
                          <input
                            key={idx}
                            id={`admin-otp-${idx}`}
                            type="text"
                            pattern="\d*"
                            inputMode="numeric"
                            maxLength={1}
                            value={otpValues[idx]}
                            onChange={(e) =>
                              handleOtpChange(idx, e.target.value)
                            }
                            onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                            onPaste={idx === 0 ? handleOtpPaste : undefined}
                            disabled={otpVerifying}
                            className="focus:border-primary focus:ring-primary/30 h-11 w-11 rounded-xl border border-slate-700 bg-slate-950 text-center text-lg font-bold text-white transition-all outline-none focus:ring-1 disabled:opacity-50"
                          />
                        ))}
                      </div>
                      {otpError && (
                        <p className="text-xs font-medium text-red-400">
                          {otpError}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-between px-1 text-xs font-semibold">
                      <span className="text-slate-500">
                        Didn&apos;t receive the code?
                      </span>
                      {otpResendCountdown > 0 ? (
                        <span className="font-mono text-slate-400">
                          Resend in {otpResendCountdown}s
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            handleIssueOtp(
                              planChangeOrg.id,
                              planChangeTarget,
                              true
                            )
                          }
                          disabled={otpSending}
                          className="text-primary cursor-pointer border-0 bg-transparent p-0 font-bold hover:underline disabled:opacity-50"
                        >
                          Resend code
                        </button>
                      )}
                    </div>

                    <div className="flex gap-3 pt-1">
                      <button
                        type="button"
                        onClick={closeOtpModal}
                        className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm font-medium text-slate-300 transition-colors hover:bg-slate-700 hover:text-white"
                      >
                        <ArrowLeft className="h-3.5 w-3.5" />
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={
                          otpVerifying || otpValues.join('').length !== 6
                        }
                        className="border-primary/40 bg-primary/15 hover:bg-primary/25 text-primary flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-4 py-2.5 text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {otpVerifying && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        )}
                        Verify & Apply
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {activeTab === 'extensions' && <ExtensionsTab />}

      {activeTab === 'marketplace' && <MarketplaceTab />}

      {activeTab === 'billing' && <BillingTab />}

      {activeTab === 'bugs' && <BugsTab />}

      {activeTab === 'signups' && <SignupFunnelTab />}

      {activeTab === 'demand' && <DemandTab />}

      {activeTab === 'support' && <SupportTab />}

      {activeTab === 'reports' && <ContentReportsTab />}

      {activeTab === 'guidance' && <GuidanceValuesTab />}

      {activeTab === 'ai-keys' && <AiKeysTab />}

      {activeTab === 'bot-replies' && <BotRepliesTab />}
    </div>
  );
}
