/**
 * The cards of this site's images, from the visible content only (lib/site.ts siteData): the home
 * card, and one card per visible page: a project numbered among the visible projects, a lab or
 * coursework page with its course. A hidden or unknown slug has no card.
 */
import 'server-only';
import { projectRevDate } from '../history';
import { siteData } from '../site';
import { courseCard, homeCard, projectCard, type CourseCard, type HomeCard, type ProjectCard } from './cards';

export function siteHomeCard(): HomeCard {
  return homeCard(siteData().site);
}

export function siteProjectCard(slug: string): ProjectCard | CourseCard | null {
  const { pages, projects } = siteData();
  const page = pages.find((p) => p.slug === slug);
  if (!page) return null;
  if (page.course) return courseCard(page, page.course);
  return projectCard(page, projects.indexOf(page) + 1, projects.length, projectRevDate(slug));
}

/** The slugs that get an image: the visible pages, as the pages' own generateStaticParams lists them. */
export function imageSlugs(): { slug: string }[] {
  return siteData().pages.map((p) => ({ slug: p.slug }));
}
