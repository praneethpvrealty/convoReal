/**
 * The arithmetic behind a stack of people: a few overlapping initials
 * and a count that open into the full list. Shared by web
 * (src/components/ui/avatar-stack.tsx) and mobile
 * (mobile/components/avatar-stack.tsx), so both draw the same faces,
 * the same count and reveal the rows at the same pace.
 *
 * Import-free on purpose: the mobile bundle reads it through @shared.
 */

/** Faces drawn before the rest fold into a "+N". */
export const PEOPLE_STACK_FACES = 4;

/** Gap between one revealed row and the next, in milliseconds. */
export const STACK_REVEAL_STEP_MS = 40;

/** The stagger stops growing here, so a long list never waits. */
export const STACK_REVEAL_MAX_MS = 320;

export interface StackPerson {
  id: string;
  name: string | null;
}

/**
 * Two letters for a face. A name with no letters in it (a bare phone
 * number) gets "#" and an empty one "?", never a digit pair that reads
 * as a count.
 */
export function personInitials(name: string | null | undefined): string {
  const words = (name ?? '')
    .trim()
    .split(/\s+/)
    .filter((word) => /\p{L}/u.test(word));
  if (words.length === 0) return (name ?? '').trim() ? '#' : '?';
  const letter = (word: string) => word.match(/\p{L}/u)?.[0] ?? '';
  const first = letter(words[0]);
  const last = words.length > 1 ? letter(words[words.length - 1]) : '';
  return (first + last).toUpperCase();
}

/** The faces to draw and how many people are left for the count. */
export function peopleStack<T>(
  people: readonly T[],
  faces: number = PEOPLE_STACK_FACES
): { faces: T[]; extra: number } {
  const shown = people.slice(0, Math.max(0, Math.floor(faces)));
  return { faces: shown, extra: people.length - shown.length };
}

/**
 * Splits a list into the rows on show and the people folded into the
 * stack. Nothing is stacked once the list is open or when it already
 * fits in the preview.
 */
export function stackSplit<T>(
  items: readonly T[],
  preview: number,
  expanded: boolean
): { visible: T[]; stacked: T[] } {
  const keep = Math.max(0, Math.floor(preview));
  if (expanded || items.length <= keep) {
    return { visible: [...items], stacked: [] };
  }
  return { visible: items.slice(0, keep), stacked: items.slice(keep) };
}

/**
 * How long a revealed row waits before it springs in. `index` counts
 * from the first row that was hidden, so the rows already on show never
 * move.
 */
export function stackRevealDelay(index: number): number {
  if (!Number.isFinite(index) || index <= 0) return 0;
  return Math.min(
    Math.floor(index) * STACK_REVEAL_STEP_MS,
    STACK_REVEAL_MAX_MS
  );
}
