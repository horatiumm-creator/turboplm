/**
 * The summarized BOM — one row per distinct part, with the total quantity one product needs.
 *
 * This is a PURCHASING document, and that is what makes it worth testing hard. The indented
 * tree can afford to be approximately useful; a list somebody raises a purchase order from
 * cannot. Two properties carry almost all the risk:
 *
 *   1. A quantity that cannot be computed must come back BLANK, never zero. On a buy list
 *      `0` reads as "order none" — a wrong number wearing the clothes of a real one. Nothing
 *      in this edition can fail to compute a quantity (reconciling a line's unit against a
 *      part's stock unit needs a conversion table this edition does not have), so the blank
 *      arm is unreachable and untested here; the route keeps it, and the assertions that
 *      pinned it upstream belong with the conversion pass that makes it reachable.
 *   2. Accumulation must not de-duplicate. A screw reachable by two routes needs both, and a
 *      list that counted it once under-orders.
 *
 * The redaction tests are here for rule X4, which is deliberately asymmetric: a hidden
 * descendant KEEPS its quantity (a censored stock buy is wrong in the direction nobody
 * checks) and LOSES its identity — including, as of this view, its identity as somebody
 * else's parent.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { PartCategory, Role } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db';
import { Client, createAndLogin } from './helpers/api';
import { addBomLine, createPart } from './helpers/factories';

let engineer: Client;

interface SummaryRow {
  part: { id: number | null; partNumber: string; name: string; category?: string };
  stockUom: string | null;
  quantityPerAssembly: number | null;
  totalQuantity: number | null;
  occurrences: number;
  firstLevel: number;
  parents: string[];
  unreconciled: { lineUom: string; partUom: string } | null;
}

interface Summary {
  part: { id: number; partNumber: string };
  buildQuantity: number;
  rows: SummaryRow[];
  notes: string[];
}

const rowFor = (summary: Summary, partNumber: string): SummaryRow => {
  const row = summary.rows.find((r) => r.part.partNumber === partNumber);
  if (!row) {
    throw new Error(
      `no row for ${partNumber} in ${summary.rows.map((r) => r.part.partNumber).join(', ')}`
    );
  }
  return row;
};

/**
 * A two-branch structure where one part is reached twice:
 *
 *   TOP ── 2 × SUB-A ── 4 × SCREW
 *      └── 3 × SUB-B ── 5 × SCREW
 *
 * So one TOP needs 2×4 + 3×5 = 23 screws. The asymmetric quantities are chosen so that a
 * de-duplicating bug, a bug that takes the first branch only, and a bug that adds the
 * multipliers instead of multiplying them all produce visibly different wrong answers.
 */
async function twoBranchStructure() {
  const createdById = engineer.id;
  const top = await createPart({ createdById, category: PartCategory.ASSEMBLY, uom: 'ea' });
  const subA = await createPart({ createdById, category: PartCategory.ASSEMBLY, uom: 'ea' });
  const subB = await createPart({ createdById, category: PartCategory.ASSEMBLY, uom: 'ea' });
  const screw = await createPart({ createdById, category: PartCategory.PURCHASED, uom: 'ea' });

  await addBomLine({ parentRevisionId: top.revisionId, childPartId: subA.id, quantity: 2 });
  await addBomLine({ parentRevisionId: top.revisionId, childPartId: subB.id, quantity: 3 });
  await addBomLine({ parentRevisionId: subA.revisionId, childPartId: screw.id, quantity: 4 });
  await addBomLine({ parentRevisionId: subB.revisionId, childPartId: screw.id, quantity: 5 });

  return { top, subA, subB, screw };
}

beforeEach(async () => {
  await resetDatabase();
  engineer = await createAndLogin({ role: Role.ENGINEER });
});

describe('the summarized BOM totals the whole structure', () => {
  it('adds every route to the same part instead of de-duplicating it', async () => {
    const { top, subA, subB, screw } = await twoBranchStructure();

    const res = await engineer.get(`/api/revisions/${top.revisionId}/bom/summarized`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const summary = res.body as Summary;

    expect(summary.buildQuantity).toBe(1);
    expect(summary.part.partNumber).toBe(top.partNumber);
    // The top assembly is the subject, not a row of its own list.
    expect(summary.rows.map((r) => r.part.partNumber).sort()).toEqual(
      [subA.partNumber, subB.partNumber, screw.partNumber].sort()
    );

    const screwRow = rowFor(summary, screw.partNumber);
    expect(screwRow.quantityPerAssembly).toBe(23);
    expect(screwRow.totalQuantity).toBe(23);
    expect(screwRow.stockUom).toBe('ea');
  });

  it('counts occurrences by line, and reports the shallowest level', async () => {
    const { top, subA, screw } = await twoBranchStructure();

    const summary = (await engineer.get(`/api/revisions/${top.revisionId}/bom/summarized`))
      .body as Summary;

    const screwRow = rowFor(summary, screw.partNumber);
    // Two lines call it out — one under SUB-A, one under SUB-B.
    expect(screwRow.occurrences).toBe(2);
    expect(screwRow.firstLevel).toBe(2);

    const subRow = rowFor(summary, subA.partNumber);
    expect(subRow.occurrences).toBe(1);
    expect(subRow.firstLevel).toBe(1);
  });

  it('refuses the same part twice on one assembly, which is why occurrences counts paths', async () => {
    const createdById = engineer.id;
    const top = await createPart({ createdById, category: PartCategory.ASSEMBLY });
    const screw = await createPart({ createdById, category: PartCategory.PURCHASED, uom: 'ea' });
    await addBomLine({ parentRevisionId: top.revisionId, childPartId: screw.id, quantity: 6 });

    /*
     * The structural limit worth writing down: `@@unique([parentRevisionId, childPartId])`
     * means a part cannot be called out at two find numbers on the same assembly. So
     * "occurrences" can never be a count of lines under one parent — which is exactly why it
     * is defined as a count of PATHS through the exploded structure instead.
     */
    await expect(
      addBomLine({ parentRevisionId: top.revisionId, childPartId: screw.id, quantity: 1 })
    ).rejects.toThrow();

    const summary = (await engineer.get(`/api/revisions/${top.revisionId}/bom/summarized`))
      .body as Summary;
    expect(rowFor(summary, screw.partNumber).occurrences).toBe(1);
    expect(rowFor(summary, screw.partNumber).quantityPerAssembly).toBe(6);
  });

  it('counts a part under a shared sub-assembly once per route to it', async () => {
    const createdById = engineer.id;
    /*
     *   TOP ── 2 × SUB-A ──┐
     *      └── 3 × SUB-B ──┴── 1 × SHARED ── 5 × SCREW
     *
     * SHARED is one part with one BOM line to SCREW, reached by two routes. So there is a
     * single line calling SCREW out, but the product contains 2×5 + 3×5 = 25 of them, and
     * the part appears at two places in the exploded structure.
     */
    const top = await createPart({ createdById, category: PartCategory.ASSEMBLY });
    const subA = await createPart({ createdById, category: PartCategory.ASSEMBLY });
    const subB = await createPart({ createdById, category: PartCategory.ASSEMBLY });
    const shared = await createPart({ createdById, category: PartCategory.ASSEMBLY });
    const screw = await createPart({ createdById, category: PartCategory.PURCHASED, uom: 'ea' });

    await addBomLine({ parentRevisionId: top.revisionId, childPartId: subA.id, quantity: 2 });
    await addBomLine({ parentRevisionId: top.revisionId, childPartId: subB.id, quantity: 3 });
    await addBomLine({ parentRevisionId: subA.revisionId, childPartId: shared.id, quantity: 1 });
    await addBomLine({ parentRevisionId: subB.revisionId, childPartId: shared.id, quantity: 1 });
    await addBomLine({ parentRevisionId: shared.revisionId, childPartId: screw.id, quantity: 5 });

    const summary = (await engineer.get(`/api/revisions/${top.revisionId}/bom/summarized`))
      .body as Summary;

    const row = rowFor(summary, screw.partNumber);
    expect(row.quantityPerAssembly).toBe(25);
    // Two routes reach it, though only one BOM line names it.
    expect(row.occurrences).toBe(2);
    // And it has exactly one distinct parent, which is the point of the distinction.
    expect(row.parents).toEqual([shared.partNumber]);
  });

  it('names the assemblies a part sits under, the top assembly included', async () => {
    const { top, subA, subB, screw } = await twoBranchStructure();

    const summary = (await engineer.get(`/api/revisions/${top.revisionId}/bom/summarized`))
      .body as Summary;

    expect(rowFor(summary, screw.partNumber).parents.sort()).toEqual(
      [subA.partNumber, subB.partNumber].sort()
    );
    // A first-level part sits under the subject of the report, which must be named rather
    // than left blank just because it is not itself a row.
    expect(rowFor(summary, subA.partNumber).parents).toEqual([top.partNumber]);
  });

  it('multiplies by the build quantity', async () => {
    const { top, screw } = await twoBranchStructure();

    const summary = (
      await engineer.get(`/api/revisions/${top.revisionId}/bom/summarized?buildQuantity=10`)
    ).body as Summary;

    expect(summary.buildQuantity).toBe(10);
    const row = rowFor(summary, screw.partNumber);
    // Per-assembly stays per-assembly; only the total scales.
    expect(row.quantityPerAssembly).toBe(23);
    expect(row.totalQuantity).toBe(230);
  });

  it('refuses a build quantity that is not a sensible whole number', async () => {
    const { top } = await twoBranchStructure();
    const base = `/api/revisions/${top.revisionId}/bom/summarized`;
    for (const bad of ['0', '-1', '1.5', '2000000', 'many']) {
      const res = await engineer.get(`${base}?buildQuantity=${bad}`);
      expect(res.status, `buildQuantity=${bad} should be refused`).toBe(400);
    }
  });
});

describe('rule X4 — a hidden part keeps its quantity and loses its identity', () => {
  it('redacts the row but still totals it', async () => {
    const insider = await createAndLogin({ role: Role.ENGINEER });
    const createdById = insider.id;
    const top = await createPart({ createdById, category: PartCategory.ASSEMBLY });
    const screw = await createPart({ createdById, category: PartCategory.PURCHASED, uom: 'ea' });
    await addBomLine({ parentRevisionId: top.revisionId, childPartId: screw.id, quantity: 7 });

    // Rule X1 — the first grant closes the item to everybody else.
    await prisma.partAcl.create({
      data: { partId: screw.id, userId: insider.id, grantedById: insider.id },
    });

    const summary = (await engineer.get(`/api/revisions/${top.revisionId}/bom/summarized`))
      .body as Summary;

    expect(summary.rows).toHaveLength(1);
    const row = summary.rows[0];
    expect(row.part.partNumber).toBe('Restricted');
    expect(row.part.id).toBeNull();
    // The quantity survives: a censored stock buy is wrong in the direction nobody checks.
    expect(row.totalQuantity).toBe(7);
    // The unit is part of the identity, and goes with it.
    expect(row.stockUom).toBeNull();
    // And nothing in the payload names the part.
    expect(JSON.stringify(summary)).not.toContain(screw.partNumber);
  });

  it('does not name a restricted assembly in another part’s parents', async () => {
    const insider = await createAndLogin({ role: Role.ENGINEER });
    const createdById = insider.id;
    const top = await createPart({ createdById, category: PartCategory.ASSEMBLY });
    const secretSub = await createPart({ createdById, category: PartCategory.ASSEMBLY });
    const screw = await createPart({ createdById, category: PartCategory.PURCHASED, uom: 'ea' });
    await addBomLine({ parentRevisionId: top.revisionId, childPartId: secretSub.id, quantity: 1 });
    await addBomLine({ parentRevisionId: secretSub.revisionId, childPartId: screw.id, quantity: 2 });

    await prisma.partAcl.create({
      data: { partId: secretSub.id, userId: insider.id, grantedById: insider.id },
    });

    const summary = (await engineer.get(`/api/revisions/${top.revisionId}/bom/summarized`))
      .body as Summary;

    const screwRow = rowFor(summary, screw.partNumber);
    // The screw itself is readable, so it keeps its identity...
    expect(screwRow.totalQuantity).toBe(2);
    // ...but the assembly it hangs under must not be named through this column.
    expect(screwRow.parents).toEqual(['Restricted']);
    expect(JSON.stringify(summary)).not.toContain(secretSub.partNumber);
  });

  it('redacts the same way in the CSV', async () => {
    const insider = await createAndLogin({ role: Role.ENGINEER });
    const createdById = insider.id;
    const top = await createPart({ createdById, category: PartCategory.ASSEMBLY });
    const screw = await createPart({ createdById, category: PartCategory.PURCHASED, uom: 'ea' });
    await addBomLine({ parentRevisionId: top.revisionId, childPartId: screw.id, quantity: 7 });
    await prisma.partAcl.create({
      data: { partId: screw.id, userId: insider.id, grantedById: insider.id },
    });

    const res = await engineer.get(`/api/revisions/${top.revisionId}/bom/summarized.csv`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.text).not.toContain(screw.partNumber);
    expect(res.text).toContain('Restricted');
    // The quantity is still there to be ordered against.
    expect(res.text).toContain('7');
  });
});

describe('the summarized BOM is bounded', () => {
  it('refuses a revision the caller cannot read, indistinguishably from a missing one', async () => {
    const insider = await createAndLogin({ role: Role.ENGINEER });
    const secret = await createPart({ createdById: insider.id, category: PartCategory.ASSEMBLY });
    await prisma.partAcl.create({
      data: { partId: secret.id, userId: insider.id, grantedById: insider.id },
    });

    expect((await engineer.get(`/api/revisions/${secret.revisionId}/bom/summarized`)).status).toBe(
      404
    );
    expect(
      (await engineer.get(`/api/revisions/${secret.revisionId}/bom/summarized.csv`)).status
    ).toBe(404);
    expect((await engineer.get('/api/revisions/99999999/bom/summarized')).status).toBe(404);
  });

  it('answers for a structure with no children at all', async () => {
    const top = await createPart({ createdById: engineer.id, category: PartCategory.ASSEMBLY });

    const res = await engineer.get(`/api/revisions/${top.revisionId}/bom/summarized`);
    expect(res.status).toBe(200);
    const summary = res.body as Summary;
    expect(summary.rows).toEqual([]);
    expect(summary.notes).toEqual([]);
  });
});
