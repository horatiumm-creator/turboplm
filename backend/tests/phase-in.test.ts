/**
 * Phase-in — a release that takes effect later (rule RM2).
 *
 * `effectiveFrom` means the revision is released — approved, signed, frozen, final — and the
 * shop floor keeps building the previous one until the date arrives. That is what phasing a
 * change in IS, and it is why it is a column rather than a sentence in `changeNote`: a note
 * cannot be asked "which revision do I build today".
 *
 * The file is in two halves, deliberately.
 *
 * The UNIT half drives `resolveDisplayRevision` directly with an explicit `now`, because the
 * five ordered rules are a decision table and the boundary (`effectiveFrom <= now`) has to be
 * asserted at an exact instant rather than at "about when the test ran". The asymmetry between
 * rules 3 and 4 is the whole feature and it cannot be seen from one case: a future-dated
 * release with an earlier effective one behind it is NOT shown, and the same future-dated
 * release with nothing behind it IS. One of those tested alone passes against an
 * implementation that gets the other backwards.
 *
 * The INTEGRATION half then asserts the feature where a user meets it — through a real BOM
 * read. `resolveDisplayRevision` is the single chokepoint every call site goes through (PN2),
 * so a revision payload that reports the right `effectiveFrom` proves the column was written
 * and nothing about what the shop floor is told to build.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { Lifecycle, PartRevision, Role } from '@prisma/client';
import { resolveDisplayRevision } from '../src/lib/plm';
import { Client, createAndLogin } from './helpers/api';
import { prisma } from './helpers/db';
import { addBomLine, addRevision, createPart, createReleasedPart } from './helpers/factories';

// ---------------------------------------------------------------------------
// resolveDisplayRevision — the five ordered rules, at a fixed instant
// ---------------------------------------------------------------------------

/** Exactly what the function requires, and nothing it does not read. */
type Candidate = Pick<PartRevision, 'id' | 'lifecycle' | 'effectiveFrom'>;

/** A fixed `now`, so "is this in force yet" is a decision and not a race with the clock. */
const NOW = new Date('2026-06-01T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const offsetDays = (n: number) => new Date(NOW.getTime() + n * DAY);

function rev(id: number, lifecycle: Lifecycle, effectiveFrom: Date | null = null): Candidate {
  return { id, lifecycle, effectiveFrom };
}

describe('resolveDisplayRevision — rule 1, nothing to resolve', () => {
  it('returns null for an empty list', () => {
    expect(resolveDisplayRevision([], undefined, NOW)).toBeNull();
  });
});

describe('resolveDisplayRevision — rule 2, a pin wins outright', () => {
  it('returns the pinned revision even though a newer one is released and effective', () => {
    const a = rev(1, Lifecycle.RELEASED);
    const b = rev(2, Lifecycle.RELEASED, offsetDays(-10));
    // A released assembly contains what it contained: a newer revision of a child is a
    // different assembly, not a correction to this one.
    expect(resolveDisplayRevision([a, b], a.id, NOW)).toBe(a);
  });

  it('returns the pinned revision even when it is NOT YET EFFECTIVE', () => {
    /*
     * The asymmetry's one exception, and the reason rule 2 sits above rules 3 and 4: a pin
     * names one specific revision deliberately (PN2), and a date cannot overrule a decision
     * that was already made about this line. A phase-in date is not allowed to talk a pin out
     * of what it recorded.
     */
    const current = rev(1, Lifecycle.RELEASED);
    const future = rev(2, Lifecycle.RELEASED, offsetDays(30));
    expect(resolveDisplayRevision([current, future], future.id, NOW)).toBe(future);
  });

  it('returns null when the pin names a revision that is not in the list', () => {
    // Deliberately not a silent fallback: the caller loaded a subset, and showing a different
    // revision than the one released is the exact defect pinning was added to fix. A null is
    // visible; a wrong revision is not.
    const a = rev(1, Lifecycle.RELEASED);
    expect(resolveDisplayRevision([a], 999, NOW)).toBeNull();
  });

  it('falls through to the rules when the pin is null or undefined', () => {
    // Every line of an unreleased parent carries `childRevisionId: null`, and that is the
    // argument every caller hands in — so null must mean "not pinned" and never "no answer".
    const a = rev(1, Lifecycle.RELEASED);
    const b = rev(2, Lifecycle.RELEASED);
    expect(resolveDisplayRevision([a, b], null, NOW)).toBe(b);
    expect(resolveDisplayRevision([a, b], undefined, NOW)).toBe(b);
  });
});

describe('resolveDisplayRevision — rule 3, released and effective, greatest id', () => {
  it('ignores a greater id that is not released', () => {
    const released = rev(1, Lifecycle.RELEASED);
    const draft = rev(2, Lifecycle.IN_WORK);
    expect(resolveDisplayRevision([released, draft], undefined, NOW)).toBe(released);
  });

  it('treats a null effectiveFrom as in force from the moment of release', () => {
    // Which is every revision created before the column existed, so this is the behaviour
    // the whole installed base relies on.
    const a = rev(1, Lifecycle.RELEASED, offsetDays(-30));
    const b = rev(2, Lifecycle.RELEASED, null);
    expect(resolveDisplayRevision([a, b], undefined, NOW)).toBe(b);
  });

  it('counts effectiveFrom EXACTLY EQUAL to now as effective', () => {
    /*
     * `<=`, not `<`. A cut-in date is the day the change comes in, so the instant it names is
     * inside the new revision and not in the last moment of the old one. Off by one here is a
     * whole day of the shop floor building the wrong revision, and it is invisible in any test
     * that does not pin `now` to the boundary itself.
     */
    const current = rev(1, Lifecycle.RELEASED);
    const cutIn = rev(2, Lifecycle.RELEASED, new Date(NOW.getTime()));
    expect(resolveDisplayRevision([current, cutIn], undefined, NOW)).toBe(cutIn);

    // One millisecond earlier it is still the previous revision's day.
    const justBefore = new Date(NOW.getTime() - 1);
    expect(resolveDisplayRevision([current, cutIn], undefined, justBefore)).toBe(current);
  });

  it('picks the greatest id among the effective ones, not the greatest effective date', () => {
    const older = rev(1, Lifecycle.RELEASED, offsetDays(-1));
    // Backdated after the fact, which RM2 allows: its DATE is the earliest and its id is the
    // newest, so a rule written around dates instead of ids would answer with `older`.
    const backdated = rev(2, Lifecycle.RELEASED, offsetDays(-90));
    expect(resolveDisplayRevision([older, backdated], undefined, NOW)).toBe(backdated);
  });
});

describe('resolveDisplayRevision — rules 3 and 4 are asymmetric', () => {
  it('does NOT show a future-dated release while an earlier effective one stands behind it', () => {
    /*
     * The point of the feature. The drawing on the bench does not change the day somebody
     * approves next quarter's change: the previous revision stays the answer until the date
     * arrives.
     */
    const current = rev(1, Lifecycle.RELEASED, offsetDays(-60));
    const nextQuarter = rev(2, Lifecycle.RELEASED, offsetDays(90));
    expect(resolveDisplayRevision([current, nextQuarter], undefined, NOW)).toBe(current);

    // And it takes over on its own once the clock passes the date — no second write anywhere.
    expect(resolveDisplayRevision([current, nextQuarter], undefined, offsetDays(91))).toBe(
      nextQuarter
    );
  });

  it('DOES show a future-dated release with nothing effective behind it', () => {
    /*
     * The alternative is rule 5 with a RELEASED revision sitting in the list — a part that
     * reads as having no revision at all, or as having only a draft. "Not in force yet" is a
     * state this product can describe; "this part has no revision" is a lie.
     */
    const draft = rev(1, Lifecycle.IN_WORK);
    const future = rev(2, Lifecycle.RELEASED, offsetDays(30));
    expect(resolveDisplayRevision([draft, future], undefined, NOW)).toBe(future);
  });

  it('picks the greatest id among released-but-not-yet-effective revisions', () => {
    const firstFuture = rev(1, Lifecycle.RELEASED, offsetDays(10));
    const secondFuture = rev(2, Lifecycle.RELEASED, offsetDays(40));
    expect(resolveDisplayRevision([firstFuture, secondFuture], undefined, NOW)).toBe(secondFuture);
  });
});

describe('resolveDisplayRevision — rule 5, anything beats nothing', () => {
  it('returns the greatest id of all revisions when none is released', () => {
    const a = rev(1, Lifecycle.IN_WORK);
    const b = rev(2, Lifecycle.IN_REVIEW);
    expect(resolveDisplayRevision([a, b], undefined, NOW)).toBe(b);
  });

  it('does not treat an OBSOLETE revision as a released candidate', () => {
    // OBSOLETE is not RELEASED, so rules 3 and 4 skip it and rule 5 is what answers — with
    // the greatest id, which here is the obsolete one. The point is that it got there through
    // the last fallback rather than by passing as a release.
    const released = rev(1, Lifecycle.RELEASED);
    const retired = rev(2, Lifecycle.OBSOLETE);
    expect(resolveDisplayRevision([released, retired], undefined, NOW)).toBe(released);
  });
});

// ---------------------------------------------------------------------------
// Through the API: what the shop floor is told to build
// ---------------------------------------------------------------------------

let engineer: Client;

beforeEach(async () => {
  engineer = await createAndLogin({ role: Role.ENGINEER });
});

/** Real dates, relative to the actual clock, for the HTTP half. */
const inDays = (n: number) => new Date(Date.now() + n * DAY);

/** The real release path: IN_WORK -> submit -> IN_REVIEW -> approve -> RELEASED. */
async function release(revisionId: number, body: Record<string, unknown> = {}) {
  const submitted = await engineer.post(`/api/revisions/${revisionId}/transition`, {
    action: 'submit',
  });
  expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
  const approved = await engineer.post(`/api/revisions/${revisionId}/transition`, {
    action: 'approve',
    ...body,
  });
  return approved;
}

/** The child revision an assembly's BOM tree reports for its first line. */
async function reportedChildRevision(revisionId: number): Promise<string | null> {
  const res = await engineer.get(`/api/revisions/${revisionId}/bom/tree`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body[0]?.revision?.revision ?? null;
}

/**
 * A child part with revision A released and in force, consumed by a draft assembly.
 *
 * The assembly is deliberately left IN_WORK: its line is unpinned, so it follows its child
 * (PN1) and the only thing deciding what it reports is `resolveDisplayRevision`. A released
 * parent would answer from its pin and would prove nothing about phase-in.
 */
async function childUnderDraftAssembly(prefix: string) {
  const child = await createReleasedPart({
    createdById: engineer.id,
    partNumber: `${prefix}-CHILD`,
  });
  const assembly = await createPart({ createdById: engineer.id, partNumber: `${prefix}-ASM` });
  const line = await addBomLine({
    parentRevisionId: assembly.revisionId,
    childPartId: child.id,
  });
  expect(await reportedChildRevision(assembly.revisionId)).toBe('A');
  return { child, assembly, line };
}

describe('approving with an effective date', () => {
  it('releases the revision while the BOM keeps reporting the PREVIOUS one', async () => {
    const { child, assembly } = await childUnderDraftAssembly('PI-FUTURE');
    const revB = await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
    });
    const cutIn = inDays(30);

    const approved = await release(revB.id, { effectiveFrom: cutIn.toISOString() });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.lifecycle).toBe(Lifecycle.RELEASED);
    expect(approved.body.effectiveFrom).toBe(cutIn.toISOString());

    /*
     * THE FEATURE, and the assertion that cannot be made from the revision payload: rev B is
     * released, frozen and final, and the shop floor is still told to build rev A. Phase-in
     * that only reached the column would be a date nobody acts on.
     */
    expect(await reportedChildRevision(assembly.revisionId)).toBe('A');
  });

  it('accepts a PAST date and puts the release in force immediately', async () => {
    // Backdating a release is a legitimate record-keeping act — the release happened on paper
    // last Tuesday — and refusing it would only push people into recording today's date and
    // no record that it is wrong.
    const { child, assembly } = await childUnderDraftAssembly('PI-PAST');
    const revB = await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
    });
    const lastWeek = inDays(-7);

    const approved = await release(revB.id, { effectiveFrom: lastWeek.toISOString() });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.effectiveFrom).toBe(lastWeek.toISOString());

    expect(await reportedChildRevision(assembly.revisionId)).toBe('B');
  });

  it('is in force immediately when no date is given at all', async () => {
    // Null means "in force as soon as it is released", which is what every revision created
    // before the column meant and still means.
    const { child, assembly } = await childUnderDraftAssembly('PI-NONE');
    const revB = await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
    });

    const approved = await release(revB.id);
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.effectiveFrom).toBeNull();

    expect(await reportedChildRevision(assembly.revisionId)).toBe('B');
  });

  it('refuses a date it cannot parse, and releases nothing', async () => {
    const part = await createPart({ createdById: engineer.id, partNumber: 'PI-BADDATE' });

    const res = await release(part.revisionId, { effectiveFrom: 'next Tuesday' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('effectiveFrom is not a valid date');
    /*
     * The body is parsed ahead of the state gates and the write, so an unparseable date does
     * not release the revision with a null one. A release that silently lost its cut-in date
     * is in force the moment it commits, which is precisely the change the caller was trying
     * to hold back.
     */
    const after = await prisma.partRevision.findUniqueOrThrow({ where: { id: part.revisionId } });
    expect(after.lifecycle).toBe(Lifecycle.IN_REVIEW);
    expect(after.releasedAt).toBeNull();
    expect(after.effectiveFrom).toBeNull();
  });

  it('refuses an effectiveFrom that is not a string', async () => {
    const part = await createPart({ createdById: engineer.id, partNumber: 'PI-NUMDATE' });

    const res = await release(part.revisionId, { effectiveFrom: 20270101 });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('effectiveFrom must be an ISO date or null');
  });
});

describe('PATCH /revisions/:id/effective-from', () => {
  it('moves the date, and the BOM follows the new one', async () => {
    const { child, assembly } = await childUnderDraftAssembly('PI-MOVE');
    const revB = await addRevision({ partId: child.id, createdById: engineer.id, revision: 'B' });
    await release(revB.id, { effectiveFrom: inDays(30).toISOString() });
    expect(await reportedChildRevision(assembly.revisionId)).toBe('A');

    // Plans slip, and pulling a cut-in forward is the ordinary reason this route exists: the
    // alternatives would be a recall or a whole new revision for a change nobody made.
    const pulledIn = inDays(-1);
    const res = await engineer.patch(`/api/revisions/${revB.id}/effective-from`, {
      effectiveFrom: pulledIn.toISOString(),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.effectiveFrom).toBe(pulledIn.toISOString());
    expect(res.body.lifecycle).toBe(Lifecycle.RELEASED);

    // Resolutions computed from now on follow the new date. That is the entire point.
    expect(await reportedChildRevision(assembly.revisionId)).toBe('B');
  });

  it('clears the date with null, putting the release in force at once', async () => {
    const { child, assembly } = await childUnderDraftAssembly('PI-CLEAR');
    const revB = await addRevision({ partId: child.id, createdById: engineer.id, revision: 'B' });
    await release(revB.id, { effectiveFrom: inDays(45).toISOString() });
    expect(await reportedChildRevision(assembly.revisionId)).toBe('A');

    const res = await engineer.patch(`/api/revisions/${revB.id}/effective-from`, {
      effectiveFrom: null,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.effectiveFrom).toBeNull();

    expect(await reportedChildRevision(assembly.revisionId)).toBe('B');
  });

  it('refuses a revision that is not RELEASED, quoting the lifecycle it found', async () => {
    /*
     * The gate here is the OPPOSITE of the edit gate on PATCH /revisions/:id: an effective
     * date is the one thing about a release that is a plan rather than content, so it may be
     * moved on a released revision and means nothing on a draft. A draft has no release to
     * take effect.
     */
    const part = await createPart({ createdById: engineer.id, partNumber: 'PI-INWORK' });

    const res = await engineer.patch(`/api/revisions/${part.revisionId}/effective-from`, {
      effectiveFrom: inDays(10).toISOString(),
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('Revision A is IN_WORK');
    expect(res.body.error).toContain('only to a released revision');

    const after = await prisma.partRevision.findUniqueOrThrow({ where: { id: part.revisionId } });
    expect(after.effectiveFrom).toBeNull();
  });

  it('requires the field, rather than treating an absent one as a clear', async () => {
    // Absent and null are different requests: one is a mistake, the other deliberately takes
    // a cut-in date away. Silently clearing on a malformed body would put a withheld release
    // into force.
    const child = await createReleasedPart({ createdById: engineer.id, partNumber: 'PI-REQ' });
    await prisma.partRevision.update({
      where: { id: child.revisionId },
      data: { effectiveFrom: inDays(20) },
    });

    const res = await engineer.patch(`/api/revisions/${child.revisionId}/effective-from`, {});
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('effectiveFrom is required (an ISO date, or null to clear it)');

    const after = await prisma.partRevision.findUniqueOrThrow({ where: { id: child.revisionId } });
    expect(after.effectiveFrom).not.toBeNull();
  });

  it('refuses a VIEWER and writes nothing', async () => {
    const viewer = await createAndLogin({ role: Role.VIEWER });
    const child = await createReleasedPart({ createdById: engineer.id, partNumber: 'PI-VIEWER' });

    const res = await viewer.patch(`/api/revisions/${child.revisionId}/effective-from`, {
      effectiveFrom: inDays(10).toISOString(),
    });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('Viewers have read-only access');

    const after = await prisma.partRevision.findUniqueOrThrow({ where: { id: child.revisionId } });
    expect(after.effectiveFrom).toBeNull();
  });
});

describe('a date is not allowed to rewrite what was already released (PN3)', () => {
  it('leaves a pin written at release pointing exactly where it pointed', async () => {
    const child = await createReleasedPart({ createdById: engineer.id, partNumber: 'PI-PIN-CHILD' });
    const assembly = await createPart({ createdById: engineer.id, partNumber: 'PI-PIN-ASM' });
    const line = await addBomLine({
      parentRevisionId: assembly.revisionId,
      childPartId: child.id,
    });
    expect((await release(assembly.revisionId)).status).toBe(200);

    const pinned = await prisma.bomLine.findUniqueOrThrow({ where: { id: line.id } });
    expect(pinned.childRevisionId).toBe(child.revisionId);

    // The child's cut-in date is moved into the future AFTER the assembly was released
    // against it — the mis-typed-date correction this route exists for.
    const moved = await engineer.patch(`/api/revisions/${child.revisionId}/effective-from`, {
      effectiveFrom: inDays(60).toISOString(),
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);

    /*
     * A pin records what an assembly CONTAINED, and moving a date did not change that. If the
     * pin followed the date, the released assembly would report a child revision it was never
     * released with — and here it would report none at all, because the only released revision
     * of the child is now the one that is not in force yet.
     */
    const after = await prisma.bomLine.findUniqueOrThrow({ where: { id: line.id } });
    expect(after.childRevisionId).toBe(pinned.childRevisionId);
    expect(await reportedChildRevision(assembly.revisionId)).toBe('A');
  });

  it('pins the revision in force at the moment of release, not a later-dated one', async () => {
    /*
     * The other direction: a child release that has not phased in yet is not what gets frozen
     * into a parent. The parent is released with the child the shop floor is actually
     * building, which is the one its drawings were checked against.
     */
    const child = await createReleasedPart({ createdById: engineer.id, partNumber: 'PI-FRZ-CHILD' });
    const assembly = await createPart({ createdById: engineer.id, partNumber: 'PI-FRZ-ASM' });
    const line = await addBomLine({
      parentRevisionId: assembly.revisionId,
      childPartId: child.id,
    });
    const revB = await addRevision({ partId: child.id, createdById: engineer.id, revision: 'B' });
    await release(revB.id, { effectiveFrom: inDays(30).toISOString() });

    expect((await release(assembly.revisionId)).status).toBe(200);

    const pinned = await prisma.bomLine.findUniqueOrThrow({ where: { id: line.id } });
    expect(pinned.childRevisionId).toBe(child.revisionId);
    expect(await reportedChildRevision(assembly.revisionId)).toBe('A');
  });
});
