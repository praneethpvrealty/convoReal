'use client';

import { useState, useSyncExternalStore } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check, Copy, Link2, Loader2, Unplug } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

interface ConnectedApp {
  id: string;
  name: string;
  scopes: string[];
  created_at: string;
  last_used_at: string | null;
}

const QUERY_KEY = ['account', 'connected-apps'] as const;

async function fetchApps(): Promise<ConnectedApp[]> {
  const res = await fetch('/api/account/connected-apps');
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? 'Failed to load connected apps');
  return json.data ?? [];
}

function formatWhen(value: string | null): string {
  if (!value) return 'Never';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Never';
  return date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function subscribeNever() {
  return () => {};
}

export function ConnectedAppsSection() {
  const queryClient = useQueryClient();
  const [disconnecting, setDisconnecting] = useState<ConnectedApp | null>(null);
  const [copied, setCopied] = useState(false);

  const connectorUrl = useSyncExternalStore(
    subscribeNever,
    () => `${window.location.origin}/api/mcp`,
    () => ''
  );

  const {
    data: apps = [],
    isLoading,
    error,
  } = useQuery({ queryKey: QUERY_KEY, queryFn: fetchApps });

  const disconnect = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/account/connected-apps/${id}`, {
        method: 'DELETE',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? 'Failed to disconnect');
    },
    onSuccess: () => {
      toast.success('Disconnected. The app loses access on its next request.');
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      setDisconnecting(null);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(connectorUrl);
      setCopied(true);
      toast.success('Connector URL copied');
    } catch {
      toast.error('Clipboard blocked — select the URL and copy it manually');
    }
  }

  return (
    <div className="space-y-5">
      <Card className="border-slate-800 bg-slate-900/50">
        <CardContent className="space-y-3 p-5">
          <h3 className="flex items-center gap-2 text-base font-semibold text-slate-100">
            <Link2 className="size-4 text-violet-400" />
            Connected apps
          </h3>
          <p className="max-w-xl text-sm text-slate-400">
            Connect Claude or another AI app without a key: add a custom
            connector in the app, paste this URL, and sign in to ConvoReal when
            it asks.
          </p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2.5 font-mono text-xs break-all text-violet-300 select-all">
              {connectorUrl}
            </code>
            <Button
              onClick={copyUrl}
              variant="outline"
              size="sm"
              className="shrink-0 gap-1.5"
            >
              {copied ? (
                <Check className="size-3.5" />
              ) : (
                <Copy className="size-3.5" />
              )}
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="border-slate-800 bg-slate-900/50">
        <CardContent className="p-0">
          {isLoading ? (
            <div className="flex justify-center py-12">
              <Loader2 className="size-5 animate-spin text-slate-500" />
            </div>
          ) : error ? (
            <div className="py-10 text-center text-sm text-rose-400">
              {(error as Error).message}
            </div>
          ) : apps.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-300">
              No apps connected yet
            </div>
          ) : (
            <ul className="divide-y divide-slate-800">
              {apps.map((app) => (
                <li
                  key={app.id}
                  className="flex items-start justify-between gap-4 p-4"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-medium text-slate-100">
                        {app.name}
                      </span>
                      {app.scopes.includes('write') && (
                        <Badge className="border-0 bg-violet-950 text-[10px] text-violet-300">
                          write
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-slate-500">
                      Connected {formatWhen(app.created_at)} · Last used{' '}
                      {formatWhen(app.last_used_at)}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="shrink-0 gap-1.5 text-slate-400 hover:text-rose-400"
                    onClick={() => setDisconnecting(app)}
                  >
                    <Unplug className="size-3.5" />
                    Disconnect
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={!!disconnecting}
        onOpenChange={(open) => !open && setDisconnecting(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Disconnect “{disconnecting?.name}”?</DialogTitle>
            <DialogDescription>
              The app loses access to this workspace on its next request. To use
              it again, connect it again from the app.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDisconnecting(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={disconnect.isPending}
              onClick={() =>
                disconnecting && disconnect.mutate(disconnecting.id)
              }
              className="gap-2"
            >
              {disconnect.isPending && (
                <Loader2 className="size-4 animate-spin" />
              )}
              Disconnect
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
