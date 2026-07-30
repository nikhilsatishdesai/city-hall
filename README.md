# CITY HALL

*Every system is connected. Every decision leaves a mark.*

**▶ Play it: [city-hall-rouge.vercel.app](https://city-hall-rouge.vercel.app)**

Needs a browser with WebGL. Nothing is stored server-side — saves live in your
own browser, and the whole game runs offline once loaded.

An open-ended, single-player 3D mayor-governance simulation set on one fixed
low-poly isometric city diorama. The city already exists — five districts,
twenty-five major buildings, eight interlocking public systems. You do not build
it. You keep it running.

There is no story and no scripted sequence of events. Infrastructure failures,
health emergencies, fires, floods, crime, protest, corruption and economic
pressure emerge from the condition of the city, the weather, weighted randomness
and the decisions you have already made.

---

## Running it

```bash
npm install
```

```bash
npm run dev
```

Then open the printed URL (usually `http://localhost:5173`).

### All the commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server with hot reload |
| `npm run build` | Type-check and produce a static production build in `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm run lint` | ESLint over the whole project |
| `npm run typecheck` | TypeScript strict-mode check |
| `npm test` | Unit and integration tests (Vitest) |
| `npm run test:watch` | Vitest in watch mode |
| `npm run test:e2e` | End-to-end tests (Playwright, runs against the production build) |
| `npm run verify` | lint → typecheck → tests → build, in that order |

To smoke-test the live deployment instead of a local build:

```bash
npx playwright test smoke-production --project=desktop-chromium
```

Playwright needs its browser once:

```bash
npx playwright install chromium
```

The build is entirely static and has no backend. `dist/` can be deployed to
Vercel, Netlify, GitHub Pages or any static host as-is.

---

## Controls

### Camera

| Input | Action |
| --- | --- |
| Drag | Orbit the city |
| Wheel / pinch | Zoom, from the whole board to a single building |
| Click | Select a building or an incident marker |
| Double-click | Focus the district |
| Arrow keys | Rotate and tilt |
| `+` / `-` | Zoom |
| `F` | Frame the current selection |
| `R` | Reset the camera |

### Simulation

| Input | Action |
| --- | --- |
| `Space` | Pause / resume |
| `1` / `2` / `3` | 1×, 2× and 4× speed |
| `Esc` | Close the open panel, then clear the selection |
| `Tab` | Move through the interface — every control is reachable |

Speed changes how fast time passes, never what happens.

### Reading the city

The diorama is the primary display; the panels support it.

- **Dark buildings and dead traffic signals** — the grid is failing there.
- **Wet road patch with a rising jet** — a burst main. **Blue sheets** — flooding.
- **Red wash on a road** — congestion. **Red-and-white barriers** — closed.
- **Smoke and flame** — fire. **Sparks at a substation** — an electrical fault.
- **Pulsing red beacon on the hospital** — over capacity.
- **Refuse sacks on pavements** — waste collection is failing.
- **Loose teal crowd with placards** — a lawful assembly.
  **Tight red agitated crowd** — disorder. These are different things.
- **Blue barriers around a crowd** — only when *you* deployed them.
- **Scaffolding** — work in progress. **Teal badge** — a completed upgrade.
- **Evidence tent and tape** — an open investigation.

---

## Architecture

```text
src/
  simulation/        the engine — no React, no DOM, no wall-clock reads
    prng.ts            seeded sfc32, state lives in SimState
    clock.ts           tick model and cadences
    types.ts           the whole state surface, all plain serialisable data
    state.ts           city construction: modes and difficulty presets
    systems.ts         the eight systems, capacity, demand, dependencies
    law-order.ts       patrol, crime, grievance, misconduct, investigations
    economy.ts         revenue, expenditure, trust, integrity
    weather.ts         weather as a pressure generator
    incidents.ts       eligibility, risk scoring, selection, escalation
    actions.ts         validation, cost, delay, work orders, resolution
    effects.ts         the effect DSL every piece of content speaks
    dispatch.ts        routing over the road graph, travel times
    citizens.ts        representative agents
    metrics.ts         the twelve evaluation metrics
    engine.ts          the tick pipeline and the command handler
    selectors.ts       derived views, including the render snapshot
  data/
    city_hall_seed.json   the supplied seed content
    schemas.ts            Zod schemas plus cross-reference validation
    loaders.ts            compiles seed + authored layer, fails loudly
    content/
      city-layout.ts      road graph, block grid, building placements
      incident-content.ts behaviour for every incident template
      action-content.ts   behaviour for every action
  state/
    store.ts           Zustand store; owns the live SimState
    runner.ts          frame-rate-independent tick loop
    persistence.ts     autosave, three slots, export/import
    migrations.ts      versioned save migration
    test-bridge.ts     the control surface the E2E suite drives
  city/                React Three Fiber scene
    CityScene.tsx      assembles the diorama
    snapshot.ts        the throttled render bridge
    palette.ts         shared materials and geometry caches
    buildings/         23 procedural low-poly building generators
    base/ roads/ props/ vehicles/ agents/ effects/ overlays/ markers/ camera/
  ui/                  interface
    TopBar StatusStrip IncidentQueue ContextDock UtilityRail
    MainMenu Onboarding Toasts predictions.ts shared.tsx
    panels/            departments, policies, log, history, report, saves, settings
  audio/               synthesised ambience (Web Audio, no assets)
```

### Why it is split this way

**The engine never imports React.** `advance(state, content, minutes)` is the only
thing that moves time. It reads no wall clock and calls no `Math.random` — a unit
test asserts that. Every stochastic decision draws from a PRNG whose state lives
inside `SimState`, which is what makes a save replay bit-for-bit.

**Rendering reads a snapshot, not the store.** `buildVisualSnapshot` produces a
compact plain-data description of what the city should look like. The 3D scene
rebuilds it about five times a second inside its own frame loop and reads it from
a ref, so a changing simulation never triggers a React re-render of the scene
graph. Meshes never reach into simulation rules.

**Content is data.** Incidents and actions declare what they do as an `Effect[]`
in a small typed DSL, and `effects.ts` is the only code that mutates state in
response. Adding an incident means adding data, not code.

**The store mutates in place.** A deep clone of the state every frame would
dominate the frame budget at 4× speed, so the runner mutates and bumps a `version`
counter that React subscribes to. Saves take their own `structuredClone`.

---

## The simulation

### Time

One tick is one in-game minute. At 1× a day takes about nine real minutes.

| Cadence | What happens |
| --- | --- |
| every tick | work orders, dispatch movement, emergency-power expiry |
| every 10 min | demand, systems, districts, law and order, incidents, metrics |
| every 30 min | one incident-generation check |
| every day | budget close, degradation, policy upkeep, forecast |

The runner converts real elapsed time into whole minutes and carries the
remainder, so a 30 FPS machine and a 144 FPS machine reach the same state at the
same tick.

### The eight systems

Electricity, water and sanitation, mobility, healthcare, fire and disaster
response, law and order, economy, and governance. Each carries capacity, demand,
condition, staffing, coverage, reserve, maintenance backlog, redundancy and
disruption, with per-district service levels derived on top.

```text
effectiveCapacity = (baseCapacity × margin + upgrades)
                  × conditionFactor(0.45–1.05)
                  × staffingFactor(0.55–1.05)
                  × (1 − disruption)
```

Cascade disruption is tracked separately from an incident's own disruption, and
is recomputed each tick rather than accumulated — otherwise a mild upstream dip
compounds into permanent downstream capacity loss.

Dependencies are real: electricity failure cuts water pumping, traffic signals and
hospital backup; water failure cuts firefighting pressure; congestion delays
ambulances; the economy constrains every department.

### Incidents

**62 templates** across utilities, mobility, health, fire, disaster, law and order,
governance, economy and weather. Every generation check builds the eligible set
from live conditions, scores each candidate, and makes one seeded weighted draw:

```text
score = baseWeight
      × asset condition × network load × public trust × active disruption
      × district vulnerability × district profile
      × weather × time of day
      × cascade modifiers from earlier incidents and your own decisions
      × repetition dampening
```

Templates gate on real conditions — heat illness needs a heatwave, a river flood
needs rain, market extortion needs organised-crime influence above a threshold.
Cooldowns and repetition dampening stop the same event recurring.

Severity runs Developing → Active → Critical → Citywide. Escalation probability
depends on containment, the responses taken, whether dispatched units actually
arrived, and the health of the affected system — never a fixed roll. Incidents
resolve, stabilise, or burn out and leave a persistent consequence.

A cascade raises the eligibility weight of linked templates for a limited window.
It never spawns them directly.

### Actions

**73 actions** across five classes, each expressing one of seven response
philosophies. Every incident offers at least three distinct philosophies — a test
enforces it.

The axes that actually differ: upfront cost, time to effect (immediate for
containment, hours for administration, most of a day for policy, days for
infrastructure), crew requirement, trust, civil liberties, institutional
integrity, staff morale, local trade, misconduct risk, organised-crime influence,
and future incident probability.

The interface shows predicted direction and magnitude, derived from the declared
effects — never the resolution probability.

### Law and order

Deliberately not one crime meter:

- **Patrol coverage** is a finite pool distributed across districts. Surging one
  district visibly thins another.
- **Crime pressure** is driven by hardship, opportunity (unlit streets, vacancy,
  outages), and organised influence, and suppressed by patrol, clearance,
  community relations and reporting. The dock shows all five components, because
  a player who cannot see why crime is high cannot address it.
- **Prevention and enforcement are separate.** Patrols suppress opportunity
  quickly. Youth employment, lighting and community policing lower the causes,
  slowly. Enforcement cannot drive crime to zero — suppression is deliberately
  weaker than the drivers it offsets.
- **Investigations** run on detective capacity and reach real outcomes.
  Substantiation odds depend on whether the institution is genuinely compromised;
  independence makes a finding both slower and far more credible.
- **Fatigue and training** determine misconduct risk. Intense deployment with weak
  training is the dangerous combination.
- **Peaceful protest is never crime.** It is a separate template that caps at
  Active, adds nothing to crime pressure, and never escalates on its own. Only
  grievance, misinformation, misconduct or heavy-handed policing raise its
  escalation pressure. Public disorder is a different template with its own
  conditions. The 3D city renders the two differently.
- **Emergency powers** expire on a timer and bill civil liberties every day they
  stay in force. Liberties recover slowly, and only once none is active.
- **Organised crime** reaches contracts, waste services and utility connections.
  **Cyber incidents** degrade real infrastructure, not "hackers".

### Governance

Trust has inertia and falls roughly three times faster than it recovers. It
responds to service experience, fairness between districts, transparency,
liberties, integrity and police conduct — and it varies by district.

Institutional integrity and organised-crime influence each affect the other, so
both couplings are kept weak enough that the pair converges instead of collapsing
together.

### The twelve metrics

Infrastructure, finances, safety, health, mobility, environment, economy, trust,
liberties, integrity, inequality and resilience. No single score. They are in
tension by design, and the tenure report describes the city you built rather than
grading it — "safe but authoritarian" is a legitimate outcome.

---

## Modes and difficulty

| Mode | What it is |
| --- | --- |
| **Endless Mayor** | Runs indefinitely; pressure rises slowly with population. Retire whenever. |
| **Four-Year Term** | Bounded at four in-game years, long enough for delayed consequences to land. |
| **Crisis Start** | Begins with two live incidents whose linked risks overlap, plus the vulnerabilities that produced them. |
| **Custom City** | Choose seed, infrastructure condition, budget, unemployment, inequality, crime pressure, trust and disaster frequency. |

Difficulty (Civic, Standard, Hard City, Unforgiving) changes starting condition,
reserves, degradation rate, cascade strength, early-warning quality and how many
incidents can run at once. It never secretly ignores a successful investment.

Roughly, at Standard: 0 MC/day maintenance lets condition fall to failing, the
default 6 MC/day settles poor, and 24 MC/day or more settles healthy.

---

## Saves

Autosave every real minute, three manual slots, and JSON export/import.

A save carries the schema version, the seed, the PRNG state, the tick, every
system and district, active incidents, cooldowns, risk modifiers, policies, work
orders, finances and the full history — so a reloaded city continues exactly as it
would have. An E2E test proves it: save, run on, reload, replay the same minutes,
and the state fingerprints match.

Loads resume paused. Corrupted or incompatible saves are reported in the saves
panel with a reason rather than crashing, and the running city is left untouched.
`migrations.ts` carries older schema versions forward.

---

## Accessibility

- Every status cue pairs colour with a label, a shape or a pattern. Severity pills
  carry distinct shapes; meters can show hatch patterns; map overlays can show bar
  markers. Nothing depends on hue alone.
- Full keyboard navigation with visible focus rings; panels trap focus and close
  on `Escape`.
- Reduced motion (camera snaps rather than glides, rain and shimmer off),
  high-contrast interface, and text scaling from 85% to 140%.
- Audio is off by default, entirely optional, and separately adjustable.
- The game can always be paused.

---

## Performance

Auto/High/Medium/Low presets adjust shadow-map size, particle caps, ambient
traffic and pedestrians, rain density and render scale.

Geometry and materials are cached and shared across the whole city. Trees, lamps,
street furniture, citizens, crowds and every particle effect are instanced and
pooled — the pools are allocated at mount and unused entries scale to zero, so an
incident spawning never allocates and never causes a frame hitch.

WebGL failure shows an explicit message rather than a blank screen.

---

## Testing

**141 unit and integration tests** (Vitest) and **35 end-to-end tests**
(Playwright, against the production build).

The integration suite covers the behaviours the design documents call out
specifically: blackout cascading into signals and pumping, congestion delaying
ambulances, low water pressure reducing fire suppression, peaceful protest staying
peaceful under good conditions, aggressive response costing civil liberties,
preventive maintenance measurably reducing later incidents, the corruption and
misconduct investigation branches, and deterministic save continuation.

The E2E suite asserts no console errors across a representative session.

---

## Known limitations

These are deliberate scope decisions, not unfinished work.

- **Vehicle movement is visual, not authoritative.** Emergency response times are
  computed analytically in the engine from route length, per-district congestion
  and closures; the renderer animates units along the same route to match. A
  vehicle's on-screen pixel position never feeds back into the simulation. This
  is the "authored road graph rather than traffic physics" trade the brief
  endorses.
- **Citizens are a representative sample of 52 agents**, not a population model.
  Aggregate district statistics are authoritative; the visible agents exist to
  make consequences legible.
- **Ambient traffic is decorative.** It responds to congestion and closures but
  does not generate them — road demand is modelled at the district level.
- **The seed file's action delays are overridden.** It carries one blanket value
  per action class (240 minutes for everything administrative, 1440 for every
  policy and upgrade), which would make negotiating with protest organisers as
  slow as commissioning a substation. `ACTION_DELAY_OVERRIDES` in
  `action-content.ts` restores speed as a real axis of choice.
- **Fires do not spread building-to-building.** Escalation raises severity and
  damage on the affected building and pushes linked risks, rather than igniting a
  neighbour.
- **Audio is synthesised, not recorded** — a filtered noise bed, a low hum and
  short tones. It is atmosphere, not a soundtrack.
- **The E2E test bridge ships in the production bundle** (`window.__cityHall`).
  The suite runs against the real build on purpose; the bridge exposes nothing the
  player cannot already do through the interface.

---

## Content notes

All groups, incidents and institutions are fictional. Law-and-order content is
written systemically — about coverage, legitimacy, accountability and rights — and
avoids stereotypes, real parties and real communities. The design position that
safety, legitimacy and civil liberties are interconnected is built into the
mechanics rather than stated in text.

The supplied `reference/visual_reference.png` was used as a mood guide only. Every
model, material and colour is authored in code; nothing was traced or copied from
it, and no external assets are downloaded at build or run time.
