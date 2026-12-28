// Types for photos-helper.mjs, for the test that builds the real helper.
export const HELPER: string;
export const WHY: string;
/** Compiles the helper into `to`, `dist-photos/<arch>` unless it is given, and says where it is. */
export function makePhotosHelper(arch: string, id: string, to?: string): string;
