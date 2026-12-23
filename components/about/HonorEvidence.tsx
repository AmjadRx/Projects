'use client';

import dynamic from 'next/dynamic';
import { useRef, useState } from 'react';
import type { ResolvedMedia } from '@/lib/media';

const EvidenceLightbox = dynamic(() => import('./EvidenceLightbox'), { ssr: false });

/**
 * "View certificate" on an honors entry (ARCHITECTURE_R4.md 4.4): opens the entry's pictures in the
 * site's lightbox, whose code loads on the first open only. Closing gives focus back to the button.
 */
export default function HonorEvidence({ items, label, honor }: { items: ResolvedMedia[]; label: string; honor: string }) {
  const opener = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" ref={opener} className="ar-link ar-link--standalone st-hon__view" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="ar-link__text">{label}</span>
        <span className="ar-sr">{`: ${honor}`}</span>
      </button>
      {open ? (
        <EvidenceLightbox
          items={items}
          label={`${label}: ${honor}`}
          onClose={() => {
            setOpen(false);
            opener.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}
    </>
  );
}
