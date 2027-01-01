export function newDocumentPassword(): string {
  let digits: number;
  do {
    digits = crypto.getRandomValues(new Uint32Array(1))[0] >>> 12;
  } while (digits < 100_000 || digits > 999_999);
  return String(digits);
}
