/**
 * Content compilation.
 *
 * Merges the validated seed file with the authored content layer into a single
 * frozen `GameContent` object. Every cross-reference is checked here, so a
 * typo in an action id or a linked incident fails at startup rather than three
 * in-game days later.
 */
import rawSeed from './city_hall_seed.json';
import {
  seedSchema,
  validateReferences,
  type ReferenceIssue,
  type SeedAction,
  type SeedData,
  type SeedDifficulty,
  type SeedDistrict,
  type SeedGameMode,
  type SeedIncidentTemplate,
  type SeedSystem,
  type DistrictId,
  type SystemId,
  type OverlayId,
  type Weather,
  type BuildingType,
} from './schemas';
import {
  ACTION_CONTENT,
  ACTION_DELAY_OVERRIDES,
  EXTRA_ACTIONS,
  POLICY_ACTION_IDS,
  type ActionContent,
} from './content/action-content';
import {
  EXTRA_TEMPLATES,
  INCIDENT_CONTENT,
  type IncidentContent,
} from './content/incident-content';
import {
  BUILDING_GEOMETRY_BY_ID,
  MODEL_BY_TYPE,
  type BuildingGeometry,
} from './content/city-layout';

export interface CompiledBuilding {
  id: string;
  name: string;
  district: DistrictId;
  type: BuildingType;
  selectable: boolean;
  capacity: number;
  condition: number;
  staffing: number;
  systemLinks: SystemId[];
  backup: boolean;
  geometry: BuildingGeometry;
}

export interface CompiledIncidentTemplate extends SeedIncidentTemplate {
  content: IncidentContent;
  /** Seed response ids plus content extras, de-duplicated. */
  allActionIds: string[];
}

export interface CompiledAction extends SeedAction {
  content: ActionContent;
  isPolicy: boolean;
}

export interface GameContent {
  schemaVersion: number;
  meta: SeedData['meta'];
  world: SeedData['world'];
  districts: SeedDistrict[];
  districtById: Record<DistrictId, SeedDistrict>;
  buildings: CompiledBuilding[];
  buildingById: Record<string, CompiledBuilding>;
  systems: SeedSystem[];
  systemById: Record<SystemId, SeedSystem>;
  templates: CompiledIncidentTemplate[];
  templateById: Record<string, CompiledIncidentTemplate>;
  actions: CompiledAction[];
  actionById: Record<string, CompiledAction>;
  policyActions: CompiledAction[];
  gameModes: SeedGameMode[];
  difficulties: SeedDifficulty[];
  difficultyById: Record<string, SeedDifficulty>;
  weatherStates: Weather[];
  overlays: OverlayId[];
  /** Non-fatal issues surfaced for the developer console. */
  warnings: string[];
}

export class ContentValidationError extends Error {
  constructor(public issues: string[]) {
    super(`Seed data failed validation:\n- ${issues.join('\n- ')}`);
    this.name = 'ContentValidationError';
  }
}

let cached: GameContent | null = null;

/** Parse and validate the seed file. Throws on structural failure. */
export function loadSeed(input: unknown = rawSeed): SeedData {
  const parsed = seedSchema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new ContentValidationError(issues);
  }
  return parsed.data;
}

/**
 * Compile the seed plus the authored content layer.
 * `throwOnWarning` is used by the test suite to keep the content honest.
 */
export function compileContent(seedInput: unknown = rawSeed): GameContent {
  const seed = loadSeed(seedInput);
  const refIssues: ReferenceIssue[] = validateReferences(seed);
  const errors = refIssues.filter((i) => i.kind === 'error').map((i) => `${i.where}: ${i.message}`);
  const warnings = refIssues
    .filter((i) => i.kind === 'warning')
    .map((i) => `${i.where}: ${i.message}`);

  /* ---- buildings ---- */
  const buildings: CompiledBuilding[] = seed.buildings.map((b) => {
    const geometry = BUILDING_GEOMETRY_BY_ID[b.id];
    if (!geometry) {
      errors.push(`building:${b.id}: no spatial placement authored in city-layout.ts`);
    } else if (geometry.district !== b.district) {
      // The block grid and the seed must agree, or the 3D city would show a
      // building in a district the simulation thinks it is not in.
      errors.push(
        `building:${b.id}: placed in ${geometry.district} but the seed says ${b.district}`,
      );
    }
    return {
      ...b,
      systemLinks: [...b.systemLinks],
      geometry:
        geometry ??
        ({
          id: b.id,
          block: [2, 2],
          offset: [0, 0],
          size: [5, 5],
          height: 5,
          turn: 0,
          model: MODEL_BY_TYPE[b.type],
          entrance: 'n3_3',
          landmark: false,
          x: 0,
          z: 0,
          rotationY: 0,
          district: b.district,
        } satisfies BuildingGeometry),
    };
  });

  /* ---- actions ---- */
  const actions: CompiledAction[] = [];
  for (const a of seed.actions) {
    const content = ACTION_CONTENT[a.id];
    if (!content) {
      errors.push(`action:${a.id}: no behaviour authored in action-content.ts`);
      continue;
    }
    // Authored time-to-effect wins over the seed's per-class placeholder.
    const delayMinutes = content.delayMinutes ?? ACTION_DELAY_OVERRIDES[a.id] ?? a.delayMinutes;
    actions.push({
      ...a,
      delayMinutes,
      systems: [...a.systems],
      content,
      isPolicy: !!content.policy,
    });
  }
  for (const x of EXTRA_ACTIONS) {
    if (actions.some((a) => a.id === x.id)) {
      errors.push(`action:${x.id}: extra action duplicates a seed action`);
      continue;
    }
    const { content, ...rest } = x;
    actions.push({ ...rest, systems: [...rest.systems], content, isPolicy: !!content.policy });
  }
  const actionById = Object.fromEntries(actions.map((a) => [a.id, a])) as Record<
    string,
    CompiledAction
  >;

  /* ---- incident templates ---- */
  const templates: CompiledIncidentTemplate[] = [];
  const seedTemplates: SeedIncidentTemplate[] = [
    ...seed.incidentTemplates,
    ...EXTRA_TEMPLATES.map(({ content: _content, ...rest }) => rest),
  ];
  for (const t of seedTemplates) {
    const content = INCIDENT_CONTENT[t.id];
    if (!content) {
      errors.push(`incident:${t.id}: no behaviour authored in incident-content.ts`);
      continue;
    }
    const merged = [...t.responseActionIds, ...(content.extraActions ?? [])];
    const allActionIds = merged.filter((id, idx) => merged.indexOf(id) === idx);
    for (const id of allActionIds) {
      if (!actionById[id]) errors.push(`incident:${t.id}: unknown response action "${id}"`);
    }
    templates.push({
      ...t,
      eligibleDistricts: [...t.eligibleDistricts],
      responseActionIds: [...t.responseActionIds],
      linkedRisks: [...t.linkedRisks],
      content,
      allActionIds,
    });
  }
  const templateById = Object.fromEntries(templates.map((t) => [t.id, t])) as Record<
    string,
    CompiledIncidentTemplate
  >;

  /* ---- deep reference checks against the authored layer ---- */
  for (const t of templates) {
    for (const l of t.linkedRisks) {
      if (!templateById[l]) errors.push(`incident:${t.id}: linked risk "${l}" does not exist`);
    }
    const collectRiskIds = (eff: readonly { t: string; templateId?: string }[] | undefined) => {
      for (const e of eff ?? []) {
        if (e.t === 'riskMod' && e.templateId && !templateById[e.templateId]) {
          errors.push(`incident:${t.id}: risk modifier targets unknown template "${e.templateId}"`);
        }
      }
    };
    collectRiskIds(t.content.onSpawn);
    collectRiskIds(t.content.ongoing);
    collectRiskIds(t.content.onEscalate);
    collectRiskIds(t.content.onResolve);
    collectRiskIds(t.content.onBurnOut);
    if (t.content.targetKind === 'building') {
      const types = t.content.targetBuildingTypes;
      if (types && types.length > 0) {
        const anyMatch = buildings.some((b) => types.includes(b.type));
        if (!anyMatch) {
          errors.push(`incident:${t.id}: no building in the city matches its target types`);
        }
      }
    }
  }
  for (const a of actions) {
    for (const e of a.content.effects) {
      if (e.t === 'riskMod' && e.templateId && !templateById[e.templateId]) {
        errors.push(`action:${a.id}: risk modifier targets unknown template "${e.templateId}"`);
      }
    }
    for (const e of a.content.policy?.upkeep ?? []) {
      if (e.t === 'riskMod' && e.templateId && !templateById[e.templateId]) {
        errors.push(`action:${a.id}: upkeep risk modifier targets unknown template "${e.templateId}"`);
      }
    }
  }
  for (const id of POLICY_ACTION_IDS) {
    const a = actionById[id];
    if (!a) errors.push(`policy:${id}: not a known action`);
    else if (!a.content.policy) errors.push(`policy:${id}: listed as a policy but has no policy block`);
  }

  /* ---- content volume gates from the brief ---- */
  if (templates.length < 40) errors.push(`content: only ${templates.length} incident templates (need 40+)`);
  if (actions.length < 50) errors.push(`content: only ${actions.length} actions (need 50+)`);
  const selectable = buildings.filter((b) => b.selectable).length;
  if (selectable < 20) errors.push(`content: only ${selectable} selectable buildings (need 20+)`);

  if (errors.length > 0) throw new ContentValidationError(errors);

  const districtById = Object.fromEntries(seed.districts.map((d) => [d.id, d])) as Record<
    DistrictId,
    SeedDistrict
  >;
  const systemById = Object.fromEntries(seed.systems.map((s) => [s.id, s])) as Record<
    SystemId,
    SeedSystem
  >;

  const content: GameContent = {
    schemaVersion: seed.schemaVersion,
    meta: seed.meta,
    world: seed.world,
    districts: seed.districts,
    districtById,
    buildings,
    buildingById: Object.fromEntries(buildings.map((b) => [b.id, b])),
    systems: seed.systems,
    systemById,
    templates,
    templateById,
    actions,
    actionById,
    policyActions: actions.filter((a) => a.isPolicy),
    gameModes: seed.gameModes,
    difficulties: seed.difficultyPresets,
    difficultyById: Object.fromEntries(seed.difficultyPresets.map((d) => [d.id, d])),
    weatherStates: seed.weatherStates,
    overlays: seed.visualOverlays,
    warnings,
  };
  return content;
}

/** Memoised accessor used by the app; tests call `compileContent` directly. */
export function getContent(): GameContent {
  if (!cached) cached = compileContent();
  return cached;
}

/** Test helper. */
export function resetContentCache(): void {
  cached = null;
}
