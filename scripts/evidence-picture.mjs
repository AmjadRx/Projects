/**
 * Pictures for the evidence importer (scripts/evidence-import.mjs; ARCHITECTURE_R4.md section 5):
 * the WebP file the admin's uploader would store (lib/admin/convert/image.ts and webp.ts), made
 * without a browser. Orientation is applied, the long side is at most 2560 px and never enlarged,
 * a drawing is lossless and a photo lossy, with the same encoder and settings. Only pixels are
 * encoded, so no metadata survives, and one picture always gives the same bytes.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { FileProblem } from './evidence-metadata.mjs';

const require = createRequire(import.meta.url);

/** The admin's numbers (lib/admin/convert/util.ts). A test holds the two together. */
export const PHOTO_MAX_SIDE = 2560;
export const PHOTO_QUALITY = 0.85;
export const DRAWING_MAX_COLORS = 256;

/**
 * True when a PNG is a drawing (a diagram, a screenshot, a logo) rather than a photo: the judgement
 * of `looksLikeDrawing` in lib/admin/convert/webp.ts, which Node cannot load because of the "@/"
 * import behind it. The same test compares the two.
 */
export function looksLikeDrawing(data) {
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return true;
  const pixels = Math.floor(data.length / 4);
  if (pixels === 0) return false;
  const step = Math.max(1, Math.floor(pixels / 1_000_000));
  const counts = new Map();
  let sampled = 0;
  let other = 0;
  for (let p = 0; p < pixels; p += step) {
    const color = (data[p * 4] << 16) | (data[p * 4 + 1] << 8) | data[p * 4 + 2];
    const count = counts.get(color);
    if (count !== undefined) counts.set(color, count + 1);
    else if (counts.size < 4096) counts.set(color, 1);
    else other += 1;
    sampled += 1;
  }
  if (other === 0 && counts.size <= DRAWING_MAX_COLORS) return true;
  const main = [...counts.values()].sort((a, b) => b - a).slice(0, 24);
  return main.reduce((sum, count) => sum + count, 0) / sampled >= 0.85;
}

let encoder;

/** @jsquash/webp's encoder with its WebAssembly read from disk: left alone, it would fetch the file. */
function webpEncoder() {
  encoder ??= (async () => {
    const { default: encode, init } = await import('@jsquash/webp/encode.js');
    const wasm = (name) => fs.readFileSync(require.resolve(`@jsquash/webp/codec/enc/${name}`));
    // The package runs its SIMD build wherever the engine can, and must be given that build.
    const simd = wasm('webp_enc_simd.wasm');
    await init(await WebAssembly.compile(WebAssembly.validate(simd) ? simd : wasm('webp_enc.wasm')));
    return encode;
  })();
  return encoder;
}

/** A picture's pixels as sRGB with alpha, 8 bits each, upright whatever orientation it records. */
async function pixelsOf(bytes) {
  const { default: sharp } = await import('sharp');
  const { data, info } = await sharp(bytes, { autoOrient: true })
    .toColourspace('srgb')
    .ensureAlpha()
    .raw({ depth: 'uchar' })
    .toBuffer({ resolveWithObject: true });
  if (info.channels !== 4) throw new Error('The pixels are not RGBA.');
  return { data, width: info.width, height: info.height };
}

/** The names of what a picture carries besides its first frame's pixels. */
export async function extrasOf(bytes) {
  const { default: sharp } = await import('sharp');
  const { exif, xmp, iptc, comments, pages } = await sharp(bytes).metadata();
  const extras = { EXIF: exif, XMP: xmp, IPTC: iptc, text: comments?.length, 'the frames after the first': pages > 1 };
  return Object.keys(extras).filter((name) => extras[name]);
}

/** A picture as WebP, and the names of what was left out. `format` is what its bytes are ("png", "jpg"). */
export async function toWebP(bytes, format) {
  let source;
  let removed;
  try {
    [source, removed] = await Promise.all([pixelsOf(bytes), extrasOf(bytes)]);
  } catch {
    throw new FileProblem('The picture is damaged or cannot be read.');
  }
  const { default: sharp } = await import('sharp');
  const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  const raw = { width: source.width, height: source.height, channels: 4 };
  const data = scale === 1 ? source.data : await sharp(source.data, { raw }).resize(width, height, { fit: 'fill' }).raw().toBuffer();
  // The settings of `squashEncode` in lib/admin/convert/webp.ts.
  const settings =
    format === 'png' && looksLikeDrawing(data)
      ? { lossless: 1, quality: 50, method: 3, exact: 0 }
      : { quality: Math.round(PHOTO_QUALITY * 100), method: 4 };
  const encode = await webpEncoder();
  const webp = Buffer.from(await encode({ data: new Uint8ClampedArray(data), width, height }, settings));
  if ((await extrasOf(webp)).length > 0) throw new FileProblem('The metadata of the picture could not be removed.');
  return { bytes: webp, removed };
}

/** Levels of 255 a colour may be off by and still be the same: a canvas rounds see-through colours twice. */
const SAME_WITHIN = 2;

/**
 * True when a stored picture already shows what `next` shows, and carries no metadata. The admin
 * encodes in a browser, whose bytes differ from these for the very same picture, so a picture that
 * is already on the site is not replaced by its twin. Any change that can be seen fails the test,
 * however small a part of the picture it is.
 */
export async function samePicture(stored, next) {
  try {
    if ((await extrasOf(stored)).length > 0) return false;
    const [a, b] = await Promise.all([pixelsOf(stored), pixelsOf(next)]);
    if (a.width !== b.width || a.height !== b.height) return false;
    for (let i = 0; i < a.data.length; i += 4) {
      const [alphaA, alphaB] = [a.data[i + 3], b.data[i + 3]];
      if (Math.abs(alphaA - alphaB) > SAME_WITHIN) return false;
      for (let c = i; c < i + 3; c += 1) {
        if (Math.abs(a.data[c] * alphaA - b.data[c] * alphaB) > SAME_WITHIN * 255) return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}
