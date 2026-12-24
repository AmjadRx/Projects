/**
 * Small made-up files for tests/evidence-import.test.ts: a content folder, pictures with metadata,
 * PDF files put together the ways real programs do it, a Word file, and a video. The person, the
 * place, the path, and the program in them are invented, and a test looks for them afterwards.
 */
import zlib from 'node:zlib';
import JSZip from 'jszip';
import sharp from 'sharp';

/** Words that only the metadata of these files holds. None may be left in an imported file. */
export const AUTHOR = 'Ada Tester';
export const PROGRAM = 'Test Writer 1.0';
export const FOLDER = 'C:\\Users\\ada\\Reports';
export const CAMERA = 'TestCam 9000';
export const TRACES = [AUTHOR, PROGRAM, 'Users\\ada', 'Users\\\\ada', 'Users/ada', 'Users:ada', CAMERA];

// ---------------------------------------------------------------------------------------------
// Content
// ---------------------------------------------------------------------------------------------

export type Json = Record<string, any>;

export const site = (change: Json = {}): Json => ({
  schemaVersion: 3,
  settings: {
    themeDefault: 'dark',
    background: 'sky',
    heroMode: 'drawing',
    heroModel: { src: '', alt: '' },
    heroMedia: { kind: 'image', src: '', alt: '' },
    showAvailabilityBadge: false,
  },
  seo: { title: 'A test site', description: 'A site made for a test' },
  personal: {
    name: 'A name',
    tagline: 'A tagline',
    subTagline: '',
    location: 'A city',
    email: 'name@example.com',
    phone: '',
    availability: '',
    gpa: '',
    gpaLabel: '',
    graduation: '',
    school: 'A school',
    degree: 'A degree',
  },
  socialLinks: [],
  nav: [],
  now: [],
  stats: [],
  thesis: { kicker: '', headline: '', body: '', pillars: [] },
  about: { heading: 'About', paragraphs: [], facts: [] },
  skills: { groups: [] },
  experience: [],
  honors: [
    { title: 'A test prize', year: '2025', note: 'A note' },
    { title: 'Another prize', year: '2024', note: '' },
  ],
  education: [],
  contact: { heading: 'Contact', body: '' },
  ...change,
});

export const page = (slug: string, change: Json = {}): Json => ({
  slug,
  visible: true,
  title: `The page ${slug}`,
  subtitle: '',
  role: '',
  timeframe: '2025',
  status: 'completed',
  featured: false,
  order: 1,
  domain: 'Testing',
  tags: [],
  cover: { kind: 'image', src: '', alt: '' },
  links: [],
  pitch: '',
  highlights: [],
  blocks: [{ id: 'tp-a', type: 'text', md: 'Words.' }],
  ...change,
});

export const lab = (slug: string, change: Json = {}): Json => {
  const { slug: name, visible, ...rest } = page(slug, { domain: 'Circuits and electronics', ...change });
  return { slug: name, visible, kind: 'lab', course: { code: 'TEST 1L', title: 'A test course', term: 'Fall 2024' }, ...rest };
};

// ---------------------------------------------------------------------------------------------
// Pictures
// ---------------------------------------------------------------------------------------------

/** Pixels with a different color almost everywhere, as a photo has. `seed` moves them. */
export function photoPixels(width: number, height: number, seed = 0): Buffer {
  const data = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i += 1) {
    const [x, y] = [i % width, Math.floor(i / width)];
    data[i * 3] = (x * 255) / width;
    data[i * 3 + 1] = (y * 255) / height;
    data[i * 3 + 2] = ((x * 7 + y * 13 + seed * 40) % 97) + 60;
  }
  return data;
}

export const photo = (width = 320, height = 200, seed = 0) =>
  sharp(photoPixels(width, height, seed), { raw: { width, height, channels: 3 } });

/** What a phone writes into a picture: the camera, the person, the time, and the place. */
export const EXIF = {
  IFD0: { Make: 'Test', Model: CAMERA, Artist: AUTHOR, DateTime: '2025:03:04 05:06:07' },
  IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '37/1 20/1 59/1', GPSLongitudeRef: 'W', GPSLongitude: '121/1 56/1 20/1' },
};

/** A JPEG as a phone writes one, lying on its side. */
export function phonePhoto(width = 320, height = 200): Promise<Buffer> {
  return photo(width, height)
    .withExif(EXIF)
    .withMetadata({ orientation: 6 })
    .jpeg({ quality: 90 })
    .toBuffer();
}

/** A drawing: few colors on white, with see-through corners when asked. */
export function drawing(width = 240, height = 160, clear = false, mark = '#102030'): Promise<Buffer> {
  const corner = clear ? '' : `<rect width="${width}" height="${height}" fill="#ffffff"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${corner}<circle cx="60" cy="60" r="40" fill="#20a060"/><rect x="120" y="30" width="60" height="60" fill="${mark}"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

// ---------------------------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------------------------

/** An object of a PDF: its text, or a stream with the entries of its dictionary and its raw data. */
export type PdfObject = string | { dict: string; data: Buffer };
export type PdfObjects = Record<number, PdfObject>;

const deflated = (data: Buffer | string, dict = ''): PdfObject => ({ dict: `${dict} /Filter /FlateDecode`, data: zlib.deflateSync(data) });

export const PDF_TEXT = 'Torsion test report';

/** A report of one page: objects 1 to 5, the catalogue first. */
export const report = (): PdfObjects => ({
  1: '<< /Type /Catalog /Pages 2 0 R >>',
  2: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
  4: deflated(`BT /F1 24 Tf 72 700 Td (${PDF_TEXT}) Tj ET`),
  5: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
});

const escaped = (text: string) => text.replace(/[\\()]/g, '\\$&');
export const INFO = `<< /Title (${escaped(FOLDER)}\\\\report.docx) /Author (${AUTHOR}) /Creator (${PROGRAM}) /Producer (${PROGRAM}) /CreationDate (D:20250304050607Z) >>`;
export const XMP: PdfObject = {
  dict: '/Type /Metadata /Subtype /XML',
  data: Buffer.from(
    `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator><rdf:Seq><rdf:li>${AUTHOR}</rdf:li></rdf:Seq></dc:creator></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`,
  ),
};

const body = (object: PdfObject) =>
  typeof object === 'string'
    ? Buffer.from(object, 'latin1')
    : Buffer.concat([Buffer.from(`<< ${object.dict} /Length ${object.data.length} >>\nstream\n`, 'latin1'), object.data, Buffer.from('\nendstream')]);

/** Adds text and objects to the end of a file, and knows where each object starts. */
class PdfWriter {
  readonly offsets = new Map<number, number>();
  bytes: Buffer;

  constructor(base: Buffer = Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1')) {
    this.bytes = base;
  }

  add(text: string | Buffer): this {
    this.bytes = Buffer.concat([this.bytes, typeof text === 'string' ? Buffer.from(text, 'latin1') : text]);
    return this;
  }

  objects(objects: PdfObjects): this {
    for (const [num, object] of Object.entries(objects)) {
      this.offsets.set(Number(num), this.bytes.length);
      this.add(`${num} 0 obj\n`).add(body(object)).add('\nendobj\n');
    }
    return this;
  }

  /** A cross-reference table of the objects written so far, one section for each run of numbers, and a trailer. */
  table(trailer: string, free: number[] = []): Buffer {
    const start = this.bytes.length;
    const entries = new Map([...free.map((num) => [num, null] as const), ...this.offsets, [0, null] as const].sort(([a], [b]) => a - b));
    let text = 'xref\n';
    for (const num of entries.keys()) {
      if (!entries.has(num - 1)) {
        let count = 1;
        while (entries.has(num + count)) count += 1;
        text += `${num} ${count}\n`;
      }
      const offset = entries.get(num);
      text += offset === null || offset === undefined ? '0000000000 65535 f \n' : `${String(offset).padStart(10, '0')} 00000 n \n`;
    }
    return this.add(`${text}trailer\n<< /Size 100 ${trailer} >>\nstartxref\n${start}\n%%EOF\n`).bytes;
  }

  /** The plain objects packed into an object stream, and a cross-reference stream with a predictor, as Word and Acrobat write them. */
  packed(objects: PdfObjects, trailer: string, [packNumber, xrefNumber] = [90, 91]): { bytes: Buffer; start: number } {
    const plain = Object.entries(objects).filter(([, object]) => typeof object === 'string') as [string, string][];
    this.objects(Object.fromEntries(Object.entries(objects).filter(([, object]) => typeof object !== 'string')));
    let at = 0;
    const heads = plain.map(([num, text]) => {
      const head = `${num} ${at}`;
      at += text.length + 1;
      return head;
    });
    const first = `${heads.join(' ')} `;
    this.objects({ [packNumber]: deflated(Buffer.from(first + plain.map(([, text]) => text).join(' '), 'latin1'), `/Type /ObjStm /N ${plain.length} /First ${first.length}`) });
    const start = this.bytes.length;
    const rows = new Map<number, number[]>([[0, [0, 0, 0, 0]]]);
    for (const [num, offset] of [...this.offsets, [xrefNumber, start] as const]) rows.set(num, [1, offset >> 8, offset & 255, 0]);
    plain.forEach(([num], i) => rows.set(Number(num), [2, 0, packNumber, i]));
    const numbers = [...rows.keys()].sort((a, b) => a - b);
    // Predictor 12: each row starts with the filter "Up" and holds the difference from the row above.
    const data = numbers.map((num) => rows.get(num)!).flatMap((row, i, all) => [2, ...row.map((value, x) => (value - (all[i - 1]?.[x] ?? 0)) & 255)]);
    const dict = `/Type /XRef /Size 100 /W [1 2 1] /Index [${numbers.map((num) => `${num} 1`).join(' ')}] ${trailer} /DecodeParms << /Predictor 12 /Columns 4 >>`;
    this.objects({ [xrefNumber]: deflated(Buffer.from(data), dict) });
    return { bytes: this.bytes, start };
  }
}

/** A PDF with a classic table. */
export const pdf = (objects: PdfObjects, trailer = ''): Buffer => new PdfWriter().objects(objects).table(`/Root 1 0 R ${trailer}`);

/** A PDF whose plain objects, the Info dictionary among them, are packed into a compressed stream. */
export function packedPdf(objects: PdfObjects, trailer = ''): Buffer {
  const { bytes, start } = new PdfWriter().packed(objects, `/Root 1 0 R ${trailer}`);
  return Buffer.concat([bytes, Buffer.from(`startxref\n${start}\n%%EOF\n`)]);
}

/** A file changed by adding to its end, as most editors save: the old objects stay where they were. */
export function revisedPdf(base: Buffer, objects: PdfObjects, trailer = '', free: number[] = []): Buffer {
  const previous = /startxref\n(\d+)\n%%EOF\n$/.exec(base.toString('latin1'))![1];
  return new PdfWriter(base).objects(objects).table(`/Root 1 0 R /Prev ${previous} ${trailer}`, free);
}

/**
 * A hybrid file: a table for old readers, and a stream that adds the packed objects. Word writes the
 * stream as a second section. Others name it in the only one, whose table calls its objects free.
 */
export function hybridPdf(objects: PdfObjects, packed: PdfObjects, trailer = '', sections: 1 | 2 = 2): Buffer {
  if (sections === 1) {
    const writer = new PdfWriter().objects(objects);
    const { start } = writer.packed(packed, '/Root 1 0 R');
    return writer.table(`/Root 1 0 R /XRefStm ${start} ${trailer}`, Object.keys(packed).map(Number));
  }
  const base = new PdfWriter().objects(objects).table(`/Root 1 0 R ${trailer}`);
  const previous = /startxref\n(\d+)\n%%EOF\n$/.exec(base.toString('latin1'))![1];
  const writer = new PdfWriter(base);
  const { start } = writer.packed(packed, '/Root 1 0 R');
  const at = writer.bytes.length;
  return writer.add(`xref\n0 0\ntrailer\n<< /Size 100 /Root 1 0 R /Prev ${previous} /XRefStm ${start} ${trailer} >>\nstartxref\n${at}\n%%EOF\n`).bytes;
}

/** The report with a JPEG of 64 by 40 on its page, object 6, as it is or inside another filter. */
export function illustrated(jpeg: Buffer, filter: 'plain' | 'flate' | 'ascii85' = 'plain'): PdfObjects {
  const data = { plain: jpeg, flate: zlib.deflateSync(jpeg), ascii85: ascii85(jpeg) }[filter];
  const name = { plain: '/DCTDecode', flate: '[/FlateDecode /DCTDecode]', ascii85: '[/ASCII85Decode /DCTDecode]' }[filter];
  const objects = report();
  objects[3] = String(objects[3]).replace('/Font <<', '/XObject << /Im1 6 0 R >> /Font <<');
  objects[4] = deflated(`q 200 0 0 125 72 500 cm /Im1 Do Q BT /F1 24 Tf 72 700 Td (${PDF_TEXT}) Tj ET`);
  objects[6] = { dict: `/Type /XObject /Subtype /Image /Width 64 /Height 40 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter ${name}`, data };
  return objects;
}

function ascii85(data: Buffer): Buffer {
  let out = '';
  for (let i = 0; i < data.length; i += 4) {
    const group = data.subarray(i, i + 4);
    let value = Buffer.concat([group, Buffer.alloc(4 - group.length)]).readUInt32BE(0);
    if (value === 0 && group.length === 4) {
      out += 'z';
      continue;
    }
    const digits: string[] = [];
    for (let d = 0; d < 5; d += 1) {
      digits.unshift(String.fromCharCode((value % 85) + 33));
      value = Math.floor(value / 85);
    }
    out += digits.slice(0, group.length + 1).join('');
  }
  return Buffer.from(`${out}~>`);
}

// ---------------------------------------------------------------------------------------------
// Word
// ---------------------------------------------------------------------------------------------

export const WORD_TEXT = 'Tension test report';

const RELATIONSHIPS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006';
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

/** The parts of a Word file that names its author, its folders, and its program in the usual places. */
export async function wordParts(): Promise<Record<string, string | Buffer>> {
  return {
    '[Content_Types].xml':
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels': `<Relationships xmlns="${RELATIONSHIPS}"><Relationship Id="rId1" Type="${OFFICE}/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="${RELATIONSHIPS}/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${OFFICE}/relationships/extended-properties" Target="docProps/app.xml"/><Relationship Id="rId4" Type="${OFFICE}/relationships/custom-properties" Target="docProps/custom.xml"/><Relationship Id="rId5" Type="${RELATIONSHIPS}/metadata/thumbnail" Target="docProps/thumbnail.jpeg"/></Relationships>`,
    'docProps/core.xml': `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:creator>${AUTHOR}</dc:creator><cp:lastModifiedBy>${AUTHOR}</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">2025-03-04T05:06:07Z</dcterms:created></cp:coreProperties>`,
    'docProps/app.xml': `<Properties xmlns="${OFFICE}/extended-properties"><Template>${FOLDER}\\Lab.dotx</Template><Application>${PROGRAM}</Application><Company>Test Company</Company><Pages>1</Pages></Properties>`,
    'docProps/custom.xml': `<Properties xmlns="${OFFICE}/custom-properties" xmlns:vt="${OFFICE}/docPropsVTypes"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="Reviewer"><vt:lpwstr>${AUTHOR}</vt:lpwstr></property></Properties>`,
    'docProps/thumbnail.jpeg': await phonePhoto(16, 16),
    'word/document.xml':
      `<w:document ${W} xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body><w:p><w:r><w:t>${WORD_TEXT} by ${AUTHOR}</w:t></w:r></w:p>` +
      `<w:p><w:ins w:id="1" w:author="${AUTHOR}" w:date="2025-03-04T05:06:07Z"><w:r><w:t>a line that says author="${AUTHOR}"</w:t></w:r></w:ins></w:p>` +
      `<w:p><w:r><w:drawing><wp:inline><wp:docPr id="1" name="Picture 1" descr="${FOLDER}\\bench.jpg"/></wp:inline></w:drawing></w:r></w:p></w:body></w:document>`,
    'word/_rels/document.xml.rels': `<Relationships xmlns="${RELATIONSHIPS}"><Relationship Id="rId1" Type="${OFFICE}/relationships/comments" Target="comments.xml"/><Relationship Id="rId2" Type="${OFFICE}/relationships/image" Target="media/image1.jpeg"/><Relationship Id="rId3" Type="${OFFICE}/relationships/settings" Target="settings.xml"/></Relationships>`,
    'word/comments.xml': `<w:comments ${W}><w:comment w:id="0" w:author="${AUTHOR}" w:initials="AT"><w:p><w:r><w:t>Check this value.</w:t></w:r></w:p></w:comment></w:comments>`,
    'word/people.xml': `<w15:people xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"><w15:person w15:author="${AUTHOR}"><w15:presenceInfo w15:providerId="AD" w15:userId="S::ada@example.edu::1"/></w15:person></w15:people>`,
    'word/settings.xml': `<w:settings ${W}><w:attachedTemplate r:id="rId1"/></w:settings>`,
    'word/_rels/settings.xml.rels': `<Relationships xmlns="${RELATIONSHIPS}"><Relationship Id="rId1" Type="${OFFICE}/relationships/attachedTemplate" Target="file:///${FOLDER}\\Lab.dotx" TargetMode="External"/></Relationships>`,
    'word/media/image1.jpeg': await phonePhoto(64, 40),
  };
}

/** The parts of an Excel file with a comment, a printer, and one cell, which holds `cell`. */
export const sheetParts = (cell: string, change: Record<string, string | Buffer> = {}): Record<string, string | Buffer> => {
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const to = (id: number, type: string, target: string) => `<Relationship Id="rId${id}" Type="${OFFICE}/relationships/${type}" Target="${target}"/>`;
  const relationships = (...list: string[]) => `<Relationships xmlns="${RELATIONSHIPS}">${list.join('')}</Relationships>`;
  return {
    '[Content_Types].xml':
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/printerSettings/printerSettings1.bin" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.printerSettings"/></Types>',
    '_rels/.rels': relationships(to(1, 'officeDocument', 'xl/workbook.xml')),
    'xl/workbook.xml': `<workbook xmlns="${main}" xmlns:r="${OFFICE}/relationships"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': relationships(to(1, 'worksheet', 'worksheets/sheet1.xml')),
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="${main}" xmlns:r="${OFFICE}/relationships"><sheetData><row r="1"><c r="A1" t="str">${cell}</c></row></sheetData><pageSetup orientation="portrait" r:id="rId1"/></worksheet>`,
    'xl/worksheets/_rels/sheet1.xml.rels': relationships(to(1, 'printerSettings', '../printerSettings/printerSettings1.bin'), to(2, 'comments', '../comments1.xml')),
    'xl/printerSettings/printerSettings1.bin': Buffer.from(`\\\\printers\\${AUTHOR}`, 'utf16le'),
    'xl/comments1.xml': `<comments xmlns="${main}"><authors><author>${AUTHOR}</author></authors><commentList><comment ref="A1" authorId="0"><text><r><t>${AUTHOR}:</t></r><r><t>\nCheck this value.</t></r></text></comment></commentList></comments>`,
    ...change,
  };
};

export async function zipOf(parts: Record<string, string | Buffer>, comment?: string): Promise<Buffer> {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(parts)) zip.file(name, content, { createFolders: false });
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', comment });
}

export async function unzip(bytes: Buffer): Promise<Record<string, Buffer>> {
  const zip = await JSZip.loadAsync(bytes);
  const entries = Object.values(zip.files).filter((entry) => !entry.dir);
  return Object.fromEntries(await Promise.all(entries.map(async (entry) => [entry.name, await entry.async('nodebuffer')] as const)));
}

// ---------------------------------------------------------------------------------------------
// Models and video
// ---------------------------------------------------------------------------------------------

/** A GLB model: its scene, and the picture on its surface when it has one. */
export function glb(scene: Json | string, picture?: Buffer, data = picture, more?: Buffer): Buffer {
  const chunk = (type: string, data: Buffer, fill: number) => {
    const size = Math.ceil(data.length / 4) * 4;
    const head = Buffer.alloc(8);
    head.writeUInt32LE(size);
    head.write(type, 4, 'latin1');
    return Buffer.concat([head, data, Buffer.alloc(size - data.length, fill)]);
  };
  const byteLength = picture?.length;
  const surface = picture && { buffers: [{ byteLength }], bufferViews: [{ buffer: 0, byteLength }], images: [{ bufferView: 0, mimeType: 'image/png' }] };
  const words = typeof scene === 'string' ? scene : JSON.stringify({ ...scene, ...surface });
  const body = [chunk('JSON', Buffer.from(words), 0x20), ...(data ? [chunk('BIN\0', data, 0)] : []), ...(more ? [chunk('NOTE', more, 0)] : [])];
  const head = Buffer.from('glTF\x02\0\0\0\0\0\0\0', 'latin1');
  head.writeUInt32LE(body.reduce((sum, { length }) => sum + length, head.length), 8);
  return Buffer.concat([head, ...body]);
}

/** A video of three frames whose container says who made it, and where. */
export async function phoneVideo(): Promise<Buffer> {
  const { BufferTarget, EncodedPacket, EncodedVideoPacketSource, Mp4OutputFormat, Output } = await import('mediabunny');
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat(), target });
  const source = new EncodedVideoPacketSource('vp9');
  output.addVideoTrack(source, { frameRate: 30, name: `The camera of ${AUTHOR}` });
  output.setMetadataTags({ artist: AUTHOR, comment: CAMERA, raw: { '\u00a9xyz': '+37.3496-121.9390/' } });
  await output.start();
  for (let i = 0; i < 3; i += 1) {
    // The header of a key frame, which is all that is read of it.
    const frame = new EncodedPacket(new Uint8Array([0x82, 0x49, 0x83, 0x42, 0, 0, 0xf0, 0, 0xf6, i]), 'key', i / 30, 1 / 30);
    await source.add(frame, i === 0 ? { decoderConfig: { codec: 'vp09.00.10.08', codedWidth: 16, codedHeight: 16 } } : undefined);
  }
  await output.finalize();
  return Buffer.from(target.buffer!);
}
