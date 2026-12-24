'use client';

import dynamic from 'next/dynamic';
import { useId, useState, type ReactNode } from 'react';
import type { DocumentViewerProps } from '@/components/viewers/types';
import { UI } from '@/lib/strings';

/** The reader loads when a visitor asks for a document, never with the page. */
const DocumentViewer = dynamic(() => import('@/components/viewers/document/DocumentViewer'), {
  ssr: false,
  loading: () => (
    <p className="ev-item__loading" role="status">
      {UI.viewers.loading}
    </p>
  ),
});

/**
 * "Read" on a document of the Evidence section: the reader opens under the row, already loading, and
 * a second press closes it. The file's own links (`children`) stand beside it and need no script.
 */
export default function ReadDocument({
  media,
  title,
  docType,
  children,
}: Pick<DocumentViewerProps, 'media' | 'docType'> & { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <div className="ev-item__actions">
        <button
          type="button"
          className="ar-btn ar-btn--secondary"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onClick={() => setOpen(!open)}
        >
          <span className="ar-btn__label">{UI.evidence.read}</span>
          <span className="ar-sr">{` ${title}`}</span>
        </button>
        {children}
      </div>
      {open ? (
        <div id={id} className="ev-item__reader">
          <DocumentViewer media={media} title={title} docType={docType} atOnce />
        </div>
      ) : null}
    </>
  );
}
