/**
 * Recall — taking back a release that should not have happened (rule RM4).
 *
 * The lifecycle had no way back. A release pressed on the wrong row, or with the wrong BOM,
 * could only be followed by a new *revision*: the mistake stayed the released revision of
 * record forever, and the part's history claimed two deliberate releases where there was one
 * and an accident.
 *
 * Two properties carry the feature, and they are the assertions this file is written around:
 *
 *  1. WHAT IT CLEARS. `releasedAt`, `releasedById` and `effectiveFrom` all go to null, and so
 *     do the revision's OWN BomLine pins — the one place in the system where a pin is taken
 *     back, and a deliberate exception to rule PN3. A recall that leaves any of those behind
 *     produces an IN_WORK revision that claims a release date, a releaser, a cut-in date and a
 *     frozen structure: precisely the unreadable state RM1 and PN1 exist to prevent.
 *  2. ONE REFUSAL THAT NAMES EVERYTHING. A revision frozen into a released assembly has
 *     usually been built and baselined as well, so all five blockers are evaluated together
 *     and reported in a single 409. Refusing one reason at a time would turn clearing a recall
 *     into a guessing game played one request at a time against production data, with the bad
 *     release left standing in the meantime.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { BuildKind, BuildStatus, EcnStatus, Lifecycle, Role } from '@prisma/client';
import { REDACTED } from '../src/lib/acl';
import { WEBHOOK_EVENTS } from '../src/lib/webhooks';
import { flushAuditWrites } from '../src/middleware/audit';
import { Client, createAndLogin } from './helpers/api';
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

function part(options: Partial<Parameters<typeof createPart>[0]> = {}) {
  return createPart({ createdById: engineer.id, ...options });
}

/**
 * The real release path: IN_WORK -> submit -> IN_REVIEW -> approve -> RELEASED.
 *
 * Deliberately not the factory's pre-released revision. A factory revision carries
 * `releasedAt` and nothing else — no `releasedById`, no pins — so "the recall cleared it"
 * would be true of a field nothing had ever written, and the test would pass against a recall
 * that clears nothing at all.
 */
async function release(
  revisionId: number,
  body: Record<string, unknown> = {},
  as: Client = engineer
) {
  const submitted = await as.post(`/api/revisions/${revisionId}/transition`, { action: 'submit' });
  expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
  const approved = await as.post(`/api/revisions/${revisionId}/transition`, {
    action: 'approve',
    ...body,
  });
  expect(approved.status, JSON.stringify(approved.body)).toBe(200);
  return approved;
}

function recall(revisionId: number, reason: unknown, as: Client = engineer) {
  return as.post(`/api/revisions/${revisionId}/transition`, {
    action: 'recall',
    ...(reason === undefined ? {} : { reason }),
  });
}

function lifecycleOf(revisionId: number) {
  return prisma.partRevision
    .findUniqueOrThrow({ where: { id: revisionId } })
    .then((r) => r.lifecycle);
}

// ---------------------------------------------------------------------------
// The happy path
// ---------------------------------------------------------------------------

describe('a release withdrawn', () => {
  /*
   * The release metadata is not merely stale after a recall, it is false: an IN_WORK revision
   * that still claims a release date and a releaser is the exact state RM1 exists to make
   * readable, and a future `effectiveFrom` left behind would quietly bring the withdrawn
   * release into force on its own. All three are asserted, and the release is checked first so
   * the three nulls afterwards are a change rather than a coincidence.
   */
  it('goes back to IN_WORK with releasedAt, releasedById and effectiveFrom all cleared', async () => {
    const p = await part({ partNumber: 'RC-HAPPY' });
    await release(p.revisionId, { effectiveFrom: '2027-01-15T00:00:00.000Z' });

    const released = await prisma.partRevision.findUniqueOrThrow({ where: { id: p.revisionId } });
    expect(released.lifecycle).toBe(Lifecycle.RELEASED);
    expect(released.releasedAt).not.toBeNull();
    expect(released.releasedById).toBe(engineer.id);
    expect(released.effectiveFrom).not.toBeNull();

    const res = await recall(p.revisionId, 'Approved against the wrong drawing');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.lifecycle).toBe('IN_WORK');
    expect(res.body.releasedAt).toBeNull();
    expect(res.body.releasedBy).toBeNull();
    expect(res.body.effectiveFrom).toBeNull();

    const after = await prisma.partRevision.findUniqueOrThrow({ where: { id: p.revisionId } });
    expect(after.lifecycle).toBe(Lifecycle.IN_WORK);
    expect(after.releasedAt).toBeNull();
    expect(after.releasedById).toBeNull();
    expect(after.effectiveFrom).toBeNull();
  });

  /*
   * THE MOST IMPORTANT ASSERTION IN THIS FILE.
   *
   * PN3 says a pin only ever fills a null, because re-pointing a pinned line rewrites what a
   * released assembly contained. Recall is the one exception, and it is sound because the
   * premise is gone: once the revision is not released there is no released assembly, so the
   * pins are the record of nothing. Leaving them would freeze a draft BOM against its
   * children — the engineer fixing the mistake would edit a structure that had silently
   * stopped following the parts in it — and because `pinChildRevisions` only fills nulls,
   * re-releasing later would re-pin nothing and ship the withdrawn release's structure.
   *
   * The second half is the observable consequence: a new released child revision is what the
   * recalled draft reports, which is how every other IN_WORK revision behaves.
   */
  it('clears its own BomLine pins so the draft follows its children again', async () => {
    const child = await createReleasedPart({ createdById: engineer.id, partNumber: 'RC-PIN-C' });
    const parent = await part({ partNumber: 'RC-PIN-P' });
    const line = await addBomLine({
      parentRevisionId: parent.revisionId,
      childPartId: child.id,
      quantity: 1,
    });

    await release(parent.revisionId);
    expect(
      (await prisma.bomLine.findUniqueOrThrow({ where: { id: line.id } })).childRevisionId
    ).toBe(child.revisionId);

    const res = await recall(parent.revisionId, 'The BOM released was not the one reviewed');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(
      (await prisma.bomLine.findUniqueOrThrow({ where: { id: line.id } })).childRevisionId
    ).toBeNull();

    await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.RELEASED,
    });
    const tree = await engineer.get(`/api/revisions/${parent.revisionId}/bom/tree`);
    expect(tree.status, JSON.stringify(tree.body)).toBe(200);
    expect(tree.body[0].revision.revision).toBe('B');
  });

  /*
   * Pins pointing AT a recalled revision from OTHER revisions are a different matter: they
   * belong to blocker 1, which refuses the recall outright when a released or obsolete parent
   * holds one. A draft parent's line was never pinned in the first place, so it has nothing to
   * lose and must not block — asserted here so the clearing above cannot quietly grow into
   * "clear every pin that mentions this revision".
   */
  it('does not touch a draft parent that merely consumes the part', async () => {
    const child = await part({ partNumber: 'RC-DRAFTP-C' });
    await release(child.revisionId);
    const draftParent = await part({ partNumber: 'RC-DRAFTP-P' });
    const line = await addBomLine({
      parentRevisionId: draftParent.revisionId,
      childPartId: child.id,
      quantity: 1,
    });

    const res = await recall(child.revisionId, 'Released a day early');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const after = await prisma.bomLine.findUniqueOrThrow({ where: { id: line.id } });
    expect(after.childRevisionId).toBeNull();
    expect(after.parentRevisionId).toBe(draftParent.revisionId);
  });

  /*
   * The clearing is scoped by `parentRevisionId`, and this test is what holds it there.
   *
   * A pin whose CHILD is this revision is somebody else's record of what THEIR assembly
   * contained, and RM4 says those are not touched: they belong to blocker 1, which refuses the
   * recall outright when the holder is released or obsolete. A draft holder is not refused, so
   * it is the only case where such a pin survives a recall — and an implementation that cleared
   * `childRevisionId: id` as well as `parentRevisionId: id` would pass every other test in this
   * file while quietly rewriting another revision's BOM.
   *
   * The pin is written directly, as factories.ts explains: pinning only happens at release, so
   * a draft holding one is not reachable through the API. The point is which rows the recall
   * touches, not how this one came to exist.
   */
  it('leaves a pin that points AT it from another revision alone', async () => {
    const child = await part({ partNumber: 'RC-OTHERPIN-C' });
    await release(child.revisionId);
    const draftParent = await part({ partNumber: 'RC-OTHERPIN-P' });
    const line = await addBomLine({
      parentRevisionId: draftParent.revisionId,
      childPartId: child.id,
      quantity: 1,
    });
    await prisma.bomLine.update({
      where: { id: line.id },
      data: { childRevisionId: child.revisionId },
    });

    const res = await recall(child.revisionId, 'Released against the wrong drawing');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(
      (await prisma.bomLine.findUniqueOrThrow({ where: { id: line.id } })).childRevisionId
    ).toBe(child.revisionId);
  });
});

// ---------------------------------------------------------------------------
// The reason
// ---------------------------------------------------------------------------

/*
 * A recall with no reason is indistinguishable in the audit trail from the mis-click it is
 * recording, which makes the one record of the event worthless at exactly the moment somebody
 * goes looking for it.
 */
describe('the reason is required', () => {
  it('refuses a recall with no reason at all', async () => {
    const p = await part({ partNumber: 'RC-NOREASON' });
    await release(p.revisionId);

    const res = await recall(p.revisionId, undefined);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('reason is required and must be a non-empty string');
    expect(await lifecycleOf(p.revisionId)).toBe(Lifecycle.RELEASED);
  });

  // Whitespace is the way a required field gets satisfied without being answered.
  it('refuses a blank reason', async () => {
    const p = await part({ partNumber: 'RC-BLANK' });
    await release(p.revisionId);

    const res = await recall(p.revisionId, '   \n  ');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('reason is required and must be a non-empty string');
    expect(await lifecycleOf(p.revisionId)).toBe(Lifecycle.RELEASED);
  });

  it('refuses a reason longer than 2000 characters', async () => {
    const p = await part({ partNumber: 'RC-LONG' });
    await release(p.revisionId);

    const res = await recall(p.revisionId, 'x'.repeat(2001));
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('reason must be at most 2000 characters');
    expect(await lifecycleOf(p.revisionId)).toBe(Lifecycle.RELEASED);
  });

  // The boundary itself is accepted: the cap exists to stop an essay, not to clip an
  // explanation that happens to be exactly as long as the limit allows.
  it('accepts a reason of exactly 2000 characters', async () => {
    const p = await part({ partNumber: 'RC-LIMIT' });
    await release(p.revisionId);

    const res = await recall(p.revisionId, 'x'.repeat(2000));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.lifecycle).toBe('IN_WORK');
  });

  /*
   * The reason has NO COLUMN, on purpose: `middleware/audit.ts` already records the sanitized
   * request body against the acting user and the moment, and `/revisions/(\d+)` maps to entity
   * REVISION — so the explanation lands against the revision it describes and shows up in
   * `GET /audit` like every other recorded change. A column would be a strictly worse second
   * copy that only ever holds the most recent recall. This test is what makes the trail the
   * actual record rather than a claim in a comment.
   *
   * Polled, for the reason `audit-redaction.test.ts` sets out: the row is written from
   * `res.on('finish')`, and `flushAuditWrites` only waits for writes already registered, so a
   * single read passes or fails on timing.
   */
  it('records the reason in the audit trail, which is the only place it is kept', async () => {
    const p = await part({ partNumber: 'RC-AUDIT' });
    await release(p.revisionId);
    const reason = 'Released from the wrong ECO queue on 2026-12-01';

    expect((await recall(p.revisionId, reason)).status).toBe(200);

    // The audit middleware runs inside the router mounted at /api, so it records the path
    // relative to that mount — not the URL the client called.
    const path = `/revisions/${p.revisionId}/transition`;
    let row = null;
    for (let i = 0; i < 50 && row === null; i += 1) {
      await flushAuditWrites();
      row = await prisma.auditLog.findFirst({
        where: { path, details: { path: ['action'], equals: 'recall' } },
        orderBy: { id: 'desc' },
      });
      if (row === null) await new Promise((resolve) => setTimeout(resolve, 40));
    }
    expect(row?.details).toMatchObject({ action: 'recall', reason });
  });
});

// ---------------------------------------------------------------------------
// The lifecycle precondition
// ---------------------------------------------------------------------------

/*
 * What this protects: recall becoming a second, unreviewed route into IN_WORK from anywhere in
 * the lifecycle. It is not a shortcut to `reject` (IN_REVIEW -> IN_WORK, a review decision)
 * and not an alternative to retirement, so the refusal quotes the state the revision is
 * actually in (X3) rather than a generic "not allowed".
 */
describe('only a RELEASED revision can be recalled', () => {
  const states: Lifecycle[] = [Lifecycle.IN_WORK, Lifecycle.IN_REVIEW, Lifecycle.OBSOLETE];

  it.each(states)('refuses a revision that is %s, quoting the lifecycle', async (lifecycle) => {
    const p = await part({ partNumber: `RC-STATE-${lifecycle}` });
    if (lifecycle !== Lifecycle.IN_WORK) await setLifecycle(p.revisionId, lifecycle);

    const res = await recall(p.revisionId, 'Should not be possible');
    expect(res.status).toBe(409);
    expect(res.body.error).toBe(
      `Cannot recall: revision A is ${lifecycle} (requires RELEASED)`
    );
    expect(await lifecycleOf(p.revisionId)).toBe(lifecycle);
  });
});

// ---------------------------------------------------------------------------
// The five blockers, one at a time
// ---------------------------------------------------------------------------

/*
 * What all five have in common: something OUTSIDE this revision has already taken the release
 * as settled fact. A recall rewrites the revision; it cannot rewrite the assembly that
 * contains it or the unit somebody shipped. Each is isolated here so a message that names the
 * wrong thing — or names nothing — fails on its own line.
 */
describe('blocker 1 — nothing released may still pin it', () => {
  /** child -> parent, the parent released so the line is pinned to the child's revision. */
  async function pinnedInto(prefix: string) {
    const child = await part({ partNumber: `${prefix}-C` });
    await release(child.revisionId);
    const parent = await part({ partNumber: `${prefix}-P` });
    await addBomLine({ parentRevisionId: parent.revisionId, childPartId: child.id, quantity: 1 });
    await release(parent.revisionId);
    return { child, parent };
  }

  it('refuses while a RELEASED assembly pins it, naming the assembly and its revision', async () => {
    const { child, parent } = await pinnedInto('RC-B1R');

    const res = await recall(child.revisionId, 'Wrong revision released');
    expect(res.status).toBe(409);
    expect(res.body.error).toContain(`${parent.partNumber} rev A`);
    expect(res.body.error).toContain('pinned into assemblies');
    // The release stands: a refused recall must change nothing.
    expect(await lifecycleOf(child.revisionId)).toBe(Lifecycle.RELEASED);
  });

  /*
   * An OBSOLETE parent still holds its pins, and still blocks. A pinned child that was retired
   * is a coherent historical record; a pinned child that is back IN_WORK is a record of
   * nothing, because the structure the parent froze would be edited underneath it.
   */
  it('refuses while an OBSOLETE assembly pins it', async () => {
    const { child, parent } = await pinnedInto('RC-B1O');
    const retired = await engineer.post(`/api/revisions/${parent.revisionId}/transition`, {
      action: 'obsolete',
    });
    expect(retired.status, JSON.stringify(retired.body)).toBe(200);
    expect(retired.body.lifecycle).toBe('OBSOLETE');

    const res = await recall(child.revisionId, 'Wrong revision released');
    expect(res.status).toBe(409);
    expect(res.body.error).toContain(`${parent.partNumber} rev A`);
    expect(await lifecycleOf(child.revisionId)).toBe(Lifecycle.RELEASED);
  });
});

describe('blocker 2 — nothing may have been built to it', () => {
  /*
   * Reported as a COUNT and never a list. `BUILD_UNIT` is an `AclType`, so naming units would
   * leak them through an error message to someone who cannot read them (X4) — and the count
   * still has to be honest, because a serial built to the revision is physical evidence that
   * the release was acted on, which settles the question this feature turns on.
   */
  it('refuses with the count and never the identifiers', async () => {
    const p = await part({ partNumber: 'RC-B2' });
    await release(p.revisionId);
    for (const identifier of ['SNRECALL0001', 'SNRECALL0002']) {
      await prisma.buildUnit.create({
        data: {
          kind: BuildKind.SERIAL,
          identifier,
          partId: p.id,
          partRevisionId: p.revisionId,
          quantity: 1,
          status: BuildStatus.SHIPPED,
          createdById: engineer.id,
        },
      });
    }

    const res = await recall(p.revisionId, 'Released in error');
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('2 build units were built to it');
    expect(res.body.error).not.toContain('SNRECALL0001');
    expect(res.body.error).not.toContain('SNRECALL0002');
    expect(await lifecycleOf(p.revisionId)).toBe(Lifecycle.RELEASED);
  });

  it('counts a single unit in the singular', async () => {
    const p = await part({ partNumber: 'RC-B2-ONE' });
    await release(p.revisionId);
    await prisma.buildUnit.create({
      data: {
        kind: BuildKind.LOT,
        identifier: 'LOTRECALL0001',
        partId: p.id,
        partRevisionId: p.revisionId,
        quantity: 25,
        status: BuildStatus.COMPLETED,
        createdById: engineer.id,
      },
    });

    const res = await recall(p.revisionId, 'Released in error');
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('1 build unit was built to it');
    expect(res.body.error).not.toContain('LOTRECALL0001');
  });

  /*
   * THE COUNT STILL HAS TO BE HONEST. This is the half of X4 that is easy to get backwards:
   * the query is deliberately NOT acl-filtered, because a unit the caller cannot read is still
   * physical evidence that the release was acted on. Filtering it away would make whether a
   * release can be withdrawn depend on who is asking — and the engineer with the narrowest
   * grants would be the one able to un-release something that had shipped.
   *
   * Naming it is the half that stays closed: the identifier never appears, so the error says
   * "something was built" without saying what.
   */
  it('counts a build unit the caller cannot read, without naming it', async () => {
    const p = await part({ partNumber: 'RC-B2-ACL' });
    await release(p.revisionId);

    const owner = await createAndLogin({ role: Role.ENGINEER });
    const unit = await prisma.buildUnit.create({
      data: {
        kind: BuildKind.SERIAL,
        identifier: 'SNRESTRICTED0001',
        partId: p.id,
        partRevisionId: p.revisionId,
        quantity: 1,
        status: BuildStatus.SHIPPED,
        createdById: owner.id,
      },
      select: { id: true },
    });
    // Rule X1 — the first grant closes the item, so the engineer recalling cannot read it.
    await prisma.buildUnitAcl.create({
      data: { buildUnitId: unit.id, userId: owner.id, grantedById: owner.id },
    });

    const res = await recall(p.revisionId, 'Released in error');
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('1 build unit was built to it');
    expect(res.body.error).not.toContain('SNRESTRICTED0001');
    expect(await lifecycleOf(p.revisionId)).toBe(Lifecycle.RELEASED);
  });
});

describe('blocker 3 — no baseline may capture it', () => {
  /*
   * Named, and that is correct rather than an oversight: `Baseline` is not an `AclType` — it
   * appears in the audit trail's entity map and nowhere in `lib/acl.ts` — so there is no grant
   * to respect, and the person clearing the recall needs to know which baseline to go and
   * look at. A baseline is somebody's "this is what we agreed"; un-releasing underneath it
   * makes it cite a draft.
   */
  it('refuses while a baseline captures it, naming the baseline', async () => {
    const p = await part({ partNumber: 'RC-B3' });
    await release(p.revisionId);
    await prisma.baseline.create({
      data: {
        name: 'PDR-2026-11',
        partRevisionId: p.revisionId,
        createdById: engineer.id,
      },
    });

    const res = await recall(p.revisionId, 'Released in error');
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('PDR-2026-11');
    expect(res.body.error).toContain('baselines');
    expect(await lifecycleOf(p.revisionId)).toBe(Lifecycle.RELEASED);
  });
});

describe('blocker 4 — it must not be the outcome of an actioned change order', () => {
  async function ecnFor(options: {
    revisionId: number;
    partId: number;
    status: EcnStatus;
    ecnNumber: string;
  }) {
    const ecn = await prisma.ecn.create({
      data: {
        ecnNumber: options.ecnNumber,
        title: 'The change this revision came out of',
        status: options.status,
        createdById: engineer.id,
      },
      select: { id: true, ecnNumber: true },
    });
    await prisma.ecnItem.create({
      data: { ecnId: ecn.id, partId: options.partId, toRevisionId: options.revisionId },
    });
    return ecn;
  }

  it('refuses while a RELEASED ECN names it as the outcome, naming the ECN', async () => {
    const p = await part({ partNumber: 'RC-B4R' });
    await release(p.revisionId);
    const ecn = await ecnFor({
      revisionId: p.revisionId,
      partId: p.id,
      status: EcnStatus.RELEASED,
      ecnNumber: 'ECN-RC-40001',
    });

    const res = await recall(p.revisionId, 'Released in error');
    expect(res.status).toBe(409);
    expect(res.body.error).toContain(ecn.ecnNumber);
    expect(res.body.error).toContain('actioned change orders');
    expect(await lifecycleOf(p.revisionId)).toBe(Lifecycle.RELEASED);
  });

  /*
   * An APPROVED ECN is refused by the EARLIER gate, rule E7: a revision an active change order
   * governs is progressed through that ECN, whatever the move. So the message here is "managed
   * by", not the blocker list — the blocker set is never reached, and that is the behaviour as
   * it actually is. The blocker still lists APPROVED on purpose: it must not depend on E7's
   * status list staying as it is, because the failure mode would be a silently recalled ECN
   * outcome rather than an error.
   */
  it('is refused by the earlier E7 gate while an APPROVED ECN governs it', async () => {
    const p = await part({ partNumber: 'RC-B4A' });
    await release(p.revisionId);
    const ecn = await ecnFor({
      revisionId: p.revisionId,
      partId: p.id,
      status: EcnStatus.APPROVED,
      ecnNumber: 'ECN-RC-40002',
    });

    const res = await recall(p.revisionId, 'Released in error');
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('managed by');
    expect(res.body.error).toContain(ecn.ecnNumber);
    expect(res.body.error).not.toContain('Cannot recall');
    expect(await lifecycleOf(p.revisionId)).toBe(Lifecycle.RELEASED);
  });

  /*
   * ECN visibility is redacted in the refusal, the same trade blocker 1 makes for a restricted
   * assembly: the guard has to fire — an ECN the caller cannot see has still been actioned, and
   * letting it through would make the outcome of a change order recallable by whoever happens to
   * lack the grant — but the ECN number is not theirs to learn from an error message.
   *
   * RELEASED rather than APPROVED on purpose: an APPROVED ECN never reaches the blocker set,
   * because the E7 gate above refuses first (the test immediately before this one).
   */
  it('redacts a restricted ECN while still refusing', async () => {
    const p = await part({ partNumber: 'RC-B4-ACL' });
    await release(p.revisionId);
    const ecn = await ecnFor({
      revisionId: p.revisionId,
      partId: p.id,
      status: EcnStatus.RELEASED,
      ecnNumber: 'ECNSECRET40003',
    });
    const owner = await createAndLogin({ role: Role.ENGINEER });
    await prisma.ecnAcl.create({
      data: { ecnId: ecn.id, userId: owner.id, grantedById: owner.id },
    });

    const res = await recall(p.revisionId, 'Released in error');
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('actioned change orders');
    expect(res.body.error).toContain('a restricted ECN');
    expect(res.body.error).not.toContain('ECNSECRET40003');
    expect(await lifecycleOf(p.revisionId)).toBe(Lifecycle.RELEASED);
  });
});

describe('blocker 5 — it must be the part\'s latest revision', () => {
  /*
   * `POST /parts/:id/revisions` refuses to revise unless the latest revision is RELEASED or
   * OBSOLETE, so a part has at most one editable revision at a time. Recalling behind a newer
   * one would produce two, with the OLDER one editable and the newer one descended from the
   * version being edited: which of them the shop floor is meant to build has no answer.
   */
  const newerStates: Lifecycle[] = [Lifecycle.RELEASED, Lifecycle.OBSOLETE];

  it.each(newerStates)('refuses behind a newer %s revision, naming it with its state', async (lifecycle) => {
    const p = await part({ partNumber: `RC-B5-${lifecycle}` });
    await release(p.revisionId);
    await addRevision({
      partId: p.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle,
    });

    const res = await recall(p.revisionId, 'Released in error');
    expect(res.status).toBe(409);
    expect(res.body.error).toContain(`a later revision has already been released: B (${lifecycle})`);
    expect(await lifecycleOf(p.revisionId)).toBe(Lifecycle.RELEASED);
  });

  // The mirror case: an EARLIER revision is no obstacle at all. Only what came after the
  // release can have taken it as settled.
  it('allows a recall with an older revision behind it', async () => {
    const p = await part({ partNumber: 'RC-B5-OLDER' });
    await setLifecycle(p.revisionId, Lifecycle.OBSOLETE);
    const revB = await addRevision({ partId: p.id, createdById: engineer.id, revision: 'B' });
    await release(revB.id);

    const res = await recall(revB.id, 'Released in error');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.lifecycle).toBe('IN_WORK');
  });
});

// ---------------------------------------------------------------------------
// All of them at once — the property RM4 argues for
// ---------------------------------------------------------------------------

/*
 * This is the whole argument for evaluating the blockers together rather than short-circuiting
 * on the first: the states co-occur. A revision frozen into a released assembly has usually
 * been built and baselined as well, so one reason per request means the engineer discovers the
 * second obstacle only after clearing the first — against production data, with the bad
 * release standing the entire time.
 */
describe('every blocker is reported in one refusal', () => {
  it('names two unrelated blockers in a single 409', async () => {
    const p = await part({ partNumber: 'RC-BOTH' });
    await release(p.revisionId);
    await prisma.baseline.create({
      data: { name: 'CDR-2026-12', partRevisionId: p.revisionId, createdById: engineer.id },
    });
    await prisma.buildUnit.create({
      data: {
        kind: BuildKind.SERIAL,
        identifier: 'SNBOTH0001',
        partId: p.id,
        partRevisionId: p.revisionId,
        quantity: 1,
        status: BuildStatus.COMPLETED,
        createdById: engineer.id,
      },
    });

    const res = await recall(p.revisionId, 'Released in error');
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('1 build unit was built to it');
    expect(res.body.error).toContain('CDR-2026-12');
    // One refusal, not the first of several: both appear in the same message.
    expect(res.body.error).toMatch(/^Cannot recall revision A: .*;.*$/);
  });

  it('names all five together', async () => {
    const child = await part({ partNumber: 'RC-ALL5-C' });
    await release(child.revisionId);
    const parent = await part({ partNumber: 'RC-ALL5-P' });
    await addBomLine({ parentRevisionId: parent.revisionId, childPartId: child.id, quantity: 1 });
    await release(parent.revisionId);

    await prisma.buildUnit.create({
      data: {
        kind: BuildKind.SERIAL,
        identifier: 'SNALL50001',
        partId: child.id,
        partRevisionId: child.revisionId,
        quantity: 1,
        status: BuildStatus.SHIPPED,
        createdById: engineer.id,
      },
    });
    await prisma.baseline.create({
      data: { name: 'FCA-2026-12', partRevisionId: child.revisionId, createdById: engineer.id },
    });
    const ecn = await prisma.ecn.create({
      data: {
        ecnNumber: 'ECN-RC-50001',
        title: 'The change it came out of',
        status: EcnStatus.RELEASED,
        createdById: engineer.id,
      },
      select: { id: true, ecnNumber: true },
    });
    await prisma.ecnItem.create({
      data: { ecnId: ecn.id, partId: child.id, toRevisionId: child.revisionId },
    });
    await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.RELEASED,
    });

    const res = await recall(child.revisionId, 'Released in error');
    expect(res.status).toBe(409);
    expect(res.body.error).toContain(`${parent.partNumber} rev A`);
    expect(res.body.error).toContain('1 build unit was built to it');
    expect(res.body.error).toContain('FCA-2026-12');
    expect(res.body.error).toContain(ecn.ecnNumber);
    expect(res.body.error).toContain('B (RELEASED)');
    expect(res.body.error).not.toContain('SNALL50001');
  });
});

// ---------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------

describe('access', () => {
  it('refuses a VIEWER', async () => {
    const p = await part({ partNumber: 'RC-VIEWER' });
    await release(p.revisionId);
    const viewer = await createAndLogin({ role: Role.VIEWER });

    const res = await recall(p.revisionId, 'Not mine to withdraw', viewer);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('Viewers have read-only access');
    expect(await lifecycleOf(p.revisionId)).toBe(Lifecycle.RELEASED);
  });

  /*
   * A revision whose part the caller cannot read is a 404, identical to a revision id that
   * does not exist — the difference between the two messages would be an existence oracle for
   * revision ids.
   */
  it('404s for a revision the caller cannot read', async () => {
    const owner = await createAndLogin({ role: Role.ENGINEER });
    const theirs = await createReleasedPart({
      createdById: owner.id,
      partNumber: 'SECRETRECALL',
    });
    await prisma.partAcl.create({
      data: { partId: theirs.id, userId: owner.id, grantedById: owner.id },
    });

    const res = await recall(theirs.revisionId, 'Not mine to withdraw');
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Revision not found');
    expect(await lifecycleOf(theirs.revisionId)).toBe(Lifecycle.RELEASED);
  });

  /*
   * Rule X4 on the refusal itself. The blocker must fire for a parent the caller cannot read —
   * otherwise whether a recall succeeds depends on who is looking — but naming that parent
   * would leak a part number through an error message. The row stays and the identity goes.
   */
  it('still refuses for a restricted pinned parent, named only as Restricted', async () => {
    const child = await part({ partNumber: 'RC-ACL-C' });
    await release(child.revisionId);

    const owner = await createAndLogin({ role: Role.ENGINEER });
    const secret = await createPart({ createdById: owner.id, partNumber: 'SECRETASM' });
    await addBomLine({ parentRevisionId: secret.revisionId, childPartId: child.id, quantity: 1 });
    await release(secret.revisionId, {}, owner);
    await prisma.partAcl.create({
      data: { partId: secret.id, userId: owner.id, grantedById: owner.id },
    });

    const res = await recall(child.revisionId, 'Released in error');
    expect(res.status).toBe(409);
    expect(res.body.error).toContain(REDACTED.partNumber);
    expect(res.body.error).not.toContain('SECRETASM');
    expect(await lifecycleOf(child.revisionId)).toBe(Lifecycle.RELEASED);
  });
});

// ---------------------------------------------------------------------------
// The webhook
// ---------------------------------------------------------------------------

/*
 * 'revision.recalled' exists because 'revision.released' exists: an integrator whose ERP acted
 * on the release has a revision marked live in a system this one cannot reach, and the recall
 * is the only thing that makes it not live.
 */
describe('the withdrawal is announced', () => {
  /** A hook subscribed to EVERY event, created after the release so only the recall is counted. */
  async function hookForEverything() {
    return prisma.webhook.create({
      data: {
        name: 'erp',
        url: 'https://hooks.example.com/plm',
        secret: 'shhh',
        events: WEBHOOK_EVENTS.join(','),
        createdById: engineer.id,
      },
      select: { id: true },
    });
  }

  it('queues exactly one revision.recalled delivery and no part-level event', async () => {
    const p = await part({ partNumber: 'RC-HOOK' });
    await release(p.revisionId);
    const hook = await hookForEverything();

    const res = await recall(p.revisionId, 'Released in error');
    expect(res.status, JSON.stringify(res.body)).toBe(200);

    const deliveries = await prisma.webhookDelivery.findMany({ where: { webhookId: hook.id } });
    /*
     * One, not two. There is deliberately no 'part.recalled' counterpart to 'part.released':
     * an earlier revision may still be released and in force, so saying the PART was recalled
     * would be a stronger claim than the data supports. A hook subscribed to every event is
     * what makes that assertable.
     */
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0].event).toBe('revision.recalled');
    expect(deliveries[0].payload).toMatchObject({
      event: 'revision.recalled',
      data: {
        partId: p.id,
        partNumber: p.partNumber,
        revisionId: p.revisionId,
        revision: 'A',
        lifecycle: 'IN_WORK',
      },
    });
  });

  // Rule I2: the delivery is queued inside the transaction, so a refused recall announces
  // nothing. A subscriber told a release was withdrawn when it was not is worse than silence.
  it('queues nothing when the recall is refused', async () => {
    const p = await part({ partNumber: 'RC-HOOK-BLOCKED' });
    await release(p.revisionId);
    const hook = await hookForEverything();
    await prisma.baseline.create({
      data: { name: 'SRR-2026-12', partRevisionId: p.revisionId, createdById: engineer.id },
    });

    expect((await recall(p.revisionId, 'Released in error')).status).toBe(409);
    expect(await prisma.webhookDelivery.count({ where: { webhookId: hook.id } })).toBe(0);
  });
});
