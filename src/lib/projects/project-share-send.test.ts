import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  resolveConversation: vi.fn(),
  send: vi.fn(),
  resolveSendLanguage: vi.fn(),
}));

vi.mock('@/lib/conversations/resolve', () => ({
  resolveConversation: mocks.resolveConversation,
}));
vi.mock('@/lib/whatsapp/meta-api-dispatcher', () => ({
  sendWhatsAppMessageAndPersist: mocks.send,
}));
vi.mock('@/lib/showcase/account-showcase-url', () => ({
  accountShowcaseBase: vi.fn(),
}));
vi.mock('@/lib/whatsapp/template-language', async (original) => ({
  ...(await original<typeof import('@/lib/whatsapp/template-language')>()),
  resolveSendLanguage: mocks.resolveSendLanguage,
}));

import type { Project } from '@/types';
import {
  PROJECT_SHARE_NO_PUBLIC_LISTING_ERROR,
  PROJECT_SHARE_WINDOW_CLOSED_ERROR,
  sendProjectToContact,
} from './project-share-send';

const PROJECT = {
  id: 'proj-1',
  account_id: 'acc-1',
  name: 'Lakeshore Greens',
  city: 'Bengaluru',
} as Project;
const CONTACT = { id: 'contact-9', name: 'Asha Rao', phone: '+91 99000 00001' };
const UNITS = [
  { title: '3 BHK', price: 21500000, status: 'Available', is_published: true },
];
const TEMPLATE = {
  name: 'property_selection_update',
  language: 'en_US',
  status: 'APPROVED',
  body_text: 'Hi {{1}}! {{2}}',
  buttons: [
    { type: 'QUICK_REPLY' },
    { type: 'QUICK_REPLY' },
    { type: 'URL', url: 'https://www.example.com/{{1}}' },
  ],
};

function fakeDb(
  lastCustomerAt: string | null,
  templates: unknown[],
  windowError: { message: string } | null = null,
  templateError: { message: string } | null = null
) {
  return {
    from: (table: string) => {
      const builder = {
        select: () => builder,
        eq: () => builder,
        in: () => builder,
        order: () => builder,
        limit: () => builder,
        maybeSingle: async () => ({
          data: lastCustomerAt ? { created_at: lastCustomerAt } : null,
          error: windowError,
        }),
        then: (resolve: (value: unknown) => unknown) =>
          resolve({
            data: table === 'message_templates' ? templates : [],
            error: table === 'message_templates' ? templateError : null,
          }),
      };
      return builder;
    },
  } as never;
}

function send(
  db: never,
  over: { units?: typeof UNITS; contact?: typeof CONTACT } = {}
) {
  return sendProjectToContact({
    db,
    accountId: 'acc-1',
    userId: 'user-1',
    contact: over.contact ?? CONTACT,
    project: PROJECT,
    pack: {
      units: over.units ?? UNITS,
      showcaseBase: 'https://acme.example.com/',
    },
  });
}

describe('[PRP-083] sending a project from the business number', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveConversation.mockResolvedValue({
      conversation: { id: 'conv-1' },
      error: null,
    });
    mocks.resolveSendLanguage.mockResolvedValue('en');
    mocks.send.mockResolvedValue({ success: true });
  });

  it('sends the full message with the tracked link inside the 24-hour window', async () => {
    const result = await send(fakeDb(new Date().toISOString(), [TEMPLATE]));
    expect(result).toMatchObject({ sent: true, delivery: 'free_text' });
    const args = mocks.send.mock.calls[0][0];
    expect(args.kind).toBe('text');
    expect(args.text).toContain('Hi Asha,');
    expect(args.text).toContain(
      'https://acme.example.com/projects/lakeshore-greens?v=contact-9'
    );
  });

  it('sends nothing when the 24-hour window could not be read', async () => {
    const result = await send(fakeDb(null, [TEMPLATE], { message: 'timeout' }));
    expect(result).toMatchObject({
      sent: false,
      error: 'Could not check the conversation. Try again.',
    });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('falls back to the template when the free-form send finds the window closed', async () => {
    mocks.send
      .mockResolvedValueOnce({
        success: false,
        error: '(#131047) Re-engagement message',
      })
      .mockResolvedValueOnce({ success: true });
    const result = await send(fakeDb(new Date().toISOString(), [TEMPLATE]));
    expect(result).toMatchObject({ sent: true, delivery: 'template' });
    expect(mocks.send.mock.calls.map((call) => call[0].kind)).toEqual([
      'text',
      'template',
    ]);
  });

  it('prefers the English template when the contact language has none', async () => {
    mocks.resolveSendLanguage.mockResolvedValue('te');
    const result = await send(
      fakeDb('2026-01-01T00:00:00Z', [
        { ...TEMPLATE, language: 'hi' },
        { ...TEMPLATE, language: 'en_US' },
      ])
    );
    expect(result).toMatchObject({ sent: true, delivery: 'template' });
    expect(mocks.send.mock.calls[0][0].templateLanguage).toBe('en_US');
  });

  it('reports a failed template lookup as a retry, not as an unapproved template', async () => {
    const result = await send(
      fakeDb('2026-01-01T00:00:00Z', [TEMPLATE], null, { message: 'timeout' })
    );
    expect(result).toMatchObject({
      sent: false,
      error: 'Could not check the templates. Try again.',
    });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('sends the approved template with the project page on its button outside the window', async () => {
    const result = await send(fakeDb('2026-01-01T00:00:00Z', [TEMPLATE]));
    expect(result).toMatchObject({ sent: true, delivery: 'template' });
    const args = mocks.send.mock.calls[0][0];
    expect(args.kind).toBe('template');
    expect(args.templateName).toBe('property_selection_update');
    expect(args.templateParams[0]).toBe('Asha');
    expect(args.templateParams[1]).toContain('Lakeshore Greens');
    expect(args.messageParams.buttonParams).toEqual({
      2: 'projects/lakeshore-greens?v=contact-9&ref=acc-1',
    });
  });

  it('[PRP-084] prefers the approved project share template over the listings update one', async () => {
    const dedicated = {
      name: 'property_project_share',
      language: 'en_US',
      status: 'APPROVED',
      body_text: 'Hi {{1}} 👋 {{2}}',
      buttons: [{ type: 'URL', url: 'https://www.example.com/{{1}}' }],
    };
    const result = await send(
      fakeDb('2026-01-01T00:00:00Z', [TEMPLATE, dedicated])
    );
    expect(result).toMatchObject({ sent: true, delivery: 'template' });
    const args = mocks.send.mock.calls[0][0];
    expect(args.templateName).toBe('property_project_share');
    expect(args.templateParams[0]).toBe('Asha');
    expect(args.templateParams[1]).toContain('Lakeshore Greens');
    expect(args.messageParams.buttonParams).toEqual({
      0: 'projects/lakeshore-greens?v=contact-9&ref=acc-1',
    });
  });

  it('[PRP-084] keeps the listings update template while the project share one awaits approval', async () => {
    const pending = {
      ...TEMPLATE,
      name: 'property_project_share',
      status: 'PENDING',
    };
    const result = await send(
      fakeDb('2026-01-01T00:00:00Z', [pending, TEMPLATE])
    );
    expect(result).toMatchObject({ sent: true, delivery: 'template' });
    expect(mocks.send.mock.calls[0][0].templateName).toBe(
      'property_selection_update'
    );
  });

  it('sends nothing outside the window without an approved template', async () => {
    const pending = { ...TEMPLATE, status: 'PENDING' };
    const result = await send(fakeDb(null, [pending]));
    expect(result).toMatchObject({
      sent: false,
      error: PROJECT_SHARE_WINDOW_CLOSED_ERROR,
    });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('sends no template when the project has no public listing to link to', async () => {
    const result = await send(fakeDb(null, [TEMPLATE]), {
      units: [{ ...UNITS[0], is_published: false }],
    });
    expect(result).toMatchObject({
      sent: false,
      error: PROJECT_SHARE_NO_PUBLIC_LISTING_ERROR,
    });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('refuses a contact without a phone number', async () => {
    const result = await send(fakeDb(null, [TEMPLATE]), {
      contact: { ...CONTACT, phone: '' },
    });
    expect(result.sent).toBe(false);
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.resolveConversation).not.toHaveBeenCalled();
  });
});

describe('[PRP-083] project_share_status contact visibility', () => {
  it('lists only contacts the caller may read under contacts_select', async () => {
    const { readFileSync } = await import('node:fs');
    const sql = readFileSync(
      'supabase/migrations/20261209100000_project_shares.sql',
      'utf8'
    );
    const fn = sql.slice(
      sql.indexOf('CREATE OR REPLACE FUNCTION public.project_share_status')
    );
    expect(fn).toContain('c.assigned_agent_id = (SELECT auth.uid())');
    expect(fn).toContain("IN ('org_manager', 'org_coordinator')");
    expect(fn).toContain("IN ('org_manager', 'org_leader')");
    expect(fn).toContain('c.assigned_team_id = (');
    expect(sql).toContain(
      'SELECT 1 FROM contacts c WHERE c.id = project_shares.contact_id'
    );
    for (const policy of ['project_shares_insert', 'project_shares_update']) {
      const altered = sql.slice(
        sql.indexOf(`ALTER POLICY ${policy} ON project_shares`)
      );
      const check = altered.slice(0, altered.indexOf(';'));
      expect(check).toContain("is_account_writer(account_id, 'agent')");
      expect(check).toContain('pr.account_id = project_shares.account_id');
      expect(check).toContain('c.account_id = project_shares.account_id');
    }
    const record = sql.slice(
      sql.indexOf('CREATE OR REPLACE FUNCTION public.record_project_share'),
      sql.indexOf('CREATE OR REPLACE FUNCTION public.project_share_status')
    );
    expect(record).toContain('SECURITY INVOKER');
    expect(record).toContain('IF NOT FOUND THEN');
    expect(record).toContain("RAISE EXCEPTION 'project share not recorded'");
    expect(record).toContain(
      'WHERE pr.id = p_project_id AND pr.account_id = p_account_id'
    );
    expect(record).toContain(
      'WHERE c.id = p_contact_id AND c.account_id = p_account_id'
    );
    const totals = sql.slice(
      sql.indexOf('CREATE OR REPLACE FUNCTION public.project_share_totals')
    );
    expect(totals).toContain('c.assigned_agent_id = (SELECT auth.uid())');
    expect(totals).toContain('is_account_member(p_account_id)');
    expect(totals.slice(0, totals.indexOf('$$;'))).not.toContain('LIMIT');
  });
});
