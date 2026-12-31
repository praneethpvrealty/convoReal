// ============================================================
// A greeting the member asked Helper Live to create, handed to the
// Greetings composer. Held in memory for the one navigation that opens
// the composer, because composing spends credits: a link with the same
// address opens the composer and waits.
//
// Dependency-free on purpose: the mobile Greetings screen imports it
// through `@shared/`.
// ============================================================

/** The address asks for a greeting without naming a known occasion. */
export const GREETING_NEW = 'new';

let pending: string | null = null;

/** `navigateTo` is the address the Helper opens the composer at. */
export function askGreetingCompose(navigateTo: string): void {
  pending = new URLSearchParams(navigateTo.split('?')[1]).get('copilotAction');
}

/** True once, for the ask the member just made. */
export function takeGreetingCompose(ask: string): boolean {
  if (pending !== ask) return false;
  pending = null;
  return true;
}

export const GREETING_COMPOSING =
  'Writing your greeting and designing the card with your agency branding…';
export const GREETING_COMPOSE_BUSY =
  'Save or close this greeting first, then ask for the next one.';
