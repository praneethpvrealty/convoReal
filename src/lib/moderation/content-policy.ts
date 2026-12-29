export const OBJECTIONABLE_TEXT_CODE = 'CRV01';
export const LISTING_HELD_CODE = 'CRV02';

export function contentPolicyMessage(error: unknown): string | null {
  const { code, message } = (error ?? {}) as {
    code?: unknown;
    message?: unknown;
  };
  return (code === OBJECTIONABLE_TEXT_CODE || code === LISTING_HELD_CODE) &&
    typeof message === 'string'
    ? message
    : null;
}
