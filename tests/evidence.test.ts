/**
 * The Evidence section and the certificates of honors entries (ARCHITECTURE_R4.md 4.4), as the server
 * renders them from fixture content: every kind in its viewer and its group, the credit chips, the
 * links beside a document, the download only where the content offers it, and nothing at all for an
 * item a visitor cannot open. The viewers at work are tests/e2e/evidence.spec.ts.
 */
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EVIDENCE_CREDITS, EVIDENCE_KINDS } from '../lib/schema';
import { UI } from '../lib/strings';
import { labPage, labsContent, type LabsContent } from './fixtures/labs';

vi.mock('next/navigation', async (load) => ({
  ...(await load<typeof import('next/navigation')>()),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, back: () => undefined }),
}));
// The card reads GitHub when the site is built; the tests never do.
vi.mock('../components/viewers/repo/RepoCard', async () => {
  const { createElement } = await import('react');
  return { default: ({ url }: { url: string }) => createElement('a', { href: url, className: 'ar-repo' }, url) };
});

type Json = Record<string, any>;

const sample = (file: string) => `/dev/samples/${file}`;
const item = (kind: string, source: Json, change: Json = {}): Json => ({ id: `fx-${kind}`, kind, ...source, title: `Title of ${kind}`, credit: 'own', ...change });
const PDF = { media: { kind: 'document', src: sample('document.pdf') } };
const PHOTO = { media: { kind: 'image', src: sample('photo-wide.webp'), alt: 'A sample photo' } };

/** One of each kind, in an order that is not the page's. */
const ALL = [
  item('link', { url: 'https://example.com/results' }),
  item('file', { media: { src: sample('data.csv') } }),
  item('repo', { url: 'https://github.com/Owner/Name' }),
  item('video', { media: { kind: 'video', src: sample('clip.mp4'), poster: sample('clip-poster.webp') } }),
  item('document', PDF),
  item('model', { media: { kind: 'model', src: sample('model.glb'), poster: sample('model-poster.webp') } }),
  item('image', PHOTO),
];

// Each test loads whole pages afresh, which takes seconds on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const made: LabsContent[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const content of made.splice(0)) content.remove();
});

async function render(edit: Parameters<typeof labsContent>[1], labs: Json[] = []) {
  const content = labsContent(labs, edit);
  made.push(content);
  vi.stubEnv('SITE_CONTENT_DIR', content.dir);
  vi.resetModules();
  const page = (await import('../app/(site)/projects/[slug]/page')).default;
  return {
    page: async (slug: string) => renderToString(await page({ params: Promise.resolve({ slug }) })),
    about: async () => renderToString((await import('../app/(site)/about/page')).default()),
  };
}
/** The page of a project with this evidence, and its Evidence section alone ('' without one). */
async function section(evidence: Json[]) {
  const site = await render((_site, pages) => {
    pages.get('smart-plant-care')!.evidence = evidence;
  });
  const html = await site.page('smart-plant-care');
  return { html, evidence: /<section class="ev"[\s\S]*?(?=<\/article>)/.exec(html)?.[0] ?? '' };
}

const all = (html: string, pattern: RegExp) => [...html.matchAll(pattern)].map((match) => match[1]);
const text = (html: string) => html.replace(/<!--.*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

describe('the Evidence section', () => {
  it('comes after the blocks, grouped by kind, each item with its title and its credit', async () => {
    const { html, evidence } = await section(ALL);
    expect(html.indexOf('class="ev"')).toBeGreaterThan(html.indexOf('class="pj-blocks"'));
    expect(all(evidence, /<h2[^>]*>([^<]*)<\/h2>/g)).toEqual([UI.evidence.title]);
    expect(all(evidence, /<h3[^>]*>([^<]*)<\/h3>/g)).toEqual(EVIDENCE_KINDS.map((kind) => UI.evidence.kinds[kind]));
    expect(all(evidence, /<h4[^>]*>([^<]*)<\/h4>/g)).toEqual(EVIDENCE_KINDS.map((kind) => `Title of ${kind}`));
    expect(all(evidence, /ev-credit">([^<]*)</g)).toEqual(EVIDENCE_KINDS.map(() => 'Own work'));
  });

  it("uses the site's own viewers, and loads no document with the page", async () => {
    const { evidence } = await section(ALL);
    expect(evidence).toContain('alt="A sample photo"');
    expect(evidence).toContain(UI.viewers.kind.model);
    expect(evidence).toContain(UI.viewers.kind.video);
    expect(evidence).toContain('class="ar-repo"');
    expect(evidence).toMatch(/<button[^>]*aria-expanded="false"[^>]*><span class="ar-btn__label">Read<\/span><span class="ar-sr"> Title of document<\/span>/);
    expect(evidence).not.toMatch(/<iframe|<canvas|ar-mv__search/);
  });

  it('says who each item is credited to in the five words of the handoff', async () => {
    const { evidence } = await section(EVIDENCE_CREDITS.map((credit, i) => item('document', PDF, { id: `fx-${i}`, credit })));
    expect(all(evidence, /ev-credit">([^<]*)</g)).toEqual(['Own work', 'Team work', 'Issued', 'Coursework', 'Team coursework']);
  });

  it('opens a file itself in a new tab, and offers a download only where the content does', async () => {
    const plain = (await section([item('document', PDF, { caption: 'A caption.', date: '2024-10-02' })])).evidence;
    expect(plain).toMatch(/<a href="\/dev\/samples\/document.pdf" target="_blank" rel="noopener noreferrer"[^>]*>/);
    expect(text(plain)).toContain('A caption. Own work 2024-10-02 PDF document, 197 kB');
    expect(text(plain)).toContain('Open file Title of document, opens in a new tab');
    expect(plain).not.toContain('download=');
    const media = [item('image', PHOTO), item('file', { media: { src: sample('data.csv') } })];
    expect((await section([...ALL, item('document', PDF, { id: 'fx-2' })])).evidence).not.toContain('download=');
    const offered = (await section([item('document', PDF), ...media].map((one) => ({ ...one, download: true })))).evidence;
    expect(all(offered, /<a href="[^"]*" download="([^"]*)"/g)).toEqual(['photo-wide.webp', 'document.pdf', 'data.csv']);
  });

  it('does not promise a tab for a file that many browsers download', async () => {
    const { evidence } = await section([item('file', { media: { src: sample('box.step') } })]);
    expect(evidence).toContain('target="_blank"');
    expect(text(evidence)).toContain('Open file Title of file');
    expect(text(evidence)).not.toContain(UI.evidence.newTab);
  });

  it('offers no download for a video on another site', async () => {
    const embed = { media: { kind: 'embed', src: 'https://youtu.be/abcdefghijk' } };
    const { evidence } = await section([item('video', embed, { download: true })]);
    expect(evidence).toContain('ev-credit');
    expect(evidence).not.toContain(UI.viewers.download);
  });

  it("names each viewer by its item, and prints the item's caption, else the picture's own, else the title", async () => {
    const own = { media: { ...PHOTO.media, caption: 'Words of the picture' } };
    const { evidence } = await section([
      item('image', PHOTO, { id: 'fx-1', title: 'First' }),
      item('image', own, { id: 'fx-2', title: 'Second' }),
      item('image', own, { id: 'fx-3', title: 'Third', caption: 'Words of the item' }),
    ]);
    expect(all(evidence, /role="group" aria-label="([^"]*)"/g)).toEqual(['First', 'Second', 'Third']);
    expect(all(evidence, /ar-mv__text">([^<]*)</g)).toEqual(['First', 'Words of the picture', 'Words of the item']);
  });

  it('leaves out what a visitor cannot open, and the whole section when nothing is left', async () => {
    const nothing = [
      item('document', { media: { kind: 'document', src: '' } }, { id: 'fx-a', title: 'Unseen file' }),
      item('link', { url: '/projects/no-such-page' }, { id: 'fx-b', title: 'Unseen page' }),
      item('repo', { url: ' ' }, { id: 'fx-c', title: 'Unseen repository' }),
    ];
    const some = await section([...nothing, item('document', PDF)]);
    expect(all(some.evidence, /<h4[^>]*>([^<]*)<\/h4>/g)).toEqual(['Title of document']);
    expect(some.html).not.toMatch(/Unseen|no-such-page/);
    const none = await section(nothing);
    expect(none.evidence).toBe('');
    expect(none.html).not.toMatch(/Unseen|id="evidence/);
    expect((await section([])).evidence).toBe('');
  });

  it("never links this site's own repository", async () => {
    vi.stubEnv('GITHUB_REPO', 'Owner/Name');
    const { html } = await section([item('repo', { url: 'https://github.com/Owner/Name' })]);
    expect(html).not.toContain('github.com/Owner/Name');
  });

  it('is on a lab entry as on a project', async () => {
    const lab = labPage('test-lab', { evidence: [item('document', PDF, { credit: 'team-coursework' })] });
    const html = await (await render(undefined, [lab])).page('test-lab');
    expect(html).toContain('class="ev"');
    expect(html).toContain('ev-credit">Team coursework<');
  });
});

describe('an honors entry with evidence', () => {
  const picture = (alt: string, caption = '') => ({ kind: 'image', src: sample('photo-wide.webp'), alt, caption });
  /** The control's words on the first honors entry with these pictures, or null without a control. */
  async function control(evidence: Json[] | undefined) {
    const html = await (
      await render((site) => {
        site.honors = [{ title: 'A test honor', year: '2026', note: '', ...(evidence ? { evidence } : {}) }];
      })
    ).about();
    const button = /<button[^>]*st-hon__view[^>]*>([\s\S]*?)<\/button>/.exec(html)?.[1];
    return button === undefined ? null : text(button);
  }

  it('shows "View certificate" for a picture its own words call a certificate, and names the honor', async () => {
    expect(await control([picture('Certificate of completion')])).toBe('View certificate : A test honor');
    expect(await control([picture('A scan', 'The certificate')])).toBe('View certificate : A test honor');
    expect(await control([picture('One certificate'), picture('Another certificate')])).toBe('View certificates : A test honor');
  });

  it('offers no download of a certificate', async () => {
    const site = await render((content) => {
      content.honors = [{ title: 'A test honor', year: '2026', note: '', evidence: [picture('A certificate')] }];
    });
    // The lightbox shows a download link for any picture that carries an address for one.
    expect(await site.about()).not.toMatch(/downloadHref\\?":\\?"[^"\\]/);
    const { withoutDownload } = await import('../lib/evidence');
    const { resolveMedia } = await import('../lib/media-server');
    expect(withoutDownload(resolveMedia(picture('A certificate') as never)!).file.downloadHref).toBe('');
  });

  it('does not call another picture a certificate', async () => {
    expect(await control([picture('A certificate'), picture('The logo of the organizer')])).toBe('View certificate : A test honor');
    expect(await control([picture('The logo of a conference')])).toBe('View picture : A test honor');
    expect(await control([{ kind: 'video', src: sample('clip.mp4') }])).toBe('View evidence : A test honor');
  });

  it('shows no control without a file', async () => {
    expect(await control(undefined)).toBeNull();
    expect(await control([])).toBeNull();
    expect(await control([{ kind: 'image', src: '', alt: 'A certificate' }])).toBeNull();
  });
});
