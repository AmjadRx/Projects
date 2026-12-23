/**
 * The words inside the site's documents, for the two places that check them: the evidence importer
 * (./evidence-import.mjs), before a file comes in, and check:content, before every build. An import
 * can run where the private terms are not set, and nothing else reads a document afterwards.
 */
import { convert } from './evidence-convert.mjs';
import { FileProblem } from './evidence-metadata.mjs';

/** The documents whose words can be read, and what each is (FILE_TYPES in lib/storage/rules.ts). */
const GROUPS = { pdf: 'document', docx: 'document', xlsx: 'office', pptx: 'office', csv: 'data', txt: 'data' };

/** A document among the site's files. */
export const isDocument = (name) => Object.hasOwn(GROUPS, name.split('.').pop().toLowerCase());

/** The words of a document of the site, by place and in pieces, or null when they cannot be read. */
export async function wordsOfDocument(bytes, name) {
  const ext = name.split('.').pop().toLowerCase();
  try {
    return (await convert(bytes, { ext, group: GROUPS[ext] })).words;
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
