/**
 * Word, Excel, and PowerPoint files for the evidence importer (scripts/evidence-convert.mjs;
 * ARCHITECTURE_R4.md section 2, rule 5): the file without its author, path, and software fields.
 *
 * Such a file is a ZIP archive of XML parts. `stripOffice` empties the parts that hold only
 * properties (docProps/) or the data that a server or a form keeps behind the text (customXml/),
 * drops the picture of page one and the printer's settings, and changes the few other fields that
 * name a person, a folder, or a program:
 *
 * - whoever commented or tracked a change becomes "Author", as when Word itself removes personal
 *   information;
 * - a path on a computer (a template, a linked file, a picture's description) keeps only its last
 *   part;
 * - pictures lose their EXIF, and an Office file or a PDF inside the file is cleaned the same way.
 *
 * What refers to a part that is gone goes with it, so the file opens as before, and the words a
 * reader sees are compared at the end. A signed file is refused, and so is one that still holds a
 * removed name or a person's folder in a place this module does not know, or a picture, a sound, or
 * the object of another program, whose metadata it cannot clean.
 */
import path from 'node:path';
import JSZip from 'jszip';
import { FileProblem, HOME_FOLDER, LOCAL_PATH, METADATA_MARK, stripJpeg, stripPng } from './evidence-metadata.mjs';
import { stripPdf, wordsOfPdf } from './evidence-pdf.mjs';

/** The parts that make a ZIP archive an Office file, and a file of each type. */
const CONTENT_TYPES = '[Content_Types].xml';
const MAIN_PART = { docx: 'word/document.xml', xlsx: 'xl/workbook.xml', pptx: 'ppt/presentation.xml' };
/** One date for every entry, so a file always gives the same bytes. The ZIP format's dates start here. */
const ENTRY_DATE = new Date(Date.UTC(1980, 0, 1));

const refused = (why) => new FileProblem(`The file ${why}, so its metadata cannot be removed safely.`);

/** A tag, with any ">" inside a quoted value. What stands between tags is what a reader sees, and stays. */
const TAG = /<\/?[A-Za-z_](?:[^>"']|"[^"]*"|'[^']*')*>/g;
const ATTRIBUTE = /(\s(?:[\w.-]+:)?([\w.-]+)\s*=\s*)("[^"]*"|'[^']*')/g;
/** The same tag as XML has it, and what else may start with "<". */
const WHOLE_TAG = /^<\/?[^\s=<>"'/]+(?:\s+[^\s=<>"'/]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*\s*\/?>$/;
const NO_TAG = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<!DOCTYPE[^>]*>/g;

/** Properties by the name of their element. Any other is one of the counts and lists that go with them. */
const PROPERTY_NAMES = new Set([
  'creator', 'lastModifiedBy', 'title', 'subject', 'description', 'keywords', 'category', 'created', 'modified', 'lastPrinted',
  'Application', 'AppVersion', 'Company', 'Manager', 'Template', 'HyperlinkBase',
]);
/** The parts that list the people who worked on a file. */
const PEOPLE_PART = /^(?:word\/people|xl\/persons\/[^/]+|xl\/revisions\/userNames|ppt\/(?:commentAuthors|authors|changesInfos\/[^/]+))\.xml$/i;
/** Attributes that name a person, or what knows that person, and what they say afterwards: in any part, and in the lists of people. */
const ANYWHERE = {
  author: 'Author',
  initials: 'A',
  userName: 'Author',
  userId: 'Author',
  refreshedBy: 'Author',
  providerId: 'None',
  userProvider: 'None',
};
const IN_LISTS = { ...ANYWHERE, name: 'Author', displayName: 'Author' };

/** Relationships to a part that is dropped, by their type: page one as it once was, and a printer's name with its owner's. */
const DROPPED = { thumbnail: 'a thumbnail', printerSettings: "a printer's settings" };
const DROPPED_TYPE = new RegExp(`\\sType\\s*=\\s*["'][^"']*/(${Object.keys(DROPPED).join('|')})["']`);
/** The usual names of such parts and of custom data, when no relationship leads to them. */
const PRINTER = /\/printerSettings\d*\.bin$/i;
const CUSTOM_DATA = /^customXml\/item\d*\.xml$/i;

/** The start of files that are cleaned as what they are: PNG and JPEG pictures, Office files, and PDF. */
const CLEANED = /^(?:\x89PNG|\xff\xd8\xff|PK\x03\x04|%PDF)/;
/** The start of files that are searched and stay: the drawings of Windows, and its bitmaps. */
const SEARCHED = /^(?:\x01\0\0\0|\xd7\xcd\xc6\x9a|\x01\0\x09\0|BM)/;
/** A file written out as text inside an XML part, where nothing here would look into it. */
const INLINE_FILE = /\bdata:[\w.+-]+\/[\w.+-]+[;,]/i;
/** Fonts, which Word scrambles, so their start says nothing. */
const FONT = /\.(?:odttf|fntdata)$/i;

/** An XML part as text, and the way back to bytes; null for a part that is something else. */
function decode(bytes) {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8';
  const text = bytes.toString(encoding);
  const encode = (value) => Buffer.from(value, encoding);
  return /^\ufeff?\s*</.test(text) && encode(text).equals(bytes) ? { text, encode } : null;
}

/** True when every tag is whole. A broken one could hide from this module what a program still reads. */
const isWhole = (text) => !text.replace(NO_TAG, '').replace(TAG, (tag) => (WHOLE_TAG.test(tag) ? '' : '<')).includes('<');

/** The words of a part, without its tags. */
const wordsOf = (text) => text.replace(TAG, '\0').replace(/\0+/g, '\0');

/** What the relationships say three kinds of parts are, wherever they lie: properties, custom data, and what is dropped. */
function rolesOf(parts) {
  const properties = new Set(['docProps/core.xml', 'docProps/app.xml', 'docProps/custom.xml']);
  const data = new Set([...parts.keys()].filter((name) => CUSTOM_DATA.test(name)));
  const dropped = new Map([...parts.keys()].filter((name) => PRINTER.test(name)).map((name) => [name, DROPPED.printerSettings]));
  for (const [name, bytes] of parts) {
    if (!name.endsWith('.rels')) continue;
    for (const [tag] of bytes.toString().matchAll(TAG)) {
      const [type, target] = ['Type', 'Target'].map((key) => new RegExp(`\\s${key}\\s*=\\s*["']([^"']*)["']`).exec(tag)?.[1] ?? '');
      // A target counts from the folder of the part it belongs to, which is the one above "_rels".
      const part = path.posix.join(target.startsWith('/') ? '.' : path.posix.join(path.posix.dirname(name), '..'), target);
      if (/(?:core|extended|custom)-?properties$/i.test(type)) properties.add(part);
      if (/\/customXml$/.test(type)) data.add(part);
      if (DROPPED_TYPE.test(tag)) dropped.set(part, DROPPED[DROPPED_TYPE.exec(tag)[1]]);
    }
  }
  return { properties, data, dropped };
}

/**
 * A part of custom data with nothing but its root element. SharePoint keeps there whom a file is
 * shared with, and a cover page whom to write to.
 */
function hollow(text, note) {
  const plain = text.replace(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>/g, '');
  const root = plain.match(TAG)?.[0] ?? '';
  if (/^\s*(?:<\/[^>]*>\s*)?$/.test(plain.slice(plain.indexOf(root) + root.length))) return text;
  note('custom data');
  const [declaration] = /^\ufeff?\s*(?:<\?xml[^>]*\?>)?/.exec(text);
  return `${declaration}${root.replace(/\s*>$/, '/>')}`;
}

/** A properties part with no property in it: its own root element, closed at once. The same text when it holds nothing. */
function emptied(text, note) {
  const root = /<((?:[\w.-]+:)?(?:coreProperties|Properties))\b((?:[^>"']|"[^"]*"|'[^']*')*?)\/?>/.exec(text);
  if (!root) throw refused('keeps its properties in a form the importer does not know');
  const inside = text.slice(root.index + root[0].length);
  const isCustom = /custom-?properties/i.test(root[2]);
  // A custom property says something by its name alone.
  if (!/\S/.test(inside.replace(TAG, '')) && !(isCustom && /<(?:[\w.-]+:)?property\b/.test(inside))) return text;
  const fields = [...inside.matchAll(/<(?:[\w.-]+:)?(\w+)(?:\s[^>]*)?>([^<]*[^<\s][^<]*)</g)];
  if (isCustom || fields.length === 0) note(isCustom ? 'custom properties' : 'other properties');
  for (const [, name, value] of isCustom ? [] : fields) {
    note(PROPERTY_NAMES.has(name) ? name : 'other properties', /^(?:creator|lastModifiedBy|Manager)$/.test(name) ? value.trim() : undefined);
  }
  const declaration = /^\ufeff?\s*(?:<\?xml[^>]*\?>\s*)?/.exec(text)[0];
  return `${declaration}<${root[1]}${root[2].trimEnd()}/>`;
}

/** An XML part with its fields about people, folders, and programs changed. */
function cleaned(name, text, note) {
  const people = PEOPLE_PART.test(name) ? IN_LISTS : ANYWHERE;
  let out = text.replace(TAG, (tag) => {
    // Word fills a field that is tied to a property or to custom data from there, which is empty now. Untied, it keeps its words.
    if (/^<\/?w\d*:(?:dataBinding|printerSettings)\b/.test(tag)) return '';
    // On a sheet, an attribute leads to the printer's settings.
    const free = /^<(?:\w+:)?pageSetup\b/.test(tag) ? tag.replace(/\s\w+:id\s*=\s*(?:"[^"]*"|'[^']*')/, '') : tag;
    return free.replace(ATTRIBUTE, (whole, start, key, quoted) => {
      const value = quoted.slice(1, -1);
      if (Object.hasOwn(people, key) && value !== '' && value !== people[key]) {
        note('an author', people[key] === 'None' ? '' : value);
        return `${start}"${people[key]}"`;
      }
      if (!LOCAL_PATH.test(value)) return whole;
      note('a path on a computer');
      return `${start}"${value.split(/[\\/:]/).pop() || 'file'}"`;
    });
  });
  if (/^xl\/comments/i.test(name)) {
    const authors = new Set();
    out = out.replace(/(<(?:[\w.-]+:)?author>)([^<]+)(?=<)/g, (_, open, value) => {
      authors.add(value);
      if (value !== 'Author') note('an author', value);
      return `${open}Author`;
    });
    // Excel starts the text of a comment with the same name.
    for (const author of authors) out = out.replaceAll(`>${author}:`, '>Author:');
  }
  if (name === MAIN_PART.xlsx) {
    const drop = (what) => () => {
      note(what);
      return '';
    };
    // The program's version, and the folder the workbook was saved in, with the wrapper that holds nothing else.
    out = out
      .replace(/<(?:[\w.-]+:)?fileVersion\b(?:[^>"']|"[^"]*"|'[^']*')*\/>/g, drop('the version of the program'))
      .replace(/<mc:AlternateContent\b[^>]*>\s*<mc:Choice\b[^>]*>\s*<\w+:absPath\b[^>]*>\s*<\/mc:Choice>\s*<\/mc:AlternateContent>/g, drop('a path on a computer'));
  }
  return out;
}

/** A part that is not XML: a file inside the file, a picture, or something that holds no text. `inside` takes the words of a file. */
async function cleanedBinary(name, bytes, note, inside) {
  const start = bytes.toString('latin1', 0, 4);
  if (start === 'PK\x03\x04' || start === '%PDF') {
    const inner = await (start === '%PDF' ? stripPdf(bytes) : stripOffice(bytes));
    for (const what of inner.removed) note(what);
    inside.push(...inner.words);
    return inner.bytes;
  }
  if (CLEANED.test(start)) {
    const picture = start === '\x89PNG' ? stripPng(bytes) : stripJpeg(bytes, { keepOrientation: true });
    for (const what of picture.removed) note(`${what} in a picture`);
    return picture.removed.length > 0 ? picture.bytes : bytes;
  }
  if (!SEARCHED.test(start) && !FONT.test(name)) {
    throw refused('holds a picture or another file of a type the importer cannot clean (PNG and JPEG pictures are fine)');
  }
  if (METADATA_MARK.test(bytes.toString('latin1'))) throw refused('holds another file with metadata of its own');
  return bytes;
}

/** The text of element content that no reader sees: a field's code in Word, and a formula or a name in Excel. */
const CODE = /<(?:\w+:)?(?:instrText|delInstrText|f|formula\d?|definedName)(?:\s[^>]*)?>([^<]*)/g;

/** Where a part could say something that nobody would see: its tags, its comments, and its codes, or all of it when it is data. */
function unseenIn(name, bytes) {
  const text = decode(bytes)?.text;
  if (text === undefined) {
    const raw = bytes.toString('latin1');
    if (CLEANED.test(raw)) return '';
    // As one byte to a letter and as two, and once more with every byte that may be no letter as a break.
    return [raw, raw.replace(/([^\0])\0/g, '$1')].flatMap((read) => [read, read.replace(/[^\x20-\x7e]/g, '\n')]).join('\n');
  }
  if (/^customXml\//i.test(name)) return text;
  return [...(text.match(TAG) ?? []), ...(text.match(NO_TAG) ?? []), ...[...text.matchAll(CODE)].map(([, code]) => code)].join('\n');
}

/** One pass over the parts: the parts afterwards, the names of what was found, and the words of the files inside the file. */
async function clean(parts) {
  const { properties, data, dropped } = rolesOf(parts);
  const removed = new Set();
  const people = new Set();
  const inside = [];
  const note = (what, person = '') => {
    removed.add(what);
    if (person.length > 2) people.add(person);
  };
  const out = new Map();
  for (const [name, bytes] of parts) {
    if (/^_xmlsignatures\//i.test(name)) throw refused('is signed');
    if (dropped.has(name)) {
      note(dropped.get(name));
      continue;
    }
    const part = decode(bytes);
    if (part === null && !/\.(?:xml|rels|vml)$/i.test(name)) {
      out.set(name, await cleanedBinary(name, bytes, note, inside));
      continue;
    }
    if (part === null || !isWhole(part.text)) throw refused('is damaged');
    let text = properties.has(name) ? emptied(part.text, note) : cleaned(name, data.has(name) ? hollow(part.text, note) : part.text, note);
    if (name.endsWith('.rels')) text = text.replace(TAG, (tag) => (DROPPED_TYPE.test(tag) ? '' : tag));
    if (name === CONTENT_TYPES) text = text.replace(TAG, (tag) => (dropped.has(/\sPartName\s*=\s*["']\/([^"']*)/.exec(tag)?.[1]) ? '' : tag));
    if (METADATA_MARK.test(text)) throw refused('holds a drawing with metadata of its own');
    if (INLINE_FILE.test(text)) throw refused('holds a picture written into a drawing');
    const isRead = !properties.has(name) && !data.has(name) && !/^xl\/comments/i.test(name);
    if (isRead && wordsOf(text) !== wordsOf(part.text)) throw refused('would not read the same');
    out.set(name, text === part.text ? bytes : part.encode(text));
  }

  const names = [...people].map((person) => new RegExp(`(?<![\\p{L}\\p{N}])${person.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u'));
  for (const [name, bytes] of out) {
    const unseen = unseenIn(name, bytes);
    if (names.some((person) => person.test(unseen))) throw refused('names its author in a place the importer does not know');
    if (HOME_FOLDER.test(unseen)) throw refused('names a folder of its author in a place the importer does not know');
  }
  return { out, removed: [...removed], inside };
}

/** The parts of an archive, in their order, and what it says beside them. */
async function partsOf(bytes) {
  try {
    const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
    const entries = Object.values(zip.files);
    const parts = new Map();
    for (const entry of entries) if (!entry.dir) parts.set(entry.name, await entry.async('nodebuffer'));
    return { parts, comments: [zip, ...entries].flatMap(({ comment }) => comment || []) };
  } catch {
    throw new FileProblem('The file is damaged or protected with a password, so it cannot be read.');
  }
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
/** A text of XML with its entities as the letters they stand for. */
const readable = (text) =>
  text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi, (whole, hex, decimal, name) => {
    if (name) return ENTITIES[name.toLowerCase()];
    const code = hex ? parseInt(hex, 16) : Number(decimal);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
/** Tags where a line ends: a paragraph, a cell, a shared string, a tab, a break. */
const LINE_END = /^<(?:\/(?:\w+:)?(?:p|tc|si)|(?:\w+:)?(?:tab|br|cr))\b/;

/**
 * The words of every part, in the pieces the tags cut them into, and the values inside its tags: a
 * picture's description, a link, the name of a sheet. A part is not named, since its name could be a
 * private word.
 */
function wordsIn(parts, main) {
  return [...parts].flatMap(([name, bytes]) => {
    const text = decode(bytes)?.text;
    // A drawing of Windows can hold words. Of the files that are cleaned, those that have words give them themselves.
    if (text === undefined) return FONT.test(name) ? [] : [{ where: 'a drawing in it', pieces: [unseenIn(name, bytes)] }];
    const attributes = (text.match(TAG) ?? []).flatMap((tag) => [...tag.matchAll(ATTRIBUTE)]).filter(([, start]) => !/^\s*xmlns/.test(start));
    return [
      {
        where: name === main ? 'its text' : 'a part beside its text, such as a note or a header',
        pieces: readable(text.replace(TAG, (tag) => (LINE_END.test(tag) ? '\n' : '\0'))).split('\0'),
      },
      { where: 'a description, a link, or a name beside its text', pieces: attributes.map(([, , , quoted]) => `${readable(quoted.slice(1, -1))}\n`) },
    ];
  });
}

/** The words of a part that is not XML, and what in it could not be read. */
async function wordsOfBinary(name, bytes) {
  const start = bytes.toString('latin1', 0, 4);
  if (FONT.test(name)) return { words: [], unread: [] };
  // As plain bytes: the drawings of Windows, a printer's settings with its name, and text in an encoding this module does not know.
  const isText = /\.(?:xml|rels|vml)$/i.test(name);
  if (SEARCHED.test(start) || PRINTER.test(name) || isText) {
    return { words: wordsIn(new Map([[name, bytes]]), ''), unread: isText ? ['a text in an encoding that it does not name'] : [] };
  }
  try {
    if (start === '%PDF') return await wordsOfPdf(bytes);
    if (start === 'PK\x03\x04') return await wordsOfOffice(bytes);
    if (CLEANED.test(start)) {
      const { removed } = start === '\x89PNG' ? stripPng(bytes) : stripJpeg(bytes, { keepOrientation: true });
      return { words: [], unread: removed.map((what) => `${what} in a picture`) };
    }
  } catch (error) {
    if (!(error instanceof FileProblem)) throw error;
  }
  // Most such files are compressed. In their bytes, a short word would be found by chance.
  return { words: [], unread: ['a file inside it'] };
}

/**
 * All that an Office file says as it is, its properties and the files inside it included, whether
 * or not it could be cleaned. `unread` names what in it could not be read.
 */
export async function wordsOfOffice(bytes) {
  const { parts, comments } = await partsOf(bytes);
  const isText = ([, part]) => decode(part) !== null;
  const others = await Promise.all([...parts].filter((part) => !isText(part)).map(([name, part]) => wordsOfBinary(name, part)));
  return {
    words: [...wordsIn(new Map([...parts].filter(isText)), ''), { where: 'a comment of the archive', pieces: comments }, ...others.flatMap(({ words }) => words)],
    unread: [...new Set(others.flatMap(({ unread }) => unread))],
  };
}

/**
 * An Office file without its metadata, and the names of what was taken out: the same bytes when
 * there is none. `words` holds what the file still says, by place, with the words of the files
 * inside it. One of those comes without an `ext` to hold it to.
 */
export async function stripOffice(input, ext) {
  const { parts, comments } = await partsOf(input);
  if (ext && (!parts.has(CONTENT_TYPES) || !parts.has(MAIN_PART[ext]))) throw new FileProblem(`The file is not the .${ext} file its name says.`);
  const { out, removed, inside } = await clean(parts);
  const words = [...wordsIn(out, MAIN_PART[ext]), ...inside];
  if (comments.length > 0) removed.push('a comment');
  if (removed.length === 0) return { bytes: input, removed, words };
  if ((await clean(out)).removed.length > 0) throw refused('keeps metadata in a place the importer does not know');
  const zip = new JSZip();
  for (const [name, bytes] of out) zip.file(name, bytes, { date: ENTRY_DATE, createFolders: false });
  return { bytes: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }), removed, words };
}
