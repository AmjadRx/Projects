/**
 * The command palette's index (ARCHITECTURE.md 5, "Also new"; the bundle's CommandPalette and the
 * Palette boards): every page, every visible project and lab entry, and every section of theirs, built
 * on the server from the seed through the site's own loaders (lib/site.ts `siteData`): the visible
 * projects in order, the nav's items and labels, and the link resolver. A hidden project, a nav item
 * that leads nowhere, and an empty heading never enter it, so none can reach the browser
 * (docs/V3_PLAN.md D-06).
 *
 * A section is what the Palette boards list under "Sections": a project page's heading block, named
 * "Project: Heading" and reached by its anchor, which is the block's id (components/blocks/
 * HeadingBlock.tsx). The bundle's three groups come in its order, Pages, Projects, Sections, with the
 * lab and coursework entries after the projects (ARCHITECTURE_R4.md 4.3).
 *
 * The index reaches the browser as one static file, /palette.json (app/palette.json/route.ts),
 * fetched the first time the palette is wanted, not as props: props would print it into the
 * HTML of every page, a first load that grows with every heading the owner adds, for a tool most
 * visits never open. As a file it is built once per deployment, cached by the browser, kept out of
 * the page source, and fetched on demand beside the palette's own code (components/palette/load.ts).
 */
import 'server-only';
import { blockHasContent } from './blocks';
import { hasText } from './format';
import { isKnownBlock } from './schema';
import { navItemsFor, siteData, siteRepository, type SiteData } from './site';
import { UI } from './strings';
import type { Block, Project } from './types';

/** One result: what it says, the line beside it, and where it goes. */
export interface PaletteItem {
  /** A page's name (the nav's, or the heading of /labs), a project's title, or "Project: Heading". */
  label: string;
  /** "Page", "Sheet 2 of 12", an entry's term ("Fall 2024"), or "Section". */
  meta: string;
  /** A site path, as the link resolver gives it; a section adds its anchor. */
  href: string;
}

export interface PaletteGroup {
  /** "Pages", "Projects", "Labs", or "Sections". */
  label: string;
  items: PaletteItem[];
}

export interface PaletteIndex {
  /** The groups in the bundle's order; a group with nothing in it is left out. */
  groups: PaletteGroup[];
  /** The nav's page names, which the empty state offers ("Try a project name or a page: ..."). */
  pages: string[];
}

/** The home page, which the nav reaches through the name rather than an item. */
const HOME = '/';

/**
 * A project's sections: its heading blocks with text, in the order the project page draws them,
 * the two columns of a twoCol block included (left, then right), skipping what the page skips
 * (an unknown block type, a block with nothing to show; components/blocks/BlockRenderer.tsx).
 */
export function headingsOf(blocks: readonly Block[], repository?: string): { id: string; text: string }[] {
  const out: { id: string; text: string }[] = [];
  const walk = (list: readonly Block[]) => {
    for (const block of list) {
      if (!isKnownBlock(block) || !blockHasContent(block, repository)) continue;
      if (block.type === 'heading') out.push({ id: block.id, text: block.text.trim() });
      else if (block.type === 'twoCol') {
        walk(block.left);
        walk(block.right);
      }
    }
  };
  walk(blocks);
  return out;
}

/**
 * The index from the site's data. Pages: home, then the nav's items that stay on the site, each
 * through the resolver (navItemsFor drops an item that leads to no page). Projects: the visible ones
 * in order, each with its sheet number as the title block counts it. Labs: the entries as the
 * register lists them, each with its term. Sections: the headings of all of these, in the same order.
 */
export function buildPaletteIndex(
  data: Pick<SiteData, 'site' | 'projects' | 'labs' | 'resolveLink'>,
  repository?: string,
): PaletteIndex {
  const { site, projects, labs, resolveLink } = data;
  const nav = navItemsFor(site, resolveLink).filter((item) => !item.external);

  const pages: PaletteItem[] = [];
  const seen = new Set<string>();
  const addPage = (label: string, href: string) => {
    if (seen.has(href)) return;
    seen.add(href);
    pages.push({ label, meta: UI.palette.page, href });
  };
  const home = resolveLink(HOME);
  if (home && !nav.some((item) => item.href === home.href)) addPage(UI.site.home, home.href);
  // /labs goes by its own heading, which holds the nav's word for it and more to search by.
  for (const item of nav) addPage(item.href === '/labs' ? UI.labs.title : item.label, item.href);

  const sectionItems: PaletteItem[] = [];
  /** A page's own item, or none when the page is not linked; its headings join the sections. */
  const pageItem = (page: Project, meta: string): PaletteItem[] => {
    const target = resolveLink(`/projects/${page.slug}`);
    if (!target || !hasText(page.title)) return [];
    const title = page.title.trim();
    for (const heading of headingsOf(page.blocks, repository)) {
      sectionItems.push({
        label: UI.palette.sectionOf(title, heading.text),
        meta: UI.palette.section,
        href: `${target.href}#${encodeURIComponent(heading.id)}`,
      });
    }
    return [{ label: title, meta, href: target.href }];
  };
  const projectItems = projects.flatMap((project, i) => pageItem(project, UI.projects.sheetOf(i + 1, projects.length)));
  const labItems = labs.flatMap((lab) => pageItem(lab, lab.course?.term.trim() ?? ''));

  const groups: PaletteGroup[] = [
    { label: UI.palette.groups.pages, items: pages },
    { label: UI.palette.groups.projects, items: projectItems },
    { label: UI.palette.groups.labs, items: labItems },
    { label: UI.palette.groups.sections, items: sectionItems },
  ].filter((group) => group.items.length > 0);

  return { groups, pages: nav.map((item) => item.label) };
}

/** The index of the site as built: what /palette.json serves. */
export function paletteIndex(): PaletteIndex {
  return buildPaletteIndex(siteData(), siteRepository());
}
