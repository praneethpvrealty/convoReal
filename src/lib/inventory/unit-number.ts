const NUMBERED =
  '(?:sites?|plots?|units?|doors?|flats?|houses?|villas?|apartments?|shops?|propert(?:y|ies))';
const MARK = '(?:no\\b\\.?|nos\\b\\.?|num\\b\\.?|number|#)';
const VALUE = '(\\d{1,5}[a-z]?(?:[/-]\\d{1,4}[a-z]?)?)';
const NOT_A_SIZE =
  '(?![\\w,.]*\\d)(?!\\s*(?:x\\b|%|bhk|rk|sq|sft|ft|feet|acres?|guntas?|cents?|yards?|metres?|meters?|cr\\b|crores?|l\\b|lakhs?|lacs?|k\\b|floors?|years?|(?:st|nd|rd|th)\\b))';
const OTHER_NUMBER =
  '(?<!\\b(?:phase|stage|block|sector|floor|cross|main|road|ward|phone|mobile|invoice|survey|sy)\\s*)';

const UNIT = new RegExp(
  `(?:\\b${NUMBERED}\\s*${MARK}?|${OTHER_NUMBER}(?:\\b${MARK}|#))\\s*[:.#-]*\\s*${VALUE}\\b${NOT_A_SIZE}`,
  'i'
);
const LISTING_WORDS = new RegExp(`\\b${NUMBERED}\\b|\\blistings?\\b`, 'gi');

/** "site number 27 HBR Layout" names unit 27 and leaves "HBR Layout". `marked`
 *  is false for "plot 1200", which may be a size. */
export function splitUnitNumber(
  text: unknown
): { unit: string; rest: string; marked: boolean } | null {
  if (typeof text !== 'string') return null;
  const match = UNIT.exec(text);
  if (!match) return null;
  const rest =
    `${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`
      .replace(LISTING_WORDS, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  return {
    unit: match[1].toLowerCase(),
    rest,
    marked: /no\b|nos\b|num|#/i.test(match[0]),
  };
}

/** A PostgREST filter for listings carrying that number, as their unit or
 *  written after "No.", "Site" or "#" in the title or address. */
export function unitNumberFilter(unit: string): string {
  const safe = unit.toLowerCase().replace(/[^0-9a-z/-]/g, '');
  const written = `(^|[^a-z0-9])(#|no|nos|number|site|plot|unit|door|flat|house|villa|shop)[ .:#-]*${safe}([^0-9a-z]|$)`;
  return [
    `unit_no.imatch."(^|[^0-9a-z])${safe}([^0-9a-z]|$)"`,
    `title.imatch."${written}"`,
    `location.imatch."${written}"`,
  ].join(',');
}
