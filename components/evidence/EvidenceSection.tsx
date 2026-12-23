import { ArrowUpRight, Download } from 'lucide-react';
import type { ReactNode } from 'react';
import Icon from '@/components/sheet/Icon';
import TextLink from '@/components/sheet/TextLink';
import ImageZoom from '@/components/viewers/image/ImageZoom';
import ModelViewer from '@/components/viewers/model/ModelViewer';
import RepoCard from '@/components/viewers/repo/RepoCard';
import DownloadLink from '@/components/viewers/shared/DownloadLink';
import VideoPlayer from '@/components/viewers/video/VideoPlayer';
import { shownEvidence, withoutDownload } from '@/lib/evidence';
import { hasText } from '@/lib/format';
import type { LinkResolver } from '@/lib/links';
import { documentTypeOf, formatBytes, type ResolvedFile } from '@/lib/media';
import { resolveFile, resolveMedia } from '@/lib/media-server';
import { EVIDENCE_KINDS } from '@/lib/schema';
import { UI } from '@/lib/strings';
import type { EvidenceItem, Project } from '@/lib/types';
import { cn } from '@/lib/utils';
import ReadDocument from './ReadDocument';

/** Pictures, models, and videos stand in their viewer; every other kind is a row in one panel. */
const MEDIA_KINDS = new Set<EvidenceItem['kind']>(['image', 'model', 'video']);

/** A picture's width as drawn: two across the page's column of eight from 768 px. */
const PICTURE_SIZES = '(min-width: 1344px) 384px, (min-width: 1024px) 32vw, (min-width: 768px) 46vw, calc( 100vw - 40px)';

/** The files a browser shows in a tab of its own. It downloads any other. */
const SHOWN_IN_A_TAB = new Set(['pdf', 'txt', 'webp', 'png', 'jpg', 'jpeg', 'gif', 'avif', 'svg', 'mp4', 'webm']);

/** Opens the file itself, in a new tab when the browser can show it. It needs no script. */
function OpenFile({ file, title }: { file: ResolvedFile; title: string }) {
  const inTab = SHOWN_IN_A_TAB.has(file.ext);
  return (
    <a href={file.src} target={inTab ? '_blank' : undefined} rel="noopener noreferrer" className="ar-link ar-link--standalone">
      <span className="ar-link__text">{UI.evidence.openFile}</span>
      <span className="ar-sr">{` ${title}, ${inTab ? UI.evidence.newTab : UI.evidence.downloads}`}</span>
      <Icon icon={inTab ? ArrowUpRight : Download} size={16} />
    </a>
  );
}

/**
 * A file's own links: "Open file", and a download only when the content offers one. A file whose
 * bytes are not its extension's type gets neither (R-16).
 */
function FileLinks({ item, file }: { item: EvidenceItem; file: ResolvedFile }) {
  if (!file.downloadHref) return null;
  return (
    <>
      <OpenFile file={file} title={item.title.trim()} />
      {item.download ? <DownloadLink file={file} /> : null}
    </>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return <div className="ev-item__actions">{children}</div>;
}

/**
 * What opens an item, by its kind: the site's own viewer, reader, or card. A file has its links alone:
 * the site's file row (components/viewers/file/) exists to offer a download, which evidence may not.
 */
function Viewer({ item, resolveLink }: { item: EvidenceItem; resolveLink: LinkResolver }) {
  switch (item.kind) {
    case 'repo':
      return <RepoCard url={item.url.trim()} />;
    case 'link': {
      const target = resolveLink(item.url);
      if (!target) return null;
      return (
        <Actions>
          <TextLink href={target.href} variant="standalone" external={target.external}>
            {UI.evidence.openLink}
            <span className="ar-sr">{` ${item.title.trim()}`}</span>
          </TextLink>
        </Actions>
      );
    }
    case 'file':
      return (
        <Actions>
          <FileLinks item={item} file={resolveFile(item.media.src.trim())} />
        </Actions>
      );
    default: {
      const media = resolveMedia(item.media);
      if (!media) return null;
      // The item's own links offer the file, so no viewer offers it a second time.
      const title = item.title.trim();
      const shown = { ...withoutDownload(media), caption: [item.caption, media.caption].find(hasText)?.trim() ?? title };
      if (item.kind === 'document') {
        const docType = documentTypeOf(media.file.src);
        const links = <FileLinks item={item} file={media.file} />;
        if (!docType) return <Actions>{links}</Actions>;
        return (
          <ReadDocument media={withoutDownload(media)} title={title} docType={docType}>
            {links}
          </ReadDocument>
        );
      }
      return (
        <div className="ev-item__viewer">
          {item.kind === 'image' ? <ImageZoom media={shown} label={title} fit="contain" aspect={4 / 3} sizes={PICTURE_SIZES} /> : null}
          {item.kind === 'model' ? <ModelViewer media={shown} label={title} views={['realistic', 'blueprint', 'thermal']} explode callouts={[]} /> : null}
          {item.kind === 'video' ? <VideoPlayer media={shown} label={title} /> : null}
          {item.download && media.file.downloadHref && media.kind !== 'embed' ? <DownloadLink file={media.file} /> : null}
        </div>
      );
    }
  }
}

/** "PDF document, 610 kB", for a file that a visitor opens. A download link says it itself. */
function fileDetails(item: EvidenceItem): string {
  if ((item.kind !== 'document' && item.kind !== 'file') || item.download) return '';
  const file = resolveFile(item.media.src.trim());
  return [file.typeLabel, formatBytes(file.sizeBytes)].filter(Boolean).join(', ');
}

function Item({ item, resolveLink }: { item: EvidenceItem; resolveLink: LinkResolver }) {
  const details = fileDetails(item);
  // A viewer prints the caption under its well.
  const caption = MEDIA_KINDS.has(item.kind) ? undefined : item.caption;
  return (
    <li className="ev-item">
      <div className="ev-item__head">
        <h4 className="ev-item__title">{item.title.trim()}</h4>
        {hasText(caption) ? <p className="ev-item__caption">{caption.trim()}</p> : null}
        <p className="ev-item__meta">
          <span className="ev-credit">{UI.evidence.credits[item.credit]}</span>
          {hasText(item.date) ? <span>{item.date.trim()}</span> : null}
          {details ? <span>{details}</span> : null}
        </p>
      </div>
      <Viewer item={item} resolveLink={resolveLink} />
    </li>
  );
}

/**
 * The Evidence section of a page (ARCHITECTURE_R4.md 4.4), after its blocks: what a visitor can open
 * that backs the page up, grouped by kind, each with its title, its caption, and who it is credited
 * to. A document is a row whose reader opens on "Read", so a page with ten reports loads none of them.
 * An item with nothing to open is left out (lib/evidence.ts); with none at all there is no section.
 */
export default function EvidenceSection({ page, resolveLink }: { page: Pick<Project, 'evidence'>; resolveLink: LinkResolver }) {
  const items = shownEvidence(page, resolveLink);
  if (items.length === 0) return null;
  return (
    <section className="ev" aria-labelledby="evidence">
      <h2 className="pj-h2" id="evidence">
        {UI.evidence.title}
      </h2>
      {EVIDENCE_KINDS.map((kind) => {
        const group = items.filter((item) => item.kind === kind);
        if (group.length === 0) return null;
        return (
          <section key={kind} className="ev-group" aria-labelledby={`evidence-${kind}`}>
            <h3 className="pj-h3" id={`evidence-${kind}`}>
              {UI.evidence.kinds[kind]}
            </h3>
            <ul className={cn('ev-list', MEDIA_KINDS.has(kind) ? 'ev-list--media' : 'ev-list--rows ar-glass')}>
              {group.map((item) => (
                <Item key={item.id} item={item} resolveLink={resolveLink} />
              ))}
            </ul>
          </section>
        );
      })}
    </section>
  );
}
