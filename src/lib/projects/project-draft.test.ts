import { describe, expect, it } from 'vitest';
import {
  applyProjectResearch,
  cleanReraRegistrations,
  newReraSuggestions,
  projectReraRegistrations,
  BLANK_PROJECT_DRAFT,
  parseProjectResearch,
  projectDraftFromListing,
  projectDraftPayload,
  changedProjectFields,
  splitLines,
  toProjectDraft,
  toProjectResearch,
  type ProjectResearch,
  MAX_PROJECT_RERA,
  withReraSuggestion,
} from './project-draft';

const RESEARCH: ProjectResearch = {
  builder: 'Lakeshore Homes',
  possession_date: '2027-06-01',
  total_units: 480,
  total_floors: 24,
  towers: 6,
  total_land_acres: 9.5,
  rera_number: 'PRM/KA/RERA/1251/308/PR/000000/000001',
  rera_registrations: [
    { number: 'PRM/KA/RERA/1251/308/PR/000000/000001', covers: 'Phase 1' },
    { number: 'PRM/KA/RERA/1251/308/PR/000000/000002', covers: 'Phase 2' },
  ],
  clubhouse: 'A 30,000 sq ft clubhouse with a gym and pool.',
  description: 'Six towers beside the lake.',
  amenities: ['Swimming Pool', 'Gymnasium'],
  highlights: ['80% open space'],
  sources: ['lakeshorehomes.example', 'portal.example'],
};

describe('[PRP-077] a project drafted from a listing and filled from the web', () => {
  it('starts from the listing project name and location only', () => {
    expect(
      projectDraftFromListing({
        project: ' Lakeshore Greens ',
        sublocality: 'Hoodi',
        city: 'Bengaluru',
      })
    ).toEqual({
      ...BLANK_PROJECT_DRAFT,
      name: 'Lakeshore Greens',
      sublocality: 'Hoodi',
      city: 'Bengaluru',
    });
    expect(projectDraftFromListing({}).name).toBe('');
  });

  it('fills only the fields the agent left empty and says which', () => {
    const { draft, filled } = applyProjectResearch(
      {
        ...BLANK_PROJECT_DRAFT,
        name: 'Lakeshore Greens',
        builder: 'Typed By Agent',
        amenities: ['gymnasium', 'Tennis Court'],
      },
      RESEARCH
    );
    expect(draft.builder).toBe('Typed By Agent');
    expect(draft.total_units).toBe('480');
    expect(draft.total_land_acres).toBe('9.5');
    expect(draft.amenities).toEqual([
      'gymnasium',
      'Tennis Court',
      'Swimming Pool',
    ]);
    expect(draft.detail_sources).toEqual([
      'lakeshorehomes.example',
      'portal.example',
    ]);
    expect(filled).toEqual([
      'Possession',
      'Clubhouse',
      'Description',
      'Total units',
      'Floors',
      'Towers',
      'Land area',
      'Amenities',
      'Highlights',
    ]);
  });

  it('never writes a RERA number found online into the draft', () => {
    const { draft, filled } = applyProjectResearch(
      { ...BLANK_PROJECT_DRAFT, name: 'Lakeshore Greens' },
      RESEARCH
    );
    expect(draft.rera_registrations).toEqual([]);
    expect(filled).not.toContain('RERA number');
  });

  it('records no sources when the lookup added nothing', () => {
    const full = applyProjectResearch(
      { ...BLANK_PROJECT_DRAFT, name: 'Lakeshore Greens' },
      RESEARCH
    ).draft;
    const again = applyProjectResearch(
      { ...full, detail_sources: [] },
      RESEARCH
    );
    expect(again.filled).toEqual([]);
    expect(again.draft.detail_sources).toEqual([]);
  });

  it('reads the model reply out of surrounding text and drops bad values', () => {
    const research = parseProjectResearch(
      'Here you go:\n```json\n{"builder":"Lakeshore Homes","total_units":-4,"towers":"6","possession_date":"June 2027","amenities":["Pool","pool",""," Gym "],"rera_number":42}\n```',
      ['lakeshorehomes.example']
    );
    expect(research).toMatchObject({
      builder: 'Lakeshore Homes',
      total_units: null,
      towers: 6,
      possession_date: '',
      amenities: ['Pool', 'Gym'],
      rera_number: '',
      sources: ['lakeshorehomes.example'],
    });
  });

  it('treats an empty reply as nothing found and an unreadable one as a failure', () => {
    expect(parseProjectResearch('{}')).toBeNull();
    expect(() => parseProjectResearch('I could not find it.')).toThrow();
    expect(() => parseProjectResearch('{not json}')).toThrow();
    expect(toProjectResearch(null)).toBeNull();
    expect(toProjectResearch({ builder: '', amenities: [] })).toBeNull();
  });

  it('accepts a month as a possession date and refuses a non-date', () => {
    expect(
      toProjectResearch({ possession_date: '2027-06' })?.possession_date
    ).toBe('2027-06-01');
    expect(
      projectDraftPayload({
        ...BLANK_PROJECT_DRAFT,
        name: 'X Towers',
        possession_date: 'next year',
      })
    ).toEqual({ error: 'Possession date must be a valid date.' });
  });

  it('builds the saved row: a name is required and blanks stay null', () => {
    expect(projectDraftPayload(BLANK_PROJECT_DRAFT)).toEqual({
      error: 'A project needs a name.',
    });
    const result = projectDraftPayload({
      ...BLANK_PROJECT_DRAFT,
      name: '  Lakeshore Greens ',
      total_units: '480',
      towers: '0',
      total_land_acres: '9.5',
      rera_registrations: [{ number: ' PRM/KA/1 ', covers: '' }],
      amenities: ['Pool', 'pool'],
    });
    expect(result).toEqual({
      payload: {
        name: 'Lakeshore Greens',
        builder: null,
        sublocality: null,
        city: null,
        possession_date: null,
        total_units: 480,
        total_floors: null,
        towers: null,
        total_land_acres: 9.5,
        rera_number: 'PRM/KA/1',
        rera_registrations: [{ number: 'PRM/KA/1', covers: '' }],
        clubhouse: null,
        description: null,
        amenities: ['Pool'],
        highlights: [],
        detail_sources: [],
      },
    });
  });

  it('reads a request body into a draft without trusting its shape', () => {
    const draft = toProjectDraft({
      name: 'Lakeshore Greens',
      total_units: 480,
      amenities: 'Pool',
      highlights: ['Lake view', 7],
      account_id: 'someone-else',
    });
    expect(draft.name).toBe('Lakeshore Greens');
    expect(draft.total_units).toBe('480');
    expect(draft.amenities).toEqual([]);
    expect(draft.highlights).toEqual(['Lake view']);
    expect(draft).not.toHaveProperty('account_id');
    expect(toProjectDraft(null)).toEqual(BLANK_PROJECT_DRAFT);
  });

  it('splits typed lists on new lines only, so a comma stays inside an entry', () => {
    expect(
      splitLines('Close to ORR, Whitefield and the airport\nPool\n\npool')
    ).toEqual(['Close to ORR, Whitefield and the airport', 'Pool']);
  });

  it('refuses a calendar date that does not exist', () => {
    expect(
      projectDraftPayload({
        ...BLANK_PROJECT_DRAFT,
        name: 'Lakeshore Greens',
        possession_date: '2026-02-30',
      })
    ).toEqual({ error: 'Possession date must be a valid date.' });
    expect(
      toProjectResearch({ builder: 'B', possession_date: '2026-04-31' })
        ?.possession_date
    ).toBe('');
  });
});

describe('[PRP-078] a saved project opened for editing', () => {
  it('fills the form from the stored row and saves back the same values', () => {
    const draft = toProjectDraft({
      id: 'proj-1',
      name: 'Lakeshore Greens',
      builder: null,
      possession_date: '2027-06-01',
      total_units: 480,
      towers: 6,
      total_land_acres: 9.5,
      rera_number: 'PRM/KA/1',
      amenities: ['Swimming Pool'],
      highlights: null,
      detail_sources: ['portal.example'],
    });
    expect(draft).toEqual({
      ...BLANK_PROJECT_DRAFT,
      name: 'Lakeshore Greens',
      possession_date: '2027-06-01',
      total_units: '480',
      towers: '6',
      total_land_acres: '9.5',
      rera_registrations: [{ number: 'PRM/KA/1', covers: '' }],
      amenities: ['Swimming Pool'],
      detail_sources: ['portal.example'],
    });
    const result = projectDraftPayload(draft);
    expect('payload' in result && result.payload).toMatchObject({
      name: 'Lakeshore Greens',
      builder: null,
      total_units: 480,
      towers: 6,
      total_land_acres: 9.5,
      rera_number: 'PRM/KA/1',
      highlights: [],
    });
  });

  it('sends only what the agent changed, so untouched fields are never rewritten', () => {
    const saved = toProjectDraft({
      name: 'Lakeshore Greens',
      builder: 'Old Builder',
      amenities: ['Gym, spa', 'Pool'],
    });
    const lists = {
      amenities: splitLines(saved.amenities.join('\n')),
      highlights: splitLines(saved.highlights.join('\n'), 10),
    };
    expect(changedProjectFields(saved, { ...saved, ...lists })).toEqual({});
    expect(
      changedProjectFields(saved, {
        ...saved,
        ...lists,
        builder: 'Lakeshore Homes',
        name: 'Lakeshore Greens ',
      })
    ).toEqual({ builder: 'Lakeshore Homes' });
  });

  it('keeps every amenity the web form can store through an edit and a lookup', () => {
    const many = Array.from({ length: 60 }, (_, i) => `Amenity ${i + 1}`);
    const saved = toProjectDraft({ name: 'Lakeshore Greens', amenities: many });
    expect(saved.amenities).toEqual(many);
    const { draft } = applyProjectResearch(saved, RESEARCH);
    expect(draft.amenities.slice(0, 60)).toEqual(many);
    expect(draft.amenities).toHaveLength(62);
  });

  it('reads a number typed with separators and refuses one that is not a number', () => {
    const base = { ...BLANK_PROJECT_DRAFT, name: 'Lakeshore Greens' };
    const ok = projectDraftPayload({ ...base, total_units: '1,200' });
    expect('payload' in ok && ok.payload.total_units).toBe(1200);
    expect(
      projectDraftPayload({ ...base, total_units: '30000000000' })
    ).toEqual({ error: 'Total units is too large.' });
    expect(projectDraftPayload({ ...base, towers: 'six' })).toEqual({
      error: 'Towers must be a number.',
    });
  });

  it('keeps a long saved description whole', () => {
    const long = 'x'.repeat(9000);
    const draft = toProjectDraft({
      name: 'Lakeshore Greens',
      description: long,
    });
    expect(draft.description).toHaveLength(9000);
    const result = projectDraftPayload(draft);
    expect('payload' in result && result.payload.description).toHaveLength(
      9000
    );
  });
});

describe('[PRP-079] a project with several RERA registrations', () => {
  const PHASES = [
    { number: 'PRM/KA/1', covers: 'Phase 1' },
    { number: 'PRM/KA/2', covers: 'Towers E-H' },
  ];

  it('saves every registration and mirrors the first into rera_number', () => {
    const result = projectDraftPayload({
      ...BLANK_PROJECT_DRAFT,
      name: 'Lakeshore Greens',
      rera_registrations: [
        { number: ' PRM/KA/1 ', covers: ' Phase 1 ' },
        { number: '', covers: 'left blank' },
        { number: 'prm/ka/1', covers: 'typed twice' },
        { number: 'PRM/KA/2', covers: 'Towers E-H' },
      ],
    });
    expect('payload' in result && result.payload).toMatchObject({
      rera_number: 'PRM/KA/1',
      rera_registrations: PHASES,
    });
    const cleared = projectDraftPayload({
      ...BLANK_PROJECT_DRAFT,
      name: 'Lakeshore Greens',
    });
    expect('payload' in cleared && cleared.payload).toMatchObject({
      rera_number: null,
      rera_registrations: [],
    });
  });

  it('reads a project saved with one number as a single registration', () => {
    expect(
      projectReraRegistrations({
        rera_number: 'PRM/KA/1',
        rera_registrations: [],
      })
    ).toEqual([{ number: 'PRM/KA/1', covers: '' }]);
    expect(
      projectReraRegistrations({
        rera_number: 'PRM/KA/1',
        rera_registrations: PHASES,
      })
    ).toEqual(PHASES);
    expect(projectReraRegistrations({})).toEqual([]);
    expect(
      toProjectDraft({ name: 'X', rera_number: 'PRM/KA/1' }).rera_registrations
    ).toEqual([{ number: 'PRM/KA/1', covers: '' }]);
  });

  it('never trusts the shape of a stored or submitted list', () => {
    expect(
      cleanReraRegistrations([
        null,
        7,
        'PRM/KA/9',
        { number: 5 },
        { covers: 'x' },
      ])
    ).toEqual([{ number: 'PRM/KA/9', covers: '' }]);
    expect(
      cleanReraRegistrations(
        Array.from({ length: 40 }, (_, i) => ({ number: `R${i}` }))
      )
    ).toHaveLength(20);
  });

  it('offers each number found online that the form does not hold, and writes none', () => {
    const research = toProjectResearch({ rera_registrations: PHASES });
    expect(research?.rera_number).toBe('PRM/KA/1');
    const { draft } = applyProjectResearch(
      {
        ...BLANK_PROJECT_DRAFT,
        name: 'Lakeshore Greens',
        rera_registrations: [{ number: 'prm/ka/1', covers: '' }],
      },
      research!
    );
    expect(draft.rera_registrations).toEqual([
      { number: 'prm/ka/1', covers: '' },
    ]);
    expect(newReraSuggestions(draft, research!)).toEqual([PHASES[1]]);
    expect(
      toProjectResearch({ rera_number: 'PRM/KA/7' })?.rera_registrations
    ).toEqual([{ number: 'PRM/KA/7', covers: '' }]);
  });
});

describe('[PRP-079] using a RERA number found online', () => {
  const found = { number: 'PRM/KA/RERA/9', covers: 'Phase 3' };

  it('keeps a row that so far only says what it covers', () => {
    expect(
      withReraSuggestion(
        [
          { number: 'A1', covers: '' },
          { number: '', covers: 'Phase 2' },
        ],
        found
      )
    ).toEqual([
      { number: 'A1', covers: '' },
      { number: '', covers: 'Phase 2' },
      found,
    ]);
  });

  it('fills an empty row before adding one', () => {
    expect(withReraSuggestion([{ number: '', covers: '' }], found)).toEqual([
      found,
    ]);
  });

  it('refuses when the list is full', () => {
    const full = Array.from({ length: MAX_PROJECT_RERA }, (_, i) => ({
      number: `N${i}`,
      covers: '',
    }));
    expect(withReraSuggestion(full, found)).toBeNull();
  });
});
