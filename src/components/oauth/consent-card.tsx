'use client';

import { useState } from 'react';
import { Eye, Link2, Loader2, PencilLine } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import type { AuthorizeParams } from '@/lib/auth/oauth/authorize';

interface ConsentCardProps {
  params: AuthorizeParams;
  clientName: string;
  redirectHost: string;
  workspaceName: string;
  canWrite: boolean;
}

export function ConsentCard({
  params,
  clientName,
  redirectHost,
  workspaceName,
  canWrite,
}: ConsentCardProps) {
  const [allowWrite, setAllowWrite] = useState(canWrite);
  const [pending, setPending] = useState<'allow' | 'deny' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const decide = async (decision: 'allow' | 'deny') => {
    setPending(decision);
    setError(null);
    try {
      const response = await fetch('/api/oauth/authorize', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...params,
          decision,
          allow_write: canWrite && allowWrite,
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        data?: { redirect_to?: string };
        error?: string;
      } | null;
      const target = payload?.data?.redirect_to;
      if (!response.ok || !target) {
        setError(payload?.error ?? 'Could not complete the connection.');
        setPending(null);
        return;
      }
      window.location.assign(target);
    } catch {
      setError('Could not reach ConvoReal. Check your connection and retry.');
      setPending(null);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 p-4">
      <Card className="w-full max-w-md border-slate-800 bg-slate-900/50">
        <CardHeader>
          <Link2 className="text-primary mb-2 h-8 w-8" />
          <CardTitle className="text-white">
            Connect {clientName} to {workspaceName}?
          </CardTitle>
          <CardDescription className="text-slate-400">
            You will be sent back to {redirectHost} afterwards. You can
            disconnect it at any time under Settings → API keys.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex gap-3">
            <Eye className="mt-0.5 h-5 w-5 shrink-0 text-slate-400" />
            <p className="text-sm text-slate-300">
              Read this workspace&apos;s listings, contacts and their
              requirements, matches, deals, appointments, to-dos and Portfolio
              owners and buyers.
            </p>
          </div>
          {canWrite && (
            <div className="flex gap-3">
              <PencilLine className="mt-0.5 h-5 w-5 shrink-0 text-slate-400" />
              <div className="flex-1">
                <label
                  htmlFor="oauth-allow-write"
                  className="text-sm text-slate-300"
                >
                  Add contacts, contact notes and to-dos in your name.
                </label>
              </div>
              <Switch
                id="oauth-allow-write"
                checked={allowWrite}
                onCheckedChange={setAllowWrite}
                disabled={pending !== null}
              />
            </div>
          )}
          <p className="text-xs text-slate-500">
            It cannot send WhatsApp messages, change billing or members, or
            delete anything.
          </p>
          {error && (
            <p role="alert" className="text-sm text-rose-400">
              {error}
            </p>
          )}
        </CardContent>
        <CardFooter className="flex justify-end gap-2">
          <Button
            variant="outline"
            onClick={() => decide('deny')}
            disabled={pending !== null}
          >
            {pending === 'deny' && <Loader2 className="h-4 w-4 animate-spin" />}
            Cancel
          </Button>
          <Button onClick={() => decide('allow')} disabled={pending !== null}>
            {pending === 'allow' && (
              <Loader2 className="h-4 w-4 animate-spin" />
            )}
            Allow
          </Button>
        </CardFooter>
      </Card>
    </main>
  );
}
