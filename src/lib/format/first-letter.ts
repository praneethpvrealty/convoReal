export function firstLetter(value: string | null | undefined): string {
  const first = Array.from((value ?? '').trim())[0] ?? '';
  return (Array.from(first.normalize('NFKC'))[0] ?? '').toUpperCase();
}
