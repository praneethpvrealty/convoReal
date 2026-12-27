'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatDistanceToNowStrict } from 'date-fns';
import { MessageCircle } from 'lucide-react';

import { ConvoRealLoader } from '@/components/ui/convoreal-loader';
import { cn } from '@/lib/utils';
import {
  ACTIVATION_STEP_LABEL,
  whatsappLink,
  type AccountActivation,
  type ActivationStep,
} from '@/lib/admin/account-activation';

const STEP_STYLE: Record<ActivationStep, string> = {
  add_listing: 'border-rose-500/30 bg-rose-500/15 text-rose-400',
  add_contacts: 'border-amber-500/30 bg-amber-500/15 text-amber-400',
  connect_whatsapp: 'border-amber-500/30 bg-amber-500/15 text-amber-400',
  come_back: 'border-slate-600/40 bg-slate-700/40 text-slate-300',
  active: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-400',
};

async function fetchActivation(): Promise<AccountActivation[]> {
  const res = await fetch('/api/admin/account-activation');
  const json = (await res.json()) as {
    data?: AccountActivation[];
    error?: string;
  };
  if (!res.ok || !json.data) {
    throw new Error(json.error || 'Could not load account activation');
  }
  return json.data;
}

export default function StalledAccountsSection() {
  const [showActive, setShowActive] = useState(false);
  const { data, isPending, isError, error } = useQuery({
    queryKey: ['admin', 'account-activation'],
    queryFn: fetchActivation,
  });
  const counts = useMemo(() => {
    const all = data ?? [];
    const stalled = all.filter((a) => a.step !== 'active').length;
    return { stalled, active: all.length - stalled };
  }, [data]);
  const shown = (data ?? []).filter((a) => showActive || a.step !== 'active');

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <p className="text-[10px] font-black tracking-widest text-slate-500 uppercase">
          Stalled accounts
        </p>
        {data && (
          <span className="text-xs text-slate-500">
            {counts.stalled} stalled · {counts.active} active
          </span>
        )}
        <label className="ml-auto flex items-center gap-1.5 text-xs text-slate-400">
          <input
            type="checkbox"
            checked={showActive}
            onChange={(e) => setShowActive(e.target.checked)}
          />
          Show active accounts
        </label>
      </div>

      {isPending ? (
        <div className="flex h-40 items-center justify-center">
          <ConvoRealLoader size={22} label="Loading accounts" />
        </div>
      ) : isError ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">
          {error.message}
        </p>
      ) : shown.length === 0 ? (
        <p className="rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-center text-sm text-slate-400">
          No stalled accounts.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/50">
          <table className="w-full text-left text-sm text-slate-300">
            <thead className="text-[11px] tracking-wide text-slate-500 uppercase">
              <tr className="border-b border-slate-800">
                <th className="px-4 py-2.5 font-semibold">Account</th>
                <th className="px-4 py-2.5 font-semibold">Stuck at</th>
                <th className="px-4 py-2.5 text-right font-semibold">
                  Listings
                </th>
                <th className="px-4 py-2.5 text-right font-semibold">
                  Contacts
                </th>
                <th className="px-4 py-2.5 font-semibold">Last active</th>
                <th className="px-4 py-2.5 font-semibold">Signed up</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {shown.map((a) => {
                const wa = whatsappLink(a.ownerPhone);
                return (
                  <tr
                    key={a.accountId}
                    className="border-b border-slate-800/60 last:border-0"
                  >
                    <td className="px-4 py-2.5">
                      <p className="font-semibold text-white">
                        {a.accountName}
                      </p>
                      <p className="text-xs text-slate-500">
                        {a.ownerName ?? 'No owner'}
                        {a.ownerEmail ? ` · ${a.ownerEmail}` : ''}
                      </p>
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={cn(
                          'rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-wide whitespace-nowrap uppercase',
                          STEP_STYLE[a.step]
                        )}
                      >
                        {ACTIVATION_STEP_LABEL[a.step]}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {a.properties}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {a.contacts}
                    </td>
                    <td className="px-4 py-2.5 text-xs whitespace-nowrap text-slate-400">
                      {a.lastActiveAt
                        ? formatDistanceToNowStrict(new Date(a.lastActiveAt), {
                            addSuffix: true,
                          })
                        : 'Never'}
                    </td>
                    <td className="px-4 py-2.5 text-xs whitespace-nowrap text-slate-400">
                      {formatDistanceToNowStrict(new Date(a.createdAt), {
                        addSuffix: true,
                      })}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {wa && (
                        <a
                          href={wa}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 px-2 py-1 text-xs font-semibold text-emerald-400 hover:bg-emerald-500/10"
                        >
                          <MessageCircle className="size-3.5" />
                          WhatsApp
                        </a>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-xs text-slate-600">
        Stuck at is the first missing step in order: a listing, a contact,
        WhatsApp connected, then a sign-in within the last 14 days.
      </p>
    </div>
  );
}
