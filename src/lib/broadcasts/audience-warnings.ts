// ============================================================
// What an agent is told about an audience before a broadcast goes out:
// who WhatsApp is holding marketing messages from, who missed the last
// broadcast and who already had one about the same project.
//
// Dependency-free on purpose: the mobile composer imports it through
// `@shared/`.
// ============================================================

export interface AudienceWarnings {
  /** People in the audience under WhatsApp's marketing limit. */
  limited: number;
  /** Others whose newest broadcast did not arrive. */
  missedLast: number;
  /** Set when the message names a project past broadcasts mentioned. */
  alreadySent: AlreadySent | null;
}

export interface AlreadySent {
  about: string;
  people: number;
  arrived: number;
  /** Older broadcasts or more people were not read. */
  partial?: boolean;
}

export const AUDIENCE_WARNINGS_TITLE = 'Before you send';
export const AUDIENCE_WARNINGS_LOADING = 'Checking who may not get this…';
export const AUDIENCE_LIMITED_REASON =
  'WhatsApp is holding marketing messages back from them, so this would fail for them.';

export function countPeople(count: number): string {
  return `${count.toLocaleString('en-IN')} ${count === 1 ? 'person' : 'people'}`;
}

export function audienceWarningsFailed(skipLimited: boolean): string {
  return `Could not check who may not get this. You can still send${skipLimited ? ', and anyone under WhatsApp’s marketing limit is left out' : ''}.`;
}

export function leaveOutLimitedLabel(count: number): string {
  return `Leave out ${countPeople(count)} under WhatsApp’s marketing limit`;
}

export function alreadySentLine(sent: AlreadySent): string {
  return `${countPeople(sent.people)} here ${sent.people === 1 ? 'was' : 'were'} already sent a broadcast mentioning “${sent.about}” (${sent.arrived.toLocaleString('en-IN')} went through).${sent.partial ? ' Only recent broadcasts were checked.' : ''}`;
}

export function audienceWarningLines(warnings: AudienceWarnings): string[] {
  return [
    warnings.missedLast
      ? `${countPeople(warnings.missedLast)} did not get the last broadcast, so this one may not reach them either.`
      : '',
    warnings.alreadySent ? alreadySentLine(warnings.alreadySent) : '',
  ].filter(Boolean);
}

export function hasAudienceWarnings(warnings: AudienceWarnings): boolean {
  return warnings.limited > 0 || audienceWarningLines(warnings).length > 0;
}

function words(value: string): string {
  return ` ${value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;
}

/** The longest of these projects the message names in full. */
export function projectNamedIn(
  message: string,
  projects: ReadonlyArray<string | null>
): string | null {
  const said = words(message);
  return projects.reduce<string | null>((best, project) => {
    const name = project?.trim() ?? '';
    return words(name).length >= 6 &&
      said.includes(words(name)) &&
      name.length > (best?.length ?? 0)
      ? name
      : best;
  }, null);
}
