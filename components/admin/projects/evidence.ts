/**
 * Pure helpers for the Evidence editor (ARCHITECTURE_R4.md sections 3 and 8): new items and their
 * ids, what a change of kind keeps, and the credits an item may have. No React, so the tests run
 * them directly.
 */
import { fileNameOf } from '@/lib/media';
import { EVIDENCE_CREDITS, EVIDENCE_KINDS, isWrittenDocument, MEDIA_KINDS } from '@/lib/schema';
import type { EvidenceItem, MediaRef } from '@/lib/types';
import { clearedRef, KIND_WORDS, kindOfName, type LibraryKind, type MediaKind } from '../media/logic';
import { fromStart, withFields, withoutField } from './logic';

export type EvidenceKind = EvidenceItem['kind'];
export type EvidenceCredit = EvidenceItem['credit'];

export const EVIDENCE_KIND_WORDS: Readonly<Record<EvidenceKind, string>> = {
  image: KIND_WORDS.image,
  document: KIND_WORDS.document,
  model: KIND_WORDS.model,
  video: KIND_WORDS.video,
  file: KIND_WORDS.file,
  repo: 'Repository',
  link: 'Link',
};

export const EVIDENCE_KIND_OPTIONS = EVIDENCE_KINDS.map((value) => ({ value, label: EVIDENCE_KIND_WORDS[value] }));

/** The media each kind holds (lib/schema.ts). A repository and a link hold an address instead. */
export const EVIDENCE_MEDIA: Readonly<Record<EvidenceKind, readonly MediaKind[]>> = {
  image: ['image'],
  document: ['document'],
  model: ['model'],
  video: ['video', 'embed'],
  file: MEDIA_KINDS,
  repo: [],
  link: [],
};

/** The words of each credit's chip on the page (ARCHITECTURE_R4.md 4.4). */
export const CREDIT_WORDS: Readonly<Record<EvidenceCredit, string>> = {
  own: 'Own work',
  team: 'Team work',
  issued: 'Issued',
  coursework: 'Coursework',
  'team-coursework': 'Team coursework',
};

/** A file row's reference: any file, so it may have no media kind (lib/schema.ts). */
type FileRef = Partial<MediaRef> & { src: string };

/** What a reference holds, by its kind or else by its file's name; null without a file. */
function kindHeld(media: FileRef | undefined): LibraryKind | null {
  const src = media?.src?.trim() ?? '';
  return src === '' ? null : (media?.kind ?? kindOfName(fileNameOf(src)));
}

/** The part of an item its credits depend on. */
type Credited = { kind: EvidenceKind; media?: FileRef };

/** The credits to choose from: a report on a lab or coursework page is never own or team work. */
export function creditOptions(item: Credited, onLabs: boolean): { value: EvidenceCredit; label: string }[] {
  const offered = EVIDENCE_CREDITS.filter((credit) => !(onLabs && isWrittenDocument(item) && (credit === 'own' || credit === 'team')));
  return offered.map((value) => ({ value, label: CREDIT_WORDS[value] }));
}

/** Why an item's credit has to be chosen, or null. A new item has none (`newEvidenceItem`). */
export function creditIssue(item: Credited & { credit?: EvidenceCredit }, onLabs: boolean): string | null {
  if (creditOptions(item, onLabs).some((option) => option.value === item.credit)) return null;
  if (item.credit === undefined) return 'Choose who did the work. An item cannot be saved without its credit.';
  return onLabs && isWrittenDocument(item)
    ? 'A report on a lab or coursework page is coursework or team coursework. Choose which.'
    : 'Choose one of the credits in the list.';
}

/**
 * An id no item of the page has. The ids of imported items are "ev-" and digits (the manifest's),
 * and a later import updates an item by its id, so an item made here never takes that form.
 */
export function newEvidenceId(items: readonly Pick<EvidenceItem, 'id'>[]): string {
  const taken = new Set(items.map((item) => item.id));
  for (let n = items.length + 1; ; n += 1) {
    const id = `evidence-${n}`;
    if (!taken.has(id)) return id;
  }
}

/**
 * A new item: an image with no file and no title yet. Its credit is a claim about who did the work,
 * so it has none until the owner chooses, and the schema refuses the item until then. The keys
 * without a value hold their places in the file's order.
 */
export function newEvidenceItem(items: readonly Pick<EvidenceItem, 'id'>[]): EvidenceItem {
  const item = { id: newEvidenceId(items), kind: 'image', media: clearedRef({ kind: 'image' }), title: '', caption: undefined, credit: undefined };
  return item as unknown as EvidenceItem;
}

/** True when a visitor could download the item's file: a repository, a link, and a YouTube or Vimeo video have none. */
export function takesDownload(item: EvidenceItem): boolean {
  return EVIDENCE_MEDIA[item.kind]?.length > 0 && (item as { media?: { kind?: string } }).media?.kind !== 'embed';
}

/** The item without a download setting it has no use for. */
function withFittingDownload(item: EvidenceItem): EvidenceItem {
  return takesDownload(item) ? item : withoutField(item, 'download');
}

/** The item with another file or video. */
export function withEvidenceMedia(item: EvidenceItem, media: MediaRef): EvidenceItem {
  return withFittingDownload(withFields(item, { media } as Partial<EvidenceItem>));
}

/**
 * A file row's reference at another address. What it said of its old file (a kind, alt text, a
 * poster) goes with that file, and is back when an address that is being typed reads as it did.
 */
export function fileAt(media: FileRef | undefined, src: string, typed: boolean): FileRef {
  if (!media || !typed) return { src };
  return fromStart(media, (start) => (start.src === src ? start : { src }));
}

/**
 * A reference under another kind of evidence: whole when that kind takes its file, else empty. A file
 * row shows the words its file brings, so empty alt text stays behind.
 */
function mediaUnder(kind: EvidenceKind, media: FileRef | undefined): FileRef {
  const held = kindHeld(media);
  if (kind === 'file') {
    if (!media || held === null || held === 'embed') return { src: '' };
    return media.alt?.trim() === '' ? withoutField(media, 'alt') : media;
  }
  const taken = EVIDENCE_MEDIA[kind].find((mediaKind) => mediaKind === held);
  if (!media || taken === undefined) return clearedRef({ kind: EVIDENCE_MEDIA[kind][0] });
  return media.kind === taken ? media : { ...clearedRef({ kind: taken }), ...media, kind: taken };
}

/**
 * The item under another kind. Everything the new kind has a use for stays: the title, caption,
 * credit, and date always, the file when the kind takes it, the address between a repository and a
 * link, and the download setting where there is a file. The keys keep their places.
 */
export function withEvidenceKind(item: EvidenceItem, kind: EvidenceKind): EvidenceItem {
  if (item.kind === kind) return item;
  const old = item as { media?: FileRef; url?: string };
  const source = EVIDENCE_MEDIA[kind].length > 0 ? { media: mediaUnder(kind, old.media) } : { url: old.url ?? '' };
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(item)) {
    if (key === 'media' || key === 'url') Object.assign(out, source);
    else out[key] = key === 'kind' ? kind : value;
  }
  return withFittingDownload({ ...out, ...source } as unknown as EvidenceItem);
}
