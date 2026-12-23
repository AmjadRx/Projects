/**
 * The register of coursework and labs (ARCHITECTURE_R4.md 4.1), built on the server: the lab and
 * coursework pages in the register's order, and the small rows and terms /labs hands to the browser.
 */
import { shownEvidence } from './evidence';
import { fold, termKey, type LabGroup, type LabRow } from './labFilter';
import type { LinkResolver } from './links';
import { TERM } from './lint';
import { COURSE_DOMAINS } from './schema';
import { UI } from './strings';
import type { Project } from './types';

/** The seasons of a calendar year, in order. */
const SEASONS = ['winter', 'spring', 'summer', 'fall'];

/** A term as a number that grows with time; a term that is no season and year comes before them all. */
export function termRank(term: string): number {
  const [, season, year] = TERM.exec(term.trim()) ?? [];
  return season ? Number(year) * SEASONS.length + SEASONS.indexOf(season.toLowerCase()) : 0;
}

/** Lab and coursework pages as the register lists them: by group, the newest term first, then by `order`. */
export function inRegisterOrder(pages: readonly Project[]): Project[] {
  const group = (page: Project) => (COURSE_DOMAINS as readonly string[]).indexOf(page.domain);
  const rank = (page: Project) => termRank(page.course?.term ?? '');
  return [...pages].sort((a, b) => group(a) - group(b) || rank(b) - rank(a) || a.order - b.order);
}

/**
 * The register's rows under their groups, for pages in register order. The text filter searches what
 * a visitor finds on the entry's page: the course, its tools, the pitch, the highlights, and the
 * titles of the evidence.
 */
export function labGroups(labs: readonly Project[], resolveLink: LinkResolver): LabGroup[] {
  const groups: LabGroup[] = [];
  for (const page of labs) {
    if (!page.course) continue;
    const { code, title, term, tools = [] } = page.course;
    const evidence = shownEvidence(page, resolveLink);
    const words = [code, title, term, ...tools, page.title, page.domain, page.pitch, ...page.highlights, ...evidence.map((item) => item.title)];
    const row: LabRow = {
      href: `/projects/${page.slug}`,
      code: code.trim(),
      title: title.trim(),
      term: term.trim(),
      line: page.pitch.trim(),
      evidence: evidence.length > 0 ? UI.labs.evidenceCount(evidence.length) : '',
      words: [...new Set(words.map(fold))].join('\n'),
    };
    const last = groups.at(-1);
    if (last?.domain === page.domain) last.rows.push(row);
    else groups.push({ domain: page.domain, rows: [row] });
  }
  return groups;
}

/** The terms of the pages, the newest first, each with its key in the address and its number of entries. */
export function labTerms(labs: readonly Project[]): { key: string; label: string; count: number }[] {
  const terms = new Map<string, { key: string; label: string; count: number }>();
  for (const page of labs) {
    const label = page.course?.term.trim() ?? '';
    const key = termKey(label);
    if (key === '') continue;
    const known = terms.get(key);
    if (known) known.count += 1;
    else terms.set(key, { key, label, count: 1 });
  }
  return [...terms.values()].sort((a, b) => termRank(b.label) - termRank(a.label) || a.label.localeCompare(b.label, 'en'));
}
