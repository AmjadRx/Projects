/**
 * Which evidence a page shows (ARCHITECTURE_R4.md 3 and 4.4). An item with no file or address yet,
 * and one whose address the site does not link (a hidden page, the site's own repository), leaves no
 * trace: not on the page, not in the register's count, not in the feed.
 */
import { hasShowableFile } from './blocks';
import { hasText } from './format';
import type { LinkResolver } from './links';
import { isSafeMediaSrc, type ResolvedMedia } from './media';
import type { EvidenceItem, Project } from './types';

function isShown(item: EvidenceItem, resolveLink: LinkResolver): boolean {
  if (item.kind === 'repo' || item.kind === 'link') return resolveLink(item.url) !== null;
  if (item.kind === 'file') return hasText(item.media.src) && isSafeMediaSrc(item.media.src);
  return hasShowableFile(item.media);
}

/** The page's evidence as visitors see it, in the content's order. */
export function shownEvidence(page: Pick<Project, 'evidence'>, resolveLink: LinkResolver): EvidenceItem[] {
  return (page.evidence ?? []).filter((item) => isShown(item, resolveLink));
}

/** The same media with no download address, for a viewer whose file the content does not offer. */
export function withoutDownload(media: ResolvedMedia): ResolvedMedia {
  return { ...media, file: { ...media.file, downloadHref: '' } };
}
