/**
 * A BOM position that exists and is deliberately empty.
 *
 * `BomLine.fitted` is false for a footprint stuffed only on another variant, a jumper fitted at
 * test and removed, a connector the enclosure is drilled for but the base model does not carry.
 * The line is part of the structure — find number, designators, child part, shown on the BOM —
 * and nothing is bought, costed, declared or shipped against it.
 *
 * The whole value of the flag is in the roll-ups HONOURING it, so that is what these tests are
 * about. A `fitted` column that every reader ignored would be worse than no column: the BOM
 * would say the position is empty while the cost, the purchase and the compliance answer all
 * said otherwise, and only the BOM would be right.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { Client, createAndLogin } from './helpers/api';
import { addBomLine, createReleasedPart } from './helpers/factories';

let engineer: Client;

beforeEach(async () => {
  engineer = await createAndLogin({ role: 'ENGINEER' });
});

describe('an empty position and the cost roll-up', () => {
  it('costs it as zero rather than as an unknown', async () => {
    /*
     * The distinction this whole flag turns on. A part with no price nulls every total above
     * it, which is right — a number that looks authoritative and is missing an input is the
     * worst answer. An EMPTY POSITION is not missing an input: it costs nothing, and that is a
     * known figure. Treating it as a gap would put a permanent "cost unknown" on every assembly
     * above a DNP resistor and the figure a buyer needs would never resolve.
     */
    const top = await createReleasedPart({ createdById: engineer.id });
    const fitted = await createReleasedPart({
      createdById: engineer.id,
      category: 'PURCHASED',
      unitCost: 2,
    });
    const empty = await createReleasedPart({
      createdById: engineer.id,
      category: 'PURCHASED',
      unitCost: 100,
    });
    await addBomLine({ parentRevisionId: top.revisionId, childPartId: fitted.id, quantity: 3 });
    await addBomLine({
      parentRevisionId: top.revisionId,
      childPartId: empty.id,
      quantity: 1,
      fitted: false,
    });

    const res = await engineer.get(`/api/revisions/${top.revisionId}/cost-rollup`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);

    // 3 x 2, and nothing for the empty position — not 106.
    expect(res.body.totalCost).toBe(6);
    // The decisive assertion: a priced part at an empty position is NOT a missing cost.
    expect(res.body.missingCosts).toEqual([]);

    const emptyNode = res.body.nodes.find(
      (node: { part: { partNumber: string } }) => node.part.partNumber === empty.partNumber
    );
    expect(emptyNode.extendedCost).toBe(0);
    expect(emptyNode.missing).toBe(false);
    expect(emptyNode.fitted).toBe(false);
  });

  it('does not price what is inside an uninstalled sub-assembly', async () => {
    // Nothing inside a module that is not installed is installed either. Pricing the subtree
    // while zeroing the line it hangs from is the expensive direction, and the one nothing
    // downstream would question.
    const top = await createReleasedPart({ createdById: engineer.id });
    const module = await createReleasedPart({ createdById: engineer.id, category: 'ASSEMBLY' });
    const inner = await createReleasedPart({
      createdById: engineer.id,
      category: 'PURCHASED',
      unitCost: 50,
    });
    await addBomLine({ parentRevisionId: module.revisionId, childPartId: inner.id, quantity: 2 });
    await addBomLine({
      parentRevisionId: top.revisionId,
      childPartId: module.id,
      quantity: 1,
      fitted: false,
    });

    const res = await engineer.get(`/api/revisions/${top.revisionId}/cost-rollup`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.totalCost).toBe(0);
    expect(res.body.nodes[0].children).toEqual([]);
    expect(res.body.missingCosts).toEqual([]);
  });
});

describe('an empty position and the quantity roll-ups', () => {
  it('asks for none of it, and says that it did so', async () => {
    const top = await createReleasedPart({ createdById: engineer.id });
    const empty = await createReleasedPart({ createdById: engineer.id, category: 'PURCHASED' });
    await addBomLine({
      parentRevisionId: top.revisionId,
      childPartId: empty.id,
      quantity: 4,
      refDesignators: 'R7',
      fitted: false,
    });

    const res = await engineer.get(`/api/revisions/${top.revisionId}/bom/summarized`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(
      res.body.rows.map((row: { part: { partNumber: string } }) => row.part.partNumber)
    ).not.toContain(empty.partNumber);
    /*
     * Absent from the totals AND said out loud. A part that simply vanished would make the
     * sheet read as complete, which is the failure the explode walk's own notes exist against.
     */
    expect(res.body.notes.join(' ')).toContain(empty.partNumber);
    expect(res.body.notes.join(' ')).toContain('not fitted');
  });

  it('keeps the real total for a part fitted somewhere and empty somewhere else', async () => {
    /*
     * The case that makes the exclusion a per-PART decision rather than a per-line one. A screw
     * used twenty times and left out of one position is still a screw the product contains; if
     * presence in the skip list won, it would be reported as not fitted and ordered as none.
     */
    const top = await createReleasedPart({ createdById: engineer.id, category: 'ASSEMBLY' });
    const sub = await createReleasedPart({ createdById: engineer.id, category: 'ASSEMBLY' });
    const screw = await createReleasedPart({ createdById: engineer.id, category: 'PURCHASED' });
    await addBomLine({ parentRevisionId: top.revisionId, childPartId: sub.id, quantity: 1 });
    await addBomLine({ parentRevisionId: sub.revisionId, childPartId: screw.id, quantity: 20 });
    await addBomLine({
      parentRevisionId: top.revisionId,
      childPartId: screw.id,
      quantity: 1,
      fitted: false,
    });

    const res = await engineer.get(`/api/revisions/${top.revisionId}/bom/summarized`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const row = res.body.rows.find(
      (entry: { part: { partNumber: string } }) => entry.part.partNumber === screw.partNumber
    );
    // 20 from the fitted path, and nothing added or taken away by the empty one.
    expect(row.quantityPerAssembly).toBe(20);
    expect(res.body.notes.join(' ')).not.toContain('not fitted');
  });

  it('leaves it out of material requirements', async () => {
    const top = await createReleasedPart({ createdById: engineer.id });
    const empty = await createReleasedPart({
      createdById: engineer.id,
      category: 'RAW_MATERIAL',
      uom: 'm',
    });
    await addBomLine({
      parentRevisionId: top.revisionId,
      childPartId: empty.id,
      quantity: 10,
      uom: 'm',
      fitted: false,
    });

    const res = await engineer.get(`/api/revisions/${top.revisionId}/material-requirements`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    // Absent from the materials AND from the unspecified list: a position with nothing in it
    // is not a part whose material somebody forgot to declare.
    expect(JSON.stringify(res.body.materials)).not.toContain(empty.partNumber);
    expect(JSON.stringify(res.body.unspecified)).not.toContain(empty.partNumber);
    expect(res.body.notes.join(' ')).toContain('not fitted');
  });
});

describe('an empty position and the exports', () => {
  it('keeps the row in the ERP bill of materials and marks it', async () => {
    /*
     * Kept rather than dropped, for the reason the redaction rule in that file gives: the ERP
     * needs the structure to add up, and a row removed from an export is a structure that
     * disagrees with the screen it came from. The column is what stops MRP demanding the part.
     */
    const top = await createReleasedPart({ createdById: engineer.id });
    const empty = await createReleasedPart({ createdById: engineer.id, category: 'PURCHASED' });
    await addBomLine({
      parentRevisionId: top.revisionId,
      childPartId: empty.id,
      quantity: 1,
      fitted: false,
    });

    const res = await engineer.get(`/api/erp/bom/${top.revisionId}.csv`);
    expect(res.status).toBe(200);
    const [header, ...rows] = res.text.trim().split('\n');
    expect(header).toContain('Fitted');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain(empty.partNumber);
    expect(rows[0]).toContain('false');
  });

  it('writes no geometry for it in the STEP assembly, and says why', async () => {
    // A STEP file is geometry: every usage occurrence in it asserts a part is physically there.
    const top = await createReleasedPart({ createdById: engineer.id, category: 'ASSEMBLY' });
    const empty = await createReleasedPart({ createdById: engineer.id, category: 'MECHANICAL' });
    // A POSITIVE CONTROL beside it, so the assertion below cannot pass just because the export
    // wrote nothing at all.
    const stuffed = await createReleasedPart({ createdById: engineer.id, category: 'MECHANICAL' });
    await addBomLine({
      parentRevisionId: top.revisionId,
      childPartId: empty.id,
      quantity: 1,
      fitted: false,
    });
    await addBomLine({ parentRevisionId: top.revisionId, childPartId: stuffed.id, quantity: 1 });

    const res = await engineer.get(`/api/revisions/${top.revisionId}/export/step`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    /*
     * No PRODUCT for it, which is what "no geometry" means in a STEP file: a PRODUCT is the
     * thing a usage occurrence hangs off. Asserted on the entity rather than on the part number
     * anywhere in the text, because the omission NOTE names the part too — deliberately, so
     * that whoever opens the file can see what was left out.
     */
    expect(res.text).not.toContain(`PRODUCT('${empty.partNumber}'`);
    expect(res.text).toContain(`PRODUCT('${stuffed.partNumber}'`);
    expect(res.text.toLowerCase()).toContain('not fitted');
  });
});

describe('an empty position on the bill of materials itself', () => {
  it('is shown, with its designators, because that is where the position lives', async () => {
    /*
     * The counterweight to every exclusion above. The roll-ups leave these positions out; the
     * BOM must not, or the one place that could tell somebody which footprint is empty would be
     * the one place that does not say.
     */
    const top = await createReleasedPart({ createdById: engineer.id });
    const empty = await createReleasedPart({ createdById: engineer.id, category: 'PURCHASED' });
    await addBomLine({
      parentRevisionId: top.revisionId,
      childPartId: empty.id,
      quantity: 1,
      refDesignators: 'R7, R8',
      fitted: false,
    });

    const res = await engineer.get(`/api/revisions/${top.revisionId}/bom`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].fitted).toBe(false);
    expect(res.body[0].refDesignators).toBe('R7, R8');
  });

  it('defaults to fitted, so every line written before the column meant what it meant', async () => {
    const top = await createReleasedPart({ createdById: engineer.id });
    const child = await createReleasedPart({ createdById: engineer.id, category: 'PURCHASED' });
    await addBomLine({ parentRevisionId: top.revisionId, childPartId: child.id, quantity: 1 });

    const res = await engineer.get(`/api/revisions/${top.revisionId}/bom`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body[0].fitted).toBe(true);
  });
});
