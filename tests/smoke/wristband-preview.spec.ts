import { test, expect, type Page } from '@playwright/test';

/**
 * The wristband preview (src/components/WristbandPreview.tsx).
 *
 * "Wristband export" was a three-word bullet on the Pricing page and a Pro
 * lock in the export modal — nothing showed a coach what the format actually
 * produces, which is the one Pro feature you can't picture sight-unseen.
 *
 * The preview draws the REAL export: the same planWristbandPages the PDF is
 * written from, rendered to a canvas. A canvas has no DOM to query, so the
 * component reports what it drew in data attributes (texts, image count,
 * layout); these tests assert on those and on the canvas actually having
 * painted something.
 */

const PREVIEW = '[data-testid="wristband-preview"]';

type Drawn = { layout: string; images: number; texts: string[] };
async function drawn(page: Page): Promise<Drawn> {
  const el = page.locator(PREVIEW).first();
  await expect(el).toHaveAttribute('data-ready', 'true');
  return {
    layout: (await el.getAttribute('data-layout')) ?? '',
    images: Number(await el.getAttribute('data-image-count')),
    texts: JSON.parse((await el.getAttribute('data-texts')) ?? '[]'),
  };
}

/** Share of non-white pixels on the preview canvas — 0 means nothing was drawn. */
const inkShare = (page: Page) => page.locator(PREVIEW).first().evaluate((c: HTMLCanvasElement) => {
  const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
  let ink = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] < 240 || data[i + 1] < 240 || data[i + 2] < 240) ink++;
  return ink / (data.length / 4);
});

test('pricing: the wristband section renders the real export sheet', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('What the wristband export gives you')).toBeVisible();
  await page.locator(PREVIEW).scrollIntoViewIfNeeded();
  await expect(page.locator(PREVIEW)).toBeVisible();

  // Drawn by the export's own layout, cropped to the first insert.
  const d = await drawn(page);
  expect(d.layout).toBe('diagrams');
  expect(d.texts.some((t) => /Insert 1 of 3/.test(t))).toBe(true);
  // Sample plays are rendered by renderScene into the insert cells.
  expect(d.images).toBeGreaterThan(0);
  await expect.poll(() => inkShare(page)).toBeGreaterThan(0.05);
});

test('pricing: the preview is cropped to one 4.5in x 2.2in insert', async ({ page }) => {
  await page.goto('/');
  const box = page.locator(PREVIEW).locator('xpath=..');
  await box.scrollIntoViewIfNeeded();
  await expect(box).toBeVisible();

  // The point of the crop: a coach sees the piece they cut out, at its real
  // proportions, not a letter sheet with the insert buried in it.
  const b = await box.boundingBox();
  expect(b).not.toBeNull();
  expect(b!.width / b!.height).toBeCloseTo(4.5 / 2.2, 1);
});

test('pricing: the layout toggle switches between diagram and text-only sheets', async ({ page }) => {
  await page.goto('/');
  await page.locator(PREVIEW).scrollIntoViewIfNeeded();
  expect((await drawn(page)).images).toBeGreaterThan(0);

  await page.getByRole('button', { name: 'Text only' }).click();
  await expect(page.locator(PREVIEW)).toHaveAttribute('data-layout', 'text');
  // Text-only is a fixed fill-in grid: no images, and a "Play #" header.
  const t = await drawn(page);
  expect(t.images).toBe(0);
  expect(t.texts).toContain('Play #');
  await expect.poll(() => inkShare(page)).toBeGreaterThan(0.05);

  await page.getByRole('button', { name: 'With diagrams' }).click();
  await expect(page.locator(PREVIEW)).toHaveAttribute('data-layout', 'diagrams');
  expect((await drawn(page)).images).toBeGreaterThan(0);
});

test('designer: the locked Wristband Sheet opens a preview, not a bare paywall', async ({ page }) => {
  await page.goto('/designer');
  await page.waitForFunction(() => Boolean((window as unknown as { __PBP_TEST__?: unknown }).__PBP_TEST__));

  await page.getByRole('button', { name: 'Export' }).click();
  await page.getByText('Wristband Sheet').first().click();

  // The preview panel, not UpgradePrompt.
  await expect(page.locator(PREVIEW)).toBeVisible();
  expect((await drawn(page)).texts.some((t) => /Insert 1 of 3/.test(t))).toBe(true);
  await expect(page.getByRole('button', { name: 'Upgrade to Pro' })).toBeVisible();

  // And it still leads to the upgrade prompt when they want it.
  await page.getByRole('button', { name: 'Upgrade to Pro' }).click();
  await expect(page.getByText('Wristband export is a Pro feature')).toBeVisible();
});

test('designer: Back returns to the format list without closing the modal', async ({ page }) => {
  await page.goto('/designer');
  await page.waitForFunction(() => Boolean((window as unknown as { __PBP_TEST__?: unknown }).__PBP_TEST__));

  await page.getByRole('button', { name: 'Export' }).click();
  await page.getByText('Wristband Sheet').first().click();
  await expect(page.locator(PREVIEW)).toBeVisible();

  // exact: the page also has "Back to Home" and the panel's own
  // "Back to export formats" close button.
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator(PREVIEW)).toHaveCount(0);
  await expect(page.getByText('Choose a print format:')).toBeVisible();
});

test('designer: the other Pro formats still go straight to the upgrade prompt', async ({ page }) => {
  await page.goto('/designer');
  await page.waitForFunction(() => Boolean((window as unknown as { __PBP_TEST__?: unknown }).__PBP_TEST__));

  await page.getByRole('button', { name: 'Export' }).click();
  await page.getByText('Detailed Playbook').first().click();

  // Regression guard: only the wristband format gets the preview detour.
  await expect(page.locator(PREVIEW)).toHaveCount(0);
  await expect(page.getByText('Playbook PDF export is a Pro feature')).toBeVisible();
});
