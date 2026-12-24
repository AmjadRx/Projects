/**
 * The public feed (ARCHITECTURE_R4.md 7): what a visitor can see on the site, for other tools to read,
 * as /portfolio.json and as plain Markdown at /portfolio.md. It is built with the site from the visible
 * content only (lib/site.ts siteData); a page's tags are the one thing here that no page prints.
 * docs/ARCHITECTURE.md documents the shape; `PortfolioSchema` is its contract, and a build whose feed
 * does not fit it fails.
 *
 * The feed carries no email address and no phone number: a link to one is left out, and so is any
 * text that holds one, wherever the owner wrote it.
 */
import 'server-only';
import { z } from 'zod';
import { shownEvidence } from './evidence';
import { hasText } from './format';
import { slugOf } from './labFilter';
import { PHONE_NUMBER, TEL_LINK } from './lint';
import { absoluteUrl } from './meta';
import { EVIDENCE_KINDS, pageKind } from './schema';
import { siteData, siteUrl, socialLinksFor, type SiteData } from './site';
import { UI } from './strings';
import type { EvidenceItem, Honor, Project, Site } from './types';

const words = z.string().regex(/\S/);

const FeedItemSchema = z.strictObject({
  /** A page's slug; for the others, a slug of the title. Stable, and used once in its list. */
  id: z.string().regex(/^[a-z0-9-]+$/),
  title: words,
  summary: words.optional(),
  dates: words.optional(),
  tags: z.array(words),
  url: z.url(),
  evidence: z.array(z.strictObject({ title: words, kind: z.enum(EVIDENCE_KINDS), url: z.url() })),
});

const list = z.array(FeedItemSchema);

export const PortfolioSchema = z.strictObject({
  version: z.literal(1),
  /** The day the feed was built, YYYY-MM-DD. */
  generated: z.iso.date(),
  site: z.url(),
  person: z.strictObject({
    name: words.optional(),
    headline: words.optional(),
    focusLine: words.optional(),
    links: z.array(z.strictObject({ label: words, url: z.url() })),
  }),
  projects: list,
  labs: list,
  competitions: list,
  experience: list,
  honors: list,
  skills: list,
  education: list,
});

export type Portfolio = z.output<typeof PortfolioSchema>;
type FeedItem = z.output<typeof FeedItemSchema>;
type FeedEvidence = FeedItem['evidence'][number];

/** An email address, in text or in an address. "12V@2.5A" and "medium.com/@name" are not one. */
const EMAIL = /[^\s@/?#=&:]+@[^\s@/?#&]+\.\p{L}{2,}/u;
const digits = (text: string) => text.replace(/\D/g, '');

/** Gives back a text, trimmed, or undefined when it is empty or holds an email address or a phone number. */
function contactFilter(site: Site): (text: string | undefined) => string | undefined {
  const own = digits(site.personal.phone).slice(-10);
  return (text) => {
    if (!hasText(text)) return undefined;
    if (EMAIL.test(text) || PHONE_NUMBER.test(text) || TEL_LINK.test(text)) return undefined;
    if (own.length >= 7 && digits(text).includes(own)) return undefined;
    return text.trim();
  };
}

/** The feed of the site's data on a day (YYYY-MM-DD). */
export function buildPortfolio(data: Pick<SiteData, 'site' | 'projects' | 'labs' | 'resolveLink'>, generated: string): Portfolio {
  const { site, projects, labs, resolveLink } = data;
  const safe = contactFilter(site);

  /** The items of one list, in its order; one with no title it may show is left out. */
  const items = <T>(source: readonly T[], read: (entry: T) => { id?: string; title: string; summary?: string; dates?: string; tags?: string[]; url: string; evidence?: FeedEvidence[] }): FeedItem[] => {
    const used = new Set<string>();
    return source.flatMap((entry) => {
      const { id, title, summary, dates, tags = [], url, evidence = [] } = read(entry);
      const name = safe(title);
      if (!name) return [];
      const base = id ?? (slugOf(name) || 'item');
      let unique = base;
      for (let n = 2; used.has(unique); n += 1) unique = `${base}-${n}`;
      used.add(unique);
      const line = safe(summary);
      const when = safe(dates);
      return [
        {
          id: unique,
          title: name,
          ...(line ? { summary: line } : {}),
          ...(when ? { dates: when } : {}),
          tags: tags.flatMap((tag) => safe(tag) ?? []),
          url: absoluteUrl(url),
          evidence,
        },
      ];
    });
  };

  const evidenceEntry = (item: EvidenceItem): FeedEvidence[] => {
    const title = safe(item.title);
    const address = safe(item.kind === 'repo' || item.kind === 'link' ? resolveLink(item.url)?.href : item.media.src);
    return title && address ? [{ title, kind: item.kind, url: absoluteUrl(address) }] : [];
  };
  const page = (entry: Project) => ({
    id: entry.slug,
    title: entry.title,
    summary: entry.pitch,
    // An entry of /labs shows its course's term in place of its dates.
    dates: entry.course?.term ?? entry.timeframe,
    tags: entry.tags,
    url: `/projects/${entry.slug}`,
    evidence: shownEvidence(entry, resolveLink).flatMap(evidenceEntry),
  });
  const certificates = (honor: Honor): FeedEvidence[] =>
    (honor.evidence ?? []).flatMap((media) => {
      const title = safe(media.caption) ?? safe(media.alt) ?? safe(honor.title);
      const address = safe(media.src);
      return title && address ? [{ title, kind: media.kind === 'embed' ? 'video' : media.kind, url: absoluteUrl(address) }] : [];
    });
  /** Two fields that name one thing: "Application Engineer Intern, STMicroelectronics". */
  const both = (a: string, b: string) => [a, b].filter(hasText).map((part) => part.trim()).join(', ');

  const links = new Map<string, string>();
  for (const place of ['nav', 'footer', 'contact'] as const) {
    for (const link of socialLinksFor(site, place)) {
      const label = safe(link.label);
      const address = safe(link.url);
      // The site prints a social link as it is written; one that is no address would stop the build here.
      if (label && address && /^https?:\/\//i.test(address) && URL.canParse(address)) links.set(address, label);
    }
  }
  const [name, headline, focusLine] = [site.personal.name, site.personal.tagline, site.personal.focusLine].map(safe);

  return PortfolioSchema.parse({
    version: 1,
    generated,
    site: siteUrl(),
    person: {
      ...(name ? { name } : {}),
      ...(headline ? { headline } : {}),
      ...(focusLine ? { focusLine } : {}),
      links: [...links].map(([url, label]) => ({ label, url })),
    },
    projects: items(projects.filter((entry) => pageKind(entry) === 'project'), page),
    labs: items(labs, page),
    competitions: items(projects.filter((entry) => pageKind(entry) === 'competition'), page),
    experience: items(site.experience, (role) => ({
      title: both(role.role, role.company),
      summary: role.bullets.find(hasText),
      dates: role.dates,
      url: '/experience',
    })),
    honors: items(site.honors, (honor) => ({
      title: honor.title,
      summary: honor.note,
      dates: honor.year,
      url: '/about#honors-title',
      evidence: certificates(honor),
    })),
    skills: items(
      site.skills.groups.flatMap((group) => group.items.map((skill) => ({ ...skill, group: group.title }))),
      (skill) => ({
        title: skill.label,
        tags: [skill.group],
        url: (skill.proof ? resolveLink(`/projects/${skill.proof}`)?.href : undefined) ?? '/about#skills-title',
      }),
    ),
    education: items(site.education, (entry) => ({
      title: both(entry.degree, entry.school),
      summary: entry.details,
      dates: entry.dates,
      url: '/about#education-title',
    })),
  } satisfies Portfolio);
}

/** The feed of the site as it is built today. */
export function portfolio(): Portfolio {
  return buildPortfolio(siteData(), new Date().toISOString().slice(0, 10));
}

/** Text as one line of Markdown that reads as itself, wherever a Markdown reader would see a mark. */
const md = (text: string) =>
  text
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[\\`*_[\]<>]|&(?=#?\w+;)/g, '\\$&')
    .replace(/^[-+#=~]/, '\\$&')
    .replace(/^(\d+)(?=[.)])/, '$1\\')
    .replace(/(?<!\\)#$/, '\\#');

/** The same feed as plain Markdown. */
export function portfolioMarkdown(feed: Portfolio): string {
  const { person } = feed;
  const lines: string[] = [`# ${md(person.name ?? feed.site)}`, ''];
  for (const line of [person.headline, person.focusLine]) if (line) lines.push(md(line), '');
  lines.push(...person.links.map((link) => `- [${md(link.label)}](${link.url})`), `- <${feed.site}>`, '');
  lines.push(UI.feed.generated(feed.generated), '');
  for (const key of ['projects', 'labs', 'competitions', 'experience', 'honors', 'skills', 'education'] as const) {
    if (feed[key].length === 0) continue;
    lines.push(`## ${UI.feed.lists[key]}`, '');
    for (const item of feed[key]) {
      lines.push(`### ${md(item.title)}`, '');
      if (item.summary) lines.push(md(item.summary), '');
      if (item.dates) lines.push(`- ${UI.feed.dates}: ${md(item.dates)}`);
      if (item.tags.length > 0) lines.push(`- ${UI.feed.tags}: ${item.tags.map(md).join(', ')}`);
      lines.push(`- ${UI.feed.page}: <${item.url}>`);
      for (const entry of item.evidence) lines.push(`- ${UI.feed.evidence} (${entry.kind}): [${md(entry.title)}](<${entry.url}>)`);
      lines.push('');
    }
  }
  return lines.join('\n');
}
