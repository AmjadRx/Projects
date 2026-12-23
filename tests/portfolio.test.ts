/**
 * The public feed (ARCHITECTURE_R4.md 7 and 10, item 7): /portfolio.json fits its schema and holds what
 * the site shows and nothing else; /portfolio.md says the same; neither carries an email address or a
 * phone number, wherever the owner wrote one; and every page's head links both.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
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

// Each test loads whole pages afresh, which takes seconds on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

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

  it('dates an entry of /labs by the term its page shows, and names a certificate that has no words by its honor', async () => {
    const { feed } = await feedOf((site, pages) => {
      site.honors[0].evidence = [{ kind: 'image', src: '/media/test/a.webp' }];
      pages.set('test-dated', labPage('test-dated', { timeframe: 'Sep 2019 to Dec 2019', course: { term: 'Fall 2024' } }));
    });
    expect(feed.labs.find((p: Json) => p.id === 'test-dated').dates).toBe('Fall 2024');
    expect(feed.honors[0].evidence).toEqual([{ title: feed.honors[0].title, kind: 'image', url: 'https://amjadrehawi.com/media/test/a.webp' }]);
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

  it('holds none inside an address either, and does not take a rating or a handle for one', async () => {
    const { text, feed, data } = await feedOf((site, pages) => {
      const digits = site.personal.phone.replace(/\D/g, '');
      site.socialLinks.push(
        { ...site.socialLinks[1], id: 'wa', label: 'WhatsApp', url: `https://wa.me/${digits}` },
        { ...site.socialLinks[1], id: 'medium', label: 'Medium', url: 'https://medium.com/@some.name' },
        { ...site.socialLinks[1], id: 'broken', label: 'Broken', url: 'https://www.example com/in' },
      );
      const raven = pages.get('raven')!;
      raven.pitch = 'Delivers 12V@2.5A and 1080p@59.94 fps.';
      raven.evidence = [
        { id: 'fx-1', kind: 'link', url: `https://example.org/results?contact=${site.personal.email}`, title: 'Results', credit: 'own' },
        { id: 'fx-2', kind: 'link', url: 'https://example.org/results', title: 'A 5V@2.1A regulator', credit: 'own' },
      ];
    });
    expect(text).not.toContain(data.site.personal.email);
    expect(text).not.toContain('wa.me');
    const labels = feed.person.links.map((l: Json) => l.label);
    expect(labels).toContain('Medium');
    expect(labels).not.toContain('Broken');
    const raven = feed.projects.find((p: Json) => p.id === 'raven');
    expect(raven.summary).toBe('Delivers 12V@2.5A and 1080p@59.94 fps.');
    expect(raven.evidence.map((e: Json) => e.title)).toEqual(['A 5V@2.1A regulator']);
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
    const plain = markdown.replace(/\\([\\`*_[\]<>&#+=~.)-])/g, '$1');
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

  it('reads back as the words it was given, whatever marks they hold', async () => {
    const summaries = [
      '# A heading', '1. First of all', '2025. A year', '3) Third', '- a dash first', '+ a plus', '= equals', '~~~ tildes', '> a quote', '| a | table |',
      'C++ and C#', 'a_b_c *d* **e**', '[words](address)', '<b>tag</b>', 'R&D &copy; &amp;', 'back\\slash \\# and `code`', 'two\nlines\n- and a third', 'ends with #', '#',
    ];
    const { portfolio, data } = await feedOf();
    for (const summary of summaries) {
      const feed = portfolio.buildPortfolio(data, '2030-01-02');
      const one = { ...feed, projects: [{ ...feed.projects[0], title: summary, summary }] };
      const html = renderToStaticMarkup(createElement(Markdown, null, portfolio.portfolioMarkdown(one)));
      const words = (part: string) => part.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');
      const expected = summary.trim().replace(/\s+/g, ' ');
      const [, title, line] = /<h2>Projects<\/h2>\s*<h3>(.*?)<\/h3>\s*<p>(.*?)<\/p>/.exec(html) ?? [];
      expect([words(title ?? ''), words(line ?? '')], summary).toEqual([expected, expected]);
    }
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
