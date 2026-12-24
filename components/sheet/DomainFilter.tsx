import { domainKey, projectDomains } from '@/lib/format';
import { UI } from '@/lib/strings';
import type { Project } from '@/lib/types';
import { pageKind } from '@/lib/schema';
import type { FilterOption, FilterWords } from './FilterBar';
import type { KindWords } from './KindBar';

/**
 * A domain's label in sentence case without changing its words: a spelling from the content that
 * already starts with a capital ("Embedded" over "embedded"); else the first spelling, with its
 * first letter raised only when it is all lowercase ("high voltage" to "High voltage"), so names
 * such as "eVTOL" and "IoT" keep their own spelling.
 */
function domainLabel(spellings: string[]): string {
  const capital = spellings.find((s) => /^\p{Lu}/u.test(s));
  if (capital) return capital;
  const first = spellings[0];
  return first === first.toLowerCase() ? first.charAt(0).toUpperCase() + first.slice(1) : first;
}

/**
 * The projects' domains as filter options (docs/V3_PLAN.md Q-11): the comma-separated `domain`
 * values, grouped without regard to case, the most used first, then by name, as the design shows.
 */
export function domainOptions(projects: Pick<Project, 'domain'>[]): FilterOption[] {
  const map = new Map<string, { key: string; spellings: string[]; count: number }>();
  for (const project of projects) {
    const seen = new Set<string>();
    for (const domain of projectDomains(project)) {
      const key = domainKey(domain);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
        existing.spellings.push(domain);
      } else map.set(key, { key, spellings: [domain], count: 1 });
    }
  }
  return [...map.values()]
    .map(({ key, spellings, count }) => ({ key, label: domainLabel(spellings), count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'en', { sensitivity: 'base' }));
}

/** A project's domain keys, as the filter matches them. */
export function domainKeys(project: Pick<Project, 'domain'>): string[] {
  return [...new Set(projectDomains(project).map(domainKey).filter(Boolean))];
}

/** True once the projects index lists a competition: its words then name both kinds. */
export function hasCompetitions(projects: Pick<Project, 'kind'>[]): boolean {
  return projects.some((project) => pageKind(project) === 'competition');
}

/**
 * The domain filter's words and options for /projects (FilterBar's props, from lib/strings.ts), for
 * ProjectExplorer to draw above the cards.
 */
export function domainFilter(projects: Pick<Project, 'domain' | 'kind'>[]): FilterWords {
  const total = projects.length;
  const count = hasCompetitions(projects) ? UI.projects.countWithCompetitions : UI.projects.count;
  return {
    label: UI.projects.filterLabel,
    all: { label: UI.projects.filterAll, count: total },
    options: domainOptions(projects),
    results: Array.from({ length: total + 1 }, (_, n) => count(n, total)),
  };
}

/** The chips over that filter (KindBar's props): the kinds that have a page, and the lab entries. */
export function kindFilter(projects: Pick<Project, 'kind'>[], labs: number): KindWords {
  const options = (['project', 'competition'] as const).map((key) => ({
    key,
    label: UI.projects.kinds[key],
    count: projects.filter((project) => pageKind(project) === key).length,
  }));
  return {
    label: UI.projects.kindLabel,
    options: options.filter((option) => option.count > 0),
    ...(labs > 0 ? { labs: { label: UI.projects.kinds.lab, count: labs, href: '/labs' } } : {}),
  };
}
