import { hasUnitFloor } from './property-options';

export interface FloorFields {
  type?: string | null;
  floor_number?: number | null;
  total_floors?: number | null;
}

function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

export function floorLabel(p: FloorFields): string | null {
  const floor = p.floor_number;
  if (!p.type || !hasUnitFloor(p.type)) return null;
  if (floor == null || !Number.isInteger(floor)) return null;
  const level =
    floor === 0
      ? 'Ground floor'
      : floor < 0
        ? floor === -1
          ? 'Basement'
          : `Basement ${-floor}`
        : `${ordinal(floor)} floor`;
  const total = p.total_floors;
  return total && total > 0 && floor >= 0 && floor <= total
    ? `${level} of ${total}`
    : level;
}
