/**
 * Coursework and labs (ARCHITECTURE_R4.md 4.1 to 4.3): the register's order, rows, and filters, and
 * the pages as the server renders them from fixture content, with many entries, with none, and with a
 * hidden one. The filters at work are in tests/labs-register.test.ts and tests/e2e/labs.spec.ts, and
 * the static HTML of the built page in tests/build/.
 */
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FILTER_SCRIPT, filterLabs, fold, MAX_TEXT, readFilter, slugOf, writeFilter } from '../lib/labFilter';
import { UI } from '../lib/strings';
import { labPage, LABS, labsContent, type LabsContent } from './fixtures/labs';

vi.mock('next/navigation', async (load) => ({
  ...(await load<typeof import('next/navigation')>()),
  usePathname: () => '/labs',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, back: () => undefined }),
}));

// Each test loads whole pages afresh, which takes seconds on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const made: LabsContent[] = [];

/** The site's modules loaded fresh against a content folder with these entries. */
async function siteWith(labs: Parameters<typeof labsContent>[0], edit?: Parameters<typeof labsContent>[1]) {
  const content = labsContent(labs, edit);
  made.push(content);
  vi.stubEnv('SITE_CONTENT_DIR', content.dir);
  vi.resetModules();
  const project = await import('../app/(site)/projects/[slug]/page');
  return {
    data: (await import('../lib/site')).siteData(),
    labs: async () => renderToString((await import('../app/(site)/labs/page')).default()),
    projects: async () => renderToString((await import('../app/(site)/projects/page')).default()),
    home: async () => renderToString((await import('../app/(site)/page')).default()),
    entry: async (slug: string) => renderToString(await project.default({ params: Promise.resolve({ slug }) })),
    slugs: () => project.generateStaticParams().map((p) => p.slug),
    module: { labs: await import('../lib/labs'), palette: await import('../lib/palette'), jsonLd: await import('../lib/structured-data'), cards: await import('../lib/og/site-cards') },
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const content of made.splice(0)) content.remove();
});

/** Every match of a pattern's first group. */
const all = (html: string, pattern: RegExp) => [...html.matchAll(pattern)].map((match) => match[1]);
const text = (html: string) => html.replace(/<!--.*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('terms', () => {
  it('sort by time: the seasons of a calendar year in order, and any other term before them all', async () => {
    const { termRank } = await import('../lib/labs');
    const terms = ['Fall 2023', 'Winter 2024', 'Spring 2024', 'Summer 2024', 'Fall 2024', 'Winter 2025'];
    const ranks = terms.map(termRank);
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
    expect(new Set(ranks).size).toBe(terms.length);
    for (const same of ['fall 2023', ' Fall  2023 ', 'Fall, 2023']) expect(termRank(same), same).toBe(termRank('Fall 2023'));
    for (const other of ['Two terms', '', 'Fall 23', 'Autumn 2024']) expect(termRank(other), other).toBe(0);
  });

  it('have a key the address can carry', () => {
    expect(slugOf('Fall 2024')).toBe('fall-2024');
    expect(slugOf('  Été 2024 / Fall  ')).toBe('ete-2024-fall');
  });
});

describe('the lists of pages', () => {
  it('put labs and coursework in the register alone, and everything else in the projects index alone', async () => {
    const site = await siteWith([...LABS].reverse(), (_site, pages) => {
      pages.get('palmsync')!.kind = 'competition';
    });
    const { pages, projects, labs } = site.data;
    expect(labs.map((p) => p.slug)).toEqual(LABS.map((p) => p.slug));
    expect(projects.map((p) => p.slug)).toContain('palmsync');
    expect(projects.some((p) => LABS.some((lab) => lab.slug === p.slug))).toBe(false);
    expect(pages).toHaveLength(projects.length + labs.length);
    expect(site.slugs()).toEqual(pages.map((p) => p.slug));

    const index = await site.projects();
    const register = await site.labs();
    for (const lab of LABS) {
      expect(index, lab.slug).not.toContain(lab.slug);
      expect(register, lab.slug).toContain(`href="/projects/${lab.slug}"`);
    }
    expect(register).not.toContain('/projects/palmsync"');
  });

  it('count sheets among the projects only, so adding labs renumbers nothing', async () => {
    const without = (await siteWith([])).data.projects.map((p) => p.slug);
    const site = await siteWith(LABS);
    expect(site.data.projects.map((p) => p.slug)).toEqual(without);
    expect(site.module.cards.siteProjectCard('raven')).toMatchObject({ kind: 'project', sheets: without.length });
    const palette = site.module.palette.paletteIndex();
    expect(palette.groups.map((g) => g.label)).toEqual(['Pages', 'Projects', 'Labs', 'Sections']);
    expect(palette.groups[2].items[0]).toEqual({ label: 'TEST 20L: Synthetic circuits', meta: 'Spring 2026', href: '/projects/test-circuits-new' });
  });
});

describe('/labs', () => {
  it('lists every entry under its discipline, in the order of the disciplines, the newest term first', async () => {
    const html = await (await siteWith(LABS)).labs();
    expect(all(html, /<h2[^>]*>([^<]*)<\/h2>/g)).toEqual(['Circuits and electronics', 'Mechanics, thermal, and fluids', 'Communication']);
    expect(all(html, /class="lb-row"[^>]*href="\/projects\/([^"]+)"|href="\/projects\/([^"]+)" class="lb-row"/g).length).toBe(LABS.length);
    expect(all(html, /lb-row__code">([^<]*)</g)).toEqual(['TEST 20L', 'TEST 21L', 'TEST 22', 'TEST 23L', 'TEST 30L', 'TEST 40']);
    // The terms of the filter, the newest first, each with its count; one that is no season and year last.
    expect(all(html, /<button type="button" class="ar-filter__btn"[^>]*><span>([^<]*)<\/span>/g)).toEqual([
      UI.labs.allTerms, 'Spring 2026', 'Summer 2025', 'Winter 2025', 'Fall 2024', 'Two terms',
    ]);
    expect(text(html)).toContain(UI.labs.count(6, 6));
    expect(all(html, /<h1[^>]*>([^<]*)<\/h1>/g)).toEqual([UI.labs.title]);
  });

  it('gives a row the code, the title, the term, one line, and the number of evidence items a visitor can open', async () => {
    const media = { kind: 'document', src: '/media/test/report.pdf' };
    const item = (id: string, change = {}) => ({ id, kind: 'document', media, title: `Report ${id}`, credit: 'coursework', ...change });
    const html = await (
      await siteWith(
        [
          labPage('test-one', {
            evidence: [
              item('ev-1'),
              item('ev-2', { media: { ...media, src: '' } }),
              { id: 'ev-3', kind: 'link', url: '/projects/hidden-page', title: 'A hidden page', credit: 'coursework' },
            ],
          }),
          labPage('test-two', { evidence: [item('ev-1'), item('ev-2')] }),
          labPage('test-none'),
        ],
        (_site, pages) => {
          pages.set('hidden-page', { ...pages.get('raven')!, slug: 'hidden-page', visible: false });
        },
      )
    ).labs();
    // The count says of what: its column's head is not there on a phone, nor for a screen reader.
    expect(all(html, /lb-row__evidence">([\s\S]*?)<\/span><\/li>|lb-row__evidence">([\s\S]*?)<span class="lb-row__go"/g)).toHaveLength(2);
    expect(text(html)).toContain('TEST 1L A test course Fall 2024 Test line for TEST 1L. Evidence: 1 item');
    expect(text(html)).toContain('Evidence: 2 items');
    expect(html).not.toContain('hidden-page');
  });

  it('names two entries of one course by their own titles', async () => {
    const course = { code: 'TEST 110', title: 'Engineering design', term: 'Fall 2025' };
    const site = await siteWith([
      labPage('test-bridge', { kind: 'coursework', title: 'A bridge of balsa', course }),
      labPage('test-ramp', { kind: 'coursework', title: 'TEST 110: A ramp', course }),
    ]);
    expect(all(await site.labs(), /lb-row__title">([^<]*)</g)).toEqual(['A bridge of balsa', 'A ramp']);
    expect(site.module.jsonLd.labsJsonLd(site.data.labs).mainEntity?.itemListElement.map((entry) => entry.name)).toEqual([
      'TEST 110 A bridge of balsa', 'TEST 110 A ramp',
    ]);
  });

  it('gives one term one chip, however its entries write it', async () => {
    const spelled = ['Fall, 2024', ' fall 2024 ', 'Fall 2024', 'Winter 2022'].map((term, i) => labPage(`test-${i}`, { order: 500 + i, course: { code: `TEST ${i}`, term } }));
    const site = await siteWith(spelled);
    expect(site.module.labs.labTerms(site.data.labs)).toEqual([
      { key: 'fall-2024', label: 'Fall 2024', count: 3 },
      { key: 'winter-2022', label: 'Winter 2022', count: 1 },
    ]);
  });

  it('waits unseen at a filtered address until the filter has been read, and says so before the rows', async () => {
    const html = await (await siteWith(LABS)).labs();
    expect(html.indexOf(FILTER_SCRIPT)).toBeGreaterThan(-1);
    expect(html.indexOf(FILTER_SCRIPT)).toBeLessThan(html.indexOf('class="lb-reg'));
  });

  it('says that entries are being added while there is none, and offers no filter', async () => {
    const html = await (await siteWith([])).labs();
    expect(text(html)).toContain(UI.labs.empty);
    expect(html).toContain('<h1');
    expect(html).not.toMatch(/<input|<button|lb-reg/);
  });

  it('leaves no trace of a hidden entry', async () => {
    const hidden = labPage('test-hidden', { visible: false, domain: 'Design and CAD', course: { code: 'HIDDEN 9L', title: 'Hidden course', term: 'Fall 2019' } });
    const site = await siteWith([...LABS, hidden]);
    for (const html of [await site.labs(), await site.projects(), await site.home(), JSON.stringify(site.module.palette.paletteIndex())]) {
      expect(html).not.toMatch(/test-hidden|HIDDEN 9L|Hidden course|Fall 2019|Design and CAD/);
    }
    expect(site.slugs()).not.toContain('test-hidden');
    // The only entry is hidden: the register is empty, and the home page has no strip.
    const alone = await siteWith([hidden]);
    expect(text(await alone.labs())).toContain(UI.labs.empty);
    expect(await alone.home()).not.toContain('href="/labs" class="ar-link');
  });

  it('describes itself to search engines as a list of its entries, in order', async () => {
    const site = await siteWith(LABS);
    const data = site.module.jsonLd.labsJsonLd(site.data.labs);
    expect(data).toMatchObject({ '@type': 'CollectionPage', name: UI.labs.title, url: 'https://amjadrehawi.com/labs' });
    expect(data.mainEntity?.itemListElement.map((entry) => entry.url)).toEqual(LABS.map((lab) => `https://amjadrehawi.com/projects/${lab.slug}`));
    const html = await site.labs();
    // Every name is what a row of the page says.
    for (const { name } of data.mainEntity!.itemListElement) expect(text(html), name).toContain(name);
    expect(html).toContain('"@type":"CollectionPage"');
    expect(site.module.jsonLd.labsJsonLd([])).not.toHaveProperty('mainEntity');
  });
});

describe("an entry's page", () => {
  it('opens on the course, the term, and the tools, with no maturity, role, status, or sheet', async () => {
    const site = await siteWith([labPage('test-entry', { maturity: { step: 3, label: 'Test maturity' }, course: { code: 'TEST 1L', title: 'A test course', term: 'Fall 2024', tools: ['Tool A', ' ', 'Tool B'] } })]);
    const html = await site.entry('test-entry');
    const block = /<dl[\s\S]*?<\/dl>/.exec(html)![0];
    expect(all(block, /<dt>([^<]*)<\/dt>/g)).toEqual([UI.labs.course, UI.labs.code, UI.labs.term, UI.labs.tools]);
    expect(all(block, /<dd>([^<]*)<\/dd>/g)).toEqual(['A test course', 'TEST 1L', 'Fall 2024', 'Tool A, Tool B']);
    expect(html).not.toMatch(/Test maturity|Test role|Test status|ar-ms/);
    expect(html).toContain(UI.placeholder.photoToCome);
    expect(html).toContain('href="/labs"');
    expect(site.module.jsonLd.creativeWorkJsonLd(site.data.site, site.data.labs[0])).toMatchObject({
      about: { '@type': 'Course', name: 'A test course', courseCode: 'TEST 1L' },
      contributor: { '@type': 'Person' },
    });
    expect(site.module.cards.siteProjectCard('test-entry')).toEqual({
      kind: 'course', title: 'TEST 1L: A test course', subtitle: 'Test reports, Fall 2024', course: 'A test course', code: 'TEST 1L', term: 'Fall 2024', tools: 'Tool A, Tool B',
    });
  });

  it('shows its links in the title block when it has any', async () => {
    const links = [{ label: 'Code of the lab', url: 'https://example.com/code' }, { label: 'A page that is not there', url: '/projects/no-such-page' }];
    const html = await (await siteWith([labPage('test-entry', { links })])).entry('test-entry');
    const block = /<dl[\s\S]*?<\/dl>/.exec(html)![0];
    expect(block).toContain('href="https://example.com/code"');
    expect(text(block)).toContain('A page that is not there');
    expect(block).not.toContain('no-such-page');
  });

  it('leads to its neighbours in the register, not to a project', async () => {
    const site = await siteWith(LABS);
    const pager = (html: string) => /<nav class="hm-wrap pj-pager"[\s\S]*?<\/nav>/.exec(html)![0];
    expect(all(pager(await site.entry('test-circuits-second')), /href="\/projects\/([^"]+)"/g)).toEqual(['test-circuits-first', 'test-circuits-odd']);
    expect(text(pager(await site.entry('test-circuits-second')))).toContain('Entry 2 of 6');
    expect(all(pager(await site.entry('test-writing')), /href="\/projects\/([^"]+)"/g)).toEqual(['test-mechanics']);
    const last = site.data.projects.at(-1)!;
    expect(all(pager(await site.entry(last.slug)), /href="\/projects\/([^"]+)"/g)).toEqual([site.data.projects.at(-2)!.slug]);
  });

  it('is marked as Labs in the nav, and a project as Projects', async () => {
    const { currentValue, navPath } = await import('../components/site/NavLinks');
    const labPaths = ['/projects/test-entry'];
    const marks = (path: string) => ['/projects', '/labs'].map((href) => currentValue(navPath(path, labPaths), href));
    expect(marks('/projects/test-entry')).toEqual([undefined, 'true']);
    expect(marks('/projects/raven')).toEqual(['true', undefined]);
    expect(marks('/labs')).toEqual([undefined, 'page']);
    expect(marks('/projects')).toEqual(['page', undefined]);
  });
});

describe('the ways to /labs', () => {
  it('are a strip on the home page with the number of entries, and a chip over the projects', async () => {
    const site = await siteWith(LABS);
    expect(text(await site.home())).toContain(`${UI.labs.title} 6 entries ${UI.labs.all}`);
    const row = /<div class="ar-filter lb-kinds">[\s\S]*?<\/div><\/div>/.exec(await site.projects())![0];
    expect(text(row).trim()).toBe(`Projects ${site.data.projects.length} Labs 6`);
    // One kind of page: its chip marks the collection on show, and filters nothing.
    expect(row).toContain('aria-current="page"');
    expect(row).not.toContain('aria-pressed');
    expect(text(await (await siteWith([LABS[0]])).home())).toContain('1 entry');
  });

  it('are left out while there is no entry', async () => {
    const site = await siteWith([]);
    expect(text(await site.home())).not.toContain(UI.labs.title);
    expect(await site.projects()).not.toContain('lb-kinds');
  });

  it('let Projects and Competitions filter once a page is a competition', async () => {
    const site = await siteWith(LABS, (_site, pages) => {
      pages.get('palmsync')!.kind = 'competition';
    });
    const html = await site.projects();
    const row = /<div class="ar-filter lb-kinds">[\s\S]*?<\/div><\/div>/.exec(html)![0];
    expect(text(row).trim()).toBe(`Projects ${site.data.projects.length - 1} Competitions 1 Labs 6`);
    expect(all(row, /aria-pressed="(\w+)"/g)).toEqual(['false', 'false']);
    // The page then names both kinds, so its count does not call a competition a project.
    const total = site.data.projects.length;
    expect(text(html)).toContain(UI.projects.lineWithCompetitions);
    expect(text(html)).toContain(UI.projects.countWithCompetitions(total, total));
  });
});

describe('the filters', () => {
  const row = (code: string, term: string, words: string) => ({ href: `/projects/${code}`, code, title: code, term, line: '', evidence: '', words: fold(words) });
  const groups = [
    { domain: 'One', rows: [row('a', 'Fall 2024', 'Résonance of a beam'), row('b', 'Spring 2025', 'Beam and column')] },
    { domain: 'Two', rows: [row('c', 'Fall 2024', 'Column')] },
  ];
  const codes = (filter: { term?: string; text?: string }) => filterLabs(groups, { term: '', text: '', ...filter }).map((g) => [g.domain, ...g.rows.map((r) => r.code)]);

  it('narrow by term, by every word in any order, or by both, and drop a group left empty', () => {
    expect(codes({})).toEqual([['One', 'a', 'b'], ['Two', 'c']]);
    expect(codes({ term: 'fall-2024' })).toEqual([['One', 'a'], ['Two', 'c']]);
    expect(codes({ text: ' COLUMN  beam ' })).toEqual([['One', 'b']]);
    expect(codes({ text: 'resonance' })).toEqual([['One', 'a']]);
    expect(codes({ term: 'fall-2024', text: 'col' })).toEqual([['Two', 'c']]);
    expect(codes({ text: 'nothing' })).toEqual([]);
  });

  it('are written in the address and read back, and a term the register lacks is no filter', () => {
    const terms = ['fall-2024'];
    for (const filter of [{ term: '', text: '' }, { term: 'fall-2024', text: '' }, { term: '', text: 'R&D, 50% + é' }, { term: 'fall-2024', text: 'beam' }]) {
      expect(readFilter(writeFilter(filter), terms)).toEqual(filter);
    }
    expect(writeFilter({ term: '', text: '   ' })).toBe('');
    expect(writeFilter({ term: 'fall-2024', text: 'op amp' })).toBe('?term=fall-2024&q=op+amp');
    expect(readFilter('?term=fall-1999&q=beam&other=1', terms)).toEqual({ term: '', text: 'beam' });
    expect(readFilter(`?q=${'x'.repeat(500)}`, terms).text).toHaveLength(MAX_TEXT);
  });

  it('search what the page of an entry says, the tools and the reports included', async () => {
    const evidence = [{ id: 'ev-1', kind: 'document', media: { kind: 'document', src: '/media/test/a.pdf' }, title: `The owner's "report"`, credit: 'coursework' }];
    const site = await siteWith(LABS.map((lab) => (lab.slug === 'test-writing' ? { ...lab, evidence } : lab)));
    const found = (words: string) => filterLabs(site.module.labs.labGroups(site.data.labs, site.data.resolveLink), { term: '', text: words }).flatMap((g) => g.rows.map((r) => r.code));
    expect(found('bench tool')).toEqual(['TEST 20L']);
    expect(found('resonance')).toEqual(['TEST 20L']);
    expect(found('thermal')).toEqual(['TEST 30L']);
    expect(found(`owner${String.fromCharCode(0x2019)}s ${String.fromCharCode(0x201c)}report${String.fromCharCode(0x201d)}`)).toEqual(['TEST 40']);
    expect(found('test')).toHaveLength(LABS.length);
  });
});

describe('the content check', () => {
  it('warns about a term that is no season and year, and accepts it', async () => {
    const { lintContent } = await import('../lib/lint');
    const { loadValidContent } = await import('../lib/content');
    const content = labsContent(LABS);
    made.push(content);
    const findings = lintContent(loadValidContent(content.dir), { rules: [], blocklist: [] }).filter((f) => f.rule === 'TERM');
    expect(findings).toEqual([expect.objectContaining({ file: 'content/projects/test-circuits-odd.json', path: 'course.term', severity: 'warning' })]);
  });
});
