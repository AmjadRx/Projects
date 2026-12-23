/**
 * No horizontal scroll at 390, 768, 1024 and 1440 px on every route in both themes (ARCHITECTURE.md
 * 15, item 4). The page is scrolled through once first, so everything that arrives as it comes into
 * view is in place; then the three signs of ./support/layout.ts are checked: the document no wider
 * than the window, the window not moving sideways, and no text or control cut off at the edge.
 *
 * And the hero's focus line (site.json, personal.focusLine) keeps to one line from 768 px, where
 * app/styles/home.css sizes it to the column; on a phone it wraps. The check sets a line of the
 * width the style is sized for, so it tests the style and not the owner's words.
 */
import { expect, test } from './support/fixtures';
import { overflow } from './support/layout';
import { open, visitWholePage } from './support/page';
import { device, PHONE, routeTitle, ROUTES, site, THEMES, WIDTHS } from './support/site';

/** The focus line app/styles/home.css is sized for: the seed's of 2026-12-22. */
const FOCUS_LINE = 'Signal and power integrity focus, with mechatronics, AI, and automation.';

for (const theme of THEMES) {
  for (const width of WIDTHS) {
    test.describe(`no horizontal scroll, ${theme}, ${width} px`, () => {
      test.use({ theme, ...device(width) });

      for (const route of ROUTES) {
        test(routeTitle(route), async ({ page }) => {
          expect(await open(page, route.path), 'status').toBe(route.status);
          await visitWholePage(page);
          const found = await overflow(page);
          expect.soft(found.scrollWidth, `the document is ${found.scrollWidth} px wide in a ${found.clientWidth} px window`).toBeLessThanOrEqual(found.clientWidth);
          expect.soft(found.scrolledBy, `the window moved ${found.scrolledBy} px sideways`).toBe(0);
          expect.soft(found.cut, 'text or controls cut off at the window edge by the page frame').toEqual([]);
        });
      }
    });
  }
}

for (const width of WIDTHS.filter((w) => w !== PHONE)) {
  test.describe(`the focus line, ${width} px`, () => {
    test.use(device(width));

    test('is one line under the headline', async ({ page }) => {
      test.skip(!site.personal.focusLine?.trim(), 'the content has no focus line');
      await open(page, '/');
      const lines = await page.locator('.hm-hero__title + .hm-hero__focus').evaluate((element, line) => {
        element.textContent = line;
        const range = document.createRange();
        range.selectNodeContents(element);
        return new Set(Array.from(range.getClientRects(), (rect) => Math.round(rect.top))).size;
      }, FOCUS_LINE);
      expect(lines).toBe(1);
    });
  });
}
