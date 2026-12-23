// @vitest-environment jsdom
/**
 * The page editor as the admin draws it, with the additions of ARCHITECTURE_R4.md section 8: every
 * value of a page has its control where lib/admin/locate.ts sends the owner, a change of kind brings
 * or drops the course in one step, evidence keeps what a new kind has a use for, and each row of
 * "Needs a photo" leads to the field its picture goes in. The logic alone is tested in
 * tests/admin-projects.test.ts, and uploads in tests/admin-media-targets.test.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { projectFileOf, SITE_FILE, type ContentResponse } from '../lib/admin/contract';
import { fieldId, locate } from '../lib/admin/locate';
import { formatPath } from '../lib/lint';
import { photosNeeded } from '../lib/photosNeeded';
import { COURSE_DOMAINS, ProjectSchema } from '../lib/schema';
import type { EvidenceItem, Project, Site } from '../lib/types';
import { ProjectsPanel } from '../components/admin/projects';
import { useRevealHandler } from '../components/admin/shell/reveal';
import { useAdminRoute } from '../components/admin/shell/route';
import { AdminProvider, FileScope } from '../components/admin/state/hooks';
import { createAdminStore, textOf, type AdminStore } from '../components/admin/state/store';
import { SiteTabPanel } from '../components/admin/tabs';
import { ConfirmProvider } from '../components/admin/ui/Confirm';
import { pathWithin, setIn } from '../components/admin/ui/paths';

const ROOT = path.resolve(__dirname, '..');
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  if (typeof Element.prototype.scrollIntoView !== 'function') Element.prototype.scrollIntoView = () => undefined;
});

// The panels ask the media and status routes; each gets a plain "not found".
beforeEach(() => vi.stubGlobal('fetch', async () => ({ status: 404, text: async () => '', headers: { get: () => null } })));

const SLUG = 'lab-test-1l';
const FILE = projectFileOf(SLUG);

const EVIDENCE: EvidenceItem[] = [
  { id: 'ev-9001', kind: 'image', media: { kind: 'image', src: '/media/test/a.webp', alt: 'A test picture' }, title: 'A picture', credit: 'own' },
  { id: 'ev-9002', kind: 'document', media: { kind: 'document', src: '/media/test/a.pdf', poster: '/media/test/a-poster.webp' }, title: 'A report', caption: 'A caption', credit: 'team-coursework', date: '2024-10-02', download: true },
  { id: 'ev-9003', kind: 'model', media: { kind: 'model', src: '/media/test/a.glb' }, title: 'A model', credit: 'team' },
  { id: 'ev-9004', kind: 'video', media: { kind: 'video', src: '/media/test/a.mp4', captions: '/media/test/a.vtt' }, title: 'A clip', credit: 'own' },
  { id: 'ev-9005', kind: 'video', media: { kind: 'embed', src: 'https://youtu.be/abcdefghijk' }, title: 'A linked clip', credit: 'own' },
  { id: 'ev-9006', kind: 'file', media: { src: '/media/test/a.zip' }, title: 'An archive', credit: 'own', download: false },
  { id: 'ev-9007', kind: 'repo', url: 'https://github.com/owner/name', title: 'A repository', credit: 'own' },
  { id: 'ev-9008', kind: 'link', url: '/projects/raven', title: 'A page', credit: 'issued' },
];

/** A lab page with a value in every field of the schema. */
function fullPage(change: Partial<Project> = {}): Project {
  const page: Project = {
    ...read('content/projects/raven.json'),
    slug: SLUG,
    order: 99,
    kind: 'lab',
    course: { code: 'TEST 1L', title: 'A test course', term: 'Fall 2024', tools: ['Bench supply', 'Function generator'] },
    title: 'A test lab',
    domain: COURSE_DOMAINS[0],
    links: [{ label: 'A link', url: '/projects/raven' }],
    evidence: EVIDENCE,
    ...change,
  };
  return ProjectSchema.parse(page);
}

function load(page: Project | null, site: Site = read(SITE_FILE)): AdminStore {
  const files = fs.readdirSync(path.join(ROOT, 'content/projects')).map((name) => `content/projects/${name}`);
  const content: ContentResponse = {
    ok: true,
    source: 'disk',
    ref: null,
    head: null,
    liveHead: null,
    draftExists: false,
    draftAhead: 0,
    liveBranch: null,
    draftBranch: null,
    site: { file: SITE_FILE, data: site },
    projects: [...files.map((file) => ({ file, data: read(file) })), ...(page ? [{ file: projectFileOf(page.slug), data: page }] : [])],
    findings: [],
    preview: null,
  };
  const store = createAdminStore();
  store.load(content);
  return store;
}

/** The tab the hash names, and the reveal handler, as the shell puts them together. */
function Panels() {
  const { tab, go } = useAdminRoute();
  useRevealHandler(go);
  return tab === 'projects' ? h(ProjectsPanel) : h(FileScope, { file: SITE_FILE, children: h(SiteTabPanel, { key: tab, tab }) });
}

const tick = (ms = 30) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function until(condition: () => boolean, what: string, ms = 4000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > ms) throw new Error(`Timed out waiting for ${what}`);
    await tick(10);
  }
}

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
  window.location.hash = '';
  vi.unstubAllGlobals();
});

async function mount(store: AdminStore, hash: string): Promise<HTMLElement> {
  window.location.hash = hash;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  root.render(h(AdminProvider, { store, children: h(ConfirmProvider, { children: h(Panels) }) }));
  cleanup = () => {
    root.unmount();
    container.remove();
  };
  await until(() => container.querySelector('h1') !== null, 'the panel');
  return container;
}

const openPage = (store: AdminStore, slug = SLUG) => mount(store, `#tab=projects&project=${slug}`);

function pageOf(store: AdminStore, slug = SLUG): Project {
  const entry = store.getState().doc?.projects.find((e) => e.data.slug === slug);
  if (!entry) throw new Error(`No page ${slug}`);
  return entry.data;
}

function field<T extends HTMLElement = HTMLInputElement>(at: string, file = FILE): T {
  const found = document.getElementById(fieldId(file, at));
  if (!found) throw new Error(`No control for ${at}`);
  return found as unknown as T;
}

function button(root: ParentNode, label: string): HTMLButtonElement {
  const found = [...root.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label,
  );
  if (!found) throw new Error(`No button "${label}"`);
  return found;
}

/** Picks an option, as the owner does (and as each press of an arrow key on a closed select does). */
async function pick(at: string, value: string): Promise<void> {
  const select = field<HTMLSelectElement>(at);
  if (![...select.options].some((option) => option.value === value && !option.disabled)) throw new Error(`${at} does not offer ${value}`);
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  await tick();
}

/** Puts text in a text box, as typing does. */
async function type(at: string, text: string): Promise<void> {
  const box = field(at);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, text);
  box.dispatchEvent(new Event('input', { bubbles: true }));
  await tick();
}

const titleOf = (at: string) => field<HTMLElement>(at).querySelector<HTMLButtonElement>('[data-tool="title"]')!;

async function openRow(at: string): Promise<void> {
  if (titleOf(at).getAttribute('aria-expanded') === 'false') titleOf(at).click();
  await tick();
}

async function closeRow(at: string): Promise<void> {
  if (titleOf(at).getAttribute('aria-expanded') === 'true') titleOf(at).click();
  await tick();
}

/** Opens every closed row, the rows inside them included. */
async function openEverything(container: HTMLElement): Promise<void> {
  const closed = () => [...container.querySelectorAll<HTMLButtonElement>('[data-tool="title"][aria-expanded="false"]')];
  for (let i = 0; i < 4 && closed().length > 0; i += 1) {
    closed().forEach((title) => title.click());
    await tick(60);
  }
}

const offered = (at: string) => [...field<HTMLSelectElement>(at).options].filter((option) => !option.disabled).map((option) => option.textContent);

/** What the select shows, a value that is not among its options included. */
const shown = (at: string) => {
  const select = field<HTMLSelectElement>(at);
  return select.options[select.selectedIndex]?.textContent;
};

/** The message under a field. */
const messageOf = (at: string) => {
  const described = field(at).getAttribute('aria-describedby') ?? '';
  return described.split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
};

/**
 * The field path of each control a value needs: its own path, or, for what lies inside a media
 * reference, the reference's, since the media field edits it whole.
 */
function controlPaths(value: unknown, at: PropertyKey[] = []): string[] {
  if (Array.isArray(value)) return value.flatMap((item, i) => controlPaths(item, [...at, i]));
  if (value === null || typeof value !== 'object' || 'src' in value) return [formatPath(at)];
  return Object.entries(value).flatMap(([key, item]) => controlPaths(item, [...at, key]));
}

describe('the page editor as drawn', () => {
  it('has a control for every value of a page, and a place for every key of the schema', async () => {
    const page = fullPage();
    const store = load(page);
    await openEverything(await openPage(store));

    // The order is the page's place in the project list. A block's id and type are set when it is
    // made, and a file in the evidence is edited by its address.
    const wanted = controlPaths(page).filter((at) => at !== 'order' && !/^blocks\[\d+\]\.(?:id|type)$/.test(at));
    const missing = wanted.filter((at) => !document.getElementById(fieldId(FILE, at)) && !document.getElementById(fieldId(FILE, `${at}.src`)));
    expect(missing).toEqual([]);
    expect(wanted.filter((at) => at.startsWith('evidence')).length).toBeGreaterThan(40);

    // The page has a value under every key of the schema, so no key went unlooked at.
    const keys = Object.keys(ProjectSchema.shape).filter((key) => key !== 'order');
    expect(keys.filter((key) => !wanted.some((at) => pathWithin(at, key)))).toEqual([]);
    // Drawing every control edits nothing.
    expect(store.changes()).toEqual({ writes: [], deletes: [] });
  });

  it('opens a closed item and lands on its field from a finding, evidence and course fields included', async () => {
    const store = load(fullPage());
    await openPage(store);
    for (const at of ['evidence[1].credit', 'evidence[6].url', 'evidence[5].media.src', 'evidence[3].media.captions', 'evidence[7].id', 'course.term', 'course.tools[1]', 'kind', 'domain']) {
      expect(locate(FILE, at)).toMatchObject({ tab: 'projects', slug: SLUG });
      store.reveal(FILE, at);
      await until(() => document.activeElement?.id === fieldId(FILE, at), at);
    }
    // A path with no control of its own lands on what holds it: the item's file, or its row.
    store.reveal(FILE, 'evidence[0].media.kind');
    await until(() => document.activeElement?.id === fieldId(FILE, 'evidence[0].media'), 'the file of the item');
    store.reveal(FILE, 'evidence[6].media');
    await until(() => document.activeElement?.id === fieldId(FILE, 'evidence[6]'), 'the row of the item');
  });
});

describe('the kind of a page in the editor', () => {
  it('shows the course for a lab or coursework only, and drops it with the kind in one undo step', async () => {
    const store = load(fullPage());
    const container = await openPage(store);
    expect(offered('kind')).toEqual(['Project', 'Lab', 'Coursework', 'Competition']);
    expect(field('course.code').value).toBe('TEST 1L');
    expect(container.textContent).toContain('A lab or coursework page does not show the maturity scale.');

    await pick('kind', 'project');
    expect(Object.hasOwn(pageOf(store), 'kind')).toBe(false);
    expect(Object.hasOwn(pageOf(store), 'course')).toBe(false);
    expect(document.getElementById(fieldId(FILE, 'course.code'))).toBeNull();
    expect(container.textContent).not.toContain('does not show the maturity scale');
    expect(store.getState().past).toHaveLength(1);
    store.undo();
    await tick();
    expect(pageOf(store).course?.code).toBe('TEST 1L');
    expect(field('course.code').value).toBe('TEST 1L');
  });

  it('loses nothing to the kinds the arrow keys pass on the way', async () => {
    const store = load(fullPage());
    await openPage(store);
    const before = pageOf(store);
    for (const kind of ['project', 'lab', 'coursework', 'competition', 'coursework']) await pick('kind', kind);
    expect(pageOf(store)).toEqual({ ...before, kind: 'coursework' });
    await pick('kind', 'lab');
    expect(pageOf(store)).toBe(before);
    expect(store.changes().writes).toEqual([]);

    // Another edit in between ends the run: the course is gone with the kind, and a new one is empty.
    await pick('kind', 'project');
    store.editProject(FILE, (p) => ({ ...p, subtitle: 'Changed' }));
    await tick();
    await pick('kind', 'lab');
    expect(pageOf(store)).toMatchObject({ subtitle: 'Changed', course: { code: '', title: '', term: '' } });
    expect(messageOf('course.code')).toContain('A course code is required.');
  });

  it('gives the course back after the page was closed and opened again in between', async () => {
    const store = load(fullPage());
    const container = await openPage(store);
    await pick('kind', 'project');
    [...container.querySelectorAll('a')].find((link) => link.textContent === 'All projects')!.click();
    await until(() => document.getElementById(fieldId(FILE, 'kind')) === null, 'the project list');
    window.location.hash = `#tab=projects&project=${SLUG}`;
    await until(() => document.getElementById(fieldId(FILE, 'kind')) !== null, 'the page');
    await pick('kind', 'lab');
    expect(field('course.code').value).toBe('TEST 1L');
    expect(store.changes().writes).toEqual([]);
  });

  it('offers the groups of /labs as the domain of a lab, and keeps one that is no group in sight until the owner picks', async () => {
    const plant = 'smart-plant-care';
    const file = projectFileOf(plant);
    const store = load(null);
    await openPage(store, plant);
    const domain = pageOf(store, plant).domain;
    const control = () => document.getElementById(fieldId(file, 'domain')) as HTMLInputElement & HTMLSelectElement;
    expect(control().tagName).toBe('INPUT');

    const kind = document.getElementById(fieldId(file, 'kind')) as HTMLSelectElement;
    kind.value = 'lab';
    kind.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    expect(control().tagName).toBe('SELECT');
    expect([...control().options].filter((option) => !option.disabled).map((option) => option.value)).toEqual([...COURSE_DOMAINS]);
    expect(control().options[control().selectedIndex].textContent).toContain(domain);
    expect(control().getAttribute('aria-invalid')).toBe('true');
    expect(pageOf(store, plant).domain).toBe(domain);

    control().value = COURSE_DOMAINS[3];
    control().dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    expect(pageOf(store, plant).domain).toBe(COURSE_DOMAINS[3]);
    expect(control().getAttribute('aria-invalid')).toBeNull();
  });

  it('says so about a course left on another kind of page, and removes it', async () => {
    const store = load(null);
    store.editProject(projectFileOf('raven'), (p) => ({ ...p, course: { code: 'TEST 1L', title: 'A test course', term: 'Fall 2024' } }));
    const container = await openPage(store, 'raven');
    const section = document.getElementById(fieldId(projectFileOf('raven'), 'course'));
    expect(section?.textContent).toContain('TEST 1L: A test course');
    button(container, 'Remove the course').click();
    await tick();
    expect(document.getElementById(fieldId(projectFileOf('raven'), 'course'))).toBeNull();
    expect(store.changes().writes).toEqual([]);
    // The button went with the section, so the focus goes to the field the notice was about.
    expect(document.activeElement?.id).toBe(fieldId(projectFileOf('raven'), 'kind'));
  });
});

describe('the Evidence editor', () => {
  it('adds an item the owner has to credit, and on a lab page offers no own or team work for a report', async () => {
    const store = load(fullPage({ evidence: undefined }));
    const container = await openPage(store);
    button(container, 'Add evidence').click();
    await tick();
    expect(pageOf(store).evidence).toMatchObject([{ id: 'evidence-1', kind: 'image', title: '' }]);
    expect(shown('evidence[0].credit')).toBe('Choose one');
    expect(messageOf('evidence[0].credit')).toContain('Choose who did the work');
    expect(offered('evidence[0].credit')).toEqual(['Own work', 'Team work', 'Issued', 'Coursework', 'Team coursework']);

    await pick('evidence[0].credit', 'own');
    expect(messageOf('evidence[0].credit')).not.toContain('Choose');
    // The credit stays in sight when the kind no longer takes it, and is not changed for the owner.
    await pick('evidence[0].kind', 'document');
    expect(offered('evidence[0].credit')).toEqual(['Issued', 'Coursework', 'Team coursework']);
    expect(shown('evidence[0].credit')).toContain('own');
    expect(field('evidence[0].credit').getAttribute('aria-invalid')).toBe('true');
    expect(pageOf(store).evidence?.[0].credit).toBe('own');
    await pick('evidence[0].credit', 'coursework');
    expect(field('evidence[0].credit').getAttribute('aria-invalid')).toBeNull();

    button(container, 'Remove Evidence 1 (Document)').click();
    await tick();
    button(document, 'Remove').click();
    await tick();
    // The last item takes the key with it, so the file reads as if it never had one.
    expect(store.changes().writes).toEqual([]);
  });

  it('shows a download switch where there is a file to download, and nowhere else', async () => {
    await openPage(load(fullPage()));
    const drawn: string[] = [];
    for (let i = 0; i < EVIDENCE.length; i += 1) {
      await openRow(`evidence[${i}]`);
      if (document.getElementById(fieldId(FILE, `evidence[${i}].download`))) drawn.push(EVIDENCE[i].title);
    }
    expect(drawn).toEqual(['A picture', 'A report', 'A model', 'A clip', 'An archive']);
    expect(field('evidence[1].download').checked).toBe(true);
    expect(field('evidence[0].download').checked).toBe(false);
  });

  it('keeps the file from a picture to a file whatever the select passes on the way, and asks no second description of a report', async () => {
    const store = load(fullPage());
    await openPage(store);
    await openRow('evidence[0]');
    for (const kind of ['document', 'model', 'video', 'file']) await pick('evidence[0].kind', kind);
    expect(pageOf(store).evidence?.[0]).toEqual({ ...EVIDENCE[0], kind: 'file' });
    expect(field('evidence[0].media.src').value).toBe('/media/test/a.webp');
    await pick('evidence[0].kind', 'image');
    expect(store.changes().writes).toEqual([]);

    await openRow('evidence[1]');
    expect(messageOf('evidence[1].media.alt')).toContain('Optional: the title already says what it is.');
    expect(messageOf('evidence[1].media.alt')).not.toContain('no short description');
    store.editProject(FILE, (p) => setIn(p, 'evidence[0].media.alt', ''));
    await tick();
    expect(messageOf('evidence[0].media.alt')).toContain('This photo has no alt text.');
  });

  it('gives the file back after the item was closed and opened again in between, and drops it once another edit ended the run', async () => {
    const store = load(fullPage());
    await openPage(store);
    await openRow('evidence[0]');
    await pick('evidence[0].kind', 'document');
    await closeRow('evidence[0]');
    await openRow('evidence[0]');
    await pick('evidence[0].kind', 'image');
    expect(store.changes().writes).toEqual([]);

    await pick('evidence[0].kind', 'document');
    await type('evidence[0].title', 'Another title');
    await pick('evidence[0].kind', 'image');
    expect(pageOf(store).evidence?.[0]).toMatchObject({ title: 'Another title', media: { kind: 'image', src: '' } });
  });

  it('shows the words a file brought into a file row, so that one the content check refuses can be put right', async () => {
    const media = { kind: 'image' as const, src: '/media/test/a.webp', alt: 'A test picture', caption: 'A caption of its own' };
    const store = load(fullPage({ evidence: [{ ...EVIDENCE[0], media } as EvidenceItem, EVIDENCE[5]] }));
    await openPage(store);
    await openRow('evidence[0]');
    await pick('evidence[0].kind', 'file');
    for (const [at, words] of [['evidence[0].media.alt', media.alt], ['evidence[0].media.caption', media.caption]]) {
      store.reveal(FILE, at);
      await until(() => document.activeElement?.id === fieldId(FILE, at), at);
      expect(field(at).value).toBe(words);
      // An emptied box stays under the cursor.
      await type(at, '');
      expect(document.activeElement).toBe(field(at));
    }
    expect(pageOf(store).evidence?.[0]).toMatchObject({ kind: 'file', media: { src: media.src, alt: '', caption: '' } });

    await openRow('evidence[1]');
    expect(document.getElementById(fieldId(FILE, 'evidence[1].media.src'))).not.toBeNull();
    for (const word of ['alt', 'caption']) expect(document.getElementById(fieldId(FILE, `evidence[1].media.${word}`)), word).toBeNull();
  });

  it("puts a file row's reference back when what was typed in its address is taken out again", async () => {
    const report = { kind: 'document' as const, src: '/media/test/a.pdf', alt: 'A test report', poster: '/media/test/a-poster.webp', store: 'repo' as const };
    const store = load(fullPage({ evidence: [{ id: 'ev-9001', kind: 'file', media: report, title: 'A report', credit: 'issued' }] }));
    await openPage(store);
    await openRow('evidence[0]');
    await type('evidence[0].media.src', `${report.src}x`);
    expect(pageOf(store).evidence?.[0]).toMatchObject({ media: { src: `${report.src}x` } });
    await type('evidence[0].media.src', report.src);
    expect(store.changes().writes).toEqual([]);
  });

  it('moves, copies, and gives a new id to an item, and never two items one id', async () => {
    const twin = { ...EVIDENCE[2], title: 'A twin', id: 'ev-9001' } as EvidenceItem;
    const store = load(null);
    store.addProject({ ...fullPage(), evidence: [EVIDENCE[0], twin] });
    const container = await openPage(store);
    await openRow('evidence[1]');
    expect(messageOf('evidence[1].id')).toContain('This item needs an id of its own');
    button(field('evidence[1]'), 'Give it a new id').click();
    await tick();
    expect(pageOf(store).evidence?.map((item) => item.id)).toEqual(['ev-9001', 'evidence-3']);
    expect(messageOf('evidence[1].id')).not.toContain('needs an id');
    expect(document.activeElement).toBe(field('evidence[1].id'));

    button(container, 'Duplicate A picture (Image)').click();
    await tick();
    button(container, 'Move A twin (3D model) up').click();
    await tick();
    expect(pageOf(store).evidence?.map((item) => `${item.id} ${item.title}`)).toEqual(['ev-9001 A picture', 'evidence-3 A twin', 'evidence-4 A picture']);
    expect(ProjectSchema.safeParse(JSON.parse(textOf(pageOf(store)))).success).toBe(true);
  });

  it('leaves the other items open, and the focus where it is, when Undo brings an item back', async () => {
    const store = load(fullPage());
    const container = await openPage(store);
    for (const i of [0, 1, 2]) await openRow(`evidence[${i}]`);
    button(container, 'Remove A report (Document)').click();
    await tick();
    button(document, 'Remove').click();
    await tick(60);
    const focused = document.activeElement;
    expect(focused?.textContent).toBe('A model (3D model)');

    store.undo();
    await tick();
    expect(pageOf(store).evidence).toEqual(EVIDENCE);
    const open = [...field<HTMLElement>('evidence').querySelectorAll('[data-tool="title"][aria-expanded="true"]')].map((title) => title.textContent);
    expect(open).toEqual(['A picture (Image)', 'A model (3D model)']);
    expect(document.activeElement).toBe(focused);
  });
});

describe('"Needs a photo"', () => {
  /** A page with no cover, whatever pictures the live content has by now. */
  const bare = () => fullPage({ cover: { kind: 'image', src: '' } });

  it('lists what the function finds, each row a link to its editor that lands on the field', async () => {
    const site = read(SITE_FILE) as Site;
    delete site.honors[0].evidence;
    delete site.experience[0].logo;
    site.honors[1].evidence = [{ kind: 'image', src: '/media/site/a.webp', alt: 'A test certificate' }];
    const store = load(bare(), site);
    const doc = store.getState().doc!;
    const rows = photosNeeded({ site: doc.site, projects: doc.projects.map((entry) => entry.data) });
    const container = await mount(store, '#tab=settings');
    const list = () => [...container.querySelectorAll<HTMLAnchorElement>('ul[aria-label="Needs a photo"] a')];
    expect([...container.querySelectorAll('h2')].map((el) => el.textContent)).toContain('Needs a photo');
    expect(list()).toHaveLength(rows.length);
    list().forEach((link, i) => {
      expect(link.textContent).toContain(rows[i].name);
      expect(link.textContent).toContain(rows[i].picture);
    });
    expect(list().some((link) => link.textContent?.includes(site.honors[1].title))).toBe(false);
    expect(new Set(list().map((link) => link.getAttribute('href')))).toEqual(
      new Set([...rows.filter((row) => row.type === 'page').map((row) => `#tab=projects&project=${row.key.slice('page:'.length)}`), '#tab=honorsEdu', '#tab=experience']),
    );

    for (const name of ['A test lab', site.honors[0].title, site.experience[0].company]) {
      const row = rows.find((candidate) => candidate.name.includes(name))!;
      window.location.hash = '#tab=settings';
      await until(() => list().length > 0, 'the list');
      list()
        .find((link) => link.textContent?.includes(name))!
        .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
      await until(() => document.activeElement?.id === fieldId(row.file, row.path), `${row.file} ${row.path}`);
    }
  });

  it('drops a row once the picture is there', async () => {
    const store = load(bare());
    const container = await mount(store, '#tab=settings');
    const listed = () => [...container.querySelectorAll('ul[aria-label="Needs a photo"] a')].some((link) => link.textContent?.includes('A test lab'));
    expect(listed()).toBe(true);
    store.editProject(FILE, (p) => setIn(p, 'cover.src', '/media/test/a.webp'));
    await until(() => !listed(), 'the row to leave');
  });
});
