import type { EntityReference } from './entities';

export const MAX_RECORD_CHOICES = 5;

export interface RecordChoice extends EntityReference {
  kind: 'property' | 'contact';
  subtitle: string;
}

export interface PropertyReferenceRow {
  id: string;
  property_code: string | null;
  title: string | null;
  location: string | null;
  sublocality: string | null;
  locality_canonical?: string | null;
  city: string | null;
  project: string | null;
  type: string | null;
  bedrooms: number | null;
  tags: string[] | null;
  listing_type: string | null;
  status: string | null;
}

export interface ContactReferenceRow {
  id: string;
  name: string | null;
  second_name: string | null;
  name_tag: string | null;
  classification: string | null;
}

export type RecordReferenceMatch =
  | { kind: 'match'; entity: RecordChoice }
  | { kind: 'choices'; choices: RecordChoice[]; total: number }
  | { kind: 'none' };

export type RecordIntent = 'property' | 'contact' | 'either';

const PROPERTY_NOUN =
  /\b(?:property|properties|listing|listings|flat|flats|apartment|villa|plot|site|land|house|office|shop|showroom|building|penthouse|farm\s*house|warehouse|shed|bhk)\b/i;

const CONTACT_NOUN =
  /\b(?:contact|lead|client|customer|buyer|seller|owner|landlord|tenant|developer)\b/i;

const CONTACT_RECORD_NOUN = /\b(?:contact|lead|client|customer)\b/i;

const VALUE_MARKER =
  /\s(?:to|as|=|is\s+now|are\s+now|should\s+be|has\s+(?:changed|become)|changed\s+to|now)\s/i;

const PROPERTY_FIELD =
  /\b(?:price|cost|rate|rent|rental|status|facing|bed\s*rooms?|bath\s*rooms?|area|sq\.?\s*ft|sqft|size|maintenance|advance|deposit|gst|tenan(?:t|ts|cy|cies)|rental\s+income|yield|roi|description|title|type|location|locality|address|city)\b/i;

const CONTACT_FIELD =
  /\b(?:email|e-mail|mail\s+id|classification|notes?|name|budget|areas|area\s+(?:wanted|of\s+interest)|preferred\s+areas?)\b/i;

export const AREA_EDIT =
  /^(?:add|remove|delete|drop|include|exclude)\s+(.{1,80}?)\s+(?:to|from|in|into)\s+(.{1,80}?['’]?s?\s*(?:preferred\s+)?areas?(?:\s+(?:wanted|of\s+interest|list))?)\s*\.?$/i;

const PROPERTY_VALUE =
  /\b(?:sold|rented|leased|available|booked|on\s+hold|inactive|withdrawn|under\s+offer)\b/i;

const CONTACT_VALUE =
  /\b(?:as|an?|to)\s+(?:buyer|seller|owner|agent|developer|others)\b/i;

const SELF_REFERENCE =
  /\b(?:my|our)\s+(?:own\s+)?(?:e-?mail|name|password|phone|number|profile|account|language|plan|notes?|status|budget|type|location|city)\b/i;

const GENERIC_WORDS = new Set([
  'layout',
  'nagar',
  'road',
  'main',
  'phase',
  'sector',
  'stage',
  'block',
  'cross',
  'street',
  'colony',
  'extension',
  'town',
  'city',
  'east',
  'west',
  'north',
  'south',
  'new',
  'old',
  'bangalore',
  'bengaluru',
  'india',
  'karnataka',
]);

const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'of',
  'for',
  'in',
  'on',
  'at',
  'to',
  'by',
  'as',
  'is',
  'are',
  'be',
  'and',
  'or',
  'it',
  'its',
  'this',
  'that',
  'with',
  'from',
  'now',
  'should',
  'has',
  'have',
  'been',
  'become',
  'changed',
  'per',
  'month',
  'monthly',
  'year',
  'please',
  'pls',
  'hey',
  'hi',
  'ok',
  'okay',
  'can',
  'could',
  'would',
  'you',
  'me',
  'my',
  'our',
  'we',
  'i',
  'he',
  'she',
  'his',
  'her',
  'their',
  'them',
  'one',
  'new',
  'change',
  'update',
  'set',
  'make',
  'mark',
  'edit',
  'correct',
  'fix',
  'rename',
  'increase',
  'reduce',
  'lower',
  'raise',
  'drop',
  'revise',
  'move',
  'property',
  'properties',
  'listing',
  'listings',
  'contact',
  'lead',
  'client',
  'customer',
  'price',
  'cost',
  'rate',
  'rent',
  'rental',
  'status',
  'facing',
  'bedrooms',
  'bedroom',
  'bathrooms',
  'bathroom',
  'area',
  'areas',
  'sqft',
  'sq',
  'ft',
  'size',
  'maintenance',
  'advance',
  'deposit',
  'gst',
  'tenant',
  'tenants',
  'tenancy',
  'income',
  'yield',
  'roi',
  'description',
  'title',
  'name',
  'email',
  'mail',
  'classification',
  'note',
  'notes',
  'lakh',
  'lakhs',
  'lac',
  'lacs',
  'cr',
  'crore',
  'crores',
  'thousand',
  'k',
  'rs',
  'rupees',
  'inr',
  'sold',
  'rented',
  'leased',
  'available',
  'booked',
  'hold',
  'inactive',
  'withdrawn',
  'offer',
  'buyer',
  'seller',
  'owner',
  'agent',
  'developer',
  'others',
  'ka',
  'ki',
  'ke',
  'ko',
  'hai',
  'karo',
  'kar',
  'do',
  'wala',
  'wali',
  'waala',
  'waali',
  'flat',
  'flats',
  'apartment',
  'apartments',
  'villa',
  'plot',
  'plots',
  'site',
  'land',
  'house',
  'office',
  'shop',
  'showroom',
  'building',
  'penthouse',
  'farm',
  'warehouse',
  'shed',
  'bhk',
  'residential',
  'commercial',
  'industrial',
  'agricultural',
  'sale',
  'resale',
  'lease',
  'sell',
  'independent',
  'duplex',
  'floor',
  'unit',
]);

interface Qualifier {
  word: RegExp;
  matches: (row: PropertyReferenceRow) => boolean | null;
}

function typeTest(pattern: RegExp) {
  return (row: PropertyReferenceRow) =>
    row.type?.trim() ? pattern.test(row.type) : null;
}

const QUALIFIERS: Qualifier[] = [
  {
    word: /\bresidential\b/i,
    matches: typeTest(/residential|flat|apartment|villa|house|penthouse|pg\b/i),
  },
  {
    word: /\bcommercial\b/i,
    matches: typeTest(/commercial|office|shop|showroom|it\s+park/i),
  },
  { word: /\bindustrial\b/i, matches: typeTest(/industrial/i) },
  { word: /\bagricultur(?:e|al)\b/i, matches: typeTest(/agricultur|farm/i) },
  {
    word: /\b(?:flat|apartment)\b/i,
    matches: typeTest(/flat|apartment|penthouse/i),
  },
  { word: /\bvilla\b/i, matches: typeTest(/villa/i) },
  { word: /\bhouse\b/i, matches: typeTest(/house|villa/i) },
  { word: /\b(?:plot|site)\b/i, matches: typeTest(/plot|land/i) },
  { word: /\bland\b/i, matches: typeTest(/land|plot|farm/i) },
  { word: /\boffice\b/i, matches: typeTest(/office|it\s+park/i) },
  { word: /\b(?:shop|showroom)\b/i, matches: typeTest(/shop|showroom/i) },
  { word: /\bbuilding\b/i, matches: typeTest(/building|pg\b/i) },
  {
    word: /\b(?:for|on)\s+(?:rent|lease)\b/i,
    matches: (row) =>
      row.listing_type?.trim() ? /rent/i.test(row.listing_type) : null,
  },
  {
    word: /\bfor\s+(?:re)?sale\b/i,
    matches: (row) =>
      row.listing_type?.trim() ? /sale/i.test(row.listing_type) : null,
  },
];

export function normalizeReferenceText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function words(value: string | null | undefined): string[] {
  if (!value) return [];
  return normalizeReferenceText(value).split(' ').filter(Boolean);
}

export function referenceSegment(message: string): string {
  const areaEdit = AREA_EDIT.exec(message.trim());
  if (areaEdit && referenceWords(areaEdit[2]).length) return areaEdit[2];
  const marker = VALUE_MARKER.exec(` ${message} `);
  if (!marker) return message;
  const head = ` ${message} `.slice(0, marker.index).trim();
  return referenceWords(head).length ? head : message;
}

export function referenceWords(message: string): string[] {
  return [
    ...new Set(
      words(message).filter(
        (word) =>
          word.length >= 2 &&
          !STOP_WORDS.has(word) &&
          !/^\d+(?:bhk)?$/.test(word)
      )
    ),
  ];
}

function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const value = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + cost
      );
      current.push(value);
      rowMin = Math.min(rowMin, value);
    }
    if (rowMin > limit) return limit + 1;
    previous = current;
  }
  return previous[b.length];
}

export function wordsMatch(spoken: string, stored: string): boolean {
  if (spoken === stored) return true;
  const shorter = Math.min(spoken.length, stored.length);
  if (shorter < 5) return false;
  const limit = shorter >= 8 ? 2 : 1;
  return editDistance(spoken, stored, limit) <= limit;
}

function significant(anchorWords: string[]): string[] {
  return anchorWords.filter(
    (word) =>
      word.length >= 2 && !STOP_WORDS.has(word) && !/^\d+(?:bhk)?$/.test(word)
  );
}

function coverAnchor(anchor: string, spoken: string[]): Set<number> | null {
  const anchorWords = significant(words(anchor));
  if (!anchorWords.length) return null;
  const hits = anchorWords.map((word) =>
    spoken.findIndex((candidate) => wordsMatch(candidate, word))
  );
  if (hits.every((hit) => hit >= 0)) return new Set(hits);
  const distinctive = anchorWords.findIndex((word) => !GENERIC_WORDS.has(word));
  if (distinctive >= 0 && hits[distinctive] >= 0) {
    return new Set([hits[distinctive]]);
  }
  return null;
}

function joined(parts: Array<string | null | undefined>): string {
  return parts.filter((part): part is string => !!part?.trim()).join(' · ');
}

function propertyAnchors(
  row: PropertyReferenceRow
): Array<{ text: string; weight: number }> {
  const anchors: Array<{ text: string; weight: number }> = [];
  for (const tag of row.tags ?? []) anchors.push({ text: tag, weight: 3 });
  if (row.project) anchors.push({ text: row.project, weight: 3 });
  if (row.sublocality) anchors.push({ text: row.sublocality, weight: 2 });
  if (row.locality_canonical) {
    anchors.push({ text: row.locality_canonical, weight: 2 });
  }
  for (const part of (row.location ?? '').split(/[,/|]/)) {
    if (part.trim()) anchors.push({ text: part, weight: 2 });
  }
  for (const word of significant(words(row.title))) {
    if (!GENERIC_WORDS.has(word)) anchors.push({ text: word, weight: 1 });
  }
  return anchors;
}

function scoreAnchors(
  anchors: Array<{ text: string; weight: number }>,
  spoken: string[]
): number {
  const best = new Map<number, number>();
  for (const anchor of anchors) {
    const covered = coverAnchor(anchor.text, spoken);
    if (!covered) continue;
    for (const index of covered) {
      best.set(index, Math.max(best.get(index) ?? 0, anchor.weight));
    }
  }
  return [...best.values()].reduce((sum, weight) => sum + weight, 0);
}

function qualifierAdjustment(
  message: string,
  row: PropertyReferenceRow
): number {
  let adjustment = 0;
  for (const qualifier of QUALIFIERS) {
    if (!qualifier.word.test(message)) continue;
    const result = qualifier.matches(row);
    if (result === true) adjustment += 1;
    if (result === false) adjustment -= 2;
  }
  const bhk = /\b(\d)\s*-?\s*bhk\b/i.exec(message);
  if (bhk && row.bedrooms != null) {
    adjustment += row.bedrooms === Number(bhk[1]) ? 1 : -2;
  }
  return adjustment;
}

export function propertyChoice(row: PropertyReferenceRow): RecordChoice {
  const label = row.title?.trim() || row.property_code || 'Untitled property';
  return {
    kind: 'property',
    id: row.id,
    label,
    subtitle: joined([
      row.property_code,
      row.sublocality || row.location,
      row.type,
      row.status,
    ]),
  };
}

export function contactChoice(row: ContactReferenceRow): RecordChoice {
  return {
    kind: 'contact',
    id: row.id,
    label:
      [row.name, row.second_name].filter(Boolean).join(' ').trim() ||
      'Unnamed contact',
    subtitle: joined([row.name_tag, row.classification]),
  };
}

interface Scored {
  choice: RecordChoice;
  base: number;
  total: number;
  inactive?: boolean;
}

const INACTIVE_STATUS =
  /archiv|sold|off\s*market|inactive|withdrawn|rented|leased|closed/i;

export function scorePropertyReferences(
  message: string,
  rows: PropertyReferenceRow[]
): Scored[] {
  const segment = referenceSegment(message);
  const spoken = referenceWords(segment);
  if (!spoken.length) return [];
  return rows.flatMap((row) => {
    const base = scoreAnchors(propertyAnchors(row), spoken);
    if (base <= 0) return [];
    return [
      {
        choice: propertyChoice(row),
        base,
        total: base + qualifierAdjustment(segment, row),
        inactive: INACTIVE_STATUS.test(row.status ?? ''),
      },
    ];
  });
}

export function scoreContactReferences(
  message: string,
  rows: ContactReferenceRow[]
): Scored[] {
  const spoken = referenceWords(referenceSegment(message));
  if (!spoken.length) return [];
  return rows.flatMap((row) => {
    const nameWords = significant(
      words([row.name, row.second_name].filter(Boolean).join(' '))
    );
    if (!nameWords.length) return [];
    const matched = nameWords.filter((word) =>
      spoken.some((candidate) => wordsMatch(candidate, word))
    );
    if (!matched.length || !matched.includes(nameWords[0])) return [];
    const base =
      matched.length * 2 + (matched.length === nameWords.length ? 1 : 0);
    const tagBonus = row.name_tag
      ? scoreAnchors([{ text: row.name_tag, weight: 1 }], spoken)
      : 0;
    return [{ choice: contactChoice(row), base, total: base + tagBonus }];
  });
}

export function pickRecordReference(scored: Scored[]): RecordReferenceMatch {
  if (!scored.length) return { kind: 'none' };
  const ranked = [...scored].sort(
    (a, b) =>
      b.total - a.total ||
      Number(a.inactive ?? false) - Number(b.inactive ?? false)
  );
  const [top, second] = ranked;
  const contradicted = top.total <= 0 || top.total < top.base;
  if (!contradicted && (!second || top.total > second.total)) {
    return { kind: 'match', entity: top.choice };
  }
  const tied = ranked.filter((item) => item.total === top.total);
  return {
    kind: 'choices',
    choices: tied.slice(0, MAX_RECORD_CHOICES).map((item) => item.choice),
    total: tied.length,
  };
}

function intentOf(text: string): RecordIntent {
  const property =
    PROPERTY_NOUN.test(text) ||
    PROPERTY_FIELD.test(text) ||
    PROPERTY_VALUE.test(text);
  const contact =
    CONTACT_RECORD_NOUN.test(text) ||
    CONTACT_FIELD.test(text) ||
    CONTACT_VALUE.test(text);
  if (property && !contact) return 'property';
  if (contact && !property) return 'contact';
  if (CONTACT_RECORD_NOUN.test(text)) return 'contact';
  if (contact && PROPERTY_NOUN.test(text)) return 'property';
  return 'either';
}

export function recordIntent(message: string): RecordIntent {
  const head = intentOf(referenceSegment(message));
  return head === 'either' ? intentOf(message) : head;
}

export function mentionsPropertyRecord(message: string): boolean {
  return PROPERTY_NOUN.test(message);
}

export function mentionsContactRecord(message: string): boolean {
  return CONTACT_NOUN.test(message);
}

export function namesNaturalChange(message: string): boolean {
  if (SELF_REFERENCE.test(message)) return false;
  if (!referenceWords(message).length) return false;
  return (
    PROPERTY_FIELD.test(message) ||
    CONTACT_FIELD.test(message) ||
    PROPERTY_VALUE.test(message) ||
    CONTACT_VALUE.test(message)
  );
}
