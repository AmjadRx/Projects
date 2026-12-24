'use client';

/**
 * "Needs a photo" (ARCHITECTURE_R4.md sections 6 and 8): the list `npm run photos:needed` writes to
 * docs/PHOTOS_NEEDED.md, worked out from the working copy, so a row leaves once its picture is
 * added. Each row is a link to its editor, and following it lands on the field, as a warning does.
 */
import { useMemo, type MouseEvent } from 'react';
import { locate } from '@/lib/admin/locate';
import { EXPERIENCE_NOTE, photosNeeded, type PhotoNeeded } from '@/lib/photosNeeded';
import { useAdmin, useAdminStore } from '../state/hooks';
import { Badge, Section } from '../ui/bits';
import { plural } from './format';
import { formatRoute } from './route';

const TYPE_WORDS: Readonly<Record<PhotoNeeded['type'], string>> = {
  page: 'Page',
  honor: 'Honor',
  experience: 'Experience',
};

export function PhotosNeededPanel() {
  const store = useAdminStore();
  const doc = useAdmin((s) => s.doc);
  const rows = useMemo(() => (doc ? photosNeeded({ site: doc.site, projects: doc.projects.map((entry) => entry.data) }) : []), [doc]);

  const open = (event: MouseEvent<HTMLAnchorElement>, row: PhotoNeeded) => {
    // A new tab or window keeps the link's own behaviour.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    store.reveal(row.file, row.path);
  };

  return (
    <Section
      title="Needs a photo"
      description="Visible pages without a cover, honors without evidence, and experience entries without a picture, each with the kind of picture that would fit. Select one to go to its field."
    >
      <p className="adm-muted" aria-live="polite">
        {rows.length === 0 ? 'Nothing needs a photo.' : `${plural(rows.length, 'entry', 'entries')} without a picture.`}
      </p>
      {rows.some(({ type }) => type === 'experience') ? <p className="adm-muted">Experience entries: {EXPERIENCE_NOTE}</p> : null}
      {rows.length > 0 ? (
        <ul className="adm-findings" aria-label="Needs a photo">
          {rows.map((row) => {
            const where = locate(row.file, row.path);
            return (
              <li key={row.key}>
                <a className="adm-finding" href={where ? formatRoute(where.tab, where.slug) : undefined} onClick={(event) => open(event, row)}>
                  <span className="adm-finding__top">
                    <Badge>{TYPE_WORDS[row.type]}</Badge>
                    <span className="adm-finding__name">{row.name}</span>
                  </span>
                  <span className="adm-finding__msg">What would fit: {row.picture}.</span>
                  <span className="adm-sr"> Go to this field.</span>
                </a>
              </li>
            );
          })}
        </ul>
      ) : null}
    </Section>
  );
}
