/**
 * End-to-end tests for the primary flows.
 *
 * These drive the real application in a real browser: starting a game, reading
 * the city, responding to an incident, toggling overlays, enacting a policy and
 * saving and reloading.
 */
import { test, expect, type Page } from '@playwright/test';

/** Fail the run on any console error, so a broken frame cannot pass silently. */
function guardConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

/** Start a new city and dismiss the tour. */
async function startGame(
  page: Page,
  options: { mode?: string; seed?: number } = {},
): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'City Hall' })).toBeVisible();
  if (options.mode) {
    await page.getByRole('button', { name: new RegExp(options.mode, 'i') }).first().click();
  }
  if (options.seed !== undefined) {
    const seedInput = page.getByLabel('Simulation seed');
    await seedInput.fill(String(options.seed));
  }
  await page.getByRole('button', { name: 'Take office' }).click();
  // The HUD appears once the city is running.
  await expect(page.getByLabel('Simulation speed')).toBeVisible();
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.isVisible()) await skip.click();
}

/**
 * Advance the simulation deterministically instead of waiting in real time.
 * Exposed on `window` by the app only for this purpose.
 */
async function advance(page: Page, minutes: number): Promise<void> {
  await page.evaluate((m) => window.__cityHall?.advance(m), minutes);
  // Give React a frame to re-render from the new state.
  await page.waitForTimeout(220);
}

/** Pause the simulation so only explicit advances move time. */
async function pause(page: Page): Promise<void> {
  await page.getByLabel('Simulation speed').getByRole('button', { name: 'Pause' }).click();
}

async function simState(page: Page): Promise<{
  tick: number;
  incidents: number;
  treasury: number;
  trust: number;
  speed: number;
  liberties: number;
}> {
  return page.evaluate(() => window.__cityHall!.debugState());
}

test.describe('new game and city', () => {
  test('starts, shows the HUD, and renders the city', async ({ page }) => {
    const errors = guardConsole(page);
    await startGame(page);

    // Top bar essentials from the spec: time, speed, treasury, reserve, weather.
    await expect(page.getByLabel('Current time')).toBeVisible();
    await expect(page.getByText('Treasury')).toBeVisible();
    await expect(page.getByText('Reserve')).toBeVisible();
    await expect(page.getByLabel('Simulation speed')).toBeVisible();

    // Status strip has all five indicators.
    const strip = page.getByRole('group', { name: 'City status' });
    await expect(strip).toBeVisible();
    for (const label of [
      'Infrastructure',
      'Emergency pressure',
      'Public trust',
      'Public safety',
      'Financial outlook',
    ]) {
      await expect(strip.getByText(label, { exact: true })).toBeVisible();
    }

    // The canvas is present and has a real drawing buffer.
    const canvasSize = await page.evaluate(() => {
      const canvas = document.querySelector('canvas');
      return canvas ? { w: canvas.width, h: canvas.height } : null;
    });
    expect(canvasSize).not.toBeNull();
    expect(canvasSize!.w).toBeGreaterThan(200);

    expect(errors).toEqual([]);
  });

  test('the onboarding tour teaches the controls and can be completed', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Take office' }).click();
    const tour = page.getByRole('dialog', { name: /Tour step/ });
    await expect(tour).toBeVisible();
    await expect(tour).toContainText('This is your city');
    // Step through the whole tour.
    for (let i = 0; i < 5; i++) {
      await tour.getByRole('button', { name: 'Next' }).click();
    }
    await tour.getByRole('button', { name: 'Start governing' }).click();
    await expect(tour).toBeHidden();
  });

  test('pause and speed controls work', async ({ page }) => {
    await startGame(page);
    const group = page.getByLabel('Simulation speed');
    await group.getByRole('button', { name: 'Pause' }).click();
    expect((await simState(page)).speed).toBe(0);

    await group.getByRole('button', { name: 'Quadruple speed' }).click();
    expect((await simState(page)).speed).toBe(4);

    // Space toggles pause.
    await page.locator('body').press(' ');
    expect((await simState(page)).speed).toBe(0);
    await page.locator('body').press(' ');
    expect((await simState(page)).speed).toBe(1);
  });

  test('time advances while running and stops while paused', async ({ page }) => {
    await startGame(page);
    await page.getByLabel('Simulation speed').getByRole('button', { name: 'Quadruple speed' }).click();
    const before = (await simState(page)).tick;
    await page.waitForTimeout(1400);
    const after = (await simState(page)).tick;
    expect(after).toBeGreaterThan(before);

    await page.getByLabel('Simulation speed').getByRole('button', { name: 'Pause' }).click();
    const paused = (await simState(page)).tick;
    await page.waitForTimeout(900);
    expect((await simState(page)).tick).toBe(paused);
  });
});

test.describe('selection and the context dock', () => {
  test('selecting a building opens the dock with its status and actions', async ({ page }) => {
    await startGame(page);
    // Select through the store rather than by pixel-hunting the 3D canvas.
    await page.evaluate(() => window.__cityHall!.select({ kind: 'building', id: 'central_hospital' }));
    const dock = page.getByLabel('Selection details');
    await expect(dock).toBeVisible();
    await expect(dock).toContainText('Central Hospital');
    await expect(dock).toContainText('Condition');
    await expect(dock).toContainText('Service in this district');
  });

  test('selecting a district shows the crime breakdown and patrol control', async ({ page }) => {
    await startGame(page);
    await page.evaluate(() => window.__cityHall!.select({ kind: 'district', id: 'old_town' }));
    const dock = page.getByLabel('Selection details');
    await expect(dock).toContainText('Old Town');
    await expect(dock).toContainText('Why crime is at this level');
    // The four separate drivers must be visible, not one crime number.
    for (const driver of ['Hardship', 'Opportunity', 'Organised influence', 'Suppression']) {
      await expect(dock.getByText(driver, { exact: true })).toBeVisible();
    }
    const patrol = page.getByLabel('Share');
    await expect(patrol).toBeVisible();
    await patrol.fill('45');
    const share = await page.evaluate(
      () => window.__cityHall!.getSim().districts.old_town.patrolShare,
    );
    expect(share).toBeGreaterThan(0.4);
  });

  test('the dock closes and Escape clears the selection', async ({ page }) => {
    await startGame(page);
    await page.evaluate(() => window.__cityHall!.select({ kind: 'building', id: 'city_hall' }));
    await expect(page.getByLabel('Selection details')).toBeVisible();
    await page.locator('body').press('Escape');
    await expect(page.getByLabel('Selection details')).toBeHidden();
  });
});

test.describe('incidents and responses', () => {
  test('an incident emerges, appears in the queue, and can be responded to', async ({ page }) => {
    const errors = guardConsole(page);
    await startGame(page, { mode: 'Crisis Start' });

    // Crisis Start begins with live incidents.
    const queue = page.getByRole('complementary', { name: 'Incident queue' });
    await expect(queue).toBeVisible();
    await expect(queue.getByText(/Incidents \(\d+/)).toBeVisible();
    const state = await simState(page);
    expect(state.incidents).toBeGreaterThanOrEqual(2);

    // Open the first incident.
    const firstCard = queue.locator('.incident-card').first();
    await expect(firstCard).toBeVisible();
    await firstCard.click();

    const dock = page.getByLabel('Selection details');
    await expect(dock).toBeVisible();
    // The card must show cause, systems, risks and responses.
    await expect(dock).toContainText('What is known');
    await expect(dock).toContainText('Suspected causes');
    await expect(dock).toContainText('Affected systems');
    await expect(dock).toContainText('Downstream risks raised');
    await expect(dock).toContainText(/Responses \(\d+ available\)/);

    // Trade-offs are shown without exposing the roll.
    await expect(dock.getByText('Cost:').first()).toBeVisible();
    await expect(dock.getByText('Speed:').first()).toBeVisible();

    // Take the first available response and confirm the treasury moves.
    const before = await simState(page);
    const action = dock.locator('.action:not([disabled])').first();
    await expect(action).toBeVisible();
    await action.click();
    await page.waitForTimeout(300);
    const after = await simState(page);
    expect(after.treasury).toBeLessThanOrEqual(before.treasury);

    expect(errors).toEqual([]);
  });

  test('emergency powers cost civil liberties', async ({ page }) => {
    await startGame(page, { mode: 'Crisis Start' });
    // Force the conditions a curfew needs, then take it.
    const result = await page.evaluate(() => {
      const api = window.__cityHall!;
      const sim = api.getSim();
      sim.world.councilSupport = 90;
      sim.world.treasury = 2000;
      for (const d of Object.values(sim.districts)) d.disorder = 60;
      const before = sim.world.civilLiberties;
      const incident = api.spawnForTest('public_disorder', 'old_town', 'critical');
      const command = api.dispatch({
        t: 'executeAction',
        actionId: 'temporary_curfew',
        incidentId: incident,
      });
      return { before, ok: command.ok, reason: command.reason, after: api.getSim().world.civilLiberties };
    });
    expect(result.ok).toBe(true);
    expect(result.after).toBeLessThan(result.before);

    // The policy panel reports the power as being in force.
    await page.getByRole('navigation', { name: 'City tools' }).getByLabel('Policies').click();
    const panel = page.getByRole('dialog', { name: 'Policy & law and order' });
    await expect(panel).toContainText('Night curfew');
  });

  test('a peaceful assembly is presented as lawful, not as crime', async ({ page }) => {
    await startGame(page);
    const incidentId = await page.evaluate(() => {
      const api = window.__cityHall!;
      const sim = api.getSim();
      for (const d of Object.values(sim.districts)) d.grievance = 60;
      return api.spawnForTest('peaceful_protest', 'civic_centre', 'active');
    });
    await page.evaluate((id) => window.__cityHall!.select({ kind: 'incident', id }), incidentId);
    const dock = page.getByLabel('Selection details');
    await expect(dock).toContainText('lawful assembly');
    await expect(dock).toContainText('It will not escalate on its own');
    // A negotiated route must be offered.
    await expect(dock.getByText('Negotiate', { exact: false }).first()).toBeVisible();
  });
});

test.describe('overlays', () => {
  test('overlays toggle and only one is active at a time', async ({ page }) => {
    await startGame(page);
    const rail = page.getByRole('navigation', { name: 'City tools' });
    await rail.getByLabel('Map overlays').click();
    const menu = page.getByRole('group', { name: 'Overlay selection' });
    await expect(menu).toBeVisible();

    await menu.getByRole('button', { name: 'Crime & patrol' }).click();
    expect(await page.evaluate(() => window.__cityHall!.getOverlay())).toBe('crime_patrol');

    await rail.getByLabel('Map overlays').click();
    await page.getByRole('group', { name: 'Overlay selection' }).getByRole('button', { name: 'Pollution' }).click();
    // Selecting a second overlay replaces the first rather than adding to it.
    expect(await page.evaluate(() => window.__cityHall!.getOverlay())).toBe('pollution');

    await rail.getByLabel('Map overlays').click();
    await page.getByRole('group', { name: 'Overlay selection' }).getByRole('button', { name: 'None' }).click();
    expect(await page.evaluate(() => window.__cityHall!.getOverlay())).toBeNull();
  });
});

test.describe('departments, policies and budget', () => {
  test('the departments panel shows all eight systems and adjusts funding', async ({ page }) => {
    await startGame(page);
    await page.getByRole('navigation', { name: 'City tools' }).getByLabel('Departments').click();
    const panel = page.getByRole('dialog', { name: 'Departments & budget' });
    await expect(panel).toBeVisible();
    for (const name of [
      'Electricity',
      'Water & Sanitation',
      'Mobility & Transport',
      'Healthcare & Public Health',
      'Fire & Disaster Response',
      'Law & Order',
      'Economy & Finance',
      'Governance & Trust',
    ]) {
      await expect(panel.getByText(name, { exact: true }).first()).toBeVisible();
    }
    // The seven-day projection is present.
    await expect(panel).toContainText('Seven-day projection');

    // Maintenance is adjustable and takes effect.
    await panel.getByLabel('Maintenance').fill('24');
    const spend = await page.evaluate(() => window.__cityHall!.getSim().budget.maintenanceSpend);
    expect(spend).toBe(24);
  });

  test('a policy can be enacted and repealed', async ({ page }) => {
    await startGame(page);
    await page.evaluate(() => {
      window.__cityHall!.getSim().world.treasury = 2500;
    });
    await page.getByRole('navigation', { name: 'City tools' }).getByLabel('Policies').click();
    const panel = page.getByRole('dialog', { name: 'Policy & law and order' });
    const card = panel.locator('.dept-card', { hasText: 'Community Policing' }).first();
    await card.getByRole('button', { name: /^Enact/ }).click();
    await page.waitForTimeout(200);
    expect(
      await page.evaluate(() => Object.keys(window.__cityHall!.getSim().policies)),
    ).toContain('community_policing');

    await expect(card.getByRole('button', { name: 'Repeal' })).toBeVisible();
    await card.getByRole('button', { name: 'Repeal' }).click();
    await page.waitForTimeout(200);
    expect(
      await page.evaluate(() => Object.keys(window.__cityHall!.getSim().policies)),
    ).not.toContain('community_policing');
  });

  test('the law and order panel separates prevention from enforcement', async ({ page }) => {
    await startGame(page);
    await page.getByRole('navigation', { name: 'City tools' }).getByLabel('Policies').click();
    const panel = page.getByRole('dialog', { name: 'Policy & law and order' });
    for (const label of [
      'Officers',
      'Detectives',
      'Community relations',
      'Training',
      'Misconduct risk',
      'Organised crime',
      'Cyber exposure',
      'Civil liberties',
      'Institutional integrity',
    ]) {
      await expect(panel.getByText(label, { exact: true }).first()).toBeVisible();
    }
  });
});

test.describe('log, history and report', () => {
  test('the city log records what happened', async ({ page }) => {
    await startGame(page, { mode: 'Crisis Start' });
    await advance(page, 2000);
    await page.getByRole('navigation', { name: 'City tools' }).getByLabel('City log').click();
    const panel = page.getByRole('dialog', { name: 'City log' });
    await expect(panel.locator('.log-entry').first()).toBeVisible();
    // Filtering narrows the list.
    await panel.getByRole('button', { name: 'Incidents' }).click();
    await expect(panel.locator('.log-entry').first()).toBeVisible();
  });

  test('the tenure report shows twelve independent metrics', async ({ page }) => {
    await startGame(page);
    await advance(page, 3000);
    await page.getByRole('navigation', { name: 'City tools' }).getByLabel('Tenure report').click();
    const panel = page.getByRole('dialog', { name: 'Tenure report' });
    await expect(panel).toBeVisible();
    await expect(panel.locator('.metric-card')).toHaveCount(12);
    await expect(panel).toContainText('There is no single score');
    await expect(panel).toContainText('The city you leave behind');
  });
});

test.describe('persistence', () => {
  test('saving and loading preserves deterministic continuation', async ({ page }) => {
    await startGame(page, { seed: 999 });
    // Pause so only the explicit advances move time. Otherwise the real-time
    // runner adds a different amount of drift either side of the reload and the
    // comparison measures wall-clock timing rather than determinism.
    await pause(page);
    await advance(page, 1500);

    // Save, then run on and record where the city ends up.
    await page.evaluate(() => window.__cityHall!.save('1'));
    await advance(page, 1200);
    const withoutReload = await page.evaluate(() => window.__cityHall!.fingerprint());

    // Load the save back and replay the same number of minutes.
    await page.evaluate(() => window.__cityHall!.load('1'));
    await advance(page, 1200);
    const afterReload = await page.evaluate(() => window.__cityHall!.fingerprint());

    expect(afterReload).toBe(withoutReload);
  });

  test('a save survives a full page reload', async ({ page }) => {
    await startGame(page, { seed: 4321 });
    await pause(page);
    await advance(page, 900);
    await page.evaluate(() => window.__cityHall!.save('2'));
    const expected = await page.evaluate(() => window.__cityHall!.fingerprint());

    await page.reload();
    await expect(page.getByRole('heading', { name: 'City Hall' })).toBeVisible();
    await page.evaluate(() => window.__cityHall!.load('2'));
    await expect(page.getByLabel('Simulation speed')).toBeVisible();
    // A load resumes paused, so nothing has advanced since the save.
    expect(await page.evaluate(() => window.__cityHall!.fingerprint())).toBe(expected);
  });

  test('saving during an active incident preserves it', async ({ page }) => {
    await startGame(page, { mode: 'Crisis Start' });
    const before = await simState(page);
    expect(before.incidents).toBeGreaterThan(0);
    await page.evaluate(() => window.__cityHall!.save('3'));
    await page.evaluate(() => window.__cityHall!.load('3'));
    const after = await simState(page);
    expect(after.incidents).toBe(before.incidents);
    await expect(page.getByRole('complementary', { name: 'Incident queue' }).locator('.incident-card').first()).toBeVisible();
  });

  test('a corrupted save is reported rather than crashing', async ({ page }) => {
    await startGame(page);
    await page.evaluate(() => {
      window.localStorage.setItem('city-hall:save:1', '{ this is not json');
      window.localStorage.setItem(
        'city-hall:meta:1',
        JSON.stringify({ slot: '1', savedAt: Date.now(), tick: 10, mode: 'endless', difficulty: 'standard', seed: 1, headline: 'broken', schemaVersion: 3 }),
      );
    });
    await page.getByRole('navigation', { name: 'City tools' }).getByLabel('Save and load').click();
    const panel = page.getByRole('dialog', { name: 'Saves' });
    await panel.locator('.dept-card', { hasText: 'Manual slot 1' }).getByRole('button', { name: 'Load' }).click();
    await expect(panel).toContainText(/not valid JSON|cannot be read/i);
    // The running city is untouched.
    expect((await simState(page)).tick).toBeGreaterThanOrEqual(0);
  });

  test('export produces a valid save document', async ({ page }) => {
    await startGame(page);
    await advance(page, 300);
    const text = await page.evaluate(() => window.__cityHall!.exportText());
    const parsed = JSON.parse(text) as { kind: string; sim: { tick: number } };
    expect(parsed.kind).toBe('city-hall-save');
    expect(parsed.sim.tick).toBeGreaterThan(0);
  });
});

test.describe('modes', () => {
  test('every mode starts cleanly', async ({ page }) => {
    for (const mode of ['Endless Mayor', 'Four-Year Term', 'Crisis Start', 'Custom City']) {
      await startGame(page, { mode });
      const state = await simState(page);
      expect(state.tick).toBeGreaterThanOrEqual(0);
      await expect(page.getByLabel('Simulation speed')).toBeVisible();
      // Back to the menu for the next one.
      await page.getByRole('navigation', { name: 'City tools' }).getByLabel('Save and load').click();
      await page.getByRole('dialog', { name: 'Saves' }).getByRole('button', { name: 'Return to menu' }).click();
    }
  });

  test('Custom City exposes its parameters', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Custom City/ }).click();
    for (const label of [
      'Infrastructure',
      'Starting budget',
      'Unemployment',
      'Inequality',
      'Crime pressure',
      'Public trust',
      'Disaster frequency',
    ]) {
      await expect(page.getByLabel(label)).toBeVisible();
    }
    await page.getByLabel('Starting budget').fill('600');
    await page.getByRole('button', { name: 'Take office' }).click();
    const treasury = await page.evaluate(() => window.__cityHall!.getSim().world.treasury);
    expect(treasury).toBeLessThan(900);
  });
});

test.describe('accessibility', () => {
  test('the primary interface is reachable by keyboard', async ({ page }) => {
    await startGame(page);
    // Tab into the interface and confirm focus lands on real controls.
    const focused: string[] = [];
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      focused.push(
        await page.evaluate(() => {
          const el = document.activeElement;
          if (!el) return 'none';
          return `${el.tagName}:${el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 24) ?? ''}`;
        }),
      );
    }
    expect(focused.some((f) => f.startsWith('BUTTON'))).toBe(true);
    // A focus ring must be applied.
    const outline = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return el ? getComputedStyle(el).outlineStyle : 'none';
    });
    expect(outline).not.toBe('none');
  });

  test('reduced motion and high contrast apply to the document', async ({ page }) => {
    await startGame(page);
    await page.getByRole('navigation', { name: 'City tools' }).getByLabel('Settings').click();
    const panel = page.getByRole('dialog', { name: 'Settings' });
    await panel.getByText('Reduced motion', { exact: false }).click();
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduced');
    await panel.getByText('High contrast interface').click();
    await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');
  });

  test('quality presets change the renderer', async ({ page }) => {
    await startGame(page);
    await page.getByRole('navigation', { name: 'City tools' }).getByLabel('Settings').click();
    const panel = page.getByRole('dialog', { name: 'Settings' });
    await panel.getByRole('button', { name: /^Low/ }).click();
    expect(await page.evaluate(() => window.__cityHall!.getQuality())).toBe('low');
    // The canvas is recreated at a lower device pixel ratio.
    await page.waitForTimeout(400);
    await panel.getByRole('button', { name: /^High/ }).click();
    expect(await page.evaluate(() => window.__cityHall!.getQuality())).toBe('high');
  });

  test('the game can always be paused', async ({ page }) => {
    await startGame(page, { mode: 'Crisis Start' });
    await page.getByRole('navigation', { name: 'City tools' }).getByLabel('Departments').click();
    // Even with a panel open, the pause shortcut still works.
    await page.locator('body').press('Escape');
    await page.locator('body').press(' ');
    expect((await simState(page)).speed).toBe(0);
  });
});

test.describe('engineering', () => {
  test('a representative session produces no console errors', async ({ page }) => {
    const errors = guardConsole(page);
    await startGame(page, { mode: 'Crisis Start' });
    // Exercise the whole interface across a long run.
    await advance(page, 4000);
    for (const label of [
      'Departments',
      'Policies',
      'City log',
      'Incident history',
      'Tenure report',
      'Save and load',
      'Settings',
      'Controls and help',
    ]) {
      await page.getByRole('navigation', { name: 'City tools' }).getByLabel(label).click();
      await page.waitForTimeout(120);
      await page.locator('body').press('Escape');
    }
    await advance(page, 4000);
    await page.evaluate(() => window.__cityHall!.select({ kind: 'district', id: 'riverside' }));
    await page.waitForTimeout(200);
    await page.evaluate(() => window.__cityHall!.select({ kind: 'building', id: 'power_plant' }));
    await page.waitForTimeout(200);
    expect(errors).toEqual([]);
  });

  test('the city keeps rendering after a long run', async ({ page }) => {
    await startGame(page, { mode: 'Crisis Start' });
    await advance(page, 20_000);
    const state = await simState(page);
    expect(Number.isFinite(state.treasury)).toBe(true);
    expect(state.trust).toBeGreaterThanOrEqual(0);
    const canvas = await page.evaluate(() => {
      const c = document.querySelector('canvas');
      return c ? { w: c.width, h: c.height } : null;
    });
    expect(canvas!.w).toBeGreaterThan(200);
  });
});
