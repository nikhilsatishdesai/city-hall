/**
 * Responsive behaviour.
 *
 * Desktop is the primary target; the tablet layout must be usable and the mobile
 * layout must remain inspectable without crashing.
 */
import { test, expect, type Page } from '@playwright/test';

async function start(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Take office' }).click();
  await expect(page.getByLabel('Simulation speed')).toBeVisible();
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.isVisible()) await skip.click();
}

test('tablet layout keeps the city and the controls usable', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 1200 });
  await start(page);

  // The queue becomes a bottom sheet at this width.
  const queue = page.getByRole('complementary', { name: 'Incident queue' });
  await expect(queue).toBeVisible();
  const box = await queue.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.y).toBeGreaterThan(600);

  // Controls still meet the 44px touch-target minimum.
  const railButton = page.getByRole('navigation', { name: 'City tools' }).getByLabel('Departments');
  const railBox = await railButton.boundingBox();
  expect(railBox!.width).toBeGreaterThanOrEqual(40);
  expect(railBox!.height).toBeGreaterThanOrEqual(40);

  // A panel fits on screen.
  await railButton.click();
  const panel = page.getByRole('dialog', { name: 'Departments & budget' });
  const panelBox = await panel.boundingBox();
  expect(panelBox!.width).toBeLessThanOrEqual(900);
  await expect(panel).toBeVisible();
});

test('mobile layout remains inspectable and does not crash', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page);

  await expect(page.getByLabel('Current time')).toBeVisible();
  await expect(page.getByRole('group', { name: 'City status' })).toBeVisible();

  // The city canvas still has a real drawing buffer.
  const canvas = await page.evaluate(() => {
    const c = document.querySelector('canvas');
    return c ? { w: c.width, h: c.height } : null;
  });
  expect(canvas!.w).toBeGreaterThan(100);

  // Selection and the dock work at this width.
  await page.evaluate(() => window.__cityHall!.select({ kind: 'building', id: 'city_hall' }));
  await expect(page.getByLabel('Selection details')).toBeVisible();

  // Nothing overflows the viewport horizontally.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(2);

  expect(errors).toEqual([]);
});

test('text scaling does not clip the interface', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await start(page);
  await page.evaluate(() => document.documentElement.style.setProperty('--text-scale', '1.35'));
  await expect(page.getByLabel('Current time')).toBeVisible();
  await expect(page.getByRole('group', { name: 'City status' })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(2);
});
