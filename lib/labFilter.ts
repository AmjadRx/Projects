/**
 * The filters of the /labs register (ARCHITECTURE_R4.md 4.1): which rows a term and some words leave,
 * and how that choice is written in the address ("/labs?term=fall-2024&q=beam"). This runs in the
 * browser, so it imports nothing.
 */

/** One entry of the register, built on the server (lib/labs.ts). */
export interface LabRow {
  href: string;
  code: string;
  title: string;
  term: string;
  /** One line on what the entry shows. */
  line: string;
  /** "4 items", or '' when the entry has no evidence yet. */
  evidence: string;
  /** Everything the text filter searches, folded. */
  words: string;
}

export interface LabGroup {
  /** The discipline: the group's heading. */
  domain: string;
  rows: LabRow[];
}

export interface LabFilter {
  /** A term's key, or '' for every term. */
  term: string;
  /** The words as typed. */
  text: string;
}

export const NO_FILTER: LabFilter = { term: '', text: '' };

/** The most characters the text filter takes, in its field and from an address. */
export const MAX_TEXT = 80;

/** Text as the filter compares it: lower case, without accents. */
export function fold(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Words as an address writes them: "Fall 2024" is "fall-2024". A term's key, and an id in the feed. */
export function slugOf(words: string): string {
  return fold(words)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** The groups with the rows that match the term and every word, without the groups left empty. */
export function filterLabs(groups: readonly LabGroup[], filter: LabFilter): LabGroup[] {
  const words = fold(filter.text).split(/\s+/).filter(Boolean);
  const matches = (row: LabRow) =>
    (filter.term === '' || slugOf(row.term) === filter.term) && words.every((word) => row.words.includes(word));
  return groups.map((group) => ({ ...group, rows: group.rows.filter(matches) })).filter((group) => group.rows.length > 0);
}

/** The filter an address asks for. A term the register does not have is no filter. */
export function readFilter(search: string, terms: readonly string[]): LabFilter {
  const params = new URLSearchParams(search);
  const term = params.get('term') ?? '';
  return { term: terms.includes(term) ? term : '', text: (params.get('q') ?? '').slice(0, MAX_TEXT) };
}

/** The filter as an address's query: "" when nothing is filtered. */
export function writeFilter(filter: LabFilter): string {
  const params = new URLSearchParams();
  if (filter.term !== '') params.set('term', filter.term);
  if (filter.text.trim() !== '') params.set('q', filter.text);
  const query = params.toString();
  return query === '' ? '' : `?${query}`;
}
