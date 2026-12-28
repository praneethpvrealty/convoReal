import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import PrivacyPage from './page';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

const html = renderToStaticMarkup(PrivacyPage()).replace(/\s+/g, ' ');
const section = html.slice(
  html.indexOf('id="data-deletion"'),
  html.lastIndexOf('</section>')
);

function bucketsByVisibility() {
  const buckets = new Map<string, boolean>();
  const dir = join(process.cwd(), 'supabase/migrations');
  for (const file of readdirSync(dir).sort()) {
    const sql = readFileSync(join(dir, file), 'utf8');
    for (const [, id, visible] of sql.matchAll(
      /INSERT INTO storage\.buckets[^;]*?VALUES\s*\(\s*'([a-z-]+)',\s*'[a-z-]+',\s*(true|false)/gi
    )) {
      buckets.set(id, visible.toLowerCase() === 'true');
    }
  }
  const named = (visible: boolean) =>
    [...buckets].filter(([, v]) => v === visible).map(([id]) => id);
  return { open: named(true).sort(), closed: named(false).sort() };
}

describe('[ACC-042] what the privacy page says a deletion leaves behind', () => {
  it.each([
    'the records of its contacts, properties, conversations and deals are deleted with you',
    'the workspace and its data stay with that organisation',
    'The contact and property records each agency holds stay with that agency',
    'deleting a login or a workspace does not delete every file',
    'These files stay in our storage, with no set erasure date',
    'listing and project photos, videos, flyers, floor plans and documents',
    'files uploaded to send in chats, message templates and automated flows',
    'profile pictures, and workspace logos and branding',
    'call recordings, deal documents, invoices and signature images',
    'Anyone who has the link to a file in the first three groups can still open it after the deletion',
    'the logins of all its members are deleted too',
    'Your login is deleted at once, unless you delete from the owner portal and also use that login for a workspace or as a buyer',
    'if you also use the owner or buyer portal with that login, your portal account is deleted too',
  ])('says: %s', (phrase) => {
    expect(section).toContain(phrase);
  });

  it('discloses what a kept beta invitation holds', () => {
    const invitations = section.slice(section.indexOf('id="invitations"'));
    expect(invitations).toContain('invitations it sent and the one it was');
    expect(invitations).toContain('phone number and email address');
    expect(invitations).toContain('it has no set erasure date');
  });

  it('matches the deletion routes, which remove contact photos and no other file', () => {
    for (const path of [
      'src/app/api/account/delete/route.ts',
      'src/app/api/admin/organizations/[id]/route.ts',
    ]) {
      const route = read(path);
      expect(route).toContain('await removeAccountContactPhotos(');
      expect(route).not.toMatch(/\.storage\b|beta_invites/);
    }
  });

  it('matches the owner portal route, which keeps a login used elsewhere', () => {
    expect(read('src/app/api/den/account/route.ts')).toMatch(
      /loginIsUsedFor\(db, ctx\.userId, \[\s+'profiles',\s+'accounts',\s+'buyer_users',\s+\]\)/
    );
  });

  it('matches which storage buckets are open to anyone with a link', () => {
    expect(bucketsByVisibility()).toEqual({
      open: [
        'announcements',
        'avatars',
        'chat-media',
        'flow-media',
        'greetings',
        'property-documents',
        'property-images',
        'property-videos',
      ],
      closed: [
        'call-recordings',
        'contact-photos',
        'deal-documents',
        'deal-invoices',
        'generated-invoices',
        'guidance-value-sources',
        'property-images-private',
        'signatures',
      ],
    });
  });

  it('matches how an invitation survives the workspace', () => {
    const sql = read('supabase/migrations/188_beta_invites.sql');
    expect(sql).toMatch(
      /issued_by_account_id UUID REFERENCES accounts\(id\) ON DELETE SET NULL/
    );
    expect(sql).toMatch(
      /accepted_account_id UUID REFERENCES accounts\(id\) ON DELETE SET NULL/
    );
  });
});
