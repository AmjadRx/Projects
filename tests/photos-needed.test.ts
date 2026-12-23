/**
 * What still needs a picture (ARCHITECTURE_R4.md section 6): the list of lib/photosNeeded.ts, which the
 * admin shows under "Needs a photo", and scripts/photos-needed.mjs, which writes docs/PHOTOS_NEEDED.md
 * from it. The script runs over a copy of content/ in a temporary folder, never over the repository.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import rulesFile from '../content-rules.public.json';
import { projectFileOf, SITE_FILE } from '../lib/admin/contract';
import { readContentDir } from '../lib/content';
import { compileRules, lintMarkdown } from '../lib/lint';
import { FITTING_PICTURES, photosNeeded, pictureForPage } from '../lib/photosNeeded';
import { COURSE_DOMAINS, isCoursePage, PAGE_KINDS } from '../lib/schema';
import type { MediaRef, Project, Site } from '../lib/types';

const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'photos-needed.mjs');

const live = (): { site: Site; projects: Project[] } => {
  const raw = structuredClone(readContentDir());
  return { site: raw.site.data as Site, projects: raw.projects.map((p) => p.data as Project) };
};

const NONE: MediaRef = { kind: 'image', src: ' ' };
const PICTURE: MediaRef = { kind: 'image', src: '/media/test/a.webp' };

/** A small content of its own: only what the list reads. */
function content(change: { projects?: object[]; honors?: object[]; experience?: object[] } = {}): { site: Site; projects: Project[] } {
  return {
    site: { honors: change.honors ?? [], experience: change.experience ?? [] } as unknown as Site,
    projects: (change.projects ?? []) as Project[],
  };
}
const page = (slug: string, change: object = {}) => ({ slug, visible: true, title: `Page ${slug}`, domain: '', cover: NONE, ...change });
const honor = (title: string, year: string, evidence?: MediaRef[]) => ({ title, year, note: '', ...(evidence ? { evidence } : {}) });
const role = (title: string, company: string, logo?: MediaRef) => ({ role: title, company, dates: '', location: '', bullets: [], ...(logo ? { logo } : {}) });

describe('photosNeeded', () => {
  it('finds, in the live content, exactly the visible pages, honors, and roles without a picture', () => {
    const { site, projects } = live();
    projects[0] = { ...projects[0], visible: false, cover: NONE };
    const filled = (ref?: { src: string }) => (ref?.src ?? '').trim() !== '';
    const rows = photosNeeded({ site, projects });
    expect(rows.map((row) => `${row.file} ${row.path}`)).toEqual([
      ...projects.filter((p) => p.visible && !filled(p.cover)).map((p) => `${projectFileOf(p.slug)} cover`),
      ...site.honors.flatMap((h, i) => ((h.evidence ?? []).some(filled) ? [] : [`${SITE_FILE} honors[${i}].evidence`])),
      ...site.experience.flatMap((e, i) => (filled(e.logo) ? [] : [`${SITE_FILE} experience[${i}].logo`])),
    ]);
    expect(rows.some((row) => row.file.includes(projects[0].slug))).toBe(false);
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
  });

  it('takes any cover with a file, and evidence once one of its items has one', () => {
    const video: MediaRef = { kind: 'video', src: '/media/test/a.mp4' };
    const rows = photosNeeded(
      content({
        projects: [page('a', { cover: video }), page('b'), page('c', { cover: PICTURE })],
        honors: [honor('First', '2024', [NONE, PICTURE]), honor('Second', '2024', [NONE]), honor('Third', '2024', [])],
        experience: [role('Intern', 'Acme', PICTURE), role('Intern', 'Beta', NONE)],
      }),
    );
    expect(rows.map((row) => row.name)).toEqual(['Page b', 'Second', 'Third', 'Intern, Beta']);
    expect(rows.map((row) => row.type)).toEqual(['page', 'honor', 'honor', 'experience']);
  });

  it('keeps each key when the lists are reordered, and when another entry gets its picture', () => {
    const honors = [honor("Dean's List", '2024'), honor("Dean's List", '2025'), honor("Dean's List", '2025'), honor('A prize', '')];
    const roles = [role('Lead', 'Acme'), role('Specialist', 'Acme')];
    const keys = (h: object[], e: object[]) => photosNeeded(content({ projects: [page('a')], honors: h, experience: e })).map((row) => row.key);
    const all = keys(honors, roles);
    expect(new Set(all).size).toBe(all.length);
    expect([...keys([honors[3], honors[0], honors[1], honors[2]], [roles[1], roles[0]])].sort()).toEqual([...all].sort());
    // The first of two entries with the same words has its picture now: the second keeps its key.
    expect(keys([honors[0], { ...honors[1], evidence: [PICTURE] }, honors[2], honors[3]], roles)).toEqual(all.filter((key) => key !== all[2]));
  });

  it('chooses the picture from the kind and the domain, one of four for a page', () => {
    const four = [FITTING_PICTURES.photo, FITTING_PICTURES.render, FITTING_PICTURES.schematic, FITTING_PICTURES.scope];
    const chosen = (kind: Project['kind']) => Object.fromEntries(COURSE_DOMAINS.map((domain) => [domain, pictureForPage({ kind, domain })]));
    expect(chosen('lab')).toEqual({
      'Circuits and electronics': 'a scope capture',
      'Embedded and digital systems': 'a schematic view',
      'Controls and instrumentation': 'a scope capture',
      'Mechanics, thermal, and fluids': 'a photo of the hardware',
      'Design and CAD': 'a render',
      'Programming and numerical methods': 'a schematic view',
      'Physics and chemistry': 'a photo of the hardware',
      Communication: 'a photo of the hardware',
    });
    expect(chosen('coursework')).toEqual(chosen('lab'));
    // A project or a competition entry is the thing itself, so its measurements are not its cover.
    for (const kind of PAGE_KINDS) {
      expect(pictureForPage({ kind, domain: 'Embedded firmware' }), kind).toBe(isCoursePage({ kind }) ? FITTING_PICTURES.scope : FITTING_PICTURES.photo);
      for (const domain of [...COURSE_DOMAINS, 'Digital design', 'PCB design', '']) expect(four).toContain(pictureForPage({ kind, domain }));
    }
    expect(pictureForPage({ domain: 'Digital design' })).toBe(FITTING_PICTURES.schematic);
    const rows = photosNeeded(content({ honors: [honor('A', '')], experience: [role('B', 'C')] }));
    expect(rows.map((row) => row.picture)).toEqual([FITTING_PICTURES.certificate, FITTING_PICTURES.logo]);
  });

  it('reads the working copy of the admin, which may hold a file that does not pass the schema', () => {
    const broken = { site: {} as Site, projects: [{ slug: 'x', visible: true, title: '' }] as unknown as Project[] };
    expect(photosNeeded(broken)).toMatchObject([{ key: 'page:x', name: 'x', picture: FITTING_PICTURES.photo }]);
    // The site leaves out an honor without a title, and a role with neither a role nor a company.
    const nameless = photosNeeded(content({ honors: [{}, honor(' ', '2024'), honor('Named', '')], experience: [{}, role(' ', ''), role('', 'Acme'), role('Lead', '')] }));
    expect(nameless.map((row) => [row.name, row.path])).toEqual([
      ['Named', 'honors[2].evidence'],
      ['Acme', 'experience[2].logo'],
      ['Lead', 'experience[3].logo'],
    ]);
  });
});

describe('npm run photos:needed', () => {
  const made: string[] = [];
  afterEach(() => {
    for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  /** A repository with a copy of the live content, changed by `change`. */
  function repository(change: (site: Site, projects: Record<string, Project>) => void = () => undefined): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'photos-needed-'));
    made.push(root);
    const { site, projects } = live();
    const bySlug = Object.fromEntries(projects.map((p) => [p.slug, p]));
    change(site, bySlug);
    fs.mkdirSync(path.join(root, 'content/projects'), { recursive: true });
    fs.writeFileSync(path.join(root, SITE_FILE), JSON.stringify(site));
    for (const project of Object.values(bySlug)) fs.writeFileSync(path.join(root, projectFileOf(project.slug)), JSON.stringify(project));
    return root;
  }
  const run = (root: string) => spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', SCRIPT, '--root', root], { encoding: 'utf8' });
  const outputOf = (root: string) => path.join(root, 'docs/PHOTOS_NEEDED.md');

  it('writes every row and no hidden page, passes the content rules, carries no date, and changes nothing the second time', () => {
    const hidden = { title: 'A hidden test page', slug: 'hidden-test-page' };
    const root = repository((site, projects) => {
      projects[hidden.slug] = { ...projects.raven, ...hidden, visible: false, cover: NONE };
      site.honors.push({ title: 'An honor | with a bar', year: '2024', note: '' });
    });
    const first = run(root);
    expect(first.stderr).toBe('');
    expect(first.status).toBe(0);
    expect(first.stdout).toContain('written');
    const text = fs.readFileSync(outputOf(root), 'utf8');

    const raw = readContentDir(path.join(root, 'content'));
    const projects = raw.projects.map((p) => p.data as Project).sort((a, b) => a.order - b.order);
    const rows = photosNeeded({ site: raw.site.data as Site, projects });
    const table = text.split('\n').filter((line) => /^\| (?!page|honor|role)/.test(line));
    expect(table).toEqual(rows.map((row) => `| ${row.name.replace('|', '\\|')} | \`${row.file}\`, \`${row.path}\` | ${row.picture} |`));
    expect(text).toContain('| An honor \\| with a bar |');
    expect(text).not.toContain(hidden.title);
    expect(text).not.toContain(hidden.slug);
    expect(text.endsWith('\n') && !text.includes('\r')).toBe(true);

    const date = new Date().toISOString().slice(0, 10);
    expect(text).not.toContain(date);
    expect(text.replaceAll(/`[^`]*`/g, '')).not.toMatch(/generated|updated/i);
    const rules = compileRules(rulesFile);
    expect(lintMarkdown('docs/PHOTOS_NEEDED.md', text, { rules, blocklist: [] })).toEqual([]);

    const before = fs.statSync(outputOf(root)).mtimeMs;
    const second = run(root);
    expect(second.stdout).toContain('up to date');
    expect(fs.readFileSync(outputOf(root), 'utf8')).toBe(text);
    expect(fs.statSync(outputOf(root)).mtimeMs).toBe(before);
  });

  it('says "None." under a heading with no rows', () => {
    const root = repository((site, projects) => {
      for (const project of Object.values(projects)) project.cover = PICTURE;
      site.honors = [];
      for (const entry of site.experience) entry.logo = PICTURE;
    });
    expect(run(root).stdout).toContain('0 entries need a picture');
    expect(fs.readFileSync(outputOf(root), 'utf8').match(/^None\.$/gm)).toHaveLength(3);
  });

  it('writes nothing when the content does not pass the schema, and names the field', () => {
    const root = repository((_site, projects) => {
      projects.raven.title = '';
    });
    const result = run(root);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('content/projects/raven.json  title');
    expect(fs.existsSync(outputOf(root))).toBe(false);
  });
});
