import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const maybeSingle = vi.fn();
const supabaseAdmin = vi.fn(() => ({
  from: (table: string) => {
    expect(table).toBe('beta_program');
    return { select: () => ({ maybeSingle }) };
  },
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => supabaseAdmin(),
}));

import { signupInviteRequired } from './signup-invite-required';

describe('[ACC-014] signupInviteRequired', () => {
  beforeEach(() => {
    maybeSingle.mockReset();
    supabaseAdmin.mockClear();
  });

  it('requires an invite while the gate is on', async () => {
    maybeSingle.mockResolvedValue({
      data: { gate_enabled: true },
      error: null,
    });
    expect(await signupInviteRequired()).toBe(true);
  });

  it('opens the form when the gate is off', async () => {
    maybeSingle.mockResolvedValue({
      data: { gate_enabled: false },
      error: null,
    });
    expect(await signupInviteRequired()).toBe(false);
  });

  it('shows the form when the program row is missing', async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });
    expect(await signupInviteRequired()).toBe(false);
  });

  it('shows the form when the read fails', async () => {
    maybeSingle.mockResolvedValue({
      data: null,
      error: { message: 'boom' },
    });
    expect(await signupInviteRequired()).toBe(false);
  });

  it('shows the form when the client cannot be built', async () => {
    supabaseAdmin.mockImplementationOnce(() => {
      throw new Error('missing env');
    });
    expect(await signupInviteRequired()).toBe(false);
  });
});

describe('[ACC-014] /signup follows the gate', () => {
  const root = process.cwd();

  it('reads the gate on every request and hands it to the form', () => {
    const page = readFileSync(
      join(root, 'src/app/(auth)/signup/page.tsx'),
      'utf8'
    );
    expect(page).toContain("export const dynamic = 'force-dynamic'");
    expect(page).toContain('await signupInviteRequired()');
    expect(page).toContain('inviteRequired={inviteRequired}');
  });

  it('shows the invite-only wall only when an invite is required', () => {
    const form = readFileSync(
      join(root, 'src/components/auth/signup-form.tsx'),
      'utf8'
    );
    expect(form).toContain(
      'if (inviteRequired && !betaToken && !inviteToken && !bypassGate)'
    );
  });

  it('turns the gate off in a migration', () => {
    const sql = readFileSync(
      join(root, 'supabase/migrations/20261209101800_open_signup.sql'),
      'utf8'
    );
    expect(sql).toMatch(/UPDATE beta_program\s+SET gate_enabled = FALSE/);
  });
});
