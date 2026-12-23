/**
 * Schema 3.1 (ARCHITECTURE_R4.md section 3): page kinds, courses, evidence on pages and on honors
 * entries. The additions are optional, so content written before them validates unchanged.
 */
import { describe, expect, it } from 'vitest';
import rulesFile from '../content-rules.public.json';
import { PROJECT_KEY_ORDER } from '../components/admin/projects/logic';
import { readContentDir } from '../lib/content';
import { parseRepoUrl } from '../lib/github-repo';
import { compileRules, lintContent, validateContent, type Finding, type RawContent } from '../lib/lint';
import { isBlobUrl } from '../lib/media';
import {
  COURSE_DOMAINS,
  EVIDENCE_CREDITS,
  EVIDENCE_KINDS,
  EvidenceItemSchema,
  isCoursePage,
  PAGE_KINDS,
  pageKind,
  ProjectSchema,
  SiteSchema,
} from '../lib/schema';

type Json = Record<string, any>;

const rules = compileRules(rulesFile);
const BLOB = 'https://store.public.blob.vercel-storage.com';

const project = (): Json =>
  structuredClone(readContentDir().projects.find((p) => (p.data as Json).slug === 'smart-plant-care')!.data as Json);

/** A lab entry with the shape the handoff's entries have. */
const lab = (change: Json = {}): Json => ({
  ...project(),
  kind: 'lab',
  course: { code: 'TEST 1L', title: 'A test course', term: 'Fall 2024', tools: [] },
  domain: 'Circuits and electronics',
  ...change,
});

const report = (change: Json = {}): Json => ({
  id: 'ev-9001',
  kind: 'document',
  media: { kind: 'document', src: '/media/test/report.pdf' },
  title: 'A test report',
  credit: 'coursework',
  ...change,
});

/** [path, message] of every issue the page schema finds. */
function issues(page: Json): [string, string][] {
  return (ProjectSchema.safeParse(page).error?.issues ?? []).map((issue) => [issue.path.join('.'), issue.message]);
}
const paths = (page: Json): string[] => issues(page).map(([path]) => path);

/** Every finding of the whole check after `change` edits a copy of the live content. */
function check(change: (site: Json, page: Json) => void): Finding[] {
  const raw: RawContent = structuredClone(readContentDir());
  const page = raw.projects.find((p) => (p.data as Json).slug === 'smart-plant-care')!.data as Json;
  change(raw.site.data as Json, page);
  const { content, findings } = validateContent(raw, { SiteSchema, ProjectSchema });
  return content ? lintContent(content, { rules, blocklist: [] }) : findings;
}

describe('the live content', () => {
  const { site, projects } = readContentDir();

  it.each(projects.map((p) => [p.file, p.data as Json]))('%s validates, and parsing it changes nothing', (_file, data) => {
    expect(ProjectSchema.parse(data)).toStrictEqual(data);
  });

  it('site.json validates, and parsing it adds only the hero model kind it always added', () => {
    const data = site.data as Json;
    const parsed = SiteSchema.parse(data);
    const { heroModel } = data.settings;
    const settings = { ...data.settings, ...(heroModel ? { heroModel: { kind: 'model', ...heroModel } } : {}) };
    expect(parsed).toStrictEqual({ ...data, settings });
    expect(parsed.schemaVersion).toBe(3);
  });
});

describe('the kind of a page', () => {
  it('is project unless the page names another', () => {
    expect(pageKind({})).toBe('project');
    expect(PAGE_KINDS.map((kind) => pageKind({ kind }))).toEqual([...PAGE_KINDS]);
    expect(PAGE_KINDS.filter((kind) => isCoursePage({ kind }))).toEqual(['lab', 'coursework']);
    expect(isCoursePage({})).toBe(false);
  });

  it('is one of four', () => {
    expect(paths({ ...project(), kind: 'project' })).toEqual([]);
    expect(paths({ ...project(), kind: 'competition' })).toEqual([]);
    expect(paths(lab())).toEqual([]);
    expect(paths(lab({ kind: 'coursework' }))).toEqual([]);
    expect(paths({ ...project(), kind: 'thesis' })).toEqual(['kind']);
  });
});

describe('a course', () => {
  it.each(['lab', 'coursework'])('is required on a %s page', (kind) => {
    const page = lab({ kind });
    delete page.course;
    expect(paths(page)).toEqual(['course']);
  });

  it.each([undefined, 'project', 'competition'])('is refused on a page of kind %s', (kind) => {
    expect(paths({ ...lab(), kind })).toEqual(['course']);
  });

  it('needs a code, a title, and a term with words in them; its tools are optional', () => {
    expect(paths(lab({ course: { code: ' ', title: '', term: '\t' } }))).toEqual(['course.code', 'course.title', 'course.term']);
    expect(paths(lab({ course: { code: 'TEST 1L', title: 'A test course' } }))).toEqual(['course.term']);
    expect(paths(lab({ course: { code: 'TEST 1L', title: 'A test course', term: 'Fall 2024' } }))).toEqual([]);
    expect(paths(lab({ course: { code: 'TEST 1L', title: 'A test course', term: 'Fall 2024', grade: 'x' } }))).toEqual(['course']);
  });

  it('puts the page in one of the eight groups of /labs, while a project names any domain', () => {
    expect(COURSE_DOMAINS).toHaveLength(8);
    for (const domain of COURSE_DOMAINS) expect(paths(lab({ domain })), domain).toEqual([]);
    expect(paths(lab({ domain: 'Circuits & electronics' }))).toEqual(['domain']);
    expect(paths(lab({ domain: '' }))).toEqual(['domain']);
    expect(paths({ ...project(), domain: 'Anything' })).toEqual([]);
  });
});

describe('an evidence item', () => {
  const base = { id: 'ev-1', title: 'A test item', credit: 'own' };
  const media: Json = {
    image: { kind: 'image', src: '/media/test/a.webp', alt: 'A test picture' },
    document: { kind: 'document', src: '/media/test/a.pdf' },
    model: { kind: 'model', src: '/media/test/a.glb' },
    video: { kind: 'video', src: '/media/test/a.mp4' },
    file: { src: '/media/test/a.zip' },
  };
  const source = (kind: string): Json => (media[kind] ? { media: media[kind] } : { url: 'https://example.com/a' });
  const valid = (item: Json) => EvidenceItemSchema.safeParse(item).success;

  it('is one of seven kinds: five hold a media reference, two hold an address', () => {
    expect(EVIDENCE_KINDS).toHaveLength(7);
    for (const kind of EVIDENCE_KINDS) {
      expect(valid({ ...base, kind, ...source(kind) }), kind).toBe(true);
      expect(valid({ ...base, kind }), `${kind} with neither`).toBe(false);
      const other = media[kind] ? { url: 'https://example.com/a' } : { media: media.image };
      expect(valid({ ...base, kind, ...other }), `${kind} with the other`).toBe(false);
    }
    expect(valid({ ...base, kind: 'audio', media: { kind: 'audio', src: '/media/test/a.mp3' } })).toBe(false);
  });

  it('holds the kind of media its viewer opens; a video may be an embed, and a file any type or none', () => {
    for (const kind of ['image', 'document', 'model', 'video']) {
      for (const [name, ref] of Object.entries(media)) {
        expect(valid({ ...base, kind, media: ref }), `${kind} with ${name}`).toBe(name === kind);
      }
    }
    expect(valid({ ...base, kind: 'video', media: { kind: 'embed', src: 'https://youtu.be/abcdefghijk' } })).toBe(true);
    for (const ref of Object.values(media)) expect(valid({ ...base, kind: 'file', media: ref })).toBe(true);
  });

  it('is credited in one of five ways, always', () => {
    expect(EVIDENCE_CREDITS).toHaveLength(5);
    for (const credit of EVIDENCE_CREDITS) expect(valid({ ...report(), credit })).toBe(true);
    expect(valid({ ...report(), credit: 'friend' })).toBe(false);
    expect(valid({ ...report(), credit: undefined })).toBe(false);
  });

  it('needs an id and a title; the caption, the date, and the download are optional', () => {
    expect(valid(report({ caption: 'A caption', date: '2024-10-02', download: true }))).toBe(true);
    expect(valid(report({ id: '' }))).toBe(false);
    expect(valid(report({ title: '  ' }))).toBe(false);
    expect(valid(report({ download: 'yes' }))).toBe(false);
    expect(valid(report({ release: 'yes' }))).toBe(false);
  });
});

describe('the evidence of a page', () => {
  it('is allowed on every kind of page', () => {
    expect(paths({ ...project(), evidence: [report({ credit: 'own' })] })).toEqual([]);
    expect(paths(lab({ evidence: [report()] }))).toEqual([]);
    expect(paths(lab({ evidence: [] }))).toEqual([]);
  });

  it('uses an id once, so an import finds the one item to update', () => {
    expect(paths(lab({ evidence: [report(), report({ id: 'ev-9002' }), report()] }))).toEqual(['evidence.2.id']);
  });

  it('never credits a report on a lab or coursework page as own or team work', () => {
    for (const kind of ['lab', 'coursework']) {
      const refused = EVIDENCE_CREDITS.filter((credit) => paths(lab({ kind, evidence: [report({ credit })] })).includes('evidence.0.credit'));
      expect(refused, kind).toEqual(['own', 'team']);
    }
    // A report is one whatever row shows it.
    for (const media of [{ kind: 'document', src: '/media/test/a' }, { src: '/media/test/A.PDF' }, { src: '/media/test/a.docx?download=1' }]) {
      expect(paths(lab({ evidence: [report({ kind: 'file', media, credit: 'own' })] })), media.src).toEqual(['evidence.0.credit']);
    }
    expect(paths(lab({ evidence: [report({ kind: 'file', media: { src: '/media/test/model.m' }, credit: 'own' })] }))).toEqual([]);
    expect(paths({ ...project(), evidence: [report({ kind: 'file', credit: 'own' })] })).toEqual([]);
    // A photo of the bench is the owner's own work, on a lab page too.
    const photo = { id: 'ev-1', kind: 'image', media: { kind: 'image', src: '/media/test/a.webp', alt: 'A test picture' }, title: 'The bench', credit: 'own' };
    expect(paths(lab({ evidence: [photo] }))).toEqual([]);
  });
});

describe('the evidence of an honors entry', () => {
  const withEvidence = (evidence: Json[]) =>
    check((site) => {
      site.honors[0].evidence = evidence;
    }).filter((f) => f.path.startsWith('honors[0]'));

  it('is a list of what the lightbox opens: pictures, videos, and 3D models', () => {
    expect(
      withEvidence([
        { kind: 'image', src: '/media/test/a.webp', alt: 'A test certificate' },
        { kind: 'video', src: '/media/test/a.mp4' },
        { kind: 'embed', src: 'https://youtu.be/abcdefghijk' },
        { kind: 'model', src: '/media/test/a.glb' },
      ]),
    ).toEqual([]);
    for (const [kind, src] of [['document', '/media/test/a.pdf'], ['audio', '/media/test/a.mp3']]) {
      expect(withEvidence([{ kind, src }])).toEqual([expect.objectContaining({ rule: 'SCHEMA', path: 'honors[0].evidence[0].kind' })]);
    }
  });
});

describe('the content check on evidence', () => {
  const evidenceFindings = (evidence: Json[], severity: Finding['severity'] = 'error') =>
    check((_site, page) => {
      page.evidence = evidence;
    })
      .filter((f) => f.path.startsWith('evidence') && f.severity === severity)
      .map((f) => [f.rule, f.path]);
  const link = (url: string, kind = 'link'): Json => ({ id: 'ev-1', kind, url, title: 'A test link', credit: 'own' });

  it('accepts files in the repository and in Blob, and an embed', () => {
    expect(
      evidenceFindings([
        report(),
        report({ id: 'ev-2', media: { kind: 'document', src: `${BLOB}/test/report.pdf`, store: 'blob' } }),
        { id: 'ev-3', kind: 'video', media: { kind: 'embed', src: 'https://vimeo.com/12345678' }, title: 'A test video', credit: 'team' },
      ]),
    ).toEqual([]);
  });

  it.each(['https://example.com/report.pdf', '/dev/samples/report.pdf', 'http://store.public.blob.vercel-storage.com/a.pdf', 'media/test/report.pdf'])(
    'refuses a file the site does not host: %s',
    (src) => {
      expect(evidenceFindings([report({ media: { kind: 'document', src } })])).toContainEqual(['EVIDENCE', 'evidence[0].media.src']);
      // A file row's reference may have no kind, so only this check sees it.
      expect(evidenceFindings([{ ...report(), kind: 'file', media: { src } }])).toContainEqual(['EVIDENCE', 'evidence[0].media.src']);
    },
  );

  it('refuses a poster from another host, and a certificate too', () => {
    const src = '/media/test/a.mp4';
    const poster = 'https://example.com/a.webp';
    const video = { id: 'ev-1', kind: 'video', media: { kind: 'video', src, poster }, title: 'A test video', credit: 'own' };
    expect(evidenceFindings([video])).toEqual([['EVIDENCE', 'evidence[0].media.poster']]);
    const honors = check((site) => {
      site.honors[0].evidence = [{ kind: 'image', src: poster, alt: 'A test certificate' }];
    });
    expect(honors).toContainEqual(expect.objectContaining({ rule: 'EVIDENCE', path: 'honors[0].evidence[0].src' }));
  });

  it('tells Blob from other hosts as lib/media.ts does', () => {
    for (const src of [`${BLOB}/a.pdf`, 'https://blob.vercel-storage.com/a.pdf', 'https://x.public.blob.vercel-storage.com.example.com/a.pdf']) {
      expect(evidenceFindings([report({ media: { kind: 'document', src } })]).length === 0, src).toBe(isBlobUrl(src));
    }
  });

  it('takes a repository only by an address its card can read', () => {
    const addresses = [
      'https://github.com/Owner/Name',
      'https://github.com/Owner/Name/',
      'https://github.com/Owner/name.with-dots_1',
      'https://github.com/Owner',
      'https://github.com/Owner/Name/tree/main',
      'https://github.com/Owner/Name.git',
      'https://github.com/Owner/Name?tab=readme',
      'https://github.com/-Owner/Name',
      'https://github.com/Ow--ner/Name',
      `https://github.com/${'a-'.repeat(19)}b/Name`,
      `https://github.com/${'a-'.repeat(20)}b/Name`,
      'https://github.com/Owner/..',
      'http://github.com/Owner/Name',
      'https://gitlab.com/Owner/Name',
      'Owner/Name',
    ];
    for (const url of addresses) {
      expect(evidenceFindings([link(url, 'repo')]).length === 0, url).toBe(parseRepoUrl(url) !== null);
    }
  });

  it('takes a link only to an https address or a path on this site', () => {
    for (const url of ['https://example.com/results', '/projects/raven']) expect(evidenceFindings([link(url)]), url).toEqual([]);
    for (const url of ['http://example.com', 'javascript:alert(1)', 'mailto:a@example.com', 'example.com', '//example.com']) {
      expect(evidenceFindings([link(url)]), url).toEqual([['EVIDENCE', 'evidence[0].url']]);
    }
    expect(evidenceFindings([link('/projects/no-such-page')], 'warning')).toEqual([['INTERNAL-LINK', 'evidence[0].url']]);
  });

  it.each([
    'https://drive.google.com/file/d/1',
    'https://docs.google.com/document/d/1',
    'https://drive.usercontent.google.com/download?id=1',
    'https://www.dropbox.com/s/1/a.pdf',
    'https://dl.dropboxusercontent.com/s/1/a.pdf',
    'https://db.tt/1',
  ])('never links a cloud drive: %s', (url) => {
    expect(evidenceFindings([link(url)])).toHaveLength(1);
  });

  it('warns about an item with no file or address yet, and does not refuse it', () => {
    const items = [report({ media: { kind: 'document', src: '' } }), { ...link(' '), id: 'ev-2' }];
    expect(evidenceFindings(items)).toEqual([]);
    expect(evidenceFindings(items, 'warning')).toEqual([
      ['EVIDENCE', 'evidence[0].media.src'],
      ['EVIDENCE', 'evidence[1].url'],
    ]);
  });

  it('runs the content rules over every word of an item', () => {
    const dash = String.fromCharCode(0x2014);
    const media = { kind: 'document', src: '/media/test/report.pdf', alt: `alt ${dash}` };
    const found = evidenceFindings([report({ title: `title ${dash}`, caption: `caption ${dash}`, date: `date ${dash}`, media })]);
    expect(found.filter(([rule]) => rule === 'DASH').map(([, path]) => path).sort()).toEqual([
      'evidence[0].caption',
      'evidence[0].date',
      'evidence[0].media.alt',
      'evidence[0].title',
    ]);
  });
});

describe('the admin', () => {
  it('writes a page in the order of the schema', () => {
    expect(PROJECT_KEY_ORDER).toEqual(Object.keys(ProjectSchema.shape));
  });
});
