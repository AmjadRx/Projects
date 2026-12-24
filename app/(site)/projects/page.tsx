import { Suspense } from 'react';
import type { Metadata } from 'next';
import { domainFilter, domainKeys, hasCompetitions, kindFilter } from '@/components/sheet/DomainFilter';
import ProjectCard, { CARD_SIZES } from '@/components/sheet/ProjectCard';
import ProjectExplorer from '@/components/sheet/ProjectExplorer';
import { pageMetadata } from '@/lib/meta';
import { homeMetaImage } from '@/lib/og/meta';
import { pageKind } from '@/lib/schema';
import { navLabel, siteData } from '@/lib/site';
import { UI } from '@/lib/strings';

export function generateMetadata(): Metadata {
  const { site } = siteData();
  return pageMetadata(site, { title: navLabel(site, '/projects', 'Projects'), description: site.seo.description, path: '/projects', image: homeMetaImage(site) });
}

/**
 * Every visible project and competition in sheet order (ARCHITECTURE.md 5, ARCHITECTURE_R4.md 4.3; the
 * canvas's Projects board; labs and coursework are on /labs): the heading and one line, the kinds, the
 * domain filter, and the cards, one column on phones, two from 768 px,
 * three from 1024 px. The cards are drawn here, on the server; ProjectExplorer holds the filter's
 * choice and moves the cards when it changes (motion sheet 7.4), and a filtered-out card leaves no
 * cell. The cards after the first row sit in Suspense boundaries, so the browser hydrates them one
 * by one after the first screen, in short slices, instead of in the page's first long task
 * (ARCHITECTURE.md 9: TBT); a boundary adds two HTML comments and nothing else.
 */
/** The cards of the first row at the widest layout: their photos load first, and they hydrate with the page. */
const FIRST_ROW = 3;

export default function ProjectsPage() {
  const { site, projects, labs } = siteData();
  const heading = navLabel(site, '/projects', 'Projects');
  const items = projects.map((project, i) => ({
    slug: project.slug,
    kind: pageKind(project),
    domains: domainKeys(project),
    card:
      i < FIRST_ROW ? (
        <ProjectCard project={project} headingLevel={2} priority sizes={CARD_SIZES.third} />
      ) : (
        <Suspense>
          <ProjectCard project={project} headingLevel={2} sizes={CARD_SIZES.third} />
        </Suspense>
      ),
  }));
  return (
    <section className="hm-wrap pj-index" aria-labelledby="projects-title">
      <header className="pj-index__head">
        <h1 className="pj-title" id="projects-title">
          {heading}
        </h1>
        <p className="pj-sub">{hasCompetitions(projects) ? UI.projects.lineWithCompetitions : UI.projects.line}</p>
      </header>
      <ProjectExplorer
        gridId="project-grid"
        kinds={kindFilter(projects, labs.length)}
        filter={domainFilter(projects)}
        none={UI.projects.none}
        items={items}
      />
    </section>
  );
}
