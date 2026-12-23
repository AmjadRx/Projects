#!/usr/bin/env node
/**
 * The evidence importer (ARCHITECTURE_R4.md sections 2 and 5):
 *
 *   npm run evidence:import -- <path to handoff/evidence> [--private-repository] [--without-private-terms]
 *
 * It reads manifest.json in the folder it is given and brings each released item onto the site: the
 * file, converted and without metadata (./evidence-convert.mjs), into public/media/<slug>/, and a
 * reference to it into the page, the honors entry, or the hero setting that the item names.
 *
 * - An item whose `release` is not exactly "yes" is skipped before its file is looked at. An item
 *   marked `siteOnly` needs --private-repository: the importer never calls the network, so it
 *   cannot ask GitHub, and takes the repository to be public.
 * - An item that fails (a path that leaves the folder, bytes that are not the type of the name,
 *   words the content check refuses, a page that would not validate) is skipped with the reason and
 *   never stops the others.
 * - An import can be repeated. An evidence item is found by its manifest id. A cover, a gallery
 *   picture, and an honors picture have no id, and are found by the address their file gets. Only
 *   the fields the manifest gives are set, and no file is written that would not change.
 * - content/evidence-imports.json records what an import left on the site for each item: its place,
 *   each of its words, and its file. What is different later was changed there since, and stays: a
 *   cover chosen in the admin, a face blurred, better words, a picture taken off. A later import
 *   writes only the words that the manifest has changed, and takes back only its own. It writes over
 *   its own files only, and lists only those as files to delete.
 * - The rules and the private terms are read as scripts/check-content.mjs reads them. They run over
 *   the item's words and the public name of its file, and those that hold for any text over the words
 *   of a document. A hit is reported by its place and its rule, never by the words. Where
 *   CONTENT_BLOCKLIST is not set the command stops: a commit to a public repository stays public,
 *   and the checks after a push come too late. --without-private-terms goes on.
 *
 * The importer reads the given folder and the repository, and writes only content/ and
 * public/media/. `--root <repository directory>` names another repository.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { z } from 'zod';
import { AdminOnly, CONVERTED_IN_ADMIN, convert, storedExtension } from './evidence-convert.mjs';
import { FileProblem } from './evidence-metadata.mjs';
import { samePicture } from './evidence-picture.mjs';
import { hitInWords } from './evidence-words.mjs';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 18)) {
  console.error(`evidence:import needs Node 22.18 or newer to load lib/*.ts directly (this is ${process.versions.node}).`);
  process.exit(1);
}

/** Lets Node load the site's modules as the bundler does: "@/" is the repository, and an import without an extension is the .ts file. */
registerHooks({
  resolve(specifier, context, nextResolve) {
    const own = specifier.startsWith('@/') ? new URL(`../${specifier.slice(2)}`, import.meta.url).href : specifier;
    try {
      return nextResolve(own, context);
    } catch (error) {
      if (!/^(?:\.{1,2}\/|file:)/.test(own) || /\.[cm]?[jt]sx?$/.test(own)) throw error;
      return nextResolve(`${own}.ts`, context);
    }
  },
});

const { EVIDENCE_CREDITS, EVIDENCE_KINDS, MediaRefSchema, ProjectSchema, SiteSchema } = await import('../lib/schema.ts');
const {
  checkText,
  compileRules,
  DEFAULT_SITE_URL,
  formatPath,
  lintContent,
  missingBlocklistIsError,
  parseBlocklist,
  siteHostsOf,
  stringValues,
  validateContent,
} = await import('../lib/lint.ts');
const { BLOB_MAX_BYTES, fileTypeOf, REPO_MAX_BYTES, sanitizeFileName, SITE_FOLDER, sitePathOf } = await import('../lib/storage/rules.ts');
const { formatBytes, isBlobUrl } = await import('../lib/media.ts');
const { blockIdSource } = await import('../components/admin/projects/logic.ts');

const REPOSITORY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE_FILE = 'content/site.json';
const RECORDS_FILE = 'content/evidence-imports.json';
const pageFile = (slug) => `content/projects/${slug}.json`;

/** The order of keys in what is written: the schema's, and for an evidence item that of ARCHITECTURE_R4.md section 3. */
const KEYS = {
  page: Object.keys(ProjectSchema.shape),
  media: Object.keys(MediaRefSchema.shape),
  settings: Object.keys(SiteSchema.shape.settings.shape),
  honor: Object.keys(SiteSchema.shape.honors.element.shape),
  evidence: ['id', 'kind', 'media', 'url', 'title', 'caption', 'credit', 'date', 'download'],
};

// ---------------------------------------------------------------------------------------------
// The manifest
// ---------------------------------------------------------------------------------------------

/** Letters that are safe to print and to keep in content. */
const ITEM_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * An item of the manifest. It is strict, so a slip in a name that decides something ("siteonly")
 * stops the item instead of being passed over.
 */
const Item = z.strictObject({
  id: z.string().regex(ITEM_ID),
  file: z.string().optional(),
  url: z.string().optional(),
  kind: z.enum(EVIDENCE_KINDS),
  target: z.strictObject({
    type: z.enum(['project', 'lab', 'honor', 'site']),
    slug: z.string().optional(),
    match: z.string().optional(),
  }),
  use: z.enum(['cover', 'gallery', 'hero', 'evidence']),
  title: z.string().optional(),
  alt: z.string().optional(),
  caption: z.string().optional(),
  date: z.string().optional(),
  credit: z.enum(EVIDENCE_CREDITS).optional(),
  download: z.boolean().optional(),
  siteOnly: z.boolean().optional(),
  /** What the owner wrote down for himself, such as why an item is on hold. It decides nothing, and no report prints it. */
  note: z.string().optional(),
  release: z.literal('yes'),
});

/** A file of the evidence folder by its path in the manifest: a real file, inside the folder. */
function locate(folder, file) {
  const segments = file.split(/[\\/]/);
  if (/[:\0]/.test(file) || segments.some((segment) => segment === '' || segment === '..')) {
    throw new FileProblem('Its path does not stay inside the evidence folder.');
  }
  let real;
  try {
    real = fs.realpathSync.native(path.join(folder, ...segments));
  } catch {
    throw new FileProblem('Its file is not in the evidence folder.');
  }
  // A link can lead anywhere, whatever its own path says.
  const [first] = path.relative(folder, real).split(path.sep);
  if (first === '..' || path.isAbsolute(path.relative(folder, real))) throw new FileProblem('Its path does not stay inside the evidence folder.');
  if (!fs.statSync(real).isFile()) throw new FileProblem('Its path does not name a file.');
  return real;
}

function readManifest(folder) {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(locate(folder, 'manifest.json'), 'utf8').replace(/^\ufeff/, ''));
  } catch (error) {
    throw new Error(`manifest.json cannot be read: ${error instanceof SyntaxError ? 'it is not valid JSON' : 'it is not in the folder'}.`);
  }
  if (manifest?.manifestVersion !== 1 || !Array.isArray(manifest.items)) {
    throw new Error('manifest.json is not a manifest this importer reads (manifestVersion 1, with a list of items).');
  }
  return manifest.items;
}

// ---------------------------------------------------------------------------------------------
// The content check
// ---------------------------------------------------------------------------------------------

/** CONTENT_BLOCKLIST from the environment, else from .env.local, as scripts/check-content.mjs reads it. */
function readBlocklist(root, env) {
  if (env.CONTENT_BLOCKLIST !== undefined) return env.CONTENT_BLOCKLIST;
  const envFile = path.join(root, '.env.local');
  if (!fs.existsSync(envFile)) return undefined;
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?CONTENT_BLOCKLIST\s*=\s*(.*?)\s*$/.exec(line);
    if (match) return match[1].replace(/^(['"])(.*)\1$/, '$2');
  }
  return undefined;
}

/** A plain setting from the environment, else from .env.local, as scripts/check-content.mjs reads it. */
function readSetting(root, env, name) {
  const clean = (value) => value.trim().replace(/^["']+|["']+$/g, '').trim();
  if (env[name] !== undefined) return clean(env[name]);
  const envFile = path.join(root, '.env.local');
  if (!fs.existsSync(envFile)) return '';
  for (const rawLine of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const line = rawLine.trim().replace(/^export\s+/, '');
    const eq = line.indexOf('=');
    if (eq > 0 && line.slice(0, eq).trim() === name) return clean(line.slice(eq + 1));
  }
  return '';
}

function readCheck(root, env, needsPrivateTerms) {
  const blocklist = parseBlocklist(readBlocklist(root, env));
  if (blocklist.length === 0 && (needsPrivateTerms || missingBlocklistIsError(env))) {
    throw new Error(
      'CONTENT_BLOCKLIST is not set, so private terms cannot be checked and nothing is imported. ' +
        'Set it, for example in .env.local, or add --without-private-terms to import without that check.',
    );
  }
  const url = readSetting(root, env, 'NEXT_PUBLIC_SITE_URL');
  return {
    rules: compileRules(JSON.parse(fs.readFileSync(path.join(REPOSITORY, 'content-rules.public.json'), 'utf8'))),
    blocklist,
    siteHosts: siteHostsOf(/^https?:\/\//.test(url) ? url : DEFAULT_SITE_URL),
    siteRepository: readSetting(root, env, 'GITHUB_REPO') || undefined,
  };
}

/** A finding in words that quote neither the content nor a public rule, whose message may hold what it forbids. */
function describe(check, { path: field, rule, message }) {
  return check.rules.some(({ id }) => id === rule) ? `${field}: the content rule ${rule} refuses it.` : `${field}: ${message}`;
}

/** A name as it is written, and read as words, as the admin checks the name of an upload. */
const asWords = (name) => name.replace(/[-_.]+/g, ' ');

/** True for a text without a private term, as it is written or read as words. */
const isPrintable = (check, text) => checkText(`${text}\n${asWords(text)}`, [], check.blocklist).length === 0;

/** What the report calls an item: its id, or its place in the manifest when the id must not be printed. */
function labelOf(check, raw, index) {
  const { id } = raw ?? {};
  return typeof id === 'string' && ITEM_ID.test(id) && isPrintable(check, id) ? id : `item ${index + 1}`;
}

/** Skips an item when its own words, or the public name of its file, trip a rule or a private term. */
function checkWords(check, item, name) {
  const words = [
    ['id', asWords(item.id)],
    ['title', item.title],
    ['alt', item.alt],
    ['caption', item.caption],
    ['date', item.date],
    ['url', item.url],
    ['target.slug', item.target.slug],
    ['target.match', item.target.match],
    ['file', name],
    ['file', name && asWords(name)],
  ];
  for (const [field, text] of words) {
    const [hit] = text === undefined ? [] : checkText(text, check.rules, check.blocklist);
    if (hit) throw new FileProblem(describe(check, { path: field, ...hit }));
  }
}

/** The rules that hold for any text on the site. The others are about its own claims and its own writing, which a report's are not. */
const FILE_RULES = new Set(['DRIVE-LINK', 'NAME-SPELLING']);

/** Skips a file whose own words hold a private term or trip one of those rules: a report is on the site as much as any page. */
function checkFileWords(check, words) {
  const rules = check.rules.filter(({ id }) => FILE_RULES.has(id));
  const hit = hitInWords(words, { checkText, rules, blocklist: check.blocklist });
  if (hit) throw new FileProblem(`Its file, ${describe(check, hit)}`);
}

// ---------------------------------------------------------------------------------------------
// The content files
// ---------------------------------------------------------------------------------------------

/** Every content file by its path in the repository, as data. */
function readContent(root) {
  const read = (file) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
    } catch {
      throw new Error(`${file} cannot be read. Run "npm run check:content".`);
    }
  };
  const pages = fs.readdirSync(path.join(root, 'content', 'projects')).filter((name) => name.endsWith('.json')).sort();
  const files = [SITE_FILE, ...pages.map((name) => `content/projects/${name}`)];
  return new Map(files.map((file) => [file, read(file)]));
}

/**
 * What the schema or the content check has against one file, or null. Another page that does not
 * validate is left out, since it is not this item's to mend.
 */
function problemIn(content, file, check) {
  const pages = [...content].filter(([other, data]) => other !== SITE_FILE && (other === file || ProjectSchema.safeParse(data).success));
  const { content: valid, findings } = validateContent(
    { site: { file: SITE_FILE, data: content.get(SITE_FILE) }, projects: pages.map(([other, data]) => ({ file: other, data })) },
    { SiteSchema, ProjectSchema },
  );
  const errors = (valid ? lintContent(valid, check) : findings).filter(({ severity }) => severity === 'error');
  const own = errors.find((finding) => finding.file === file);
  if (own) return describe(check, own);
  return valid ? null : 'content/ does not validate. Run "npm run check:content".';
}

/** True when data holds an address in any of its words: a file's own field, a link, or a link in a text. */
const mentions = (data, src) => stringValues(data).some(({ text }) => text.includes(src));

// ---------------------------------------------------------------------------------------------
// What earlier imports did
// ---------------------------------------------------------------------------------------------

/**
 * By manifest id: the place an item went to, the digest of each word the manifest gave it, and the
 * address and the digest of the file it left there. An item whose file the owner uploaded in the
 * admin has the digest of the evidence file (`source`) and of what was uploaded for it (`upload`).
 */
const Records = z.record(
  z.string(),
  z.strictObject({
    place: z.string(),
    words: z.partialRecord(z.enum(['kind', 'url', 'title', 'alt', 'caption', 'credit', 'date', 'download']), z.string()),
    src: z.string().regex(/^\/media\/[\w-]+\/\w[\w.-]*$/).optional(),
    file: z.string().optional(),
    source: z.string().optional(),
    upload: z.string().optional(),
  }),
);

function readRecords(root) {
  const full = path.join(root, RECORDS_FILE);
  if (!fs.existsSync(full)) return new Map();
  try {
    return new Map(Object.entries(Records.parse(JSON.parse(fs.readFileSync(full, 'utf8')))));
  } catch {
    throw new Error(`${RECORDS_FILE} is not as the importer wrote it. Restore it from git.`);
  }
}

const recordsText = (records) => JSON.stringify(Object.fromEntries([...records].sort(([a], [b]) => (a < b ? -1 : 1))), null, 2);

const digest = (data) => crypto.createHash('sha256').update(data).digest('hex').slice(0, 32);
const isText = (ext) => ext === 'csv' || ext === 'txt';

/** The digest of a file. Git may have given a text the line ends of this computer, so those do not count. */
const digestOf = (ext, bytes) => digest(isText(ext) ? bytes.toString('latin1').replace(/\r\n/g, '\n') : bytes);

/** The digest of one word of an item, or undefined for one that is not there. */
const markOf = (value) => (value === undefined ? undefined : digest(JSON.stringify(value)).slice(0, 16));

/** What the manifest says about an item, by field. A field that says nothing is as good as missing. */
const wordsOf = ({ kind, url, title, alt, caption, credit, date, download }) => ({
  kind,
  url,
  title: given(title),
  alt: given(alt),
  caption: given(caption),
  credit,
  date: given(date),
  download: download || undefined,
});

/**
 * What the site has at a place, as a record names it: undefined when the page or the honors entry is
 * not there any more, or goes by another name.
 */
function contentAt(content, place) {
  const [file, kind, ...rest] = place.split(' ');
  const data = content.get(file);
  const part = rest.join(' ');
  if (data === undefined || kind === 'cover') return data?.cover;
  if (kind === 'gallery') return data.blocks;
  if (kind === 'evidence') return data.evidence ?? [];
  if (kind === 'hero') return data.settings[part === 'model' ? 'heroModel' : 'heroMedia'];
  const honor = data.honors.find(({ title }) => title === part);
  return honor && (honor.evidence ?? []);
}

// ---------------------------------------------------------------------------------------------
// Placing a reference
// ---------------------------------------------------------------------------------------------

/** A field of the manifest that says something: a blank one is as good as missing, and no key is written for it. */
const given = (text) => (text?.trim() ? text : undefined);

/**
 * `target` with `fields` set: a new key goes where `order` has it, and an undefined field is left
 * alone. The same object when nothing changes, so an unchanged file is known by its identity.
 */
function withFields(target, fields, order) {
  const entries = Object.entries(target);
  let changed = false;
  for (const [key, value] of Object.entries(fields)) {
    const at = entries.findIndex(([name]) => name === key);
    if (value === undefined || (at !== -1 && isDeepStrictEqual(entries[at][1], value))) continue;
    const next = entries.findIndex(([name]) => order.indexOf(name) > order.indexOf(key));
    if (at !== -1) entries[at] = [key, value];
    else entries.splice(next === -1 ? entries.length : next, 0, [key, value]);
    changed = true;
  }
  return changed ? Object.fromEntries(entries) : target;
}

function without(target, key) {
  if (!Object.hasOwn(target, key)) return target;
  return Object.fromEntries(Object.entries(target).filter(([name]) => name !== key));
}

/**
 * `target` with the words of the manifest that changed since they were last `told`, and without those
 * it has taken back, unless the site says something else there by now.
 */
function withWords(target, { item, told }, names, order) {
  const words = wordsOf(item);
  return names.reduce((out, name) => {
    if (markOf(words[name]) === told[name]) return out;
    if (words[name] !== undefined) return withFields(out, { [name]: words[name] }, order);
    return markOf(out[name]) === told[name] ? without(out, name) : out;
  }, target);
}

/** True for the address in Vercel Blob of a file the admin stored under the item's name, which gets twelve digits at its end. */
const isUpload = ({ target, name }, src = '') =>
  isBlobUrl(src) && src.replace(/-[0-9a-f]{12}(?=\.\w+$)/, '').endsWith(`/${target.folder}/${name}`);

/** True for a reference to the item's file: at the address it gets, at the one it got before, or uploaded in the admin. */
const isItsFile = (file, { src } = {}) => Boolean(src) && (src === file.src || src === file.was?.src || isUpload(file, src));

/**
 * The item's media reference, made from the one that is there. Another address is another file, so
 * what described the old one (its focal point, its poster) goes with it.
 */
function mediaRef(current, file, names = ['alt', 'caption']) {
  if (current?.src === file.src || isUpload(file, current?.src)) return withWords(current, file, names, KEYS.media);
  return withWords({ kind: file.kind, src: file.src }, { ...file, told: {} }, names, KEYS.media);
}

/** A list with an entry added where the manifest has it: after the nearest earlier item it holds, else before the nearest later one. */
function inserted(list, entry, keyOf, order) {
  const keys = list.map(keyOf);
  const at = order.indexOf(keyOf(entry));
  const before = order.slice(0, at).findLast((key) => keys.includes(key));
  const after = order.slice(at + 1).find((key) => keys.includes(key));
  const place = before !== undefined ? keys.indexOf(before) + 1 : after !== undefined ? keys.indexOf(after) : list.length;
  return list.toSpliced(place, 0, entry);
}

/** Every media reference to an item's file inside a value, changed. The value itself when there is none. */
function changeMedia(value, file, change) {
  if (value === null || typeof value !== 'object') return value;
  if (typeof value.kind === 'string' && isItsFile(file, value)) return change(value);
  const entries = Object.entries(value).map(([key, each]) => [key, changeMedia(each, file, change)]);
  if (entries.every(([key, each]) => each === value[key])) return value;
  return Array.isArray(value) ? entries.map(([, each]) => each) : Object.fromEntries(entries);
}

/** True when data shows an item's file in one of its media references. */
const shows = (data, file) => changeMedia(data, file, () => null) !== data;

/** Blocks with the last gallery among them changed, one inside two columns included, or null when there is none. */
function changeLastGallery(blocks, change) {
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const block = blocks[i];
    if (block.type === 'gallery') return blocks.with(i, { ...block, items: change(block.items) });
    if (block.type !== 'twoCol') continue;
    for (const side of ['right', 'left']) {
      const list = changeLastGallery(block[side], change);
      if (list) return blocks.with(i, { ...block, [side]: list });
    }
  }
  return null;
}

/**
 * The places a reference can go. Each gives the data with the reference in it, and the item's own
 * reference before, undefined for a new one, and after. A place for one file also gives any other
 * reference that is there (`other`). `order` is the manifest's order for that place.
 */
const PLACES = {
  cover(page, file) {
    const before = isItsFile(file, page.cover) ? page.cover : undefined;
    const after = mediaRef(before, file);
    return { data: withFields(page, { cover: after }, KEYS.page), before, after, other: before ? undefined : page.cover };
  },

  gallery(page, file, order) {
    const seen = [];
    let blocks = changeMedia(page.blocks, file, (ref) => {
      seen.push([ref, mediaRef(ref, file)]);
      return seen.at(-1)[1];
    });
    // The picture may be on the page more than once. Report a copy that changes, if one does.
    let [before, after] = seen.find(([was, is]) => was !== is) ?? seen[0] ?? [undefined, mediaRef(undefined, file)];
    if (seen.length === 0) {
      const add = (items) => inserted(items, after, ({ src }) => src, order);
      blocks = changeLastGallery(page.blocks, add) ?? [...page.blocks, { id: blockIdSource(page)(), type: 'gallery', items: [after] }];
    }
    return { data: blocks === page.blocks ? page : { ...page, blocks }, before, after };
  },

  evidence(page, file, order) {
    const { item, src } = file;
    const list = page.evidence ?? [];
    const own = list.findIndex(({ id }) => id === item.id);
    // An item that the owner made in the admin for this file has an id of its own there.
    const at = own === -1 ? list.findIndex(({ id, media }) => !order.includes(id) && isItsFile(file, media)) : own;
    const before = list[at];
    // A file the owner chose instead keeps its own kind and description.
    const isChosen = src !== undefined && Boolean(before?.media?.src) && !isItsFile(file, before.media);
    const media = src === undefined || isChosen ? undefined : mediaRef(before?.media, file, ['alt']);
    const names = [...(isChosen ? [] : ['kind']), 'url', 'title', 'caption', 'credit', 'date', 'download'];
    let after = withFields(before ?? {}, { id: item.id, media }, KEYS.evidence);
    after = withWords(after, before ? file : { ...file, told: {} }, names, KEYS.evidence);
    after = without(after, src === undefined ? 'media' : 'url');
    const evidence = before ? list.with(at, after) : inserted(list, after, ({ id }) => id, order);
    return { data: after === before ? page : withFields(page, { evidence }, KEYS.page), before, after };
  },

  honor(site, file, order) {
    const index = site.honors.findIndex(({ title }) => title === file.item.target.match);
    const list = site.honors[index].evidence ?? [];
    const at = list.findIndex((ref) => isItsFile(file, ref));
    const before = list[at];
    const after = mediaRef(before, file);
    const evidence = before ? list.with(at, after) : inserted(list, after, ({ src }) => src, order);
    const honors = site.honors.with(index, withFields(site.honors[index], { evidence }, KEYS.honor));
    return { data: after === before ? site : { ...site, honors }, before, after };
  },

  /** The setting that fits the kind. Which hero the site shows (heroMode) stays the owner's choice. */
  hero(site, file) {
    const key = file.kind === 'model' ? 'heroModel' : 'heroMedia';
    const held = site.settings[key];
    const before = isItsFile(file, held) ? held : undefined;
    const after = mediaRef(before, file);
    const settings = withFields(site.settings, { [key]: after }, KEYS.settings);
    return { data: settings === site.settings ? site : { ...site, settings }, before, after, other: before ? undefined : held };
  },
};

/** The names of the fields that differ between two references or evidence items, those of an item's file among them. */
function changedFields(before = {}, after = {}) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changed = [...keys].filter((key) => !isDeepStrictEqual(before[key], after[key]));
  return changed.flatMap((key) => (key === 'media' ? changedFields(before.media, after.media) : [key]));
}

// ---------------------------------------------------------------------------------------------
// The items
// ---------------------------------------------------------------------------------------------

/** Where an item goes: the content file, the place in it, and the media folder. Skips one that leads nowhere. */
function targetOf(item, content) {
  const { type, slug, match } = item.target;
  if (type === 'site') {
    if (item.use !== 'hero') throw new FileProblem('The site itself takes only a hero.');
    return { file: SITE_FILE, place: 'hero', folder: SITE_FOLDER, name: 'the site' };
  }
  if (item.use === 'hero') throw new FileProblem('Only the site itself has a hero.');
  if (type === 'honor') {
    if (item.use !== 'evidence') throw new FileProblem('An honors entry takes only evidence.');
    const entries = content.get(SITE_FILE).honors.filter(({ title }) => title === match);
    if (entries.length !== 1) throw new FileProblem(`${entries.length === 0 ? 'No' : 'More than one'} honors entry has the title it names.`);
    return { file: SITE_FILE, place: 'honor', folder: SITE_FOLDER, name: `the honors entry "${match}"` };
  }
  const page = content.get(pageFile(slug));
  if (page === undefined) throw new FileProblem('No page has the slug it names.');
  if (!ProjectSchema.safeParse(page).success) throw new FileProblem('Its page does not validate. Run "npm run check:content".');
  return { file: pageFile(slug), place: item.use, folder: slug, name: slug };
}

/** What an item's file will be on the site. Its name says so, before the file is looked at. */
function fileOf(item, { folder, place }) {
  if (item.kind === 'repo' || item.kind === 'link') {
    if (!given(item.url) || item.file !== undefined) throw new FileProblem('A repository or a link has an address and no file.');
    if (place !== 'evidence') throw new FileProblem('A repository or a link can only be evidence on a page.');
    return { item };
  }
  if (!given(item.file) || item.url !== undefined) throw new FileProblem('It names no file.');
  let name;
  try {
    name = sanitizeFileName(item.file);
  } catch {
    throw new FileProblem('Its file name has no extension that says what the file is.');
  }
  const type = fileTypeOf(name.ext);
  if (CONVERTED_IN_ADMIN.has(name.ext)) throw new AdminOnly(`A .${name.ext} file is converted by the uploader in the admin.`);
  if (!type) throw new FileProblem(`The site does not take .${name.ext} files.`);
  if (item.kind !== 'file' && item.kind !== type.kind) throw new FileProblem(`Its kind is "${item.kind}", which a .${name.ext} file is not.`);
  if (place !== 'evidence' && !['image', 'video', 'model'].includes(type.kind)) {
    throw new FileProblem('Only a picture, a video, or a model can go there.');
  }
  const stored = `${name.base}.${storedExtension(name.ext, type.group)}`;
  return { item, type, kind: type.kind, name: stored, src: sitePathOf(folder, stored) };
}

/** An item with its target and its file; `spot` is the same for the items that go to the same place. */
function resolveItem(item, content) {
  const target = targetOf(item, content);
  const file = fileOf(item, target);
  const part = { honor: item.target.match, hero: file.kind === 'model' ? 'model' : 'media' }[target.place];
  return { ...file, target, spot: [target.file, target.place, part].filter(Boolean).join(' ') };
}

/**
 * True when a place from an earlier import is the same page or honors entry under another name:
 * nothing goes by the old name, and something that an import left there is at the new one.
 */
function hasNewName(from, to, { content, earlier }) {
  const [file, kind] = from.split(' ');
  const [newFile, newKind] = to.split(' ');
  const isHonor = kind === 'honor';
  if (kind !== newKind || (isHonor ? contentAt(content, from) !== undefined : content.has(file))) return false;
  const now = isHonor ? contentAt(content, to) : content.get(newFile);
  return [...earlier].some(
    ([id, { place, src }]) =>
      (isHonor ? place === from : place.startsWith(`${file} `)) && ((src !== undefined && mentions(now, src)) || now.evidence?.some((each) => each.id === id)),
  );
}

/** An item that is not for the site any more, or not for this one. */
class Withdrawn extends FileProblem {}

/** An item that the owner took off the site, or whose place he gave to something else. */
class Changed extends FileProblem {}

/** An item that the site still shows where the manifest had it before. */
class Elsewhere extends FileProblem {}

/** The file of an item as the site gets it: converted, checked, and small enough for the repository. */
async function fileFor({ item, type }, { folder, check }) {
  const real = locate(folder, item.file);
  if (fs.statSync(real).size > BLOB_MAX_BYTES) throw new FileProblem(`Its file is over ${formatBytes(BLOB_MAX_BYTES)}, the most the site takes.`);
  const out = await convert(fs.readFileSync(real), type);
  checkFileWords(check, out.words);
  if (out.bytes.length > REPO_MAX_BYTES) {
    const metadata =
      type.group !== 'image' && out.removed.length > 0 ? ` The admin would keep its metadata (${out.removed.join(', ')}): export it again without.` : '';
    throw new AdminOnly(`Its file is ${formatBytes(out.bytes.length)}, and the repository takes up to ${formatBytes(REPO_MAX_BYTES)}.${metadata}`);
  }
  return out;
}

/**
 * The digest of what the owner uploaded in the admin for an item: the address of a file in Vercel
 * Blob, or the file at the item's address when no import wrote it. Null when there is neither.
 */
function uploadOf(shown, { src, was }, { root }) {
  if (isBlobUrl(shown)) return digest(shown);
  const full = path.join(root, 'public', src);
  const stored = fs.existsSync(full) ? digestOf(path.extname(src).slice(1), fs.readFileSync(full)) : null;
  return stored === was?.file ? null : stored;
}

/**
 * What the site will hold at an item's address: "same" when it has the file already, "new" when the
 * file is to be written, "theirs" when the owner replaced it. The importer writes over its own files
 * only, so a file that has the name for any other reason stops the item.
 */
async function compareFile({ item, name, src, was }, out, { root, known, records, media }) {
  const folder = path.join(root, 'public', path.dirname(src));
  const names = fs.existsSync(folder) ? fs.readdirSync(folder) : [];
  // A disk that does not tell capitals apart would put both in one file, which the admin refuses too.
  if (names.some((other) => other !== name && other.toLowerCase() === name)) {
    throw new FileProblem('A file on the site has its name with other capitals. Rename the file in the manifest.');
  }
  const stored = media.get(src) ?? (names.includes(name) ? fs.readFileSync(path.join(folder, name)) : null);
  if (stored === null) return { state: 'new' };
  const file = digestOf(out.ext, stored);
  if (file === digestOf(out.ext, out.bytes) || (out.ext === 'webp' && (await samePicture(stored, out.bytes)))) return { state: 'same', file };
  // Half a file is what a run that was stopped left of it. Half a text can be what the owner made of it.
  if (!isText(out.ext) && stored.equals(out.bytes.subarray(0, stored.length))) return { state: 'new' };
  const hasItsSource = (id) => id === item.id || known.some((other) => other.item.id === id && other.item.file === item.file);
  if ([...records].some(([id, record]) => record.src === src && record.file === file && hasItsSource(id))) return { state: 'new' };
  if (was?.src === src) return { state: 'theirs', file: was.file };
  throw new FileProblem('Another file on the site has its name. Rename the file in the manifest.');
}

/** One item: checked, converted, and placed. Returns its line of the report, or throws a FileProblem. */
async function importItem(raw, context) {
  const { privateRepository, check, content, known, done, records, media } = context;
  if (raw?.release !== 'yes') throw new Withdrawn('It is not released.');
  if (raw.siteOnly !== undefined && raw.siteOnly !== false && !privateRepository) {
    throw new Withdrawn('It is for a private repository only, and this run takes the repository to be public.');
  }
  const parsed = Item.safeParse(raw);
  if (!parsed.success) {
    const [{ path: field, message }] = parsed.error.issues;
    throw new FileProblem(`Its entry in the manifest is not valid: ${formatPath(field)}: ${message}.`);
  }
  const item = parsed.data;
  const was = records.get(item.id);
  const resolved = resolveItem(item, content);
  const { target, spot } = resolved;
  const isRenamed = was !== undefined && was.place !== spot && hasNewName(was.place, spot, context);
  const isSame = was?.place === spot || isRenamed;
  // A renamed page keeps its files in the folder of its old name, as in the admin.
  const src = isSame && was.src?.endsWith(`/${resolved.name}`) ? was.src : resolved.src;
  const file = { ...resolved, src, was, told: isSame ? was.words : {} };
  checkWords(check, item, file.name);

  // Two items for one thing would undo each other on every import. The one that is on the site has it, or else the first.
  if (done.some((other) => other.item.id === item.id)) throw new FileProblem('An earlier item has this id.');
  const isRival = (other) => src !== undefined && other.src === src && other.item.file !== item.file;
  const isThere = (other) => other.released && was?.src !== src && records.get(other.item.id)?.src === src;
  if (done.some(isRival) || known.some((other) => isRival(other) && isThere(other))) {
    throw new FileProblem('Another item has another file that gets the same name on the site. Rename one of them.');
  }
  const alone = target.place === 'cover' || target.place === 'hero';
  if (target.place !== 'evidence' && done.some((other) => other.spot === spot && (alone || other.src === src))) {
    throw new FileProblem(alone ? 'An earlier item takes this place.' : 'An earlier item puts the same file there.');
  }
  // An item that the manifest moves would stay where it was too, and nothing would remember it there.
  const isShared = known.some((other) => other.released && other.item.id !== item.id && other.src === was?.src);
  const hasId = (data) => data.evidence?.some(({ id }) => id === item.id);
  const isElsewhere = target.place === 'evidence' && !hasId(content.get(target.file)) && [...content.values()].some(hasId);
  const hasMoved = was?.src !== undefined && !isSame && !isShared && shows(contentAt(content, was.place), { ...resolved, src: was.src });
  if (isElsewhere || hasMoved) throw new Elsewhere('It is in another place on the site already. Remove it there first.');

  const order = known.filter((other) => other.spot === spot).map((other) => (target.place === 'evidence' ? other.item.id : other.src));
  const placed = PLACES[target.place](content.get(target.file), file, order);
  const { data, after, other } = placed;
  // An older cover makes room for the item once. One that was chosen since, or in the admin, which alone writes a store, stays.
  const isGone = placed.before === undefined && isSame;
  if (isGone || (other?.src && other.store)) {
    // The place stays this item's, so that no other item for the same thing fills it.
    done.push(file);
    if (isRenamed) records.set(item.id, { ...was, place: spot });
    throw new Changed(other?.src ? `The site has another ${target.place}, which stays.` : 'It was taken off, moved, or renamed on the site, and is left so.');
  }
  const problem = problemIn(new Map(content).set(target.file, data), target.file, check);
  if (problem) throw new FileProblem(`${target.file} would not pass the content check: ${problem}`);

  const changes = placed.before ? changedFields(placed.before, after) : [];
  const line = { id: item.id, to: target.name, place: target.place, isNew: placed.before === undefined, changes };
  const marks = Object.entries(wordsOf(item)).filter(([, word]) => word !== undefined).map(([name, word]) => [name, markOf(word)]);
  const record = { place: spot, words: Object.fromEntries(marks) };
  const shown = (after.media ?? after).src;
  let isTheirs = src !== undefined && shown !== src && !isBlobUrl(shown);
  if (isTheirs) Object.assign(record, { src: was?.src, file: was?.file });
  else if (src !== undefined) {
    const upload = placed.before && uploadOf(shown, file, context);
    const out = isBlobUrl(shown)
      ? null
      : await fileFor(file, context).catch((error) => {
          // What only the admin can bring in, the owner has brought in there.
          if (error instanceof AdminOnly && upload) return null;
          throw error;
        });
    if (out) {
      const { state, file: stored } = await compareFile(file, out, context);
      if (state === 'new') {
        media.set(src, out.bytes);
        changes.push('the file');
      }
      isTheirs = state === 'theirs';
      Object.assign(record, { src, file: stored ?? digestOf(out.ext, out.bytes) });
      Object.assign(line, { src, size: out.bytes.length, removed: out.removed, unread: out.unread });
    } else {
      const source = digest(fs.readFileSync(locate(context.folder, item.file)));
      if (was?.source !== undefined && was.source !== source && was.upload === upload) {
        throw new AdminOnly('Its file in the evidence folder was replaced after it was uploaded. Upload it again.');
      }
      Object.assign(record, { src, source, upload });
    }
  }
  if (isTheirs) line.left = 'The site has another file for it, which stays.';

  content.set(target.file, data);
  done.push(file);
  records.set(item.id, record);
  if (other?.src) line.instead = other.src;
  // Only an evidence item has these. A cover or a gallery picture has no field to hold them.
  if (target.place !== 'evidence') line.leftOut = ['title', 'credit', 'date', 'download'].filter((key) => item[key] !== undefined);
  line.noAlt = file.kind === 'image' && !given((after.media ?? after).alt);
  return line;
}

/**
 * Where the site still has an item that is not imported now: the pages that show it, and its file.
 * `isCertain` is false when only a file with its name says so, which could be anybody's.
 */
function leftOf(id, { root, content, known, records, done }) {
  const entry = known.find(({ item }) => item.id === id);
  const address = records.get(id)?.src ?? entry?.src;
  const src = done.some((other) => other.src === address) ? undefined : address;
  const hasId = (data) => data.evidence?.some((each) => each.id === id);
  // A file that the owner uploaded in the admin has an address of its own, under the item's folder and name.
  const [, , slug, name] = (address ?? '').split('/');
  const isUploaded = (data) => stringValues(data).some(({ text }) => isUpload({ target: { folder: slug }, name }, text));
  const hasFile = (data) => src !== undefined && (mentions(data, src) || isUploaded(data));
  const pages = [...content].filter(([, data]) => hasId(data) || hasFile(data));
  const places = pages.map(([file, data]) => (file === SITE_FILE ? 'the site' : data.slug));
  if (src !== undefined && fs.existsSync(path.join(root, 'public', src))) places.push(src);
  return { places, isCertain: records.has(id) || pages.some(([, data]) => hasId(data)) };
}

/**
 * Imports the released items of an evidence folder into a repository, and says what became of each.
 * Throws only when nothing can be imported at all: no manifest, or content that cannot be read.
 */
export async function importEvidence({ evidence, root, privateRepository = false, needsPrivateTerms = false, env = process.env }) {
  let folder;
  try {
    folder = fs.realpathSync.native(evidence);
  } catch {
    throw new Error('The evidence folder does not exist.');
  }
  const items = readManifest(folder);
  const check = readCheck(root, env, needsPrivateTerms);
  const content = readContent(root);
  if (!SiteSchema.safeParse(content.get(SITE_FILE)).success) throw new Error(`${SITE_FILE} does not validate. Run "npm run check:content".`);
  const original = new Map([...content].map(([file, data]) => [file, JSON.stringify(data)]));
  const records = readRecords(root);
  const earlier = new Map(records);

  // Every item that can be read, by names alone: which address each file takes, and the order of each list.
  const known = items.flatMap((raw) => {
    const parsed = Item.safeParse({ ...raw, release: 'yes' });
    if (!parsed.success) return [];
    try {
      return [{ ...resolveItem(parsed.data, content), released: raw.release === 'yes' }];
    } catch {
      return [];
    }
  });

  // `media` holds the files to write, by address, until every item is done.
  const context = { folder, root, privateRepository, check, content, known, records, earlier, done: [], media: new Map() };
  const report = {
    items: items.length,
    privateRepository,
    privateTerms: check.blocklist.length,
    imported: [],
    updated: [],
    unchanged: [],
    changed: [],
    skipped: [],
    waiting: [],
    dropped: [],
  };
  const failed = [];
  const again = [];
  const attempt = async ([index, raw], isLast) => {
    const id = labelOf(check, raw, index);
    try {
      const line = await importItem(raw, context);
      if (line.isNew) report.imported.push(line);
      else if (line.changes.length > 0) report.updated.push(line);
      else if (line.left) report.changed.push({ id, reason: line.left });
      else report.unchanged.push(line);
    } catch (error) {
      if (error instanceof Elsewhere && !isLast) {
        again.push([index, raw]);
        return;
      }
      // The message of any other error could hold a path of this computer.
      const entry = { id, reason: error instanceof FileProblem ? error.message : `It could not be read (${error.code ?? error.name}).` };
      if (error instanceof Changed) report.changed.push(entry);
      else {
        (error instanceof AdminOnly ? report.waiting : report.skipped).push(entry);
        failed.push({ entry, raw, isWithdrawn: error instanceof Withdrawn });
      }
    }
  };
  for (const entry of items.entries()) await attempt(entry, false);
  // An item that came after may have taken the place that this one had to leave first.
  for (const entry of again) await attempt(entry, true);

  for (const { entry, raw, isWithdrawn } of failed) {
    // An id that an item of this run has is that item's, whatever else goes by it.
    const isIts = !context.done.some(({ item }) => item.id === raw?.id);
    const { places, isCertain } = isIts ? leftOf(raw?.id, context) : { places: [] };
    const where = places.join(', ');
    // With nothing of it on the site, the item starts anew when it is released again.
    if (isIts && isWithdrawn && !where) records.delete(raw?.id);
    if (where && isCertain) {
      entry.reason += ` The site still has it from an earlier import (${where})${isWithdrawn ? ': take it off in the admin' : ''}.`;
    } else if (where && isWithdrawn) {
      entry.reason += ` The site has a file with its name (${where}): if an earlier import left it, take it off in the admin.`;
    }
    // A reason can quote the manifest: a field it does not know, or the name of a file.
    if (!isPrintable(check, entry.reason)) entry.reason = 'What is wrong with it cannot be said without a private term.';
  }

  // An item that was taken out of the manifest is not released any more either.
  const listed = new Set(items.map((raw) => raw?.id));
  for (const id of [...records.keys()].filter((each) => !listed.has(each))) {
    const { places } = leftOf(id, context);
    if (places.length === 0) records.delete(id);
    else report.dropped.push({ id, reason: `The site still has it (${places.join(', ')}): take it off in the admin.` });
  }

  // The admin's own form (lib/admin/contract.ts), and only where the data changed: the line ends of a
  // checkout are not a change. The content goes first, so that a run that is stopped here leaves no
  // file that no page names.
  for (const [file, data] of content) {
    if (JSON.stringify(data) !== original.get(file)) fs.writeFileSync(path.join(root, file), JSON.stringify(data, null, 2));
  }
  for (const [src, bytes] of context.media) {
    const full = path.join(root, 'public', src);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, bytes);
  }
  if (recordsText(records) !== recordsText(earlier)) fs.writeFileSync(path.join(root, RECORDS_FILE), recordsText(records));

  /** True for a file as an import left it, which nothing on the site names any more. */
  const isUnused = ({ src, file }) => {
    const full = path.join(root, 'public', src ?? '');
    if (!src || !fs.existsSync(full) || [...content.values()].some((data) => mentions(data, src))) return false;
    return digestOf(path.extname(src).slice(1), fs.readFileSync(full)) === file;
  };
  report.unused = [...new Set([...earlier.values(), ...records.values()].filter(isUnused).map(({ src }) => src))];
  report.noCover = [...content.values()].filter((data) => data.visible && !given(data.cover?.src)).map(({ slug }) => slug);
  return report;
}

// ---------------------------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------------------------

/** The report in plain lines: ids, public addresses, field names, and reasons, and never the words of an item. */
export function formatReport(report) {
  const line = ({ id, to, place, src, size, isNew, changes, instead, left, removed = [], unread = [], leftOut = [], noAlt }) =>
    [
      `  ${id}  ${to}${place === 'honor' ? '' : `, ${place}`}`,
      src && `${src}, ${formatBytes(size)}`,
      !isNew && `changed: ${changes.join(', ')}`,
      instead && `in place of ${instead}`,
      left,
      removed.length > 0 && `removed: ${removed.join(', ')}`,
      unread.length > 0 && `look at it yourself, no check can read it: ${unread.join(', ')}`,
      leftOut.length > 0 && `not used here: ${leftOut.join(', ')}`,
      noAlt && 'no alt text: describe it in the admin',
    ]
      .filter(Boolean)
      .join('; ');
  const reason = ({ id, reason: why }) => `  ${id}  ${why}`;
  const section = (title, list, print) => (list.length === 0 ? [] : ['', `${title} (${list.length}):`, ...list.map(print)]);
  const { imported, updated, unchanged, changed, skipped, waiting } = report;
  return [
    `evidence:import: ${report.items} items in the manifest: ${imported.length} imported, ${updated.length} updated, ${unchanged.length} unchanged, ` +
      `${changed.length} left as changed on the site, ${skipped.length} skipped, ${waiting.length} waiting for an upload in the admin.`,
    report.privateRepository
      ? 'The repository is taken to be private (--private-repository).'
      : 'The repository is taken to be public: the importer calls no network, so it cannot ask. With --private-repository it imports the items for a private one too.',
    report.privateTerms > 0 ? `Private terms: ${report.privateTerms} checked.` : 'CONTENT_BLOCKLIST is not set here, so private terms were not checked.',
    ...section('Imported', imported, line),
    ...section('Updated', updated, line),
    ...(unchanged.length === 0 ? [] : ['', `Unchanged (${unchanged.length}): ${unchanged.map(({ id }) => id).join(', ')}`]),
    ...section('Changed on the site, and left so', changed, reason),
    ...(changed.length === 0
      ? []
      : [
          `  To have one as the evidence folder has it, take what is in its place off the site, delete its file in the media library and its entry in ${RECORDS_FILE}, and import again.`,
        ]),
    ...section('Skipped', skipped, reason),
    ...section('Waiting for an upload in the admin', waiting, reason),
    ...section('Not in the manifest any more', report.dropped, reason),
    ...section('Files that nothing uses any more, to delete in the media library', report.unused, (src) => `  ${src}`),
    ...section('Visible pages with no cover', report.noCover, (slug) => `  ${slug}`),
  ].join('\n');
}

const USAGE = 'Usage: npm run evidence:import -- <path to handoff/evidence> [--private-repository] [--without-private-terms]';
const FLAG = { type: 'boolean' };

async function main() {
  let options;
  try {
    options = parseArgs({ allowPositionals: true, options: { 'private-repository': FLAG, 'without-private-terms': FLAG, root: { type: 'string' } } });
  } catch {
    options = { positionals: [] };
  }
  const { values, positionals } = options;
  if (positionals.length !== 1) {
    console.error(USAGE);
    process.exit(2);
  }
  try {
    const report = await importEvidence({
      evidence: path.resolve(positionals[0]),
      root: values.root ? path.resolve(values.root) : REPOSITORY,
      privateRepository: values['private-repository'] === true,
      needsPrivateTerms: values['without-private-terms'] !== true,
    });
    console.log(formatReport(report));
  } catch (error) {
    // A system's message names whole paths; its code says enough.
    console.error(`evidence:import: ${error.code ? `a file cannot be read or written (${error.code}).` : error.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
