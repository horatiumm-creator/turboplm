/**
 * Pinning a BOM line to a child revision when the parent assembly is released (rule PN).
 *
 * The defect this closes is retroactive and silent. `BomLine` stored only `childPartId`, and
 * every read resolved the child to "latest RELEASED, else latest" at READ time — so
 * releasing rev C of a child in June changed what an assembly released in March said it
 * contained. The record of what was released was rewritten by later work, with nothing
 * logged, in a product whose entire pitch is change control.
 *
 * The column and the writer (`pinChildRevisions`) landed before the readers did, which is the
 * worst possible half: the pin was recorded and then ignored, so the database held the right
 * answer while every screen showed the wrong one. The decisive test here is
 * `stops following its children once released`: it reads the same assembly twice, with a
 * child release in between, and requires the two answers to match.
 *
 * Every read path that resolves a line's child goes through `resolveDisplayRevision` (PN2),
 * so the tests below walk the paths that differ in HOW they load the line rather than in how
 * they resolve it — the tree, the flat read, the explosion behind the summarized BOM (whose
 * `select` has to name `childRevisionId` explicitly), the cost roll-up and the compare.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { Lifecycle, Role } from '@prisma/client';
import { Client, createAndLogin } from './helpers/api';
import { pinChildRevisions } from '../src/lib/plm';
import { prisma } from './helpers/db';
import {
  addBomLine,
  addRevision,
  createPart,
  createReleasedPart,
  setLifecycle,
} from './helpers/factories';

let engineer: Client;

beforeEach(async () => {
  engineer = await createAndLogin({ role: Role.ENGINEER });
});

/** The child revision the BOM tree reports for the first line under a revision. */
async function reportedChildRevision(revisionId: number): Promise<string | null> {
  const res = await engineer.get(`/api/revisions/${revisionId}/bom/tree`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body[0]?.revision?.revision ?? null;
}

/**
 * The STEP response body as text. Superagent has no parser for `application/step`, so it
 * buffers the body instead of decoding it — the same helper `tests/ap242.test.ts` uses.
 */
function stepText(res: { text?: string; body: unknown }): string {
  if (typeof res.text === 'string' && res.text.length > 0) return res.text;
  return Buffer.isBuffer(res.body) ? res.body.toString('utf8') : String(res.body);
}

/** The real path: IN_WORK -> submit -> IN_REVIEW -> approve -> RELEASED. */
async function release(revisionId: number) {
  const submitted = await engineer.post(`/api/revisions/${revisionId}/transition`, {
    action: 'submit',
  });
  expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
  const res = await engineer.post(`/api/revisions/${revisionId}/transition`, { action: 'approve' });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res;
}

describe('pinning at release', () => {
  /*
   * The whole point, in one test.
   */
  it('stops following its children once released', async () => {
    const child = await createReleasedPart({ createdById: engineer.id });
    const parent = await createPart({ createdById: engineer.id });
    await addBomLine({ parentRevisionId: parent.revisionId, childPartId: child.id, quantity: 1 });

    // Before release the BOM follows the child — correct for a draft.
    expect(await reportedChildRevision(parent.revisionId)).toBe('A');

    await release(parent.revisionId);
    expect(await reportedChildRevision(parent.revisionId)).toBe('A');

    // The child moves on, and is released.
    const revB = await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.RELEASED,
    });
    expect(revB.revision).toBe('B');

    // The released assembly still says what it said. This is the assertion that used to fail.
    expect(await reportedChildRevision(parent.revisionId)).toBe('A');
  });

  it('writes the pin into the line at release, and not before', async () => {
    const child = await createReleasedPart({ createdById: engineer.id });
    const parent = await createPart({ createdById: engineer.id });
    const line = await addBomLine({
      parentRevisionId: parent.revisionId,
      childPartId: child.id,
      quantity: 1,
    });

    const before = await prisma.bomLine.findUniqueOrThrow({ where: { id: line.id } });
    expect(before.childRevisionId).toBeNull();

    await release(parent.revisionId);
    const after = await prisma.bomLine.findUniqueOrThrow({ where: { id: line.id } });
    expect(after.childRevisionId).toBe(child.revisionId);
  });

  /*
   * A draft must keep following its children: that is how an engineer sees the effect of a
   * child's change before committing to it. The pins must not break it.
   */
  it('leaves an unreleased parent following its children', async () => {
    const child = await createReleasedPart({ createdById: engineer.id });
    const parent = await createPart({ createdById: engineer.id });
    const line = await addBomLine({
      parentRevisionId: parent.revisionId,
      childPartId: child.id,
      quantity: 1,
    });

    await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.RELEASED,
    });

    expect(await reportedChildRevision(parent.revisionId)).toBe('B');
    // Nothing was pinned, so the answer above came from the rules and not from a stale pin.
    expect(
      (await prisma.bomLine.findUniqueOrThrow({ where: { id: line.id } })).childRevisionId
    ).toBeNull();
  });

  /*
   * The sub-decision: a pinned revision that is later obsoleted stays pinned and is shown
   * as what it is. Re-resolving would rewrite what the assembly contained, which is the
   * behaviour being removed — an obsolete child is a fact about the assembly, not a reason
   * to pretend it contained something else.
   */
  it('keeps the pin when the pinned child revision is later obsoleted', async () => {
    const child = await createReleasedPart({ createdById: engineer.id });
    const parent = await createPart({ createdById: engineer.id });
    await addBomLine({ parentRevisionId: parent.revisionId, childPartId: child.id, quantity: 1 });
    await release(parent.revisionId);

    await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.RELEASED,
    });
    await setLifecycle(child.revisionId, Lifecycle.OBSOLETE);

    const res = await engineer.get(`/api/revisions/${parent.revisionId}/bom/tree`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body[0].revision.revision).toBe('A');
    expect(res.body[0].revision.lifecycle).toBe(Lifecycle.OBSOLETE);
  });

  it('pins every line, not just the first', async () => {
    const a = await createReleasedPart({ createdById: engineer.id });
    const b = await createReleasedPart({ createdById: engineer.id });
    const parent = await createPart({ createdById: engineer.id });
    await addBomLine({ parentRevisionId: parent.revisionId, childPartId: a.id, quantity: 1 });
    await addBomLine({ parentRevisionId: parent.revisionId, childPartId: b.id, quantity: 2 });

    await release(parent.revisionId);
    const lines = await prisma.bomLine.findMany({ where: { parentRevisionId: parent.revisionId } });
    expect(lines).toHaveLength(2);
    expect(lines.every((l) => l.childRevisionId !== null)).toBe(true);
  });

  /*
   * A revision created by revising a released parent starts unpinned: it is a NEW draft and
   * must follow its children until it is itself released. If revise copied the pins across,
   * the new revision would be frozen before anyone had worked on it.
   */
  it('starts a new revision unpinned so it can follow its children again', async () => {
    const child = await createReleasedPart({ createdById: engineer.id });
    const parent = await createPart({ createdById: engineer.id });
    await addBomLine({ parentRevisionId: parent.revisionId, childPartId: child.id, quantity: 1 });
    await release(parent.revisionId);

    const revised = await engineer.post(`/api/parts/${parent.id}/revisions`, {});
    expect(revised.status, JSON.stringify(revised.body)).toBe(201);

    const lines = await prisma.bomLine.findMany({
      where: { parentRevisionId: revised.body.id as number },
    });
    expect(lines).toHaveLength(1);
    expect(lines[0].childRevisionId).toBeNull();

    await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.RELEASED,
    });
    // The new draft follows the child; the released revision A does not.
    expect(await reportedChildRevision(revised.body.id as number)).toBe('B');
    expect(await reportedChildRevision(parent.revisionId)).toBe('A');
  });

  /*
   * Idempotence, tested directly on the helper because no route can currently call it twice
   * — the state machine releases a revision once. That makes this a DEFENCE rather than a
   * reachable path, and an untested defence is only a hope: a second run that re-pointed an
   * already-pinned line would be the same silent history rewrite this feature removes,
   * arriving through a future caller nobody has written yet.
   */
  it('never re-points a line that is already pinned', async () => {
    const child = await createReleasedPart({ createdById: engineer.id });
    const parent = await createPart({ createdById: engineer.id });
    const line = await addBomLine({
      parentRevisionId: parent.revisionId,
      childPartId: child.id,
      quantity: 1,
    });
    await release(parent.revisionId);

    const pinnedTo = (await prisma.bomLine.findUniqueOrThrow({ where: { id: line.id } }))
      .childRevisionId;
    expect(pinnedTo).toBe(child.revisionId);

    // The child moves on and is released — exactly the state that would tempt a re-pin.
    await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.RELEASED,
    });

    const changed = await prisma.$transaction((tx) => pinChildRevisions(tx, parent.revisionId));
    expect(changed).toBe(0);
    expect(
      (await prisma.bomLine.findUniqueOrThrow({ where: { id: line.id } })).childRevisionId
    ).toBe(pinnedTo);
  });

  /*
   * The flat read, which loads a page of lines rather than walking a tree. It is the same
   * chokepoint, reached through a different query, and it is what the BOM table on the
   * revision page is built from.
   */
  it('is honoured by the flat BOM read, not just the tree', async () => {
    const child = await createReleasedPart({ createdById: engineer.id });
    const parent = await createPart({ createdById: engineer.id });
    await addBomLine({ parentRevisionId: parent.revisionId, childPartId: child.id, quantity: 1 });
    await release(parent.revisionId);

    await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.RELEASED,
    });

    const res = await engineer.get(`/api/revisions/${parent.revisionId}/bom`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].resolvedRevision.revision).toBe('A');
    expect(res.body[0].resolvedRevision.id).toBe(child.revisionId);
  });

  /*
   * The explosion, which is the path whose `select` had to name `childRevisionId` by hand —
   * an `include` carries every scalar, a `select` carries only what it lists, so this is the
   * one call site where forgetting the pin is invisible in the diff.
   *
   * The observable consequence is which child revision's STRUCTURE is exploded: rev A of the
   * child is empty, rev B contains a grandchild. A buy list for a released assembly must not
   * acquire a part because somebody revised a sub-assembly afterwards.
   */
  it('is honoured by the explosion behind the summarized BOM', async () => {
    const grandchild = await createReleasedPart({ createdById: engineer.id });
    const child = await createReleasedPart({ createdById: engineer.id });
    const parent = await createPart({ createdById: engineer.id });
    await addBomLine({ parentRevisionId: parent.revisionId, childPartId: child.id, quantity: 2 });
    await release(parent.revisionId);

    // Rev B of the child gains a grandchild, three per child.
    const revB = await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.RELEASED,
    });
    await addBomLine({ parentRevisionId: revB.id, childPartId: grandchild.id, quantity: 3 });

    const res = await engineer.get(`/api/revisions/${parent.revisionId}/bom/summarized`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    // Pinned to rev A, which has no children at all: the child, and nothing under it.
    expect(res.body.rows.map((r: { part: { partNumber: string } }) => r.part.partNumber)).toEqual([
      child.partNumber,
    ]);
    expect(res.body.rows[0].quantityPerAssembly).toBe(2);

    /*
     * And the structure that was excluded really exists — exploding rev B of the child itself
     * finds the grandchild. Without this the test above would also pass against an explosion
     * that had simply failed to walk anything.
     */
    const childRevB = await engineer.get(`/api/revisions/${revB.id}/bom/summarized`);
    expect(childRevB.status, JSON.stringify(childRevB.body)).toBe(200);
    expect(
      childRevB.body.rows.map((r: { part: { partNumber: string } }) => r.part.partNumber)
    ).toEqual([grandchild.partNumber]);
  });

  /*
   * Costing must agree with the screen. The cost node carries no revision label, so the
   * observable consequence is again which child revision's STRUCTURE gets costed: rev A of
   * the child is empty, rev B contains a 100-unit part. A pinned parent must cost rev A —
   * no children, and no cost from them — however many revisions the child gains afterwards.
   *
   * An exporter or a buy list that quietly priced a different revision than the BOM shows is
   * the failure the STEP export's own comment calls "the worst kind of wrong".
   */
  it('is honoured by the cost roll-up', async () => {
    const grandchild = await createReleasedPart({ createdById: engineer.id, unitCost: 100 });
    const child = await createReleasedPart({ createdById: engineer.id, unitCost: 10 });
    const parent = await createPart({ createdById: engineer.id });
    await addBomLine({ parentRevisionId: parent.revisionId, childPartId: child.id, quantity: 2 });
    await release(parent.revisionId);

    const revB = await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.RELEASED,
    });
    await addBomLine({ parentRevisionId: revB.id, childPartId: grandchild.id, quantity: 1 });

    const res = await engineer.get(`/api/revisions/${parent.revisionId}/cost-rollup`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    // Pinned to rev A, which has no children at all.
    expect(res.body.nodes[0].children).toHaveLength(0);
    // 2 x 10, with nothing from the grandchild rev B introduced.
    expect(res.body.nodes[0].extendedCost).toBe(20);
    expect(res.body.totalCost).toBe(20);
  });

  /*
   * The compare, which resolves BOTH sides and is the one path where a pinned line and an
   * unpinned line are read in the same request. A released revision A and the draft B that
   * followed it contain the same part at the same quantity, and the compare must say the
   * child REVISION changed — that difference IS the change the engineer is reviewing, and
   * before the pins were consumed both sides resolved to rev B and it showed as UNCHANGED.
   */
  it('reports a pinned side and a following side as a revision change', async () => {
    const child = await createReleasedPart({ createdById: engineer.id });
    const parent = await createPart({ createdById: engineer.id });
    await addBomLine({ parentRevisionId: parent.revisionId, childPartId: child.id, quantity: 1 });
    await release(parent.revisionId);

    const revised = await engineer.post(`/api/parts/${parent.id}/revisions`, {});
    expect(revised.status, JSON.stringify(revised.body)).toBe(201);
    await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.RELEASED,
    });

    const res = await engineer.get(
      `/api/bom-compare?left=${parent.revisionId}&right=${revised.body.id as number}`
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.nodes).toHaveLength(1);
    expect(res.body.nodes[0].status).toBe('CHANGED');
    expect(res.body.nodes[0].changedFields).toEqual(['revision']);
    expect(res.body.nodes[0].left.revision.revision).toBe('A');
    expect(res.body.nodes[0].right.revision.revision).toBe('B');
    expect(res.body.summary.changed).toBe(1);
  });

  /*
   * The baseline snapshot, which is the one read path that WRITES what it resolved: the
   * child revision is persisted as a `revisionLabel` STRING on `BaselineLine`. A snapshot
   * taken through an unpinned read does not merely display the wrong revision, it freezes
   * the wrong revision into a row that nothing ever re-resolves — a baseline is the record
   * an audit is run against, and it would be a fabricated one.
   */
  it('is honoured by the baseline snapshot', async () => {
    const child = await createReleasedPart({ createdById: engineer.id });
    const parent = await createPart({ createdById: engineer.id });
    await addBomLine({ parentRevisionId: parent.revisionId, childPartId: child.id, quantity: 1 });
    await release(parent.revisionId);

    await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.RELEASED,
    });

    const created = await engineer.post('/api/baselines', {
      partRevisionId: parent.revisionId,
      name: 'Pinned baseline',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.nodes).toHaveLength(1);
    expect(created.body.nodes[0].revisionLabel).toBe('A');

    // Re-read it, because the label is now a stored string rather than a resolution: this
    // is the assertion that the wrong answer was never written down in the first place.
    const reread = await engineer.get(`/api/baselines/${created.body.id as number}`);
    expect(reread.status, JSON.stringify(reread.body)).toBe(200);
    expect(reread.body.nodes[0].revisionLabel).toBe('A');
  });

  /*
   * The 150% BOM resolution. A variant configuration of a RELEASED assembly is what gets
   * quoted and built, so it must name the same child revision the release did; an
   * unconditional line is included whatever is selected, which is why an empty selection
   * is enough to exercise it.
   */
  it('is honoured by the variant resolution', async () => {
    const child = await createReleasedPart({ createdById: engineer.id });
    const parent = await createPart({ createdById: engineer.id });
    await addBomLine({ parentRevisionId: parent.revisionId, childPartId: child.id, quantity: 1 });
    await release(parent.revisionId);

    await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.RELEASED,
    });

    const res = await engineer.post(`/api/revisions/${parent.revisionId}/resolve-variant`, {
      selections: [],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.included).toHaveLength(1);
    expect(res.body.included[0].revision.revision).toBe('A');
    expect(res.body.included[0].revision.id).toBe(child.revisionId);
  });

  /*
   * The AP242 export, whose own comment calls a revision that disagrees with the screen
   * "the worst kind of wrong" — and it is the worst kind here because the file leaves the
   * system. A supplier who imports it has no way to discover that the assembly they were
   * sent is not the assembly that was released.
   *
   * `tests/ap242.test.ts` already covers the UNPINNED rule (a later IN_WORK revision must
   * not win). This covers the pin, which is the opposite case: a later RELEASED revision
   * must not win either, once the parent is frozen.
   */
  it('is honoured by the STEP export', async () => {
    const grandchild = await createReleasedPart({
      createdById: engineer.id,
      partNumber: 'PIN-GRAND',
    });
    const child = await createReleasedPart({ createdById: engineer.id, partNumber: 'PIN-CHILD' });
    const parent = await createPart({ createdById: engineer.id, partNumber: 'PIN-TOP' });
    await addBomLine({ parentRevisionId: parent.revisionId, childPartId: child.id, quantity: 1 });
    await release(parent.revisionId);

    const revB = await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.RELEASED,
    });
    await addBomLine({ parentRevisionId: revB.id, childPartId: grandchild.id, quantity: 1 });

    const res = await engineer.get(`/api/revisions/${parent.revisionId}/export/step`);
    expect(res.status).toBe(200);
    const text = stepText(res);

    expect(text).toContain("'PIN-CHILD'");
    // Both the root and the pinned child are rev A, and NOTHING in the file is rev B.
    expect(text).not.toContain("PRODUCT_DEFINITION_FORMATION('B'");
    // Rev A of the child has no structure, so rev B's grandchild never enters the file.
    expect(text).not.toContain("'PIN-GRAND'");
  });

  /*
   * The ADDED / one-sided half of the compare, which is a SEPARATE pair of call sites from
   * the aligned one above: a node present on only one side is resolved by its own branch,
   * and its whole subtree is then walked by `buildOneSided`. Neither is reached by a
   * compare where both sides carry the same part, so the test above leaves them unproven.
   *
   * Two levels deep on purpose. The top of the added subtree exercises the ADDED branch;
   * the leaf under it exercises `buildOneSided`, which is the only place a pin is read for
   * a node whose parent was itself resolved from a pin.
   */
  it('honours pins inside an added subtree, at every level of it', async () => {
    const leaf = await createReleasedPart({ createdById: engineer.id });
    // Released through the API, so this revision gets a REAL pin on its own line.
    const sub = await createPart({ createdById: engineer.id });
    await addBomLine({ parentRevisionId: sub.revisionId, childPartId: leaf.id, quantity: 1 });
    await release(sub.revisionId);

    const top = await createPart({ createdById: engineer.id });
    await addBomLine({ parentRevisionId: top.revisionId, childPartId: sub.id, quantity: 1 });
    await release(top.revisionId);

    // An empty released revision to compare against, so every node of `top` is ADDED.
    const empty = await createPart({ createdById: engineer.id });
    await release(empty.revisionId);

    // Both levels of the child structure move on and are released.
    await addRevision({
      partId: leaf.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.RELEASED,
    });
    await addRevision({
      partId: sub.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.RELEASED,
    });

    const res = await engineer.get(
      `/api/bom-compare?left=${empty.revisionId}&right=${top.revisionId}`
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.nodes).toHaveLength(1);

    const added = res.body.nodes[0];
    expect(added.status).toBe('ADDED');
    expect(added.part.partNumber).toBe(sub.partNumber);
    expect(added.left).toBeNull();
    // The ADDED branch: pinned to the sub-assembly's rev A, not the rev B released after.
    expect(added.right.revision.revision).toBe('A');
    expect(added.right.revision.id).toBe(sub.revisionId);

    // buildOneSided: the leaf under it is pinned too, and is reached through the pinned
    // parent's revision rather than the latest one.
    expect(added.children).toHaveLength(1);
    expect(added.children[0].part.partNumber).toBe(leaf.partNumber);
    expect(added.children[0].status).toBe('ADDED');
    expect(added.children[0].right.revision.revision).toBe('A');
    expect(added.children[0].right.revision.id).toBe(leaf.revisionId);

    expect(res.body.summary.added).toBe(2);
  });

  /*
   * Two RELEASED revisions of the same assembly, pinned to DIFFERENT child revisions.
   *
   * The compare resolves its two aligned sides at two separate call sites, and the test
   * above only ever gives the right-hand one a draft — a null pin. So that site's pin
   * argument was never actually read by a test: it would pass just as well if the right
   * side ignored pins entirely. Here BOTH sides are pinned, and a third child revision
   * exists that neither of them may show: a side that ignored its pin would say 'C'.
   *
   * This is also the real reviewing workflow. "What changed between the release we shipped
   * and the release we are shipping now" has to answer with the two things that were
   * released, not with today's latest parts.
   */
  it('resolves two pinned sides to their own pins, not to the latest child', async () => {
    const child = await createReleasedPart({ createdById: engineer.id });
    const parent = await createPart({ createdById: engineer.id });
    await addBomLine({ parentRevisionId: parent.revisionId, childPartId: child.id, quantity: 1 });
    await release(parent.revisionId);

    const childB = await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.RELEASED,
    });

    // Revise the parent — the new draft is unpinned, so it picks up the child's rev B —
    // and release it, which pins it there.
    const revised = await engineer.post(`/api/parts/${parent.id}/revisions`, {});
    expect(revised.status, JSON.stringify(revised.body)).toBe(201);
    const parentB = revised.body.id as number;
    await release(parentB);

    // A third child revision, which neither released parent may report.
    const childC = await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'C',
      lifecycle: Lifecycle.RELEASED,
    });
    expect(childC.revision).toBe('C');

    const res = await engineer.get(`/api/bom-compare?left=${parent.revisionId}&right=${parentB}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.nodes).toHaveLength(1);
    const node = res.body.nodes[0];
    expect(node.status).toBe('CHANGED');
    expect(node.changedFields).toEqual(['revision']);
    expect(node.left.revision.id).toBe(child.revisionId);
    expect(node.left.revision.revision).toBe('A');
    expect(node.right.revision.id).toBe(childB.id);
    expect(node.right.revision.revision).toBe('B');
  });
});
