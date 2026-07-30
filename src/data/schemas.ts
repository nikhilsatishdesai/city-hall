/**
 * Zod schemas for `city_hall_seed.json`.
 *
 * The seed file is the canonical content source. It is validated at startup so a
 * malformed or dangling reference fails loudly instead of producing a silently
 * broken city. Cross-reference checks (districts -> buildings -> systems ->
 * incidents -> actions) live in `validateReferences` below.
 */
import { z } from 'zod';

export const districtIdSchema = z.enum([
  'civic_centre',
  'old_town',
  'riverside',
  'industrial_belt',
  'university_heights',
]);
export type DistrictId = z.infer<typeof districtIdSchema>;

export const systemIdSchema = z.enum([
  'electricity',
  'water',
  'mobility',
  'health',
  'fire_disaster',
  'law_order',
  'economy',
  'governance',
]);
export type SystemId = z.infer<typeof systemIdSchema>;

export const severitySchema = z.enum(['developing', 'active', 'critical', 'citywide']);
export type Severity = z.infer<typeof severitySchema>;

export const incidentCategorySchema = z.enum([
  'utilities',
  'mobility',
  'health',
  'fire',
  'disaster',
  'law_order',
  'governance',
  'economy',
  'weather',
]);
export type IncidentCategory = z.infer<typeof incidentCategorySchema>;

export const actionClassSchema = z.enum([
  'immediate',
  'administrative',
  'policy',
  'infrastructure',
  'emergency',
]);
export type ActionClass = z.infer<typeof actionClassSchema>;

export const weatherSchema = z.enum([
  'clear',
  'heatwave',
  'heavy_rain',
  'storm',
  'cold_snap',
  'dry_windy',
]);
export type Weather = z.infer<typeof weatherSchema>;

export const overlayIdSchema = z.enum([
  'electricity',
  'water',
  'traffic',
  'emergency_coverage',
  'health_risk',
  'crime_patrol',
  'trust',
  'pollution',
  'maintenance',
]);
export type OverlayId = z.infer<typeof overlayIdSchema>;

export const buildingTypeSchema = z.enum([
  'government',
  'hospital',
  'police',
  'court',
  'transit',
  'commercial',
  'residential',
  'mixed_use',
  'clinic',
  'school',
  'park',
  'utility',
  'fire_station',
  'power',
  'substation',
  'waste',
  'industrial',
  'logistics',
  'university',
  'office',
  'culture',
]);
export type BuildingType = z.infer<typeof buildingTypeSchema>;

const unitScore = z.number().min(0).max(100);

export const seedDistrictSchema = z.object({
  id: districtIdSchema,
  name: z.string().min(1),
  populationShare: z.number().gt(0).lte(1),
  income: unitScore,
  infrastructureAge: unitScore,
  density: unitScore,
  baselineTrust: unitScore,
  vulnerabilities: z.record(z.string(), z.number().positive()),
  focus: z.tuple([z.number(), z.number(), z.number()]),
});
export type SeedDistrict = z.infer<typeof seedDistrictSchema>;

export const seedBuildingSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  district: districtIdSchema,
  type: buildingTypeSchema,
  selectable: z.boolean(),
  capacity: unitScore,
  condition: unitScore,
  staffing: unitScore,
  systemLinks: z.array(systemIdSchema).min(1),
  backup: z.boolean(),
});
export type SeedBuilding = z.infer<typeof seedBuildingSchema>;

export const seedSystemSchema = z.object({
  id: systemIdSchema,
  name: z.string().min(1),
  capacity: unitScore,
  demand: unitScore,
  condition: unitScore,
  staffing: unitScore,
  coverage: unitScore,
  reserve: unitScore,
  maintenanceBacklog: unitScore,
  operatingCost: z.number().nonnegative(),
  dependencies: z.array(systemIdSchema),
  downstream: z.array(systemIdSchema),
});
export type SeedSystem = z.infer<typeof seedSystemSchema>;

export const seedIncidentTemplateSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: incidentCategorySchema,
  primarySystem: systemIdSchema,
  eligibleDistricts: z.array(districtIdSchema).min(1),
  baseWeight: z.number().positive(),
  initialSeverity: severitySchema,
  escalationMinutes: z.number().int().positive(),
  cooldownMinutes: z.number().int().nonnegative(),
  responseActionIds: z.array(z.string().min(1)).min(1),
  riskMultipliers: z.record(z.string(), z.number().positive()),
  effects: z.object({
    systemCondition: z.number(),
    trust: z.number(),
    budget: z.number(),
  }),
  linkedRisks: z.array(z.string()),
  visualCue: z.string().min(1),
});
export type SeedIncidentTemplate = z.infer<typeof seedIncidentTemplateSchema>;

export const seedActionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  class: actionClassSchema,
  cost: z.number().nonnegative(),
  staffUse: z.number().int().nonnegative(),
  systems: z.array(systemIdSchema),
  delayMinutes: z.number().int().nonnegative(),
  trustImpact: z.number(),
  civilLibertyImpact: z.number(),
  integrityImpact: z.number(),
  durationMinutes: z.number().int().nonnegative(),
});
export type SeedAction = z.infer<typeof seedActionSchema>;

export const seedGameModeSchema = z.object({
  id: z.enum(['endless', 'term', 'crisis', 'custom']),
  name: z.string().min(1),
  description: z.string().min(1),
});
export type SeedGameMode = z.infer<typeof seedGameModeSchema>;
export type GameModeId = SeedGameMode['id'];

export const seedDifficultySchema = z.object({
  id: z.enum(['civic', 'standard', 'hard', 'unforgiving']),
  name: z.string().min(1),
  degradation: z.number().positive(),
  incidentRate: z.number().positive(),
  warningFactor: z.number().positive(),
  cascadeStrength: z.number().positive(),
});
export type SeedDifficulty = z.infer<typeof seedDifficultySchema>;
export type DifficultyId = SeedDifficulty['id'];

export const seedSchema = z.object({
  schemaVersion: z.number().int().positive(),
  meta: z.object({
    title: z.string().min(1),
    tagline: z.string().min(1),
    currency: z.string().min(1),
    defaultSeed: z.number().int().nonnegative(),
    simulationStart: z.string().min(1),
    tickMinutes: z.number().int().positive(),
  }),
  world: z.object({
    population: z.number().int().positive(),
    treasury: z.number(),
    emergencyReserve: z.number(),
    debt: z.number().nonnegative(),
    dailyRevenue: z.number(),
    dailyOperatingCost: z.number(),
    publicTrust: unitScore,
    civilLiberties: unitScore,
    institutionalIntegrity: unitScore,
    inequality: unitScore,
    environment: unitScore,
  }),
  districts: z.array(seedDistrictSchema).min(5),
  buildings: z.array(seedBuildingSchema).min(20),
  systems: z.array(seedSystemSchema).length(8),
  metrics: z.array(z.string().min(1)).min(1),
  incidentTemplates: z.array(seedIncidentTemplateSchema).min(40),
  actions: z.array(seedActionSchema).min(50),
  gameModes: z.array(seedGameModeSchema).length(4),
  difficultyPresets: z.array(seedDifficultySchema).length(4),
  weatherStates: z.array(weatherSchema).min(6),
  visualOverlays: z.array(overlayIdSchema).min(9),
});
export type SeedData = z.infer<typeof seedSchema>;

export interface ReferenceIssue {
  kind: 'error' | 'warning';
  where: string;
  message: string;
}

/**
 * Cross-reference integrity pass. Runs after shape validation.
 * Errors are fatal in development; warnings are surfaced but non-blocking.
 */
export function validateReferences(seed: SeedData): ReferenceIssue[] {
  const issues: ReferenceIssue[] = [];
  const districtIds = new Set(seed.districts.map((d) => d.id));
  const systemIds = new Set(seed.systems.map((s) => s.id));
  const buildingIds = new Set<string>();
  const actionIds = new Set(seed.actions.map((a) => a.id));
  const templateIds = new Set(seed.incidentTemplates.map((t) => t.id));

  for (const b of seed.buildings) {
    if (buildingIds.has(b.id)) {
      issues.push({ kind: 'error', where: `building:${b.id}`, message: 'duplicate building id' });
    }
    buildingIds.add(b.id);
    if (!districtIds.has(b.district)) {
      issues.push({
        kind: 'error',
        where: `building:${b.id}`,
        message: `unknown district "${b.district}"`,
      });
    }
    for (const link of b.systemLinks) {
      if (!systemIds.has(link)) {
        issues.push({
          kind: 'error',
          where: `building:${b.id}`,
          message: `unknown system link "${link}"`,
        });
      }
    }
  }

  for (const d of seed.districts) {
    if (!seed.buildings.some((b) => b.district === d.id)) {
      issues.push({ kind: 'error', where: `district:${d.id}`, message: 'district has no buildings' });
    }
  }

  const shareTotal = seed.districts.reduce((sum, d) => sum + d.populationShare, 0);
  if (Math.abs(shareTotal - 1) > 0.02) {
    issues.push({
      kind: 'warning',
      where: 'districts',
      message: `population shares total ${shareTotal.toFixed(3)}, expected ~1.0`,
    });
  }

  for (const s of seed.systems) {
    for (const dep of s.dependencies) {
      if (!systemIds.has(dep)) {
        issues.push({ kind: 'error', where: `system:${s.id}`, message: `unknown dependency "${dep}"` });
      }
    }
    for (const down of s.downstream) {
      if (!systemIds.has(down)) {
        issues.push({
          kind: 'error',
          where: `system:${s.id}`,
          message: `unknown downstream "${down}"`,
        });
      }
    }
  }

  for (const t of seed.incidentTemplates) {
    for (const a of t.responseActionIds) {
      if (!actionIds.has(a)) {
        issues.push({
          kind: 'error',
          where: `incident:${t.id}`,
          message: `unknown response action "${a}"`,
        });
      }
    }
    for (const l of t.linkedRisks) {
      if (!templateIds.has(l)) {
        issues.push({
          kind: 'error',
          where: `incident:${t.id}`,
          message: `unknown linked risk "${l}"`,
        });
      }
    }
    if (!systemIds.has(t.primarySystem)) {
      issues.push({
        kind: 'error',
        where: `incident:${t.id}`,
        message: `unknown primary system "${t.primarySystem}"`,
      });
    }
  }

  return issues;
}
