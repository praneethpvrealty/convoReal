import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  requireWriteRole: vi.fn(),
  checkRateLimit: vi.fn(),
  loadProjectSharePackage: vi.fn(),
  logPersonalProjectShare: vi.fn(),
  logProjectListingsShared: vi.fn(),
  recordProjectShare: vi.fn(),
  sendProjectToContact: vi.fn(),
}));

vi.mock('@/lib/auth/account', () => ({
  requireRole: mocks.requireRole,
  requireWriteRole: mocks.requireWriteRole,
  toErrorResponse: (err: unknown) =>
    Response.json(
      { error: err instanceof Error ? err.message : 'error' },
      { status: 403 }
    ),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: mocks.checkRateLimit,
  rateLimitResponse: () => Response.json({ error: 'slow' }, { status: 429 }),
  RATE_LIMITS: { send: {} },
}));
vi.mock('@/lib/projects/project-share-send', () => ({
  loadProjectSharePackage: mocks.loadProjectSharePackage,
  logPersonalProjectShare: mocks.logPersonalProjectShare,
  logProjectListingsShared: mocks.logProjectListingsShared,
  recordProjectShare: mocks.recordProjectShare,
  sendProjectToContact: mocks.sendProjectToContact,
}));

import { GET, POST } from './route';

const PROJECT_ID = '22222222-2222-4222-8222-222222222222';
const CONTACT_ID = '33333333-3333-4333-8333-333333333333';
const PROJECT = {
  id: PROJECT_ID,
  account_id: 'acc-1',
  name: 'Lakeshore Greens',
};
const CONTACT = { id: CONTACT_ID, name: 'Asha Rao', phone: '+91 99000 00001' };
const UNITS = [
  {
    title: '3 BHK',
    price: 21500000,
    status: 'Available',
    is_published: true,
  },
];

function fakeDb(rows: {
  project?: unknown;
  contact?: unknown;
  status?: unknown[];
}) {
  const filters: Record<string, Record<string, unknown>> = {};
  const from = vi.fn((table: string) => {
    filters[table] = {};
    const builder = {
      select: () => builder,
      eq: (column: string, value: unknown) => {
        filters[table][column] = value;
        return builder;
      },
      maybeSingle: async () => ({
        data:
          table === 'projects'
            ? (rows.project ?? null)
            : (rows.contact ?? null),
        error: null,
      }),
    };
    return builder;
  });
  const rpc = vi.fn(async (name: string) => ({
    data:
      name === 'project_share_totals'
        ? [{ shared: '240', opened: '31', listing_views: '77' }]
        : (rows.status ?? []),
    error: null,
  }));
  return { db: { from, rpc }, filters, rpc };
}

function ctxWith(db: unknown) {
  return { supabase: db, accountId: 'acc-1', userId: 'user-1' };
}

function post(body: unknown, id = PROJECT_ID) {
  return POST(
    new Request(`https://app.test/api/inventory/projects/${id}/share`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) }
  );
}

describe('[PRP-083] /api/inventory/projects/[id]/share', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.checkRateLimit.mockResolvedValue({ success: true });
    mocks.loadProjectSharePackage.mockResolvedValue({
      units: UNITS,
      showcaseBase: 'https://www.example.com/?ref=acc-1',
    });
    mocks.recordProjectShare.mockResolvedValue(true);
    mocks.logPersonalProjectShare.mockResolvedValue(undefined);
  });

  it('refuses a read-only member before anything is sent or recorded', async () => {
    mocks.requireWriteRole.mockRejectedValue(new Error('forbidden'));
    const res = await post({ contact_id: CONTACT_ID, channel: 'business' });
    expect(res.status).toBe(403);
    expect(mocks.sendProjectToContact).not.toHaveBeenCalled();
    expect(mocks.recordProjectShare).not.toHaveBeenCalled();
  });

  it('loads the project and the contact inside the caller account', async () => {
    const { db, filters } = fakeDb({ project: PROJECT, contact: CONTACT });
    mocks.requireWriteRole.mockResolvedValue(ctxWith(db));
    mocks.sendProjectToContact.mockResolvedValue({
      sent: true,
      delivery: 'template',
      message: 'm',
    });

    const res = await post({ contact_id: CONTACT_ID, channel: 'business' });
    expect(await res.json()).toEqual({
      data: { sent: true, delivery: 'template', recorded: true },
    });
    expect(filters.projects).toEqual({ account_id: 'acc-1', id: PROJECT_ID });
    expect(filters.contacts).toEqual({ account_id: 'acc-1', id: CONTACT_ID });
    expect(mocks.recordProjectShare).toHaveBeenCalledWith(db, {
      accountId: 'acc-1',
      projectId: PROJECT_ID,
      contactId: CONTACT_ID,
      channel: 'business',
    });
  });

  it('records nothing when the business send did not go out', async () => {
    const { db } = fakeDb({ project: PROJECT, contact: CONTACT });
    mocks.requireWriteRole.mockResolvedValue(ctxWith(db));
    mocks.sendProjectToContact.mockResolvedValue({
      sent: false,
      message: 'm',
      error: 'Template not approved.',
    });

    const res = await post({ contact_id: CONTACT_ID, channel: 'business' });
    expect(await res.json()).toEqual({
      data: { sent: false, error: 'Template not approved.' },
    });
    expect(mocks.recordProjectShare).not.toHaveBeenCalled();
    expect(mocks.logProjectListingsShared).not.toHaveBeenCalled();
  });

  it('[JRN-009] captures the listings a project message named, and none for a template send', async () => {
    const { db } = fakeDb({ project: PROJECT, contact: CONTACT });
    mocks.requireWriteRole.mockResolvedValue(ctxWith(db));

    mocks.sendProjectToContact.mockResolvedValue({
      sent: true,
      delivery: 'template',
      message: 'm',
    });
    await post({ contact_id: CONTACT_ID, channel: 'business' });
    expect(mocks.logProjectListingsShared).not.toHaveBeenCalled();

    mocks.sendProjectToContact.mockResolvedValue({
      sent: true,
      delivery: 'free_text',
      message: 'm',
    });
    await post({ contact_id: CONTACT_ID, channel: 'business' });
    expect(mocks.logProjectListingsShared).toHaveBeenCalledTimes(1);
    expect(mocks.logProjectListingsShared).toHaveBeenCalledWith({
      db,
      accountId: 'acc-1',
      userId: 'user-1',
      contactId: CONTACT_ID,
      units: UNITS,
    });

    await post({ contact_id: CONTACT_ID, channel: 'personal' });
    expect(mocks.logProjectListingsShared).toHaveBeenCalledTimes(1);
    await post({ contact_id: CONTACT_ID, channel: 'personal', confirm: true });
    expect(mocks.logProjectListingsShared).toHaveBeenCalledTimes(2);
  });

  it('hands over the personal message without recording, then records on confirm', async () => {
    const { db } = fakeDb({ project: PROJECT, contact: CONTACT });
    mocks.requireWriteRole.mockResolvedValue(ctxWith(db));

    const res = await post({ contact_id: CONTACT_ID, channel: 'personal' });
    const { data } = await res.json();
    expect(data).toMatchObject({ delivery: 'personal', recorded: false });
    expect(data.phone).toBe(CONTACT.phone);
    expect(data.message).toContain('Hi Asha,');
    expect(data.message).toContain(`v=${CONTACT_ID}`);
    expect(mocks.sendProjectToContact).not.toHaveBeenCalled();
    expect(mocks.recordProjectShare).not.toHaveBeenCalled();
    expect(mocks.logPersonalProjectShare).not.toHaveBeenCalled();

    const confirmed = await post({
      contact_id: CONTACT_ID,
      channel: 'personal',
      confirm: true,
    });
    expect(await confirmed.json()).toEqual({
      data: { sent: true, delivery: 'personal', recorded: true },
    });
    expect(mocks.recordProjectShare).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ channel: 'personal' })
    );
    expect(mocks.logPersonalProjectShare).toHaveBeenCalledTimes(1);
  });

  it('answers 404 for a project or contact outside the account and 400 for a bad body', async () => {
    const missingProject = fakeDb({ contact: CONTACT });
    mocks.requireWriteRole.mockResolvedValue(ctxWith(missingProject.db));
    expect(
      (await post({ contact_id: CONTACT_ID, channel: 'business' })).status
    ).toBe(404);

    const missingContact = fakeDb({ project: PROJECT });
    mocks.requireWriteRole.mockResolvedValue(ctxWith(missingContact.db));
    expect(
      (await post({ contact_id: CONTACT_ID, channel: 'business' })).status
    ).toBe(404);

    expect((await post({ contact_id: 'x', channel: 'business' })).status).toBe(
      400
    );
    expect(
      (await post({ contact_id: CONTACT_ID, channel: 'sms' })).status
    ).toBe(400);
    expect(mocks.sendProjectToContact).not.toHaveBeenCalled();
  });

  it('still returns the message when the share status cannot be read', async () => {
    const { db } = fakeDb({ project: PROJECT });
    db.rpc.mockResolvedValue({
      data: null,
      error: { message: 'boom' },
    } as never);
    mocks.requireRole.mockResolvedValue(ctxWith(db));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await GET(new Request('https://app.test/x'), {
      params: Promise.resolve({ id: PROJECT_ID }),
    });
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data.message).toContain('*Lakeshore Greens*');
    expect(data.shares).toEqual([]);
    expect(data.totals).toEqual({ shared: 0, opened: 0, listingViews: 0 });
    errors.mockRestore();
  });

  it('lists who the project was shared with and what they opened', async () => {
    const { db, rpc } = fakeDb({
      project: PROJECT,
      status: [
        {
          contact_id: CONTACT_ID,
          name: 'Asha Rao',
          phone: '919900000001',
          channel: 'business',
          share_count: 1,
          first_shared_at: '2026-12-09T09:00:00Z',
          last_shared_at: '2026-12-09T09:00:00Z',
          opens: '2',
          listing_views: '3',
          last_opened_at: '2026-12-09T10:00:00Z',
        },
      ],
    });
    mocks.requireRole.mockResolvedValue(ctxWith(db));

    const res = await GET(new Request('https://app.test/x'), {
      params: Promise.resolve({ id: PROJECT_ID }),
    });
    const { data } = await res.json();
    expect(mocks.requireRole).toHaveBeenCalledWith('viewer');
    expect(rpc).toHaveBeenCalledWith('project_share_status', {
      p_account_id: 'acc-1',
      p_project_id: PROJECT_ID,
    });
    expect(data.shares[0]).toMatchObject({ opens: 2, listing_views: 3 });
    expect(rpc).toHaveBeenCalledWith('project_share_totals', {
      p_account_id: 'acc-1',
      p_project_id: PROJECT_ID,
    });
    expect(data.totals).toEqual({ shared: 240, opened: 31, listingViews: 77 });
    expect(data.message).toContain('*Lakeshore Greens*');
    expect(data.message).not.toContain('v=');
  });
});
