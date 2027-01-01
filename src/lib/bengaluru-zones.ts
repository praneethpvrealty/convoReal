export const BENGALURU_ZONES = {
  'CBD & Off-CBD': [
    'Ashok Nagar',
    'Benson Town',
    'Brigade Road',
    'Chamarajpet',
    'Church Street',
    'Cooke Town',
    'Cox Town',
    'Cunningham Road',
    'Frazer Town',
    'Gandhi Nagar',
    'Lavelle Road',
    'Majestic',
    'MG Road',
    'Richmond Town',
    'Seshadripuram',
    'Shanthala Nagar',
    'Shivajinagar',
    'Ulsoor',
    'Vasanth Nagar',
  ],
  SBD: [
    'Domlur',
    'Ejipura',
    'HAL',
    'Indiranagar',
    'Jayanagar',
    'Koramangala',
    'Old Airport Road',
    'Ulsoor',
  ],
  ORR: [
    'Bellandur',
    'Doddanekundi',
    'HSR Layout',
    'Kadubeesanahalli',
    'Mahadevapura',
    'Marathahalli',
    'Outer Ring Road',
    'Panathur',
  ],
  'PBD East': [
    'Brookefield',
    'Hoodi',
    'ITPL',
    'Kadugodi',
    'Kundalahalli',
    'Varthur',
    'Whitefield',
  ],
  'PBD South': [
    'Anekal',
    'Attibele',
    'Bommasandra',
    'Chandapura',
    'Electronic City',
    'Hosa Road',
    'Hosur Road',
    'Jigani',
    'Singasandra',
  ],
  'PBD North': [
    'Airport Road',
    'Bagalur',
    'Devanahalli',
    'Hebbal',
    'Jakkur',
    'Kempegowda International Airport',
    'Nagawara',
    'Thanisandra',
    'Yelahanka',
  ],
  'North Bengaluru': [
    'Airport Road',
    'Bagalur',
    'Devanahalli',
    'Hebbal',
    'Jakkur',
    'Kempegowda International Airport',
    'Nagawara',
    'RT Nagar',
    'Sadashivanagar',
    'Sahakara Nagar',
    'Thanisandra',
    'Vidyaranyapura',
    'Yelahanka',
  ],
  'North-East Bengaluru': [
    'Banaswadi',
    'HBR Layout',
    'Hennur',
    'Horamavu',
    'Kalyan Nagar',
    'Kammanahalli',
    'Nagawara',
    'Ramamurthy Nagar',
    'Thanisandra',
  ],
  'East Bengaluru': [
    'Brookefield',
    'CV Raman Nagar',
    'Doddanekundi',
    'Domlur',
    'Gunjur',
    'HAL',
    'Hoodi',
    'Indiranagar',
    'ITPL',
    'Kadugodi',
    'Kaggadasapura',
    'KR Puram',
    'Kundalahalli',
    'Mahadevapura',
    'Marathahalli',
    'Old Airport Road',
    'Panathur',
    'Varthur',
    'Whitefield',
  ],
  'South-East Bengaluru': [
    'Anekal',
    'Attibele',
    'Bellandur',
    'Bommanahalli',
    'Bommasandra',
    'Carmelaram',
    'Chandapura',
    'Electronic City',
    'Haralur',
    'Hosa Road',
    'Hosur Road',
    'HSR Layout',
    'Jigani',
    'Kadubeesanahalli',
    'Kaikondrahalli',
    'Kasavanahalli',
    'Koramangala',
    'Kudlu',
    'Sarjapur',
    'Sarjapur Road',
    'Singasandra',
  ],
  'South Bengaluru': [
    'Anjanapura',
    'Arekere',
    'Banashankari',
    'Bannerghatta Road',
    'Basavanagudi',
    'Begur',
    'Bilekahalli',
    'BTM Layout',
    'Girinagar',
    'Gottigere',
    'Hulimavu',
    'Jayanagar',
    'JP Nagar',
    'Kanakapura Road',
    'Kumaraswamy Layout',
    'Padmanabhanagar',
    'Subramanyapura',
    'Talaghattapura',
    'Uttarahalli',
    'Vijaya Bank Layout',
    'Wilson Garden',
    'Yelachenahalli',
  ],
  'South-West Bengaluru': [
    'Banashankari',
    'Chandra Layout',
    'Kengeri',
    'Mysore Road',
    'Nagarbhavi',
    'Nayandahalli',
    'Rajarajeshwari Nagar',
    'RR Nagar',
    'Uttarahalli',
  ],
  'West Bengaluru': [
    'Basaveshwaranagar',
    'Chandra Layout',
    'Kengeri',
    'Magadi Road',
    'Malleshwaram',
    'Mysore Road',
    'Nagarbhavi',
    'Nayandahalli',
    'Peenya',
    'Rajajinagar',
    'Rajarajeshwari Nagar',
    'Vijayanagar',
    'Yeshwanthpur',
  ],
  'North-West Bengaluru': [
    'Dasarahalli',
    'Jalahalli',
    'Nagasandra',
    'Peenya',
    'Tumkur Road',
    'Yeshwanthpur',
  ],
} as const;

export type BengaluruZone = keyof typeof BENGALURU_ZONES;

const ZONE_ALIASES: Record<string, BengaluruZone> = {
  central: 'CBD & Off-CBD',
  cbd: 'CBD & Off-CBD',
  offcbd: 'CBD & Off-CBD',
  cbdoffcbd: 'CBD & Off-CBD',
  sbd: 'SBD',
  orr: 'ORR',
  outerringroad: 'ORR',
  pbdeast: 'PBD East',
  pbdsouth: 'PBD South',
  pbdnorth: 'PBD North',
  north: 'North Bengaluru',
  northeast: 'North-East Bengaluru',
  east: 'East Bengaluru',
  southeast: 'South-East Bengaluru',
  south: 'South Bengaluru',
  southwest: 'South-West Bengaluru',
  west: 'West Bengaluru',
  northwest: 'North-West Bengaluru',
};

const ZONE_WORDS: Record<string, string[]> = {
  cbd: ['cbd'],
  offcbd: ['offcbd'],
  cbdoffcbd: [],
  sbd: ['sbd'],
  orr: ['orr'],
  outerringroad: ['outer ring road'],
  pbdeast: ['pbd east', 'pbdeast'],
  pbdsouth: ['pbd south', 'pbdsouth'],
  pbdnorth: ['pbd north', 'pbdnorth'],
};

const ZONES_WITHIN: Partial<Record<BengaluruZone, BengaluruZone[]>> = {
  'South Bengaluru': ['South-East Bengaluru', 'South-West Bengaluru'],
  'North Bengaluru': ['North-East Bengaluru', 'North-West Bengaluru'],
};

/** A zone with the zones inside it: the north takes in the north-east and
 *  the north-west. */
export function bengaluruZonesWithin(zone: BengaluruZone): BengaluruZone[] {
  return [zone, ...(ZONES_WITHIN[zone] ?? [])];
}

/** How a zone is written, as lower-case words with a compound direction
 *  joined ("northeast bengaluru", "cbd"), to look for as whole words in
 *  text put the same way. */
export function bengaluruZonePhrases(zone: BengaluruZone): string[] {
  return Object.entries(ZONE_ALIASES)
    .filter(([, named]) => named === zone)
    .flatMap(
      ([key]) => ZONE_WORDS[key] ?? [`${key} bengaluru`, `${key} bangalore`]
    );
}

function zoneKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/bengaluru|bangalore|zone/g, '')
    .replace(/[^a-z]/g, '');
}

export function canonicalBengaluruZone(value: string): BengaluruZone | null {
  return ZONE_ALIASES[zoneKey(value)] ?? null;
}

export function bengaluruZoneLocalities(value: string): readonly string[] {
  const zone = canonicalBengaluruZone(value);
  if (!zone) return [];

  return bengaluruZonesWithin(zone).flatMap((each) => BENGALURU_ZONES[each]);
}

const ZONE_PHRASE =
  /\b(?:(north(?:[\s-]?(?:east|west))?|south(?:[\s-]?(?:east|west))?|east|west|central)\s+(?:bangalore|bengaluru)(?:\s+zone)?|cbd(?:\s*(?:&|and)\s*off[\s-]?cbd)?|off[\s-]?cbd|sbd|orr|outer ring road|pbd[\s-]?(?:east|south|north))\b/gi;

const NEGATION =
  /\b(?:(?:but|and)\s+)?(?:not|except(?:\s+for)?|excluding|exclude|avoid|no|other\s+than|apart\s+from)(?:\s+(?:in|on|at|from|the|around|near|any|anything|anywhere))*\s*$/i;

interface ZoneMention {
  phrase: string;
  /** Where the mention starts, its negating word included. */
  start: number;
  end: number;
  excluded: boolean;
}

function zoneMentions(text: string): ZoneMention[] {
  return [...text.matchAll(ZONE_PHRASE)].map((match) => {
    const at = match.index ?? 0;
    const negation = text.slice(Math.max(0, at - 40), at).match(NEGATION);
    return {
      phrase: match[0],
      start: at - (negation?.[0].length ?? 0),
      end: at + match[0].length,
      excluded: !!negation,
    };
  });
}

export function extractBengaluruZones(text: string): BengaluruZone[] {
  const zones = zoneMentions(text)
    .filter((mention) => !mention.excluded)
    .map((mention) => canonicalBengaluruZone(mention.phrase))
    .filter((zone): zone is BengaluruZone => zone !== null);
  return [...new Set(zones)];
}

/** The zones a search names, the ones it rules out ("not South Bangalore"),
 *  and the text left once every mention of a zone is taken out, a ruled-out
 *  one with its negating words. */
export function splitBengaluruZones(text: string): {
  zones: BengaluruZone[];
  excluded: BengaluruZone[];
  rest: string;
} {
  const mentions = zoneMentions(text).filter((mention) =>
    canonicalBengaluruZone(mention.phrase)
  );
  let rest = text;
  for (const mention of [...mentions].reverse()) {
    rest = `${rest.slice(0, mention.start)} ${rest.slice(mention.end)}`;
  }
  const zonesOf = (excluded: boolean) => [
    ...new Set(
      mentions
        .filter((mention) => mention.excluded === excluded)
        .map(
          (mention) => canonicalBengaluruZone(mention.phrase) as BengaluruZone
        )
    ),
  ];
  return {
    zones: zonesOf(false),
    excluded: zonesOf(true),
    rest: rest.replace(/\s+/g, ' ').trim(),
  };
}
