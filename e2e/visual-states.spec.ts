/**
 * Visual state verification.
 *
 * Drives the city into each of the states the brief requires to be visible and
 * captures a screenshot of each, so the 3D layer can be reviewed rather than
 * assumed. Also asserts that the render snapshot actually carries the cue, which
 * is the part a screenshot alone cannot prove.
 */
import { test, expect, type Page } from '@playwright/test';

const SHOTS = 'test-results/visual';

async function start(page: Page, mode?: string): Promise<void> {
  await page.goto('/');
  if (mode) await page.getByRole('button', { name: new RegExp(mode, 'i') }).first().click();
  await page.getByRole('button', { name: 'Take office' }).click();
  await expect(page.getByLabel('Simulation speed')).toBeVisible();
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.isVisible()) await skip.click();
  await page.getByLabel('Simulation speed').getByRole('button', { name: 'Pause' }).click();
}

/** Let the scene settle so eased transitions and the snapshot have caught up. */
async function settle(page: Page, ms = 1600): Promise<void> {
  await page.waitForTimeout(ms);
}

/** Read the current render snapshot the 3D scene is consuming. */
async function snapshot(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(() => {
    const api = window.__cityHall!;
    return api.renderSnapshot() as unknown as Record<string, unknown>;
  });
}

test.use({ viewport: { width: 1600, height: 1000 } });

test('daylight city at midday', async ({ page }) => {
  await start(page);
  // Run to midday for full sun.
  await page.evaluate(() => window.__cityHall!.advance(6 * 60));
  await settle(page);
  const snap = await snapshot(page);
  expect(snap['hour']).toBe(12);
  expect(snap['daylight'] as number).toBeGreaterThan(0.9);
  await page.screenshot({ path: `${SHOTS}/01-midday.png` });
});

test('night city with lit windows and street lights', async ({ page }) => {
  await start(page);
  await page.evaluate(() => window.__cityHall!.advance(16 * 60));
  await settle(page, 2600);
  const snap = await snapshot(page);
  expect(snap['hour']).toBe(22);
  expect(snap['daylight'] as number).toBeLessThan(0.2);
  await page.screenshot({ path: `${SHOTS}/02-night.png` });
});

test('blackout darkens the district and kills its signals', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const api = window.__cityHall!;
    const sim = api.getSim();
    // A genuine grid failure, not just a flag.
    sim.systems.electricity.condition = 8;
    sim.systems.electricity.disruption = 0.7;
    sim.systems.electricity.serviceQuality = 10;
    for (const d of Object.values(sim.districts)) {
      d.outage = 85;
      d.darkness = 80;
    }
    api.advance(20);
  });
  await settle(page);
  const snap = await snapshot(page);
  const districts = snap['districts'] as Record<string, { outage: number }>;
  expect(districts['old_town']!.outage).toBeGreaterThan(0.5);
  await page.screenshot({ path: `${SHOTS}/03-blackout.png` });
});

test('fire produces smoke, flame and responding engines', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const api = window.__cityHall!;
    api.spawnForTest('industrial_fire', 'industrial_belt', 'critical');
    api.advance(6);
  });
  await settle(page);
  const snap = await snapshot(page);
  const buildings = snap['buildings'] as Record<string, { fire: number; smoke: number }>;
  const burning = Object.values(buildings).filter((b) => b.fire > 0.1);
  expect(burning.length).toBeGreaterThan(0);
  // Engines were dispatched by the template.
  expect((snap['vehicles'] as unknown[]).length).toBeGreaterThan(0);
  await page.evaluate(() =>
    window.__cityHall!.select({ kind: 'building', id: 'factory_row' }),
  );
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/04-fire.png` });
});

test('flooding covers the riverside roads', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const api = window.__cityHall!;
    const sim = api.getSim();
    sim.weather.current = 'heavy_rain';
    sim.weather.intensity = 1;
    api.spawnForTest('river_flood', 'riverside', 'critical');
    for (const d of Object.values(sim.districts)) d.flooding = 80;
    api.advance(20);
  });
  await settle(page, 3200);
  const snap = await snapshot(page);
  const districts = snap['districts'] as Record<string, { flooding: number }>;
  expect(districts['riverside']!.flooding).toBeGreaterThan(0.3);
  expect(snap['weather']).toBe('heavy_rain');
  await page.screenshot({ path: `${SHOTS}/05-flood-rain.png` });
});

test('a burst main wets the road', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const api = window.__cityHall!;
    api.spawnForTest('major_pipe_burst', 'old_town', 'critical');
    api.advance(10);
  });
  await settle(page);
  const snap = await snapshot(page);
  const markers = snap['markers'] as { visual: string }[];
  expect(markers.some((m) => m.visual === 'leak')).toBe(true);
  await page.screenshot({ path: `${SHOTS}/06-leak.png` });
});

test('a lawful assembly reads differently from disorder', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const api = window.__cityHall!;
    const sim = api.getSim();
    for (const d of Object.values(sim.districts)) d.grievance = 70;
    api.spawnForTest('peaceful_protest', 'civic_centre', 'active');
    api.advance(10);
  });
  await settle(page);
  let snap = await snapshot(page);
  let crowds = snap['crowds'] as { mood: string; barriers: boolean }[];
  expect(crowds.length).toBeGreaterThan(0);
  expect(crowds[0]!.mood).toBe('peaceful');
  // No barriers until police deploy them.
  expect(crowds[0]!.barriers).toBe(false);
  await page.evaluate(() =>
    window.__cityHall!.requestCamera({ kind: 'district', id: 'civic_centre' }),
  );
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/07-peaceful-assembly.png` });

  // Now the same district in genuine disorder, with a police perimeter.
  await page.evaluate(() => {
    const api = window.__cityHall!;
    const sim = api.getSim();
    sim.world.treasury = 3000;
    for (const d of Object.values(sim.districts)) d.disorder = 70;
    const id = api.spawnForTest('public_disorder', 'civic_centre', 'critical');
    api.dispatch({ t: 'executeAction', actionId: 'deploy_crowd_control', incidentId: id });
    api.advance(10);
  });
  await settle(page);
  snap = await snapshot(page);
  crowds = snap['crowds'] as { mood: string; barriers: boolean }[];
  expect(crowds.some((c) => c.barriers)).toBe(true);
  await page.screenshot({ path: `${SHOTS}/08-disorder-perimeter.png` });
});

test('waste accumulation appears on the streets', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const api = window.__cityHall!;
    const sim = api.getSim();
    for (const d of Object.values(sim.districts)) d.waste = 90;
    api.spawnForTest('waste_service_failure', 'old_town', 'critical');
    api.advance(20);
  });
  await settle(page);
  const snap = await snapshot(page);
  const districts = snap['districts'] as Record<string, { waste: number }>;
  expect(districts['old_town']!.waste).toBeGreaterThan(0.5);
  await page.screenshot({ path: `${SHOTS}/09-waste.png` });
});

test('hospital pressure shows a beacon and repairs show scaffolding', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const api = window.__cityHall!;
    const sim = api.getSim();
    sim.world.treasury = 3000;
    for (const d of Object.values(sim.districts)) d.hospitalPressure = 95;
    // An infrastructure upgrade puts scaffolding on the hospital.
    api.dispatch({
      t: 'executeAction',
      actionId: 'expand_hospital_capacity',
      buildingId: 'central_hospital',
      districtId: 'civic_centre',
    });
    api.advance(20);
  });
  await settle(page);
  const snap = await snapshot(page);
  const buildings = snap['buildings'] as Record<
    string,
    { pressureBeacon: number; scaffold: boolean }
  >;
  expect(buildings['central_hospital']!.pressureBeacon).toBeGreaterThan(0.6);
  expect(buildings['central_hospital']!.scaffold).toBe(true);
  await page.evaluate(() =>
    window.__cityHall!.select({ kind: 'building', id: 'central_hospital' }),
  );
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/10-hospital-pressure.png` });
});

test('congestion and a closed road are visible', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const api = window.__cityHall!;
    const sim = api.getSim();
    for (const d of Object.values(sim.districts)) d.congestion = 95;
    api.spawnForTest('multi_vehicle_collision', 'civic_centre', 'critical');
    api.advance(20);
  });
  await settle(page);
  const snap = await snapshot(page);
  const congestion = snap['edgeCongestion'] as Record<string, number>;
  expect(Math.max(...Object.values(congestion))).toBeGreaterThan(0.7);
  expect((snap['closedEdges'] as string[]).length).toBeGreaterThan(0);
  await page.screenshot({ path: `${SHOTS}/11-congestion-closure.png` });
});

test('each overlay tints the districts', async ({ page }) => {
  await start(page);
  await page.evaluate(() => window.__cityHall!.advance(5 * 60));
  for (const overlay of ['electricity', 'crime_patrol', 'pollution'] as const) {
    await page.evaluate((o) => window.__cityHall!.setOverlay(o), overlay);
    await settle(page, 900);
    const snap = await snapshot(page);
    expect(snap['overlay']).toBe(overlay);
    const districts = snap['districts'] as Record<string, { overlayValue: number }>;
    // Every district must resolve a value for the active overlay.
    for (const d of Object.values(districts)) {
      expect(d.overlayValue).toBeGreaterThanOrEqual(0);
      expect(d.overlayValue).toBeLessThanOrEqual(1);
    }
    await page.screenshot({ path: `${SHOTS}/12-overlay-${overlay}.png` });
  }
});

test('heatwave and storm change the light', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const api = window.__cityHall!;
    api.getSim().weather.current = 'heatwave';
    api.getSim().weather.intensity = 1;
    api.advance(6 * 60);
  });
  await settle(page, 2600);
  expect((await snapshot(page))['weather']).toBe('heatwave');
  await page.screenshot({ path: `${SHOTS}/13-heatwave.png` });

  await page.evaluate(() => {
    const api = window.__cityHall!;
    api.getSim().weather.current = 'storm';
    api.getSim().weather.intensity = 1;
    api.advance(30);
  });
  await settle(page, 3200);
  expect((await snapshot(page))['weather']).toBe('storm');
  await page.screenshot({ path: `${SHOTS}/14-storm.png` });
});

test('a full crisis session with the dock open', async ({ page }) => {
  await start(page, 'Crisis Start');
  await page.evaluate(() => window.__cityHall!.advance(5 * 60));
  await settle(page);
  // Open the first incident so the dock and its responses are captured.
  await page
    .getByRole('complementary', { name: 'Incident queue' })
    .locator('.incident-card')
    .first()
    .click();
  await settle(page);
  await expect(page.getByLabel('Selection details')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/15-crisis-dock.png` });
});
