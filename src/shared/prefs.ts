import { MATCH, THEMES } from './themes.ts';
import type { Prefs } from './types.ts';

const ALLOWED = {
  theme: [MATCH, ...THEMES.map((t) => t.id)],
  textSize: ['normal', 'large', 'larger'],
  spacing: ['comfortable', 'compact'],
  journeySeconds: [10, 5, 30],
  mapType: ['simple', 'street', 'satellite'],
  mapShape: ['globe', 'flat'],
  singleKeys: [true, false],
  storyView: ['above', 'side', 'gallery', 'reader'],
} as const;

/** Fills in anything missing or no longer valid with the first choice of each. */
export function readPrefs(saved: unknown): Prefs {
  const from = (saved && typeof saved === 'object' ? saved : {}) as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(ALLOWED).map(([k, list]) => [k, (list as readonly unknown[]).includes(from[k]) ? from[k] : list[0]]),
  ) as unknown as Prefs;
}
