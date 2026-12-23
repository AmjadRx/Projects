/**
 * The evidence importer (scripts/evidence-import.mjs; ARCHITECTURE_R4.md sections 2, 5, and 9), run
 * for real on temporary folders: a made-up repository, and an evidence folder with files made in
 * tests/evidence-files.ts. The names, the path, and the program inside those files are invented.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import sharp, { type Sharp } from 'sharp';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import * as admin from '../lib/admin/convert/util';
import { looksLikeDrawing as adminLooksLikeDrawing } from '../lib/admin/convert/webp';
import { ProjectSchema, SiteSchema } from '../lib/schema';
import { formatReport, importEvidence, type ImportReport } from '../scripts/evidence-import.mjs';
import * as picture from '../scripts/evidence-picture.mjs';
import { isDocument, wordsOfDocument } from '../scripts/evidence-words.mjs';
import {
  AUTHOR,
  CAMERA,
  drawing,
  EXIF,
  FOLDER,
  glb,
  hybridPdf,
  illustrated,
  INFO,
  lab,
  packedPdf,
  page,
  pdf,
  PDF_TEXT,
  phonePhoto,
  phoneVideo,
  photo,
  photoPixels,
  PROGRAM,
  report as pdfReport,
  revisedPdf,
  sheetParts,
  site,
  TRACES,
  unzip,
  WORD_TEXT,
  wordParts,
  XMP,
  zipOf,
  type Json,
  type PdfObjects,
} from './evidence-files';

/** Every test converts real files, which takes a slow computer more than the usual five seconds. */
vi.setConfig({ testTimeout: 60_000 });

const REPOSITORY = path.resolve(__dirname, '..');
const DASH = String.fromCharCode(0x2014);

const made: string[] = [];
afterAll(() => made.forEach((folder) => fs.rmSync(folder, { recursive: true, force: true })));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function temporary(): string {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'evidence-import-'));
  made.push(folder);
  return folder;
}

const write = (root: string, file: string, content: string | Buffer) => {
  const full = path.join(root, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
};

/** Every file below a folder, by its path. */
function tree(root: string): Record<string, string> {
  const files = (fs.readdirSync(root, { recursive: true }) as string[]).filter((name) => fs.statSync(path.join(root, name)).isFile());
  return Object.fromEntries(files.sort().map((name) => [name.replaceAll('\\', '/'), fs.readFileSync(path.join(root, name)).toString('base64')]));
}

/** A repository and an evidence folder. The admin writes content with no line end after it. */
class Setup {
  readonly root = temporary();
  readonly evidence = temporary();
  items: Json[] = [];

  constructor(pages: Json[] = [page('test-page'), lab('test-lab')], siteFile: Json = site(), eol = '\n') {
    for (const [name, data] of [['site', siteFile], ...pages.map((each) => [`projects/${each.slug}`, each] as const)] as [string, Json][]) {
      write(this.root, `content/${name}.json`, JSON.stringify(data, null, 2).replaceAll('\n', eol));
    }
  }

  /** Adds an item with its file. What `change` leaves out is a released picture for the page's gallery. */
  add(name: string | null, bytes: string | Buffer | null, change: Json = {}): this {
    if (name !== null && bytes !== null) write(this.evidence, `files/${name}`, bytes);
    const item: Json = {
      id: `ev-${String(this.items.length + 1).padStart(4, '0')}`,
      ...(name === null ? {} : { file: `files/${name}` }),
      kind: 'image',
      target: { type: 'project', slug: 'test-page' },
      use: 'gallery',
      release: 'yes',
      ...change,
    };
    this.items.push(item);
    return this;
  }

  run(options: { privateRepository?: boolean; env?: Record<string, string> } = {}): Promise<ImportReport> {
    write(this.evidence, 'manifest.json', JSON.stringify({ manifestVersion: 1, items: this.items }));
    return importEvidence({ evidence: this.evidence, root: this.root, env: {}, ...options });
  }

  read(name: string): Json {
    return JSON.parse(fs.readFileSync(path.join(this.root, `content/${name}.json`), 'utf8'));
  }
  /** Changes a content file as the admin does. */
  edit(change: (data: Json) => void, name = 'projects/test-page'): void {
    const data = this.read(name);
    change(data);
    write(this.root, `content/${name}.json`, JSON.stringify(data, null, 2));
  }
  get page(): Json {
    return this.read('projects/test-page');
  }
  get gallery(): Json[] {
    return this.page.blocks.find(({ type }: Json) => type === 'gallery')?.items ?? [];
  }
  media(src: string): Buffer {
    return fs.readFileSync(path.join(this.root, 'public', src));
  }
}

const document = { kind: 'document', use: 'evidence', title: 'A test report', credit: 'own' };
/** The start of a drawing as Windows stores it, and what it holds. */
const windowsDrawing = (...records: Buffer[]) => Buffer.concat([Buffer.from('01000000', 'hex'), Buffer.alloc(64), ...records]);
const RECORDS = 'content/evidence-imports.json';
const reasons = (report: ImportReport) => Object.fromEntries([...report.skipped, ...report.waiting].map(({ id, reason }) => [id, reason]));
const changed = (report: ImportReport) => Object.fromEntries(report.changed.map(({ id, reason }) => [id, reason]));
const ids = (list: { id: string }[]) => list.map(({ id }) => id);

/** Imports one document as evidence and gives back what was stored, or the reason it was not. */
async function importDocument(bytes: Buffer, name = 'report.pdf', change: Json = document) {
  const setup = new Setup().add(name, bytes, change);
  const report = await setup.run();
  const [placed] = report.imported;
  return { report, reason: reasons(report)['ev-0001'], removed: placed?.removed ?? [], stored: placed ? setup.media(placed.src!) : null };
}

/** A PDF as pdf.js reads it. */
async function readPdf(bytes: Buffer) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true, verbosity: 0 });
  const doc = await task.promise;
  const { info, metadata } = await doc.getMetadata();
  const text: string[] = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const { items } = await (await doc.getPage(n)).getTextContent();
    text.push(items.map((item) => ('str' in item ? item.str : '')).join(''));
  }
  await task.destroy();
  const own = ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer', 'CreationDate', 'ModDate', 'Custom'];
  return { text, info: own.filter((key) => key in info), hasXmp: metadata !== null };
}

const expectClean = (bytes: Buffer) => {
  for (const trace of TRACES) expect(bytes.includes(trace), trace).toBe(false);
};

// ---------------------------------------------------------------------------------------------

describe('what is released', () => {
  it('skips an unreleased item without looking at its file', async () => {
    const setup = new Setup();
    for (const release of ['no', 'Yes', '', true, undefined]) setup.add(`${String(release)}.png`, await drawing(), { release });
    const before = tree(setup.root);
    const read = vi.spyOn(fs, 'readFileSync');
    const looked = [vi.spyOn(fs, 'statSync'), vi.spyOn(fs.realpathSync, 'native')];
    const report = await setup.run();
    const touched = [read, ...looked].flatMap((spy) => spy.mock.calls.map(([file]) => String(file)));
    expect(touched.filter((file) => file.includes('files'))).toEqual([]);
    vi.restoreAllMocks();
    expect(Object.values(reasons(report))).toEqual(Array(5).fill('It is not released.'));
    expect(tree(setup.root)).toEqual(before);
  });

  it('takes an item that was on hold once it is released, and leaves the note on it out', async () => {
    const note = 'hold: the owner decides about page 3';
    const setup = new Setup().add('a.txt', 'Words', { ...document, kind: 'file', release: 'hold', note }).add('b.png', await drawing());
    const held = await setup.run();
    expect(reasons(held)).toEqual({ 'ev-0001': 'It is not released.' });
    setup.items[0].release = 'yes';
    const released = await setup.run();
    expect(ids(released.imported)).toEqual(['ev-0001']);
    expect(ids(released.unchanged)).toEqual(['ev-0002']);
    const written = Object.values(tree(setup.root)).map((bytes) => Buffer.from(bytes, 'base64').toString());
    for (const text of [...written, formatReport(held), formatReport(released)]) expect(text).not.toContain('the owner decides');
    // The note may stay, change, or go: it is not one of the item's words.
    delete setup.items[0].note;
    expect(ids((await setup.run()).unchanged)).toEqual(['ev-0001', 'ev-0002']);
  });

  it('imports an item for the site only when it is told that the repository is private', async () => {
    const setup = new Setup().add('a.png', await drawing(), { siteOnly: true }).add('b.png', await drawing(), { siteOnly: false });
    const open = await setup.run();
    expect(ids(open.imported)).toEqual(['ev-0002']);
    expect(reasons(open)['ev-0001']).toContain('private repository only');
    expect(formatReport(open)).toContain('taken to be public');
    expect(setup.gallery).toHaveLength(1);

    const closed = await setup.run({ privateRepository: true });
    expect(ids(closed.imported)).toEqual(['ev-0001']);
    expect(formatReport(closed)).toContain('taken to be private');
  });

  it('says what the site still has of an item that is no longer released, until all of it is gone', async () => {
    const setup = new Setup().add('a.txt', 'Words', { ...document, kind: 'file' }).add('b.png', await drawing()).add('c.png', await drawing(), { release: 'no' });
    await setup.run();
    setup.items.forEach((item) => (item.release = 'no'));
    const left = (...places: string[]) => `It is not released. The site still has it from an earlier import (${places.join(', ')}): take it off in the admin.`;
    const both = [left('test-page', '/media/test-page/a.txt'), left('test-page', '/media/test-page/b.webp'), 'It is not released.'];
    expect(Object.values(reasons(await setup.run()))).toEqual(both);

    // Off the page, its file is still served.
    setup.edit((data) => delete data.evidence);
    const report = await setup.run();
    expect(reasons(report)['ev-0001']).toBe(left('/media/test-page/a.txt'));
    expect(report.unused).toEqual(['/media/test-page/a.txt']);
    fs.rmSync(path.join(setup.root, 'public/media/test-page/a.txt'));
    expect(reasons(await setup.run())['ev-0001']).toBe('It is not released.');
    // With nothing left of it, it can come back.
    setup.items[0].release = 'yes';
    expect(ids((await setup.run()).imported)).toEqual(['ev-0001']);
  });

  it('says so for an item that is not in the manifest any more', async () => {
    const setup = new Setup().add('a.txt', 'Words', { ...document, kind: 'file' }).add('b.png', await drawing());
    await setup.run();
    const [first] = setup.items.splice(0, 1);
    const report = await setup.run();
    expect(report.dropped).toEqual([{ id: first.id, reason: 'The site still has it (test-page, /media/test-page/a.txt): take it off in the admin.' }]);
    expect(formatReport(report)).toContain('Not in the manifest any more (1):');
    setup.edit((data) => delete data.evidence);
    fs.rmSync(path.join(setup.root, 'public/media/test-page/a.txt'));
    expect((await setup.run()).dropped).toEqual([]);
    expect(Object.keys(JSON.parse(fs.readFileSync(path.join(setup.root, RECORDS), 'utf8')))).toEqual(['ev-0002']);
  });

  it('says so for a file that the owner uploaded in the admin', async () => {
    const setup = new Setup().add('clip.mp4', Buffer.from('Not read'), { kind: 'video', release: 'no' });
    const src = 'https://abc.public.blob.vercel-storage.com/media/test-page/clip-0123456789ab.mp4';
    setup.edit((data) => data.blocks.push({ id: 'tp-b', type: 'gallery', items: [{ kind: 'video', src, store: 'blob' }] }));
    expect(reasons(await setup.run())['ev-0001']).toMatch(/It is not released\. The site has a file with its name \(test-page\)/);
  });

  it('says so for an item of a private repository too, and for a file that a run left before it could finish', async () => {
    const setup = new Setup().add('a.pdf', pdf(pdfReport()), { ...document, siteOnly: true }).add('b.pdf', pdf(pdfReport()), { ...document, release: 'no' });
    await setup.run({ privateRepository: true });
    write(setup.root, 'public/media/test-page/b.pdf', pdf(pdfReport()));
    const told = reasons(await setup.run());
    expect(told['ev-0001']).toMatch(/public\. The site still has it .*\(test-page, \/media\/test-page\/a\.pdf\): take it off/);
    // Nothing records that file, so it may be anybody's.
    expect(told['ev-0002']).toMatch(/The site has a file with its name \(\/media\/test-page\/b\.pdf\): if an earlier import left it/);
  });

  it('stops at a field it does not know, so a slip in a name cannot release anything', async () => {
    const setup = new Setup().add('a.png', await drawing(), { siteonly: true }).add('b.png', await drawing(), { siteOnly: 'yes' });
    const report = await setup.run();
    expect(report.imported).toEqual([]);
    expect(reasons(report)['ev-0001']).toContain('siteonly');
  });
});

describe('an import that is repeated', () => {
  async function everyPlace(eol = '\n'): Promise<Setup> {
    const setup = new Setup([page('test-page'), page('other-page', { order: 2 }), lab('test-lab')], site(), eol);
    return setup
      .add('cover.jpg', await phonePhoto(), { use: 'cover', alt: 'A test photo', caption: 'A photo' })
      .add('one.png', await drawing(), { alt: 'A drawing', caption: 'One' })
      .add('two.png', await drawing(200, 100, true), { alt: 'Another drawing' })
      .add('report.pdf', pdf({ ...pdfReport(), 6: INFO }, '/Info 6 0 R'), { ...document, credit: 'coursework', target: { type: 'lab', slug: 'test-lab' } })
      .add('notes.txt', 'Words\nin lines\n', { ...document, kind: 'file' })
      .add('certificate.png', await drawing(300, 200), { target: { type: 'honor', match: 'A test prize' }, use: 'evidence', alt: 'A certificate' })
      .add('hero.jpg', await phonePhoto(200, 120), { target: { type: 'site' }, use: 'hero', alt: 'A hero' })
      .add(null, null, { kind: 'link', url: 'https://example.com/results', use: 'evidence', title: 'The results', credit: 'team' });
  }

  it.each([
    ['LF', '\n'],
    ['CRLF', '\r\n'],
  ])('changes nothing the second time, in a checkout with %s line ends', async (_name, eol) => {
    const setup = await everyPlace(eol);
    const start = tree(setup.root);
    const first = await setup.run();
    expect([first.skipped, first.waiting]).toEqual([[], []]);
    expect(first.imported).toHaveLength(8);

    // The page no item names is not written, whatever its line ends are.
    const after = tree(setup.root);
    expect(after['content/projects/other-page.json']).toBe(start['content/projects/other-page.json']);
    // A page that changed is in the admin's own form.
    const text = fs.readFileSync(path.join(setup.root, 'content/projects/test-page.json'), 'utf8');
    expect(text).toBe(JSON.stringify(JSON.parse(text), null, 2));

    const second = await setup.run();
    expect(ids(second.unchanged)).toEqual(ids(first.imported));
    expect(tree(setup.root)).toEqual(after);
  });

  it('keeps a file as it is when a checkout has only changed its line ends', async () => {
    const setup = await everyPlace();
    await setup.run();
    for (const name of ['content/projects/test-page.json', 'content/site.json', 'public/media/test-page/notes.txt']) {
      write(setup.root, name, fs.readFileSync(path.join(setup.root, name), 'utf8').replaceAll('\n', '\r\n'));
    }
    const before = tree(setup.root);
    const report = await setup.run();
    expect([report.imported, report.updated]).toEqual([[], []]);
    expect(tree(setup.root)).toEqual(before);
  });

  it('writes valid content, with keys in order and none without a value', async () => {
    const setup = await everyPlace();
    await setup.run();
    expect(ProjectSchema.parse(setup.page)).toEqual(setup.page);
    expect(SiteSchema.safeParse(setup.read('site')).success).toBe(true);
    expect(setup.page.cover).toEqual({ kind: 'image', src: '/media/test-page/cover.webp', alt: 'A test photo', caption: 'A photo' });
    expect(Object.keys(setup.page)).toEqual([...Object.keys(page('test-page')), 'evidence']);
    expect(setup.page.blocks.at(-1)).toEqual({
      id: 'tp-b',
      type: 'gallery',
      items: [
        { kind: 'image', src: '/media/test-page/one.webp', alt: 'A drawing', caption: 'One' },
        { kind: 'image', src: '/media/test-page/two.webp', alt: 'Another drawing' },
      ],
    });
    expect(setup.page.evidence).toEqual([
      { id: 'ev-0005', kind: 'file', media: { src: '/media/test-page/notes.txt' }, title: 'A test report', credit: 'own' },
      { id: 'ev-0008', kind: 'link', url: 'https://example.com/results', title: 'The results', credit: 'team' },
    ]);
    const [evidence] = setup.read('projects/test-lab').evidence;
    expect(JSON.stringify(evidence)).toBe(
      '{"id":"ev-0004","kind":"document","media":{"kind":"document","src":"/media/test-lab/report.pdf"},"title":"A test report","credit":"coursework"}',
    );
    const { honors, settings } = setup.read('site');
    expect(honors[0].evidence).toEqual([{ kind: 'image', src: '/media/site/certificate.webp', alt: 'A certificate' }]);
    expect(honors[1]).not.toHaveProperty('evidence');
    expect(settings).toEqual({ ...site().settings, heroMedia: { kind: 'image', src: '/media/site/hero.webp', alt: 'A hero' } });
  });

  it('updates one field in place, and names it', async () => {
    const setup = await everyPlace();
    await setup.run();
    const before = tree(setup.root);
    setup.items[1].caption = 'One, again';
    Object.assign(setup.items[4], { download: true, date: '2025-03-04' });
    const report = await setup.run();
    expect(report.updated.map(({ id, changes }) => [id, changes])).toEqual([
      ['ev-0002', ['caption']],
      ['ev-0005', ['date', 'download']],
    ]);
    expect(report.unchanged).toHaveLength(6);
    expect(setup.gallery.map(({ caption }) => caption)).toEqual(['One, again', undefined]);
    expect(Object.keys(setup.page.evidence[0])).toEqual(['id', 'kind', 'media', 'title', 'credit', 'date', 'download']);
    const after = tree(setup.root);
    expect(Object.keys(after).filter((name) => after[name] !== before[name])).toEqual([RECORDS, 'content/projects/test-page.json']);

    setup.items[4].download = false;
    await setup.run();
    expect(setup.page.evidence[0]).not.toHaveProperty('download');
  });

  it('updates one file in place', async () => {
    const setup = await everyPlace();
    await setup.run();
    const before = tree(setup.root);
    write(setup.evidence, 'files/cover.jpg', await photo(320, 200, 1).jpeg().toBuffer());
    const report = await setup.run();
    expect(report.updated.map(({ id, changes }) => [id, changes])).toEqual([['ev-0001', ['the file']]]);
    const after = tree(setup.root);
    expect(Object.keys(after).filter((name) => after[name] !== before[name])).toEqual([RECORDS, 'public/media/test-page/cover.webp']);
  });

  it('keeps what the owner added in the admin', async () => {
    const setup = await everyPlace();
    await setup.run();
    const edited = setup.page;
    edited.cover.focal = { x: 0.5, y: 0.8 };
    edited.evidence[0].caption = 'The words of the owner';
    edited.blocks.at(-1).items.push({ kind: 'image', src: '/media/test-page/own.webp', alt: 'A picture of the owner' });
    write(setup.root, 'content/projects/test-page.json', JSON.stringify(edited, null, 2));
    expect((await setup.run()).updated).toEqual([]);
    expect(setup.page).toEqual(edited);

    setup.items[0].alt = 'A new description';
    await setup.run();
    expect(setup.page.cover).toEqual({ ...edited.cover, alt: 'A new description' });
    expect(Object.keys(setup.page.cover)).toEqual(['kind', 'src', 'alt', 'caption', 'focal']);
  });

  it('finds a picture the owner moved, and never adds it again', async () => {
    const setup = await everyPlace();
    await setup.run();
    const edited = setup.page;
    const [moved] = edited.blocks.at(-1).items.splice(0, 1);
    edited.blocks.unshift({ id: 'tp-c', type: 'twoCol', left: [{ id: 'tp-d', type: 'image', media: moved }], right: [] });
    write(setup.root, 'content/projects/test-page.json', JSON.stringify(edited, null, 2));
    expect((await setup.run()).imported).toEqual([]);
    expect(setup.page).toEqual(edited);
  });

  it('is mended by the next run when a run stops half way, and no file is left that no page names', async () => {
    const setup = await everyPlace();
    const { writeFileSync } = fs;
    let files = 0;
    const stop = vi.spyOn(fs, 'writeFileSync').mockImplementation((file, data) => {
      if (String(file).includes('media') && ++files === 3) throw new Error('Stopped.');
      writeFileSync(file, data);
    });
    await expect(setup.run()).rejects.toThrow('Stopped.');
    stop.mockRestore();
    const media = Object.keys(tree(setup.root)).filter((name) => name.startsWith('public/')).map((name) => name.slice('public'.length));
    expect(media).toHaveLength(2);
    const content = JSON.stringify([setup.page, setup.read('projects/test-lab'), setup.read('site')]);
    expect(media.filter((src) => !content.includes(src))).toEqual([]);
    // The last of them was cut.
    write(setup.root, `public${media[1]}`, setup.media(media[1]).subarray(0, 90));

    const report = await setup.run();
    expect([report.skipped, report.changed]).toEqual([[], []]);
    const undisturbed = await everyPlace();
    await undisturbed.run();
    expect(tree(setup.root)).toEqual(tree(undisturbed.root));
  });
});

describe('what the owner changed on the site since the last import', () => {
  const own = (name: string, alt = 'The words of the owner') => ({ kind: 'image', src: `/media/test-page/${name}`, alt, focal: { x: 0.2, y: 0.3 }, store: 'repo' });

  it('stays when he chose another cover, hero, or file, and his files are never listed to delete', async () => {
    const setup = new Setup()
      .add('cover.png', await drawing(), { use: 'cover', alt: 'A cover' })
      .add('hero.png', await drawing(), { use: 'hero', target: { type: 'site' }, alt: 'A hero' })
      .add('scan.png', await drawing(), { ...document, kind: 'image', alt: 'A scan' });
    await setup.run();
    for (const name of ['test-page/better.webp', 'test-page/sharper.webp', 'site/film.mp4']) write(setup.root, `public/media/${name}`, name);
    const film = { kind: 'video', src: '/media/site/film.mp4', alt: 'A film' };
    setup.edit((data) => {
      data.cover = own('better.webp');
      data.evidence[0].media = own('sharper.webp');
    });
    setup.edit((data) => (data.settings.heroMedia = film), 'site');
    const before = tree(setup.root);
    const report = await setup.run();
    expect(changed(report)).toEqual({
      'ev-0001': 'The site has another cover, which stays.',
      'ev-0002': 'The site has another hero, which stays.',
      'ev-0003': 'The site has another file for it, which stays.',
    });
    expect(tree(setup.root)).toEqual(before);
    expect(report.unused).toEqual(['/media/test-page/cover.webp', '/media/site/hero.webp', '/media/test-page/scan.webp']);
    expect(formatReport(report)).toContain(`delete its file in the media library and its entry in ${RECORDS}`);

    // New words of the manifest reach the item, and not the description of his own file.
    Object.assign(setup.items[2], { title: 'A better title', alt: 'Another scan' });
    const [line] = (await setup.run()).updated;
    expect([line.changes, line.left]).toEqual([['title'], 'The site has another file for it, which stays.']);
    expect(setup.page.evidence[0]).toEqual({ id: 'ev-0003', kind: 'image', media: own('sharper.webp'), title: 'A better title', credit: 'own' });
  });

  it('stays when he replaced a file under its own name, whatever the evidence folder has now', async () => {
    const setup = new Setup().add('photo.jpg', await photo().jpeg().toBuffer(), { alt: 'A photo' }).add('data.csv', 'a,b\n1,2\nAda,3\n', { ...document, kind: 'file' });
    await setup.run();
    const blurred = await photo(320, 200, 3).blur(8).webp().toBuffer();
    write(setup.root, 'public/media/test-page/photo.webp', blurred);
    write(setup.root, 'public/media/test-page/data.csv', 'a,b\n1,2\n');
    const before = tree(setup.root);
    const stays = 'The site has another file for it, which stays.';
    for (const run of [1, 2]) {
      expect(changed(await setup.run()), `run ${run}`).toEqual({ 'ev-0001': stays, 'ev-0002': stays });
      write(setup.evidence, 'files/photo.jpg', await photo(320, 200, 5).jpeg().toBuffer());
    }
    expect(tree(setup.root)).toEqual(before);
    // Nor is it listed to delete once no page names it.
    setup.edit((data) => {
      data.blocks.pop();
      delete data.evidence;
    });
    expect((await setup.run()).unused).toEqual([]);
  });

  it('stays when he took a picture off, or renamed it', async () => {
    const setup = new Setup()
      .add('a.png', await drawing(), { alt: 'A' })
      .add('b.png', await drawing(200, 100), { alt: 'B' })
      .add('certificate.png', await drawing(), { target: { type: 'honor', match: 'A test prize' }, use: 'evidence' })
      .add('notes.txt', 'Words', { ...document, kind: 'file' });
    await setup.run();
    const folder = path.join(setup.root, 'public/media/test-page');
    fs.renameSync(path.join(folder, 'a.webp'), path.join(folder, 'bench-view.webp'));
    setup.edit((data) => {
      data.blocks.at(-1).items = [{ kind: 'image', src: '/media/test-page/bench-view.webp', alt: 'A' }];
      delete data.evidence;
    });
    setup.edit((data) => delete data.honors[0].evidence, 'site');
    const before = tree(setup.root);
    const report = await setup.run();
    expect(new Set(Object.values(changed(report)))).toEqual(new Set(['It was taken off, moved, or renamed on the site, and is left so.']));
    expect(report.changed).toHaveLength(4);
    expect(tree(setup.root)).toEqual(before);
    expect(report.unused).toEqual(['/media/test-page/b.webp', '/media/site/certificate.webp', '/media/test-page/notes.txt']);

    // Without its entry in the record, an item is new.
    const { 'ev-0002': _entry, ...others } = JSON.parse(fs.readFileSync(path.join(setup.root, RECORDS), 'utf8'));
    write(setup.root, RECORDS, JSON.stringify(others));
    expect(ids((await setup.run()).imported)).toEqual(['ev-0002']);
    expect(setup.gallery.map(({ alt }) => alt)).toEqual(['A', 'B']);
  });

  it('stays when the manifest names the same picture twice', async () => {
    const setup = new Setup().add('a.png', await drawing(), { alt: 'A' }).add('a.png', await drawing(), { alt: 'The same' });
    await setup.run();
    setup.edit((data) => data.blocks.pop());
    const before = tree(setup.root);
    const report = await setup.run();
    expect([Object.keys(changed(report)), reasons(report)]).toEqual([['ev-0001'], { 'ev-0002': 'An earlier item puts the same file there.' }]);
    expect(tree(setup.root)).toEqual(before);
  });

  it('stays when he found better words, until the manifest has new ones', async () => {
    const setup = new Setup().add('a.png', await drawing(), { alt: 'A drawing', caption: 'A caption' }).add('b.txt', 'Words', { ...document, kind: 'file' });
    await setup.run();
    setup.edit((data) => {
      data.blocks.at(-1).items[0].alt = 'A better description';
      data.evidence[0].title = 'A better title';
    });
    const before = tree(setup.root);
    expect(ids((await setup.run()).unchanged)).toEqual(['ev-0001', 'ev-0002']);
    expect(tree(setup.root)).toEqual(before);
    setup.items[0].alt = 'A new description';
    expect(ids((await setup.run()).updated)).toEqual(['ev-0001']);
    expect([setup.gallery[0].alt, setup.page.evidence[0].title]).toEqual(['A new description', 'A better title']);
  });

  it('stays when the manifest corrects another of its words, and a word the manifest takes back goes', async () => {
    const setup = new Setup()
      .add('board.png', await drawing(), { alt: 'A board', caption: 'By Ada' })
      .add('data.txt', 'Words', { ...document, kind: 'file', caption: 'By Ada', date: '2025-03-04', download: true });
    await setup.run();
    setup.edit((data) => {
      Object.assign(data.blocks.find(({ type }: Json) => type === 'gallery').items[0], { alt: 'A better description' });
      Object.assign(data.evidence[0], { title: 'A better title', credit: 'team' });
    });
    setup.items.forEach((item) => (item.caption = 'By the team'));
    const corrected = await setup.run();
    expect(corrected.updated.map(({ id, changes }) => [id, changes])).toEqual([['ev-0001', ['caption']], ['ev-0002', ['caption']]]);
    expect(setup.gallery[0]).toMatchObject({ alt: 'A better description', caption: 'By the team' });
    expect(setup.page.evidence[0]).toMatchObject({ title: 'A better title', credit: 'team', caption: 'By the team' });

    // Taken back in the manifest: a name in a caption must not stay for want of a word to replace it.
    delete setup.items[0].caption;
    Object.assign(setup.items[1], { caption: ' ', date: undefined, download: false });
    const taken = await setup.run();
    expect(taken.updated.map(({ id, changes }) => [id, changes])).toEqual([['ev-0001', ['caption']], ['ev-0002', ['caption', 'date', 'download']]]);
    expect(setup.gallery[0]).not.toHaveProperty('caption');
    expect(Object.keys(setup.page.evidence[0])).toEqual(['id', 'kind', 'media', 'title', 'credit']);
    // His own words are not the manifest's to take back.
    setup.edit((data) => (data.evidence[0].caption = 'His caption'));
    expect((await setup.run()).unchanged).toHaveLength(2);
    expect(setup.page.evidence[0].caption).toBe('His caption');
  });

  it('stays when he renamed the page or the honors entry, and the manifest follows', async () => {
    const honor = { type: 'honor', match: 'A test prize' };
    const setup = new Setup()
      .add('team.png', await photo().png().toBuffer(), { alt: 'The team' })
      .add('bench.png', await drawing(), { alt: 'The bench' })
      .add('report.txt', 'Words', { ...document, kind: 'file' })
      .add('prize.png', await drawing(200, 100), { target: honor, use: 'evidence', alt: 'The prize' });
    await setup.run();
    // He covers a face, takes one picture off, and finds better words. Then he renames both.
    const covered = await photo(320, 200, 3).webp().toBuffer();
    write(setup.root, 'public/media/test-page/team.webp', covered);
    setup.edit((data) => {
      const gallery = data.blocks.find(({ type }: Json) => type === 'gallery');
      gallery.items = [{ ...gallery.items[0], alt: 'Our team' }];
      Object.assign(data, { slug: 'new-page' });
    });
    fs.renameSync(path.join(setup.root, 'content/projects/test-page.json'), path.join(setup.root, 'content/projects/new-page.json'));
    setup.edit((data) => {
      data.honors[0].title = 'The prize of a test';
      data.honors[0].evidence[0].alt = 'His words';
    }, 'site');
    const before = tree(setup.root);
    setup.items.slice(0, 3).forEach((item) => (item.target.slug = 'new-page'));
    honor.match = 'The prize of a test';
    const report = await setup.run();
    expect([ids(report.imported), ids(report.updated), report.skipped]).toEqual([[], [], []]);
    expect(ids(report.changed)).toEqual(['ev-0001', 'ev-0002']);
    const after = tree(setup.root);
    expect({ ...after, [RECORDS]: '' }).toEqual({ ...before, [RECORDS]: '' });
    expect(setup.media('/media/test-page/team.webp').equals(covered)).toBe(true);
    // The record follows, so the next run says the same.
    expect(ids((await setup.run()).changed)).toEqual(['ev-0001', 'ev-0002']);
    expect(tree(setup.root)).toEqual(after);
  });

  it('makes room for a cover once when it is an older one, and never when he chose it in the admin', async () => {
    const older = { kind: 'image', src: '/media/test-page/old.webp', alt: 'An older cover' };
    const setup = new Setup([page('test-page', { cover: older }), page('other-page', { cover: own('old.webp') })])
      .add('cover.png', await drawing(), { use: 'cover', alt: 'A cover' })
      .add('cover.png', await drawing(), { use: 'cover', alt: 'A cover', target: { type: 'project', slug: 'other-page' } });
    write(setup.root, 'public/media/test-page/old.webp', await photo().webp().toBuffer());
    const report = await setup.run();
    expect([ids(report.imported), changed(report)]).toEqual([['ev-0001'], { 'ev-0002': 'The site has another cover, which stays.' }]);
    expect(formatReport(report)).toContain('in place of /media/test-page/old.webp');
    expect([report.unused, setup.read('projects/other-page').cover]).toEqual([[], own('old.webp')]);
    setup.edit((data) => (data.cover = older));
    expect(Object.keys(changed(await setup.run()))).toEqual(['ev-0001', 'ev-0002']);
  });
});

describe('the order of a list', () => {
  it('follows the manifest, for an item that is released later too', async () => {
    const gallery = { id: 'tp-b', type: 'gallery', items: [{ kind: 'image', src: '/media/test-page/own.webp', alt: 'Already there' }] };
    const setup = new Setup([page('test-page', { blocks: [gallery, { id: 'tp-c', type: 'text', md: 'Words.' }] })]);
    for (const name of ['a', 'b', 'c', 'd']) setup.add(`${name}.png`, await drawing(), { release: name === 'b' ? 'no' : 'yes' });
    const names = () => setup.gallery.map(({ src }) => path.basename(src, '.webp'));
    await setup.run();
    expect(names()).toEqual(['own', 'a', 'c', 'd']);
    expect(setup.page.blocks).toHaveLength(2);
    setup.items[1].release = 'yes';
    await setup.run();
    expect(names()).toEqual(['own', 'a', 'b', 'c', 'd']);
  });

  it('holds for evidence, and uses the last gallery of a page', async () => {
    const blocks = [
      { id: 'tp-a', type: 'gallery', items: [] },
      { id: 'tp-b', type: 'twoCol', left: [], right: [{ id: 'tp-c', type: 'gallery', items: [] }] },
    ];
    const setup = new Setup([page('test-page', { blocks })]).add('a.png', await drawing());
    for (const name of ['x', 'y', 'z']) setup.add(`${name}.txt`, name, { ...document, kind: 'file', release: name === 'x' ? 'no' : 'yes' });
    await setup.run();
    expect(setup.page.blocks[0].items).toEqual([]);
    expect(setup.page.blocks[1].right[0].items).toHaveLength(1);
    setup.items[1].release = 'yes';
    await setup.run();
    expect(ids(setup.page.evidence)).toEqual(['ev-0002', 'ev-0003', 'ev-0004']);
  });
});

describe('an item that fails', () => {
  it('is reported by the rule, or by the number of a private term, and never stops the others', async () => {
    const setup = new Setup()
      .add('a.png', await drawing(), { caption: `A caption ${DASH} with a dash` })
      .add('b.png', await drawing(), { alt: 'Seen by zebulon quux at the bench' })
      .add('zebulon-quux.png', await drawing())
      .add('d.png', await drawing(), { caption: 'Fine' })
      .add('e.png', await drawing(), { id: 'Zebulon.Quux', release: 'no' });
    const report = await setup.run({ env: { CONTENT_BLOCKLIST: 'something else| Zebulon Quux ' } });
    expect(reasons(report)).toEqual({
      'ev-0001': 'caption: the content rule DASH refuses it.',
      'ev-0002': 'alt: Matches private term 2 in CONTENT_BLOCKLIST.',
      'ev-0003': 'file: Matches private term 2 in CONTENT_BLOCKLIST.',
      'item 5': 'It is not released.',
    });
    expect(ids(report.imported)).toEqual(['ev-0004']);
    expect(formatReport(report)).not.toMatch(/quux/i);
    expect(fs.readdirSync(path.join(setup.root, 'public/media/test-page'))).toEqual(['d.webp']);
  });

  it('is skipped for a private term in the words of its file', async () => {
    const name = 'Zebulon Quux';
    const objects = pdfReport();
    objects[3] = String(objects[3]).replace('/Contents', `/Annots [6 0 R] /Contents`);
    objects[6] = `<< /Type /Annot /Subtype /Text /Rect [1 1 9 9] /Contents <feff${Buffer.from(name, 'utf16le').swap16().toString('hex')}> >>`;
    // A stamp says its words only in what it draws.
    const stamped: PdfObjects = { ...pdfReport() };
    stamped[3] = String(stamped[3]).replace('/Contents', `/Annots [6 0 R] /Contents`);
    stamped[6] = '<< /Type /Annot /Subtype /Stamp /F 4 /Rect [100 100 300 140] /AP << /N 7 0 R >> >>';
    const font = '/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >>';
    stamped[7] = { dict: `/Type /XObject /Subtype /Form /BBox [0 0 200 40] ${font}`, data: Buffer.from('BT /F1 18 Tf 4 10 Td (Zebulon) Tj 80 0 Td (Quux) Tj ET') };
    const parts = await wordParts();
    const word = (from: string, to: string, part = 'word/document.xml') => zipOf({ ...parts, [part]: String(parts[part]).replace(from, to) });
    const link = `<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/Zebulon%20Quux" TargetMode="External"/>`;
    const setup = new Setup()
      .add('page.pdf', pdf({ ...pdfReport(), 4: { dict: '', data: Buffer.from(`BT /F1 24 Tf 72 700 Td (Zebulon) Tj 0 -30 Td (Quux) Tj ET`) } }), document)
      .add('note.pdf', pdf(objects), document)
      // A name cut in two by a change of style, straight after another paragraph.
      .add('report.docx', await word(WORD_TEXT, 'end</w:t></w:r></w:p><w:p><w:r><w:t>Zebu</w:t></w:r><w:r><w:t>lon Quux'), document)
      .add('data.csv', `a,b\n1,${name}\n`, { ...document, kind: 'file' })
      .add('entity.docx', await word(WORD_TEXT, 'By Zebulon&#160;&#x51;uux'), document)
      .add('picture.docx', await word('name="Picture 1"', `name="The bench of ${name}"`), document)
      .add('link.docx', await word('</Relationships>', `${link}</Relationships>`, 'word/_rels/document.xml.rels'), document)
      .add('sheet.xlsx', await zipOf(sheetParts('<v>1</v>', { 'xl/workbook.xml': String(sheetParts('')['xl/workbook.xml']).replace('Data', name) })), { ...document, kind: 'file' })
      .add('inside.docx', await zipOf({ ...parts, 'word/embeddings/data.xlsx': await zipOf(sheetParts(`<v>${name}</v>`)) }), document)
      .add('drawn.docx', await zipOf({ ...parts, 'word/media/image2.emf': windowsDrawing(Buffer.from(name, 'utf16le')) }), document)
      .add('stamp.pdf', pdf(stamped), document)
      .add('fine.pdf', pdf(pdfReport()), document);
    const report = await setup.run({ env: { CONTENT_BLOCKLIST: name } });
    const why = 'Matches private term 1 in CONTENT_BLOCKLIST.';
    const beside = `Its file, a description, a link, or a name beside its text: ${why}`;
    expect(reasons(report)).toEqual({
      'ev-0001': `Its file, page 1: ${why}`,
      'ev-0002': `Its file, a description, a link, or a bookmark: ${why}`,
      'ev-0003': `Its file, its text: ${why}`,
      'ev-0004': `Its file, its text: ${why}`,
      'ev-0005': `Its file, its text: ${why}`,
      'ev-0006': beside,
      'ev-0007': beside,
      'ev-0008': beside,
      'ev-0009': `Its file, a part beside its text, such as a note or a header: ${why}`,
      'ev-0010': `Its file, a drawing in it: ${why}`,
      'ev-0011': `Its file, page 1: ${why}`,
    });
    expect(ids(report.imported)).toEqual(['ev-0012']);
    expect(fs.readdirSync(path.join(setup.root, 'public/media/test-page'))).toEqual(['fine.pdf']);
  });

  it('is skipped for a rule that the words of its file trip, dashes left out', async () => {
    const said = (words: string): PdfObjects => ({ ...pdfReport(), 4: { dict: '', data: Buffer.from(`BT /F1 24 Tf 72 700 Td (${words}) Tj ET`) } });
    const linked = pdfReport();
    linked[3] = String(linked[3]).replace('/Contents', '/Annots [<< /Type /Annot /Subtype /Link /Rect [1 1 9 9] /A << /S /URI /URI (https://drive.google.com/file/d/1) >> >>] /Contents');
    const setup = new Setup()
      .add('name.pdf', pdf(said('By Amjad Rihawi')), document)
      .add('link.pdf', pdf(linked), document)
      .add('data.txt', `One ${DASH} two`, { ...document, kind: 'file' });
    const report = await setup.run();
    expect(reasons(report)).toEqual({
      'ev-0001': 'Its file, page 1: the content rule NAME-SPELLING refuses it.',
      'ev-0002': 'Its file, a description, a link, or a bookmark: the content rule DRIVE-LINK refuses it.',
    });
    expect(ids(report.imported)).toEqual(['ev-0003']);
  });

  it('is not skipped for what a report may say and the site may not', async () => {
    const said = (words: string) => pdf({ ...pdfReport(), 4: { dict: '', data: Buffer.from(`BT /F1 24 Tf 72 700 Td (${words}) Tj ET`) } });
    const level = Buffer.alloc(300, 0x7b);
    const setup = new Setup()
      .add('stiffness.pdf', said('The elastic modulus was 3.7 GPa, and we measured the thrust'), document)
      .add('listing.pdf', said('void loop\\(\\) { if \\(on\\) { stop\\(\\); }}'), document)
      .add('bitmap.docx', await zipOf({ ...(await wordParts()), 'word/media/image2.bmp': Buffer.concat([Buffer.from('BM'), level]) }), document);
    const report = await setup.run();
    expect(reasons(report)).toEqual({});
    expect(report.imported).toHaveLength(3);
  });

  it('never prints a private term that its id or its entry in the manifest holds', async () => {
    const setup = new Setup()
      .add('a.png', await drawing(), { id: 'zebulon-quux' })
      .add('b.png', await drawing(), { 'Zebulon Quux': 'x' })
      .add('c.png', await drawing(), { siteonly: true });
    const report = await setup.run({ env: { CONTENT_BLOCKLIST: 'Zebulon Quux' } });
    expect(reasons(report)).toEqual({
      'item 1': 'id: Matches private term 1 in CONTENT_BLOCKLIST.',
      'ev-0002': 'What is wrong with it cannot be said without a private term.',
      'ev-0003': 'Its entry in the manifest is not valid: (root): Unrecognized key: "siteonly".',
    });
    expect(formatReport(report)).not.toMatch(/quux/i);
  });

  it('reads the private terms as check:content does: the environment first, then .env.local', async () => {
    const setup = new Setup().add('a.png', await drawing(), { alt: 'Zebulon Quux' });
    write(setup.root, '.env.local', 'OTHER=1\r\nexport CONTENT_BLOCKLIST = "Zebulon Quux|another"\r\n');
    const report = await setup.run();
    expect(report.privateTerms).toBe(2);
    expect(reasons(report)['ev-0001']).toContain('private term 1');
    expect((await setup.run({ env: { CONTENT_BLOCKLIST: '' } })).imported).toHaveLength(1);
    // Where a missing list stops a build, it stops an import.
    await expect(setup.run({ env: { CONTENT_BLOCKLIST: '', CI: 'true' } })).rejects.toThrow('CONTENT_BLOCKLIST');
  });

  it('may not make its page invalid', async () => {
    const report = { file: 'files/report.pdf', ...document, target: { type: 'lab', slug: 'test-lab' } };
    const setup = new Setup()
      .add('report.pdf', pdf(pdfReport()), report)
      .add(null, null, { ...report, title: undefined, credit: 'coursework' })
      .add(null, null, { file: undefined, kind: 'link', use: 'evidence', url: 'https://drive.google.com/file/d/1', title: 'A link', credit: 'own' })
      .add(null, null, { ...report, credit: 'coursework' });
    const result = await setup.run();
    const told = reasons(result);
    expect(told['ev-0001']).toContain('credited as coursework');
    expect(told['ev-0002']).toContain('evidence[0].title');
    expect(told['ev-0003']).toMatch(/DRIVE-LINK/);
    expect(ids(result.imported)).toEqual(['ev-0004']);
  });

  it('is skipped when the manifest moves it to another page and the first one still shows it', async () => {
    const setup = new Setup().add('board.png', await drawing()).add('cover.png', await drawing(200, 100), { use: 'cover' });
    await setup.run();
    setup.items.forEach((item) => (item.target = { type: 'lab', slug: 'test-lab' }));
    const moved = await setup.run();
    expect(Object.values(reasons(moved))).toEqual(Array(2).fill(expect.stringContaining('It is in another place on the site already. Remove it there first.')));
    // Another item that takes its place in the same run sets it free.
    const cover = new Setup().add('old.png', await drawing(), { use: 'cover' }).add('new.png', await drawing(200, 100), { release: 'no', use: 'cover' });
    await cover.run();
    Object.assign(cover.items[0], { target: { type: 'lab', slug: 'test-lab' } });
    cover.items[1].release = 'yes';
    expect(ids((await cover.run()).imported)).toEqual(['ev-0002', 'ev-0001']);
    expect([cover.page.cover.src, cover.read('projects/test-lab').cover.src]).toEqual(['/media/test-page/new.webp', '/media/test-lab/old.webp']);

    // The same between two places of one file, such as two honors entries.
    const prizes = new Setup().add('prize.png', await drawing(), { target: { type: 'honor', match: 'A test prize' }, use: 'evidence' });
    await prizes.run();
    prizes.items[0].target.match = 'Another prize';
    expect(reasons(await prizes.run())['ev-0001']).toContain('It is in another place on the site already.');
    prizes.edit((data) => delete data.honors[0].evidence, 'site');
    expect(ids((await prizes.run()).imported)).toEqual(['ev-0001']);

    // Once the first page has let go of them, they go where the manifest says.
    setup.edit((data) => {
      data.blocks = data.blocks.filter(({ type }: Json) => type !== 'gallery');
      data.cover = { kind: 'image', src: '', alt: '' };
    });
    expect(ids((await setup.run()).imported)).toEqual(['ev-0001', 'ev-0002']);
    expect(setup.read('projects/test-lab').cover.src).toBe('/media/test-lab/cover.webp');
  });

  it('is skipped when its page, its honors entry, or its place does not exist', async () => {
    const target = (type: string, rest: Json) => ({ target: { type, ...rest } });
    const twice = { title: 'Twice', year: '', note: '' };
    const setup = new Setup([page('test-page'), page('broken-page', { cover: undefined })], site({ honors: [twice, twice] }))
      .add('a.png', await drawing(), target('project', { slug: 'no-such-page' }))
      .add('b.png', await drawing(), target('project', { slug: '../site' }))
      .add('c.png', await drawing(), { ...target('honor', { match: 'No such prize' }), use: 'evidence' })
      .add('d.png', await drawing(), { ...target('honor', { match: 'Twice' }), use: 'evidence' })
      .add('e.png', await drawing(), target('site', {}))
      .add('f.png', await drawing(), { use: 'hero' })
      .add('g.png', await drawing(), { ...target('lab', { slug: 'broken-page' }), use: 'cover' });
    const before = tree(setup.root);
    const report = await setup.run();
    expect(Object.values(reasons(report))).toEqual([
      'No page has the slug it names.',
      'No page has the slug it names.',
      'No honors entry has the title it names.',
      'More than one honors entry has the title it names.',
      'The site itself takes only a hero.',
      'Only the site itself has a hero.',
      'Its page does not validate. Run "npm run check:content".',
    ]);
    expect(tree(setup.root)).toEqual(before);
  });

  it('is skipped when its path leaves the folder, by its words or by a link', async () => {
    const setup = new Setup();
    const outside = temporary();
    write(outside, 'secret.png', await drawing());
    fs.mkdirSync(path.join(setup.evidence, 'files'), { recursive: true });
    fs.symlinkSync(outside, path.join(setup.evidence, 'files/linked'), 'junction');
    const absolute = path.join(outside, 'secret.png');
    const inTheParent = `../${path.basename(outside)}/secret.png`;
    for (const file of [inTheParent, `files/../../${path.basename(outside)}/secret.png`, absolute, absolute.replaceAll('\\', '/'), inTheParent.replaceAll('/', '\\'), '//server/share/a.png', 'files/linked/secret.png']) {
      setup.add(null, null, { file });
    }
    setup.add(null, null, { file: 'files/missing.png' }).add(null, null, { file: 'files/linked.png/' });
    const report = await setup.run();
    const told = Object.values(reasons(report));
    expect(told.slice(0, 7)).toEqual(Array(7).fill('Its path does not stay inside the evidence folder.'));
    expect(told[7]).toBe('Its file is not in the evidence folder.');
    expect(report.imported).toEqual([]);
    expect(fs.existsSync(path.join(setup.root, 'public'))).toBe(false);
  });

  it('is skipped when its bytes are not the type its name says, or its type is not accepted', async () => {
    const jpeg = await phonePhoto();
    const zip = await zipOf({ 'a.txt': 'Words' });
    const files: [string, string | Buffer, Json?][] = [
      ['photo.png', jpeg],
      ['page.jpg', '<!DOCTYPE html><p>A page</p>'],
      ['cut.png', (await drawing()).subarray(0, 300)],
      ['empty.png', Buffer.alloc(0)],
      ['picture.pdf', jpeg, document],
      ['archive.docx', zip, document],
      ['page.txt', '<html><script>1</script></html>', { ...document, kind: 'file' }],
      ['program.exe', 'MZ', { ...document, kind: 'file' }],
      ['report.pdf', pdf(pdfReport()), { ...document, kind: 'image' }],
      ['report.pdf', pdf(pdfReport()), { kind: 'document' }],
      ['noextension', jpeg],
    ];
    const setup = new Setup();
    for (const [name, bytes, change] of files) setup.add(name, bytes, change);
    const before = tree(setup.root);
    const report = await setup.run();
    expect(Object.values(reasons(report))).toEqual([
      'The file does not hold what its name says: it is named .png and holds .jpg data.',
      'The file does not hold what its name says: it is named .jpg.',
      'The picture is damaged or cannot be read.',
      'The file is empty.',
      'The file does not hold what its name says: it is named .pdf and holds .jpg data.',
      'The file does not hold what its name says: it is named .docx and holds .zip data.',
      'The file is not plain UTF-8 text.',
      'The site does not take .exe files.',
      'Its kind is "image", which a .pdf file is not.',
      'Only a picture, a video, or a model can go there.',
      'Its file name has no extension that says what the file is.',
    ]);
    expect(tree(setup.root)).toEqual(before);
  });

  it('does not take the place or the name of another', async () => {
    const own = { kind: 'image', src: '/media/test-page/taken.webp', alt: 'A picture of the owner' };
    const setup = new Setup([page('test-page', { blocks: [{ id: 'tp-a', type: 'image', media: own }] }), page('other-page', { evidence: [] })])
      .add('one/same.png', await drawing())
      .add('two/same.jpg', await phonePhoto())
      .add('first.png', await drawing(), { use: 'cover' })
      .add('second.png', await drawing(), { use: 'cover' })
      .add('taken.png', await drawing(), { ...document, kind: 'image' })
      .add('x.txt', 'Words', { ...document, kind: 'file' })
      .add('x.txt', 'Words', { ...document, kind: 'file', id: 'ev-0006' });
    write(setup.root, 'public/media/test-page/taken.webp', await photo().webp().toBuffer());
    const report = await setup.run();
    expect(reasons(report)).toEqual({
      'ev-0002': 'Another item has another file that gets the same name on the site. Rename one of them.',
      'ev-0004': 'An earlier item takes this place.',
      'ev-0005': 'Another file on the site has its name. Rename the file in the manifest.',
      'ev-0006': 'An earlier item has this id.',
    });
    setup.items = [{ ...setup.items[5], target: { type: 'project', slug: 'other-page' } }];
    expect(reasons(await setup.run())['ev-0006']).toContain('another place');
  });

  it('keeps what it knows of an item when another entry of the manifest has its id', async () => {
    const setup = new Setup().add('a.txt', 'Words', { ...document, kind: 'file' }).add('b.txt', 'Words', { ...document, kind: 'file', id: 'ev-0001', release: 'no' });
    expect(reasons(await setup.run())).toEqual({ 'ev-0001': 'It is not released.' });
    const before = tree(setup.root);
    expect(Object.keys(before)).toContain(RECORDS);
    expect(ids((await setup.run()).unchanged)).toEqual(['ev-0001']);
    expect(tree(setup.root)).toEqual(before);
  });

  it('does not take the name of a file that only a link, a text, or nothing names, or that has other capitals', async () => {
    const paper = pdf({ ...pdfReport(), 4: { dict: '', data: Buffer.from('BT /F1 24 Tf 72 700 Td (The paper of the owner) Tj ET') } });
    const names = ['linked.pdf', 'told.pdf', 'alone.pdf', 'Board.webp'];
    const change = {
      cover: { kind: 'image', src: '/media/test-page/old.webp', alt: 'The old cover' },
      links: [{ label: 'The paper', url: '/media/test-page/linked.pdf' }],
      blocks: [{ id: 'tp-a', type: 'text', md: 'Read [the paper](/media/test-page/told.pdf), or see [the old cover](/media/test-page/old.webp).' }],
    };
    const setup = new Setup([page('test-page', change)]);
    for (const name of names.slice(0, 3)) setup.add(name, pdf(pdfReport()), document);
    setup.add('board.png', await drawing()).add('new.png', await drawing(), { use: 'cover' });
    for (const name of [...names, 'old.webp']) write(setup.root, `public/media/test-page/${name}`, paper);
    const report = await setup.run();
    const taken = 'Another file on the site has its name. Rename the file in the manifest.';
    expect(reasons(report)).toEqual({
      'ev-0001': taken,
      'ev-0002': taken,
      'ev-0003': taken,
      'ev-0004': 'A file on the site has its name with other capitals. Rename the file in the manifest.',
    });
    for (const name of names) expect(setup.media(`/media/test-page/${name}`).equals(paper), name).toBe(true);
    expect([ids(report.imported), report.unused]).toEqual([['ev-0005'], []]);
  });

  it('writes over the file of another item only when both come from the same source', async () => {
    const setup = new Setup()
      .add('shared.png', await drawing(), { alt: 'A cover', use: 'cover' })
      .add('shared.png', await drawing(), { alt: 'The same' })
      .add('one/notes.txt', 'The first notes', { ...document, kind: 'file' })
      .add('two/notes.txt', 'The second notes', { ...document, kind: 'file', release: 'no' });
    await setup.run();
    const next = await drawing(240, 160, false, '#a02030');
    write(setup.evidence, 'files/shared.png', next);
    // The file of a withdrawn item is still on its page.
    Object.assign(setup.items[2], { release: 'no' });
    Object.assign(setup.items[3], { release: 'yes' });
    const report = await setup.run();
    expect(report.updated.map(({ id, changes }) => [id, changes])).toEqual([['ev-0001', ['the file']]]);
    expect(ids(report.unchanged)).toEqual(['ev-0002']);
    expect((await sharp(setup.media('/media/test-page/shared.webp')).raw().toBuffer()).equals(await sharp(next).removeAlpha().raw().toBuffer())).toBe(true);
    expect(reasons(report)['ev-0004']).toBe('Another file on the site has its name. Rename the file in the manifest.');
    expect(setup.media('/media/test-page/notes.txt').toString()).toBe('The first notes');
  });

  it('does not take the place of an item that is on the site already, when it is released later', async () => {
    const setup = new Setup().add('bench/setup.png', await drawing(100, 50), { alt: 'The bench', release: 'no' }).add('field/setup.jpg', await phonePhoto(), { alt: 'The field' });
    await setup.run();
    setup.items[0].release = 'yes';
    const before = tree(setup.root);
    const report = await setup.run();
    expect(reasons(report)).toEqual({ 'ev-0001': 'Another item has another file that gets the same name on the site. Rename one of them.' });
    expect(ids(report.unchanged)).toEqual(['ev-0002']);
    expect(tree(setup.root)).toEqual(before);
  });
});

describe('a file that is too large', () => {
  it('is left for the admin, and nothing is written', async () => {
    const setup = new Setup().add('large.txt', 'Words. '.repeat(600_000), { ...document, kind: 'file' }).add('small.txt', 'Words', { ...document, kind: 'file' });
    const report = await setup.run();
    expect(report.waiting).toEqual([{ id: 'ev-0001', reason: 'Its file is 4.2 MB, and the repository takes up to 4 MB.' }]);
    expect(fs.readdirSync(path.join(setup.root, 'public/media/test-page'))).toEqual(['small.txt']);
    expect(ids(setup.page.evidence)).toEqual(['ev-0002']);
    expect(formatReport(report)).toContain('Waiting for an upload in the admin (1)');
  });

  it('says so when the admin would keep its metadata', async () => {
    const pixels = Buffer.alloc(4_200_000);
    for (let i = 0; i < pixels.length; i += 4) pixels.writeUInt32LE((i * 2654435761) >>> 0, i);
    const objects: PdfObjects = { ...pdfReport(), 6: INFO, 7: { dict: '/Type /XObject /Subtype /Image /Width 1400 /Height 1000 /ColorSpace /DeviceRGB /BitsPerComponent 8', data: pixels } };
    objects[3] = String(objects[3]).replace('/Font <<', '/XObject << /Im1 7 0 R >> /Font <<');
    const { reason } = await importDocument(pdf(objects, '/Info 6 0 R'));
    expect(reason).toContain('The admin would keep its metadata (Title, Author');
  });

  it('keeps the file the owner uploaded for it in the admin, and gives it the words of the manifest', async () => {
    const large = 'Words. '.repeat(600_000);
    const setup = new Setup()
      .add('by-id.txt', large, { ...document, kind: 'file' })
      .add('by-name.txt', large, { ...document, kind: 'file' })
      .add('clip.mp4', Buffer.from('Not read'), { kind: 'video', alt: 'A clip' });
    const upload = (name: string) => `https://abc.public.blob.vercel-storage.com/media/test-page/${name}`;
    setup.edit((data) => {
      data.evidence = [
        { id: 'ev-0001', kind: 'file', media: { src: upload('anything-0123456789ab.txt'), store: 'blob' }, title: 'His words', credit: 'own' },
        { id: 'his-own', kind: 'file', media: { src: upload('by-name-0123456789ab.txt'), store: 'blob' }, title: 'His words', credit: 'own' },
      ];
      data.blocks.push({ id: 'tp-b', type: 'gallery', items: [{ kind: 'video', src: upload('clip-0123456789ab.mp4'), store: 'blob' }] });
    });
    const first = await setup.run();
    expect([first.waiting, first.skipped, first.changed]).toEqual([[], [], []]);
    expect(first.updated.map(({ id, changes }) => [id, changes])).toEqual([
      ['ev-0001', ['title']],
      ['ev-0002', ['id', 'title']],
      ['ev-0003', ['alt']],
    ]);
    expect(setup.gallery).toEqual([{ kind: 'video', src: upload('clip-0123456789ab.mp4'), alt: 'A clip', store: 'blob' }]);
    expect(fs.existsSync(path.join(setup.root, 'public'))).toBe(false);
    const before = tree(setup.root);
    expect((await setup.run()).unchanged).toHaveLength(3);
    expect(tree(setup.root)).toEqual(before);
  });

  it('says when the file was replaced after the owner uploaded it, and rests once he has uploaded it again', async () => {
    const drawn = (words: string) => `<svg xmlns="http://www.w3.org/2000/svg"><title>${words}</title></svg>`;
    const large = (words: string) => words.repeat(600_000);
    const setup = new Setup().add('large.txt', large('First. '), { ...document, kind: 'file' }).add('plan.svg', drawn('First'), { alt: 'A plan' });
    const upload = (hash: string) => `https://abc.public.blob.vercel-storage.com/media/test-page/large-${hash}.txt`;
    expect(ids((await setup.run()).waiting)).toEqual(['ev-0001', 'ev-0002']);
    write(setup.root, 'public/media/test-page/plan.svg', drawn('First, cleaned'));
    setup.edit((data) => {
      data.evidence = [{ id: 'ev-0001', kind: 'file', media: { src: upload('0123456789ab'), store: 'blob' }, title: 'A test report', credit: 'own' }];
      data.blocks.push({ id: 'tp-b', type: 'gallery', items: [{ kind: 'image', src: '/media/test-page/plan.svg', alt: 'A plan' }] });
    });
    expect((await setup.run()).unchanged).toHaveLength(2);
    // The evidence folder gets a second edition of both, and the manifest stays the same.
    write(setup.evidence, 'files/large.txt', large('Second. '));
    write(setup.evidence, 'files/plan.svg', drawn('Second'));
    const again = 'Its file in the evidence folder was replaced after it was uploaded. Upload it again.';
    for (let run = 0; run < 2; run += 1) {
      const report = await setup.run();
      expect(report.waiting.map(({ reason }) => reason)).toEqual([expect.stringContaining(again), expect.stringContaining(again)]);
    }
    setup.edit((data) => (data.evidence[0].media.src = upload('ba9876543210')));
    write(setup.root, 'public/media/test-page/plan.svg', drawn('Second, cleaned'));
    expect((await setup.run()).unchanged).toHaveLength(2);
    // Out of the manifest, both are still on the site, and the report says where.
    setup.items = [];
    expect((await setup.run()).dropped.map(({ reason }) => reason)).toEqual([
      'The site still has it (test-page): take it off in the admin.',
      'The site still has it (test-page, /media/test-page/plan.svg): take it off in the admin.',
    ]);
  });

  it('knows what the owner uploaded and placed in the admin, whatever id it has there', async () => {
    const sources = await zipOf({ 'a.txt': 'Words' });
    const setup = new Setup()
      .add('sources.zip', sources, { ...document, kind: 'file' })
      .add('bracket.stl', 'solid a\nendsolid a\n', { ...document, kind: 'model' })
      .add('photo.heic', 'Not read', {});
    expect((await setup.run()).waiting.map(({ reason }) => reason)).toEqual([
      expect.stringContaining('An archive'),
      expect.stringContaining('turned into GLB'),
      'A .heic file is converted by the uploader in the admin.',
    ]);
    write(setup.root, 'public/media/test-page/sources.zip', sources);
    write(setup.root, 'public/media/test-page/bracket.glb', glb({ asset: { version: '2.0' } }));
    const his = { title: 'His words', credit: 'own' };
    setup.edit((data) => {
      data.evidence = [
        { id: 'evidence-1', kind: 'file', media: { src: '/media/test-page/sources.zip' }, ...his },
        { id: 'evidence-2', kind: 'model', media: { kind: 'model', src: '/media/test-page/bracket.glb', alt: '' }, ...his },
      ];
    });
    const placed = await setup.run();
    expect(placed.updated.map(({ id, changes }) => [id, changes])).toEqual([['ev-0001', ['id', 'title']], ['ev-0002', ['id', 'title']]]);
    expect(ids(placed.waiting)).toEqual(['ev-0003']);
    expect((await setup.run()).unchanged).toHaveLength(2);
  });

  it('leaves the types only a browser converts for the admin too', async () => {
    const setup = new Setup().add('a.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>').add('a.zip', await zipOf({ 'a.txt': 'Words' }), { ...document, kind: 'file' });
    const report = await setup.run();
    expect(ids(report.waiting)).toEqual(['ev-0001', 'ev-0002']);
  });
});

describe('a picture', () => {
  const stored = async (name: string, bytes: Buffer) => {
    const setup = new Setup().add(name, bytes);
    const report = await setup.run();
    expect(report.skipped).toEqual([]);
    return { bytes: setup.media(report.imported[0].src!), removed: report.imported[0].removed };
  };

  it('comes out upright, and without its place, its camera, or its author', async () => {
    const source = await phonePhoto(320, 200);
    const exif = (await sharp(source).metadata()).exif!;
    // The EXIF of the source points to a block of GPS fields (tag 0x8825).
    expect([exif.includes(Buffer.from([0x25, 0x88])) || exif.includes(Buffer.from([0x88, 0x25])), exif.includes(CAMERA)]).toEqual([true, true]);
    const { bytes, removed } = await stored('photo.jpg', source);
    expect(removed).toEqual(['EXIF']);
    const meta = await sharp(bytes).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['webp', 200, 320]);
    expect([meta.exif, meta.xmp, meta.iptc, meta.orientation]).toEqual([undefined, undefined, undefined, undefined]);
    expect(bytes.includes('Exif')).toBe(false);
    expectClean(bytes);
  });

  it('is made as the admin makes it: the same sizes, quality, and judgement of a drawing', async () => {
    expect([picture.PHOTO_MAX_SIDE, picture.PHOTO_QUALITY, picture.DRAWING_MAX_COLORS]).toEqual([admin.PHOTO_MAX_SIDE, admin.PHOTO_QUALITY, admin.DRAWING_MAX_COLORS]);
    const rgba = (image: Sharp) => image.ensureAlpha().raw().toBuffer();
    // A photo on white paper: from some share of white on, it counts as a drawing.
    const onPaper = (share: number) =>
      rgba(sharp(photoPixels(100, 100).fill(255, 0, Math.floor(30_000 * share)), { raw: { width: 100, height: 100, channels: 3 } }));
    const samples = [
      await rgba(photo()),
      await rgba(sharp(await drawing())),
      await rgba(sharp(await drawing(240, 160, true))),
      ...(await Promise.all([0.5, 0.8, 0.84, 0.86, 0.9].map(onPaper))),
      Buffer.alloc(0),
    ];
    const judged = samples.map((data) => picture.looksLikeDrawing(data));
    expect(judged).toEqual(samples.map((data) => adminLooksLikeDrawing(data, admin.DRAWING_MAX_COLORS)));
    expect(new Set(judged).size).toBe(2);
  });

  it('is lossless for a drawing, lossy for a photo, and at most 2560 px', async () => {
    const chunk = (bytes: Buffer) => bytes.toString('latin1', 12, 16);
    const source = await drawing(240, 160);
    const line = await stored('drawing.png', source);
    expect(chunk(line.bytes)).toBe('VP8L');
    const pixels = (bytes: Buffer) => sharp(bytes).removeAlpha().raw().toBuffer();
    expect((await pixels(line.bytes)).equals(await pixels(source))).toBe(true);
    expect(chunk((await stored('clear.png', await drawing(240, 160, true))).bytes)).toBe('VP8L');
    expect(chunk((await stored('photo.png', await photo().png().toBuffer())).bytes)).toBe('VP8 ');
    const wide = await sharp((await stored('wide.jpg', await photo(5120, 90).jpeg().toBuffer())).bytes).metadata();
    expect([wide.width, wide.height]).toEqual([2560, 45]);
    // One channel or 16 bits a channel: the pixels are 8-bit sRGB all the same.
    const gray = await photo().toColourspace('b-w').png().toBuffer();
    expect((await pixels((await stored('gray.png', gray)).bytes)).equals(await sharp(gray).toColourspace('srgb').raw().toBuffer())).toBe(true);
    const deep = await sharp(await drawing()).toColourspace('rgb16').png().toBuffer();
    expect((await sharp(deep).metadata()).depth).toBe('ushort');
    expect((await sharp((await stored('deep.png', deep)).bytes).metadata()).width).toBe(240);
  });

  it('gives the same bytes each time', async () => {
    const source = await phonePhoto(2700, 130);
    expect((await stored('a.jpg', source)).bytes.equals((await stored('a.jpg', source)).bytes)).toBe(true);
  });

  it('is not replaced when the site already shows it, encoded another way', async () => {
    const source = await drawing(240, 160, true);
    // As a browser's canvas stores it: other bytes, and see-through colors a level off.
    const { data, info } = await sharp(source).raw().toBuffer({ resolveWithObject: true });
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 0 && data[i + 3] < 255) data[i] = Math.max(0, data[i] - 1);
    const twin = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).webp({ lossless: true }).toBuffer();
    const ref = { kind: 'image', src: '/media/test-page/board.webp', alt: 'A board', caption: 'Top', focal: { x: 0.5, y: 0.8 } };
    const setup = new Setup([page('test-page', { cover: ref })]).add('board.png', source, { use: 'cover', alt: 'A board', caption: 'Top' });
    // The same pixels with a camera's metadata are another file.
    write(setup.root, 'public/media/test-page/board.webp', await sharp(twin).withExif(EXIF).webp({ lossless: true }).toBuffer());
    expect(reasons(await setup.run())['ev-0001']).toContain('Another file on the site has its name');
    write(setup.root, 'public/media/test-page/board.webp', twin);
    const before = tree(setup.root);
    expect(ids((await setup.run()).unchanged)).toEqual(['ev-0001']);
    const { [RECORDS]: _record, ...after } = tree(setup.root);
    expect(after).toEqual(before);

    // A change to a small part of the source is a new picture.
    write(setup.evidence, 'files/board.png', await drawing(240, 160, true, '#182838'));
    expect((await setup.run()).updated.map(({ changes }) => changes)).toEqual([['the file']]);
  });
});

describe('a PDF file', () => {
  const withInfo = { ...pdfReport(), 6: INFO };
  const fields = ['Title', 'Author', 'Creator', 'Producer', 'CreationDate'];

  async function expectStripped(source: Buffer, removed: string[]) {
    const result = await importDocument(source);
    expect(result.reason).toBeUndefined();
    expect([...result.removed].sort()).toEqual([...removed].sort());
    const bytes = result.stored!;
    expectClean(bytes);
    expect(await readPdf(bytes)).toEqual({ text: (await readPdf(source)).text, info: [], hasXmp: false });
    // One table, one trailer, one end: no earlier copy of anything is left in the file.
    const text = bytes.toString('latin1');
    expect([text.match(/startxref/g), text.match(/%%EOF/g), text.match(/\/Info\b/g)]).toEqual([['startxref'], ['%%EOF'], null]);
    // What comes out has nothing more to strip, so it is kept byte for byte.
    expect((await importDocument(bytes)).stored!.equals(bytes)).toBe(true);
    return bytes;
  }

  it('loses the Info dictionary of a classic table', async () => {
    const source = pdf(withInfo, '/Info 6 0 R');
    expect(await readPdf(source)).toEqual({ text: [PDF_TEXT], info: ['Title', 'Author', 'Creator', 'Producer', 'CreationDate'], hasXmp: false });
    await expectStripped(source, fields);
  });

  it('loses the Info dictionary of a compressed object stream', async () => {
    const source = packedPdf(withInfo, '/Info 6 0 R');
    expect(source.includes(AUTHOR)).toBe(false);
    expect((await readPdf(source)).info).toContain('Author');
    await expectStripped(source, fields);
  });

  it('loses XMP, wherever it hangs', async () => {
    const objects = pdfReport();
    objects[1] = '<< /Type /Catalog /Pages 2 0 R /Metadata 7 0 R >>';
    objects[3] = String(objects[3]).replace('/Contents', '/Met#61data 8 0 R /Contents');
    const source = pdf({ ...objects, 7: XMP, 8: { ...(XMP as object), dict: '' } as typeof XMP });
    expect((await readPdf(source)).hasXmp).toBe(true);
    await expectStripped(source, ['XMP']);
  });

  it('loses what an earlier revision held', async () => {
    const first = pdf({ ...withInfo, 7: XMP, 1: '<< /Type /Catalog /Pages 2 0 R /Metadata 7 0 R >>' }, '/Info 6 0 R');
    // Saved again without either: the last trailer names neither, and both are still in the file.
    const source = revisedPdf(first, { 1: '<< /Type /Catalog /Pages 2 0 R >>' }, '', [6, 7]);
    expect([source.includes(AUTHOR), await readPdf(source)]).toEqual([true, { text: [PDF_TEXT], info: [], hasXmp: false }]);
    await expectStripped(source, ['an Info dictionary', 'an earlier revision']);
  });

  it('loses objects that nothing uses, comments, and data after the end', async () => {
    const orphan = pdf(withInfo);
    await expectStripped(orphan, ['unused data']);
    const packedOrphan = packedPdf(withInfo);
    await expectStripped(packedOrphan, ['unused data']);
    await expectStripped(Buffer.concat([pdf(pdfReport()), Buffer.from(`\n${AUTHOR}\n`)]), ['unused data']);
    await expectStripped(Buffer.concat([pdf(pdfReport()), Buffer.from(`% ${PROGRAM}\n`)]), ['a comment']);
    const inside = pdf({ ...pdfReport(), 5: `<< /Type /Font % ${PROGRAM}\n/Subtype /Type1 /BaseFont /Helvetica >>` });
    await expectStripped(inside, ['a comment']);
  });

  it('is read in the shapes that real programs write', async () => {
    const author = [...AUTHOR].map((char) => `\\${char.charCodeAt(0).toString(8).padStart(3, '0')}`).join('');
    const source = pdf(
      {
        1: '<</Type/Catalog/Pages 2 0 R/Outlines null>>',
        2: '<</Type/Pages/Kids[3 0 R]/Count 1>>',
        3: '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612. +792]/Resources<</Font<</F#31 9 0 R>>>>/Contents[4 0 R 12 0 R]>>',
        // The length is an object of its own, the lines end as on Windows, and nothing separates what need not be.
        4: `<</Length 8 0 R>>stream\r\nBT/F1 24 Tf 72 700 Td(${PDF_TEXT})Tj ET\r\nendstream`,
        8: String(`BT/F1 24 Tf 72 700 Td(${PDF_TEXT})Tj ET`.length),
        9: '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Note(a \\(nested (paren)\\) 5 0 R)/Empty<>>>',
        10: `<</Author(${author})/Producer<${Buffer.from(PROGRAM).toString('hex')}>>>`,
      },
      '/Info 10 0 R',
    );
    const bytes = await expectStripped(source, ['Author', 'Producer']);
    // Numbered again from 1, and the reference that led nowhere is null.
    expect(bytes.toString('latin1')).toContain('/Contents[4 0 R null]');
    expect(bytes.toString('latin1')).toContain('/Note(a \\(nested (paren)\\) 5 0 R)');
  });

  it('is read whole when it is hybrid, as Word writes it', async () => {
    const { 5: font, ...others } = pdfReport();
    const source = hybridPdf(others, { 5: font, 6: INFO }, '/Info 6 0 R');
    expect((await readPdf(source)).text).toEqual([PDF_TEXT]);
    await expectStripped(source, fields);
    // An object that the table calls free for old readers is still in use.
    const outlines = { 1: '<< /Type /Catalog /Pages 2 0 R /Outlines 7 0 R >>', 7: '<< /Type /Outlines /Count 0 >>' };
    const single = await expectStripped(hybridPdf({ ...pdfReport(), 1: outlines[1], 6: INFO }, { 7: outlines[7] }, '/Info 6 0 R', 1), fields);
    expect(single.includes(outlines[7])).toBe(true);
  });

  it.each(['plain', 'flate', 'ascii85'] as const)('loses the EXIF of a photo on its page (%s)', async (filter) => {
    const bytes = await expectStripped(pdf(illustrated(await phonePhoto(64, 40), filter)), ['EXIF in a picture']);
    expect(bytes.includes('Exif')).toBe(false);
    expect(bytes.includes('/DCTDecode')).toBe(true);
  });

  it('loses the thumbnail of a photo, which can show what an edit took out, and what follows its end', async () => {
    const jpeg = await photo(64, 40).jpeg().toBuffer();
    const withHeader = (...thumbnail: number[]) => {
      const header = [0xff, 0xe0, 0, 14 + thumbnail.length, ...Buffer.from('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, ...thumbnail];
      return Buffer.concat([jpeg.subarray(0, 2), Buffer.from(header), jpeg.subarray(2)]);
    };
    const source = Buffer.concat([withHeader(1, 1, 90, 91, 92), Buffer.from('more')]);
    const bytes = await expectStripped(pdf(illustrated(source)), ['a thumbnail in a picture', 'data after its end in a picture']);
    expect(bytes.includes(withHeader(0, 0))).toBe(true);
  });

  it('loses the names of those who wrote notes, private data, and paths, and keeps form fields', async () => {
    const objects = pdfReport();
    const target = `(file:///${FOLDER.replaceAll('\\', '/')}/data.xlsx)`;
    objects[1] = '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [8 0 R] >> /PieceInfo << /Editor << /Private (secret) >> >> /LastModified (D:20250304) >>';
    // pdfTeX keeps the path and the Info dictionary of each figure beside it.
    objects[3] = String(objects[3]).replace('/Contents', `/Annots [7 0 R 8 0 R 9 0 R] /PTEX.FileName ${target} /PTEX.InfoDict 10 0 R /Figure 11 0 R /Contents`);
    const source = pdf({
      ...objects,
      7: `<< /Type /Annot /Subtype /Text /Rect [10 10 30 30] /T (${AUTHOR}) /Contents (Check this) >>`,
      8: '<< /Type /Annot /Subtype /Widget /FT /Tx /T (field) /Rect [40 10 90 30] >>',
      9: `<< /Type /Annot /Subtype /Link /Rect [10 40 30 60] /A << /S /URI /URI ${target} >> >>`,
      10: INFO,
      11: INFO,
    });
    const bytes = await expectStripped(source, ["a note's author", "a program's private data", 'a path on a computer', 'an Info dictionary']);
    for (const words of ['(Check this)', '/T (field)']) expect(bytes.includes(words), words).toBe(true);
    expect(bytes.includes('secret')).toBe(false);
  });

  const inFolder = `${FOLDER.replaceAll('\\', '\\\\')}\\\\bench.png`;
  const onPage = (entry: string) => String(pdfReport()[3]).replace('/Contents', `${entry} /Contents`);
  const inCatalog = (entry: string) => `<< /Type /Catalog /Pages 2 0 R ${entry} >>`;
  /** A picture's description as a tagged PDF keeps it. */
  const described = (entry: string): PdfObjects => ({
    1: inCatalog('/StructTreeRoot 7 0 R'),
    7: '<< /Type /StructTreeRoot /K 8 0 R >>',
    8: `<< /Type /StructElem /S /Figure /P 7 0 R ${entry} >>`,
  });
  const drawn = (words: string): PdfObjects => ({ 4: { dict: '', data: Buffer.from(words.replace('TEXT', `BT /F1 24 Tf 72 700 Td (${PDF_TEXT}) Tj ET`)) } });

  it.each<[string, PdfObjects, string, string?]>([
    ['a script of the document', { 1: inCatalog('/Names << /JavaScript << /Names [(start) 7 0 R] >> >>'), 7: `<< /S /JavaScript /JS (// ${AUTHOR}) >>` }, 'a script'],
    ['a script that runs when it is opened', { 1: inCatalog('/OpenAction << /S /JavaScript /JS 7 0 R >>'), 7: { dict: '', data: Buffer.from(`// ${AUTHOR}`) } }, 'a script'],
    ['the thumbnail of a page', { 3: onPage('/Thumb 7 0 R'), 7: { dict: '/Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8', data: Buffer.from(AUTHOR) } }, 'a page thumbnail'],
    ['an action in a list', { 3: onPage(`/Annots [<< /Subtype /Link /Rect [1 1 9 9] /A << /S /GoTo /D [3 0 R /Fit] /Next [<< /S /Launch /Win << /F (${inFolder}) /D (${inFolder}) >> >>] >> >>]`) }, 'a path on a computer'],
    ['a file as PDF names it', { 3: onPage('/Annots [<< /Subtype /Movie /Rect [1 1 9 9] /Movie << /F (/C/Users/ada/run.mov) >> >>]') }, 'a path on a computer'],
    ['a file on another drive', { 3: onPage('/Annots [<< /Subtype /Movie /Rect [1 1 9 9] /Movie << /F (/D/Lab/run.mov) >> >>]') }, 'a path on a computer'],
    ['a link up to a folder', { 3: onPage('/Annots [<< /Subtype /Link /Rect [1 1 9 9] /A << /S /URI /URI (../../Users/ada/a.xlsx) >> >>]') }, 'a path on a computer'],
    ['a path in UTF-8', described(`/Alt (\\357\\273\\277${inFolder})`), 'a path on a computer'],
    ['a path in little-endian UTF-16', described(`/Alt <fffe${Buffer.from(`${FOLDER}\\bench.png`, 'utf16le').toString('hex')}>`), 'a path on a computer'],
    ['a path of an old Mac', described('/ActualText (Macintosh HD:Users:ada:Desktop:bench.png)'), 'a path on a computer'],
    ['a comment inside a page', drawn(`% ${PROGRAM} for ${AUTHOR}\nq TEXT % ${AUTHOR}\nQ`), 'a comment'],
    ['an entry of its own in the trailer', {}, "a program's private data", `/Writer (${AUTHOR})`],
  ])('loses %s', async (_name, objects, removed, trailer) => {
    const bytes = await expectStripped(pdf({ ...pdfReport(), ...objects }, trailer), [removed]);
    for (const name of ['/JavaScript', '/Launch', '/Thumb', '/Lab']) expect(bytes.includes(name), name).toBe(false);
  });

  it('keeps every byte when there is nothing to strip', async () => {
    const { 5: font, ...others } = pdfReport();
    // A web address with the same words is no folder, and the pixels of a picture in the page are no comment.
    const links = { 3: onPage('/Annots [<< /Subtype /Link /Rect [1 1 9 9] /A << /S /URI /URI (https://example.com/users/ada/home/) >> >>]') };
    const small = drawn('q 9 0 0 9 9 9 cm BI /W 2 /H 2 /CS /G /BPC 8 ID %(<\r EI Q TEXT');
    for (const source of [pdf(pdfReport()), packedPdf(pdfReport()), hybridPdf(others, { 5: font }), pdf({ ...pdfReport(), ...links, ...small })]) {
      const { stored, removed, reason } = await importDocument(source);
      expect([reason, removed, stored?.equals(source)]).toEqual([undefined, [], true]);
    }
  });

  it('is skipped when a bookmark says what no page shows, as one made from a line does after a name was taken off it', async () => {
    const outline = (...titles: string[]): PdfObjects => ({
      1: inCatalog('/Outlines 7 0 R'),
      7: `<< /Type /Outlines /First 8 0 R /Last ${7 + titles.length} 0 R /Count ${titles.length} >>`,
      ...Object.fromEntries(
        titles.map((title, i) => [8 + i, `<< /Title (${title}) /Parent 7 0 R /Dest [3 0 R /Fit] ${i + 1 < titles.length ? `/Next ${9 + i} 0 R` : ''} >>`]),
      ),
    });
    const { reason, stored } = await importDocument(pdf({ ...pdfReport(), ...outline('Torsion test report', `Torsion test report by ${AUTHOR}`) }));
    expect(reason).toContain('A bookmark in the PDF says something that no page shows (1 of 2)');
    expect([reason!.includes(AUTHOR), stored]).toEqual([false, null]);
    // One without the parent that a bookmark must name is a bookmark all the same.
    const loose = { ...outline(AUTHOR), 8: `<< /Title (${AUTHOR}) /Dest [3 0 R /Fit] >>` };
    expect((await importDocument(pdf({ ...pdfReport(), ...loose }))).reason).toContain('(1 of 1)');
    // The words of a page in other letters and with other spaces are its words.
    expect((await importDocument(pdf({ ...pdfReport(), ...outline('TORSION  TEST:', 'test report') }))).reason).toBeUndefined();
  });

  it('is skipped, and not written, when it cannot be stripped safely', async () => {
    const good = pdf(withInfo, '/Info 6 0 R');
    const broken = (from: string, to: string) => Buffer.from(good.toString('latin1').replace(from, to), 'latin1');
    const attached = { ...withInfo, 1: '<< /Type /Catalog /Pages 2 0 R /AF [7 0 R] >>', 7: '<< /Type /Filespec /F (a.txt) /EF << /F 8 0 R >> >>', 8: { dict: '', data: Buffer.from('Words') } };
    const signed = { ...withInfo, 1: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [7 0 R] >> >>', 7: '<< /FT /Sig /T (s) /V << /Type /Sig /ByteRange [0 1 2 3] /Contents <00> >> >>' };
    const utf16 = { dict: '', data: Buffer.from(`<?xpacket begin=""?><x:xmpmeta>${AUTHOR}</x:xmpmeta>`, 'utf16le') };
    const folder = "names a person's folder";
    const cases: [Buffer, string][] = [
      [pdf({ ...withInfo, 7: '<< /Filter /Standard /V 1 /R 2 /O <00> /U <00> /P -4 >>' }, '/Info 6 0 R /Encrypt 7 0 R'), 'is encrypted'],
      [good.subarray(0, good.length - 60), 'is damaged'],
      [broken('/Pages 2 0 R', '/Pages 9 0 R'), 'is damaged'],
      [broken('endstream', 'endstrike'), 'is damaged'],
      [pdf(attached, '/Info 6 0 R'), 'attached'],
      [pdf(signed, '/Info 6 0 R'), 'is signed'],
      [pdf({ ...withInfo, ...described(`/Alt (The bench, ${inFolder})`) }, '/Info 6 0 R'), folder],
      [pdf({ ...withInfo, ...described(`/T (${inFolder})`) }, '/Info 6 0 R'), folder],
      [pdf({ ...withInfo, 1: inCatalog(`/Names << /Dests << /Names [(${inFolder}) [3 0 R /Fit]] >> >>`) }, '/Info 6 0 R'), folder],
      [pdf({ ...withInfo, ...drawn(`/Span << /ActualText (${inFolder}) >> BDC TEXT EMC`) }, '/Info 6 0 R'), folder],
      [pdf({ ...withInfo, 3: onPage('/Data 7 0 R'), 7: utf16 }, '/Info 6 0 R'), 'carries metadata'],
    ];
    for (const [bytes, why] of cases) {
      const { reason, stored } = await importDocument(bytes);
      expect(reason).toContain(why);
      expect(stored).toBeNull();
    }
  });
});

describe('a Word or an Excel file', () => {
  it('loses its author, its folders, and its program, and still opens with the same words', async () => {
    const parts = await wordParts();
    const { stored, removed, reason } = await importDocument(await zipOf(parts), 'report.docx');
    expect(reason).toBeUndefined();
    expect(removed).toEqual(expect.arrayContaining(['creator', 'lastModifiedBy', 'Application', 'Company', 'Template', 'custom properties', 'an author', 'a path on a computer', 'EXIF in a picture', 'a thumbnail']));
    const after = await unzip(stored!);
    expect(Object.keys(after)).toEqual(Object.keys(parts).filter((name) => name !== 'docProps/thumbnail.jpeg'));

    // The author wrote their name on the page: that stays, and so does a line that only looks like XML.
    const body = after['word/document.xml'].toString();
    expect(body).toContain(`<w:t>${WORD_TEXT} by ${AUTHOR}</w:t>`);
    expect(body).toContain(`<w:t>a line that says author="${AUTHOR}"</w:t>`);
    expect(body).toContain('w:author="Author"');
    expect(body).toContain('descr="bench.jpg"');
    after['word/document.xml'] = Buffer.from(body.replace(/<w:t>[^<]*<\/w:t>/g, ''));
    for (const [name, bytes] of Object.entries(after)) {
      for (const trace of [...TRACES, 'ada@example.edu', 'Test Company']) expect(bytes.includes(trace), `${trace} in ${name}`).toBe(false);
    }
    // A browser turns the photo upright by its EXIF, so that one field stays.
    expect((await sharp(after['word/media/image1.jpeg']).metadata()).orientation).toBe(6);
    // Every part a relationship names is still there, or is outside the file.
    for (const [name, bytes] of Object.entries(after).filter(([each]) => each.endsWith('.rels'))) {
      const base = path.posix.dirname(path.posix.dirname(name));
      for (const [tag, target] of bytes.toString().matchAll(/<Relationship\b[^>]*\bTarget="([^"]*)"[^>]*>/g)) {
        if (!tag.includes('External')) expect(Object.keys(after)).toContain(path.posix.join(base, target));
      }
    }
    expect((await importDocument(stored!, 'report.docx')).stored!.equals(stored!)).toBe(true);
  });

  it('loses what a server, a form, a task, and a printer left in it, and the metadata of a PDF inside', async () => {
    const colleague = 'Jane Colleague';
    const account = 'S::jane@example.edu::1';
    const parts = await wordParts();
    const control = '<w:sdt><w:sdtPr><w:dataBinding w:xpath="/p" w:storeItemID="{1}"/></w:sdtPr><w:sdtContent><w:p><w:r><w:t>A date</w:t></w:r></w:p></w:sdtContent></w:sdt>';
    const source = {
      ...parts,
      'word/document.xml': String(parts['word/document.xml']).replace(`${FOLDER}\\bench.jpg`, 'Macintosh HD:Users:ada:Desktop:bench.jpg').replace('</w:body>', `${control}</w:body>`),
      'word/media/image2.pdf': pdf({ ...pdfReport(), 6: INFO }, '/Info 6 0 R'),
      'word/documenttasks/documenttasks1.xml': `<t:Tasks xmlns:t="tasks"><t:Attribution userId="${account}" userProvider="AD" userName="${colleague}"/></t:Tasks>`,
      'customXml/item1.xml': `<?xml version="1.0"?><p:properties xmlns:p="properties"><SharedWithUsers><DisplayName>${colleague}</DisplayName></SharedWithUsers></p:properties>`,
      'customXml/item2.xml': '<CoverPageProperties xmlns="cover"><CompanyEmail>jane@example.edu</CompanyEmail></CoverPageProperties>',
    };
    const { stored, removed, reason } = await importDocument(await zipOf(source), 'report.docx');
    expect(reason).toBeUndefined();
    expect(removed).toEqual(expect.arrayContaining(['custom data', 'Producer']));
    const after = await unzip(stored!);
    expect(after['customXml/item1.xml'].toString()).toBe('<?xml version="1.0"?><p:properties xmlns:p="properties"/>');
    expect(after['word/document.xml'].toString()).toContain('descr="bench.jpg"');
    // A field that was tied to that data keeps its words.
    expect(after['word/document.xml'].toString()).toContain(control.replace(/<w:dataBinding[^>]*>/, ''));
    expect((await readPdf(after['word/media/image2.pdf'])).info).toEqual([]);
    for (const [name, bytes] of Object.entries(after)) {
      for (const trace of [colleague, 'jane@example.edu', 'Users:ada']) expect(bytes.includes(trace), `${trace} in ${name}`).toBe(false);
    }
  });

  it('loses the name in a comment, the printer, and what leads to it, and a comment of the archive itself', async () => {
    const { stored, removed } = await importDocument(await zipOf(sheetParts('<v>1</v>')), 'data.xlsx', { ...document, kind: 'file' });
    expect(removed).toEqual(expect.arrayContaining(['an author', "a printer's settings"]));
    const after = await unzip(stored!);
    expect(Object.keys(after)).not.toContain('xl/printerSettings/printerSettings1.bin');
    for (const [name, bytes] of Object.entries(after)) expect(/printer|rId1"\/><\/worksheet/i.test(bytes.toString()), name).toBe(false);
    expect(after['xl/comments1.xml'].toString()).toContain('<t>Author:</t></r><r><t>\nCheck this value.</t>');
    for (const bytes of Object.values(after)) expectClean(bytes);

    const { '[Content_Types].xml': types } = await wordParts();
    const said = await importDocument(await zipOf({ '[Content_Types].xml': types, 'word/document.xml': '<w:document/>' }, `Packed by ${AUTHOR}`), 'report.docx');
    expect(said.removed).toEqual(['a comment']);
    expectClean(said.stored!);
  });

  it('keeps every byte when there is nothing to strip', async () => {
    const { '[Content_Types].xml': types, 'word/_rels/document.xml.rels': relationships } = await wordParts();
    const plain = await zipOf({ '[Content_Types].xml': types, 'word/_rels/document.xml.rels': relationships, 'word/document.xml': '<w:document/>' });
    expect((await importDocument(plain, 'report.docx')).stored!.equals(plain)).toBe(true);
  });

  it('is skipped when a name or a folder lives on where nobody would see it, or when it cannot be cleaned', async () => {
    const parts = await wordParts();
    const variable = `<w:docVars><w:docVar w:name="owner" w:val="${AUTHOR}"/></w:docVars></w:settings>`;
    const field = `<w:p><w:r><w:instrText> INCLUDEPICTURE "${FOLDER}\\bench.jpg" </w:instrText></w:r></w:p></w:body>`;
    const svg = (inside: string) => `<svg xmlns="http://www.w3.org/2000/svg">${inside}</svg>`;
    const drawn = svg('<metadata><rdf:RDF><dc:creator>Jane Colleague</dc:creator></rdf:RDF></metadata>');
    const pasted = svg(`<image href="data:image/jpeg;base64,${(await phonePhoto(8, 8)).toString('base64')}"/>`);
    // The object of another program. For a file that was dropped into the document, it holds the path it came from.
    const object = Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(64), Buffer.from(`data.csv\0${FOLDER}\\data.csv\0`)]);
    const names = `<definedNames><definedName name="src">'${FOLDER}\\[raw.xlsx]Data'!$A$1</definedName></definedNames></workbook>`;
    const cases: [Record<string, string | Buffer>, string][] = [
      [{ ...parts, 'word/settings.xml': String(parts['word/settings.xml']).replace('</w:settings>', variable) }, 'names its author'],
      [{ ...parts, 'word/media/image2.emf': windowsDrawing(Buffer.from([0xe9]), Buffer.from(`${AUTHOR}\0Word`)) }, 'names its author'],
      [{ ...parts, 'word/media/image2.emf': windowsDrawing(Buffer.from(`${AUTHOR}\0Word`, 'utf16le')) }, 'names its author'],
      [{ ...parts, 'word/document.xml': String(parts['word/document.xml']).replace('</w:body>', field) }, 'names a folder'],
      [{ ...parts, 'word/media/image2.emf': windowsDrawing(Buffer.from(`${FOLDER}\\data.csv\0`)) }, 'names a folder'],
      [{ ...parts, 'word/embeddings/oleObject1.bin': object }, 'a type the importer cannot clean'],
      [sheetParts(`<f>HYPERLINK("${FOLDER}\\raw.csv","raw")</f><v>raw</v>`), 'names a folder'],
      [sheetParts('<v>1</v>', { 'xl/workbook.xml': String(sheetParts('')['xl/workbook.xml']).replace('</workbook>', names) }), 'names a folder'],
      [{ ...parts, 'word/media/image2.svg': drawn }, 'a drawing with metadata'],
      [{ ...parts, 'word/media/image2.svg': pasted }, 'a picture written into a drawing'],
      [{ ...parts, 'word/media/image2.webp': await photo(8, 8).withExif(EXIF).webp().toBuffer() }, 'a type the importer cannot clean'],
      [{ ...parts, 'word/media/image2.tiff': await photo(8, 8).withExif(EXIF).tiff().toBuffer() }, 'a type the importer cannot clean'],
      [{ ...parts, 'word/media/image2.gif': await sharp(await drawing(8, 8)).gif().toBuffer() }, 'a type the importer cannot clean'],
      [{ ...parts, '_xmlsignatures/sig1.xml': '<Signature/>' }, 'is signed'],
      // A quote that is missing makes the author's name part of something else.
      [{ ...parts, 'word/comments.xml': String(parts['word/comments.xml']).replace('w:id="0"', 'w:id=0"') }, 'is damaged'],
    ];
    for (const [change, why] of cases) {
      const [name, kind] = 'xl/workbook.xml' in change ? ['data.xlsx', 'file'] : ['report.docx', 'document'];
      const { reason, stored } = await importDocument(await zipOf(change), name, { ...document, kind });
      expect(reason, why).toContain(why);
      expect(stored).toBeNull();
    }
  });
});

describe('a video and a model', () => {
  it('copies the frames of a video and leaves the place, the person, and the device behind', async () => {
    const source = await phoneVideo();
    expect([source.includes(AUTHOR), source.includes('37.3496')]).toEqual([true, true]);
    const setup = new Setup().add('clip.mov', source, { kind: 'video', target: { type: 'site' }, use: 'hero', alt: 'A clip' });
    const report = await setup.run();
    expect(report.imported.map(({ src }) => src)).toEqual(['/media/site/clip.mp4']);
    const bytes = setup.media('/media/site/clip.mp4');
    expectClean(bytes);
    expect(bytes.includes('37.3496')).toBe(false);
    expect(bytes.includes(Buffer.from([0x82, 0x49, 0x83, 0x42, 0, 0, 0xf0, 0, 0xf6, 2]))).toBe(true);
    expect(setup.read('site').settings).toMatchObject({ heroMode: 'drawing', heroMedia: { kind: 'video', src: '/media/site/clip.mp4' } });
  });

  it('reads the names in a GLB model as they are meant, however they are written', async () => {
    const written = (scene: Json) => glb(JSON.stringify({ asset: { version: '2.0' }, ...scene }).replace('Z', '\\u005a'));
    const model = { kind: 'model', use: 'evidence', title: 'A part', credit: 'own' };
    const setup = new Setup().add('value.glb', written({ nodes: [{ name: 'Zebulon_Quux' }] }), model).add('field.glb', written({ extensions: { Zebulon_Quux: {} } }), model);
    const why = 'Its file, its scene: Matches private term 1 in CONTENT_BLOCKLIST.';
    expect(reasons(await setup.run({ env: { CONTENT_BLOCKLIST: 'Zebulon Quux' } }))).toEqual({ 'ev-0001': why, 'ev-0002': why });
  });

  it('takes a GLB model as it is, unless it says more than its shape', async () => {
    const asset = { version: '2.0' };
    const source = glb({ asset }, await drawing(16, 16));
    const setup = new Setup().add('part.glb', source, { kind: 'model', target: { type: 'site' }, use: 'hero' });
    expect((await setup.run()).imported).toHaveLength(1);
    expect(setup.read('site').settings.heroModel).toEqual({ kind: 'model', src: '/media/site/part.glb' });
    expect(setup.media('/media/site/part.glb').equals(source)).toBe(true);
    const tagged = [
      glb({ asset: { ...asset, copyright: AUTHOR } }),
      glb({ asset, nodes: [{ name: 'Macintosh HD:Users:ada:part' }] }),
      glb({ asset }, await sharp(await drawing(16, 16)).withExif(EXIF).png().toBuffer()),
      glb({ asset }, await photo(16, 16).withExif(EXIF).jpeg().toBuffer()),
      glb({ asset }, await photo(16, 16).withExif(EXIF).webp().toBuffer()),
      // Data after the scene that no part of it names, or that only a list names, and a third part.
      glb({ asset, buffers: [{ byteLength: 4 }] }, undefined, Buffer.from('Ada!')),
      glb({ asset, buffers: [{ byteLength: 4 }], bufferViews: [{ buffer: 0, byteLength: 4 }] }, undefined, Buffer.from('Ada!')),
      glb({ asset }, undefined, undefined, Buffer.from(AUTHOR)),
      glb({ asset, images: [{ uri: 'bench.png' }] }),
    ];
    for (const bytes of tagged) {
      write(setup.evidence, 'files/part.glb', bytes);
      const report = await setup.run();
      expect([ids(report.waiting), setup.media('/media/site/part.glb').equals(source)]).toEqual([['ev-0001'], true]);
    }
  });
});

describe('the words of a stored document', () => {
  it('are read as it is served, with what an import would have cleaned, and for a file it would refuse', async () => {
    const said = async (bytes: Buffer, name: string) => JSON.stringify(await wordsOfDocument(bytes, name));
    const parts = await wordParts();
    expect(await said(pdf(pdfReport(), `/Info << /Author (${AUTHOR}) >>`), 'a.pdf')).toContain(AUTHOR);
    expect(await said(pdf({ ...pdfReport(), 6: '<< /Type /Sig /ByteRange [0 1 2 3] >>' }), 'a.pdf')).toContain(PDF_TEXT);
    // What an import would cut, and an object that no page uses.
    expect(await said(pdf({ ...pdfReport(), 6: `<< /Producer (A program) /By (${AUTHOR}) >>` }), 'a.pdf')).toContain(AUTHOR);
    // XMP that does not call itself so.
    const block = { 6: '<< /Metadata 7 0 R >>', 7: { dict: '', data: Buffer.from(`<by>${AUTHOR}</by>`, 'utf16le') } };
    expect(await said(pdf({ ...pdfReport(), ...block }), 'a.pdf')).toContain(AUTHOR);
    expect(await said(await zipOf(parts), 'a.docx')).toContain(AUTHOR);
    const inside = { ...parts, 'word/embeddings/a.pdf': pdf(pdfReport()), 'word/media/a.gif': await sharp(await drawing(8, 8)).gif().toBuffer() };
    expect(await said(await zipOf(inside), 'a.docx')).toContain(PDF_TEXT);
    expect(await said(await zipOf({ ...parts, 'word/notes.xml': Buffer.from(`<w>${PDF_TEXT}</w>`, 'utf16le').swap16() }), 'a.docx')).toContain(PDF_TEXT);
    expect(await wordsOfDocument(Buffer.from('%PDF-1.7 cut'), 'a.pdf')).toBeNull();
    for (const encoded of [Buffer.from(`\ufeff${AUTHOR}`, 'utf16le'), Buffer.from(`\ufeff${AUTHOR}`, 'utf16le').swap16(), Buffer.from(`Caf\xe9, ${AUTHOR}`, 'latin1')]) {
      expect(await said(encoded, 'a.csv')).toContain(AUTHOR);
    }
    expect(['a.pdf', 'b.DOCX', 'c.webp', 'd.glb'].map(isDocument)).toEqual([true, true, false, false]);
  });

  it('come with the names of what could not be read', async () => {
    const unread = async (bytes: Buffer, name: string) => (await wordsOfDocument(bytes, name))?.unread;
    const parts = await wordParts();
    const signed = { ...pdfReport(), 1: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [7 0 R] >> >>', 7: '<< /FT /Sig /T (s) /V << /Type /Sig /ByteRange [0 1 2 3] /Contents <00> >> >>' };
    const photo = await sharp(await drawing(8, 8)).withExif({ IFD0: { Artist: AUTHOR } }).jpeg().toBuffer();
    expect(await unread(pdf(pdfReport()), 'a.pdf')).toEqual([]);
    expect(await unread(pdf(signed), 'a.pdf')).toEqual(['some of what stands beside its pages']);
    expect(await unread(pdf({ ...pdfReport(), 6: '<< /Length 3 >>\nstream\nabc\nendstream' }), 'a.pdf')).toEqual(['unused data']);
    expect(await unread(await zipOf({ ...parts, 'word/media/a.jpg': photo, 'word/media/a.gif': Buffer.from('GIF89a') }), 'a.docx')).toEqual(['EXIF in a picture', 'a file inside it']);
    expect(await unread(Buffer.from(AUTHOR, 'utf16le'), 'a.txt')).toEqual(['a text in an encoding that it does not name']);
  });
});

describe('the network and the report', () => {
  it('never calls the network', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', (address: unknown) => {
      calls.push(String(address));
      throw new Error('No network in this test.');
    });
    for (const client of [http, https]) {
      for (const method of ['request', 'get'] as const) {
        vi.spyOn(client, method).mockImplementation(((address: unknown) => {
          calls.push(String(address));
          throw new Error('No network in this test.');
        }) as never);
      }
    }
    const setup = new Setup()
      .add('a.png', await drawing())
      .add('b.pdf', pdf({ ...pdfReport(), 6: INFO }, '/Info 6 0 R'), document)
      .add('c.docx', await zipOf(await wordParts()), document)
      .add('d.mp4', await phoneVideo(), { kind: 'video' });
    const report = await setup.run();
    expect([ids(report.imported).length, calls]).toEqual([4, []]);
  });

  it('lists the visible pages with no cover, what an item could not say, and files nothing uses', async () => {
    const setup = new Setup([page('test-page'), page('bare-page'), page('hidden-page', { visible: false })])
      .add('a.png', await drawing(), { use: 'cover', credit: 'team' })
      .add('b.txt', 'Words', { ...document, kind: 'file' })
      .add('c.pdf', pdf({ ...pdfReport(), 4: { dict: '', data: Buffer.from('0 0 9 9 re f') } }), { ...document, target: { type: 'project', slug: 'bare-page' } });
    const first = formatReport(await setup.run());
    expect(first).toContain('look at it yourself, no check can read it: page 1, which has no text');
    expect(first).toMatch(/3 imported, 0 updated, 0 unchanged, 0 left as changed on the site, 0 skipped, 0 waiting/);
    expect(first).toContain('no alt text: describe it in the admin');
    expect(first).toContain('not used here: credit');
    expect(first).toMatch(/Visible pages with no cover \(1\):\n {2}bare-page$/);
    expect(first).toContain('CONTENT_BLOCKLIST is not set here');

    fs.renameSync(path.join(setup.evidence, 'files/b.txt'), path.join(setup.evidence, 'files/c.txt'));
    setup.items[1].file = 'files/c.txt';
    const second = await setup.run();
    expect(second.updated.map(({ id, changes }) => [id, changes])).toEqual([['ev-0002', ['src', 'the file']]]);
    expect(second.unused).toEqual(['/media/test-page/b.txt']);
    expect(setup.page.evidence).toHaveLength(1);
  });

  it('runs from the command line under plain Node', async () => {
    const setup = new Setup().add('a.png', await drawing(), { alt: 'A drawing' });
    write(setup.evidence, 'manifest.json', JSON.stringify({ manifestVersion: 1, items: setup.items }));
    const { CONTENT_BLOCKLIST: _terms, CI: _ci, VERCEL: _vercel, ...env } = process.env;
    const run = (...args: string[]) =>
      spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/evidence-import.mjs', ...args], { cwd: REPOSITORY, encoding: 'utf8', env });
    // Without the private terms it stops, unless it is told to go on.
    const stopped = run(setup.evidence, '--root', setup.root);
    expect([stopped.status, stopped.stdout, setup.gallery]).toEqual([1, '', []]);
    expect(stopped.stderr).toContain('--without-private-terms');
    const done = run(setup.evidence, '--root', setup.root, '--without-private-terms');
    expect([done.status, done.stderr]).toEqual([0, '']);
    expect(done.stdout).toContain('1 imported');
    expect(setup.gallery).toHaveLength(1);
    expect(run(setup.evidence, '--public').status).toBe(2);
    expect(run(path.join(setup.evidence, 'files'), '--root', setup.root).stderr).toContain('manifest.json cannot be read');
  }, 60_000);
});
