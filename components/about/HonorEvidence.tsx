'use client';

import { useRef } from 'react';
import { LazyLightbox, useLightbox } from '@/components/viewers/image/useLightbox';
import type { ResolvedMedia } from '@/lib/media';

/**
 * "View certificate" on an honors entry (ARCHITECTURE_R4.md 4.4): opens the entry's pictures in the
 * site's lightbox, as a photo on a page does: its code loads on the first open, behind a dialog that
 * says so and can be closed, and focus comes back to the button.
 */
export default function HonorEvidence({ items, label, honor }: { items: ResolvedMedia[]; label: string; honor: string }) {
  const opener = useRef<HTMLButtonElement>(null);
  const { openAt, open, close } = useLightbox();
  return (
    <>
      <button type="button" ref={opener} className="ar-link ar-link--standalone st-hon__view" aria-haspopup="dialog" onClick={() => open(0, opener.current)}>
        <span className="ar-link__text">{label}</span>
        <span className="ar-sr">{`: ${honor}`}</span>
      </button>
      {openAt !== null ? <LazyLightbox items={items} start={0} label={`${label}: ${honor}`} onClose={close} /> : null}
    </>
  );
}
