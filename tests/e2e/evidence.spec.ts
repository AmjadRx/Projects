/**
 * The Evidence section and the certificates on the built site (ARCHITECTURE_R4.md 4.4 and 9), on
 * whatever evidence the content holds: a document's reader opens under its row and loads nothing
 * before that; its file opens in a new tab; pictures and certificates open in the lightbox; a model,
 * a video, a file, a repository, and a link each have their viewer or their link. A kind the content
 * does not hold is skipped, by name; `npm run test:e2e:kinds` (./every-kind.mjs) runs them all.
 */
import type { Locator, Page } from '@playwright/test';
import { shownEvidence } from '../../lib/evidence';
import { makeLinkResolver } from '../../lib/links';
import { UI } from '../../lib/strings';
import type { EvidenceItem } from '../../lib/types';
import { expect, test } from './support/fixtures';
import { focusInside, open } from './support/page';
import { DESKTOP, device, pages, PHONE, site } from './support/site';

const resolveLink = makeLinkResolver(new Set(pages.map((page) => page.slug)));

/** The first item of a kind on any page, with the page's path, or null. */
function first(kind: EvidenceItem['kind'], where: (item: EvidenceItem) => boolean = () => true) {
  for (const page of pages) {
    const item = shownEvidence(page, resolveLink).find((one) => one.kind === kind && where(one));
    if (item) return { path: `/projects/${page.slug}`, item };
  }
  return null;
}

const row = (page: Page, item: EvidenceItem): Locator =>
  page.locator('.ev-item').filter({ has: page.getByRole('heading', { level: 4, name: item.title.trim(), exact: true }) });

/** Opens the page of the first item of a kind and gives its row. */
async function show(page: Page, found: NonNullable<ReturnType<typeof first>>): Promise<Locator> {
  await open(page, found.path);
  const item = row(page, found.item);
  await item.scrollIntoViewIfNeeded();
  await expect(item.locator('.ev-credit')).toHaveText(UI.evidence.credits[found.item.credit]);
  await expect(item.locator('a[download]')).toHaveCount(found.item.download ? 1 : 0);
  return item;
}

/** The lightbox opens from `opener`, named after what it shows, keeps focus, and gives it back on Escape. */
async function lightboxFrom(page: Page, opener: Locator, alt: string, name: string): Promise<void> {
  await opener.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name });
  await expect(dialog.getByRole('img', { name: alt }).first()).toBeVisible();
  await expect(dialog.locator('a[download]')).toHaveCount(0);
  expect(await focusInside(dialog)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
}

for (const width of [PHONE, DESKTOP]) {
  test.describe(`evidence, ${width} px`, () => {
    test.use(device(width));

    const pdf = first('document', (item) => item.kind === 'document' && item.media.src.toLowerCase().endsWith('.pdf'));
    test('a PDF opens in the reader under its row, by keyboard, and nothing loads before', async ({ page }) => {
      test.skip(!pdf, 'the content has no PDF as evidence');
      const loaded: string[] = [];
      page.on('request', (request) => {
        if (/\.pdf(?:$|\?)/i.test(request.url())) loaded.push(request.url());
      });
      const item = await show(page, pdf!);
      const read = item.getByRole('button', { name: `${UI.evidence.read} ${pdf!.item.title.trim()}` });
      await expect(read).toHaveAttribute('aria-expanded', 'false');
      expect(loaded, 'no document loads with the page').toEqual([]);
      await read.focus();
      await page.keyboard.press('Enter');
      await expect(read).toHaveAttribute('aria-expanded', 'true');
      await expect(item.locator('canvas').first()).toBeVisible();
      await expect(item.getByText(/^of \d+$/)).toBeVisible();
      await expect(read).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(item.locator('.ev-item__reader')).toHaveCount(0);
    });

    test("a document's file opens in a new tab, as the type it is", async ({ page, request }) => {
      test.skip(!pdf, 'the content has no PDF as evidence');
      const item = await show(page, pdf!);
      const link = item.getByRole('link', { name: new RegExp(`^${UI.evidence.openFile} `) });
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', /noopener/);
      const answer = await request.get((await link.getAttribute('href'))!);
      expect(answer.status()).toBe(200);
      expect(answer.headers()['content-type']).toContain('application/pdf');
      expect(answer.headers()['content-disposition'] ?? 'inline').not.toContain('attachment');
      const [tab] = await Promise.all([page.context().waitForEvent('page'), link.click()]);
      expect(new URL(tab.url() === 'about:blank' ? (await tab.waitForURL(/\.pdf/), tab.url()) : tab.url()).pathname).toBe(await link.getAttribute('href'));
      await expect(page, 'the page stays').toHaveURL(new RegExp(`${pdf!.path}$`));
    });

    const word = first('document', (item) => item.kind === 'document' && item.media.src.toLowerCase().endsWith('.docx'));
    test('a Word document opens in its reader', async ({ page }) => {
      test.skip(!word, 'the content has no Word document as evidence');
      const item = await show(page, word!);
      await item.getByRole('button', { name: new RegExp(`^${UI.evidence.read} `) }).click();
      await expect(item.locator('iframe')).toBeVisible();
    });

    const picture = first('image');
    test('a picture opens in the lightbox and gives focus back', async ({ page }) => {
      test.skip(!picture, 'the content has no picture as evidence');
      const item = await show(page, picture!);
      await lightboxFrom(page, item.getByRole('button').first(), picture!.item.kind === 'image' ? (picture!.item.media.alt ?? '') : '', picture!.item.title.trim());
    });

    const model = first('model');
    test('a 3D model is in the model viewer', async ({ page }) => {
      test.skip(!model, 'the content has no 3D model as evidence');
      const item = await show(page, model!);
      const load = item.getByRole('button', { name: UI.viewers.model.load });
      if (width === PHONE) await load.click();
      await expect(item.locator('canvas').first()).toBeVisible();
      await expect(item.getByRole('group', { name: UI.viewers.model.views })).toBeVisible();
    });

    const video = first('video');
    test('a video is in the player', async ({ page }) => {
      test.skip(!video, 'the content has no video as evidence');
      const item = await show(page, video!);
      await expect(item.getByRole('button', { name: UI.viewers.video.play }).first()).toBeVisible();
    });

    for (const [kind, name] of [['file', UI.evidence.openFile], ['link', UI.evidence.openLink], ['repo', 'github.com/']] as const) {
      const found = first(kind);
      test(`a ${kind} leads to its address`, async ({ page }) => {
        test.skip(!found, `the content has no ${kind} as evidence`);
        const item = await show(page, found!);
        await expect(item.getByRole('link', { name: new RegExp(name) })).toHaveAttribute('href', /^(\/|https:\/\/)/);
      });
    }

    const honors = site.honors.filter((honor) => (honor.evidence ?? []).some((media) => media.src.trim() !== ''));
    test('each honors entry with evidence opens it in the lightbox', async ({ page }) => {
      test.skip(honors.length === 0, 'the content has no honors entry with evidence');
      await open(page, '/about');
      await expect(page.locator('.st-hon__view')).toHaveCount(honors.length);
      for (const honor of honors) {
        const opener = page.getByRole('button', { name: new RegExp(`^View [a-z]+ ?: ${honor.title.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) });
        await lightboxFrom(page, opener, honor.evidence!.find((media) => media.src.trim() !== '')!.alt ?? '', honor.title.trim());
      }
    });
  });
}
