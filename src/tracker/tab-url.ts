import type { GradesSection } from './types';

/** An open page: a tab id, or `syllabus` for the syllabus section of the grades tab. */
export type Place = string;

/** `?bolum=` values. Notifications, shortcuts and old links use them, so an existing value is never renamed. */
const PLACE_BY_PARAM = new Map<string, Place>([
  ['gun-plani', 'planner'],
  ['odak', 'focus'],
  ['aliskanliklar', 'habits'],
  ['haftalik', 'review'],
  ['dersler', 'courses'],
  ['not-durumu', 'grades'],
  ['izlence', 'syllabus'],
  ['akademik', 'academic'],
  ['hedefler', 'goals'],
  ['notlar', 'notes'],
  ['envanter', 'inventory'],
  ['projeler', 'projects'],
  ['ayarlar', 'settings'],
]);
const PARAM_BY_PLACE = new Map([...PLACE_BY_PARAM].map(([param, place]) => [place, param]));

export function placeOf(tab: string, gradesSection: GradesSection): Place {
  return tab === 'grades' && gradesSection === 'syllabus' ? 'syllabus' : tab;
}

export function targetOf(place: Place): { tab: string; gradesSection: GradesSection } {
  return place === 'syllabus' ? { tab: 'grades', gradesSection: 'syllabus' } : { tab: place, gradesSection: 'grades' };
}

/** Missing or unknown values open My day. */
export function placeFromSearch(search: string): Place {
  return PLACE_BY_PARAM.get(new URLSearchParams(search).get('bolum') ?? '') ?? 'today';
}

/** `?oneri=<id>`: a push about one suggestion opens the Courses page at that card. */
export function suggestionFromSearch(search: string): string | null {
  const id = new URLSearchParams(search).get('oneri') ?? '';
  return /^[\w-]{1,100}$/.test(id) ? id : null;
}

/** The address of a page. Other query parameters and the path (`/onizleme`) stay; My day has no parameter. */
export function urlForPlace(place: Place, pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  const param = PARAM_BY_PLACE.get(place);
  if (param) params.set('bolum', param);
  else params.delete('bolum');
  const query = params.toString();
  return pathname + (query ? `?${query}` : '');
}
