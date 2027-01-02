import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { SUPPORT_EMAIL } from '@/config/support';
import { toErrorResponse } from '@/lib/auth/account';

import { contentPolicyMessage } from './content-policy';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

describe('[SAF-001] a refused text', () => {
  it('reaches the person as the database worded it, and nothing else does', async () => {
    const refused = { code: 'CRV01', message: 'Edit it and try again.' };
    const res = toErrorResponse(refused);
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: refused.message });
    expect(contentPolicyMessage({ code: '23505', message: 'x' })).toBeNull();
    expect(contentPolicyMessage(null)).toBeNull();
  });
});

describe('web and mobile offer the same safety controls', () => {
  it.each([
    [
      '[SAF-002] report a message',
      'src/components/inbox/message-thread.tsx',
      'mobile/app/(app)/conversation/[id].tsx',
      '<ReportDialog',
    ],
    [
      '[SAF-002] report a shared requirement',
      'src/app/(dashboard)/shared-requirements/shared-requirements-content.tsx',
      'mobile/app/(app)/shared-requirement/[id].tsx',
      '<ReportDialog',
    ],
    [
      '[SAF-002] report an offer',
      'src/components/den/bids-content.tsx',
      'mobile/app/(den)/den/bids.tsx',
      '<ReportDialog',
    ],
    [
      '[SAF-004] block a sending agency',
      'src/app/(dashboard)/shared-requirements/shared-requirements-content.tsx',
      'mobile/app/(app)/shared-requirement/[id].tsx',
      'senderBlocked',
    ],
    [
      '[SAF-004] block a bidding agency',
      'src/components/den/bids-content.tsx',
      'mobile/app/(den)/den/bids.tsx',
      'bidder_blocked',
    ],
  ])('%s', (_what, web, mobile, marker) => {
    expect(read(web)).toContain(marker);
    expect(read(mobile)).toContain(marker);
  });

  it('[SAF-003] block a contact', () => {
    expect(read('src/components/contacts/contact-form.tsx')).toContain(
      '<BlockContactControl'
    );
    expect(read('mobile/app/(app)/contact/[id].tsx')).toContain(
      '<BlockContactField'
    );
  });

  it('[SAF-006] tell a member their workspace is archived', () => {
    expect(read('src/app/(dashboard)/dashboard-shell.tsx')).toContain(
      '{isAccountArchived && ('
    );
    expect(read('mobile/app/(app)/_layout.tsx')).toContain(
      'if (archived) return <ArchivedWorkspace />'
    );
  });

  it('[SAF-007] show the support address', () => {
    expect(SUPPORT_EMAIL).toMatch(/^[^@\s]+@[^@\s]+$/);
    expect(read('src/app/help/page.tsx')).toContain('BRANDING.supportEmail');
    for (const screen of [
      'mobile/app/(app)/(tabs)/more.tsx',
      'mobile/app/(den)/den/settings.tsx',
      'mobile/components/archived-workspace.tsx',
    ]) {
      expect(read(screen)).toContain('SUPPORT_EMAIL');
    }
  });
});
