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
    'its members&#x27; logins are deleted too, except a login that is also used for the owner or buyer portal or for another workspace',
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

  it('matches the admin route, which keeps a login used elsewhere', () => {
    expect(read('src/app/api/admin/organizations/[id]/route.ts')).toMatch(
      /loginIsUsedFor\(supabaseAdmin\(\), member\.user_id, \[\s+'profiles',\s+'accounts',\s+'den_users',\s+'buyer_users',\s+\]\)/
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

describe('[BIL-006] what the privacy page says about a subscription being cancelled', () => {
  const entry = section.slice(
    section.indexOf('id="subscriptions-being-cancelled"'),
    section.indexOf('id="administrator-log"')
  );

  it.each([
    'even one that was never paid for',
    'once the workspace is deleted, whoever deleted it',
    'Until Razorpay confirms that it has ended, we keep the Razorpay subscription ID, the workspace&#x27;s internal ID, the date the plan was due to end if you had already cancelled it, and when and how often we tried, with any error',
    'holds no name or contact details, but the subscription ID can be matched to Razorpay&#x27;s own records',
    'We erase it as soon as Razorpay confirms, and check at least once a day until then',
    'its ID can also stay in the payment records above',
  ])('says: %s', (phrase) => {
    expect(entry).toContain(phrase);
  });

  it('says it once', () => {
    expect(section.split('Subscriptions being cancelled')).toHaveLength(2);
  });

  it('says it is kept when our team deletes the workspace too', () => {
    expect(section).toContain(
      'payment records, subscriptions being cancelled and administrator log entries described above are kept in that case as well'
    );
  });

  it('matches what the queue stores', () => {
    const sql = read(
      'supabase/migrations/20261227113851_subscription_cancellation_queue.sql'
    );
    const table = sql.slice(
      sql.indexOf('CREATE TABLE'),
      sql.indexOf('CREATE INDEX')
    );
    const columns = [
      ...table.matchAll(
        /^ {2}([a-z_]+) (?:UUID|TEXT|INT|BOOLEAN|TIMESTAMPTZ)/gm
      ),
    ].map((match) => match[1]);
    expect(columns).toEqual([
      'id',
      'account_id',
      'razorpay_subscription_id',
      'ends_at',
      'attempts',
      'next_attempt_at',
      'last_error',
      'stuck',
      'created_at',
      'updated_at',
    ]);
  });

  it('matches how often the queue checks, and when it erases an entry', () => {
    const code = read('src/lib/billing/deleted-workspace-subscriptions.ts');
    expect(code).toContain('const LONGEST_RETRY_MINUTES = 24 * 60;');
    expect(code).toContain(
      "const ENDED_STATUSES = ['cancelled', 'completed', 'expired'];"
    );
  });
});
