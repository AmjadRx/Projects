#!/usr/bin/env node
/**
 * The end-to-end tests of what the site can show and its own content does not hold today
 * (ARCHITECTURE_R4.md section 9: "each viewer inside Evidence"). It copies content/ to a temporary
 * folder, adds a page with every kind of evidence, gives three honors entries certificates or a
 * picture, and marks two pages as competitions; builds the site from that copy; and runs the specs
 * that read their expectations from the content on it, in the suite's own way.
 *
 * The files are the viewers' samples in public/dev/samples/. The build is `next build` alone, into
 * .next-e2e-kinds, so it needs no secret; the checks around it run on the site's own build. The
 * server is on port 3703 unless E2E_PORT names another.
 *
 * Usage: npm run test:e2e:kinds
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIST = '.next-e2e-kinds';
const SLUG = 'every-kind';

const sample = (file) => `/dev/samples/${file}`;
const picture = (file, alt, caption) => ({ kind: 'image', src: sample(file), alt, ...(caption ? { caption } : {}) });

/** One item of each kind, and the cases that differ inside a kind: a caption, a download, a long title. */
const EVIDENCE = [
  { kind: 'image', media: picture('photo-wide.webp', 'A wide sample photo'), title: 'A wide picture', caption: 'With a caption of its own.', credit: 'own', date: '2025-04-02' },
  { kind: 'image', media: picture('photo-tall.webp', 'A tall sample photo'), title: 'A tall picture', credit: 'team' },
  { kind: 'document', media: { kind: 'document', src: sample('document.pdf') }, title: 'A PDF offered for download', caption: 'A caption under the title.', credit: 'issued', download: true },
  { kind: 'document', media: { kind: 'document', src: sample('document.docx') }, title: 'A Word document', credit: 'team-coursework' },
  { kind: 'model', media: { kind: 'model', src: sample('model.glb'), poster: sample('model-poster.webp'), alt: 'A sample model' }, title: 'A model', credit: 'own', download: true },
  { kind: 'video', media: { kind: 'video', src: sample('clip.mp4'), poster: sample('clip-poster.webp'), captions: sample('clip.vtt') }, title: 'A video', credit: 'coursework' },
  { kind: 'file', media: { src: sample('data.csv') }, title: 'A data file', caption: 'Rows and columns.', credit: 'own', download: true },
  { kind: 'file', media: { src: sample('box.step') }, title: 'A file with a title long enough to run over more than one line on a phone', credit: 'own' },
  { kind: 'repo', url: 'https://github.com/nodejs/node', title: 'A repository', credit: 'own' },
  { kind: 'link', url: 'https://example.com/results', title: 'A results page', caption: 'On another site.', credit: 'issued' },
  { kind: 'link', url: '/about', title: 'Another page of this site', credit: 'own' },
].map((item, i) => ({ id: `sample-${i + 1}`, ...item }));

function writeContent(dir) {
  fs.cpSync(path.join(root, 'content'), dir, { recursive: true });
  const edit = (file, change) => {
    const full = path.join(dir, file);
    const data = JSON.parse(fs.readFileSync(full, 'utf8'));
    change(data);
    fs.writeFileSync(full, JSON.stringify(data, null, 2));
  };
  const projects = fs
    .readdirSync(path.join(dir, 'projects'))
    .map((name) => JSON.parse(fs.readFileSync(path.join(dir, 'projects', name), 'utf8')))
    .filter((page) => page.visible && (page.kind ?? 'project') === 'project')
    .sort((a, b) => a.order - b.order);
  for (const { slug } of projects.slice(-2)) edit(`projects/${slug}.json`, (page) => Object.assign(page, { kind: 'competition' }));
  const page = {
    slug: SLUG,
    visible: true,
    title: 'Every kind of evidence',
    subtitle: 'A page for the tests',
    role: '',
    timeframe: '',
    status: 'completed',
    featured: false,
    order: 900,
    domain: 'Tests',
    tags: [],
    cover: { kind: 'image', src: '', alt: '' },
    links: [],
    pitch: 'One of each kind of evidence, from the samples the viewers are tested with.',
    highlights: [],
    blocks: [],
    evidence: EVIDENCE,
  };
  fs.writeFileSync(path.join(dir, 'projects', `${SLUG}.json`), JSON.stringify(page, null, 2));
  edit('site.json', (site) => {
    const [one, two, three] = site.honors;
    one.evidence = [picture('photo-wide.webp', 'A sample certificate')];
    two.evidence = [picture('photo-wide.webp', 'A sample certificate', 'One'), picture('photo-tall.webp', 'Another certificate', 'Two')];
    three.evidence = [picture('photo-tall.webp', 'A sample logo')];
  });
}

/** Runs a Node program of the repository with this environment added. Returns its exit code. */
function run(program, args, env) {
  const { status } = spawnSync(process.execPath, [path.join(root, 'node_modules', ...program), ...args], {
    cwd: root,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', ...env },
    stdio: 'inherit',
  });
  return status ?? 1;
}

const content = fs.mkdtempSync(path.join(os.tmpdir(), 'every-kind-'));
const tsconfig = path.join(root, 'tsconfig.json');
const kept = fs.readFileSync(tsconfig);
let code = 1;
try {
  writeContent(content);
  code = run(['next', 'dist', 'bin', 'next'], ['build'], { SITE_CONTENT_DIR: content, NEXT_DIST_DIR: DIST });
  // `next build` with a folder of its own adds that folder's types to the file.
  if (!fs.readFileSync(tsconfig).equals(kept)) fs.writeFileSync(tsconfig, kept);
  if (code === 0) {
    const specs = ['evidence', 'labs', 'axe', 'contrast', 'layout', 'console'].map((name) => `${name}.spec`);
    const titles = `evidence, |the register|the kinds|${SLUG}|about \\(|projects \\(|labs \\(`;
    code = run(['@playwright', 'test', 'cli.js'], ['test', ...specs, '--grep', titles], {
      SITE_CONTENT_DIR: content,
      E2E_REUSE_BUILD: '1',
      E2E_DIST_DIR: DIST,
      E2E_PORT: process.env.E2E_PORT || '3703',
    });
  }
} finally {
  fs.rmSync(content, { recursive: true, force: true });
}
process.exit(code);
