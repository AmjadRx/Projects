/**
 * What still needs a picture (ARCHITECTURE_R4.md section 6): every visible page without a cover,
 * every honors entry without evidence, and every experience entry without a photo or logo. The admin
 * lists it under "Needs a photo" in Settings, and scripts/photos-needed.mjs writes
 * docs/PHOTOS_NEEDED.md from it.
 *
 * A row names an entry, the field its picture goes in, and the kind of picture that would fit,
 * worked out from the page's kind and domain alone. It never says that such a picture, or the thing
 * in it, exists.
 *
 * No runtime imports, so Node can load this file for the script and the browser can use it. The
 * admin passes its working copy, which may hold a file that does not pass the schema yet.
 */
import type { Project, Site } from './types';

export interface PhotoNeeded {
  /** Names the entry by its own words, so it stays the same when the lists are reordered. */
  key: string;
  type: 'page' | 'honor' | 'experience';
  name: string;
  /** Where it is edited: the content file and the field path, as the content check writes them. */
  file: string;
  path: string;
  /** The kind of picture that would fit, as words that finish a sentence. */
  picture: string;
}

export const FITTING_PICTURES = {
  photo: 'a photo of the hardware',
  render: 'a render',
  schematic: 'a schematic view',
  scope: 'a scope capture',
  certificate: 'the certificate or a photo of it',
  logo: 'a photo or logo that may be published',
} as const;

/** Said beside the experience rows, in the admin and in docs/PHOTOS_NEEDED.md. */
export const EXPERIENCE_NOTE = 'The design has no place for these pictures, so the Experience page does not show one yet.';

const SITE_FILE = 'content/site.json';

const DRAWN = /\bcad\b/i;
const DIAGRAMMED = /\b(?:digital|electrical|logic|pcb|programming)\b/i;
const MEASURED = /\b(?:circuits?|controls?|electronics|embedded|instrumentation)\b/i;

/**
 * The picture that would fit a page's cover: a render for CAD work, and a schematic view for logic,
 * boards, and electrical systems. A lab or coursework page on circuits, embedded systems, or controls
 * is about a measurement, so a scope capture fits it; a project or a competition entry in the same
 * domain is about the thing itself.
 */
export function pictureForPage(page: Pick<Project, 'kind' | 'domain'>): string {
  const domain = textOf(page.domain);
  if (DRAWN.test(domain)) return FITTING_PICTURES.render;
  if (DIAGRAMMED.test(domain)) return FITTING_PICTURES.schematic;
  if ((page.kind === 'lab' || page.kind === 'coursework') && MEASURED.test(domain)) return FITTING_PICTURES.scope;
  return FITTING_PICTURES.photo;
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function hasFile(ref: { src?: unknown } | undefined): boolean {
  return textOf(ref?.src) !== '';
}

function wordsOfKey(text: unknown): string {
  return textOf(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '');
}

/**
 * Every row, pages first, then honors, then experience, each in the order of the content. An honor
 * without a title and a role with neither a role nor a company are on no page, so they have no row.
 */
export function photosNeeded({ site, projects }: { site: Site; projects: readonly Project[] }): PhotoNeeded[] {
  const rows: PhotoNeeded[] = [];
  const used = new Map<string, number>();
  // Entries with the same words are numbered, those that have their picture included, so adding one
  // picture changes no other entry's key.
  const keyOf = (type: PhotoNeeded['type'], ...words: unknown[]): string => {
    const base = [type, ...words.map(wordsOfKey)].join(':');
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    return n === 1 ? base : `${base}:${n}`;
  };

  for (const page of projects) {
    if (!page.visible || hasFile(page.cover)) continue;
    rows.push({
      key: `page:${page.slug}`,
      type: 'page',
      name: textOf(page.title) || page.slug,
      file: `content/projects/${page.slug}.json`,
      path: 'cover',
      picture: pictureForPage(page),
    });
  }
  (site.honors ?? []).forEach((honor, i) => {
    const name = textOf(honor.title);
    if (name === '') return;
    const key = keyOf('honor', honor.title, honor.year);
    if ((honor.evidence ?? []).some(hasFile)) return;
    rows.push({
      key,
      type: 'honor',
      name,
      file: SITE_FILE,
      path: `honors[${i}].evidence`,
      picture: FITTING_PICTURES.certificate,
    });
  });
  (site.experience ?? []).forEach((role, i) => {
    const name = [role.role, role.company].map(textOf).filter(Boolean).join(', ');
    if (name === '') return;
    const key = keyOf('experience', role.company, role.role);
    if (hasFile(role.logo)) return;
    rows.push({
      key,
      type: 'experience',
      name,
      file: SITE_FILE,
      path: `experience[${i}].logo`,
      picture: FITTING_PICTURES.logo,
    });
  });
  return rows;
}
