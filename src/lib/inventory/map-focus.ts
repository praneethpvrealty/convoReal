import { haversineKm } from '../geo';

export interface MapPoint {
  latitude: number;
  longitude: number;
}

export const CITY_RADIUS_KM = 25;

export function busiestAreaPins<T extends MapPoint>(pins: T[]): T[] {
  let busiest: T[] = [];
  for (const pin of pins) {
    const nearby = pins.filter(
      (other) =>
        haversineKm(
          pin.latitude,
          pin.longitude,
          other.latitude,
          other.longitude
        ) <= CITY_RADIUS_KM
    );
    if (nearby.length > busiest.length) busiest = nearby;
  }
  return busiest.length > 1 ? busiest : pins;
}
