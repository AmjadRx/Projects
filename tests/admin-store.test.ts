import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isContentPath, projectFileOf, serializeContent, SITE_FILE, slugOfProjectFile, type ContentResponse } from '../lib/admin/contract';
import { blockTrail, candidatePaths, fieldId, locate, SITE_KEY_TAB } from '../lib/admin/locate';
import { createAdminStore, isDirty, pathOfEntry } from '../components/admin/state/store';

const ROOT = path.resolve(__dirname, '..');

function seedContent(): ContentResponse {
  const read = (file: string) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  const projectFiles = fs.readdirSync(path.join(ROOT, 'content/projects')).map((name) => `content/projects/${name}`);
  return {
    ok: true,
    source: 'disk',
    ref: null,
    head: null,
    liveHead: null,
    draftExists: false,
    draftAhead: 0,
    liveBranch: null,
    draftBranch: null,
    site: { file: SITE_FILE, data: read(SITE_FILE) },
    projects: projectFiles.map((file) => ({ file, data: read(file) })),
    findings: [],
    preview: null,
  };
}

describe('content paths', () => {
  it('allow only the site file and project files', () => {
    expect(isContentPath('content/site.json')).toBe(true);
    expect(isContentPath('content/projects/raven.json')).toBe(true);
    for (const bad of [
      'content/../.env',
      '../content/site.json',
      'content/projects/../site.json',
      'content/projects/Raven.json',
      'content/projects/raven.json.bak',
      'public/media/raven/a.json',
      'content/other.json',
      '/content/site.json',
      'content/projects/-x.json',
      'content\\projects\\raven.json',
    ]) {
      expect(isContentPath(bad), bad).toBe(false);
    }
    expect(slugOfProjectFile(projectFileOf('fsae-bronco-racing'))).toBe('fsae-bronco-racing');
  });

  it('serialize every seed file to its stored bytes', () => {
    const content = seedContent();
    for (const { file, data } of [content.site, ...content.projects]) {
      expect(serializeContent(data), file).toBe(fs.readFileSync(path.join(ROOT, file), 'utf8'));
    }
  });
});

describe('locate', () => {
  it('walks from a field to its parents', () => {
    expect(candidatePaths('blocks[3].items[1].alt')).toEqual(['blocks[3].items[1].alt', 'blocks[3].items[1]', 'blocks[3].items', 'blocks[3]', 'blocks']);
    expect(candidatePaths('personal.gpaLabel + personal.gpa (as printed)')).toEqual(['personal.gpaLabel', 'personal']);
    expect(candidatePaths('stats[2] (as printed)')).toEqual(['stats[2]', 'stats']);
    expect(candidatePaths('(path)')).toEqual([]);
  });

  it('finds the tab, the project, and the blocks to open', () => {
    expect(locate(SITE_FILE, 'now[1].href')?.tab).toBe('personal');
    expect(locate(SITE_FILE, 'log[0].title')?.tab).toBe('personal');
    expect(locate(SITE_FILE, 'seo.title')?.tab).toBe('settings');
    expect(locate(SITE_FILE, 'education[0].school')?.tab).toBe('honorsEdu');
    const project = locate('content/projects/raven.json', 'blocks[2].left[0].md');
    expect(project).toMatchObject({ tab: 'projects', slug: 'raven' });
    expect(blockTrail('blocks[2].left[0].md')).toEqual([{ index: 2 }, { index: 0, column: 'left' }]);
    expect(project?.ids[0]).toBe(fieldId('content/projects/raven.json', 'blocks[2].left[0].md'));
  });

  it('finds the course and the evidence of a page, and the evidence of an honor, by the row that holds them when the field is not drawn', () => {
    const file = 'content/projects/lab-test-1l.json';
    for (const [at, ...parents] of [
      ['course.code', 'course'],
      ['evidence[2].credit', 'evidence[2]', 'evidence'],
      ['evidence[0].media.alt', 'evidence[0].media', 'evidence[0]', 'evidence'],
    ]) {
      expect(locate(file, at), at).toEqual({ tab: 'projects', slug: 'lab-test-1l', ids: [at, ...parents].map((p) => fieldId(file, p)), blocks: [] });
    }
    const honor = ['honors[3].evidence[0].alt', 'honors[3].evidence[0]', 'honors[3].evidence', 'honors[3]', 'honors'];
    expect(locate(SITE_FILE, honor[0])).toEqual({ tab: 'honorsEdu', ids: honor.map((p) => fieldId(SITE_FILE, p)), blocks: [] });
  });

  it('knows the tab of every key of content/site.json, so no finding falls back to Settings', () => {
    const keys = Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, SITE_FILE), 'utf8')) as object);
    expect(keys.filter((key) => !Object.hasOwn(SITE_KEY_TAB, key))).toEqual([]);
  });

  it('makes ids that are safe in a selector', () => {
    expect(fieldId(SITE_FILE, 'stats[2].proof')).toMatch(/^f-[A-Za-z0-9_-]+$/);
  });
});

describe('the admin store', () => {
  it('loads clean, gets dirty on an edit, and is clean again after undo', () => {
    const store = createAdminStore();
    store.load(seedContent());
    const s = () => store.getState();
    expect(isDirty(s().doc, s().info)).toBe(false);
    store.editSite((site) => ({ ...site, personal: { ...site.personal, location: 'Elsewhere' } }));
    expect(store.changes().writes.map((w) => w.path)).toEqual([SITE_FILE]);
    store.undo();
    expect(isDirty(s().doc, s().info)).toBe(false);
    store.redo();
    expect(isDirty(s().doc, s().info)).toBe(true);
  });

  it('coalesces typing in one field into one undo step', () => {
    let t = 0;
    const store = createAdminStore(() => t);
    store.load(seedContent());
    for (const text of ['A', 'Ab', 'Abc']) {
      t += 100;
      store.editSite((site) => ({ ...site, personal: { ...site.personal, tagline: text } }), { coalesce: 'tagline' });
    }
    expect(store.getState().past.length).toBe(1);
    t += 5000;
    store.editSite((site) => ({ ...site, personal: { ...site.personal, tagline: 'Abcd' } }), { coalesce: 'tagline' });
    expect(store.getState().past.length).toBe(2);
  });

  it('reports a renamed project as a write and a delete, and records exactly what was sent', () => {
    const store = createAdminStore();
    store.load(seedContent());
    const raven = store.getState().doc!.projects.find((p) => p.data.slug === 'raven')!;
    store.editProject(raven.key, (p) => ({ ...p, slug: 'raven-2' }));
    const sent = store.changes();
    expect(sent.writes.map((w) => w.path)).toEqual(['content/projects/raven-2.json']);
    expect(sent.deletes).toEqual(['content/projects/raven.json']);
    // Typing continues while the save is in flight.
    store.editProject(raven.key, (p) => ({ ...p, title: 'Raven, renamed' }));
    store.saved(sent, { head: null, commit: null, warnings: [], preview: null, message: 'Saved' });
    const after = store.changes();
    expect(after.deletes).toEqual([]);
    expect(after.writes.map((w) => w.path)).toEqual(['content/projects/raven-2.json']);
  });

  it('moves projects and renumbers only the ones whose order changes', () => {
    const store = createAdminStore();
    store.load(seedContent());
    const before = store.getState().doc!.projects.map((p) => p.data.slug);
    store.moveProject(0, 1);
    const after = store.getState().doc!.projects;
    expect(after.map((p) => p.data.slug)).toEqual([before[1], before[0], ...before.slice(2)]);
    expect(store.changes().writes.length).toBe(2);
  });

  it('keep the numbers that are there: the lab pages count from 101, and no edit elsewhere rewrites them', () => {
    const store = createAdminStore();
    store.load(seedContent());
    const orders = () => store.getState().doc!.projects.map((p) => p.data.order);
    const files = () => store.changes().writes.map(({ path }) => path);
    const first = orders();
    expect(first.at(-1)).toBeGreaterThan(first.length);

    // At the end: only the new page is written.
    const { data } = store.getState().doc!.projects[0];
    const last = store.addProject({ ...data, slug: 'new-page' });
    expect(orders()).toEqual([...first, first.at(-1)! + 1]);
    expect(files()).toEqual(['content/projects/new-page.json']);
    store.removeProject(last);
    expect(files()).toEqual([]);

    // In front: those behind it move up, as far as the next gap.
    const key = store.addProject({ ...data, slug: 'new-page' }, 0);
    const gap = first.findIndex((order, i) => order !== i + 1);
    expect(orders()).toEqual([1, ...first.slice(0, gap).map((order) => order + 1), ...first.slice(gap)]);
    // Taking one away changes no other.
    store.undo();
    store.removeProject(store.getState().doc!.projects[2].key);
    expect(orders()).toEqual(first.toSpliced(2, 1));
    expect(key).not.toBe(last);
  });

  it('come out of the stored files, so what is taken back leaves none of them changed', () => {
    const store = createAdminStore();
    store.load(seedContent());
    const list = () => store.getState().doc!.projects;
    const files = () => store.changes().writes.map(({ path }) => path);
    const labs = list().filter(({ data }) => data.order > 100).map(pathOfEntry);
    expect(labs.length).toBeGreaterThan(0);

    // A copy pushes the pages after it on, and takes that with it when it goes, alone or with what refers to it.
    const { data } = list()[0];
    const copy = store.addProject({ ...data, slug: 'a-copy' }, 1);
    expect(files().length).toBeGreaterThan(2);
    store.removeProject(copy);
    expect(files()).toEqual([]);
    const again = store.addProject({ ...data, slug: 'a-copy' }, 1);
    store.edit((doc) => ({ ...doc, projects: doc.projects.filter(({ key }) => key !== again) }));
    expect(files()).toEqual([]);

    // A page that goes there and back.
    store.moveProject(0, 4);
    store.moveProject(4, 1);
    store.moveProject(1, 0);
    expect(files()).toEqual([]);

    // A new page starts after the last lab. Moved among the projects, it leaves the labs alone.
    store.addProject({ ...data, slug: 'new-page', order: list().length + 1 });
    store.moveProject(list().length - 1, 2);
    expect(files()).toContain('content/projects/new-page.json');
    expect(files().filter((path) => labs.includes(path))).toEqual([]);
    expect(list().map((entry) => entry.data.order)).toEqual(list().map((entry) => entry.data.order).toSorted((a, b) => a - b));
  });

  it('number a page that is reverted by its place, and a page that comes back by its own number', () => {
    const store = createAdminStore();
    const content = seedContent();
    store.load(content);
    const [one, two, three] = store.getState().doc!.projects;
    store.moveProject(0, 1);
    store.revertFile(pathOfEntry(two), two.data);
    expect(store.getState().doc!.projects.slice(0, 3).map((p) => [p.data.slug, p.data.order])).toEqual([
      [two.data.slug, 1],
      [one.data.slug, 2],
      [three.data.slug, 3],
    ]);
    store.moveProject(0, 1);
    store.removeProject(three.key);
    store.revertFile(pathOfEntry(three), three.data);
    expect(store.changes().writes).toEqual([]);
  });
});
