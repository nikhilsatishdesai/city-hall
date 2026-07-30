/**
 * Live deployment smoke test.
 *
 * Runs against the deployed site rather than a local build, so it proves the
 * thing that is actually public works: the bundle loads, the city renders, the
 * simulation runs and there are no console errors.
 *
 * Run with:  npx playwright test smoke-production --project=desktop-chromium
 */
import { test, expect } from '@playwright/test';

const LIVE_URL = process.env['LIVE_URL'] ?? 'https://city-hall-rouge.vercel.app';

test.use({ baseURL: LIVE_URL });

test('the deployed site loads, renders the city and runs the simulation', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(LIVE_URL, { waitUntil: 'networkidle' });

  // The menu is up.
  await expect(page).toHaveTitle('CITY HALL');
  await expect(page.getByRole('heading', { name: 'City Hall' })).toBeVisible();
  for (const mode of ['Endless Mayor', 'Four-Year Term', 'Crisis Start', 'Custom City']) {
    await expect(page.getByRole('button', { name: new RegExp(mode, 'i') }).first()).toBeVisible();
  }

  // Start a city.
  await page.getByRole('button', { name: 'Take office' }).click();
  await expect(page.getByLabel('Simulation speed')).toBeVisible();
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.isVisible()) await skip.click();

  // WebGL is live with a real drawing buffer.
  const canvas = await page.evaluate(() => {
    const c = document.querySelector('canvas');
    if (!c) return null;
    const gl = c.getContext('webgl2') ?? c.getContext('webgl');
    return { w: c.width, h: c.height, gl: gl !== null };
  });
  expect(canvas).not.toBeNull();
  expect(canvas!.gl).toBe(true);
  expect(canvas!.w).toBeGreaterThan(200);

  // The simulation advances in real time.
  await page.getByLabel('Simulation speed').getByRole('button', { name: 'Quadruple speed' }).click();
  const before = await page.evaluate(() => window.__cityHall!.debugState().tick);
  await page.waitForTimeout(2000);
  const after = await page.evaluate(() => window.__cityHall!.debugState().tick);
  expect(after).toBeGreaterThan(before);

  // The interface is wired up.
  await page.getByRole('navigation', { name: 'City tools' }).getByLabel('Departments').click();
  await expect(page.getByRole('dialog', { name: 'Departments & budget' })).toBeVisible();
  await page.locator('body').press('Escape');

  await page.screenshot({ path: 'test-results/visual/live-deployment.png' });
  expect(errors).toEqual([]);
});
