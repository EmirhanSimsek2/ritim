import type { Project } from '../lib/projects';

/** The project a wide screen shows when nothing was chosen: the first active one in list order. */
export function firstActiveId(projects: readonly Project[]): string | null {
  return projects.find((project) => project.status === 'active')?.id ?? null;
}

/** One line next to the closed "Details" heading, so filled fields are not forgotten. */
export function detailsSummary(values: readonly (string | false | null | undefined)[]): string {
  return values
    .map((value) => (value || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' · ');
}
