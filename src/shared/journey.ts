import type { Entry, Point, Vehicle } from './types.ts';

export const VEHICLES: Vehicle[] = ['Car', 'Plane', 'Train', 'Ferry'];
const RAD = Math.PI / 180;
export function kilometres([a, b]: Point, [c, d]: Point): number {
  const h =
    Math.sin(((c - a) * RAD) / 2) ** 2 + Math.cos(a * RAD) * Math.cos(c * RAD) * Math.sin(((d - b) * RAD) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}
const inIreland = ([lat, lng]: Point) => lat > 51.3 && lat < 55.5 && lng > -10.8 && lng < -5.4;

/** How they got there: what the list says, or a guess from the distance. */
export function vehicle(from: Point, to: Point, arrived: string): Vehicle {
  const said = VEHICLES.find((v) => v.toLowerCase() === arrived.trim().toLowerCase());
  if (said) return said;
  return kilometres(from, to) > 600 || inIreland(from) !== inIreland(to) ? 'Plane' : 'Car';
}

export const byWords: Record<Vehicle, string> = {
  Car: 'by car',
  Plane: 'by plane',
  Train: 'by train',
  Ferry: 'by ferry',
};
export const nextIndex = (entries: Entry[], from: number, step: 1 | -1, ok: (e: Entry, i: number) => boolean) => {
  for (let i = from + step; i >= 0 && i < entries.length; i += step) if (ok(entries[i], i)) return i;
  return -1;
};
