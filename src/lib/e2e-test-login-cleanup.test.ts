import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { deleteTestLogin } from '../../e2e/support/delete-test-login.mjs';

function fakeAdmin(failing?: 'workspace' | 'login') {
  const calls: string[] = [];
  const result = (step: 'workspace' | 'login') => ({
    error: failing === step ? { message: `${step} refused` } : null,
  });
  const admin = {
    from: (table: string) => ({
      delete: () => ({
        eq: async (column: string, value: string) => {
          calls.push(`delete ${table} where ${column}=${value}`);
          return result('workspace');
        },
      }),
    }),
    auth: {
      admin: {
        deleteUser: async (id: string) => {
          calls.push(`deleteUser ${id}`);
          return result('login');
        },
      },
    },
  };
  return { admin, calls };
}

describe('E2E test login cleanup', () => {
  it('deletes the workspace the login owns before the login', async () => {
    const { admin, calls } = fakeAdmin();
    await deleteTestLogin(admin, 'user-1');
    expect(calls).toEqual([
      'delete accounts where owner_user_id=user-1',
      'deleteUser user-1',
    ]);
  });

  it('stops before the login when the workspace delete fails', async () => {
    const { admin, calls } = fakeAdmin('workspace');
    await expect(deleteTestLogin(admin, 'user-1')).rejects.toThrow(
      'workspace refused'
    );
    expect(calls).not.toContain('deleteUser user-1');
  });

  it('reports a refused login delete', async () => {
    const { admin } = fakeAdmin('login');
    await expect(deleteTestLogin(admin, 'user-1')).rejects.toThrow(
      'login refused'
    );
  });

  it('is the only way the E2E scripts delete a login', () => {
    for (const script of ['provision.ts', 'agent-inventory-sharing.mjs']) {
      const source = readFileSync(join(process.cwd(), 'e2e', script), 'utf8');
      expect(source).toContain('await deleteTestLogin(admin, ');
      expect(source).not.toContain('admin.deleteUser(');
    }
  });
});
