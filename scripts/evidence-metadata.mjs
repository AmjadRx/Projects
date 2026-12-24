/**
 * What the evidence importer (scripts/evidence-import.mjs) knows about metadata in files of any
 * kind: how a path on somebody's computer and a block of picture metadata look, and how to take
 * the metadata out of a JPEG or PNG picture without encoding it again. The PDF and Office modules
 * use it for the pictures inside documents: a photo pasted into a report keeps the camera's place
 * and time as surely as a loose one.
 */

/** Why the importer does not take a file, in a plain sentence that is safe to print. */
export class FileProblem extends Error {}

/**
 * A text that is a path on somebody's computer: a file address, a drive, a network share, or a home
 * folder. A PDF writes a drive as "/C/", and older Word for Mac parts folders with colons.
 */
export const LOCAL_PATH = /^\s*(?:file:[\\/]|[a-z]:[\\/]|\\\\[^\\]|\/(?:[a-z]\/)?(?:Users|home|Volumes|private|var|tmp|mnt)\/|[^:\\/]{1,64}:Users:|Macintosh HD:)/i;

/** A person's folder on a computer anywhere in a text. The same words inside a web address are no folder. */
export const HOME_FOLDER =
  /[a-z][:|][\\/]+(?:users|documents and settings)[\\/]|(?<![\w.~%/-])\/(?:[a-z]\/)?(?:users|home)\/|\.\.[\\/]+(?:users|home)[\\/]|:users:[^:]+:|file:[\\/]{2}/i;

/** The start of picture metadata inside other data: XMP, EXIF, EXIF in JPEG 2000, and Photoshop's block. */
export const METADATA_MARK = /<\?xpacket\s|<x:xmpmeta|<rdf:RDF|Exif\0\0(?:II\*\0|MM\0\*)|JpgTiffExif->JP2|Photoshop 3\.0\0/;

const startsWith = (bytes, at, text) => bytes.toString('latin1', at, at + text.length) === text;

/** The orientation an EXIF block records, 1 to 8. `tiff` is the block after "Exif" and two zeros. */
function orientationOf(tiff) {
  const little = startsWith(tiff, 0, 'II');
  const u16 = (at) => (at + 2 > tiff.length ? 0 : little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  if (tiff.length < 8) return 1;
  const first = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  for (let i = 0; i < u16(first); i += 1) {
    const at = first + 2 + i * 12;
    if (u16(at) === 0x0112) return u16(at + 8) >= 1 && u16(at + 8) <= 8 ? u16(at + 8) : 1;
  }
  return 1;
}

/** An EXIF block that says nothing but the orientation. */
function orientationBlock(orientation) {
  const block = Buffer.from('ffe100224578696600004d4d002a00000008000101120003000000010000000000000000', 'hex');
  block.writeUInt16BE(orientation, 28);
  return block;
}

const SEGMENT_NAMES = [
  ['Exif\0', 'EXIF'],
  ['http://ns.adobe.com/', 'XMP'],
  ['Photoshop 3.0\0', 'IPTC'],
];

/**
 * A JPEG without EXIF, XMP, IPTC, comments, its thumbnail, or anything after its end, and the names
 * of what was taken out. Kept: the image and its tables, the JFIF header, the colour profile, and
 * Adobe's colour information, which decoders read. With `keepOrientation`, a photo stored on its
 * side keeps the one EXIF field that turns it upright, which browsers and Word follow and PDF
 * readers do not. Throws when the bytes are not a whole JPEG.
 */
export function stripJpeg(input, { keepOrientation = false } = {}) {
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const damaged = () => new FileProblem('A JPEG picture in the file is damaged.');
  if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8) throw damaged();
  const kept = [bytes.subarray(0, 2)];
  const removed = new Set();
  let orientation = 1;
  for (let at = 2; ; ) {
    if (bytes[at] !== 0xff) throw damaged();
    while (bytes[at + 1] === 0xff) at += 1;
    const marker = bytes[at + 1];
    if (marker === undefined || marker === 0x00 || marker === 0xd8) throw damaged();
    if (marker === 0xd9) {
      kept.push(bytes.subarray(at, at + 2));
      if (bytes.subarray(at + 2).some((byte) => byte !== 0)) removed.add('data after its end');
      break;
    }
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      kept.push(bytes.subarray(at, at + 2));
      at += 2;
      continue;
    }
    if (at + 4 > bytes.length) throw damaged();
    const data = at + 4;
    let end = at + 2 + bytes.readUInt16BE(at + 2);
    if (end < data || end > bytes.length) throw damaged();
    const segment = bytes.subarray(at, end);
    if (marker === 0xe0 && startsWith(bytes, data, 'JFIF\0') && end - data >= 14) {
      // The header with a thumbnail of no size: a thumbnail can show what a later edit took out.
      const header = Buffer.from(bytes.subarray(at, data + 14));
      header.writeUInt16BE(16, 2);
      header.writeUInt16BE(0, 16);
      kept.push(header);
      if (!header.equals(segment)) removed.add('a thumbnail');
    } else if ((marker === 0xe2 && startsWith(bytes, data, 'ICC_PROFILE\0')) || (marker === 0xee && startsWith(bytes, data, 'Adobe'))) {
      kept.push(segment);
    } else if (marker === 0xfe || (marker >= 0xe0 && marker <= 0xef)) {
      const turned = keepOrientation && startsWith(bytes, data, 'Exif\0\0') ? orientationOf(bytes.subarray(data + 6, end)) : 1;
      if (turned > 1) orientation = turned;
      const name = SEGMENT_NAMES.find(([start]) => startsWith(bytes, data, start))?.[1];
      if (turned === 1 || !segment.equals(orientationBlock(turned))) removed.add(name ?? (marker === 0xfe ? 'a comment' : 'application data'));
    } else {
      // After a scan's header, the coded image runs to the next marker: 0xFF and anything but a stuffed zero or a restart.
      const coded = (next) => bytes[next] !== 0xff || bytes[next + 1] === 0 || (bytes[next + 1] >= 0xd0 && bytes[next + 1] <= 0xd7);
      if (marker === 0xda) while (end < bytes.length && coded(end)) end += 1;
      kept.push(bytes.subarray(at, end));
      // Some writers leave the end marker out, and decoders accept that.
      if (end >= bytes.length) break;
    }
    at = end;
  }
  if (orientation > 1) kept.splice(1, 0, orientationBlock(orientation));
  return { bytes: Buffer.concat(kept), removed: [...removed] };
}

/** Optional PNG chunks that describe only the picture. Any other optional chunk is metadata. */
const PNG_KEEP = new Set([
  'tRNS', 'cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'cICP', 'mDCv', 'cLLi', 'bKGD', 'hIST', 'pHYs', 'sPLT', 'acTL', 'fcTL', 'fdAT',
]);
const PNG_NAMES = { eXIf: 'EXIF', tIME: 'a date', tEXt: 'text', zTXt: 'text', iTXt: 'text' };

/** A PNG without its text, EXIF, date, and unknown optional chunks, and the names of what was taken out. */
export function stripPng(input) {
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const damaged = () => new FileProblem('A PNG picture in the file is damaged.');
  if (!startsWith(bytes, 0, '\x89PNG\r\n\x1a\n')) throw damaged();
  const kept = [bytes.subarray(0, 8)];
  const removed = new Set();
  for (let at = 8; ; ) {
    if (at + 12 > bytes.length) throw damaged();
    const type = bytes.toString('latin1', at + 4, at + 8);
    const end = at + 12 + bytes.readUInt32BE(at);
    if (!/^[A-Za-z]{4}$/.test(type) || end > bytes.length) throw damaged();
    const optional = type >= 'a';
    if (!optional || PNG_KEEP.has(type)) kept.push(bytes.subarray(at, end));
    else removed.add(PNG_NAMES[type] ?? 'application data');
    at = end;
    if (type !== 'IEND') continue;
    if (at < bytes.length) removed.add('data after its end');
    return { bytes: Buffer.concat(kept), removed: [...removed] };
  }
}
