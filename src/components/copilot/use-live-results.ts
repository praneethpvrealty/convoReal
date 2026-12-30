'use client';

import { useCallback, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { LiveResult } from '@/lib/copilot/live/protocol';
import {
  editLiveResults,
  LIVE_HISTORY_PATH,
  LIVE_HISTORY_QUERY,
  mergeLiveResults,
  rememberLiveResult,
  type LiveResultEntry,
} from '@/lib/copilot/live/results';

const QUERY_KEY = [LIVE_HISTORY_QUERY];

/**
 * Helper Live's last results: this session's, then those the server kept.
 * Mobile parity: mobile/lib/use-live-results.ts.
 */
export function useLiveResults(live: boolean) {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<LiveResultEntry[]>([]);
  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: async ({ signal }) => {
      const res = await fetch(LIVE_HISTORY_PATH, { signal });
      if (!res.ok) throw new Error('Could not load earlier results');
      return ((await res.json()) as { data: LiveResultEntry[] }).data;
    },
    enabled: live,
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: 1,
  });
  const liveResults = useMemo(
    () => mergeLiveResults(session, data ?? []),
    [session, data]
  );
  const addLiveResult = useCallback(
    (entry: LiveResultEntry) =>
      setSession((entries) => rememberLiveResult(entries, entry)),
    []
  );
  const editLiveResult = useCallback(
    (edit: (result: LiveResult, index: number) => LiveResult) =>
      setSession((entries) =>
        editLiveResults(mergeLiveResults(entries, data ?? []), edit)
      ),
    [data]
  );
  const clearLiveResults = useCallback(async () => {
    await queryClient.cancelQueries({ queryKey: QUERY_KEY });
    const res = await fetch(LIVE_HISTORY_PATH, { method: 'DELETE' });
    if (!res.ok) throw new Error('Could not clear the history');
    setSession([]);
    queryClient.setQueryData(QUERY_KEY, []);
  }, [queryClient]);
  const reloadLiveResults = useCallback(() => void refetch(), [refetch]);

  return {
    liveResults,
    addLiveResult,
    editLiveResult,
    clearLiveResults,
    reloadLiveResults,
    liveResultsState: data
      ? ('ready' as const)
      : isError && !isFetching
        ? ('failed' as const)
        : ('loading' as const),
  };
}
