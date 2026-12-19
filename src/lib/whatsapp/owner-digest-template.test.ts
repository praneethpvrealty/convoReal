import { describe, it, expect } from 'vitest';
import {
  buildOwnerDigestTemplatePayload,
  buildOwnerDigestParams,
  buildOwnerDigestConsentTemplatePayload,
  buildOwnerDigestConsentParams,
  OWNER_DIGEST_TEMPLATE_NAME,
  OWNER_DIGEST_CONSENT_TEMPLATE_NAME,
  OWNER_DIGEST_INTRO_CONSENT_TEMPLATE_NAME,
  buildOwnerDigestIntroConsentTemplatePayload,
  buildOwnerDigestIntroConsentParams,
  buildOwnerDigestConsentGreeting,
  buildOwnerListingUpdateConsentTemplatePayload,
  OWNER_INTRO_CONSENT_TEMPLATE_NAMES,
  OWNER_LISTING_UPDATE_CONSENT_TEMPLATE_NAME,
  CONSENT_YES_TEXT,
  CONSENT_NO_TEXT,
} from './owner-digest-template';
import { validateTemplatePayload } from './template-validators';

describe('buildOwnerDigestTemplatePayload', () => {
  it('passes the same validator the submit API runs', () => {
    const payload = buildOwnerDigestTemplatePayload();
    expect(() => validateTemplatePayload(payload)).not.toThrow();
    expect(payload.name).toBe(OWNER_DIGEST_TEMPLATE_NAME);
  });

  it('is a Utility template with the pause quick reply', () => {
    const payload = buildOwnerDigestTemplatePayload();
    expect(payload.category).toBe('Utility');
    expect(payload.body_text).not.toMatch(/\bbuyer\b/i);
    const quickReplies = (payload.buttons ?? []).filter(
      (b) => b.type === 'QUICK_REPLY'
    );
    expect(quickReplies.map((b) => ('text' in b ? b.text : ''))).toContain(
      'Pause updates'
    );
  });

  it('provides a sample value for every body param', () => {
    const payload = buildOwnerDigestTemplatePayload();
    const paramCount = new Set(payload.body_text.match(/\{\{\d+\}\}/g)).size;
    expect(payload.sample_values?.body?.length).toBe(paramCount);
  });
});

describe('buildOwnerDigestParams', () => {
  it('names both listings for two properties', () => {
    const params = buildOwnerDigestParams(
      'Gopi Krishnan',
      ['Premium Commercial Property, Hoodi', 'Vacant Plot, JP Nagar'],
      'this week',
      '4 new enquiries · 1 site visit scheduled'
    );
    expect(params).toEqual([
      'Gopi',
      'your listings "Premium Commercial Property, Hoodi" and "Vacant Plot, JP Nagar" (this week)',
      '4 new enquiries · 1 site visit scheduled',
    ]);
  });

  it('names the single property and falls back on the name', () => {
    const params = buildOwnerDigestParams(
      null,
      ['Vacant Plot, JP Nagar'],
      'today',
      '1 showcase view'
    );
    expect(params[0]).toBe('there');
    expect(params[1]).toBe('your listing "Vacant Plot, JP Nagar" (today)');
  });

  it('uses a count phrase for more than two properties', () => {
    const params = buildOwnerDigestParams(
      'Gopi',
      ['A', 'B', 'C'],
      'this week',
      'x'
    );
    expect(params[1]).toBe('your 3 listings ("A" and more) (this week)');
  });

  it('never produces empty or multi-line params', () => {
    const params = buildOwnerDigestParams(
      '  ',
      ['', '  ', ''],
      'this week',
      ''
    );
    for (const p of params) {
      expect(p.length).toBeGreaterThan(0);
      expect(p).not.toMatch(/\n/);
    }
  });
});

describe('buildOwnerDigestConsentTemplatePayload', () => {
  it('passes the same validator the submit API runs', () => {
    const payload = buildOwnerDigestConsentTemplatePayload();
    expect(() => validateTemplatePayload(payload)).not.toThrow();
    expect(payload.name).toBe(OWNER_DIGEST_CONSENT_TEMPLATE_NAME);
    expect(payload.category).toBe('Utility');
    expect(payload.body_text).not.toMatch(/\bbuyer\b/i);
  });

  it('offers exactly the Yes/No quick replies the webhook parser understands', () => {
    const payload = buildOwnerDigestConsentTemplatePayload();
    const texts = (payload.buttons ?? []).map((b) =>
      'text' in b ? b.text : ''
    );
    expect(texts).toEqual([CONSENT_YES_TEXT, CONSENT_NO_TEXT]);
  });

  it('provides a sample value for every body param', () => {
    const payload = buildOwnerDigestConsentTemplatePayload();
    const paramCount = new Set(payload.body_text.match(/\{\{\d+\}\}/g)).size;
    expect(payload.sample_values?.body?.length).toBe(paramCount);
  });
});

describe('buildOwnerDigestConsentParams', () => {
  it('builds first name and a listings phrase that names the properties', () => {
    expect(
      buildOwnerDigestConsentParams('Gopi Krishnan', [
        'Premium Plot, Hoodi',
        'Vacant Plot, JP Nagar',
      ])
    ).toEqual([
      'Gopi',
      'your listings "Premium Plot, Hoodi" and "Vacant Plot, JP Nagar"',
    ]);
    expect(
      buildOwnerDigestConsentParams(null, ['Premium Plot, Hoodi'])
    ).toEqual(['there', 'your listing "Premium Plot, Hoodi"']);
    expect(buildOwnerDigestConsentParams(null, [''])).toEqual([
      'there',
      'your listing',
    ]);
  });
});

describe('buildOwnerDigestIntroConsentTemplatePayload', () => {
  it('[INB-064] passes the submit validator with a sample for every param', () => {
    const payload = buildOwnerDigestIntroConsentTemplatePayload();
    expect(() => validateTemplatePayload(payload)).not.toThrow();
    expect(payload.name).toBe(OWNER_DIGEST_INTRO_CONSENT_TEMPLATE_NAME);
    expect(payload.name).not.toBe(OWNER_DIGEST_CONSENT_TEMPLATE_NAME);
    expect(payload.category).toBe('Utility');
    const paramCount = new Set(payload.body_text.match(/\{\{\d+\}\}/g)).size;
    expect(paramCount).toBe(4);
    expect(payload.sample_values?.body?.length).toBe(paramCount);
  });

  it('introduces the sender and keeps the consent buttons', () => {
    const payload = buildOwnerDigestIntroConsentTemplatePayload();
    expect(payload.body_text).toMatch(
      /^Hi \{\{1\}\}, this is \{\{2\}\} from \{\{3\}\}, and this is my business number\./
    );
    expect(payload.body_text).toContain('STOP UPDATES or START UPDATES');
    expect(
      (payload.buttons ?? []).map((b) => ('text' in b ? b.text : ''))
    ).toEqual([CONSENT_YES_TEXT, CONSENT_NO_TEXT]);
  });
});

describe('buildOwnerDigestIntroConsentParams', () => {
  it('fills owner, agent, agency and listing', () => {
    expect(
      buildOwnerDigestIntroConsentParams(
        'Tarun Meridian',
        ['3 BHK Flat for Sale in Prestige Meridian Park'],
        { agentName: 'Praneeth', agencyName: ' Arivartha Realty ' }
      )
    ).toEqual([
      'Tarun',
      'Praneeth',
      'Arivartha Realty',
      'your listing "3 BHK Flat for Sale in Prestige Meridian Park"',
    ]);
  });

  it('returns null without both names, so the plain template is used', () => {
    expect(
      buildOwnerDigestIntroConsentParams('Tarun', ['A'], {
        agentName: 'Praneeth',
      })
    ).toBeNull();
    expect(
      buildOwnerDigestIntroConsentParams('Tarun', ['A'], {
        agentName: ' ',
        agencyName: 'Arivartha Realty',
      })
    ).toBeNull();
  });
});

describe('buildOwnerListingUpdateConsentTemplatePayload', () => {
  it('[INB-064] is a valid Utility retry under a new name with the same four params', () => {
    const payload = buildOwnerListingUpdateConsentTemplatePayload();
    expect(() => validateTemplatePayload(payload)).not.toThrow();
    expect(payload.name).toBe(OWNER_LISTING_UPDATE_CONSENT_TEMPLATE_NAME);
    expect(payload.category).toBe('Utility');
    expect(payload.body_text).toMatch(
      /^Hi \{\{1\}\}, this is \{\{2\}\} from \{\{3\}\} about \{\{4\}\}\./
    );
    expect(payload.body_text).not.toMatch(
      /save|business number|keep you informed/i
    );
    expect(new Set(payload.body_text.match(/\{\{\d+\}\}/g)).size).toBe(4);
    expect(payload.sample_values?.body?.length).toBe(4);
    expect(
      (payload.buttons ?? []).map((b) => ('text' in b ? b.text : ''))
    ).toEqual([CONSENT_YES_TEXT, CONSENT_NO_TEXT]);
  });

  it('[INB-064] is tried before the original introduction', () => {
    expect(OWNER_INTRO_CONSENT_TEMPLATE_NAMES).toEqual([
      OWNER_LISTING_UPDATE_CONSENT_TEMPLATE_NAME,
      OWNER_DIGEST_INTRO_CONSENT_TEMPLATE_NAME,
    ]);
  });
});

describe('buildOwnerDigestConsentGreeting', () => {
  it('[INB-064] carries whichever of agent and agency is known', () => {
    expect(
      buildOwnerDigestConsentGreeting('Tarun Meridian', {
        agentName: 'Praneeth',
        agencyName: 'Aryavarta Ventures',
      })
    ).toBe('Tarun, this is Praneeth from Aryavarta Ventures');
    expect(
      buildOwnerDigestConsentGreeting('Tarun', {
        agencyName: 'Aryavarta Ventures',
      })
    ).toBe('Tarun, this is Aryavarta Ventures');
    expect(buildOwnerDigestConsentGreeting(null, { agentName: ' ' })).toBe(
      'there'
    );
  });
});
