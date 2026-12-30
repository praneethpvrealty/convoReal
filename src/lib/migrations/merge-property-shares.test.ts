import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const read = (name: string) =>
  readFileSync(join(process.cwd(), 'supabase/migrations', name), 'utf8');
const merge = read('20261230060000_merge_contact_property_shares.sql');
const records = read('20261230060050_merge_contact_journey_and_feedback.sql');
const dealsAndLikes = read('20261230060070_merge_contact_deals_and_likes.sql');
const ratingsAndLinks = read(
  '20261230060080_merge_contact_ratings_and_buyer_links.sql'
);
const showcaseViews = read('20261230060090_merge_contact_showcase_views.sql');
const referrals = read('20261230060095_merge_contact_referrals.sql');
const backfill = read('20261230060100_move_records_of_merged_contacts.sql');

describe('[PRP-107] moving a duplicate’s listing shares', () => {
  it('only the service role can call it, and only within one account', () => {
    expect(merge).toContain('SECURITY INVOKER');
    expect(merge).toContain('FROM anon, authenticated;');
    expect(merge).toContain('TO service_role;');
    expect(merge).toContain('RAISE EXCEPTION');
  });

  it('deletes no share', () => {
    expect(merge + backfill).not.toMatch(/\bDELETE\b/i);
  });

  it('moves the shares of contacts merged earlier to the end of the merge chain', () => {
    expect(backfill).toContain('WITH RECURSIVE chain AS');
    expect(backfill).toContain('AND NOT w.is_merged');
    expect(backfill).toContain(
      'PERFORM merge_contact_property_shares(r.account_id, r.alias_id, r.winner_id);'
    );
  });
});

describe('[PRP-108] moving a duplicate’s listing answers and journey entries', () => {
  it.each(['merge_contact_listing_feedback', 'merge_contact_journey'])(
    'only the service role can call %s, within one account',
    (name) => {
      const start = records.indexOf(`FUNCTION public.${name}(`);
      const body = records.slice(start, records.indexOf('$$;', start));
      expect(body).toContain('SECURITY INVOKER');
      expect(body).toContain('RAISE EXCEPTION');
      expect(records).toMatch(
        new RegExp(
          `REVOKE ALL ON FUNCTION public\\.${name}\\(UUID, UUID, UUID\\)\\s+FROM anon, authenticated;`
        )
      );
      expect(backfill).toContain(
        `PERFORM ${name}(r.account_id, r.alias_id, r.winner_id);`
      );
    }
  );

  it('keeps an agent mark the agent’s when the row changes contact', () => {
    expect(records).toContain(
      "to_jsonb(NEW) - 'contact_id' = to_jsonb(OLD) - 'contact_id'"
    );
  });

  it('never sets a journey status or a deal stage', () => {
    expect(records).not.toMatch(/\bSET\s+status\b|^\s+status = /m);
    expect(records).not.toMatch(/UPDATE deals[^;]*\bstage_id = /);
  });
});

describe('[PRP-109] moving a duplicate’s deals and likes', () => {
  it.each(['merge_contact_deals', 'merge_contact_property_likes'])(
    'only the service role can call %s, within one account',
    (name) => {
      const start = dealsAndLikes.indexOf(`FUNCTION public.${name}(`);
      const body = dealsAndLikes.slice(
        start,
        dealsAndLikes.indexOf('$$;', start)
      );
      expect(body).toContain('SECURITY INVOKER');
      expect(body).toContain('RAISE EXCEPTION');
      expect(dealsAndLikes).toMatch(
        new RegExp(
          `REVOKE ALL ON FUNCTION public\\.${name}\\(UUID, UUID, UUID\\)\\s+FROM anon, authenticated;`
        )
      );
      expect(backfill).toContain(
        `PERFORM ${name}(r.account_id, r.alias_id, r.winner_id);`
      );
    }
  );

  it('changes only the contact of a deal, so no stage, status or notice follows', () => {
    expect(dealsAndLikes).toMatch(
      /UPDATE deals d\s+SET contact_id = p_target_contact_id\s+WHERE/
    );
  });

  it('rewrites the key the WhatsApp Shortlist tap writes', () => {
    const bot = readFileSync(
      join(process.cwd(), 'src/lib/whatsapp/inbound/property-share-replies.ts'),
      'utf8'
    );
    expect(bot).toContain('session_key: `wa:${contactId}`');
    expect(dealsAndLikes).toContain("'wa:' || p_target_contact_id::text");
  });

  it('runs after the answers and journey entries have moved', () => {
    const at = (name: string) => backfill.indexOf(`PERFORM ${name}(`);
    expect(at('merge_contact_listing_feedback')).toBeLessThan(
      at('merge_contact_property_likes')
    );
    expect(at('merge_contact_journey')).toBeLessThan(at('merge_contact_deals'));
  });
});

describe('[PRP-110] moving a duplicate’s ratings and buyer portal links', () => {
  it.each(['merge_contact_property_ratings', 'merge_contact_buyer_links'])(
    'only the service role can call %s, within one account',
    (name) => {
      const start = ratingsAndLinks.indexOf(`FUNCTION public.${name}(`);
      const body = ratingsAndLinks.slice(
        start,
        ratingsAndLinks.indexOf('$$;', start)
      );
      expect(body).toContain('SECURITY INVOKER');
      expect(body).toContain('RAISE EXCEPTION');
      expect(ratingsAndLinks).toMatch(
        new RegExp(
          `REVOKE ALL ON FUNCTION public\\.${name}\\(UUID, UUID, UUID\\)\\s+FROM anon, authenticated;`
        )
      );
      expect(backfill).toContain(
        `PERFORM ${name}(r.account_id, r.alias_id, r.winner_id);`
      );
    }
  );

  it('a portal login never links to a merged-away contact', () => {
    const start = ratingsAndLinks.indexOf(
      'FUNCTION public.find_buyer_contacts'
    );
    expect(
      ratingsAndLinks.slice(start, ratingsAndLinks.indexOf('$$;', start))
    ).toContain('AND NOT c.is_merged');
  });

  it('never makes a revoked link active', () => {
    expect(ratingsAndLinks).not.toContain("'active'");
  });

  it('opens no portal access for an old merge of two different numbers', () => {
    expect(backfill).toMatch(
      /IF r\.same_number THEN\s+PERFORM merge_contact_buyer_links\(/
    );
  });
});

describe('[PLS-024] page views of a merged contact', () => {
  it.each([
    'merged_contact_winner(UUID, UUID)',
    'resolve_showcase_visitor(UUID, TEXT, UUID)',
    'merge_contact_showcase_views(UUID, UUID, UUID)',
  ])('only the service role can call %s', (signature) => {
    const [revokes, grant] = [
      showcaseViews.split(`REVOKE ALL ON FUNCTION public.${signature}`),
      `GRANT EXECUTE ON FUNCTION public.${signature}\n  TO service_role;`,
    ];
    const revoked = revokes
      .slice(1)
      .map((part) => part.slice(0, part.indexOf(';')))
      .join();
    for (const role of ['PUBLIC', 'anon', 'authenticated'])
      expect(revoked).toContain(role);
    expect(showcaseViews).toContain(grant);
  });

  it('touches no access record', () => {
    expect(showcaseViews).not.toMatch(
      /(FROM|INTO|UPDATE|USING|JOIN)\s+(property_share_grants|buyer_contact_links|den_contact_links|property_reshare_links)/i
    );
    expect(showcaseViews).not.toMatch(/expires_at|revoked_at|seller_page_slug/);
  });

  it('is repeated for contacts merged earlier', () => {
    expect(backfill).toContain(
      'PERFORM merge_contact_showcase_views(r.account_id, r.alias_id, r.winner_id);'
    );
  });
});

describe('[PLS-025] referrals of a merged contact', () => {
  it('only the service role can move them, within one account', () => {
    expect(referrals).toContain('SECURITY INVOKER');
    expect(referrals).toContain('RAISE EXCEPTION');
    expect(referrals).toContain('FROM anon, authenticated;');
    expect(referrals).toContain('TO service_role;');
  });

  it('decides no request and changes no deadline or reveal link', () => {
    expect(referrals).not.toMatch(
      /SET\s+(status|share_token|consent_deadline_at|consent_requested_at|approved_at|decided_at)/
    );
  });

  it('is repeated for contacts merged earlier', () => {
    expect(backfill).toContain(
      'PERFORM merge_contact_referrals(r.account_id, r.alias_id, r.winner_id);'
    );
  });
});
