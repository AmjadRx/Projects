/**
 * The merged build log for /log: the site's own entries (`log` in content/site.json, for what is on
 * no project's page), then every `log` block entry from every visible project, nested columns
 * included, in project order. RevisionTable sorts them newest first (docs/V3_PLAN.md D-12).
 */
import { dateSortKey, hasText } from './format';
import { isKnownBlock } from './schema';
import type { Block, MediaRef, Project, SiteLogEntry } from './types';

export interface LogEntry {
  /** Unique among the merged entries. */
  key: string;
  /** The project the entry belongs to; an entry of the site's own may name none. */
  project?: Project;
  date: string;
  title: string;
  md: string;
  media: MediaRef[];
}

function collect(blocks: Block[], project: Project, out: LogEntry[]): void {
  for (const block of blocks) {
    if (!isKnownBlock(block)) continue;
    if (block.type === 'log') {
      block.entries.forEach((entry, index) => {
        const key = `${project.slug}-${block.id}-${index}`;
        out.push({ key, project, date: entry.date, title: entry.title, md: entry.md, media: entry.media ?? [] });
      });
    } else if (block.type === 'twoCol') {
      collect(block.left, project, out);
      collect(block.right, project, out);
    }
  }
}

/**
 * The site's own entries, then those of the given (visible) projects, in project order, then block
 * and entry order. A site entry that names a project not among them is left out, as a hidden
 * project's own entries are: the project leaves no trace (docs/V3_PLAN.md D-06), not even a gap in
 * the keys, which the page's payload carries. So is one with neither a title nor a text.
 */
export function mergedLog(projects: Project[], siteLog: readonly SiteLogEntry[] = []): LogEntry[] {
  const out: LogEntry[] = [];
  for (const entry of siteLog) {
    const project = hasText(entry.project) ? projects.find((p) => p.slug === entry.project) : undefined;
    if (hasText(entry.project) && !project) continue;
    if (!hasText(entry.title) && !hasText(entry.md)) continue;
    // No slug holds a dot, so this never meets a project entry's key.
    out.push({ key: `site.log-${out.length}`, project, date: entry.date, title: entry.title, md: entry.md, media: [] });
  }
  for (const project of projects) collect(project.blocks, project, out);
  return out;
}

/**
 * Sorts newest first by the date prefix, whatever its precision ("2026-08-13", "2026-07").
 * Entries with the same date keep their incoming order, which on /log is the site's own entries,
 * then project order (docs/V3_PLAN.md D-12).
 */
export function newestFirst<T extends { date: string }>(rows: T[]): T[] {
  return rows
    .map((row, index) => ({ row, index, key: dateSortKey(row.date) }))
    .sort((a, b) => (a.key === b.key ? a.index - b.index : a.key < b.key ? 1 : -1))
    .map(({ row }) => row);
}
