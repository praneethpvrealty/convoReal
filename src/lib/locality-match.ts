/**
 * Fuzzy locality-name matching for tiered location search.
 *
 * The same Indian locality shows up in inventory under many spellings:
 * "Suryanagar" / "Surya Nagar" / "Surya City", "Electronic City" /
 * "Electronics City Phase 1", "Bommasandra" / "Bommasandra Industrial
 * Area". Raw substring matching misses these, so matching compares
 * distinctive stem tokens instead: lowercase, split fused "…nagar(a)"
 * suffixes apart, drop generic designator words (nagar/city/layout/…)
 * that carry no place identity, and fold trailing plural "s".
 */

import {
  BENGALURU_ZONES,
  bengaluruZoneLocalities,
} from '@/lib/bengaluru-zones';

const DESIGNATOR_TOKENS = new Set([
  'nagar',
  'nagara',
  'city',
  'town',
  'township',
  'layout',
  'colony',
  'extension',
  'extn',
  'ext',
  'enclave',
  'residency',
  'area',
  'estate',
  'industrial',
  'phase',
  'stage',
  'block',
  'sector',
  'main',
  'cross',
  'road',
  'rd',
  'village',
  'post',
  'circle',
  'junction',
  'gate',
  'taluk',
  'hobli',
  'district',
  'khb',
]);

// Designator suffixes commonly written both fused and separate
// ("Suryanagar" ↔ "Surya Nagar"). Deliberately just these — endings
// like "halli"/"palya" are integral to the place name, and short names
// ("Srinagar") are kept whole via the minimum-remainder guard.
const FUSED_SUFFIXES = ['nagara', 'nagar'];
const MIN_FUSED_REMAINDER = 4;

const MIN_STEM_LENGTH = 2;

export function normalizeLocalityLabel(label: string): string {
  const tokens = label
    .split(',')[0]
    .replace(/[().]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  const normalized: string[] = [];

  for (let index = 0; index < tokens.length; index += 1) {
    if (
      /^[a-z]$/i.test(tokens[index]) &&
      /^[a-z]$/i.test(tokens[index + 1] ?? '')
    ) {
      let initials = tokens[index];
      while (/^[a-z]$/i.test(tokens[index + 1] ?? '')) {
        index += 1;
        initials += tokens[index];
      }
      normalized.push(initials);
    } else {
      normalized.push(tokens[index]);
    }
  }

  return normalized.join(' ');
}

function fusedRemainder(token: string): string | null {
  for (const suffix of FUSED_SUFFIXES) {
    if (
      token.length >= suffix.length + MIN_FUSED_REMAINDER &&
      token.endsWith(suffix)
    ) {
      return token.slice(0, -suffix.length);
    }
  }
  return null;
}

function tokenStem(token: string): string | null {
  if (!token || DESIGNATOR_TOKENS.has(token)) return null;
  let stem = fusedRemainder(token) ?? token;
  // "Electronics City" ↔ "Electronic City"
  if (stem.length > 3 && stem.endsWith('s')) stem = stem.slice(0, -1);
  return stem.length >= MIN_STEM_LENGTH ? stem : null;
}

/** Distinctive tokens of a locality string, designators stripped. */
export function localityStems(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .flatMap((token) => tokenStem(token) ?? []);
}

interface NamedStem {
  stem: string;
  /** The name word written straight after it, if any. */
  next: string | null;
}

/**
 * A text's stems, each with the name word that carries it on: "bank"
 * after the "vijaya" of "Vijaya Bank Layout". A designator, a number,
 * punctuation or the end closes the name, and so does a fused suffix:
 * nothing carries on the "vijaya" of "Vijaya Nagar 2nd Stage" or of
 * "Vijayanagar Bengaluru".
 */
function namedStems(text: string): NamedStem[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9\s]+/)
    .flatMap((run) => {
      const tokens = run.split(/\s+/);
      return tokens.flatMap((token, index) => {
        const stem = tokenStem(token);
        if (!stem) return [];
        const following = tokens[index + 1] ?? '';
        const open =
          fusedRemainder(token) === null && /^[a-z]+$/.test(following);
        return { stem, next: open ? tokenStem(following) : null };
      });
    });
}

/** The localities the zones know whose names run to several stems,
 *  as the stems each starts with and the one that carries those on:
 *  "vijaya" then "bank", from Vijaya Bank Layout. */
const LONGER_NAMES = [...new Set(Object.values(BENGALURU_ZONES).flat())]
  .map((name) => localityStems(name))
  .flatMap((stems) =>
    stems.slice(1).map((next, index) => ({
      start: stems.slice(0, index + 1),
      next,
    }))
  );

/** What is named after a person or a goddess as readily as a nagar is,
 *  and stands elsewhere: Vijaya College is in Jayanagar. */
const LANDMARK_WORDS = new Set([
  'college',
  'school',
  'university',
  'institute',
  'hospital',
  'clinic',
  'temple',
  'church',
  'mosque',
  'theatre',
  'theater',
  'cinema',
  'hotel',
  'canteen',
  'mall',
  'bank',
  'bazaar',
  'bazar',
  'park',
  'pillar',
  'statue',
  'stadium',
  'bhavan',
]);

/** The stem a label makes a place of with "nagar": "vijaya" of
 *  "Vijayanagar", "jp" of "JP Nagar 4th Phase". */
function nagarStem(label: string): string | null {
  const tokens = label.toLowerCase().split(/[^a-z0-9]+/);
  for (const [index, token] of tokens.entries()) {
    if (fusedRemainder(token) !== null) return tokenStem(token);
    if (index > 0 && FUSED_SUFFIXES.includes(token)) {
      return tokenStem(tokens[index - 1]);
    }
  }
  return null;
}

type StemsAgree = (wanted: string, found: string) => boolean;

/**
 * Whether the text names every wanted stem. A stem the text carries on
 * into a longer locality's name is that locality, not the one asked
 * for: "Vijayanagar" and "Vijaya Bank Layout" both reduce to "vijaya",
 * and the layout is in the south, not in Vijayanagar. The longer name
 * is known under a slip as well ("Vijay Bank layout").
 *
 * Nor does a landmark name the nagar that shares its name: "Vijaya
 * College" is not Vijayanagar. "HSR Club" is still HSR Layout, which
 * goes by "HSR" alone.
 */
function namesEveryStem(
  named: NamedStem[],
  label: string,
  wanted: string[],
  agree: StemsAgree
): boolean {
  const longer = LONGER_NAMES.filter(
    ({ start }) =>
      start.length === wanted.length &&
      start.every((stem, index) => stemsAgree(wanted[index], stem))
  );
  const nagar = nagarStem(label);
  return wanted.every((stem) =>
    named.some(
      ({ stem: found, next }) =>
        agree(stem, found) &&
        !(
          next &&
          ((stem === nagar && LANDMARK_WORDS.has(next)) ||
            longer.some((name) => stemsAgree(name.next, next)))
        )
    )
  );
}

/** The stem tier of textContainsLocality. */
export function textNamesLocalityStems(text: string, label: string): boolean {
  const stems = localityStems(label);
  return (
    stems.length > 0 &&
    namesEveryStem(
      namedStems(text),
      label,
      stems,
      (wanted, found) => wanted === found
    )
  );
}

const WORD_CHARACTER = /[a-z0-9]/;

/** Shortest name that may run on into an ending ("Sarjapur" in
 *  "Sarjapura"). A shorter one is a different place with an ending on
 *  it: BEL is not Bellandur, nor HAL Halasuru. */
const MIN_OPEN_ENDED_NAME_LENGTH = 5;

function continuesWord(left: string | undefined, right: string | undefined) {
  return (
    !!left && !!right && WORD_CHARACTER.test(left) && WORD_CHARACTER.test(right)
  );
}

/** Where `name` is written in `text` from the start of a word, both
 *  lowercase. A short name has to end its word as well. */
export function spelledNamePositions(text: string, name: string): number[] {
  const openEnded = name.length >= MIN_OPEN_ENDED_NAME_LENGTH;
  const positions: number[] = [];
  if (!name) return positions;
  for (
    let at = text.indexOf(name);
    at !== -1;
    at = text.indexOf(name, at + 1)
  ) {
    if (continuesWord(text[at - 1], name[0])) continue;
    if (
      openEnded ||
      !continuesWord(name[name.length - 1], text[at + name.length])
    ) {
      positions.push(at);
    }
  }
  return positions;
}

export function textSpellsName(text: string, name: string): boolean {
  return spelledNamePositions(text, name).length > 0;
}

/**
 * True when the search label refers to the locality named inside
 * `field` — the plain name first, then stem-token containment so
 * "Suryanagar" matches "Surya City Layout, Chandapura". The plain name
 * has to start a word: taken anywhere inside the text, "HAL" was every
 * "-halli" (Bommanahalli, Uttarahalli), "Agara" every "-nagara" and
 * "Jayanagar" Vijayanagar, which put south and north-west listings in
 * East Bengaluru.
 */
export function textContainsLocality(field: string, label: string): boolean {
  const needle = label.toLowerCase().trim();
  if (!needle) return false;
  if (textSpellsName(field.toLowerCase(), needle)) return true;

  return textNamesLocalityStems(field, label);
}

/** Shortest stem a one-character slip is still trusted on. Below it
 *  one edit turns one place into another: HSR and HBR are both real. */
const MIN_FUZZY_STEM_LENGTH = 5;

function withinOneEdit(left: string, right: string): boolean {
  if (left === right) return true;
  const lengthDiff = left.length - right.length;
  if (Math.abs(lengthDiff) > 1) return false;

  if (lengthDiff === 0) {
    const mismatches: number[] = [];
    for (let index = 0; index < left.length; index += 1) {
      if (left[index] !== right[index]) mismatches.push(index);
    }
    if (mismatches.length === 1) return true;
    // One adjacent transposition: "Whitefeild" is Whitefield.
    return (
      mismatches.length === 2 &&
      mismatches[1] === mismatches[0] + 1 &&
      left[mismatches[0]] === right[mismatches[1]] &&
      left[mismatches[1]] === right[mismatches[0]]
    );
  }

  const [shorter, longer] = lengthDiff < 0 ? [left, right] : [right, left];
  let shortIndex = 0;
  let longIndex = 0;
  let skipped = false;
  while (shortIndex < shorter.length) {
    if (shorter[shortIndex] === longer[longIndex]) {
      shortIndex += 1;
      longIndex += 1;
      continue;
    }
    if (skipped) return false;
    skipped = true;
    longIndex += 1;
  }
  return true;
}

function stemsAgree(requested: string, candidate: string): boolean {
  return (
    candidate === requested ||
    (Math.min(requested.length, candidate.length) >= MIN_FUZZY_STEM_LENGTH &&
      withinOneEdit(requested, candidate))
  );
}

function stemHit(requested: string, candidates: string[]): boolean {
  return candidates.some((candidate) => stemsAgree(requested, candidate));
}

/**
 * textContainsLocality, tolerant of the way locality names are actually
 * typed: one slipped character per stem ("Kormangala", "Vijay Bank
 * Layout") and a name fused into one word or split in two
 * ("Vijayanbank layout" ↔ "Vijaya Bank Layout"). Stems shorter than
 * MIN_FUZZY_STEM_LENGTH still have to match exactly.
 */
export function textNamesLocality(field: string, label: string): boolean {
  if (textContainsLocality(field, label)) return true;

  const requested = localityStems(label);
  if (requested.length === 0) return false;
  const named = namedStems(field);
  if (namesEveryStem(named, label, requested, stemsAgree)) return true;

  const candidates = named.map(({ stem }) => stem);
  const fused = requested.join('');
  return (
    (requested.length > 1 && stemHit(fused, candidates)) ||
    stemsAgree(fused, candidates.join(''))
  );
}

/**
 * localityLabelsMatch without the plain-substring tier: both labels
 * are read as stems, and a label with no stem of its own matches
 * nothing. For a bare reply to the location question, the substring
 * tier is what read "Ik" ("I know") as Chikkaballapur and "ram" as
 * Koramangala — two letters inside a fourteen-letter name are not a
 * place, and the ladder filed them as one.
 */
export function localityStemsMatch(
  candidate: string,
  requested: string
): boolean {
  // "J P Nagar" and "R.T. Nagar" have no stem until their initials are
  // joined: single letters are dropped as noise, and so was the place.
  const wanted = localityStems(normalizeLocalityLabel(requested));
  const have = localityStems(normalizeLocalityLabel(candidate));
  if (wanted.length === 0 || have.length === 0) return false;
  if (wanted.every((stem) => stemHit(stem, have))) return true;
  if (have.every((stem) => stemHit(stem, wanted))) return true;
  return (
    stemHit(wanted.join(''), [...have, have.join('')]) ||
    stemHit(have.join(''), [...wanted, wanted.join('')])
  );
}

/**
 * True when two locality labels name the same place, whichever of them
 * is the longer form: "Koramangala" against "Koramangala 1st Block" as
 * well as the reverse, and either spelt with a slip.
 */
export function localityLabelsMatch(
  candidate: string,
  requested: string
): boolean {
  return (
    textNamesLocality(candidate, requested) ||
    textContainsLocality(requested, candidate)
  );
}

/** Property fields the near-search name tier reads, in the order it
 *  probes them. `title` belongs here because listings routinely name
 *  the area only there ("House in Koramangala 7th phase") while
 *  `location` holds a street address that never repeats it. */
export const LOCALITY_MATCH_FIELDS = [
  'locality_canonical',
  'sublocality',
  'location',
  'project',
  'title',
] as const;

/** True when any of a property row's locality-bearing fields names the
 *  searched locality. */
export function rowMatchesLocality(
  row: Partial<Record<(typeof LOCALITY_MATCH_FIELDS)[number], string | null>>,
  label: string
): boolean {
  return LOCALITY_MATCH_FIELDS.some((field) => {
    const value = row[field];
    return !!value && textContainsLocality(value, label);
  });
}

export function localityRowPrefilter(label: string): string | null {
  const stems = localityStems(label);
  const probes = stems.length ? [...new Set(stems)] : [label.trim()];
  if (!probes[0]) return null;
  const clean = probes.map((probe) => probe.replace(/["\\]/g, ''));
  return LOCALITY_MATCH_FIELDS.map((field) => {
    const clauses = clean.map((probe) => `${field}.ilike."%${probe}%"`);
    return clauses.length === 1 ? clauses[0] : `and(${clauses.join(',')})`;
  }).join(',');
}

export function rowMatchesBengaluruZone(
  row: Partial<
    Record<(typeof LOCALITY_MATCH_FIELDS)[number], string | null>
  > & {
    city?: string | null;
  },
  zone: string
): boolean {
  const city = row.city?.trim().toLowerCase();
  if (city && city !== 'bengaluru' && city !== 'bangalore') return false;
  return bengaluruZoneLocalities(zone).some((locality) =>
    rowMatchesLocality(row, locality)
  );
}

const SUBDIVISION_TAIL =
  /\s*,?\s*((\d+(st|nd|rd|th)?|[ivx]+)\s*(phase|stage|block|sector|main|cross)|(phase|stage|block|sector)\s*(\d+|[ivx]+))\b.*$/i;

/**
 * The locality a phase, stage, block or sector belongs to: "JP Nagar
 * 4th Phase" → "JP Nagar", "Koramangala 1st Block" → "Koramangala".
 * Null when the label has no such tail. A lead who named the phase
 * still wants the locality's other phases shown before "nothing fits".
 */
export function parentLocalityLabel(label: string): string | null {
  const trimmed = label.trim();
  const parent = trimmed.replace(SUBDIVISION_TAIL, '').trim();
  return parent && parent.toLowerCase() !== trimmed.toLowerCase()
    ? parent
    : null;
}

/**
 * Stem usable as an extra `%stem%` ILIKE probe alongside the raw label
 * when fetching name-match candidates (e.g. "Suryanagar" → "surya",
 * which also catches "Surya City" rows). Null when the label is
 * already its own stem, is multi-stemmed, or the stem is too short to
 * be selective — over-fetching is cheap but not free, and the strict
 * in-memory check gates what actually counts as a match.
 */
export function localityStemProbe(label: string): string | null {
  const stems = localityStems(label);
  if (stems.length !== 1) return null;
  const stem = stems[0];
  if (stem.length < 4 || stem === label.toLowerCase().trim()) return null;
  return stem;
}
