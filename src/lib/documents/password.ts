export function newDocumentPassword(): string {
  const [random] = crypto.getRandomValues(new Uint32Array(1));
  return String(100_000 + (random % 900_000));
}
