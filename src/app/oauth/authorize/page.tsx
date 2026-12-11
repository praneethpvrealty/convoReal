import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { ShieldAlert } from 'lucide-react';

import { ConsentCard } from '@/components/oauth/consent-card';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  AccountArchivedError,
  ForbiddenError,
  UnauthorizedError,
  getCurrentAccount,
} from '@/lib/auth/account';
import {
  AUTHORIZE_PARAMS,
  pickAuthorizeParams,
  validateAuthorizeRequest,
} from '@/lib/auth/oauth/authorize';
import { AUTHORIZE_PATH } from '@/lib/auth/oauth/metadata';
import { hasMinRole } from '@/lib/auth/roles';
import { accountHasApiAccess } from '@/lib/billing/gates';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const metadata = {
  title: 'Connect an app',
  robots: { index: false, follow: false },
};

interface AuthorizePageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

async function currentOrigin(): Promise<string> {
  const list = await headers();
  const host = list.get('x-forwarded-host') ?? list.get('host') ?? '';
  const protocol =
    list.get('x-forwarded-proto')?.split(',')[0]?.trim() ??
    (host.startsWith('localhost') || host.startsWith('127.0.0.1')
      ? 'http'
      : 'https');
  return `${protocol}://${host}`;
}

function Notice({ title, message }: { title: string; message: string }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 p-4">
      <Card className="w-full max-w-md border-slate-800 bg-slate-900/50">
        <CardHeader>
          <ShieldAlert className="mb-2 h-8 w-8 text-amber-400" />
          <CardTitle className="text-white">{title}</CardTitle>
          <CardDescription className="text-slate-400">
            {message}
          </CardDescription>
        </CardHeader>
        <CardContent />
      </Card>
    </main>
  );
}

export default async function AuthorizePage({
  searchParams,
}: AuthorizePageProps) {
  const params = pickAuthorizeParams(await searchParams);
  const origin = await currentOrigin();
  const db = supabaseAdmin();

  const validation = await validateAuthorizeRequest(db, params, origin);
  if (validation.kind === 'invalid') {
    return (
      <Notice title="This link cannot be used" message={validation.message} />
    );
  }
  if (validation.kind === 'redirect') {
    redirect(validation.location);
  }

  let account;
  try {
    account = await getCurrentAccount();
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      const query = new URLSearchParams();
      for (const key of AUTHORIZE_PARAMS) {
        const value = params[key];
        if (value) query.set(key, value);
      }
      redirect(
        `/login?next=${encodeURIComponent(`${AUTHORIZE_PATH}?${query.toString()}`)}`
      );
    }
    if (err instanceof AccountArchivedError) {
      return (
        <Notice
          title="This workspace is archived"
          message="Reactivate the workspace before connecting an app to it."
        />
      );
    }
    if (err instanceof ForbiddenError) {
      return (
        <Notice
          title="No workspace found"
          message="Your login is not linked to a ConvoReal workspace yet. Finish setting up your account, then connect the app again."
        />
      );
    }
    throw err;
  }

  const { client, scopes } = validation.request;

  if (!hasMinRole(account.role, 'admin')) {
    return (
      <Notice
        title="Ask an admin to connect this app"
        message={`Connecting ${client.client_name} gives it access to every listing and contact in ${account.account.name}, so only an owner or admin can approve it.`}
      />
    );
  }
  if (!(await accountHasApiAccess(db, account.accountId))) {
    return (
      <Notice
        title="Available on the Agency plan"
        message={`Connecting an app to ${account.account.name} needs the Agency plan. Upgrade under Settings, then connect ${client.client_name} again.`}
      />
    );
  }

  return (
    <ConsentCard
      params={params}
      clientName={client.client_name}
      redirectHost={new URL(validation.request.redirectUri).host}
      workspaceName={account.account.name}
      canWrite={scopes.includes('write') && !account.isReadOnly}
    />
  );
}
