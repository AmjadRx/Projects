/**
 * The public feed (ARCHITECTURE_R4.md 7 and 10, item 7): /portfolio.json fits its schema and holds what
 * the site shows and nothing else; /portfolio.md says the same; neither carries an email address or a
 * phone number, wherever the owner wrote one; and every page's head links both.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { labPage, LABS, labsContent, type LabsContent } from './fixtures/labs';

type Json = Record<string, any>;

const PDF = { kind: 'document', src: '/media/test/report.pdf' };
const evidence = [
  { id: 'fx-1', kind: 'document', media: PDF, title: 'A test report', credit: 'coursework' },
  { id: 'fx-2', kind: 'document', media: { ...PDF, src: '' }, title: 'Unseen report', credit: 'coursework' },
  { id: 'fx-3', kind: 'link', url: '/projects/unseen-page', title: 'Unseen link', credit: 'coursework' },
  { id: 'fx-4', kind: 'repo', url: 'https://github.com/Owner/Name', title: 'A test repository', credit: 'own' },
  { id: 'fx-5', kind: 'link', url: '/projects/raven', title: 'A page of the site', credit: 'own' },
];

const made: LabsContent[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const content of made.splice(0)) content.remove();
});

/** The feed of a fixture: every lab of the fixture file, one with evidence, one hidden, a hidden project, and a competition. */
async function feedOf(edit: (site: Json, pages: Map<string, Json>) => void = () => {}) {
  const labs = [labPage('test-with-evidence', { evidence }), ...LABS, labPage('unseen-lab', { visible: false, title: 'Unseen lab' })];
  const content = labsContent(labs, (site, pages) => {
    pages.set('unseen-page', { ...pages.get('raven')!, slug: 'unseen-page', title: 'Unseen page', pitch: 'Unseen pitch', visible: false });
    pages.get('palmsync')!.kind = 'competition';
    edit(site, pages);
  });
  made.push(content);
  vi.stubEnv('SITE_CONTENT_DIR', content.dir);
  vi.resetModules();
  const json = await import('../app/portfolio.json/route');
  const markdown = await import('../app/portfolio.md/route');
  const portfolio = await import('../lib/portfolio');
  const { siteData } = await import('../lib/site');
  const text = await json.GET().text();
  return { text, feed: JSON.parse(text) as Json, markdown: await markdown.GET().text(), json, markdownRoute: markdown, portfolio, data: siteData() };
}

describe('/portfolio.json', () => {
  it('fits its schema, is built with the site, and says the day it was built', async () => {
    const { feed, json, portfolio } = await feedOf();
    expect(portfolio.PortfolioSchema.safeParse(feed).error?.issues ?? []).toEqual([]);
    expect(json.dynamic).toBe('force-static');
    expect(json.GET().headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(feed.generated).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(portfolio.buildPortfolio((await import('../lib/site')).siteData(), '2030-01-02').generated).toBe('2030-01-02');
  });

  it('holds the person, and every visible page in the list its kind belongs to, in the order of the site', async () => {
    const { feed, data } = await feedOf();
    const { site, projects, labs } = data;
    expect(feed.person).toMatchObject({ name: site.personal.name, headline: site.personal.tagline, focusLine: site.personal.focusLine });
    expect(feed.projects.map((p: Json) => p.id)).toEqual(projects.map((p) => p.slug).filter((slug) => slug !== 'palmsync'));
    expect(feed.competitions.map((p: Json) => p.id)).toEqual(['palmsync']);
    expect(feed.labs.map((p: Json) => p.id)).toEqual(labs.map((p) => p.slug));
    expect(feed.experience.map((e: Json) => e.title)).toEqual(site.experience.map((e) => `${e.role}, ${e.company}`));
    expect(feed.honors.map((h: Json) => h.title)).toEqual(site.honors.map((h) => h.title));
    expect(feed.skills.map((s: Json) => s.title)).toEqual(site.skills.groups.flatMap((g) => g.items.map((i) => i.label)));
    expect(feed.education).toHaveLength(site.education.length);
    const raven = projects.find((p) => p.slug === 'raven')!;
    expect(feed.projects.find((p: Json) => p.id === 'raven')).toMatchObject({
      title: raven.title, summary: raven.pitch, dates: raven.timeframe, tags: raven.tags, url: 'https://amjadrehawi.com/projects/raven',
    });
  });

  it('names the evidence a visitor can open by its title, its kind, and its address', async () => {
    const { feed } = await feedOf((site) => {
      site.honors[0].evidence = [{ kind: 'image', src: '/media/test/a.webp', alt: 'A test certificate', caption: 'The certificate' }, { kind: 'image', src: '', alt: 'Unseen' }];
    });
    expect(feed.labs.find((p: Json) => p.id === 'test-with-evidence').evidence).toEqual([
      { title: 'A test report', kind: 'document', url: 'https://amjadrehawi.com/media/test/report.pdf' },
      { title: 'A test repository', kind: 'repo', url: 'https://github.com/Owner/Name' },
      { title: 'A page of the site', kind: 'link', url: 'https://amjadrehawi.com/projects/raven' },
    ]);
    expect(feed.honors[0].evidence).toEqual([{ title: 'The certificate', kind: 'image', url: 'https://amjadrehawi.com/media/test/a.webp' }]);
  });

  it('gives every item of a list an id of its own, the same on every build', async () => {
    const twice = (site: Json) => {
      site.honors.push({ ...site.honors[0] });
    };
    const [one, two] = [await feedOf(twice), await feedOf(twice)];
    for (const key of ['projects', 'labs', 'competitions', 'experience', 'honors', 'skills', 'education']) {
      const ids = one.feed[key].map((item: Json) => item.id);
      expect(new Set(ids).size, key).toBe(ids.length);
      expect(two.feed[key].map((item: Json) => item.id), key).toEqual(ids);
    }
    expect(one.feed.honors.at(-1).id).toBe(`${one.feed.honors[0].id}-2`);
  });

  it('holds nothing hidden', async () => {
    const { text, markdown } = await feedOf();
    for (const out of [text, markdown]) expect(out).not.toMatch(/unseen/i);
  });

  it('holds no email address and no phone number, wherever one was written', async () => {
    const { text, markdown, feed, data } = await feedOf((site, pages) => {
      const { email, phone } = site.personal;
      const raven = pages.get('raven')!;
      raven.pitch = `Write to ${email}.`;
      raven.timeframe = `Call ${phone}`;
      raven.tags = ['Kept', `tel:${phone}`, phone.replace(/\D/g, '')];
      site.honors[0].note = 'Someone else: other.person@example.org';
      site.honors[1].title = 'Call 555-123-4567';
    });
    const { email, phone } = data.site.personal;
    const digits = phone.replace(/\D/g, '');
    for (const out of [text, markdown]) {
      expect(out).not.toContain(email);
      expect(out).not.toMatch(/[^\s@]+@[^\s@]+\.[a-z]/i);
      expect(out).not.toMatch(/mailto:|tel:/i);
      expect(out.replace(/\D/g, '')).not.toContain(digits.slice(-10));
      expect(out).not.toContain('555-123-4567');
    }
    const raven = feed.projects.find((p: Json) => p.id === 'raven');
    expect(raven.tags).toEqual(['Kept']);
    expect(raven).not.toHaveProperty('summary');
    expect(raven).not.toHaveProperty('dates');
    expect(feed.person.links.map((l: Json) => l.label)).toEqual(expect.arrayContaining(['LinkedIn', 'GitHub']));
  });

  it('leaves out an empty field instead of writing it empty', async () => {
    const { feed } = await feedOf((site, pages) => {
      site.personal.focusLine = '';
      pages.get('raven')!.pitch = ' ';
    });
    expect(feed.person).not.toHaveProperty('focusLine');
    expect(feed.projects.find((p: Json) => p.id === 'raven')).not.toHaveProperty('summary');
  });
});

describe('/portfolio.md', () => {
  it('says what the JSON says, as plain Markdown', async () => {
    const { feed, markdown, markdownRoute } = await feedOf();
    expect(markdownRoute.dynamic).toBe('force-static');
    expect(markdownRoute.GET().headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(markdown.startsWith(`# ${feed.person.name}\n`)).toBe(true);
    expect(markdown).toContain(feed.generated);
    const plain = markdown.replace(/\\([\\`*_[\]<>])/g, '$1');
    for (const key of ['projects', 'labs', 'competitions', 'experience', 'honors', 'skills', 'education']) {
      for (const item of feed[key]) {
        expect(plain, key).toContain(`### ${item.title}\n`);
        if (item.summary) expect(plain, key).toContain(item.summary);
        expect(plain, key).toContain(`<${item.url}>`);
        for (const entry of item.evidence) expect(plain, key).toContain(`(${entry.kind}): [${entry.title}](<${entry.url}>)`);
      }
    }
    expect(markdown).not.toMatch(/undefined|\n\n\n/);
  });
});

describe('the head of a page', () => {
  it('links both forms of the feed', async () => {
    const { data } = await feedOf();
    const { pageMetadata } = await import('../lib/meta');
    expect(pageMetadata(data.site, { path: '/labs' }).alternates).toEqual({
      canonical: '/labs',
      types: { 'application/json': '/portfolio.json', 'text/markdown': '/portfolio.md' },
    });
  });
});
