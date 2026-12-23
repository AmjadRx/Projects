/**
 * The register of coursework and labs (ARCHITECTURE_R4.md 4.1 and 9) on the built site: the term and
 * text filters work without a page load, the address keeps them through a reload, a shared link, and
 * the Back button, every step works by keyboard, and on a phone the rows stack with nothing scrolling
 * sideways. An entry leads back to the register. With no entry in the content, the page says so.
 */
import type { Locator, Page } from '@playwright/test';
import { slugOf } from '../../lib/labFilter';
import { pageKind } from '../../lib/schema';
import { UI } from '../../lib/strings';
import { expect, test } from './support/fixtures';
import { open } from './support/page';
import { DESKTOP, device, labs, PHONE, projects, site } from './support/site';

const rows = (page: Page) => page.locator('.lb-row');
const field = (page: Page) => page.getByRole('searchbox', { name: UI.labs.textLabel });
const terms = (page: Page) => page.getByRole('group', { name: UI.labs.termLabel });
const codes = (page: Page) => page.locator('.lb-row__code').allTextContents();
const query = (page: Page) => new URL(page.url()).search;

/** Marks the document, so a page load, which would drop the mark, shows. */
const mark = (page: Page) => page.evaluate(() => void Object.assign(window, { sameDocument: true }));
const sameDocument = (page: Page) => page.evaluate(() => 'sameDocument' in window);

test.describe('with no entry', () => {
  test.skip(labs.length > 0, 'the content has entries');

  test('the page says that entries are being added', async ({ page }) => {
    await open(page, '/labs');
    await expect(page.getByRole('heading', { level: 1, name: UI.labs.title })).toBeVisible();
    await expect(page.locator('main')).toContainText(UI.labs.empty);
    await expect(page.getByRole('searchbox')).toHaveCount(0);
  });
});

test.describe('the register', () => {
  test.skip(labs.length === 0, 'the content has no entry');
  // One entry's own term and code: what the filters are asked for.
  const chosen = labs[labs.length - 1];
  const course = chosen?.course ?? { code: '', title: '', term: '' };
  const ofTerm = labs.filter((lab) => lab.course?.term === course.term);

  test.describe('1440 px', () => {
    test.use(device(DESKTOP));

    test('filters by term and by text with no page load, and the address keeps both', async ({ page }) => {
      await open(page, '/labs');
      await mark(page);
      await expect(rows(page)).toHaveCount(labs.length);

      await terms(page).getByRole('button', { name: course.term }).click();
      await expect(rows(page)).toHaveCount(ofTerm.length);
      await expect(page.locator('main')).toContainText(UI.labs.count(ofTerm.length, labs.length));
      await field(page).fill(course.code);
      expect(await codes(page)).toEqual([course.code]);
      expect(new URLSearchParams(query(page)).get('term')).toBe(slugOf(course.term));
      expect(new URLSearchParams(query(page)).get('q')).toBe(course.code);
      expect(await sameDocument(page)).toBe(true);

      // The same address opens the same register: after a reload, and in a new tab.
      const address = page.url();
      await page.reload();
      await expect(rows(page)).toHaveCount(1);
      await expect(field(page)).toHaveValue(course.code);
      const other = await page.context().newPage();
      await open(other, address);
      expect(await codes(other)).toEqual([course.code]);
      await expect(terms(other).getByRole('button', { name: course.term })).toHaveAttribute('aria-pressed', 'true');
    });

    test('comes back filtered with the Back button, to the row that was opened, and whole from the nav', async ({ page }) => {
      await open(page, '/labs');
      await field(page).fill(course.code);
      await rows(page).click();
      await expect(page.getByRole('heading', { level: 1, name: chosen.title })).toBeVisible();
      await page.goBack();
      await expect(rows(page)).toHaveCount(1);
      await expect(field(page)).toHaveValue(course.code);
      await expect(rows(page)).toBeFocused();
      await expect(rows(page)).toBeInViewport();
      await page.getByRole('navigation', { name: UI.site.primaryNav }).getByRole('link', { name: 'Labs', exact: true }).click();
      await expect(rows(page)).toHaveCount(labs.length);
      await expect(field(page)).toHaveValue('');
      expect(query(page)).toBe('');
    });

    test('comes back whole from the nav when the address it was opened with asked for words', async ({ page }) => {
      await open(page, `/labs?q=${encodeURIComponent(course.code)}`);
      await expect(rows(page)).toHaveCount(1);
      await page.getByRole('navigation', { name: UI.site.primaryNav }).getByRole('link', { name: 'Labs', exact: true }).click();
      await expect(rows(page)).toHaveCount(labs.length);
      await expect(field(page)).toHaveValue('');
      expect(query(page)).toBe('');
    });

    test('works by keyboard alone: type, choose a term, clear, and open an entry', async ({ page }) => {
      await open(page, '/labs');
      await field(page).focus();
      await page.keyboard.type('no entry holds these words');
      await expect(page.locator('main')).toContainText(UI.labs.none);
      await expect(rows(page)).toHaveCount(0);
      const clear = page.getByRole('button', { name: UI.labs.clear });
      while (!(await clear.evaluate((element) => element === document.activeElement))) await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      await expect(rows(page)).toHaveCount(labs.length);
      await expect(field(page)).toBeFocused();

      await page.keyboard.press('Tab');
      await expect(terms(page).getByRole('button', { name: UI.labs.allTerms })).toBeFocused();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Space');
      await expect(terms(page).getByRole('button').nth(1)).toHaveAttribute('aria-pressed', 'true');
      await expect(terms(page).getByRole('button').nth(1)).toBeFocused();

      const first = rows(page).first();
      const href = await first.getAttribute('href');
      while (!(await first.evaluate((element) => element === document.activeElement))) await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(new RegExp(`${href}$`));
      await page.getByRole('link', { name: UI.labs.title }).first().click();
      await expect(page.getByRole('heading', { level: 1, name: UI.labs.title })).toBeVisible();
    });

    test('is described to a screen reader: disciplines as headings over lists, and rows named by their course', async ({ page }) => {
      await open(page, '/labs');
      const domains = [...new Set(labs.map((lab) => lab.domain))];
      await expect(page.locator('main').getByRole('heading', { level: 2 })).toHaveText(domains);
      for (const domain of domains) {
        const group = page.getByRole('region', { name: domain });
        await expect(group.getByRole('listitem')).toHaveCount(labs.filter((lab) => lab.domain === domain).length);
      }
      const name = await rows(page).last().evaluate((element) => element.textContent?.replace(/\s+/g, ' ').trim());
      expect(name).toContain(`${course.code} ${course.title} ${course.term}`);
      await expect(page.locator('.ar-filter__count')).toHaveAttribute('aria-live', 'polite');
    });

    test('an entry is on the register and not among the projects', async ({ page }) => {
      await open(page, '/projects');
      await expect(page.locator('.ar-card')).toHaveCount(projects.length);
      await expect(page.locator(`main a[href="/projects/${chosen.slug}"]`)).toHaveCount(0);
      await page.locator('.lb-kinds').getByRole('link', { name: /^Labs/ }).click();
      await expect(page.getByRole('heading', { level: 1, name: UI.labs.title })).toBeVisible();
      await expect(page.locator(`.lb-row[href="/projects/${chosen.slug}"]`)).toHaveCount(1);
    });

    test('the home page counts the entries and leads to them', async ({ page }) => {
      await open(page, '/');
      const strip = page.getByRole('region', { name: UI.labs.title });
      await expect(strip).toContainText(UI.labs.entries(labs.length));
      await strip.getByRole('link', { name: UI.labs.all }).click();
      await expect(rows(page)).toHaveCount(labs.length);
    });
  });

  for (const width of [PHONE, DESKTOP]) {
    test.describe(`a filtered address, ${width} px`, () => {
      test.use(device(width));

      test('opens on its own rows, and nothing on the page moves', async ({ page }) => {
        // Every layout shift from the first paint on, as the browser scores it.
        await page.addInitScript(() => {
          const shifts: number[] = [];
          Object.assign(window, { shifts });
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) shifts.push((entry as unknown as { value: number }).value);
          }).observe({ type: 'layout-shift', buffered: true });
        });
        await open(page, `/labs?term=${slugOf(course.term)}`);
        await expect(rows(page)).toHaveCount(ofTerm.length);
        await expect(page.locator('.lb-reg')).toBeVisible();
        const moved = await page.evaluate(() => (window as unknown as { shifts: number[] }).shifts.reduce((sum, value) => sum + value, 0));
        expect(moved).toBeLessThan(0.02);
      });
    });
  }

  test.describe('390 px', () => {
    test.use(device(PHONE));

    test('stacks each row inside the window, and nothing on the page scrolls sideways', async ({ page }) => {
      await open(page, '/labs');
      const wide = await page.evaluate(() => {
        const width = document.documentElement.clientWidth;
        const parts = [...document.querySelectorAll<HTMLElement>('main *')];
        return {
          scrollers: parts.filter((el) => el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)).map((el) => el.className),
          outside: parts.filter((el) => el.getClientRects().length > 0 && el.getBoundingClientRect().right > width + 0.5).map((el) => el.className),
        };
      });
      expect(wide).toEqual({ scrollers: [], outside: [] });
      const tops = await rows(page)
        .first()
        .evaluate((row) => ['.lb-row__code', '.lb-row__title', '.lb-row__line'].map((part) => row.querySelector(part)?.getBoundingClientRect().top ?? 0));
      expect(tops, 'the code, the title and the line under each other').toEqual([...tops].sort((a, b) => a - b));
      expect(new Set(tops).size).toBe(tops.length);
      for (const target of [field(page), ...(await terms(page).getByRole('button').all())]) {
        expect((await target.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(42);
      }
    });
  });
});

test('the kinds over the projects filter the cards with the domains, one at a time', async ({ page }) => {
  const of = (kind: string) => projects.filter((project) => pageKind(project) === kind);
  const competitions = of('competition');
  test.skip(competitions.length === 0, 'no page is a competition');
  await page.setViewportSize({ width: DESKTOP, height: 900 });
  await open(page, '/projects');
  const kinds = page.getByRole('group', { name: UI.projects.kindLabel });
  const cards = page.locator('.pj-cards .ar-card');
  const count = (n: number) => expect(page.locator('main')).toContainText(UI.projects.countWithCompetitions(n, projects.length));
  await kinds.getByRole('button', { name: /^Competitions/ }).click();
  await expect(cards).toHaveCount(competitions.length);
  await count(competitions.length);
  for (const { slug } of competitions) await expect(page.locator(`.pj-cards a[href="/projects/${slug}"]`)).toHaveCount(1);
  await kinds.getByRole('button', { name: /^Projects/ }).click();
  await expect(cards).toHaveCount(of('project').length);
  // A domain that only a competition has leaves no project.
  const domains = (list: typeof projects) => new Set(list.flatMap((project) => project.domain.toLowerCase().split(',').map((domain) => domain.trim())));
  const only = [...domains(competitions)].find((domain) => !domains(of('project')).has(domain));
  if (only) {
    await page.getByRole('group', { name: UI.projects.filterLabel }).getByRole('button', { name: new RegExp(`^${only}`, 'i') }).click();
    await expect(cards).toHaveCount(0);
    await expect(page.locator('main')).toContainText(UI.projects.none);
    await page.getByRole('group', { name: UI.projects.filterLabel }).getByRole('button', { name: /^All/ }).click();
  }
  await kinds.getByRole('button', { name: /^Projects/ }).click();
  await expect(cards).toHaveCount(projects.length);
});

test('high contrast still shows which chips are chosen', async ({ page }) => {
  test.skip(labs.length === 0, 'no lab entry');
  await page.setViewportSize({ width: DESKTOP, height: 900 });
  await page.emulateMedia({ forcedColors: 'active' });
  const fill = (chip: Locator) => chip.evaluate((element) => getComputedStyle(element).backgroundColor);
  await open(page, `/labs?term=${slugOf(labs[0].course!.term)}`);
  const term = page.locator('.lb-tools .ar-filter__btn');
  expect(await fill(term.and(page.locator('[aria-pressed="true"]')))).not.toBe(await fill(term.and(page.locator('[aria-pressed="false"]')).first()));
  await open(page, '/projects');
  const kind = page.locator('.lb-kinds .ar-filter__btn');
  const chosen = kind.and(page.locator('[aria-current], [aria-pressed="true"]')).first();
  if ((await chosen.count()) > 0) expect(await fill(chosen)).not.toBe(await fill(kind.filter({ hasText: UI.projects.kinds.lab })));
});

test('the nav marks Labs on the register and on its entries', async ({ page }) => {
  test.skip(!site.nav.some((item) => item.href === '/labs'), 'the nav has no Labs item');
  const current = page.locator('.ar-nav__link[aria-current]');
  await page.setViewportSize({ width: DESKTOP, height: 900 });
  await open(page, '/labs');
  await expect(current).toHaveAttribute('href', '/labs');
  if (labs.length > 0) {
    await open(page, `/projects/${labs[0].slug}`);
    await expect(current).toHaveAttribute('href', '/labs');
  }
  await open(page, `/projects/${projects[0].slug}`);
  await expect(current).toHaveAttribute('href', '/projects');
});
