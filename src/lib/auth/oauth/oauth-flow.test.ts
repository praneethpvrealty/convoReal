import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { FakeDb } from '@/test/fake-oauth-db';

const state = vi.hoisted(() => ({
  db: null as unknown,
  role: 'admin' as string,
  isReadOnly: false,
  apiAccess: true,
  signedIn: true,
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => state.db,
}));

vi.mock('@/lib/billing/gates', () => ({
  accountHasApiAccess: async () => state.apiAccess,
}));

vi.mock('@/lib/auth/account', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth/account')>();
  return {
    ...actual,
    requireRole: async (min: string) => {
      if (!state.signedIn) throw new actual.UnauthorizedError();
      if (min === 'admin' && !['admin', 'owner'].includes(state.role)) {
        throw new actual.ForbiddenError('Insufficient role');
      }
      return {
        userId: 'user-1',
        accountId: 'acct-1',
        role: state.role,
        isReadOnly: state.isReadOnly,
        account: { id: 'acct-1', name: 'Acme Realty' },
      };
    },
  };
});

import { POST as decide } from '@/app/api/oauth/authorize/route';
import { POST as register } from '@/app/api/oauth/register/route';
import { POST as revoke } from '@/app/api/oauth/revoke/route';
import { POST as token } from '@/app/api/oauth/token/route';
import { withApiKeyAuth } from '@/lib/auth/api-keys';
import { resolveOAuthAccessToken } from '@/lib/auth/oauth/access-token';
import { validateAuthorizeRequest } from '@/lib/auth/oauth/authorize';
import {
  isAllowedRedirectUri,
  matchRedirectUri,
} from '@/lib/auth/oauth/clients';
import {
  authorizationServerMetadata,
  protectedResourceMetadata,
} from '@/lib/auth/oauth/metadata';
import { REFRESH_REUSE_GRACE_MS } from '@/lib/auth/oauth/tokens';
import { __resetRateLimitForTests } from '@/lib/rate-limit';

const ORIGIN = 'https://www.convoreal.com';
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const VERIFIER = 'v'.repeat(64);
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url');

let db: FakeDb;

beforeEach(() => {
  db = new FakeDb();
  db.tables.accounts.push({
    id: 'acct-1',
    name: 'Acme Realty',
    status: 'active',
  });
  db.tables.profiles.push({
    user_id: 'user-1',
    account_id: 'acct-1',
    account_role: 'admin',
    is_read_only: false,
  });
  state.db = db;
  state.role = 'admin';
  state.isReadOnly = false;
  state.apiAccess = true;
  state.signedIn = true;
  __resetRateLimitForTests();
});

async function registerClient(
  body: Record<string, unknown> = {}
): Promise<Record<string, string>> {
  const response = await register(
    new Request(`${ORIGIN}/api/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Claude',
        redirect_uris: [REDIRECT],
        ...body,
      }),
    })
  );
  return response.json();
}

function authorizeBody(clientId: string, extra: Record<string, unknown> = {}) {
  return {
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT,
    state: 'xyz',
    code_challenge: CHALLENGE,
    code_challenge_method: 'S256',
    decision: 'allow',
    ...extra,
  };
}

async function postDecision(
  body: Record<string, unknown>,
  origin = ORIGIN
): Promise<Response> {
  return decide(
    new Request(`${ORIGIN}/api/oauth/authorize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify(body),
    })
  );
}

async function obtainCode(
  clientId: string,
  extra: Record<string, unknown> = {}
): Promise<string> {
  const response = await postDecision(authorizeBody(clientId, extra));
  const payload = await response.json();
  const location = new URL(payload.data.redirect_to);
  expect(location.origin + location.pathname).toBe(REDIRECT);
  expect(location.searchParams.get('state')).toBe('xyz');
  expect(location.searchParams.get('iss')).toBe(ORIGIN);
  return location.searchParams.get('code') as string;
}

async function postToken(
  form: Record<string, string>,
  headers: Record<string, string> = {}
): Promise<Response> {
  return token(
    new Request(`${ORIGIN}/api/oauth/token`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        ...headers,
      },
      body: new URLSearchParams(form).toString(),
    })
  );
}

async function exchange(clientId: string, code: string): Promise<Response> {
  return postToken({
    grant_type: 'authorization_code',
    client_id: clientId,
    code,
    redirect_uri: REDIRECT,
    code_verifier: VERIFIER,
  });
}

async function connect(extra: Record<string, unknown> = {}) {
  const client = await registerClient();
  const code = await obtainCode(client.client_id, extra);
  const response = await exchange(client.client_id, code);
  const tokens = await response.json();
  return { client, code, tokens };
}

describe('[MCP-001] discovery metadata', () => {
  it('points the resource at its authorization server', () => {
    const resource = protectedResourceMetadata(ORIGIN);
    const server = authorizationServerMetadata(ORIGIN);
    expect(resource.resource).toBe(`${ORIGIN}/api/mcp`);
    expect(resource.authorization_servers).toEqual([server.issuer]);
    expect(server.code_challenge_methods_supported).toEqual(['S256']);
    expect(server.registration_endpoint).toBe(`${ORIGIN}/api/oauth/register`);
  });
});

describe('[MCP-002] redirect URIs', () => {
  it('accepts https and loopback http only', () => {
    expect(isAllowedRedirectUri(REDIRECT)).toBe(true);
    expect(isAllowedRedirectUri('http://localhost:8765/callback')).toBe(true);
    expect(isAllowedRedirectUri('http://evil.example/callback')).toBe(false);
    expect(isAllowedRedirectUri('javascript:alert(1)')).toBe(false);
    expect(isAllowedRedirectUri('javascript://x/%0aalert(1)')).toBe(false);
    expect(isAllowedRedirectUri('data:text/html,x')).toBe(false);
    expect(isAllowedRedirectUri(`${REDIRECT}#frag`)).toBe(false);
  });

  it('matches exactly, letting only a loopback port vary', () => {
    expect(matchRedirectUri([REDIRECT], REDIRECT)).toBe(true);
    expect(matchRedirectUri([REDIRECT], `${REDIRECT}/extra`)).toBe(false);
    expect(
      matchRedirectUri(
        [REDIRECT],
        'https://claude.ai.evil.example/api/mcp/auth_callback'
      )
    ).toBe(false);
    expect(
      matchRedirectUri(['http://localhost:1111/cb'], 'http://localhost:2222/cb')
    ).toBe(true);
    expect(
      matchRedirectUri(
        ['http://localhost:1111/cb'],
        'http://localhost:2222/other'
      )
    ).toBe(false);
  });
});

describe('[MCP-002] client registration', () => {
  it('registers a public client without a secret', async () => {
    const client = await registerClient();
    expect(client.client_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(client.client_secret).toBeUndefined();
    expect(client.token_endpoint_auth_method).toBe('none');
  });

  it('stores only the hash of a confidential client secret', async () => {
    const client = await registerClient({
      token_endpoint_auth_method: 'client_secret_post',
    });
    expect(client.client_secret).toMatch(/^cvr_cs_/);
    expect(JSON.stringify(db.tables.oauth_clients)).not.toContain(
      client.client_secret
    );
  });

  it('refuses a redirect URI that is not https or loopback', async () => {
    const response = await register(
      new Request(`${ORIGIN}/api/oauth/register`, {
        method: 'POST',
        body: JSON.stringify({ redirect_uris: ['javascript:alert(1)'] }),
      })
    );
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('invalid_redirect_uri');
    expect(db.tables.oauth_clients).toHaveLength(0);
  });
});

describe('[MCP-002] authorization request', () => {
  it('never redirects for an unknown client or an unregistered redirect', async () => {
    const client = await registerClient();
    const unknown = await validateAuthorizeRequest(
      db as never,
      { ...authorizeBody('00000000-0000-4000-8000-000000000000') },
      ORIGIN
    );
    expect(unknown.kind).toBe('invalid');

    const moved = await validateAuthorizeRequest(
      db as never,
      {
        ...authorizeBody(client.client_id),
        redirect_uri: 'https://evil.example/cb',
      },
      ORIGIN
    );
    expect(moved.kind).toBe('invalid');
  });

  it('requires PKCE S256', async () => {
    const client = await registerClient();
    const result = await validateAuthorizeRequest(
      db as never,
      { ...authorizeBody(client.client_id), code_challenge_method: 'plain' },
      ORIGIN
    );
    expect(result.kind).toBe('invalid');
  });

  it('[MCP-002] never sends the browser to a registered address on a bad request', async () => {
    const client = await registerClient();
    for (const bad of [
      { response_type: 'token' },
      { code_challenge: '' },
      { resource: 'https://other.example/api/mcp' },
      { state: 's'.repeat(2001) },
    ]) {
      const result = await validateAuthorizeRequest(
        db as never,
        { ...authorizeBody(client.client_id), ...bad },
        ORIGIN
      );
      expect(result).toEqual({ kind: 'invalid', message: expect.any(String) });
    }
  });

  it('refuses a resource on another origin', async () => {
    const client = await registerClient();
    const result = await validateAuthorizeRequest(
      db as never,
      {
        ...authorizeBody(client.client_id),
        resource: 'https://other.example/api/mcp',
      },
      ORIGIN
    );
    expect(result.kind).toBe('invalid');
  });
});

describe('[MCP-002] consent decision', () => {
  it('needs a signed-in admin', async () => {
    const client = await registerClient();

    state.signedIn = false;
    expect((await postDecision(authorizeBody(client.client_id))).status).toBe(
      401
    );

    state.signedIn = true;
    state.role = 'agent';
    expect((await postDecision(authorizeBody(client.client_id))).status).toBe(
      403
    );
    expect(db.tables.oauth_authorization_codes).toHaveLength(0);
  });

  it('refuses a request posted from another origin', async () => {
    const client = await registerClient();
    const response = await postDecision(
      authorizeBody(client.client_id),
      'https://evil.example'
    );
    expect(response.status).toBe(403);
    expect(db.tables.oauth_authorization_codes).toHaveLength(0);
  });

  it('refuses a workspace without API access', async () => {
    const client = await registerClient();
    state.apiAccess = false;
    const response = await postDecision(authorizeBody(client.client_id));
    expect(response.status).toBe(402);
    expect(db.tables.oauth_authorization_codes).toHaveLength(0);
  });

  it('sends a declined request back with access_denied and no code', async () => {
    const client = await registerClient();
    const response = await postDecision(
      authorizeBody(client.client_id, { decision: 'deny' })
    );
    const location = new URL((await response.json()).data.redirect_to);
    expect(location.searchParams.get('error')).toBe('access_denied');
    expect(location.searchParams.get('code')).toBeNull();
    expect(db.tables.oauth_authorization_codes).toHaveLength(0);
  });

  it('grants write only when asked for, allowed and not read-only', async () => {
    const client = await registerClient();

    await obtainCode(client.client_id, { scope: 'read' });
    await obtainCode(client.client_id, { allow_write: false });
    state.isReadOnly = true;
    await obtainCode(client.client_id);
    state.isReadOnly = false;
    await obtainCode(client.client_id);

    expect(
      db.tables.oauth_authorization_codes.map((row) => row.scopes)
    ).toEqual([['read'], ['read'], ['read'], ['read', 'write']]);
  });
});

describe('[MCP-003] token endpoint', () => {
  it('exchanges a code for tokens and stores only their hashes', async () => {
    const { tokens } = await connect();
    expect(tokens.access_token).toMatch(/^cvr_at_/);
    expect(tokens.refresh_token).toMatch(/^cvr_rt_/);
    expect(tokens.token_type).toBe('Bearer');
    expect(tokens.scope).toBe('read write');

    const stored = JSON.stringify(db.tables);
    expect(stored).not.toContain(tokens.access_token);
    expect(stored).not.toContain(tokens.refresh_token);
  });

  it('burns the code on a wrong verifier', async () => {
    const client = await registerClient();
    const code = await obtainCode(client.client_id);

    const wrong = await postToken({
      grant_type: 'authorization_code',
      client_id: client.client_id,
      code,
      redirect_uri: REDIRECT,
      code_verifier: 'w'.repeat(64),
    });
    expect(wrong.status).toBe(400);
    expect((await wrong.json()).error).toBe('invalid_grant');

    expect((await exchange(client.client_id, code)).status).toBe(400);
    expect(db.tables.oauth_tokens).toHaveLength(0);
  });

  it('refuses an expired code', async () => {
    const client = await registerClient();
    const code = await obtainCode(client.client_id);
    db.tables.oauth_authorization_codes[0].expires_at = new Date(
      Date.now() - 1000
    ).toISOString();
    expect((await exchange(client.client_id, code)).status).toBe(400);
  });

  it('refuses a code presented by another client', async () => {
    const client = await registerClient();
    const other = await registerClient();
    const code = await obtainCode(client.client_id);
    expect((await exchange(other.client_id, code)).status).toBe(400);
    expect((await exchange(client.client_id, code)).status).toBe(200);
  });

  it('revokes the connection when a code is replayed', async () => {
    const { client, code, tokens } = await connect();
    expect((await exchange(client.client_id, code)).status).toBe(400);
    await expect(
      resolveOAuthAccessToken(tokens.access_token)
    ).rejects.toThrow();
  });

  it('checks the secret of a confidential client', async () => {
    const client = await registerClient({
      token_endpoint_auth_method: 'client_secret_basic',
    });
    const code = await obtainCode(client.client_id);
    const form = {
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT,
      code_verifier: VERIFIER,
    };

    const anonymous = await postToken({ ...form, client_id: client.client_id });
    expect(anonymous.status).toBe(401);

    const basic = Buffer.from(
      `${client.client_id}:${client.client_secret}`
    ).toString('base64');
    const authed = await postToken(form, { authorization: `Basic ${basic}` });
    expect(authed.status).toBe(200);
  });

  it('[MCP-003] refuses a refresh once the connecting member is no longer an admin', async () => {
    const { client, tokens } = await connect();
    db.tables.profiles[0].account_role = 'agent';
    const refused = await postToken({
      grant_type: 'refresh_token',
      client_id: client.client_id,
      refresh_token: tokens.refresh_token,
    });
    expect(refused.status).toBe(400);
    expect((await refused.json()).error).toBe('invalid_grant');
    expect(db.tables.oauth_tokens).toHaveLength(1);
    expect(db.tables.oauth_tokens[0].rotated_at ?? null).toBeNull();
  });

  it('rotates the refresh token and refuses the old one', async () => {
    const { client, tokens } = await connect();
    const refresh = (value: string, clientId = client.client_id) =>
      postToken({
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: value,
      });

    const other = await registerClient();
    expect((await refresh(tokens.refresh_token, other.client_id)).status).toBe(
      400
    );

    const rotated = await (await refresh(tokens.refresh_token)).json();
    expect(rotated.refresh_token).not.toBe(tokens.refresh_token);
    await expect(
      resolveOAuthAccessToken(rotated.access_token)
    ).resolves.toMatchObject({ accountId: 'acct-1' });

    expect((await refresh(tokens.refresh_token)).status).toBe(400);
    await expect(
      resolveOAuthAccessToken(rotated.access_token)
    ).resolves.toBeDefined();
  });

  it('revokes the connection when a rotated refresh token returns after the grace period', async () => {
    const { client, tokens } = await connect();
    const form = {
      grant_type: 'refresh_token',
      client_id: client.client_id,
      refresh_token: tokens.refresh_token,
    };
    const rotated = await (await postToken(form)).json();

    db.tables.oauth_tokens[0].rotated_at = new Date(
      Date.now() - REFRESH_REUSE_GRACE_MS - 1000
    ).toISOString();
    expect((await postToken(form)).status).toBe(400);
    await expect(
      resolveOAuthAccessToken(rotated.access_token)
    ).rejects.toThrow();
  });

  it('still revokes on a rotated refresh token that returns days later', async () => {
    const { client, tokens } = await connect();
    const refresh = (value: string) =>
      postToken({
        grant_type: 'refresh_token',
        client_id: client.client_id,
        refresh_token: value,
      });

    const second = await (await refresh(tokens.refresh_token)).json();
    db.tables.oauth_tokens[0].rotated_at = new Date(
      Date.now() - 2 * 24 * 60 * 60 * 1000
    ).toISOString();
    const third = await (await refresh(second.refresh_token)).json();
    expect(db.tables.oauth_tokens).toHaveLength(3);

    expect((await refresh(tokens.refresh_token)).status).toBe(400);
    await expect(resolveOAuthAccessToken(third.access_token)).rejects.toThrow();
  });

  it('drops a rotated pair only once its refresh token has expired', async () => {
    const { client, tokens } = await connect();
    const refresh = (value: string) =>
      postToken({
        grant_type: 'refresh_token',
        client_id: client.client_id,
        refresh_token: value,
      });

    const second = await (await refresh(tokens.refresh_token)).json();
    db.tables.oauth_tokens[0].refresh_expires_at = new Date(
      Date.now() - 1000
    ).toISOString();
    await refresh(second.refresh_token);
    expect(db.tables.oauth_tokens).toHaveLength(2);
  });

  it('revokes on request, and only for the client that owns the token', async () => {
    const { client, tokens } = await connect();
    const other = await registerClient();
    const post = (clientId: string) =>
      revoke(
        new Request(`${ORIGIN}/api/oauth/revoke`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: clientId,
            token: tokens.refresh_token,
          }).toString(),
        })
      );

    expect((await post(other.client_id)).status).toBe(200);
    await expect(
      resolveOAuthAccessToken(tokens.access_token)
    ).resolves.toBeDefined();

    expect((await post(client.client_id)).status).toBe(200);
    await expect(
      resolveOAuthAccessToken(tokens.access_token)
    ).rejects.toThrow();
  });
});

describe('[MCP-003] access token', () => {
  it('resolves to the workspace and the member who connected', async () => {
    const { tokens } = await connect();
    await expect(
      resolveOAuthAccessToken(tokens.access_token)
    ).resolves.toMatchObject({
      accountId: 'acct-1',
      createdByUserId: 'user-1',
      keyName: 'Claude',
      scopes: ['read', 'write'],
    });
  });

  it('expires', async () => {
    const { tokens } = await connect();
    db.tables.oauth_tokens[0].access_expires_at = new Date(
      Date.now() - 1000
    ).toISOString();
    await expect(resolveOAuthAccessToken(tokens.access_token)).rejects.toThrow(
      /expired/
    );
  });

  it('dies when the member stops being an admin or leaves', async () => {
    const { tokens } = await connect();

    db.tables.profiles[0].account_role = 'agent';
    await expect(resolveOAuthAccessToken(tokens.access_token)).rejects.toThrow(
      /no longer an admin/
    );

    db.tables.profiles[0].account_role = 'admin';
    db.tables.profiles[0].account_id = 'acct-2';
    await expect(
      resolveOAuthAccessToken(tokens.access_token)
    ).rejects.toThrow();
  });

  it('loses write when the member becomes read-only', async () => {
    const { tokens } = await connect();
    db.tables.profiles[0].is_read_only = true;
    const ctx = await resolveOAuthAccessToken(tokens.access_token);
    expect(ctx.scopes).toEqual(['read']);
  });

  it('is refused for an archived workspace', async () => {
    const { tokens } = await connect();
    db.tables.accounts[0].status = 'archived';
    await expect(
      resolveOAuthAccessToken(tokens.access_token)
    ).rejects.toThrow();
  });

  it('authenticates /api/v1 with the scopes it was granted', async () => {
    const { tokens } = await connect({ scope: 'read' });
    const request = () =>
      new NextRequest(`${ORIGIN}/api/v1/properties`, {
        headers: { authorization: `Bearer ${tokens.access_token}` },
      });
    const routeCtx = { params: Promise.resolve({}) };

    const read = await withApiKeyAuth(
      'read',
      async (ctx) => Response.json({ account: ctx.accountId }) as never
    )(request(), routeCtx);
    expect(await read.json()).toEqual({ account: 'acct-1' });

    const write = await withApiKeyAuth(
      'write',
      async () => Response.json({}) as never
    )(request(), routeCtx);
    expect(write.status).toBe(403);
  });
});
