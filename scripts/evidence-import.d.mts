/** Types for scripts/evidence-import.mjs, so the tests can import it under strict TypeScript. */

/** An item that is on the site after the import. `changes` names what changed about one that was there before. */
export interface PlacedItem {
  id: string;
  to: string;
  place: 'cover' | 'gallery' | 'evidence' | 'honor' | 'hero';
  isNew: boolean;
  changes: string[];
  /** The address of the cover or the hero that made room for it. */
  instead?: string;
  /** What the owner changed on the site, and the import left. */
  left?: string;
  src?: string;
  size?: number;
  removed?: string[];
  /** The pages of a document that have no text, so no check of words saw them. */
  unread?: string[];
  leftOut?: string[];
  noAlt: boolean;
}

export interface LeftItem {
  id: string;
  reason: string;
}

export interface ImportReport {
  items: number;
  privateRepository: boolean;
  privateTerms: number;
  imported: PlacedItem[];
  updated: PlacedItem[];
  unchanged: PlacedItem[];
  /** Items the owner changed on the site, which stay as he has them. */
  changed: LeftItem[];
  skipped: LeftItem[];
  waiting: LeftItem[];
  /** Items that are not in the manifest any more, and still on the site. */
  dropped: LeftItem[];
  unused: string[];
  noCover: string[];
}

export declare function importEvidence(options: {
  evidence: string;
  root: string;
  privateRepository?: boolean;
  /** Stops when CONTENT_BLOCKLIST is not set, as the command does without --without-private-terms. */
  needsPrivateTerms?: boolean;
  env?: Record<string, string | undefined>;
}): Promise<ImportReport>;
export declare function formatReport(report: ImportReport): string;
