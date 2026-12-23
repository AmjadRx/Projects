import type { ReactNode } from 'react';
import Sky from '@/components/sky/Sky';
import { lastContentUpdate } from '@/lib/history';
import { navItemsFor, siteData, socialLinksFor } from '@/lib/site';
import { UI } from '@/lib/strings';
import { themeFromSetting } from '@/lib/theme';
import Footer from './Footer';
import Nav from './Nav';
import PanelRise from './PanelRise';
import SheetFrame from './SheetFrame';

/** The id of the page's `main`: the skip link's target, and where the panels rise. */
const MAIN_ID = 'main';

/**
 * The public frame around every page (ARCHITECTURE.md 5, Global; the canvas's page frame):
 *
 *   .ar-frame.ar-page.hm         the `frame` container the design's container queries read
 *     a.ar-skip                  the skip link
 *     .ar-sky                    the page background (components/sky/Sky): the sky, the flat grid,
 *                                or the plain sheet, from settings.background
 *     .hm-body                   inside the sheet frame's inset from 1024 px
 *       header.ar-nav            the sticky nav
 *       main#main.hm-main        the page
 *       .hm-foot > footer        the footer, with the sky's credit line when the background is the sky
 *     .ar-sheetframe             the drawing border with its zone marks, 1024 px and up
 *
 * Pages put their content in `main` (see app/styles/frame.css for .hm-wrap and .hm-sec). The panel
 * rise (PanelRise, motion sheet 7.2) watches the glass panels and cards of `main` on every page,
 * so no page takes part in it.
 */
export default function SiteChrome({ children }: { children: ReactNode }) {
  const { site, pages, labs, resolveLink } = siteData();
  const { personal, settings } = site;
  const theme = themeFromSetting(settings.themeDefault);

  return (
    <div className="ar-frame ar-page hm">
      <a href={`#${MAIN_ID}`} className="ar-skip">
        {UI.site.skipToContent}
      </a>
      <Sky background={settings.background} />
      <div className="hm-body">
        <Nav
          name={personal.name}
          items={navItemsFor(site, resolveLink)}
          labPaths={labs.map((lab) => `/projects/${lab.slug}`)}
          socials={socialLinksFor(site, 'nav')}
          availability={settings.showAvailabilityBadge ? personal.availability : undefined}
          theme={theme}
        />
        <main id={MAIN_ID} tabIndex={-1} className="hm-main">
          {children}
        </main>
        <div className="hm-foot">
          <Footer
            name={personal.name}
            tagline={personal.tagline}
            email={personal.email}
            socials={socialLinksFor(site, 'footer')}
            updated={lastContentUpdate(pages.map((p) => p.slug))}
            year={new Date().getFullYear()}
            credits={settings.background === 'sky'}
          />
        </div>
      </div>
      <SheetFrame />
      <PanelRise mainId={MAIN_ID} />
    </div>
  );
}
