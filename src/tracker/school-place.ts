import { defaultStorage, type PrefStorage } from '../lib/nav-prefs';

const SCHOOL_PLACE_KEY = 'ritim-school-place';
/** Pages of the school hub row, in its order. */
export const SCHOOL_PLACES = ['courses', 'grades', 'syllabus', 'academic'] as const;
export type SchoolPlace = (typeof SCHOOL_PLACES)[number];

export function isSchoolPlace(place: string | null): place is SchoolPlace {
  return SCHOOL_PLACES.some((item) => item === place);
}

/** The school page used last on this device; "Okul" in the top menu reopens it. */
export function readSchoolPlace(storage: PrefStorage | null = defaultStorage()): SchoolPlace {
  try {
    const stored = storage?.getItem(SCHOOL_PLACE_KEY) ?? null;
    return isSchoolPlace(stored) ? stored : 'courses';
  } catch {
    return 'courses';
  }
}

export function writeSchoolPlace(place: SchoolPlace, storage: PrefStorage | null = defaultStorage()): void {
  try {
    storage?.setItem(SCHOOL_PLACE_KEY, place);
  } catch {
    // Storage blocked: "Okul" opens Courses.
  }
}
