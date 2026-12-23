/**
 * PDF files for the evidence importer (scripts/evidence-import.mjs; ARCHITECTURE_R4.md section 2,
 * rule 5): a PDF without its author, path, and software fields, and with every page as it was.
 *
 * A PDF keeps metadata in several places, packs objects into compressed streams, and is often
 * changed by adding to its end, which leaves the old values in the file. Cutting fields out in
 * place would miss copies, so `stripPdf` writes a new file:
 *
 * 1. It reads the cross-reference data: tables, streams, or both, and every earlier one they name.
 * 2. From the catalogue it follows every reference and copies each object it reaches byte for byte,
 *    without the entries that are metadata and with its references renumbered. Scripts and page
 *    thumbnails go too. JPEG pictures lose their EXIF and are not encoded again.
 * 3. What nothing refers to is not copied: the Info dictionary, the objects of earlier revisions,
 *    unused objects, and comments, where programs write their own name.
 * 4. The new file must then prove itself. Read again, it must hold nothing to strip, and pdf.js,
 *    which shares no code with this module, must find no properties in it and the same pages in
 *    both files: the same text, drawing commands, and picture pixels.
 *
 * A file with nothing to strip is returned as it is. A file this module cannot read to its last
 * object (encrypted, damaged), or that a new copy would break or could not clean (a signature, an
 * XFA form, an attached file, a person's folder in a place it does not know), is refused with the
 * reason. So is one with a bookmark that says what no page shows: a name taken off a page lives on
 * in the bookmark made from its line.
 */
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import zlib from 'node:zlib';
import { FileProblem, HOME_FOLDER, LOCAL_PATH, METADATA_MARK, stripJpeg } from './evidence-metadata.mjs';

const damaged = () => new FileProblem('The PDF is damaged, so its metadata cannot be removed safely.');
const refused = (why) => new FileProblem(`The PDF ${why}, so its metadata cannot be removed safely.`);

// ---------------------------------------------------------------------------------------------
// Reading values
// ---------------------------------------------------------------------------------------------

const SPACE = new Set([0, 9, 10, 12, 13, 32]);
const DELIMITER = new Set(Buffer.from('()<>[]{}/%'));
const ESCAPES = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' };
/** Nesting no real file comes near: past it, a file is an attack on the reader. */
const MAX_DEPTH = 256;

const isWord = (byte) => byte !== undefined && !SPACE.has(byte) && !DELIMITER.has(byte);

/**
 * Reads PDF values from bytes. Every value knows where it starts and ends, so an object is changed
 * by cutting ranges out of its own bytes, never by writing its values out again.
 */
class Reader {
  constructor(bytes, at = 0, end = bytes.length) {
    this.bytes = bytes;
    this.at = at;
    this.end = end;
    this.comments = [];
  }

  peek(ahead = 0) {
    return this.at + ahead < this.end ? this.bytes[this.at + ahead] : undefined;
  }

  /** Skips white space, and comments, whose places are kept. */
  skip() {
    for (;;) {
      while (SPACE.has(this.peek())) this.at += 1;
      if (this.peek() !== 0x25) return;
      const start = this.at;
      while (this.at < this.end && this.peek() !== 10 && this.peek() !== 13) this.at += 1;
      this.comments.push({ start, end: this.at });
    }
  }

  /** The next number or keyword after any white space, or "" before a delimiter. */
  word() {
    this.skip();
    const start = this.at;
    while (isWord(this.peek())) this.at += 1;
    return this.bytes.toString('latin1', start, this.at);
  }

  integer() {
    const word = this.word();
    if (!/^\d{1,15}$/.test(word)) throw damaged();
    return Number(word);
  }

  value(depth = 0) {
    if (depth > MAX_DEPTH) throw damaged();
    this.skip();
    const start = this.at;
    const first = this.peek();
    if (first === 0x2f) return { type: 'name', value: this.name(), start, end: this.at };
    if (first === 0x28) return { type: 'string', value: this.literal(), start, end: this.at };
    if (first === 0x5b) return { type: 'array', items: this.items(depth), start, end: this.at };
    if (first === 0x3c && this.peek(1) === 0x3c) return { type: 'dict', entries: this.entries(depth), start, end: this.at };
    if (first === 0x3c) return { type: 'string', value: this.hex(), start, end: this.at };
    const word = this.word();
    const end = this.at;
    if (word === 'null') return { type: 'null', start, end };
    if (word === 'true' || word === 'false') return { type: 'boolean', start, end };
    if (!/^[-+.\d]+$/.test(word)) throw damaged();
    return this.reference(word, start) ?? { type: 'number', value: Number.parseFloat(word), start, end };
  }

  /** "12 0 R" when that is what a number starts, else null with nothing read. */
  reference(word, start) {
    if (!/^\d{1,10}$/.test(word)) return null;
    const { at } = this;
    const comments = this.comments.length;
    const gen = this.word();
    if (/^\d{1,5}$/.test(gen) && this.word() === 'R') return { type: 'ref', num: Number(word), gen: Number(gen), start, end: this.at };
    this.at = at;
    this.comments.length = comments;
    return null;
  }

  name() {
    this.at += 1;
    const start = this.at;
    while (isWord(this.peek())) this.at += 1;
    return this.bytes.toString('latin1', start, this.at).replace(/#([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  }

  literal() {
    let out = '';
    for (let depth = 0; this.at < this.end; ) {
      const char = String.fromCharCode(this.bytes[this.at]);
      this.at += 1;
      if (char === '\\') {
        const code = /^(?:[0-7]{1,3}|\r\n|[^])/.exec(this.bytes.toString('latin1', this.at, Math.min(this.at + 3, this.end)))?.[0] ?? '';
        this.at += code.length;
        if (/^[0-7]/.test(code)) out += String.fromCharCode(parseInt(code, 8) & 0xff);
        else if (!/^[\r\n]/.test(code)) out += ESCAPES[code] ?? code;
        continue;
      }
      if (char === '(') depth += 1;
      if (char === ')') depth -= 1;
      if (depth === 0) return out.slice(1);
      out += char;
    }
    throw damaged();
  }

  hex() {
    const close = this.bytes.indexOf(0x3e, this.at);
    if (close === -1 || close >= this.end) throw damaged();
    const digits = this.bytes.toString('latin1', this.at + 1, close).replace(/[^0-9a-f]/gi, '');
    this.at = close + 1;
    return Buffer.from(digits.length % 2 === 0 ? digits : `${digits}0`, 'hex').toString('latin1');
  }

  items(depth) {
    this.at += 1;
    const items = [];
    for (this.skip(); this.peek() !== 0x5d; this.skip()) items.push(this.value(depth + 1));
    this.at += 1;
    return items;
  }

  entries(depth) {
    this.at += 2;
    const entries = [];
    for (this.skip(); this.peek() !== 0x3e; this.skip()) {
      if (this.peek() !== 0x2f) throw damaged();
      const start = this.at;
      const key = this.name();
      entries.push({ key, start, value: this.value(depth + 1) });
    }
    if (this.peek(1) !== 0x3e) throw damaged();
    this.at += 2;
    return entries;
  }
}

/** The value of a key; of a key written twice, the last one, as readers take it. */
const get = (dict, key) => (dict?.type === 'dict' ? dict.entries.findLast((entry) => entry.key === key)?.value : undefined);

// ---------------------------------------------------------------------------------------------
// Decoding streams
// ---------------------------------------------------------------------------------------------

/** Flate data as readers take it: the checksum at its end may be wrong or missing. */
function inflate(data) {
  try {
    return zlib.inflateRawSync(data.subarray(2), { finishFlush: zlib.constants.Z_SYNC_FLUSH, maxOutputLength: 1 << 28 });
  } catch {
    throw damaged();
  }
}

function ascii85(data) {
  const out = [];
  let group = [];
  const flush = () => {
    if (group.length < 2) return;
    const missing = 5 - group.length;
    const value = [...group, ...Array(missing).fill(84)].reduce((sum, digit) => sum * 85 + digit, 0);
    for (let i = 0; i < 4 - missing; i += 1) out.push(Math.floor(value / 256 ** (3 - i)) & 0xff);
    group = [];
  };
  for (const byte of data) {
    if (byte === 0x7e) break;
    if (byte === 0x7a && group.length === 0) out.push(0, 0, 0, 0);
    else if (byte >= 0x21 && byte <= 0x75) group.push(byte - 0x21);
    else if (!SPACE.has(byte)) throw damaged();
    if (group.length === 5) flush();
  }
  flush();
  return Buffer.from(out);
}

const asciiHex = (data) => Buffer.from(data.toString('latin1').split('>')[0].replace(/\s/g, ''), 'hex');

const DECODERS = { FlateDecode: inflate, Fl: inflate, ASCII85Decode: ascii85, A85: ascii85, ASCIIHexDecode: asciiHex, AHx: asciiHex };

/** Undoes the PNG predictors, which cross-reference and object streams use. */
function unpredict(data, { columns, bits }) {
  const pixel = Math.max(1, bits >> 3);
  const row = Math.ceil((columns * bits) / 8);
  const rows = Math.ceil(data.length / (row + 1));
  const out = Buffer.alloc(rows * row);
  for (let y = 0; y < rows; y += 1) {
    const filter = data[y * (row + 1)];
    for (let x = 0; x < row; x += 1) {
      const at = y * row + x;
      const left = x >= pixel ? out[at - pixel] : 0;
      const up = y > 0 ? out[at - row] : 0;
      const corner = x >= pixel && y > 0 ? out[at - row - pixel] : 0;
      let guess = 0;
      if (filter === 1) guess = left;
      if (filter === 2) guess = up;
      if (filter === 3) guess = (left + up) >> 1;
      if (filter === 4) {
        const [a, b, c] = [up - corner, left - corner, left + up - 2 * corner].map(Math.abs);
        guess = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      out[at] = (data[y * (row + 1) + 1 + x] ?? 0) + guess;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Reading a file
// ---------------------------------------------------------------------------------------------

/** One file: where each object is, and which bytes are its structure rather than an object. */
class Pdf {
  constructor(input) {
    this.bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
    // The version line, and the line of high bytes that tells programs the file is binary.
    const header = /^%PDF-(\d\.\d)[\r\n]+(?:%[\x80-\xff]+[\r\n]+)?/.exec(this.bytes.toString('latin1', 0, 64));
    this.version = /^%PDF-(\d\.\d)/.exec(this.bytes.toString('latin1', 0, 8))?.[1];
    if (!this.version) throw damaged();
    /** The header, the cross-reference sections, and the trailers. */
    this.structure = [{ start: 0, end: header ? header[0].length : 8 }];
    /** Object number to where it is: the newest section that names an object decides. */
    this.places = new Map();
    /** The trailers, newest first. */
    this.trailers = [];
    /** What a second look at the sections shows: an object with an older copy, a comment. */
    this.revised = false;
    this.commented = false;
    this.objects = new Map();
    this.packs = new Map();
    this.readSections();
    if (this.trailers.some((trailer) => get(trailer, 'Encrypt'))) throw refused('is encrypted');
    this.root = get(this.trailers[0], 'Root');
    const pages = this.resolve(get(this.resolve(this.root), 'Pages'));
    if (this.root?.type !== 'ref' || pages?.type !== 'dict') throw damaged();
  }

  readSections() {
    const last = this.bytes.lastIndexOf('startxref');
    if (last === -1) throw damaged();
    const pending = [{ at: new Reader(this.bytes, last + 9).integer(), hidden: new Set() }];
    const seen = new Set();
    while (pending.length > 0) {
      const { at, hidden } = pending.shift();
      if (seen.has(at)) continue;
      seen.add(at);
      const { trailer, free } = this.readSection(at, hidden);
      this.trailers.push(trailer);
      // A hybrid file marks the objects of its stream as free in the table, for old readers.
      const stream = get(trailer, 'XRefStm');
      if (stream) pending.push({ at: stream.value, hidden: free });
      const earlier = get(trailer, 'Prev');
      if (earlier) pending.push({ at: earlier.value, hidden: new Set() });
    }
  }

  readSection(at, hidden) {
    if (!Number.isSafeInteger(at) || at < 0 || at >= this.bytes.length) throw damaged();
    const free = new Set();
    const define = (num, place) => {
      const known = this.places.get(num);
      if (known === undefined || (known.type === 'free' && hidden.has(num))) {
        this.places.set(num, place);
        if (place.type === 'free') free.add(num);
      } else if (known.type !== 'free' && place.type !== 'free' && known.key !== place.key) {
        this.revised = true;
      }
    };
    const reader = new Reader(this.bytes, at);
    let trailer;
    if (reader.word() === 'xref') {
      trailer = this.readTable(reader, define);
      if (reader.comments.length > 0) this.commented = true;
    } else {
      const object = this.objectAt(at);
      this.readStream(object, define);
      if (object.comments.length > 0) this.commented = true;
      trailer = object.value;
      reader.at = object.end;
    }
    // "startxref", its number, and "%%EOF" belong to the section they follow.
    const tail = /^\s*startxref\s+\d+\s+%%EOF/.exec(this.bytes.toString('latin1', reader.at, reader.at + 64));
    this.structure.push({ start: at, end: reader.at + (tail?.[0].length ?? 0) });
    return { trailer, free };
  }

  readTable(reader, define) {
    for (let word = reader.word(); word !== 'trailer'; word = reader.word()) {
      if (!/^\d{1,10}$/.test(word)) throw damaged();
      const count = reader.integer();
      for (let i = 0; i < count; i += 1) {
        const offset = reader.integer();
        const gen = reader.integer();
        const kind = reader.word();
        if (kind !== 'n' && kind !== 'f') throw damaged();
        define(Number(word) + i, kind === 'n' && offset > 0 ? { type: 'plain', offset, gen, key: offset } : { type: 'free' });
      }
    }
    const trailer = reader.value();
    if (trailer.type !== 'dict') throw damaged();
    return trailer;
  }

  readStream(object, define) {
    const numbers = (value) => (value?.type === 'array' ? value.items.map((item) => item.value) : null);
    const widths = numbers(get(object.value, 'W'));
    const ranges = numbers(get(object.value, 'Index')) ?? [0, get(object.value, 'Size')?.value];
    const whole = (value) => Number.isSafeInteger(value) && value >= 0;
    if (!object.stream || widths?.length !== 3 || !widths.every(whole) || !ranges.every(whole)) throw damaged();
    const { data } = this.decode(object);
    let next = 0;
    const field = (width) => {
      if (width === 0 || next + width > data.length) throw damaged();
      let value = 0;
      for (let i = 0; i < width; i += 1) value = value * 256 + data[next + i];
      next += width;
      return value;
    };
    for (let r = 0; r + 1 < ranges.length; r += 2) {
      for (let i = 0; i < ranges[r + 1]; i += 1) {
        const type = widths[0] === 0 ? 1 : field(widths[0]);
        const second = field(widths[1]);
        const third = widths[2] === 0 ? 0 : field(widths[2]);
        let place = { type: 'free' };
        if (type === 1 && second > 0) place = { type: 'plain', offset: second, gen: third, key: second };
        if (type === 2) place = { type: 'packed', pack: second, index: third, key: `${second}/${third}` };
        define(ranges[r] + i, place);
      }
    }
  }

  /** The object that starts at an offset, with the raw bytes of its stream. */
  objectAt(offset) {
    const reader = new Reader(this.bytes, offset);
    reader.skip();
    const start = reader.at;
    const num = reader.integer();
    const gen = reader.integer();
    if (reader.word() !== 'obj') throw damaged();
    const value = reader.value();
    let stream = null;
    let word = reader.word();
    if (word === 'stream' && value.type === 'dict') {
      if (reader.peek() === 13) reader.at += 1;
      if (reader.peek() === 10) reader.at += 1;
      const length = this.resolve(get(value, 'Length'))?.value;
      if (!Number.isSafeInteger(length) || length < 0 || reader.at + length > this.bytes.length) throw damaged();
      stream = this.bytes.subarray(reader.at, reader.at + length);
      reader.at += length;
      while (SPACE.has(reader.peek())) reader.at += 1;
      if (reader.word() !== 'endstream') throw damaged();
      word = reader.word();
    }
    if (word !== 'endobj') throw damaged();
    return { num, gen, source: this.bytes, value, stream, comments: reader.comments, start, end: reader.at };
  }

  /** An object stream: its data, and the number and place of each object packed into it. */
  pack(num) {
    if (!this.packs.has(num)) {
      const object = this.places.get(num)?.type === 'plain' ? this.fetch(num) : null;
      const count = get(object?.value, 'N')?.value;
      const first = get(object?.value, 'First')?.value;
      if (!object?.stream || !(count >= 0 && count <= first)) throw damaged();
      const { data } = this.decode(object);
      const reader = new Reader(data, 0, first);
      const members = Array.from({ length: count }, () => ({ num: reader.integer(), at: first + reader.integer() }));
      this.packs.set(num, { object, data, members, first });
    }
    return this.packs.get(num);
  }

  /** The object of a number, or null when there is none: a reference to it then means null. */
  fetch(num) {
    if (!this.objects.has(num)) {
      // Known before it is read, so an object that needs itself ends as damaged and not in a loop.
      this.objects.set(num, null);
      const place = this.places.get(num);
      let object = null;
      if (place?.type === 'plain') {
        object = this.objectAt(place.offset);
        if (object.num !== num || object.gen !== place.gen) throw damaged();
      } else if (place?.type === 'packed') {
        const { data, members } = this.pack(place.pack);
        const member = members[place.index];
        if (member?.num !== num) throw damaged();
        const reader = new Reader(data, member.at);
        object = { num, gen: 0, source: data, value: reader.value(), stream: null, comments: reader.comments, pack: place.pack };
      }
      this.objects.set(num, object);
    }
    return this.objects.get(num);
  }

  /** The object a reference names. */
  target(ref) {
    const object = this.fetch(ref.num);
    if (object && object.gen !== ref.gen) throw damaged();
    return object;
  }

  /** A value with its references followed; undefined for null. */
  resolve(value) {
    let out = value;
    for (let i = 0; out?.type === 'ref'; i += 1) {
      if (i > 16) throw damaged();
      out = this.target(out)?.value;
    }
    return out?.type === 'null' ? undefined : out;
  }

  /** The name a key holds, or undefined. */
  nameOf(dict, key) {
    const value = this.resolve(get(dict, key));
    return value?.type === 'name' ? value.value : undefined;
  }

  /** A stream's data without the filters this module knows, and the names of all its filters and of those left. */
  decode(object) {
    const list = (key) => {
      const value = this.resolve(get(object.value, key));
      return value?.type === 'array' ? value.items.map((item) => this.resolve(item)) : value ? [value] : [];
    };
    const all = list('Filter').map((filter) => filter?.value);
    const parameters = list('DecodeParms');
    let data = object.stream;
    let i = 0;
    for (; i < all.length && Object.hasOwn(DECODERS, all[i]); i += 1) {
      data = DECODERS[all[i]](data);
      const number = (key, fallback) => this.resolve(get(parameters[i], key))?.value ?? fallback;
      if (number('Predictor', 1) >= 10) data = unpredict(data, { columns: number('Columns', 1), bits: number('Colors', 1) * number('BitsPerComponent', 8) });
    }
    return { data, filters: all, left: all.slice(i), parameters: parameters[i] };
  }
}

// ---------------------------------------------------------------------------------------------
// What is metadata
// ---------------------------------------------------------------------------------------------

/** The names an Info dictionary has for itself. Any other is only counted: a name can say something too. */
const INFO_NAMES = new Set(['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer', 'CreationDate', 'ModDate', 'Trapped']);
/** Annotations a person writes: their /T is that person's name. A form field's /T is the field's name and stays. */
const NOTES = new Set([
  'Text', 'FreeText', 'Line', 'Square', 'Circle', 'Polygon', 'PolyLine', 'Highlight', 'Underline', 'Squiggly', 'StrikeOut',
  'Caret', 'Stamp', 'Ink', 'Popup', 'FileAttachment', 'Sound', 'Movie', 'Redact', 'Projection',
]);
/** Actions that open a file on the reader's own disk. */
const DISK_ACTIONS = new Set(['Launch', 'GoToR', 'GoToE', 'ImportData']);
/** Entries where programs write a file's own path: a link, a file, and the words that stand in for a picture or a link. */
const PATH_KEYS = new Set(['URI', 'Base', 'F', 'UF', 'Alt', 'ActualText', 'Contents', 'TU']);
/** Entries of a trailer that readers know. In any other, a program can say what it likes. */
const TRAILER_KEYS = new Set(['Size', 'Root', 'Info', 'ID', 'Prev', 'XRefStm', 'Encrypt', 'Type', 'W', 'Index', 'Length', 'Filter', 'DecodeParms']);

/** The marks a text string can start with, and the encoding of what follows. Without one, a byte is a letter. */
const TEXT_MARKS = [['\xfe\xff', 'utf-16be'], ['\xff\xfe', 'utf-16le'], ['\xef\xbb\xbf', 'utf-8']];

/** The words of a text string. */
function textOf(value) {
  if (value?.type !== 'string') return '';
  const [, encoding] = TEXT_MARKS.find(([mark]) => value.value.startsWith(mark)) ?? [];
  return encoding ? new TextDecoder(encoding).decode(Buffer.from(value.value, 'latin1')) : value.value;
}

/** True when a string is a path. A file can also be named with its drive as the first folder: "/D/Lab/data.csv". */
const isPath = (key, text) => LOCAL_PATH.test(text) || ((key === 'F' || key === 'UF') && /^\/[a-z]\//i.test(text));

/** What the trailers call the Info dictionary: its values, its object numbers, and the names of its fields. */
function infoOf(pdf) {
  const values = pdf.trailers.map((trailer) => get(trailer, 'Info')).filter((value) => value !== undefined);
  const names = new Set();
  for (const value of values) {
    const entries = pdf.resolve(value)?.entries ?? [];
    if (entries.length === 0) names.add('an Info dictionary');
    for (const { key } of entries) names.add(INFO_NAMES.has(key) ? key : 'custom fields');
  }
  return { values, names, objects: new Set(values.map(({ num }) => num)) };
}

/**
 * True for a dictionary that says who or what made a file, wherever it is: pdfTeX, for one, keeps
 * the Info dictionary of every figure beside the figure. A list of layers has a Creator too, but no
 * date.
 */
function isInfo(pdf, dict) {
  const has = (key) => pdf.resolve(get(dict, key))?.type === 'string';
  return !get(dict, 'Type') && (has('Producer') || ((has('Author') || has('Creator')) && (has('CreationDate') || has('ModDate'))));
}

/** What an entry of a dictionary gives away, by name, or null when the entry stays. An item of a list has no `dict` and no `key`. */
function metadataIn(pdf, info, dict, { key = '', value }) {
  if (value.type === 'ref' && info.objects.has(value.num)) return 'an Info dictionary';
  if (key.startsWith('PTEX.')) return "a program's private data";
  // A picture of the page as it once was. In a list of resources "Thumb" is only a name.
  if (key === 'Thumb' && get(dict, 'Parent')) return 'a page thumbnail';
  const target = pdf.resolve(value);
  if (key === 'Metadata') {
    // In a list of resources any key is only a name somebody chose, "Metadata" too.
    const resource = ['Type', 'PatternType', 'ShadingType'].some((mark) => get(target, mark)) && pdf.nameOf(target, 'Type') !== 'Metadata';
    if (target === undefined || (target.type === 'dict' && !resource && !['Form', 'Image'].includes(pdf.nameOf(target, 'Subtype')))) return 'XMP';
  }
  if (target?.type === 'string') {
    if (key === 'Author' || key === 'Creator' || key === 'Producer') return key;
    if (key === 'T' && get(dict, 'Rect') && NOTES.has(pdf.nameOf(dict, 'Subtype'))) return "a note's author";
    if (PATH_KEYS.has(key) && isPath(key, textOf(target))) return 'a path on a computer';
  }
  // The site shows documents and runs nothing in them. A script can name anybody and any folder.
  if (key === 'JS' && get(dict, 'S')) return 'a script';
  if (target?.type === 'dict') {
    if (isInfo(pdf, target)) return 'an Info dictionary';
    if (key === 'CreatorInfo' || (key === 'PieceInfo' && !get(target, 'Type'))) return "a program's private data";
    const action = pdf.nameOf(target, 'S');
    if (action === 'JavaScript' || (key === 'JavaScript' && (get(target, 'Names') || get(target, 'Kids')))) return 'a script';
    const link = action === 'URI' ? textOf(pdf.resolve(get(target, 'URI'))) : '';
    if (DISK_ACTIONS.has(action) || LOCAL_PATH.test(link) || HOME_FOLDER.test(link)) return 'a path on a computer';
  }
  // LastModified dates the private data beside it.
  if (key === 'LastModified' && get(dict, 'PieceInfo')) return "a program's private data";
  return null;
}

// ---------------------------------------------------------------------------------------------
// The copy
// ---------------------------------------------------------------------------------------------

/**
 * Every object the pages can reach, with the changes to its bytes, and the words outside the pages
 * (a picture's description, a link, a bookmark), the bookmarks also by themselves. `removed` names
 * what the copy leaves out, and is empty for a file with nothing to strip.
 */
function plan(pdf) {
  const info = infoOf(pdf);
  const removed = new Set(info.names);
  if (pdf.trailers.some(({ entries }) => entries.some(({ key }) => !TRAILER_KEYS.has(key)))) removed.add("a program's private data");
  const cut = [...info.values];
  const kept = new Map();
  const words = [];
  const bookmarks = [];
  /** The streams that draw a page or a letter, known from the entry that leads to them. */
  const drawings = new Set();
  const pending = [pdf.root];

  const walk = (value, item) => {
    if (value.type === 'ref' && info.objects.has(value.num)) {
      removed.add('an Info dictionary');
      item.changes.push({ start: value.start, end: value.end, text: 'null' });
    } else if (value.type === 'ref') {
      item.refs.push(value);
      pending.push(value);
    } else if (value.type === 'string') {
      words.push(textOf(value));
    } else if (value.type === 'array') {
      for (const each of value.items) {
        const found = metadataIn(pdf, info, undefined, { value: each });
        if (found === null) {
          walk(each, item);
          continue;
        }
        removed.add(found);
        cut.push(each);
        item.changes.push({ start: each.start, end: each.end, text: '' });
      }
    } else if (value.type === 'dict') {
      const has = (key) => pdf.resolve(get(value, key)) !== undefined;
      if (has('EF')) throw refused('has another file attached to it');
      if (has('ByteRange') || pdf.nameOf(value, 'Type') === 'Sig') throw refused('is signed');
      if (has('XFA')) throw refused('holds an XFA form');
      if (has('Title') && ['Parent', 'Dest', 'A'].some(has)) bookmarks.push(textOf(pdf.resolve(get(value, 'Title'))));
      for (const key of ['Contents', 'CharProcs']) {
        const streams = get(value, key);
        const { items = [], entries = [] } = pdf.resolve(streams) ?? {};
        for (const each of [streams, ...items, ...entries.map((entry) => entry.value)]) if (each?.type === 'ref') drawings.add(each.num);
      }
      for (const entry of value.entries) {
        const swap = value === item.object.value ? item.swaps.get(entry.key) : undefined;
        const found = swap === undefined ? metadataIn(pdf, info, value, entry) : null;
        if (found !== null) removed.add(found);
        if (swap) item.changes.push({ start: entry.value.start, end: entry.value.end, text: swap });
        else if (found !== null || swap === null) item.changes.push({ start: entry.start, end: entry.value.end, text: '' });
        else walk(entry.value, item);
        if (found !== null || swap !== undefined) cut.push(entry.value);
      }
    }
  };

  while (pending.length > 0) {
    const ref = pending.pop();
    const object = kept.has(ref.num) ? null : pdf.target(ref);
    if (object === null) continue;
    const item = { object, stream: object.stream, refs: [], swaps: new Map(), changes: object.comments.map((range) => ({ ...range, text: '' })) };
    if (object.comments.length > 0) removed.add('a comment');
    kept.set(ref.num, item);
    if (object.stream) cleanStream(pdf, item, { removed, words, draws: drawings.has(ref.num) });
    walk(object.value, item);
  }
  if (words.some((text) => HOME_FOLDER.test(text))) throw refused("names a person's folder in a place the importer does not know");

  if (pdf.commented) removed.add('a comment');
  const left = pdf.revised ? 'an earlier revision' : leftover(pdf, reached(pdf, cut, kept));
  if (left !== null) removed.add(left);
  return { kept, removed, words, bookmarks };
}

/** The objects in use, and those that only what was cut led to, which its name in the report stands for. */
function reached(pdf, cut, kept) {
  const all = new Map([...kept].map(([num, { object }]) => [num, object]));
  const pending = [...cut];
  while (pending.length > 0) {
    const value = pending.pop();
    if (value.type === 'array') pending.push(...value.items);
    if (value.type === 'dict') pending.push(...value.entries.map((entry) => entry.value));
    const object = value.type === 'ref' && !all.has(value.num) ? pdf.target(value) : null;
    if (object === null) continue;
    all.set(value.num, object);
    pending.push(object.value);
  }
  return all;
}

/**
 * The comments in a stream that draws, and the words that stand beside what it draws (a description,
 * a replacement text): the strings inside its lists of properties. Every other string is on the page.
 */
function readDrawing(data) {
  const reader = new Reader(data);
  const text = data.toString('latin1');
  const said = [];
  for (let depth = 0; ; ) {
    reader.skip();
    const [byte, next] = [reader.peek(), reader.peek(1)];
    if (byte === undefined) return { comments: reader.comments, said };
    if (byte === 0x2f) reader.name();
    else if ((byte === 0x3c || byte === 0x3e) && next === byte) {
      depth += byte === 0x3c ? 1 : -1;
      reader.at += 2;
    } else if (byte === 0x28 || byte === 0x3c) {
      const value = byte === 0x28 ? reader.literal() : reader.hex();
      if (depth > 0) said.push(textOf({ type: 'string', value }));
    } else if (!isWord(byte)) reader.at += 1;
    else if (reader.word() === 'ID') {
      // The pixels of a small picture in the stream itself, up to its closing word.
      const end = /[\0\t\n\f\r ]EI(?=[\0\t\n\f\r ]|$)/g;
      end.lastIndex = reader.at;
      reader.at = end.test(text) ? end.lastIndex : data.length;
    }
  }
}

/** Takes the metadata out of a JPEG picture and the comments out of a drawing, and refuses a stream that carries metadata anywhere else. */
function cleanStream(pdf, item, { removed, words, draws }) {
  const dict = item.object.value;
  if (pdf.resolve(get(dict, 'F')) !== undefined) throw refused('keeps some of its data in another file');
  const { data, filters, left, parameters } = pdf.decode(item.object);
  if (draws || pdf.nameOf(dict, 'Subtype') === 'Form' || pdf.resolve(get(dict, 'PatternType'))?.value === 1) {
    if (left.length > 0) throw refused('draws a page in a form the importer does not know');
    const { comments, said } = readDrawing(data);
    words.push(...said);
    if (comments.length > 0) {
      removed.add('a comment');
      // Stored without a filter: compressed data could differ from one computer to the next.
      item.stream = Buffer.concat([{ end: 0 }, ...comments].map(({ end }, i) => data.subarray(end, comments[i]?.start)));
      item.swaps.set('Length', String(item.stream.length)).set('Filter', null).set('DecodeParms', null);
    }
    return;
  }
  // Plain pixels hold no metadata, and can be very large.
  if (pdf.nameOf(dict, 'Subtype') === 'Image' && left.length === 0) return;
  if (left.length === 1 && (left[0] === 'DCTDecode' || left[0] === 'DCT')) {
    let clean = null;
    try {
      clean = stripJpeg(data);
    } catch {
      // Readers draw many broken JPEGs. One stays as it is, unless the test below finds metadata.
    }
    if (clean && clean.removed.length > 0) {
      for (const name of clean.removed) removed.add(`${name} in a picture`);
      item.stream = clean.bytes;
      item.swaps.set('Length', String(clean.bytes.length));
      if (filters.length > 1) {
        // The picture is stored without the filters that were around it.
        if (parameters) throw refused('holds a picture in a form the importer does not know');
        item.swaps.set('Filter', '/DCTDecode').set('DecodeParms', null);
      }
      return;
    }
  }
  // XMP that some key other than Metadata leads to. Without its zeros, UTF-16 reads like any other text.
  const text = data.toString('latin1');
  const isMarked = METADATA_MARK.test(text) || METADATA_MARK.test(text.replaceAll('\0', ''));
  const isXmp = pdf.nameOf(dict, 'Type') === 'Metadata' || pdf.nameOf(dict, 'Subtype') === 'XML' || isMarked;
  if (isXmp) throw refused('carries metadata in a place the importer does not know');
}

/** What the ranges leave uncovered: "unused data", "a comment", or null for white space only. */
function uncovered(bytes, ranges) {
  let found = null;
  let at = 0;
  for (const { start, end } of [...ranges, { start: bytes.length, end: bytes.length }].sort((a, b) => a.start - b.start)) {
    if (start > at) {
      const reader = new Reader(bytes, at, start);
      reader.skip();
      if (reader.at < start) return 'unused data';
      if (reader.comments.length > 0) found = 'a comment';
    }
    at = Math.max(at, end);
  }
  return found;
}

/** What the file holds besides its structure and the objects that are accounted for. */
function leftover(pdf, objects) {
  const ranges = [...pdf.structure];
  const packs = new Set();
  for (const object of objects.values()) {
    if (object.pack === undefined) ranges.push(object);
    else packs.add(object.pack);
  }
  let found = null;
  for (const num of packs) {
    const { object, data, members, first } = pdf.pack(num);
    ranges.push(object);
    const values = members.flatMap(({ num: member }, i) => {
      return objects.has(member) && pdf.places.get(member).key === `${num}/${i}` ? [objects.get(member).value] : [];
    });
    if (values.length < members.length) return 'unused data';
    found ??= uncovered(data, [{ start: 0, end: first }, ...values]);
  }
  return uncovered(pdf.bytes, ranges) ?? found;
}

/** The new file: the kept objects numbered from 1 in their old order, one table, one trailer. */
function write(pdf, kept) {
  const parts = [];
  let length = 0;
  const add = (part) => {
    const bytes = typeof part === 'string' ? Buffer.from(part, 'latin1') : part;
    parts.push(bytes);
    length += bytes.length;
  };
  const numbers = new Map([...kept.keys()].sort((a, b) => a - b).map((num, i) => [num, i + 1]));
  const offsets = [];
  add(`%PDF-${pdf.version}\n%\xe2\xe3\xcf\xd3\n`);
  for (const [old, num] of numbers) {
    const { object, changes, refs, stream } = kept.get(old);
    const renumbered = refs.map(({ num: to, start, end }) => ({ start, end, text: numbers.has(to) ? `${numbers.get(to)} 0 R` : 'null' }));
    offsets.push(length);
    add(`${num} 0 obj\n`);
    let at = object.value.start;
    for (const { start, end, text } of [...changes, ...renumbered].sort((a, b) => a.start - b.start)) {
      // A comment may lie outside the value, or inside an entry that is cut already.
      if (start < at || end > object.value.end) continue;
      add(object.source.subarray(at, start));
      add(text);
      at = end;
    }
    add(object.source.subarray(at, object.value.end));
    if (stream) {
      add('\nstream\n');
      add(stream);
      add('\nendstream');
    }
    add('\nendobj\n');
  }
  const start = length;
  add(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`);
  for (const offset of offsets) add(`${String(offset).padStart(10, '0')} 00000 n \n`);
  // The old identifier was made from the file's path, date, and properties, so it goes too.
  const id = crypto.createHash('sha256').update(Buffer.concat(parts)).digest('hex').slice(0, 32);
  add(`trailer\n<< /Size ${offsets.length + 1} /Root ${numbers.get(pdf.root.num)} 0 R /ID [<${id}> <${id}>] >>\nstartxref\n${start}\n%%EOF\n`);
  return Buffer.concat(parts);
}

// ---------------------------------------------------------------------------------------------
// The proof
// ---------------------------------------------------------------------------------------------

/** What pdf.js reports about any file: it works these out itself, and no Info dictionary holds them. */
const DERIVED = new Set([
  'PDFFormatVersion', 'Language', 'EncryptFilterName', 'IsLinearized', 'IsAcroFormPresent', 'IsXFAPresent', 'IsCollectionPresent', 'IsSignaturesPresent',
]);

/** The words that a page draws, a note on it included, in the pieces it draws them in. The gaps are set as numbers. */
function drawnWords({ OPS }, { fnArray, argsArray }) {
  const pieces = argsArray.filter((_, i) => fnArray[i] === OPS.showText).map(([glyphs]) => glyphs);
  return pieces.map((glyphs) => glyphs.map((each) => (typeof each === 'number' ? (each < -200 ? ' ' : '') : (each?.unicode ?? ''))).join(''));
}

/** A file as pdf.js reads it: its properties by name, what they say, and the words and a digest of all that each page shows. */
async function readWithPdfJs(bytes) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { OPS } = pdfjs;
  const home = path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
  const folder = (name) => `${path.join(home, name)}/`;
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    disableFontFace: true,
    verbosity: 0,
    cMapUrl: folder('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: folder('standard_fonts'),
    wasmUrl: folder('wasm'),
    iccUrl: folder('iccs'),
  });
  try {
    const doc = await task.promise;
    const { info, metadata } = await doc.getMetadata();
    const properties = Object.keys(info).filter((key) => !DERIVED.has(key));
    const values = [...properties.map((key) => JSON.stringify(info[key])), metadata?.getRaw() ?? ''];
    if (metadata) properties.push('XMP');
    const pages = [];
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      const digest = crypto.createHash('sha256');
      const { items } = await page.getTextContent();
      const { fnArray, argsArray } = await page.getOperatorList();
      // The names of fonts hold a number pdf.js gives each document it opens, and notes and layers
      // go by the numbers of their objects, which are new in a copy.
      digest.update(JSON.stringify([page.view, page.rotate, items]).replace(/"g_d\d+_/g, '"g_'));
      digest.update(JSON.stringify([fnArray, argsArray]).replace(/"g_d\d+_/g, '"g_').replace(/"\d+R\d*"/g, '"R"'));
      for (const [i, operator] of fnArray.entries()) {
        const [name] = argsArray[i] ?? [];
        if ((operator !== OPS.paintImageXObject && operator !== OPS.paintImageXObjectRepeat) || typeof name !== 'string') continue;
        const store = name.startsWith('g_') ? page.commonObjs : page.objs;
        const picture = await new Promise((resolve, reject) => {
          const timer = setTimeout(reject, 60_000);
          store.get(name, (data) => {
            clearTimeout(timer);
            resolve(data);
          });
        });
        if (picture?.data) digest.update(picture.data);
      }
      const words = items.map(({ str = '', hasEOL }) => (hasEOL ? `${str}\n` : str));
      pages.push({ digest: digest.digest('hex'), words, drawn: drawnWords(pdfjs, { fnArray, argsArray }) });
      page.cleanup();
    }
    return { properties, values, pages };
  } catch {
    throw damaged();
  } finally {
    await task.destroy();
  }
}

/** The words of the pages, by place and in the pieces the file has them in. The text of a page leaves out what a note or a stamp on it draws. */
const wordsOfPages = (pages) => pages.flatMap(({ words, drawn }, i) => [words, drawn].map((pieces) => ({ where: `page ${i + 1}`, pieces })));

/** The pages that no check of words can see into, such as a scan. */
const wordlessPages = (pages) => pages.flatMap(({ words }, i) => (words.join('').trim() === '' ? [`page ${i + 1}, which has no text`] : []));

/** Every text that the objects of a file hold, whether or not a page uses them, and the names of what in them could not be read. */
function everyText(pdf) {
  const texts = [];
  const unread = new Set();
  const pending = [...pdf.trailers];
  // XMP is a stream that says so, or that an entry with that name leads to.
  const blocks = new Set();
  for (const num of pdf.places.keys()) {
    const object = pdf.fetch(num);
    if (object === null) continue;
    pending.push(object.value);
    if (pdf.nameOf(object.value, 'Type') === 'Metadata') blocks.add(num);
  }
  while (pending.length > 0) {
    const value = pending.pop();
    if (value.type === 'string') texts.push(textOf(value));
    if (value.type === 'array') pending.push(...value.items);
    if (value.type !== 'dict') continue;
    pending.push(...value.entries.map((entry) => entry.value));
    const block = get(value, 'Metadata');
    if (block?.type === 'ref') blocks.add(block.num);
  }
  for (const num of blocks) {
    const object = pdf.fetch(num);
    if (!object?.stream) continue;
    const { data, left } = pdf.decode(object);
    if (left.length > 0) unread.add('XMP');
    // Without its zeros, UTF-16 reads like any other text.
    else texts.push(data.toString().replaceAll('\0', ''));
  }
  return { texts, unread };
}

/** What a copy leaves out and `everyText` reads. The rest of it, such as an earlier revision or a comment, stays unread. */
const TEXTS = new Set([...INFO_NAMES, 'custom fields', 'an Info dictionary', 'XMP', "a note's author", 'a path on a computer']);

/**
 * All that a PDF says as it is, its properties, notes, and bookmarks included, whether or not it
 * could be cleaned. `unread` names what in it could not be read.
 */
export async function wordsOfPdf(bytes) {
  const { values, pages } = await readWithPdfJs(bytes);
  const unread = wordlessPages(pages);
  const beside = [...values];
  try {
    const pdf = new Pdf(bytes);
    const every = everyText(pdf);
    beside.push(...every.texts);
    unread.push(...every.unread);
    const { words, removed } = plan(pdf);
    beside.push(...words);
    unread.push(...[...removed].filter((what) => !TEXTS.has(what)));
  } catch (error) {
    // A signed file, one with another file in it, or one in an unusual shape.
    if (!(error instanceof FileProblem)) throw error;
    unread.push('some of what stands beside its pages');
  }
  return {
    words: [...wordsOfPages(pages), { where: 'its properties, a description, a link, or a bookmark', pieces: beside.map((text) => `${text}\n`) }],
    unread,
  };
}

/** Only the plain letters and digits of a text, so that two texts compare whatever their lines, spaces, signs, and accents. */
const lettersOf = (text) => text.normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();

/**
 * A PDF without its metadata, and the names of what was taken out: the same bytes when there is
 * none. `words` holds what the file still says, by place, in the pieces the file has it in, and
 * `unread` names the pages without any.
 */
export async function stripPdf(input) {
  const pdf = new Pdf(input);
  const { kept, removed, words, bookmarks } = plan(pdf);
  const unproven = () => new FileProblem('The PDF could not be shown to be the same file without its metadata.');
  const before = await readWithPdfJs(input);
  const shown = lettersOf(before.pages.flatMap((page) => page.words).join(''));
  const strays = bookmarks.filter((title) => !shown.includes(lettersOf(title)));
  if (strays.length > 0) {
    const count = `${strays.length} of ${bookmarks.length}`;
    throw new FileProblem(`A bookmark in the PDF says something that no page shows (${count}), such as a name taken off the page. Save the file again without it.`);
  }
  let bytes = input;
  if (removed.size === 0) {
    if (before.properties.length > 0) throw unproven();
  } else {
    bytes = write(pdf, kept);
    const after = await readWithPdfJs(bytes);
    if (plan(new Pdf(bytes)).removed.size > 0 || after.properties.length > 0) throw unproven();
    const same = before.pages.length === after.pages.length && before.pages.every(({ digest }, i) => digest === after.pages[i].digest);
    if (!same || before.pages.length === 0) throw unproven();
  }
  return {
    bytes,
    removed: [...removed],
    words: [...wordsOfPages(before.pages), { where: 'a description, a link, or a bookmark', pieces: words.map((text) => `${text}\n`) }],
    unread: wordlessPages(before.pages),
  };
}
