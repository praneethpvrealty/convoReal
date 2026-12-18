import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requirePlatformAdmin, rpc } = vi.hoisted(() => ({
  requirePlatformAdmin: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('@/lib/auth/platform-admin', () => ({ requirePlatformAdmin }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ rpc }) }));

import { GET } from './route';

beforeEach(() => {
  requirePlatformAdmin.mockReset().mockResolvedValue({ userId: 'admin' });
  rpc.mockReset();
});

describe('GET /api/admin/copilot-usage [CPL-018]', () => {
  it('[CPL-018] returns the command and voice rollups beside usage', async () => {
    rpc.mockImplementation(async (name: string) => ({
      data: [{ name }],
      error: null,
    }));
    const body = await (await GET()).json();
    expect(rpc.mock.calls.map(([name]) => name).sort()).toEqual([
      'copilot_command_summary',
      'copilot_usage_summary',
      'copilot_voice_summary',
    ]);
    expect(body).toMatchObject({
      usage: [{ name: 'copilot_usage_summary' }],
      commands: [{ name: 'copilot_command_summary' }],
      voice: [{ name: 'copilot_voice_summary' }],
      windowDays: 30,
    });
  });

  it('[CPL-018] reports an empty rollup when one is missing, not a 500', async () => {
    rpc.mockImplementation(async (name: string) =>
      name === 'copilot_command_summary'
        ? { data: null, error: { message: 'function does not exist' } }
        : { data: [], error: null }
    );
    const response = await GET();
    expect(response.status).toBe(200);
    expect((await response.json()).commands).toEqual([]);
  });

  it('[CPL-018] is refused to anyone but a platform admin', async () => {
    const { ForbiddenError } = await import('@/lib/auth/account');
    requirePlatformAdmin.mockRejectedValue(new ForbiddenError());
    const response = await GET();
    expect(response.status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
});
