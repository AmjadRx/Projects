/**
 * The words inside the site's documents, for the two places that check them: the evidence importer
 * (./evidence-import.mjs), before a file comes in, and check:content, before every build. An import
 * can run where the private terms are not set, and nothing else reads a document afterwards.
 */
import { FileProblem } from './evidence-metadata.mjs';
import { wordsOfOffice } from './evidence-office.mjs';
import { wordsOfPdf } from './evidence-pdf.mjs';

/** A text in the encoding that its mark names. Without one it is UTF-8, or has one byte to a letter, as Excel writes a CSV file. */
function plainText(bytes) {
  const mark = { fffe: 'utf-16le', feff: 'utf-16be' }[bytes.toString('hex', 0, 2)];
  let text;
  try {
    text = new TextDecoder(mark ?? 'utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes);
  }
  return { words: [{ where: 'its text', pieces: [text] }], unread: text.includes('\0') ? ['a text in an encoding that it does not name'] : [] };
}

const READERS = { pdf: wordsOfPdf, docx: wordsOfOffice, xlsx: wordsOfOffice, pptx: wordsOfOffice, csv: plainText, txt: plainText };

const extensionOf = (name) => name.split('.').pop().toLowerCase();

/** True for a document whose words can be read. */
export const isDocument = (name) => Object.hasOwn(READERS, extensionOf(name));

/**
 * All that a document of the site says as it is served, by place and in pieces, and the names of
 * what in it could not be read. Null for a file that is damaged or locked.
 */
export async function wordsOfDocument(bytes, name) {
  try {
    return await READERS[extensionOf(name)](bytes);
  } catch (error) {
    if (error instanceof FileProblem) return null;
    throw error;
  }
}

/** The first thing that `checkText` (lib/lint.ts) has against a file's words, with its place, or null. */
export function hitInWords(words, { checkText, rules, blocklist }) {
  // A link writes a space, and any other letter it wants, as "%20".
  const plain = (text) => text.replace(/(?:%[0-9a-f]{2})+/gi, (run) => Buffer.from(run.replaceAll('%', ''), 'hex').toString()).replace(/\s+/g, ' ');
  for (const { where, pieces } of words) {
    // A file may cut a line, a name, or a word into pieces, so they are read together and apart.
    for (const glue of ['', ' ']) {
      const [hit] = checkText(plain(pieces.join(glue)), rules, blocklist);
      if (hit) return { path: where, ...hit };
    }
  }
  return null;
}
