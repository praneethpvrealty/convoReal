import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';

import { apiFetch } from './api';
import { useAuthStore } from './auth-store';
import { queryClient } from './query';
import { supabase, uniqueChannel } from './supabase';

export interface CreditsState {
  total: number;
  isLoading: boolean;
}

/**
 * Mobile mirror of the web's useCredits (src/hooks/useCredits.ts):
 * the account's credit balance, kept live via a Realtime UPDATE
 * subscription on credit_wallets. Read through the API, not the table,
 * because that read refills a month that has come due. The plan's
 * gated-burn rule: at 0, AI-assisted actions lock and purchasing
 * happens on the web.
 */
export function useCredits(): CreditsState {
  const accountId = useAuthStore((s) => s.profile?.account_id);

  const { data, isLoading } = useQuery({
    queryKey: ['credits', accountId],
    enabled: Boolean(accountId),
    queryFn: async () =>
      (await apiFetch<{ total: number }>('/api/billing/credits')).total,
  });

  useEffect(() => {
    if (!accountId) return;
    // Unique name: this hook mounts in Inbox AND Settings concurrently.
    const channel = supabase
      .channel(uniqueChannel(`credits:${accountId}`))
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'credit_wallets',
          filter: `account_id=eq.${accountId}`,
        },
        () => {
          queryClient.invalidateQueries({ queryKey: ['credits', accountId] });
          queryClient.invalidateQueries({ queryKey: ['wallet'] });
        }
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [accountId]);

  return { total: data ?? 0, isLoading };
}
