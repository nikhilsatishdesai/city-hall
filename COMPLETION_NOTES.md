# CITY HALL — Completion notes

Verification run against the production build. Every item in
`city_hall_opus5_package/08_QA_ACCEPTANCE_CHECKLIST.md` is recorded below as
passed, or documented with a genuine reason.

## Verification results

| Gate | Result |
| --- | --- |
| `npm run lint` | Pass, 0 problems |
| `npm run typecheck` (strict) | Pass, 0 errors |
| `npm test` | **148 passed** across 4 files |
| `npm run test:e2e` | **48 passed** (Chromium desktop + tablet) |
| `npm run build` | Pass — 1.45 MB raw, 390 kB gzipped |

Test breakdown:

- `data/content.test.ts` — 13: seed validation, cross-references, content volume,
  response-philosophy coverage, layout integrity.
- `simulation/engine.test.ts` — 37: PRNG, determinism, effective capacity, the
  running simulation, modes, demand curves.
- `simulation/integration.test.ts` — 88: cascades, dispatch and routing, protest
  dynamics, emergency powers, accountability branches, prevention, incident
  lifecycle, action validation, trust, crime, budget, divergent outcomes.
- `simulation/playthrough.test.ts` — 10: a scripted month of Standard play on
  three seeds, asserting the section-12 acceptance criteria.
- `e2e/primary-flow.spec.ts` — 29, `e2e/visual-states.spec.ts` — 13,
  `e2e/responsive.spec.ts` — 3 (×2 viewports).

---

## 1. Product identity

| Item | Status |
| --- | --- |
| Titled **CITY HALL** | Pass |
| Open-ended, not a scripted story | Pass — no scripted sequence exists; every incident comes from `generateIncident` scoring live conditions |
| City already built, no zoning loop | Pass — 25 fixed buildings, no placement UI |
| Reference reflected in the visual language | Pass — warm sand/terracotta/cream architecture, teal glass, charcoal roads, green planting, thick soil-sided diorama base |
| City remains the dominant visual element | Pass — chrome is a thin top bar, a 56px rail, a 306px collapsible queue, and a dock that only appears on selection |

## 2. 3D city

| Item | Status |
| --- | --- |
| Five districts visually distinct | Pass — civic colonnades and dome, Old Town terraces and market, Riverside school/park/waterfront, Industrial chimneys and cooling towers, University quad and glass tower |
| ≥20 major buildings selectable | Pass — all 25 (asserted in `content.test.ts`) |
| Camera rotation, zoom, focus, reset | Pass — drag, wheel/pinch, arrows, `+`/`-`, `F`, `R` |
| Building state variants | Pass — normal, stressed, offline (sinks and darkens), damaged, repairing (scaffolding), upgraded (badge) |
| Citizens and vehicles animate without spawning chaos | Pass — fixed pools allocated at mount; unused entries scale to zero |
| Emergency vehicles visibly travel to incidents | Pass — asserted in the fire visual test |
| Day/night and rain/heat states | Pass — screenshots 01/02 (day/night), 05 (rain), 13 (heatwave), 14 (storm) |
| Quality presets change expensive features | Pass — shadow map size, particle caps, ambient traffic, pedestrians, rain, DPR |

## 3. Simulation

| Item | Status |
| --- | --- |
| Pause, 1×, 2×, 4× stable | Pass — the engine only advances whole minutes; a test proves 1× and 4× reach identical state at the same tick |
| Deterministic for a fixed seed and action sequence | Pass — 5 determinism tests, plus an E2E save/reload fingerprint comparison |
| All eight systems update over time | Pass |
| Capacity affected by condition, staffing, disruptions | Pass — 5 tests including the documented 0.45–1.05 / 0.55–1.05 factor bands |
| District-level service differences | Pass |
| Maintenance backlog increases future risk | Pass |
| Preventive investment reduces later failure probability | Pass — measured as both mechanism (backlog/condition diverge) and outcome (template score falls, fewer incidents over 40 days) |
| Budget and daily projection update correctly | Pass — daily ledger plus a 7-day forward projection with committed work orders |

## 4. Incident engine

| Item | Status |
| --- | --- |
| ≥40 incident templates from data | Pass — **62** (52 seed + 10 authored to cover the categories the seed omits) |
| Selected by eligibility and vulnerabilities | Pass — required/forbidden conditions, district vulnerability keys, weather, time of day |
| Repetition cooldowns | Pass — per-template cooldown plus 7-day repetition dampening plus a no-duplicate-concurrent rule |
| Developing incidents can be prevented | Pass |
| Incidents escalate when ignored | Pass |
| Downstream risk modifiers | Pass — cascades raise linked eligibility for a window; they never spawn directly |
| Resolved incidents leave persistent effects | Pass |
| Cards show cause, systems, risks, responses | Pass |
| History records actions and outcomes | Pass — actions, spend, peak severity, resolution and what it left behind |

## 5. Visible cause and effect

Every row verified by a screenshot **and** an assertion on the render snapshot,
so the cue is proven present rather than assumed. Screenshots in
`test-results/visual/`.

| Item | Status |
| --- | --- |
| Blackouts darken buildings and affect signals | Pass — `03-blackout.png` |
| Water leaks/flooding on roads | Pass — `05-flood-rain.png`, `06-leak.png` |
| Congestion queues and slowed emergency response | Pass — `11-congestion-closure.png`; response time is computed from congestion |
| Fires produce smoke/flame and emergency activity | Pass — `04-fire.png`, and the night shot shows a citywide fire plume |
| Hospital pressure visible | Pass — `10-hospital-pressure.png` |
| Waste/service failure changes the city | Pass — `09-waste.png` |
| Protests distinct from violent disorder | Pass — `07-peaceful-assembly.png` vs `08-disorder-perimeter.png` |
| Police patrol and perimeter choices appear | Pass — barriers only render once deployed |
| Repairs visibly restore systems | Pass — scaffolding during work, upgrade badge after |

## 6. Law and order

| Item | Status |
| --- | --- |
| Crime depends on multiple variables | Pass — hardship, opportunity, organised influence, suppression, reporting; all five shown in the district dock |
| Patrol / investigation / prevention / community relations separate | Pass — a test confirms patrol raises suppression without touching hardship or opportunity |
| Peaceful protest not treated as crime | Pass — separate template, capped at Active, adds nothing to crime pressure, cannot escalate on its own; 5 dedicated tests |
| Misconduct and corruption can target institutions | Pass — misconduct claims, evidence tampering, corruption leaks, procurement scandals, illegal construction networks |
| Enforcement / negotiation / prevention / accountability all available | Pass — every incident offers ≥3 distinct philosophies, enforced by a test |
| Curfew/restricted zone affect liberties and trust | Pass — declared cost plus a daily charge while in force |
| Training and fatigue affect misconduct risk | Pass |
| Organised crime reaches contracts, utilities, waste | Pass |
| Cyber incidents affect infrastructure | Pass — traffic cyberattack degrades mobility |

## 7. Governance and consequences

| Item | Status |
| --- | --- |
| Trust has inertia and district variation | Pass — falls ~3× faster than it recovers |
| Transparency and communication influence outcomes | Pass |
| Emergency procurement fast, costly, risky | Pass — raises scandal risk 2.1× for 20 days |
| Previous decisions alter later probabilities | Pass |
| Fairness between districts matters | Pass — the best/worst service gap feeds trust and grievance |
| Divergent city types possible | Pass — tested for authoritarian, preventive and neutral strategies |
| No single score defines success | Pass — twelve metrics, deliberately in tension |

## 8. Interface

| Item | Status |
| --- | --- |
| Time, speed, treasury, reserve, weather visible | Pass |
| Queue sorted by severity/deadline | Pass |
| Context actions for selected targets | Pass |
| One primary overlay at a time | Pass |
| Predictions without revealing hidden rolls | Pass — direction and magnitude derived from declared effects; resolution probability never shown |
| No dead buttons or placeholder panels | Pass — every control dispatches a real command or opens a real panel |
| Tablet layout usable | Pass — queue becomes a bottom sheet, 44px targets |
| Mobile inspectable, no crash | Pass — no horizontal overflow, canvas intact, dock works |

## 9. Modes and persistence

| Item | Status |
| --- | --- |
| Endless Mayor | Pass |
| Four-Year Term with a multidimensional report | Pass |
| Crisis Start with interconnected pressure | Pass — two live incidents with overlapping linked risks, plus the vulnerabilities behind them |
| Custom City accepts seed and parameters | Pass — 7 parameters plus seed |
| Autosave | Pass — every real minute |
| Three manual slots | Pass |
| Export/import | Pass |
| Deterministic continuation after load | Pass — fingerprint comparison across a reload |
| Restart and new game fully reset | Pass |

## 10. Accessibility

| Item | Status |
| --- | --- |
| Keyboard accessible | Pass |
| Visible focus indicators | Pass |
| Reduced motion | Pass |
| Colour-independent status cues | Pass — severity pill shapes, meter hatching, overlay bar markers, band labels |
| Text scales without clipping | Pass — tested to 135% |
| Audio optional and adjustable | Pass — off by default; master/ambience/effects |
| Always pausable | Pass |

## 11. Engineering

| Item | Status |
| --- | --- |
| TypeScript strict passes | Pass |
| Lint passes | Pass |
| Unit and integration tests pass | Pass — 148 |
| Playwright primary-flow tests pass | Pass — 48 |
| Production build succeeds | Pass |
| No recurring console errors | Pass — the E2E suite fails the run on any console error |
| Seed data validated | Pass — Zod plus cross-reference checks; refuses to start on invalid data |
| Simulation separated from rendering | Pass — the engine imports no React; a test asserts it never calls `Math.random` |
| WebGL failure fallback | Pass |
| README covers setup, controls, architecture, tests | Pass |

## 12. Final playthrough

Automated in `src/simulation/playthrough.test.ts` — a scripted month of Standard
play across three seeds, with the mayor responding to whatever is live.

| Item | Status |
| --- | --- |
| An infrastructure incident emerges | Pass |
| A law-and-order or governance incident emerges | Pass |
| At least one cascade occurs | Pass |
| Preventive investment affects later risk | Pass |
| Budget trade-offs meaningful | Pass |
| Visual state matches the simulation | Pass — snapshot values compared against simulation values directly |
| Save/load works during active incidents | Pass — E2E |
| Final city playable, not trapped | Pass — not ended, services above the floor, actions still affordable |

---

## Engineering decisions worth recording

**Action delays are overridden.** The seed carries one blanket delay per action
class — 240 minutes for everything administrative, 1440 for every policy and
infrastructure item. That makes meeting protest organisers as slow as
commissioning a substation and removes speed as a real axis of choice, which the
brief explicitly requires. `ACTION_DELAY_OVERRIDES` restores it.

**Effective capacity carries an engineering margin.** The seed puts capacity and
demand on the same 0–100 scale, which would leave every network at or above 100%
load even in good condition, with no headroom for degradation to consume. A 1.28
margin makes a healthy city run at ~80% load.

**Cascade disruption is tracked separately from incident disruption.** They were
one field initially; the decay/accumulate pair gave a steady state 3.57× the
actual dependency shortfall, so a mild upstream dip compounded into permanent
downstream capacity loss.

**Ongoing incident effects are authored per in-game hour** and divided by six at
application time. Authoring them per evaluation tick made every active incident
drive its district to the bounds within a day.

**Nameplate capacity has a floor and recovers.** Supply constraints such as
reservoir depletion previously reduced `baseCapacity` permanently with no
recovery path; over a long game the water network could reach zero effective
capacity with no way back.

**Institutional integrity and organised crime are only weakly coupled.** Each
affects the other, and at the original strengths the pair collapsed together into
an unrecoverable spiral.

All six were found by instrumenting the simulation and reading the numbers, not
by inspection.
