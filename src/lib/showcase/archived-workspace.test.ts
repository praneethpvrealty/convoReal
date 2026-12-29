import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { opensByDirectLink } from '@/lib/inventory/showcase-visibility';
import { memorySupabase, withFailingTable } from '@/test/memory-supabase';

const tables = vi.hoisted(() => ({
  current: {} as Record<string, Record<string, unknown>[]>,
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => memorySupabase(tables.current),
}));

import {
  cachedFetchShowcaseData,
  cachedResolvePropertyById,
} from '@/lib/showcase/public-data';
import {
  archivedWorkspaceResponse,
  isWorkspaceArchived,
} from '@/lib/showcase/archived-workspace';

const PUBLIC_ROUTES = [
  'ask',
  'catalog-ask',
  'documents/[token]/[index]',
  'documents/verify',
  'list-property',
  'list-property/upload',
  'properties',
  'properties/[id]/document-request',
  'properties/[id]/location-request',
  'properties/[id]/reshare-link',
  'properties/near',
  'properties/similar',
  'property-likes',
  'property-ratings',
  'reveal/[token]/image/[index]',
  'share-grant/[token]/image/[index]',
];

const LISTING = '00000000-0000-4000-8000-000000000010';

describe('[SAF-006] public access to an archived workspace', () => {
  const workspace = (status: string) => {
    tables.current = {
      accounts: [{ id: 'acc-1', status }],
      properties: [{ id: LISTING, account_id: 'acc-1', is_published: true }],
    };
  };

  it('answers 404 for an archived workspace and nothing for any other', async () => {
    const answer = () =>
      archivedWorkspaceResponse(
        memorySupabase(tables.current) as never,
        'acc-1'
      );
    workspace('archived');
    expect((await answer())?.status).toBe(404);
    workspace('active');
    expect(await answer()).toBeNull();
  });

  it('stays closed when the workspace cannot be checked', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    workspace('active');
    const db = withFailingTable(memorySupabase(tables.current), 'accounts');
    expect(
      (await archivedWorkspaceResponse(db as never, 'acc-1'))?.status
    ).toBe(503);
    await expect(isWorkspaceArchived(db as never, 'acc-1')).rejects.toThrow(
      'db down'
    );
  });

  it('shows neither its showcase nor its listing page', async () => {
    workspace('archived');
    await expect(cachedFetchShowcaseData('acc-1', false)).rejects.toThrow(
      /NEXT_HTTP_ERROR_FALLBACK;404/
    );
    expect(await cachedResolvePropertyById(LISTING, null)).toBeNull();
    workspace('active');
    expect(await cachedResolvePropertyById(LISTING, null)).toMatchObject({
      id: LISTING,
    });
  });

  it.each(PUBLIC_ROUTES)('is checked by /api/public/%s', (route) => {
    const source = readFileSync(
      join(process.cwd(), 'src/app/api/public', route, 'route.ts'),
      'utf8'
    );
    expect(source).toMatch(
      /const archived = await archivedWorkspaceResponse\([^;]*\);\s*if \(archived\) return archived;/
    );
  });
});

describe('[SAF-005] a listing on hold', () => {
  it('opens by no direct link, private links included', () => {
    const listing = { is_published: false, moderation_hold_at: '2026-12-29' };
    expect(opensByDirectLink(listing, true)).toBe(false);
    expect(opensByDirectLink({ is_published: false }, true)).toBe(true);
  });
});
