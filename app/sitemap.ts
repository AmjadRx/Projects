import type { MetadataRoute } from 'next';
import { lastContentUpdate, projectRevDate } from '@/lib/history';
import { siteData, siteUrl } from '@/lib/site';

/** Visible pages only: the static routes, and every visible project and lab entry (docs/V3_PLAN.md D-65). */
export default function sitemap(): MetadataRoute.Sitemap {
  const { projects, labs } = siteData();
  const pages = [...projects, ...labs];
  const base = siteUrl();
  const updated = lastContentUpdate(pages.map((p) => p.slug));
  const staticRoutes = ['/', '/projects', '/labs', '/about', '/experience', '/log', '/contact'];
  return [
    ...staticRoutes.map((route) => ({
      url: `${base}${route === '/' ? '' : route}`,
      ...(updated ? { lastModified: updated } : {}),
    })),
    ...pages.map((page) => {
      const rev = projectRevDate(page.slug);
      return { url: `${base}/projects/${page.slug}`, ...(rev ? { lastModified: rev } : {}) };
    }),
  ];
}
