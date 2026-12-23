/**
 * One evidence file as the site stores it (scripts/evidence-import.mjs; ARCHITECTURE_R4.md section
 * 5): its bytes must be the type its name says, and it leaves here converted and without metadata.
 *
 * - Pictures become WebP (./evidence-picture.mjs).
 * - PDF and Office files lose their properties (./evidence-pdf.mjs, ./evidence-office.mjs).
 * - A video's packets are copied into a new container, as the admin's uploader does
 *   (lib/admin/convert/video.ts), which leaves the place, the device, and the dates behind.
 * - A GLB model and plain text are copied, once they are seen to hold nothing hidden.
 *
 * The admin's uploader takes more types than this. It cleans SVG drawings, turns the other model
 * formats into GLB, and asks the owner about sound and archives, so those wait for it (`AdminOnly`).
 */
import { fileTypeFromBuffer } from 'file-type';
import { FileProblem, HOME_FOLDER, LOCAL_PATH, METADATA_MARK, stripJpeg, stripPng } from './evidence-metadata.mjs';
import { stripOffice } from './evidence-office.mjs';
import { stripPdf } from './evidence-pdf.mjs';
import { extrasOf, toWebP } from './evidence-picture.mjs';

/** The importer cannot bring this file in, and the admin can. */
export class AdminOnly extends FileProblem {}

/** What the bytes behind an extension may be, in file-type's words (ACCEPTS in lib/admin/server/sniff.ts). */
const SIGNATURES = {
  jpg: ['jpg'],
  jpeg: ['jpg'],
  png: ['png', 'apng'],
  webp: ['webp'],
  avif: ['avif'],
  gif: ['gif'],
  pdf: ['pdf', 'ai'],
  docx: ['docx'],
  xlsx: ['xlsx'],
  pptx: ['pptx'],
  mp4: ['mp4', 'm4v', 'mov'],
  mov: ['mp4', 'm4v', 'mov'],
  webm: ['webm'],
  glb: ['glb'],
};

/** Types that the uploader turns into others, so the site has none of them. */
export const CONVERTED_IN_ADMIN = new Set(['heic', 'heif', 'step', 'stp']);

const WAITS = {
  drawing: 'An SVG drawing is made safe only by the uploader in the admin.',
  audio: 'A sound file goes through the uploader in the admin, which shows the names in it.',
  model: 'A model in this format is turned into GLB by the uploader in the admin.',
  data: 'An archive can hold files with metadata of their own. Clean those, then upload it in the admin.',
  captions: 'A captions file belongs to a video: add it in the admin.',
  office: 'The importer cleans Word, Excel, and PowerPoint files only. Save this one as a PDF.',
};

/** Video codecs browsers play and both containers carry. The uploader asks about any other. */
const VIDEO_CODECS = new Set(['avc', 'vp8', 'vp9', 'av1']);

async function rewrap(bytes, webm) {
  const { ALL_FORMATS, BufferSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, WebMOutputFormat } = await import('mediabunny');
  const input = new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!VIDEO_CODECS.has(await track?.getCodec())) throw new Error('codec');
    const target = new BufferTarget();
    const format = webm ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: 'in-memory' });
    const output = new Output({ format, target });
    // A track can have a name, which would go along with its packets.
    for (const add of ['addVideoTrack', 'addAudioTrack']) {
      const original = output[add].bind(output);
      output[add] = (source, metadata) => original(source, { ...metadata, name: undefined });
    }
    const conversion = await Conversion.init({
      input,
      output,
      tracks: 'primary',
      // Every packet is copied. A track that would have to be encoded again is dropped, and noticed below.
      copy: { mode: 'forced', shiftTolerance: Infinity },
      tags: { creationTime: null },
      showWarnings: false,
    });
    const dropped = conversion.discardedTracks.some(({ track: { type }, reason }) => reason !== 'discarded_by_user' && type !== 'subtitle');
    if (!conversion.isValid || dropped) throw new Error('track');
    await conversion.execute();
    return Buffer.from(target.buffer);
  } catch {
    throw new AdminOnly('This video cannot be cleaned without a browser: the uploader in the admin converts it.');
  } finally {
    input.dispose();
  }
}

/** True when a picture inside a model says more than its pixels, or cannot be read. */
async function isTagged(picture) {
  try {
    if (picture[0] === 0x89) return stripPng(picture).removed.length > 0;
    if (picture[0] === 0xff) return stripJpeg(picture).removed.length > 0;
    return (await extrasOf(picture)).length > 0;
  } catch {
    return true;
  }
}

/** The two parts of a GLB, its scene as data and the block of numbers and pictures after it, or null for a file with any other. */
function partsOf(bytes) {
  const parts = [];
  for (let at = 12; at < bytes.length; at = parts.at(-1).end) {
    const end = at + 8 > bytes.length ? Infinity : at + 8 + bytes.readUInt32LE(at);
    if (end > bytes.length) throw new Error('cut');
    parts.push({ type: bytes.toString('latin1', at + 4, at + 8), data: bytes.subarray(at + 8, end), end });
  }
  const [scene, block] = parts;
  if (bytes.readUInt32LE(8) !== bytes.length || scene?.type !== 'JSON') throw new Error('damaged');
  if (parts.length > 2 || (block && block.type !== 'BIN\0')) return null;
  const written = scene.data.toString('utf8');
  return { written, scene: JSON.parse(written), block: block?.data ?? Buffer.alloc(0) };
}

/**
 * The words of a GLB. Refuses a file that is damaged, or that says more than its shape: a note, a
 * path, a tagged picture, or data that nothing in the scene uses. The uploader drops all of that.
 */
async function wordsOfModel(bytes) {
  let parts;
  try {
    parts = partsOf(bytes);
  } catch {
    throw new FileProblem('The model is damaged.');
  }
  let says = parts === null || METADATA_MARK.test(bytes.toString('latin1'));
  const { written, scene, block } = parts ?? { written: '', scene: {}, block: Buffer.alloc(0) };
  // As the file writes them, without its brackets, and as they are read: a value, or the name of a field, can be written in codes.
  const words = [written.replace(/[^\p{L}\p{N}_.-]+/gu, ' ')];
  const say = (text) => words.push(text, text.replace(/[-_.]+/g, ' '));
  const used = new Set();
  const free = Buffer.from(block);
  JSON.stringify(scene, (key, value) => {
    // A buffer or a picture at another address cannot be looked at here.
    if (key === 'extras' || key === 'copyright' || key === 'uri') says = true;
    if (key === 'bufferView') used.add(value);
    if (typeof value === 'string') say(value);
    if (/\D/.test(key)) say(key);
    if (value?.buffer === 0) free.fill(0, value.byteOffset ?? 0, (value.byteOffset ?? 0) + value.byteLength);
    return value;
  });
  says ||= words.some((text) => LOCAL_PATH.test(text) || HOME_FOLDER.test(text));
  says ||= (scene.bufferViews ?? []).some((_, i) => !used.has(i)) || free.some((byte) => byte !== 0);
  for (const { bufferView } of scene.images ?? []) {
    const { byteOffset = 0, byteLength = 0 } = scene.bufferViews?.[bufferView] ?? {};
    says ||= await isTagged(block.subarray(byteOffset, byteOffset + byteLength));
  }
  if (says) throw new AdminOnly('The model carries notes, picture metadata, or data that nothing uses, which the uploader in the admin removes.');
  return words;
}

function plainText(bytes) {
  let text = null;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Not UTF-8: refused below.
  }
  // A web page or a drawing under a text name would be served from the site's own address.
  if (text === null || /[\0-\x08\x0e-\x1f\x7f]/.test(text) || /^\s*<[!?a-z]/i.test(text)) {
    throw new FileProblem('The file is not plain UTF-8 text.');
  }
  return text;
}

/**
 * The file to store: its bytes, its extension, the names of what was taken out of it, the words it
 * says, by place and in pieces, and the names of what in it has no words to read. `type` is its
 * entry in FILE_TYPES (lib/storage/rules.ts).
 */
export async function convert(bytes, { ext, group }) {
  const kept = { bytes, ext, removed: [], words: [], unread: [] };
  if (bytes.length === 0) throw new FileProblem('The file is empty.');
  if (ext === 'csv' || ext === 'txt') return { ...kept, words: [{ where: 'its text', pieces: [plainText(bytes)] }] };
  if (!Object.hasOwn(SIGNATURES, ext)) throw new AdminOnly(WAITS[group]);
  const found = await fileTypeFromBuffer(bytes).catch(() => undefined);
  if (!SIGNATURES[ext].includes(found?.ext)) {
    throw new FileProblem(`The file does not hold what its name says: it is named .${ext}${found ? ` and holds .${found.ext} data` : ''}.`);
  }
  switch (group) {
    case 'image':
      return { ...kept, ...(await toWebP(bytes, found.ext === 'apng' ? 'png' : found.ext)), ext: 'webp' };
    case 'document':
    case 'office':
      return { ...kept, ...(await (ext === 'pdf' ? stripPdf(bytes) : stripOffice(bytes, ext))) };
    case 'video':
      return { ...kept, bytes: await rewrap(bytes, ext === 'webm'), ext: ext === 'webm' ? 'webm' : 'mp4' };
    default:
      return { ...kept, words: [{ where: 'its scene', pieces: (await wordsOfModel(bytes)).map((text) => `${text}\n`) }] };
  }
}

/** The extension a file will have on the site, known from its name alone. */
export function storedExtension(ext, group) {
  const converted = { image: 'webp', model: 'glb' }[group];
  return converted ?? (ext === 'mov' ? 'mp4' : ext);
}
