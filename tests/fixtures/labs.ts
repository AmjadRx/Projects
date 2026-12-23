/**
 * Content with lab and coursework entries, for the tests of revision 4: a copy of content/ in which
 * every entry is synthetic, so the tests hold whatever the owner publishes. The course names, terms,
 * and titles are made up.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

type Json = Record<string, any>;

const CONTENT = path.resolve(__dirname, '..', '..', 'content');

/** One entry: a lab unless `change` says otherwise, with no cover and no evidence. */
export function labPage(slug: string, change: Json = {}): Json {
  const course = { code: 'TEST 1L', title: 'A test course', term: 'Fall 2024', tools: [], ...change.course };
  return {
    slug,
    visible: true,
    kind: 'lab',
    title: `${course.code}: ${course.title}`,
    subtitle: `Test reports, ${course.term}`,
    role: 'Test role',
    timeframe: course.term,
    status: 'completed',
    statusLabel: 'Test status',
    featured: false,
    order: 500,
    domain: 'Circuits and electronics',
    tags: [],
    cover: { kind: 'image', src: '', alt: '' },
    links: [],
    callouts: [],
    pitch: `Test line for ${course.code}.`,
    highlights: [],
    blocks: [],
    ...change,
    course,
  };
}

/** The entries most tests use, in the order the register must give them, not the order of `order`. */
export const LABS: Json[] = [
  labPage('test-circuits-new', { order: 503, course: { code: 'TEST 20L', title: 'Synthetic circuits', term: 'Spring 2026', tools: ['Bench tool'] }, highlights: ['Résonance of a test network'] }),
  labPage('test-circuits-first', { order: 501, course: { code: 'TEST 21L', title: 'Synthetic networks', term: 'Fall 2024' } }),
  labPage('test-circuits-second', { order: 502, kind: 'coursework', course: { code: 'TEST 22', title: 'Synthetic fields', term: 'Fall 2024' } }),
  labPage('test-circuits-odd', { order: 500, course: { code: 'TEST 23L', title: 'Synthetic signals', term: 'Two terms' } }),
  labPage('test-mechanics', { order: 499, domain: 'Mechanics, thermal, and fluids', course: { code: 'TEST 30L', title: 'Synthetic beams', term: 'Winter 2025' } }),
  labPage('test-writing', { order: 498, domain: 'Communication', course: { code: 'TEST 40', title: 'Synthetic writing', term: 'Summer 2025' } }),
];

export interface LabsContent {
  dir: string;
  remove: () => void;
}

/**
 * A content folder with these entries in place of any the site has. `edit` may change the other
 * files: it gets the site and a map of the other pages by slug.
 */
export function labsContent(labs: readonly Json[], edit: (site: Json, pages: Map<string, Json>) => void = () => {}): LabsContent {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'labs-'));
  const read = (file: string): Json => JSON.parse(fs.readFileSync(path.join(CONTENT, file), 'utf8'));
  const write = (file: string, data: Json) => fs.writeFileSync(path.join(dir, file), JSON.stringify(data, null, 2));
  fs.mkdirSync(path.join(dir, 'projects'));
  const site = read('site.json');
  const pages = new Map<string, Json>();
  for (const name of fs.readdirSync(path.join(CONTENT, 'projects'))) {
    const page = read(`projects/${name}`);
    if (page.kind !== 'lab' && page.kind !== 'coursework') pages.set(page.slug, page);
  }
  edit(site, pages);
  write('site.json', site);
  for (const page of [...pages.values(), ...labs]) write(`projects/${page.slug}.json`, page);
  return { dir, remove: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
