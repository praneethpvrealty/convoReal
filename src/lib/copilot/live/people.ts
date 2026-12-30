import type { UndeliveredBlock } from '../../broadcasts/personal-follow-up';
import { entityHref } from '../entities';
import type { LiveResultGroup, LiveResultItem } from './protocol';

/** What decides whether a message goes to a contact already picked. */
export interface LivePerson {
  id: string;
  name: string;
  phone: string | null;
  role: string | null;
  doNotContact: boolean;
  saidStop: boolean;
  updatesOff: boolean;
  /** The lead was closed or the contact archived. */
  closed: boolean;
  /** Said Not interested to one of the listings the message is about. */
  turnedDown: boolean;
  /** Every enquiry on record came from a bulk portal import. */
  bulkOnly: boolean;
  /** The fields that hold the asked-for name as one phrase, best first. */
  namedIn: string[];
}

export interface LivePeopleQuery {
  contactIds: string[];
  propertyIds: string[];
  phrases: string[];
}

/** Who a message is meant for, by contact classification. */
export interface LiveAudience {
  only?: string[];
  not?: string[];
}

const ROLE_WORDS: Array<{ word: string } & LiveAudience> = [
  { word: 'buyers?', only: ['Buyer', 'Owner & Buyer'] },
  { word: '(?:co-?)?(?:agents?|brokers?)', only: ['Agent'] },
  {
    word: '(?:owners?|landlords?|sellers?)',
    only: ['Owner', 'Seller', 'Owner & Buyer'],
  },
  { word: '(?:developers?|builders?(?!\\s+floors?))', only: ['Developer'] },
  {
    word: '(?:leads?|clients?|customers?|prospects?)',
    not: ['Agent', 'Developer'],
  },
];
const ANY_ROLE = `(?:${ROLE_WORDS.map(({ word }) => word).join('|')})(?![\\w'’])`;
const ROLE_LIST = `${ANY_ROLE}(?:\\s*(?:,|&|\\band\\b|\\bor\\b)\\s*(?:the\\s+)?${ANY_ROLE})*`;
const LEFT_OUT_ROLE = new RegExp(
  `\\b(?:not|no|except(?:\\s+for)?|excluding|without|skip|leave\\s+out)\\s+(?:(?:to|the|any|all)\\s+)*(${ROLE_LIST})`,
  'gi'
);
const NOT_THE_AUDIENCE =
  '(?:that|if|whether|about|who|which|saying|asking|because|people|contacts|everyone|everybody|anyone|them)\\b';
const sentTo = (words: string) =>
  new RegExp(
    `\\b(?:${words})\\s+(?:(?!${NOT_THE_AUDIENCE})[\\w'’&-]+\\s+){0,7}?(${ROLE_LIST})`,
    'i'
  );
const TO_ROLE = sentTo('to|with|message|tell|inform|ask|notify|remind|reach');
const FOR_ROLE = sentTo('for');
const ANYONE =
  /\b(?:people|contacts|everyone|everybody|anyone|them|those\s+who)\b/i;
const DETAIL_STARTS =
  /\b(?:of|in|for|on|about|from|who|which|that|if|whether|interested|saying|asking)\b/i;

function rolesIn(words: string): LiveAudience {
  const only: string[] = [];
  const not: string[] = [];
  for (const role of ROLE_WORDS) {
    if (!new RegExp(`\\b${role.word}(?![\\w'’])`, 'i').test(words)) continue;
    only.push(...(role.only ?? []));
    not.push(...(role.not ?? []));
  }
  if (only.length) return { only: [...new Set(only)] };
  return not.length ? { not: [...new Set(not)] } : {};
}

/** The role a list question is about: "which agents viewed the villa". */
export function readLiveListRoles(message: string): string[] {
  const asked = message.replace(/^\W*(?:which|who)\b/i, '');
  return rolesIn(asked.split(DETAIL_STARTS)[0]).only ?? [];
}

/**
 * "Send it to the buyers of Meridian Park that the owner has agreed" is for
 * buyers. The role is read from the words that say who gets the message, and
 * a role the member rules out ("not the agents") is taken away.
 */
export function readLiveAudience(message: string): LiveAudience | null {
  const ruledOut: string[] = [];
  const rest = message.replace(LEFT_OUT_ROLE, (_, words: string) => {
    ruledOut.push(...(rolesIn(words).only ?? []));
    return ' ';
  });
  const meant =
    TO_ROLE.exec(rest)?.[1] ??
    FOR_ROLE.exec(rest)?.[1] ??
    (ANYONE.test(rest) ? '' : rest.split(DETAIL_STARTS)[0]);
  const asked = rolesIn(meant);
  if (asked.only) {
    const only = asked.only.filter((role) => !ruledOut.includes(role));
    return { only: only.length ? only : asked.only };
  }
  const not = [...new Set([...(asked.not ?? []), ...ruledOut])];
  return not.length ? { not } : null;
}

export function isLiveAudienceRole(
  audience: LiveAudience | null,
  role: string | null
): boolean {
  if (!audience || !role) return true;
  if (audience.only) return audience.only.includes(role);
  return !audience.not?.includes(role);
}

/** Why a contact is on the list before their own record is read. */
export interface LivePersonSource {
  reason: string;
  /** `words`: found by a text search, so the record decides how well. */
  strength: 'strong' | 'weak' | 'words';
  /** The words that were searched. */
  text?: string;
  /** Set when the message cannot reach them whatever their record says. */
  blocked?: UndeliveredBlock;
  /** Read before writing to someone under WhatsApp's marketing limit, who
   *  is never ticked for the member. */
  warning?: string;
}

type LeftOut =
  | 'dnc'
  | 'stop'
  | 'updates'
  | 'declined'
  | 'closed'
  | 'phone'
  | 'number'
  | 'limit'
  | 'unknown'
  | 'bulk'
  | 'role';

const LEFT_OUT_WORDS: Record<Exclude<LeftOut, 'role'>, [string, string]> = {
  dnc: ['Marked Do not contact', 'marked Do not contact'],
  stop: ['Asked to stop messages', 'who asked to stop messages'],
  updates: ['Turned updates off', 'who turned updates off'],
  declined: ['Said not interested', 'who said not interested'],
  closed: ['Closed or archived', 'closed or archived'],
  phone: ['No phone number', 'with no phone number'],
  number: [
    'WhatsApp cannot reach this number',
    'whose number WhatsApp cannot reach',
  ],
  limit: ['Waiting for a WhatsApp retry', 'waiting for a WhatsApp retry'],
  unknown: [
    'WhatsApp gave no reason it did not arrive',
    'whose message failed with no reason given',
  ],
  bulk: [
    'Known only from a bulk portal import',
    'known only from a bulk portal import',
  ],
};

const ROLE_COUNT: Record<string, [string, string]> = {
  Agent: ['agent', 'agents'],
  Buyer: ['buyer', 'buyers'],
  Developer: ['developer', 'developers'],
  Owner: ['owner', 'owners'],
  'Owner & Buyer': ['owner and buyer', 'owners and buyers'],
  Seller: ['seller', 'sellers'],
};

const NAMED_AS: Record<string, string> = {
  requirement: 'Requirement mentions',
  project: 'Project of interest:',
  area: 'Area:',
  tag: 'Tagged',
  name: 'Name mentions',
  label: 'Label or company mentions',
  note: 'Only a note mentions',
};

const SAYS_SO = ['requirement', 'project', 'tag'];

export interface LiveSortedPeople {
  ticked: LiveResultItem[];
  unticked: LiveResultItem[];
  /** Under WhatsApp's marketing limit: can be ticked, never ticked first. */
  limited: LiveResultItem[];
  left: LiveResultItem[];
  /** "I left out 2 agents and 1 owner.", or empty. */
  leftOut: string;
}

function whyLeftOut(
  person: LivePerson,
  source: LivePersonSource,
  audience: LiveAudience | null,
  asked: boolean
): LeftOut | null {
  if (person.doNotContact) return 'dnc';
  if (person.saidStop || source.blocked === 'stop') return 'stop';
  if (person.updatesOff) return 'updates';
  if (person.turnedDown) return 'declined';
  if (person.closed) return 'closed';
  if (!person.phone?.trim()) return 'phone';
  if (source.blocked === 'number') return 'number';
  if (source.blocked === 'limit') return 'limit';
  if (source.blocked === 'unknown') return 'unknown';
  if (!asked && !isLiveAudienceRole(audience, person.role)) return 'role';
  if (
    source.strength === 'words' &&
    person.bulkOnly &&
    !person.namedIn.length
  ) {
    return 'bulk';
  }
  return null;
}

/** Why someone picked earlier must not be messaged now, or null. */
export function liveLeftOutReason(
  person: LivePerson,
  source: LivePersonSource = { strength: 'strong', reason: '' }
): string | null {
  const why = whyLeftOut(person, source, null, true);
  return why && why !== 'role' ? LEFT_OUT_WORDS[why][0] : null;
}

function joinWords(parts: string[]): string {
  return parts.length > 1
    ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
    : (parts[0] ?? '');
}

function leftOutSentence(
  left: Array<{ why: LeftOut; role: string | null }>
): string {
  const counts = new Map<string, { count: number; words: [string, string] }>();
  for (const { why, role } of left) {
    const words: [string, string] =
      why === 'role'
        ? (ROLE_COUNT[role ?? ''] ?? ['with another role', 'with another role'])
        : [LEFT_OUT_WORDS[why][1], LEFT_OUT_WORDS[why][1]];
    const entry = counts.get(words[1]) ?? { count: 0, words };
    entry.count += 1;
    counts.set(words[1], entry);
  }
  if (!counts.size) return '';
  return `I left out ${joinWords(
    [...counts.values()].map(
      ({ count, words }) => `${count} ${words[count === 1 ? 0 : 1]}`
    )
  )}.`;
}

function namedByMember(person: LivePerson, message: string): boolean {
  const first = person.name.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  return (
    first.length >= 3 &&
    message
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .includes(first)
  );
}

/**
 * Everyone who could get a message, in three lists the member sees before
 * anything is sent: a clear link (ticked), a weak one (not ticked), and left
 * out, with the reason on every row. The model never makes this choice.
 */
export function sortLivePeople(input: {
  people: LivePerson[];
  sources: ReadonlyMap<string, LivePersonSource>;
  audience: LiveAudience | null;
  message: string;
  /** Real activity on the listing was found, so an area alone is weak. */
  engaged: boolean;
}): LiveSortedPeople {
  const { audience, sources, engaged, message } = input;
  const byId = new Map(input.people.map((person) => [person.id, person]));
  const ticked: LiveResultItem[] = [];
  const unticked: LiveResultItem[] = [];
  const limited: LiveResultItem[] = [];
  const left: LiveResultItem[] = [];
  const gone: Array<{ why: LeftOut; role: string | null }> = [];
  for (const [id, source] of sources) {
    const person = byId.get(id);
    if (!person) continue;
    const row = (reason: string): LiveResultItem => ({
      label: person.name,
      subtitle: [
        person.role ?? 'No role set',
        ...reason.split(' · ').filter((part) => part && part !== person.role),
      ].join(' · '),
      navigateTo: entityHref('contact', id),
      ref: { entity: 'contacts', id },
    });
    const asked = namedByMember(person, message);
    const why = whyLeftOut(person, source, audience, asked);
    if (why) {
      gone.push({ why, role: person.role });
      left.push(
        row(
          why === 'role' || why === 'limit'
            ? source.reason
            : LEFT_OUT_WORDS[why][0]
        )
      );
      continue;
    }
    if (source.warning) {
      limited.push({
        ...row(source.reason),
        tick: false,
        warning: source.warning,
      });
      continue;
    }
    let reason = source.reason;
    let clear = source.strength === 'strong';
    if (source.strength === 'words' && !asked) {
      const field = person.namedIn[0];
      if (field) {
        reason = `${NAMED_AS[field] ?? 'Mentions'} “${source.text ?? ''}”`;
      }
      clear =
        person.namedIn.some((name) => SAYS_SO.includes(name)) ||
        (!engaged && person.namedIn.includes('area'));
    }
    if (audience?.only && !person.role) clear = false;
    if (asked) clear = true;
    (clear ? ticked : unticked).push({ ...row(reason), tick: clear });
  }
  return { ticked, unticked, limited, left, leftOut: leftOutSentence(gone) };
}

export const LIVE_TICKED_HEADING = 'Who gets it';
export const LIVE_UNTICKED_HEADING = 'Weaker matches, not ticked';
export const LIVE_LIMITED_HEADING =
  'Under WhatsApp’s marketing limit, not ticked';
export const LIVE_LEFT_HEADING = 'Left out';
const MAX_LEFT_SHOWN = 100;

export function livePeopleGroups(sorted: LiveSortedPeople): LiveResultGroup[] {
  return [
    { heading: LIVE_TICKED_HEADING, items: sorted.ticked },
    { heading: LIVE_UNTICKED_HEADING, items: sorted.unticked },
    { heading: LIVE_LIMITED_HEADING, items: sorted.limited },
    {
      heading: LIVE_LEFT_HEADING,
      items: sorted.left.slice(0, MAX_LEFT_SHOWN),
      ...(sorted.left.length > MAX_LEFT_SHOWN
        ? { total: sorted.left.length }
        : {}),
    },
  ].filter((group) => group.items.length > 0);
}
