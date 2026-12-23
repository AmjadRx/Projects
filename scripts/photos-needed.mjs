/**
 * Writes docs/PHOTOS_NEEDED.md (ARCHITECTURE_R4.md section 6): every visible page without a cover,
 * every honors entry without evidence, and every experience entry without a picture, each with the
 * kind of picture that would fit (lib/photosNeeded.ts). The admin shows the same list.
 *
 * The file follows content/ alone and carries no date, so a second run changes nothing. A hidden
 * page is never named, because docs/ is public. Content that does not pass the schema is reported,
 * and nothing is written.
 *
 * Usage: npm run photos:needed [-- --root <repository directory>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 18)) {
  console.error(`photos:needed needs Node 22.18 or newer to load lib/*.ts directly (this is ${process.versions.node}).`);
  process.exit(1);
}

const { ProjectSchema, SiteSchema } = await import('../lib/schema.ts');
const { validateContent } = await import('../lib/lint.ts');
const { photosNeeded } = await import('../lib/photosNeeded.ts');

const rootArg = process.argv.indexOf('--root');
const ROOT =
  rootArg > -1 ? path.resolve(process.argv[rootArg + 1]) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = 'docs/PHOTOS_NEEDED.md';

const GROUPS = [
  { type: 'page', heading: 'Pages without a cover', column: 'page' },
  { type: 'honor', heading: 'Honors without evidence', column: 'honor' },
  {
    type: 'experience',
    heading: 'Experience without a picture',
    column: 'role',
    note: 'The design has no place for these pictures, so the Experience page does not show one yet.',
  },
];

function readContent() {
  const read = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  const names = fs.readdirSync(path.join(ROOT, 'content/projects')).filter((name) => name.endsWith('.json')).sort();
  return {
    site: { file: 'content/site.json', data: read('content/site.json') },
    projects: names.map((name) => ({ file: `content/projects/${name}`, data: read(`content/projects/${name}`) })),
  };
}

/** A name inside a table cell: one line, with nothing that would end the cell. */
function cell(text) {
  return text.replace(/\s+/g, ' ').replace(/[\\|]/g, '\\$&');
}

function markdown(rows) {
  const lines = [
    '# Photos still needed',
    '',
    'Every visible page without a cover, every honors entry without evidence, and every experience entry',
    'without a picture. `npm run photos:needed` writes this file from `content/`; the admin shows the same',
    'list in Settings, under "Needs a photo", with a link from each row to its editor.',
    '',
    'The last column is the kind of picture that would fit, worked out from the page\'s kind and domain. It',
    'does not say that such a picture exists.',
  ];
  for (const { type, heading, column, note } of GROUPS) {
    const group = rows.filter((row) => row.type === type);
    lines.push('', `## ${heading}`, '');
    if (note) lines.push(note, '');
    if (group.length === 0) {
      lines.push('None.');
      continue;
    }
    lines.push(`| ${column} | edited in | what would fit |`, '|---|---|---|');
    for (const row of group) lines.push(`| ${cell(row.name)} | \`${row.file}\`, \`${row.path}\` | ${row.picture} |`);
  }
  return `${lines.join('\n')}\n`;
}

const { content, findings } = validateContent(readContent(), { SiteSchema, ProjectSchema });
if (!content) {
  for (const f of findings) console.error(`ERROR   ${f.file}  ${f.path}  ${f.rule}  ${f.message}`);
  console.error(`photos:needed: the content does not pass the schema, so ${OUT} was not written.`);
  process.exit(1);
}

const rows = photosNeeded(content);
const text = markdown(rows);
const file = path.join(ROOT, OUT);
// Git may have given the file the line ends of this computer.
const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : null;
if (current !== text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
console.log(`photos:needed: ${rows.length} ${rows.length === 1 ? 'entry needs' : 'entries need'} a picture; ${OUT} ${current === text ? 'is up to date' : 'written'}.`);
