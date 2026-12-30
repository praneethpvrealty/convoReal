import { firstLetter } from './first-letter';

export function getInitials(name?: string | null): string {
  if (!name) return '?';
  return name.split(' ').map(firstLetter).filter(Boolean).slice(0, 2).join('');
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
