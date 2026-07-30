import { describe, expect, it } from 'vitest';
import { compileContent, loadSeed, ContentValidationError } from './loaders';
import { validateReferences } from './schemas';
import { BUILDING_GEOMETRY, ROAD_EDGES, ROAD_NODES, ROAD_ADJACENCY } from './content/city-layout';

describe('seed data', () => {
  it('parses against the schema', () => {
    const seed = loadSeed();
    expect(seed.schemaVersion).toBe(1);
    expect(seed.districts).toHaveLength(5);
    expect(seed.systems).toHaveLength(8);
  });

  it('has no dangling cross-references', () => {
    const seed = loadSeed();
    const errors = validateReferences(seed).filter((i) => i.kind === 'error');
    expect(errors).toEqual([]);
  });

  it('rejects malformed data loudly', () => {
    expect(() => loadSeed({ schemaVersion: 1 })).toThrow(ContentValidationError);
  });
});

describe('compiled content', () => {
  const content = compileContent();

  it('meets the content volume required by the brief', () => {
    expect(content.templates.length).toBeGreaterThanOrEqual(40);
    expect(content.actions.length).toBeGreaterThanOrEqual(50);
    expect(content.buildings.filter((b) => b.selectable).length).toBeGreaterThanOrEqual(20);
  });

  it('covers every incident category', () => {
    const categories = new Set(content.templates.map((t) => t.category));
    for (const c of [
      'utilities',
      'mobility',
      'health',
      'fire',
      'disaster',
      'law_order',
      'governance',
      'economy',
      'weather',
    ]) {
      expect(categories.has(c as never)).toBe(true);
    }
  });

  it('covers every action class', () => {
    const classes = new Set(content.actions.map((a) => a.class));
    for (const c of ['immediate', 'administrative', 'policy', 'infrastructure', 'emergency']) {
      expect(classes.has(c as never)).toBe(true);
    }
  });

  it('gives every incident at least three distinct response philosophies', () => {
    const thin: string[] = [];
    for (const t of content.templates) {
      const philosophies = new Set(
        t.allActionIds.map((id) => content.actionById[id]?.content.philosophy).filter(Boolean),
      );
      if (philosophies.size < 3) thin.push(`${t.id} (${philosophies.size})`);
    }
    expect(thin).toEqual([]);
  });

  it('keeps peaceful protest out of the crime categories', () => {
    const protest = content.templateById['peaceful_protest'];
    expect(protest).toBeDefined();
    expect(protest!.content.tags).toContain('peaceful');
    expect(protest!.content.maxSeverity).toBe('active');
    // A peaceful assembly must always offer a negotiated route.
    const philosophies = protest!.allActionIds.map(
      (id) => content.actionById[id]?.content.philosophy,
    );
    expect(philosophies).toContain('negotiated');
  });

  it('offers at least one accountability tool for every misconduct incident', () => {
    const misconduct = content.templates.filter((t) => t.content.tags.includes('misconduct'));
    expect(misconduct.length).toBeGreaterThan(0);
    for (const t of misconduct) {
      const hasProbe = t.allActionIds.some(
        (id) => content.actionById[id]?.content.philosophy === 'investigation',
      );
      expect(hasProbe, `${t.id} has no investigative response`).toBe(true);
    }
  });

  it('has a placement for every building', () => {
    expect(BUILDING_GEOMETRY).toHaveLength(25);
    for (const b of content.buildings) {
      expect(b.geometry.entrance, `${b.id} entrance`).toMatch(/^n\d_\d$/);
    }
  });

  it('has no overlapping building footprints', () => {
    const overlaps: string[] = [];
    for (let i = 0; i < BUILDING_GEOMETRY.length; i++) {
      for (let j = i + 1; j < BUILDING_GEOMETRY.length; j++) {
        const a = BUILDING_GEOMETRY[i]!;
        const b = BUILDING_GEOMETRY[j]!;
        const dx = Math.abs(a.x - b.x);
        const dz = Math.abs(a.z - b.z);
        const minX = (a.size[0] + b.size[0]) / 2;
        const minZ = (a.size[1] + b.size[1]) / 2;
        if (dx < minX && dz < minZ) overlaps.push(`${a.id} <-> ${b.id}`);
      }
    }
    expect(overlaps).toEqual([]);
  });
});

describe('road graph', () => {
  it('is a connected 6x6 lattice', () => {
    expect(ROAD_NODES).toHaveLength(36);
    expect(ROAD_EDGES).toHaveLength(60);
    // Flood fill from one corner must reach every node.
    const seen = new Set<string>(['n0_0']);
    const queue = ['n0_0'];
    while (queue.length > 0) {
      const id = queue.shift()!;
      for (const nb of ROAD_ADJACENCY[id] ?? []) {
        if (!seen.has(nb.node)) {
          seen.add(nb.node);
          queue.push(nb.node);
        }
      }
    }
    expect(seen.size).toBe(ROAD_NODES.length);
  });

  it('assigns every node and edge to a district', () => {
    for (const n of ROAD_NODES) expect(n.district).toBeTruthy();
    for (const e of ROAD_EDGES) expect(e.district).toBeTruthy();
  });
});
