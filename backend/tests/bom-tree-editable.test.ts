/**
 * Rule S6 — which lines of an indented BOM the caller may edit in place.
 *
 * The BOM tab lets a reader fix a quantity on a line that belongs to a sub-assembly, without
 * navigating to that sub-assembly's own page. The write side of that needed nothing new:
 * `PATCH /bom-lines/:id` has always taken a line id and re-checked the line's OWN parent
 * revision, so depth was never privileged. What was missing was a way for the screen to know,
 * BEFORE drawing a control, whether a given line would accept an edit — and getting that
 * wrong is not a cosmetic failure. An Edit button that answers 409 on nearly every
 * sub-assembly is worse than no button, because the reader learns the feature is broken; an
 * Edit button that answers 403 on somebody else's closed programme is worse still.
 *
 * So `bomEditable` is a promise, and these tests hold it to it: every node the flag calls
 * editable must actually accept a PATCH, and every node it refuses must actually refuse one.
 * Both halves are asserted against the real endpoint rather than against the flag's own
 * inputs, because the flag's whole value is that it agrees with the thing it predicts.
 *
 * The two reasons a line is not editable are deliberately separated in the assertions:
 *  - the owning revision is not IN_WORK (rule 1, the edit gate) → 409
 *  - the owning part is readable but not writable (rule X1/X3) → 403
 * A client can tell those apart from the payload — the first is visible in the lifecycle it
 * already shows, the second is not — which is the reason this flag exists at all.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { AclPermission, Lifecycle, PartCategory, Role } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db';
import { Client, createAndLogin } from './helpers/api';
import { addBomLine, createPart, createReleasedPart } from './helpers/factories';

interface TreeNode {
  line: { id: number; quantity: number };
  part: { id: number | null; partNumber: string };
  revision: { revision: string; lifecycle: string } | null;
  bomEditable: boolean;
  children: TreeNode[];
}

let engineer: Client;

const childOf = (nodes: TreeNode[], partNumber: string): TreeNode => {
  const found = nodes.find((n) => n.part.partNumber === partNumber);
  if (!found) {
    throw new Error(`no ${partNumber} among ${nodes.map((n) => n.part.partNumber).join(', ')}`);
  }
  return found;
};

/**
 * One top assembly over two sub-assemblies that differ only in lifecycle, each holding the
 * same screw.
 *
 *   TOP (In Work, the revision on screen)
 *     ├── SUB-WORK  rev A In Work   └── SCREW   ← this line should be editable in place
 *     └── SUB-DONE  rev A Released  └── SCREW   ← this one should not
 *
 * The screw is shared on purpose: the two deep lines are identical in every respect except
 * the assembly they sit on, so an implementation that looked at the CHILD's state instead of
 * the owner's would give both the same answer and fail here.
 */
async function twoSubAssemblies() {
  const createdById = engineer.id;
  const top = await createPart({ createdById, category: PartCategory.ASSEMBLY });
  const subWork = await createPart({
    createdById,
    partNumber: 'SUB-WORK',
    category: PartCategory.ASSEMBLY,
  });
  const subDone = await createReleasedPart({
    createdById,
    partNumber: 'SUB-DONE',
    category: PartCategory.ASSEMBLY,
  });
  const screw = await createReleasedPart({
    createdById,
    partNumber: 'SCREW-1',
    category: PartCategory.PURCHASED,
  });

  await addBomLine({ parentRevisionId: top.revisionId, childPartId: subWork.id, quantity: 1 });
  await addBomLine({ parentRevisionId: top.revisionId, childPartId: subDone.id, quantity: 1 });
  await addBomLine({ parentRevisionId: subWork.revisionId, childPartId: screw.id, quantity: 4 });
  await addBomLine({ parentRevisionId: subDone.revisionId, childPartId: screw.id, quantity: 4 });

  return { top, subWork, subDone, screw };
}

beforeEach(async () => {
  await resetDatabase();
  engineer = await createAndLogin({ role: Role.ENGINEER });
});

describe('rule S6 — bomEditable on the BOM tree', () => {
  it('follows the assembly a line sits on, not the child it points at', async () => {
    const { top } = await twoSubAssemblies();

    const res = await engineer.get(`/api/revisions/${top.revisionId}/bom/tree`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const tree = res.body as TreeNode[];

    const work = childOf(tree, 'SUB-WORK');
    const done = childOf(tree, 'SUB-DONE');
    expect(work.bomEditable).toBe(true);
    expect(done.bomEditable).toBe(false);

    // The same screw under both: a released CHILD is still an editable LINE when the assembly
    // holding it is In Work. The flag is about the parent, and this is where that shows.
    expect(childOf(work.children, 'SCREW-1').bomEditable).toBe(false);
    expect(childOf(done.children, 'SCREW-1').bomEditable).toBe(false);
  });

  it('predicts the PATCH: editable accepts the edit, not-editable answers 409', async () => {
    const { top } = await twoSubAssemblies();
    const tree = (await engineer.get(`/api/revisions/${top.revisionId}/bom/tree`))
      .body as TreeNode[];

    const underWork = childOf(childOf(tree, 'SUB-WORK').children, 'SCREW-1');
    const underDone = childOf(childOf(tree, 'SUB-DONE').children, 'SCREW-1');

    const allowed = await engineer.patch(`/api/bom-lines/${underWork.line.id}`, { quantity: 9 });
    expect(allowed.status, JSON.stringify(allowed.body)).toBe(200);
    expect(allowed.body.quantity).toBe(9);

    const refused = await engineer.patch(`/api/bom-lines/${underDone.line.id}`, { quantity: 9 });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toBe('Revision A is RELEASED and cannot be modified');

    // And the edit really landed on the sub-assembly's own BOM, which is the whole point.
    const refreshed = (await engineer.get(`/api/revisions/${top.revisionId}/bom/tree`))
      .body as TreeNode[];
    expect(childOf(childOf(refreshed, 'SUB-WORK').children, 'SCREW-1').line.quantity).toBe(9);
  });

  it('is false for an In Work assembly the caller may read but not write', async () => {
    const { top, subWork } = await twoSubAssemblies();
    const outsider = await createAndLogin({ role: Role.ENGINEER });

    /*
     * Rule X1 — the first grant closes the item. One row for the owner restricts SUB-WORK to
     * them; a second READ row lets the outsider see it without being able to change it. That
     * is the state the flag exists for: the lifecycle on screen says In Work, so a client
     * guessing from the payload alone would draw an Edit button that 403s.
     */
    await prisma.partAcl.create({
      data: {
        partId: subWork.id,
        userId: engineer.id,
        permission: AclPermission.WRITE,
        grantedById: engineer.id,
      },
    });
    await prisma.partAcl.create({
      data: {
        partId: subWork.id,
        userId: outsider.id,
        permission: AclPermission.READ,
        grantedById: engineer.id,
      },
    });

    const mine = (await engineer.get(`/api/revisions/${top.revisionId}/bom/tree`))
      .body as TreeNode[];
    expect(childOf(mine, 'SUB-WORK').bomEditable).toBe(true);

    const theirs = (await outsider.get(`/api/revisions/${top.revisionId}/bom/tree`))
      .body as TreeNode[];
    const seen = childOf(theirs, 'SUB-WORK');
    // Readable — it is named, and its subtree came back.
    expect(seen.revision?.lifecycle).toBe(Lifecycle.IN_WORK);
    expect(seen.children).toHaveLength(1);
    // But not editable, and the endpoint agrees.
    expect(seen.bomEditable).toBe(false);
    const refused = await outsider.patch(
      `/api/bom-lines/${childOf(seen.children, 'SCREW-1').line.id}`,
      { quantity: 3 }
    );
    expect(refused.status).toBe(403);
    expect(refused.body.error).toBe('You do not have write access to this part');
  });

  it('is false for a redacted child, whose subtree is withheld anyway (rule X4)', async () => {
    const { top, subWork } = await twoSubAssemblies();
    const outsider = await createAndLogin({ role: Role.ENGINEER });

    await prisma.partAcl.create({
      data: {
        partId: subWork.id,
        userId: engineer.id,
        permission: AclPermission.WRITE,
        grantedById: engineer.id,
      },
    });

    const theirs = (await outsider.get(`/api/revisions/${top.revisionId}/bom/tree`))
      .body as TreeNode[];
    const hidden = childOf(theirs, 'Restricted');
    expect(hidden.part.id).toBeNull();
    expect(hidden.children).toHaveLength(0);
    expect(hidden.revision).toBeNull();
    expect(hidden.bomEditable).toBe(false);
    // The line itself survives redaction with its quantity — the row is still a real line of
    // the viewed revision, and its position cells remain legitimately editable.
    expect(hidden.line.quantity).toBe(1);
  });

  it('describes each assembly on its own terms, even under a released top', async () => {
    const { top } = await twoSubAssemblies();
    /*
     * Releasing the top assembly changes nothing about a sub-assembly's own editability, and
     * the flag says so. Whether a RELEASED product's page is a place to offer editing at all
     * is a decision for the client — `BomTab` says no, and gates the whole Actions column on
     * the revision it is showing, so that a frozen BOM reads as frozen. Pinned here so the
     * split stays deliberate: the server reports capability, the screen decides policy.
     */
    await prisma.partRevision.update({
      where: { id: top.revisionId },
      data: { lifecycle: Lifecycle.RELEASED, releasedAt: new Date() },
    });

    const tree = (await engineer.get(`/api/revisions/${top.revisionId}/bom/tree`))
      .body as TreeNode[];
    expect(childOf(tree, 'SUB-WORK').bomEditable).toBe(true);
    expect(childOf(tree, 'SUB-DONE').bomEditable).toBe(false);
  });
});
