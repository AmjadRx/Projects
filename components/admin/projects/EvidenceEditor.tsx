'use client';

/**
 * The Evidence editor of a page (ARCHITECTURE_R4.md section 8): one row per item, with its kind, its
 * file (chosen from the library or uploaded, in the same media fields the blocks use) or its address,
 * and the title, caption, credit, date, and download switch the page shows with it.
 *
 * - A new item has no credit: it says who did the work, so the owner chooses it, and a save waits
 *   until every item has one (./evidence.ts).
 * - Changing an item's kind keeps what the new kind has a use for, whichever kinds the select passed
 *   on the way (`fromStart`).
 * - The id is shown, not typed: an import finds an item by it. Two items with one id, which only a
 *   file edited by hand can have, get a button that gives one of them a new id.
 */
import { useRef } from 'react';
import { REPOSITORY_ADDRESS } from '@/lib/lint';
import type { EvidenceItem } from '@/lib/types';
import { FilePickField } from '../media/index';
import { UploadQueue } from '../media/Queue';
import { useQueueItems, useTargetName } from '../media/services';
import type { EditOptions } from '../state/store';
import { FieldGrid } from '../ui/bits';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { Select, TextField, Toggle, UrlField } from '../ui/inputs';
import { ListEditor } from '../ui/ListEditor';
import { deepCopy } from '../ui/list';
import {
  creditIssue,
  creditOptions,
  EVIDENCE_KIND_OPTIONS,
  EVIDENCE_KIND_WORDS,
  EVIDENCE_MEDIA,
  fileAt,
  newEvidenceId,
  newEvidenceItem,
  takesDownload,
  withEvidenceKind,
  withEvidenceMedia,
} from './evidence';
import { MediaInput, VideoInput } from './fields';
import { fromStart, withFields } from './logic';
import styles from './projects.module.css';

export interface EvidenceEditorProps {
  items: readonly EvidenceItem[] | undefined;
  /** The page is a lab or coursework page, where a report is never credited as own or team work. */
  onLabs: boolean;
  /** The media folder for uploads. */
  folder: string;
  onChange: (items: EvidenceItem[], edit?: EditOptions) => void;
}

export function EvidenceEditor({ items, onLabs, folder, onChange }: EvidenceEditorProps) {
  const list = items ?? [];
  return (
    <ListEditor
      path="evidence"
      items={items}
      onChange={onChange}
      newItem={() => newEvidenceItem(list)}
      duplicate={(item) => ({ ...deepCopy(item), id: newEvidenceId(list) })}
      confirmRemove
      defaultOpen={false}
      className={styles.evidence}
      label="Evidence"
      addLabel="Add evidence"
      emptyText="No evidence yet. The page shows its Evidence section once it has an item."
      rowLabel={(item, i) => `${titleOf(item) || `Evidence ${i + 1}`} (${EVIDENCE_KIND_WORDS[item.kind] ?? item.kind})`}
      renderRow={({ item, path, update }) => (
        <EvidenceRow
          item={item}
          path={path}
          onLabs={onLabs}
          folder={folder}
          needsId={!item.id || list.some((other) => other !== item && other.id === item.id)}
          newId={() => newEvidenceId(list)}
          update={update}
        />
      )}
    />
  );
}

/** An item's title without the space around it. A file edited by hand may lack one, and still opens here to be put right. */
function titleOf(item: EvidenceItem): string {
  return (item.title ?? '').trim();
}

interface EvidenceRowProps {
  item: EvidenceItem;
  /** The item's field path, "evidence[2]". */
  path: string;
  onLabs: boolean;
  folder: string;
  /** The id is empty, or another item on the page has it too. */
  needsId: boolean;
  newId: () => string;
  update: (next: EvidenceItem, edit?: EditOptions) => void;
}

function EvidenceRow({ item, path, onLabs, folder, needsId, newId, update }: EvidenceRowProps) {
  const idBox = useRef<HTMLInputElement | null>(null);
  const giveId = () => {
    update(withFields(item, { id: newId() }));
    // The button goes once the id is good.
    idBox.current?.focus();
  };
  return (
    <>
      <FieldGrid columns={2}>
        <Select
          path={`${path}.kind`}
          label="Kind"
          hint="It decides how the item opens on the page."
          value={item.kind}
          options={EVIDENCE_KIND_OPTIONS}
          onChange={(kind, edit) => update(fromStart(item, (start) => withEvidenceKind(start, kind)), edit)}
        />
        <Select
          path={`${path}.credit`}
          label="Credit"
          required
          hint="Who did the work, printed beside the item."
          value={item.credit}
          options={creditOptions(item, onLabs)}
          issue={creditIssue(item, onLabs)}
          onChange={(credit, edit) => update(withFields(item, { credit }), edit)}
        />
      </FieldGrid>
      <TextField
        path={`${path}.title`}
        label="Title"
        required
        value={item.title}
        issue={titleOf(item) === '' ? 'A title is required.' : null}
        onChange={(title, edit) => update(withFields(item, { title }), edit)}
      />
      <EvidenceSource item={item} path={path} folder={folder} update={update} />
      <OtherUploads kind={item.kind} path={path} />
      <TextField path={`${path}.caption`} label="Caption (optional)" value={item.caption} onChange={(caption, edit) => update(withFields(item, { caption }), edit)} />
      <FieldGrid columns={2}>
        <TextField
          path={`${path}.date`}
          label="Date (optional)"
          mono
          hint="A year and month (2026-07) or a full date (2026-08-13)."
          value={item.date}
          onChange={(date, edit) => update(withFields(item, { date }), edit)}
        />
        <Field
          path={`${path}.id`}
          label="Id"
          hint="Set when the item is made. An import finds its items by it."
          value={item.id}
          issue={needsId ? 'This item needs an id of its own: it has none, or another item on the page has the same one.' : null}
        >
          {(control) => (
            <>
              <input {...control} ref={idBox} className="adm-input adm-input--mono" readOnly value={item.id} />
              {needsId ? (
                <div className={styles.inlineActions}>
                  <Button size="sm" onClick={giveId}>
                    Give it a new id
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </Field>
      </FieldGrid>
      {takesDownload(item) ? (
        <Toggle
          path={`${path}.download`}
          label="Offer the file as a download"
          hint="Without it, visitors read the file in its viewer or open it in a new tab."
          checked={item.download}
          onChange={(download, edit) => update(withFields(item, { download }), edit)}
        />
      ) : null}
    </>
  );
}

/**
 * The item's uploads that the field its kind draws does not list: a file given to it before it became
 * a repository or a link, and captions given to it while it was a video.
 */
function OtherUploads({ kind, path }: { kind: EvidenceItem['kind']; path: string }) {
  const file = useTargetName('field', `${path}.media`);
  const captions = useTargetName('captions', `${path}.media`);
  const others = kind === 'file' ? [captions] : EVIDENCE_MEDIA[kind]?.length > 0 ? [] : [file, captions];
  const uploads = useQueueItems((upload) => others.includes(upload.target), others.join(' '));
  return uploads.length > 0 ? <UploadQueue items={uploads} label="Uploads for this item" /> : null;
}

/** What the item shows: a file for most kinds, an address for a repository and a link. */
function EvidenceSource({ item, path, folder, update }: Pick<EvidenceRowProps, 'item' | 'path' | 'folder' | 'update'>) {
  // The item has the caption, and a file row no alt text. A file that brought its own shows them, so
  // they can be read and emptied.
  const captioned = 'media' in item && item.media?.caption !== undefined;
  switch (item.kind) {
    case 'repo': {
      const address = (item.url ?? '').trim();
      return (
        <UrlField
          path={`${path}.url`}
          label="Repository address"
          allow={['https']}
          placeholder="https://github.com/owner/name"
          hint="A public GitHub repository, shown as a card."
          issue={address !== '' && !REPOSITORY_ADDRESS.test(address) ? 'Use https://github.com/owner/name.' : null}
          value={item.url}
          onChange={(url, edit) => update(withFields(item, { url }), edit)}
        />
      );
    }
    case 'link':
      return (
        <UrlField
          path={`${path}.url`}
          label="Address"
          hint="An https address, or a page of this site (/projects/...). A file goes in as a file, so the site hosts it."
          value={item.url}
          onChange={(url, edit) => update(withFields(item, { url }), edit)}
        />
      );
    case 'file': {
      // Typing brings edit options with it. Choose and Clear do not, and start a new reference.
      const setAddress = (src: string, edit?: EditOptions) => update(withFields(item, { media: fileAt(item.media, src, edit !== undefined) }), edit);
      const setWords = (words: { alt: string } | { caption: string }, edit: EditOptions) => update(withFields(item, { media: withFields(item.media, words) }), edit);
      return (
        <>
          <FilePickField
            path={`${path}.media.src`}
            label="File"
            hint="Any file, from the library or uploaded: the site hosts its own evidence."
            folder={folder}
            value={item.media?.src ?? ''}
            onChange={setAddress}
          />
          {item.media?.alt !== undefined ? (
            <TextField
              path={`${path}.media.alt`}
              label="Short description"
              hint="Optional: the title already says what it is."
              value={item.media.alt}
              onChange={(alt, edit) => setWords({ alt }, edit)}
            />
          ) : null}
          {captioned ? (
            <TextField path={`${path}.media.caption`} label="Caption of the file" value={item.media.caption} onChange={(caption, edit) => setWords({ caption }, edit)} />
          ) : null}
        </>
      );
    }
    case 'video':
      return (
        <VideoInput path={`${path}.media`} folder={folder} caption={captioned} value={item.media} onChange={(media, edit) => update(withEvidenceMedia(item, media), edit)} />
      );
    case 'image':
    case 'document':
    case 'model':
      return (
        <MediaInput
          path={`${path}.media`}
          label={EVIDENCE_KIND_WORDS[item.kind]}
          accept={EVIDENCE_MEDIA[item.kind]}
          named
          caption={captioned}
          folder={folder}
          value={item.media}
          onChange={(media, edit) => update(withEvidenceMedia(item, media), edit)}
        />
      );
    default:
      // A kind the schema does not know, from a file edited by hand: the Kind field says so, and choosing one brings its field.
      return null;
  }
}
