'use client';

import { LazyLightbox } from '@/components/viewers/image/useLightbox';
import type { ResolvedMedia } from '@/lib/media';

/** An honors entry's evidence in the site's lightbox, in a module of its own so /about loads none of it. */
export default function EvidenceLightbox({ items, label, onClose }: { items: ResolvedMedia[]; label: string; onClose: () => void }) {
  return <LazyLightbox items={items} start={0} label={label} onClose={onClose} />;
}
