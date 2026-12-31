/**
 * `POST /revisions/:id/bom-import` — the four questions the file cannot answer.
 *
 * The file's own problems are covered exhaustively by bom-import-plan.test.ts, which needs no
 * database and runs in milliseconds. This file is deliberately NOT a second copy of that: it
 * tests only what needs the database, which is everything that can refuse an import the
 * preview showed as clean —
 *
 *   - a part number that does not exist here, and whether it may be created;
 *   - a part number that exists but belongs to somebody else's restricted part;
 *   - a parent whose own revision is released, so it cannot take children;
 *   - a cycle, against existing structure AND against the import's own earlier rows;
 *
 * — plus the two properties that make it safe to point at a real workspace: a dry run writes
 * nothing, and an import with any problem writes nothing either.
 *
 * That last one is the one worth stating plainly. The endpoint does NOT import "the good
 * rows": a half-applied BOM is neither the file nor what was there before, nothing on screen
 * says which level stopped, and the second attempt collides with the first.
 */
import path from 'path';
import { beforeEach, describe, expect, it } from 'vitest';
import { Lifecycle } from '@prisma/client';
import { Client, createAndLogin } from './helpers/api';
import { prisma } from './helpers/db';
import { createPart, createReleasedPart, setLifecycle } from './helpers/factories';

let engineer: Client;

beforeEach(async () => {
  engineer = await createAndLogin({ role: 'ENGINEER' });
});

/**
 * A level/part/qty CSV, which is the shape most exporters emit.
 *
 * Quoted properly, because a real Description column is "Screw, M3x8, A2" — commas and all —
 * and a helper that split that into three columns would fail a test for a reason the product
 * does not have.
 */
function csv(rows: (string | number)[][], header = ['Level', 'Part Number', 'Qty']): Buffer {
  const field = (value: string | number): string => {
    const text = String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const line = (cells: (string | number)[]) => cells.map(field).join(',');
  return Buffer.from([line(header), ...rows.map(line)].join('\n'), 'utf8');
}

async function importInto(
  revisionId: number,
  body: Buffer,
  fields: Record<string, string> = {},
  client: Client = engineer
) {
  let req = client.post(`/api/revisions/${revisionId}/bom-import`);
  for (const [key, value] of Object.entries(fields)) req = req.field(key, value) as typeof req;
  return req.attach('file', body, 'bom.csv');
}

/** The structure actually in the database under a revision, one level deep. */
async function childrenOf(revisionId: number): Promise<string[]> {
  const lines = await prisma.bomLine.findMany({
    where: { parentRevisionId: revisionId },
    orderBy: { findNumber: 'asc' },
    select: { quantity: true, childPart: { select: { partNumber: true } } },
  });
  return lines.map((l) => `${l.childPart.partNumber} x${Number(l.quantity)}`);
}

describe('importing into an empty revision', () => {
  it('builds a multi-level structure across several parents', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-900' });
    const sub = await createPart({ createdById: engineer.id, partNumber: 'SUB-901' });
    const leaf = await createPart({ createdById: engineer.id, partNumber: 'PUR-902' });

    const res = await importInto(
      top.revisionId,
      csv([
        [1, 'SUB-901', 2],
        [2, 'PUR-902', 8],
      ])
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.applied.linesCreated).toBe(2);
    expect(res.body.applied.partsCreated).toBe(0);

    expect(await childrenOf(top.revisionId)).toEqual(['SUB-901 x2']);
    // The second level landed on the SUB-ASSEMBLY's own revision, not the target's.
    expect(await childrenOf(sub.revisionId)).toEqual(['PUR-902 x8']);
    expect(await childrenOf(leaf.revisionId)).toEqual([]);
  });

  it('carries the quantity, unit, find number, designators and notes across', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-910' });
    await createPart({ createdById: engineer.id, partNumber: 'ELE-911', uom: 'ea' });

    const res = await importInto(
      top.revisionId,
      csv(
        [[1, 'ELE-911', 4, 'ea', 70, 'R1-R4', 'Torque to 0.4 Nm']],
        ['Level', 'Part Number', 'Qty', 'UoM', 'Find No', 'RefDes', 'Notes']
      )
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);

    const line = await prisma.bomLine.findFirstOrThrow({
      where: { parentRevisionId: top.revisionId },
    });
    expect(Number(line.quantity)).toBe(4);
    expect(line.uom).toBe('ea');
    expect(line.findNumber).toBe(70);
    expect(line.refDesignators).toBe('R1-R4');
    expect(line.notes).toBe('Torque to 0.4 Nm');
  });

  it('consumes a first row that names the target assembly', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-920' });
    await createPart({ createdById: engineer.id, partNumber: 'PUR-921' });

    const res = await importInto(
      top.revisionId,
      csv([
        [1, 'ASM-920', 1],
        [2, 'PUR-921', 3],
      ])
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await childrenOf(top.revisionId)).toEqual(['PUR-921 x3']);
  });
});

describe('a dry run', () => {
  it('reports what would happen and writes nothing', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-930' });
    await createPart({ createdById: engineer.id, partNumber: 'PUR-931' });

    const res = await importInto(top.revisionId, csv([[1, 'PUR-931', 5]]), { dryRun: 'true' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.shape).toBe('INDENTED');
    expect(res.body.lines).toHaveLength(1);
    expect(res.body.lines[0]).toMatchObject({
      parentPartNumber: 'ASM-930',
      childPartNumber: 'PUR-931',
      quantity: 5,
      childExists: true,
    });
    expect(res.body.applied).toBeUndefined();
    expect(await childrenOf(top.revisionId)).toEqual([]);
  });

  it('tells the caller which columns it found and which it guessed', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-940' });
    await createPart({ createdById: engineer.id, partNumber: 'PUR-941' });

    const res = await importInto(
      top.revisionId,
      csv([[1, 'PUR-941', 1]], ['BOM Level', 'Part No.', 'QTY']),
      { dryRun: 'true' }
    );
    expect(res.body.columns).toEqual(['BOM Level', 'Part No.', 'QTY']);
    expect(res.body.detectedFieldMap).toMatchObject({
      level: 'BOM Level',
      childPartNumber: 'Part No.',
      quantity: 'QTY',
    });
  });

  it('honours a caller mapping without losing the columns it got right', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-950' });
    await createPart({ createdById: engineer.id, partNumber: 'PUR-951' });

    // "Stock Code" is not a spelling the detector knows, so the caller names it; Level and
    // Qty must survive being corrected on a third column.
    const res = await importInto(
      top.revisionId,
      csv([[1, 'PUR-951', 2]], ['Level', 'Stock Code', 'Qty']),
      { dryRun: 'true', fieldMap: JSON.stringify({ childPartNumber: 'Stock Code' }) }
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.fieldMap).toMatchObject({
      level: 'Level',
      childPartNumber: 'Stock Code',
      quantity: 'Qty',
    });
    expect(res.body.lines[0]).toMatchObject({ childPartNumber: 'PUR-951', quantity: 2 });
  });
});

describe('part numbers that do not exist here', () => {
  it('refuses by default and names the number', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-960' });

    const res = await importInto(top.revisionId, csv([[1, 'NOPE-961', 1]]));
    expect(res.status).toBe(422);
    expect(res.body.ok).toBe(false);
    expect(JSON.stringify(res.body.problems)).toContain('NOPE-961 is not a part');
    expect(await prisma.part.count({ where: { partNumber: 'NOPE-961' } })).toBe(0);
  });

  it('creates them when the caller asks, naming them from the description column', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-970' });

    const res = await importInto(
      top.revisionId,
      csv(
        [[1, 'PUR-971', 6, 'Screw, M3x8, A2', 'pcs', 'purchased']],
        ['Level', 'Part Number', 'Qty', 'Description', 'UoM', 'Category']
      ),
      { createMissing: 'true' }
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.applied.partsCreated).toBe(1);

    const made = await prisma.part.findFirstOrThrow({ where: { partNumber: 'PUR-971' } });
    expect(made.name).toBe('Screw, M3x8, A2');
    expect(made.description).toBe('Screw, M3x8, A2');
    expect(made.uom).toBe('ea');
    expect(made.category).toBe('PURCHASED');
    expect(made.createdById).toBe(engineer.id);
    // A created part is immediately usable: it needs a revision to carry its own BOM.
    const revisions = await prisma.partRevision.findMany({ where: { partId: made.id } });
    expect(revisions).toHaveLength(1);
    expect(revisions[0].lifecycle).toBe(Lifecycle.IN_WORK);

    expect(await childrenOf(top.revisionId)).toEqual(['PUR-971 x6']);
  });

  it('creates a missing sub-assembly and puts its children on it', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-980' });

    const res = await importInto(
      top.revisionId,
      csv([
        [1, 'SUB-981', 1],
        [2, 'PUR-982', 4],
      ]),
      { createMissing: 'true' }
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.applied.partsCreated).toBe(2);

    const sub = await prisma.part.findFirstOrThrow({
      where: { partNumber: 'SUB-981' },
      include: { revisions: true },
    });
    expect(await childrenOf(sub.revisions[0].id)).toEqual(['PUR-982 x4']);
    // It has children, so it is an assembly — not the PURCHASED default for a leaf.
    expect(sub.category).toBe('ASSEMBLY');
    const leaf = await prisma.part.findFirstOrThrow({ where: { partNumber: 'PUR-982' } });
    expect(leaf.category).toBe('PURCHASED');
  });

  /*
   * A restricted part answers exactly like an absent one (rule X4). The important half is
   * NOT the refusal — it is that the importer must not report "already exists" either, which
   * would confirm the part number to somebody not entitled to know it.
   */
  it('treats another user restricted part as absent, not as a conflict', async () => {
    const owner = await createAndLogin({ role: 'ENGINEER' });
    const secret = await createPart({ createdById: owner.id, partNumber: 'SECRET-990' });
    await prisma.partAcl.create({
      data: { partId: secret.id, userId: owner.id, grantedById: owner.id },
    });

    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-991' });
    const res = await importInto(top.revisionId, csv([[1, 'SECRET-990', 1]]));

    expect(res.status).toBe(422);
    const text = JSON.stringify(res.body.problems);
    expect(text).toContain('SECRET-990 is not a part here');
    expect(text).not.toContain('already');
  });
});

describe('write access to every parent, not just the target', () => {
  /*
   * The hole this suite exists for, found in pre-deploy review and reproduced before it was
   * fixed: the route write-checked only the revision in the URL, then wrote BOM lines onto
   * ANY part the file named as a parent. In the PARENT_CHILD shape that column is taken
   * verbatim, so the parent need not be under the target or related to it at all — the
   * target revision was just a key to get past the one check at the top.
   *
   * `aclFilter`, which resolves the parts named in the file, matches on ANY grant including
   * a read-only one. Only `assertCanWrite` narrows to WRITE. So readable-but-not-writable is
   * exactly the state that slipped through, and it is the state asserted here.
   *
   * The control assertion is the point: the SAME user, the SAME part, adding the SAME line
   * by hand is already refused 403. An importer that accepts what the hand route refuses is
   * not an importer, it is a way around the permission.
   */
  async function readOnlyPartOwnedByAnother(partNumber: string) {
    const owner = await createAndLogin({ role: 'ENGINEER' });
    const part = await createPart({ createdById: owner.id, partNumber });
    await prisma.partAcl.create({
      data: { partId: part.id, userId: owner.id, grantedById: owner.id, permission: 'WRITE' },
    });
    // Our caller may READ it and nothing more — the exact grant the hole walked through.
    await prisma.partAcl.create({
      data: { partId: part.id, userId: engineer.id, grantedById: owner.id, permission: 'READ' },
    });
    return part;
  }

  it('refuses to write onto a parent the caller may read but not write', async () => {
    const target = await createPart({ createdById: engineer.id, partNumber: 'TOP-300' });
    const locked = await readOnlyPartOwnedByAnother('SUB-301');

    // The control: adding the same line by hand is already refused.
    const child = await createPart({ createdById: engineer.id, partNumber: 'PUR-302' });
    const byHand = await engineer.post(`/api/revisions/${locked.revisionId}/bom`, {
      childPartId: child.id,
      quantity: 4,
    });
    expect(byHand.status).toBe(403);

    // The import must refuse it too, and say which part.
    const res = await importInto(
      target.revisionId,
      csv([['SUB-301', 'PUR-302', 4]], ['Parent', 'Part Number', 'Qty'])
    );
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body.problems)).toContain('do not have write access to SUB-301');
    expect(await childrenOf(locked.revisionId)).toEqual([]);
  });

  /* The same escalation with createMissing, which was how the reproduction ran. */
  it('refuses even when the child would be created', async () => {
    const target = await createPart({ createdById: engineer.id, partNumber: 'TOP-310' });
    const locked = await readOnlyPartOwnedByAnother('SUB-311');

    const res = await importInto(
      target.revisionId,
      csv([['SUB-311', 'BOGUS-312', 4]], ['Parent', 'Part Number', 'Qty']),
      { createMissing: 'true' }
    );
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body.problems)).toContain('do not have write access to SUB-311');
    expect(await childrenOf(locked.revisionId)).toEqual([]);
    // And nothing was created on the way to refusing.
    expect(await prisma.part.count({ where: { partNumber: 'BOGUS-312' } })).toBe(0);
  });

  /* The indented shape reaches the same place through a sub-assembly row. */
  it('refuses a locked sub-assembly reached by indentation', async () => {
    const target = await createPart({ createdById: engineer.id, partNumber: 'TOP-320' });
    const locked = await readOnlyPartOwnedByAnother('SUB-321');
    await createPart({ createdById: engineer.id, partNumber: 'PUR-322' });

    const res = await importInto(
      target.revisionId,
      csv([
        [1, 'SUB-321', 1],
        [2, 'PUR-322', 4],
      ])
    );
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body.problems)).toContain('do not have write access to SUB-321');
    expect(await childrenOf(locked.revisionId)).toEqual([]);
    expect(await childrenOf(target.revisionId)).toEqual([]);
  });

  /* The refusal must be visible in the PREVIEW, not only on apply. */
  it('shows the refusal in a dry run', async () => {
    const target = await createPart({ createdById: engineer.id, partNumber: 'TOP-330' });
    await readOnlyPartOwnedByAnother('SUB-331');
    await createPart({ createdById: engineer.id, partNumber: 'PUR-332' });

    const res = await importInto(
      target.revisionId,
      csv([['SUB-331', 'PUR-332', 1]], ['Parent', 'Part Number', 'Qty']),
      { dryRun: 'true' }
    );
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(false);
    expect(JSON.stringify(res.body.problems)).toContain('do not have write access to SUB-331');
  });

  /* A part the caller CAN write is still imported onto, or the fix broke the feature. */
  it('still writes onto a sub-assembly the caller may write', async () => {
    const target = await createPart({ createdById: engineer.id, partNumber: 'TOP-340' });
    const sub = await createPart({ createdById: engineer.id, partNumber: 'SUB-341' });
    await createPart({ createdById: engineer.id, partNumber: 'PUR-342' });

    const res = await importInto(
      target.revisionId,
      csv([
        [1, 'SUB-341', 1],
        [2, 'PUR-342', 4],
      ])
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await childrenOf(sub.revisionId)).toEqual(['PUR-342 x4']);
  });
});

describe('parents that cannot take children', () => {
  it('refuses when a sub-assembly own revision is released', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-800' });
    const sub = await createReleasedPart({ createdById: engineer.id, partNumber: 'SUB-801' });
    await createPart({ createdById: engineer.id, partNumber: 'PUR-802' });

    const res = await importInto(
      top.revisionId,
      csv([
        [1, 'SUB-801', 1],
        [2, 'PUR-802', 2],
      ])
    );
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body.problems)).toContain('SUB-801 rev A is RELEASED');
    // Nothing at all, including the level that WOULD have been legal.
    expect(await childrenOf(top.revisionId)).toEqual([]);
  });

  /* A released part may still be a leaf: nothing is written to it. */
  it('allows a released part as a component', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-810' });
    await createReleasedPart({ createdById: engineer.id, partNumber: 'PUR-811' });

    const res = await importInto(top.revisionId, csv([[1, 'PUR-811', 3]]));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await childrenOf(top.revisionId)).toEqual(['PUR-811 x3']);
  });

  it('refuses to import into a released target', async () => {
    const top = await createReleasedPart({ createdById: engineer.id, partNumber: 'ASM-820' });
    await createPart({ createdById: engineer.id, partNumber: 'PUR-821' });

    const res = await importInto(top.revisionId, csv([[1, 'PUR-821', 1]]));
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('RELEASED');
  });
});

describe('cycles', () => {
  it('refuses an edge that reverses structure already in the database', async () => {
    const outer = await createPart({ createdById: engineer.id, partNumber: 'ASM-700' });
    const inner = await createPart({ createdById: engineer.id, partNumber: 'SUB-701' });
    // Already: ASM-700 contains SUB-701.
    await prisma.bomLine.create({
      data: {
        parentRevisionId: outer.revisionId,
        childPartId: inner.id,
        findNumber: 10,
        quantity: 1,
      },
    });

    // Now the file asks for SUB-701 to contain ASM-700.
    const res = await importInto(inner.revisionId, csv([[1, 'ASM-700', 1]]));
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body.problems)).toContain('loop');
    expect(await childrenOf(inner.revisionId)).toEqual([]);
  });

  /*
   * The one a per-call cycle check would miss: neither edge exists yet, so each is legal
   * against the database and only the pair is a loop. Caught because the import checks every
   * edge against the ones it has already accepted.
   */
  it('refuses a loop the file closes within itself', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-710' });
    await createPart({ createdById: engineer.id, partNumber: 'SUB-711' });
    await createPart({ createdById: engineer.id, partNumber: 'SUB-712' });

    const res = await importInto(
      top.revisionId,
      csv(
        [
          ['SUB-711', 'SUB-712', 1],
          ['SUB-712', 'SUB-711', 1],
        ],
        ['Parent', 'Part Number', 'Qty']
      )
    );
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body.problems)).toContain('loop');
    expect(await prisma.bomLine.count()).toBe(0);
  });

  it('refuses a part placed inside itself', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-720' });
    const res = await importInto(top.revisionId, csv([[1, 'ASM-720', 1], [1, 'ASM-720', 1]]));
    expect(res.status).toBe(422);
  });
});

describe('adding to a bill of materials that is not empty', () => {
  it('refuses a duplicate child by default, naming it', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-600' });
    const child = await createPart({ createdById: engineer.id, partNumber: 'PUR-601' });
    await prisma.bomLine.create({
      data: { parentRevisionId: top.revisionId, childPartId: child.id, findNumber: 10, quantity: 1 },
    });

    const res = await importInto(top.revisionId, csv([[1, 'PUR-601', 5]]));
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body.problems)).toContain('already on this bill of materials');
    // The original line is untouched — not updated to 5.
    expect(await childrenOf(top.revisionId)).toEqual(['PUR-601 x1']);
  });

  /*
   * Replace is the destructive option, so the preview has to SAY what it removes. A dry run
   * that lists only what arrives invites the reader to approve six deletions they were never
   * shown, and `inFile` separates the line that is rebuilt from the one that is simply gone.
   */
  it('names what a replace would delete, before anything is deleted', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-660' });
    const kept = await createPart({ createdById: engineer.id, partNumber: 'PUR-661' });
    const lost = await createPart({ createdById: engineer.id, partNumber: 'PUR-662' });
    await prisma.bomLine.create({
      data: { parentRevisionId: top.revisionId, childPartId: kept.id, findNumber: 10, quantity: 1 },
    });
    await prisma.bomLine.create({
      data: { parentRevisionId: top.revisionId, childPartId: lost.id, findNumber: 20, quantity: 4 },
    });

    const res = await importInto(top.revisionId, csv([[1, 'PUR-661', 9]]), {
      dryRun: 'true',
      mode: 'REPLACE',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.removing).toHaveLength(2);
    // toMatchObject, not toEqual: `removing` also carries the alternates / optionConditions /
    // asBuiltLines counts, and this test is about which lines go and which the file rebuilds.
    expect(res.body.removing[0]).toMatchObject({ partNumber: 'PUR-661', quantity: 1, inFile: true });
    expect(res.body.removing[1]).toMatchObject({ partNumber: 'PUR-662', quantity: 4, inFile: false });
    // Still a dry run: both lines are exactly where they were.
    expect(await childrenOf(top.revisionId)).toEqual(['PUR-661 x1', 'PUR-662 x4']);
  });

  it('lists nothing as removed in add mode', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-670' });
    const child = await createPart({ createdById: engineer.id, partNumber: 'PUR-671' });
    await createPart({ createdById: engineer.id, partNumber: 'PUR-672' });
    await prisma.bomLine.create({
      data: { parentRevisionId: top.revisionId, childPartId: child.id, findNumber: 10, quantity: 1 },
    });

    const res = await importInto(top.revisionId, csv([[1, 'PUR-672', 2]]), { dryRun: 'true' });
    expect(res.body.removing).toEqual([]);
  });

  it('rebuilds the bill of materials in replace mode', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-610' });
    const old = await createPart({ createdById: engineer.id, partNumber: 'PUR-611' });
    await createPart({ createdById: engineer.id, partNumber: 'PUR-612' });
    await prisma.bomLine.create({
      data: { parentRevisionId: top.revisionId, childPartId: old.id, findNumber: 10, quantity: 1 },
    });

    const res = await importInto(top.revisionId, csv([[1, 'PUR-612', 7]]), { mode: 'REPLACE' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await childrenOf(top.revisionId)).toEqual(['PUR-612 x7']);
  });

  it('keeps an existing line when replace re-lists it', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-620' });
    const child = await createPart({ createdById: engineer.id, partNumber: 'PUR-621' });
    await prisma.bomLine.create({
      data: { parentRevisionId: top.revisionId, childPartId: child.id, findNumber: 10, quantity: 1 },
    });

    const res = await importInto(top.revisionId, csv([[1, 'PUR-621', 9]]), { mode: 'REPLACE' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    // The quantity from the file, on exactly one line.
    expect(await childrenOf(top.revisionId)).toEqual(['PUR-621 x9']);
  });

  it('continues the find numbers instead of colliding with them', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-630' });
    const first = await createPart({ createdById: engineer.id, partNumber: 'PUR-631' });
    await createPart({ createdById: engineer.id, partNumber: 'PUR-632' });
    await createPart({ createdById: engineer.id, partNumber: 'PUR-633' });
    await prisma.bomLine.create({
      data: { parentRevisionId: top.revisionId, childPartId: first.id, findNumber: 20, quantity: 1 },
    });

    const res = await importInto(
      top.revisionId,
      csv([
        [1, 'PUR-632', 1],
        [1, 'PUR-633', 1],
      ])
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const numbers = await prisma.bomLine.findMany({
      where: { parentRevisionId: top.revisionId },
      orderBy: { findNumber: 'asc' },
      select: { findNumber: true },
    });
    expect(numbers.map((n) => n.findNumber)).toEqual([20, 30, 40]);
  });

  /*
   * A find number the file supplies but that is taken is replaced, not refused. It orders a
   * printed BOM and carries nothing the structure depends on, so failing a whole import over
   * one would be the importer breaking on its least important column.
   */
  it('replaces a supplied find number that is already taken', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-640' });
    const first = await createPart({ createdById: engineer.id, partNumber: 'PUR-641' });
    await createPart({ createdById: engineer.id, partNumber: 'PUR-642' });
    await prisma.bomLine.create({
      data: { parentRevisionId: top.revisionId, childPartId: first.id, findNumber: 10, quantity: 1 },
    });

    const res = await importInto(
      top.revisionId,
      csv([[1, 'PUR-642', 1, 10]], ['Level', 'Part Number', 'Qty', 'Find No'])
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const lines = await prisma.bomLine.findMany({
      where: { parentRevisionId: top.revisionId },
      select: { findNumber: true },
      orderBy: { findNumber: 'asc' },
    });
    expect(lines.map((l) => l.findNumber)).toEqual([10, 20]);
  });
});

describe('what the pre-deploy review found', () => {
  /*
   * Five defects confirmed by independent review of this route before it shipped. Each one
   * is pinned here by the behaviour it broke, not by the line that was wrong.
   */

  /* E — the duplicate check covered the target only, so this hit the unique index as a 500. */
  it('reports a duplicate on a sub-assembly as a problem, not a database error', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'TOP-200' });
    const sub = await createPart({ createdById: engineer.id, partNumber: 'SUB-201' });
    const leaf = await createPart({ createdById: engineer.id, partNumber: 'PUR-202' });
    // PUR-202 is already on SUB-201's own BOM.
    await prisma.bomLine.create({
      data: { parentRevisionId: sub.revisionId, childPartId: leaf.id, findNumber: 10, quantity: 1 },
    });

    const res = await importInto(
      top.revisionId,
      csv([
        [1, 'SUB-201', 1],
        [2, 'PUR-202', 4],
      ])
    );
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body.problems)).toContain(
      "PUR-202 is already on SUB-201's bill of materials"
    );
    // The original quantity is untouched, and the top level got nothing either.
    expect(await childrenOf(sub.revisionId)).toEqual(['PUR-202 x1']);
    expect(await childrenOf(top.revisionId)).toEqual([]);
  });

  /* REPLACE clears the target only, so a sub-assembly duplicate is still a duplicate there. */
  it('still reports a sub-assembly duplicate in replace mode', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'TOP-210' });
    const sub = await createPart({ createdById: engineer.id, partNumber: 'SUB-211' });
    const leaf = await createPart({ createdById: engineer.id, partNumber: 'PUR-212' });
    await prisma.bomLine.create({
      data: { parentRevisionId: sub.revisionId, childPartId: leaf.id, findNumber: 10, quantity: 1 },
    });

    const res = await importInto(
      top.revisionId,
      csv([
        [1, 'SUB-211', 1],
        [2, 'PUR-212', 4],
      ]),
      { mode: 'REPLACE' }
    );
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body.problems)).toContain("already on SUB-211's bill of materials");
  });

  /*
   * D — the allocator was a high-water counter that could not see the numbers the FILE
   * supplies, so it re-issued one and the unique index aborted the whole import.
   */
  it('does not re-issue a find number the file supplied', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'TOP-220' });
    for (const n of ['PUR-221', 'PUR-222', 'PUR-223']) {
      await createPart({ createdById: engineer.id, partNumber: n });
    }

    // Row 1 is auto-allocated (10), row 2 asks for 20, row 3 is auto — which the old
    // counter also made 20.
    const res = await importInto(
      top.revisionId,
      csv(
        [
          [1, 'PUR-221', 1, ''],
          [1, 'PUR-222', 1, 20],
          [1, 'PUR-223', 1, ''],
        ],
        ['Level', 'Part Number', 'Qty', 'Find No']
      )
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const numbers = (
      await prisma.bomLine.findMany({
        where: { parentRevisionId: top.revisionId },
        select: { findNumber: true },
      })
    ).map((l) => l.findNumber);
    expect(new Set(numbers).size).toBe(3);
    expect(numbers).toContain(20);
  });

  /*
   * C — `removing` is built by revision id, so it returned children the caller has no grant
   * on. Rule X4: redact, never omit. The line is still counted and still shown as going
   * away; it is simply not named, or the preview is an existence oracle.
   */
  it('redacts a restricted child in the replace preview without dropping it', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'TOP-230' });
    const owner = await createAndLogin({ role: 'ENGINEER' });
    const secret = await createPart({ createdById: owner.id, partNumber: 'SECRET-231' });
    await prisma.partAcl.create({
      data: { partId: secret.id, userId: owner.id, grantedById: owner.id },
    });
    const open = await createPart({ createdById: engineer.id, partNumber: 'PUR-232' });
    await prisma.bomLine.create({
      data: { parentRevisionId: top.revisionId, childPartId: secret.id, findNumber: 10, quantity: 3 },
    });
    await prisma.bomLine.create({
      data: { parentRevisionId: top.revisionId, childPartId: open.id, findNumber: 20, quantity: 5 },
    });

    const res = await importInto(top.revisionId, csv([[1, 'PUR-232', 9]]), {
      dryRun: 'true',
      mode: 'REPLACE',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('SECRET-231');
    // Omitted would be worse than redacted: the count must still be honest.
    expect(res.body.removing).toHaveLength(2);
    expect(res.body.removing[0]).toMatchObject({ quantity: 3, inFile: false });
    expect(res.body.removing[1]).toMatchObject({ partNumber: 'PUR-232', quantity: 5, inFile: true });
  });

  /*
   * A — asserted against the SOURCE, because the thing that was wrong is unobservable from
   * a single-threaded test: the route took `pg_advisory_xact_lock(key)` while every other
   * BOM writer takes `pg_advisory_xact_lock(key, orgId)`. Those are different lock spaces,
   * so the import serialised against no one it needed to and against every other tenant it
   * did not. A concurrency test cannot see that; reading the two call sites can.
   */
  /*
   * B — asserted against the SOURCE, and this one is a deliberate retreat worth naming.
   *
   * The preview's cycle and duplicate checks run outside the transaction and before the
   * lock, so the commit re-checks both under the lock. A behavioural test cannot see that:
   * the window is between two reads inside ONE request, and a single-threaded suite has no
   * way to interleave a competing write into it. Neutering both re-check throws leaves all
   * forty tests in this file green — measured, not assumed.
   *
   * So this asserts the weakest true thing: the re-check is still there, and it still runs
   * on the transaction client rather than the ambient one. That would fail if someone
   * deleted it or "simplified" it back to the snapshot, which is the realistic way it goes
   * wrong. It is not evidence that the race is closed.
   */
  it('re-checks cycles and duplicates on the transaction, under the lock', async () => {
    const { readFile } = await import('node:fs/promises');
    const src = await readFile(path.join(__dirname, '../src/routes/bomImport.ts'), 'utf8');
    const write = src.slice(src.indexOf('// ---- the write ----'));

    // Read through `tx`, not `prisma` — the whole point is to see the committed present.
    expect(write).toMatch(/const freshEdges = await tx\.bomLine\.findMany/);
    expect(write).toMatch(/wouldCycle\(freshAdjacency/);
    expect(write).toMatch(/freshByRevision\.get\(parentRevisionId\)\?\.has\(childPartId\)/);
    // And after the lock, not before it.
    expect(write.indexOf('pg_advisory_xact_lock')).toBeLessThan(write.indexOf('const freshEdges'));
  });

  it('takes the same structure lock as every other BOM writer', async () => {
    const { readFile } = await import('node:fs/promises');
    const here = await readFile(path.join(__dirname, '../src/routes/bomImport.ts'), 'utf8');
    const hand = await readFile(path.join(__dirname, '../src/routes/bom.ts'), 'utf8');

    /*
     * The ONE-argument form in this edition, which is what routes/bom.ts uses. The two forms are
     * different lock spaces — one bigint key versus a pair of int4 keys — so a lock taken the
     * other way round would serialise imports against nothing but each other, and not against
     * the hand edits the lock exists for. The hosted edition keys the same lock by organisation
     * and asserts the opposite of this.
     */
    const lockCall = /pg_advisory_xact_lock\(hashtext\('turboplm-bom-structure'\)\)/;
    expect(lockCall.test(here)).toBe(true);
    expect(lockCall.test(hand)).toBe(true);
  });
});

describe('the size cap', () => {
  /*
   * The cap is enforced from the BYTES THAT WERE READ, not from `req.file.size`.
   *
   * This edition stores uploads on local disk, where multer's disk engine does set `size`, so
   * the two agree here and a cap written against either would pass this suite. Measuring the
   * buffer is still the right call: `size` is whatever the storage engine that handled the
   * upload chose to report, so it is a promise from outside this route, while the buffer is
   * the thing actually about to be parsed. A cap that guards the parser should measure what
   * the parser gets.
   *
   * The hosted edition has a second storage driver and learnt this the hard way, which is why
   * it is written here as a rule rather than as a workaround. Nothing in this edition reads
   * through a storage driver: `routes/bomImport.ts` reads the file off disk, as the test
   * below and CONTRACTS B2 both say.
   */
  it('rejects a file over the cap, measured from the bytes that were read', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'TOP-900' });
    const rows = [['Level', 'Part Number', 'Qty'].join(',')];
    // Comfortably over 2 MB of real CSV.
    for (let i = 0; i < 60_000; i += 1) rows.push(`1,PUR-${i}-PADDED-PART-NUMBER-${'x'.repeat(20)},1`);
    const big = Buffer.from(rows.join('\n'), 'utf8');
    expect(big.length).toBeGreaterThan(2 * 1024 * 1024);

    const res = await engineer
      .post(`/api/revisions/${top.revisionId}/bom-import`)
      .attach('file', big, 'huge.csv');
    expect(res.status).toBe(413);
    expect(res.body.error).toContain('2 MB');
  });

  it('takes the size cap from the buffer, not from a field an engine may not set', async () => {
    /*
     * This edition stores uploads on local disk, so reading the file is correct here. What is
     * asserted is the part that would go wrong if that ever changed: `file.size` is set by the
     * disk engine and left undefined by engines that stream elsewhere, and
     * `undefined > MAX_BOM_BYTES` is silently false — a cap that does not exist rather than one
     * that fails. A buffer's length is true either way, so the cap is taken from it.
     */
    const { readFile } = await import('node:fs/promises');
    const src = await readFile(path.join(__dirname, '../src/routes/bomImport.ts'), 'utf8');
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

    expect(code).toMatch(/buffer\.length > MAX_BOM_BYTES/);
    expect(code).not.toMatch(/file\.size/);
  });
});

describe('what a replace must not destroy', () => {
  /*
   * Confirmed blocker from pre-deploy review. `deleteMany` removes the BomLine row, and
   * BomLineOption and BomLineAlternate are both onDelete: Cascade — so approved alternate
   * manufacturer parts and the option conditions that make a BOM configurable went with it,
   * along with effectiveFrom/effectiveTo, which are columns on the row.
   *
   * What made it a blocker rather than a bug: the preview marked exactly those lines
   * `inFile: true`, which the modal renders as the REASSURING case. The user was told the
   * line would be rebuilt, and it was — stripped of everything the spreadsheet cannot say.
   *
   * The rule these tests pin: what the file STATES is the file's to change; what it cannot
   * state is not the file's to delete.
   */
  async function lineWithEverything(revisionId: number, childId: number, altId: number) {
    const group = await prisma.optionGroup.create({
      data: {
        partId: childId,
        code: `G${Date.now() % 100000}`,
        name: 'Voltage',
        values: { create: [{ code: 'V240', name: '240V' }] },
      },
      include: { values: true },
    });
    const line = await prisma.bomLine.create({
      data: {
        parentRevisionId: revisionId,
        childPartId: childId,
        findNumber: 10,
        quantity: 2,
        uom: 'm',
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: new Date('2026-12-31T00:00:00.000Z'),
        alternates: { create: [{ alternatePartId: altId, note: 'Second source, approved' }] },
        optionConditions: { create: [{ optionValueId: group.values[0].id }] },
      },
    });
    return { line, optionValueId: group.values[0].id };
  }

  it('carries alternates, option conditions and effectivity onto the rebuilt line', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'TOP-100' });
    const child = await createPart({ createdById: engineer.id, partNumber: 'RES-101' });
    const alt = await createPart({ createdById: engineer.id, partNumber: 'RES-102' });
    const { line: before, optionValueId } = await lineWithEverything(
      top.revisionId,
      child.id,
      alt.id
    );

    // The file states a new quantity and nothing else.
    const res = await importInto(top.revisionId, csv([[1, 'RES-101', 7]]), { mode: 'REPLACE' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);

    const after = await prisma.bomLine.findFirstOrThrow({
      where: { parentRevisionId: top.revisionId, childPartId: child.id },
      include: { alternates: true, optionConditions: true },
    });
    // It really is a NEW row — this is a rebuild, not an update.
    expect(after.id).not.toBe(before.id);
    // The file's quantity won.
    expect(Number(after.quantity)).toBe(7);
    // Everything the file cannot say survived.
    expect(after.alternates).toHaveLength(1);
    expect(after.alternates[0].alternatePartId).toBe(alt.id);
    expect(after.alternates[0].note).toBe('Second source, approved');
    expect(after.optionConditions).toHaveLength(1);
    expect(after.optionConditions[0].optionValueId).toBe(optionValueId);
    expect(after.effectiveFrom?.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(after.effectiveTo?.toISOString()).toBe('2026-12-31T00:00:00.000Z');
    // And the unit, which the file left blank, was not reset to the default.
    expect(after.uom).toBe('m');
  });

  it('lets the file override the unit it does state', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'TOP-110' });
    const child = await createPart({ createdById: engineer.id, partNumber: 'RES-111' });
    const alt = await createPart({ createdById: engineer.id, partNumber: 'RES-112' });
    await lineWithEverything(top.revisionId, child.id, alt.id);

    const res = await importInto(
      top.revisionId,
      csv([[1, 'RES-111', 3, 'ea']], ['Level', 'Part Number', 'Qty', 'UoM']),
      { mode: 'REPLACE' }
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const after = await prisma.bomLine.findFirstOrThrow({
      where: { parentRevisionId: top.revisionId, childPartId: child.id },
    });
    expect(after.uom).toBe('ea');
  });

  /* A line the file drops is genuinely gone — carrying it back would defeat REPLACE. */
  it('does not resurrect a line the file leaves out', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'TOP-120' });
    const dropped = await createPart({ createdById: engineer.id, partNumber: 'RES-121' });
    const alt = await createPart({ createdById: engineer.id, partNumber: 'RES-122' });
    const kept = await createPart({ createdById: engineer.id, partNumber: 'RES-123' });
    await lineWithEverything(top.revisionId, dropped.id, alt.id);

    const res = await importInto(top.revisionId, csv([[1, 'RES-123', 1]]), { mode: 'REPLACE' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await childrenOf(top.revisionId)).toEqual(['RES-123 x1']);
    expect(await prisma.bomLineAlternate.count()).toBe(0);
  });

  /* ADD never deletes, so nothing is carried and nothing is lost. */
  it('leaves an untouched line alone in add mode', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'TOP-130' });
    const child = await createPart({ createdById: engineer.id, partNumber: 'RES-131' });
    const alt = await createPart({ createdById: engineer.id, partNumber: 'RES-132' });
    await createPart({ createdById: engineer.id, partNumber: 'RES-133' });
    const { line: before } = await lineWithEverything(top.revisionId, child.id, alt.id);

    const res = await importInto(top.revisionId, csv([[1, 'RES-133', 1]]));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const after = await prisma.bomLine.findFirstOrThrow({
      where: { id: before.id },
      include: { alternates: true, optionConditions: true },
    });
    expect(after.alternates).toHaveLength(1);
    expect(after.optionConditions).toHaveLength(1);
  });

  /*
   * The preview has to say what a line is carrying, or `inFile: true` reads as "nothing to
   * worry about" for the row with two approved alternates on it.
   */
  it('reports what each removed line carries, before anything is removed', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'TOP-140' });
    const child = await createPart({ createdById: engineer.id, partNumber: 'RES-141' });
    const alt = await createPart({ createdById: engineer.id, partNumber: 'RES-142' });
    await lineWithEverything(top.revisionId, child.id, alt.id);

    const res = await importInto(top.revisionId, csv([[1, 'RES-141', 7]]), {
      dryRun: 'true',
      mode: 'REPLACE',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.removing).toHaveLength(1);
    expect(res.body.removing[0]).toMatchObject({
      partNumber: 'RES-141',
      inFile: true,
      alternates: 1,
      optionConditions: 1,
      asBuiltLines: 0,
    });
    // Still a dry run.
    const still = await prisma.bomLine.findFirstOrThrow({
      where: { parentRevisionId: top.revisionId },
      include: { alternates: true },
    });
    expect(still.alternates).toHaveLength(1);
  });
});

describe('the row a problem points at', () => {
  it('counts blank rows, so the number matches the spreadsheet', async () => {
    /*
     * The parser drops blank rows, and the route used to report the position in the array it
     * got back — so one blank row anywhere shifted every later problem up by one. Excel writes
     * a blank row when a range is saved as CSV and KiCad's BOM scripts emit them between
     * sections, so this was the ordinary case, not a corner. "Refuse, and say which row" is the
     * whole design, which makes the number the one thing that has to be right.
     */
    const top = await createPart({ createdById: engineer.id, partNumber: 'ROW-100' });
    const body = Buffer.from(
      ['Level,Part Number,Qty', '1,SUB-1,1', '', '1,BOLT-1,x'].join('\n'),
      'utf8'
    );

    const res = await importInto(top.revisionId, body, { dryRun: 'true' });

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(false);
    // Row 4 of the file. The bad row is the fourth line; row 3 is the blank separator.
    expect(res.body.problems).toContainEqual({ line: 4, message: '"x" is not a quantity.' });
  });
});

describe('what the dialog can show about rows that were dropped', () => {
  it('sends the not-fitted count on the REFUSAL, not only on success', async () => {
    /*
     * The plan worked the number out and the route dropped it one line before the response, so
     * the tag that displays it — which renders only when the field is present — stayed hidden in
     * the one case that needs it: a file refused because every row was dropped for fitment. The
     * user was told the file could not be imported and never which rows went, or why.
     */
    // Part-less DNP rows, which is what is still dropped: a row that names a part is imported
    // as an empty position instead, so it can no longer empty the file.
    const top = await createPart({ createdById: engineer.id, partNumber: 'NFC-100' });
    const body = Buffer.from(
      ['Reference,Part Number,Qty,DNP', 'R1-R4,,4,DNP', 'R5,,1,DNP'].join('\n'),
      'utf8'
    );

    const res = await importInto(top.revisionId, body, { dryRun: 'true', profile: 'KICAD' });

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(false);
    expect(res.body.notFittedSkipped).toBe(5);
    expect(res.body.problems).toEqual([
      {
        line: null,
        message:
          'Every row in this file is marked as not fitted and names no part, so there is ' +
          'nothing to import. A not-fitted row that names a part is imported as an empty ' +
          'position.',
      },
    ]);
  });
});

describe('a find number the column cannot hold', () => {
  it('names the row and the limit instead of failing the apply with a 500', async () => {
    /*
     * `findNumber` is an int4. A column of 3000000000 passed the old safe-integer check, the
     * preview said ok, and the apply came back 500 from a Prisma conversion error. It poisoned
     * the next row too: the allocator seeds from the highest number it has seen, so a row with
     * an EMPTY find-number cell was handed 3000000010.
     *
     * The file is refused, which is what any unreadable find number does — the alternative,
     * quietly substituting a different number, is what the preview exists to prevent.
     */
    const top = await createPart({ createdById: engineer.id, partNumber: 'INT4-100' });
    const body = csv(
      [
        [1, '3000000000', 'INT4-A', 1],
        [1, '', 'INT4-B', 1],
      ],
      ['Level', 'Item', 'Part Number', 'Qty']
    );

    const preview = await importInto(top.revisionId, body, {
      dryRun: 'true',
      createMissing: 'true',
    });
    expect(preview.status).toBe(200);
    expect(preview.body.ok).toBe(false);
    expect(JSON.stringify(preview.body.problems)).toContain('too large for a find number');

    // And the apply refuses in the same terms, rather than 500-ing.
    const applied = await importInto(top.revisionId, body, { createMissing: 'true' });
    expect(applied.status).toBe(422);
    expect(await prisma.bomLine.count({ where: { parentRevisionId: top.revisionId } })).toBe(0);
  });

  it('allocates around a stored number too large to add ten to', async () => {
    /*
     * The cap stops a FILE asking for one, but rows written before it existed are still there,
     * and the allocator wanted the next multiple of ten above the highest it found — which for
     * a number at the int4 ceiling is past the ceiling. The tidy multiples of ten are the right
     * thing to give up here.
     */
    const top = await createPart({ createdById: engineer.id, partNumber: 'INT4-200' });
    const child = await createPart({ createdById: engineer.id, partNumber: 'INT4-OLD' });
    await prisma.bomLine.create({
      data: {
        parentRevisionId: top.revisionId,
        childPartId: child.id,
        findNumber: 2147483647,
        quantity: 1,
      },
    });

    const res = await importInto(top.revisionId, csv([[1, 'INT4-NEW', 1]]), {
      createMissing: 'true',
    });

    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const added = await prisma.bomLine.findFirstOrThrow({
      where: { parentRevisionId: top.revisionId, childPart: { partNumber: 'INT4-NEW' } },
      select: { findNumber: true },
    });
    expect(added.findNumber).toBe(1);
  });
});

describe('what the 201 says was written', () => {
  it('reports the find numbers the database actually got', async () => {
    /*
     * The 201 was `{...preview, ok: true}`, and the preview's numbers were worked out before
     * the transaction. Run concurrently, several imports each asking for find number 10 all
     * came back saying 10 while the database held 10, 20, 30… The write is right; the reply
     * was stale.
     */
    const top = await createPart({ createdById: engineer.id, partNumber: 'RACE-TOP' });
    const names = ['RACE-A', 'RACE-B', 'RACE-C', 'RACE-D'];
    for (const partNumber of names) {
      await createPart({ createdById: engineer.id, partNumber });
    }

    const results = await Promise.all(
      names.map((partNumber) =>
        importInto(top.revisionId, csv([[1, 10, partNumber, 1]], ['Level', 'Item', 'Part Number', 'Qty']))
      )
    );
    for (const res of results) expect(res.status, JSON.stringify(res.body)).toBe(201);

    const reported = new Map<string, number>();
    results.forEach((res, index) => reported.set(names[index], res.body.lines[0].findNumber));

    const stored = await prisma.bomLine.findMany({
      where: { parentRevisionId: top.revisionId },
      select: { findNumber: true, childPart: { select: { partNumber: true } } },
    });
    for (const line of stored) {
      expect({
        part: line.childPart.partNumber,
        reported: reported.get(line.childPart.partNumber),
      }).toEqual({ part: line.childPart.partNumber, reported: line.findNumber });
    }
    // And they really were different numbers, so this is not passing by coincidence.
    expect(new Set(stored.map((l) => l.findNumber)).size).toBe(names.length);
  });
});

describe('a part number that exists but cannot be seen', () => {
  it('refuses the row in the preview rather than 409-ing the apply', async () => {
    /*
     * The existence query is ACL-filtered, so a part the org has but this user cannot read came
     * back absent; with createMissing the apply then hit the unique index and returned a bare
     * 409 after a preview that said ok. The message must NOT say the part exists — rule X4, and
     * the test above about a restricted part answering as an absent one.
     */
    const owner = await createAndLogin({ role: 'ENGINEER' });
    const secret = await createPart({ createdById: owner.id, partNumber: 'HID-900' });
    await prisma.partAcl.create({
      data: { partId: secret.id, userId: owner.id, grantedById: owner.id },
    });

    const top = await createPart({ createdById: engineer.id, partNumber: 'HID-TOP' });
    const res = await importInto(top.revisionId, csv([[1, 'HID-900', 1]]), {
      dryRun: 'true',
      createMissing: 'true',
    });

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(false);
    const text = JSON.stringify(res.body.problems);
    expect(text).toContain('HID-900 cannot be created');
    // Rule X4: nothing may confirm that the part number is taken.
    expect(text).not.toContain('already');
    expect(text).not.toContain('exists');
    expect(text).not.toContain('access');
  });
});

describe('a unit the file does not mention', () => {
  it('previews the unit a REPLACE will carry, not the blank the row has', async () => {
    /*
     * The write keeps the old unit where the file is silent, so a rebuild does not reset a
     * deliberate unit — but the preview showed the file's own null. A line held in kilograms,
     * re-imported from a file with no unit column, previewed as having no unit and then kept
     * kilograms: the preview named the one thing about the line that looked like it was
     * changing, and it was not.
     */
    const top = await createPart({ createdById: engineer.id, partNumber: 'UOM-TOP' });
    const child = await createPart({ createdById: engineer.id, partNumber: 'UOM-CHILD' });
    await prisma.bomLine.create({
      data: {
        parentRevisionId: top.revisionId,
        childPartId: child.id,
        findNumber: 10,
        quantity: 1,
        uom: 'kg',
      },
    });

    const body = csv([[1, 'UOM-CHILD', 4]]);
    const preview = await importInto(top.revisionId, body, {
      dryRun: 'true',
      mode: 'REPLACE',
    });
    expect(preview.status).toBe(200);
    expect(preview.body.lines[0].uom).toBe('kg');

    const applied = await importInto(top.revisionId, body, { mode: 'REPLACE' });
    expect(applied.status, JSON.stringify(applied.body)).toBe(201);
    expect(applied.body.lines[0].uom).toBe('kg');
    const after = await prisma.bomLine.findFirstOrThrow({
      where: { parentRevisionId: top.revisionId },
      select: { uom: true },
    });
    expect(after.uom).toBe('kg');
  });
});

describe('the find number the preview promises', () => {
  it('shows the number the line will really get, not the one the row asked for', async () => {
    /*
     * The preview reported the file's own value while the write replaced a value already taken
     * on that revision, so a row asking for 10 against a revision that already has a 10 was
     * previewed as 10 and written as 20 — a number quietly changed after the user approved it.
     * Both now go through `allocateFindNumber`.
     */
    const top = await createPart({ createdById: engineer.id, partNumber: 'FIND-100' });
    await createPart({ createdById: engineer.id, partNumber: 'FIND-SUB-1' });
    await createPart({ createdById: engineer.id, partNumber: 'FIND-SUB-2' });

    // A line already holding find number 10 on the target.
    await importInto(top.revisionId, csv([[1, 'FIND-SUB-1', 1]], ['Level', 'Part Number', 'Qty']));

    const preview = await importInto(
      top.revisionId,
      csv([[1, 10, 'FIND-SUB-2', 1]], ['Level', 'Item', 'Part Number', 'Qty']),
      { dryRun: 'true' }
    );
    expect(preview.status).toBe(200);
    const promised = preview.body.lines[0].findNumber;
    // Pinned, so this cannot pass by both sides happening to say 10: the row asks for 10, which
    // FIND-SUB-1 already holds, so the next free multiple of ten is what will be written.
    expect(promised).toBe(20);

    const applied = await importInto(
      top.revisionId,
      csv([[1, 10, 'FIND-SUB-2', 1]], ['Level', 'Item', 'Part Number', 'Qty'])
    );
    expect(applied.status).toBe(201);

    const written = await prisma.bomLine.findFirst({
      where: { parentRevisionId: top.revisionId, childPart: { partNumber: 'FIND-SUB-2' } },
      select: { findNumber: true },
    });
    expect(written?.findNumber).toBe(promised);
  });
});

describe('all or nothing', () => {
  /*
   * The property that makes this safe to point at a real workspace. A file with one bad row
   * among twenty good ones writes NOTHING — importing the good rows would leave a structure
   * that is neither the file nor what was there before, with nothing saying which.
   */
  it('writes nothing when one row of many is bad', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-500' });
    await createPart({ createdById: engineer.id, partNumber: 'PUR-501' });
    await createPart({ createdById: engineer.id, partNumber: 'PUR-502' });

    const res = await importInto(
      top.revisionId,
      csv([
        [1, 'PUR-501', 2],
        [1, 'PUR-502', 'as required'],
      ])
    );
    expect(res.status).toBe(422);
    expect(await childrenOf(top.revisionId)).toEqual([]);
    expect(await prisma.bomLine.count()).toBe(0);
  });

  it('creates no parts when a later row makes the import fail', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-510' });

    const res = await importInto(
      top.revisionId,
      csv([
        [1, 'NEW-511', 1],
        [1, 'NEW-512', 0],
      ]),
      { createMissing: 'true' }
    );
    expect(res.status).toBe(422);
    expect(await prisma.part.count({ where: { partNumber: { startsWith: 'NEW-51' } } })).toBe(0);
  });
});

describe('the boundaries', () => {
  it('refuses a viewer', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-400' });
    const viewer = await createAndLogin({ role: 'VIEWER' });
    const res = await importInto(top.revisionId, csv([[1, 'X', 1]]), {}, viewer);
    expect(res.status).toBe(403);
  });

  it('404s for a revision that does not exist', async () => {
    const res = await importInto(99999999, csv([[1, 'X', 1]]));
    expect(res.status).toBe(404);
  });

  it('requires a file', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-410' });
    const res = await engineer.post(`/api/revisions/${top.revisionId}/bom-import`, {});
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('file is required');
  });

  it('explains what to do with an xlsx instead of refusing it blankly', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-420' });
    const res = await engineer
      .post(`/api/revisions/${top.revisionId}/bom-import`)
      .attach('file', Buffer.from('PK\u0003\u0004 not really a workbook', 'utf8'), 'bom.xlsx');
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('save it as CSV');
  });

  it('refuses a file with no structure column', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-430' });
    await createPart({ createdById: engineer.id, partNumber: 'PUR-431' });
    const res = await importInto(
      top.revisionId,
      csv([['PUR-431', 1]], ['Part Number', 'Qty']),
      { dryRun: 'true' }
    );
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(false);
    expect(JSON.stringify(res.body.problems)).toContain('catalog import, not a BOM');
    // And it says what to do about it, because the commonest flat file is a schematic export.
    expect(JSON.stringify(res.body.problems)).toContain('KiCad or Altium');
  });
});

/*
 * The ECAD profile over the wire. The reading of the file is covered exhaustively by
 * bom-import-plan.test.ts; what is tested here is that the profile the dialog sends survives
 * multipart, reaches both the detector and the planner, and changes the result.
 */
describe('a schematic export', () => {
  it('imports a flat KiCad file, adding up an ungrouped export', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-440' });
    await createPart({ createdById: engineer.id, partNumber: 'RES-441' });
    const body = Buffer.from(
      ['Reference,Value,Part Number', 'R1,10k,RES-441', 'R2,10k,RES-441', 'R3,10k,RES-441'].join(
        '\n'
      )
    );
    const res = await importInto(top.revisionId, body, { profile: 'KICAD' });
    expect(res.status).toBe(201);
    expect(res.body.shape).toBe('FLAT');
    expect(res.body.profile).toBe('KICAD');
    expect(await childrenOf(top.revisionId)).toEqual(['RES-441 x3']);
  });

  it('refuses the same file without the profile, so FLAT is never reached by accident', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-441' });
    await createPart({ createdById: engineer.id, partNumber: 'RES-442' });
    const body = Buffer.from(['Reference,Value,Part Number', 'R1,10k,RES-442'].join('\n'));
    const res = await importInto(top.revisionId, body, { dryRun: 'true' });
    expect(res.body.ok).toBe(false);
    expect(JSON.stringify(res.body.problems)).toContain('catalog import, not a BOM');
  });

  it('reads an unknown profile as GENERIC rather than as a profile nobody wrote', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-442' });
    await createPart({ createdById: engineer.id, partNumber: 'RES-443' });
    const body = Buffer.from(['Reference,Value,Part Number', 'R1,10k,RES-443'].join('\n'));
    const res = await importInto(top.revisionId, body, { dryRun: 'true', profile: 'ORCAD' });
    expect(res.body.ok).toBe(false);
    expect(res.body.profile).toBeUndefined();
  });

  it('imports a DNP row as an empty position, reading Comment as the name not a note', async () => {
    const top = await createPart({ createdById: engineer.id, partNumber: 'ASM-443' });
    await createPart({ createdById: engineer.id, partNumber: 'RES-444' });
    await createPart({ createdById: engineer.id, partNumber: 'RES-445' });
    const body = Buffer.from(
      [
        'Designator,Comment,Quantity,Part Number,Fitted',
        'R1,10k,1,RES-444,Fitted',
        'R2,0R,1,RES-445,Not Fitted',
      ].join('\n')
    );
    const res = await importInto(top.revisionId, body, { dryRun: 'true', profile: 'ALTIUM' });
    expect(res.body.ok).toBe(true);
    // BOTH rows are planned now, the second as an empty position rather than dropped.
    expect(res.body.notFittedSkipped).toBe(0);
    expect(res.body.notFittedImported).toBe(1);
    expect(res.body.lines).toHaveLength(2);
    expect(res.body.lines.map((line: { fitted: boolean }) => line.fitted)).toEqual([true, false]);
    expect(res.body.lines[0].notes).toBeNull();
    expect(res.body.fieldMap.name).toBe('Comment');
  });
});
