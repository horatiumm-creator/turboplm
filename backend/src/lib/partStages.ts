/**
 * Part stages: where a PART is in its life, across every revision (rules PS1-PS12).
 *
 * This is the one implementation. Three routes release a revision and six create parts, and a
 * stage rule that one of them skips is not a rule, so each calls in here instead of asking the
 * question its own way.
 *
 * LOCKING (PS7). Every stage write locks the Part row first and the PartTrack row second, then
 * re-reads what it is about to rely on. A release takes the shared form of the part lock. Nothing
 * here takes the BOM-structure lock: an ECN release already holds that one when it asks about
 * stages, so taking them in the other order would deadlock. The consequence is that a check is
 * true at the moment of the move and is not held afterwards (PS3, PS10).
 */
import {
  ComplianceStatus,
  DocumentCategory,
  Lifecycle,
  NcrStatus,
  PartCategory,
  PartStageCheckKind,
  PartStageMoveKind,
  PartStageMoveStatus,
  Prisma,
  Regulation,
  Role,
  TaskDecision,
  WorkflowRule,
} from '@prisma/client';
import { prisma } from './prisma';
import { AclUser, aclFilter, REDACTED, visibleIds } from './acl';
import { HttpError } from './errors';
import { notifyUsers } from './notify';
import { emitEvent } from './webhooks';
import { missingRequiredAttributes } from '../routes/attributes';

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

/** Well under the 32,767 bind ceiling documented on visibleIds. */
const ID_CHUNK = 5000;

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += ID_CHUNK) out.push(items.slice(i, i + ID_CHUNK));
  return out;
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

/** What a check found. Part IDS, never numbers: names depend on who is reading (rule X4). */
export interface CheckOutcome {
  kind: PartStageCheckKind;
  blocking: boolean;
  documentCategory: DocumentCategory | null;
  regulation: Regulation | null;
  ok: boolean;
  /** Attribute labels still blank. */
  missing: string[];
  /** Child parts that fail the check. */
  partIds: number[];
  /** Open NCRs. */
  count: number;
}

export interface CheckDto {
  kind: PartStageCheckKind;
  blocking: boolean;
  documentCategory: DocumentCategory | null;
  regulation: Regulation | null;
  ok: boolean;
  /** One sentence saying what is wrong; null when the check passes. */
  detail: string | null;
}

const words = (value: string) => value.toLowerCase().replace(/_/g, ' ');

/**
 * Evaluate the entry checks of a stage against a part.
 *
 * `db` is required, not defaulted. Inside a move this has to read through the transaction that
 * holds the part lock; the global client would open a second connection and could not see it.
 */
export async function evaluateChecks(
  db: Db,
  part: { id: number; category: PartCategory },
  stageId: number
): Promise<CheckOutcome[]> {
  const checks = await db.partStageCheck.findMany({
    where: { stageId },
    orderBy: [{ seq: 'asc' }, { id: 'asc' }],
  });
  if (checks.length === 0) return [];

  // ONE subject revision for every check that reads revision data: the newest that is not
  // obsolete, because the next stage is about the work in hand. Letting each check choose its
  // own could pass a part on rev A's release and rev B's drawing.
  const subject = await db.partRevision.findFirst({
    where: { partId: part.id, lifecycle: { not: Lifecycle.OBSOLETE } },
    orderBy: { id: 'desc' },
    select: { id: true },
  });

  const outcomes: CheckOutcome[] = [];
  for (const check of checks) {
    const outcome: CheckOutcome = {
      kind: check.kind,
      blocking: check.blocking,
      documentCategory: check.documentCategory,
      regulation: check.regulation,
      ok: false,
      missing: [],
      partIds: [],
      count: 0,
    };
    switch (check.kind) {
      case PartStageCheckKind.HAS_RELEASED_REVISION:
        outcome.ok =
          (await db.partRevision.count({
            where: { partId: part.id, lifecycle: Lifecycle.RELEASED },
          })) > 0;
        break;
      case PartStageCheckKind.BOM_CHILDREN_RELEASED: {
        // The same test as the release gate (rule 2), so a part cannot satisfy one and not the
        // other. No usable revision means there is no BOM to vouch for.
        if (!subject) break;
        const lines = await db.bomLine.findMany({
          where: {
            parentRevisionId: subject.id,
            childPart: { revisions: { none: { lifecycle: Lifecycle.RELEASED } } },
          },
          select: { childPartId: true },
        });
        outcome.partIds = [...new Set(lines.map((line) => line.childPartId))];
        outcome.ok = outcome.partIds.length === 0;
        break;
      }
      case PartStageCheckKind.REQUIRED_ATTRIBUTES:
        outcome.missing = await missingRequiredAttributes(part.id, part.category, db);
        outcome.ok = outcome.missing.length === 0;
        break;
      case PartStageCheckKind.DOCUMENT_PRESENT:
        outcome.ok =
          (await db.documentLink.count({
            where: {
              document: { category: check.documentCategory ?? undefined },
              OR: [
                { partId: part.id },
                ...(subject ? [{ partRevisionId: subject.id }] : []),
              ],
            },
          })) > 0;
        break;
      case PartStageCheckKind.COMPLIANCE_DECLARED:
        // A row is not a declaration: UNKNOWN and NON_COMPLIANT are rows too, and an exemption
        // that has lapsed keeps its status.
        outcome.ok =
          (await db.partCompliance.count({
            where: {
              partId: part.id,
              regulation: check.regulation ?? undefined,
              OR: [
                { status: ComplianceStatus.COMPLIANT },
                {
                  status: ComplianceStatus.EXEMPT,
                  OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
                },
              ],
            },
          })) > 0;
        break;
      case PartStageCheckKind.NO_OPEN_NCR:
        // An NCR can name the part, one of its revisions or one unit built to it, and the route
        // does not fill in the others. CONTAINED is still open.
        outcome.count = await db.nonconformance.count({
          where: {
            status: { not: NcrStatus.CLOSED },
            OR: [
              { partId: part.id },
              { partRevision: { partId: part.id } },
              { buildUnit: { partId: part.id } },
            ],
          },
        });
        outcome.ok = outcome.count === 0;
        break;
    }
    outcomes.push(outcome);
  }
  return outcomes;
}

const blockingFailures = (outcomes: CheckOutcome[]) =>
  outcomes.filter((outcome) => !outcome.ok && outcome.blocking);

/** Put names on the outcomes for one reader. Hidden parts stay counted and unnamed (PS12). */
export async function describeChecks(outcomes: CheckOutcome[], user: AclUser): Promise<CheckDto[]> {
  const ids = [...new Set(outcomes.flatMap((outcome) => outcome.partIds))];
  const visible = await visibleIds('PART', ids, user);
  const parts = visible.size
    ? await prisma.part.findMany({
        where: { id: { in: [...visible] } },
        select: { id: true, partNumber: true },
      })
    : [];
  const numberById = new Map(parts.map((part) => [part.id, part.partNumber]));

  return outcomes.map((outcome) => {
    let detail: string | null = null;
    if (!outcome.ok) {
      switch (outcome.kind) {
        case PartStageCheckKind.HAS_RELEASED_REVISION:
          detail = 'no revision of this part is released';
          break;
        case PartStageCheckKind.BOM_CHILDREN_RELEASED:
          detail = outcome.partIds.length
            ? `child parts without a released revision: ${outcome.partIds
                .map((id) => numberById.get(id) ?? REDACTED.partNumber)
                .sort()
                .join(', ')}`
            : 'this part has no current revision';
          break;
        case PartStageCheckKind.REQUIRED_ATTRIBUTES:
          detail = `required attributes are blank: ${outcome.missing.join(', ')}`;
          break;
        case PartStageCheckKind.DOCUMENT_PRESENT:
          detail = `no ${words(outcome.documentCategory ?? '')} document on the part or its latest revision`;
          break;
        case PartStageCheckKind.COMPLIANCE_DECLARED:
          detail = `this part is not declared compliant for ${outcome.regulation}`;
          break;
        case PartStageCheckKind.NO_OPEN_NCR:
          detail = `${outcome.count} open NCR${outcome.count === 1 ? '' : 's'}`;
          break;
      }
    }
    return {
      kind: outcome.kind,
      blocking: outcome.blocking,
      documentCategory: outcome.documentCategory,
      regulation: outcome.regulation,
      ok: outcome.ok,
      detail,
    };
  });
}

/** What gets stored on the move: which checks, and whether each passed. No names (rule X4). */
const snapshot = (outcomes: CheckOutcome[]): Prisma.InputJsonValue =>
  outcomes.map(({ kind, blocking, ok, documentCategory, regulation }) => ({
    kind,
    blocking,
    ok,
    documentCategory,
    regulation,
  }));

// ---------------------------------------------------------------------------
// Releasing (PS6)
// ---------------------------------------------------------------------------

/** The one sentence for this refusal, wherever it is shown. */
export const stageForbidsRelease = (partNumber: string, stageName: string) =>
  `${partNumber} is in stage ${stageName}, where revisions cannot be released`;

/** Parts among `partIds` whose stage forbids releasing. A plain read, for reports. */
export async function partsInNoReleaseStage(
  db: Db,
  partIds: number[]
): Promise<Map<number, { partNumber: string; stageName: string }>> {
  const found = new Map<number, { partNumber: string; stageName: string }>();
  for (const ids of chunks([...new Set(partIds)])) {
    const parts = await db.part.findMany({
      where: { id: { in: ids }, stage: { releasesAllowed: false } },
      select: { id: true, partNumber: true, stage: { select: { name: true } } },
    });
    for (const part of parts) {
      found.set(part.id, { partNumber: part.partNumber, stageName: part.stage!.name });
    }
  }
  return found;
}

/** For a transaction about to update several parts in an order of its own (rule PS7). */
export async function lockPartsInOrder(tx: Tx, partIds: number[]): Promise<void> {
  const ids = [...new Set(partIds)];
  if (ids.length === 0) return;
  await tx.$queryRaw`SELECT id FROM "Part" WHERE id = ANY(${ids}::int[]) ORDER BY id FOR NO KEY UPDATE`;
}

/**
 * Take a lock, but not for longer than a request should hang.
 *
 * An item import holds every part it updates until it commits, which may be a minute. Waiting
 * that out runs into the transaction's own 5-second limit, which surfaces as a 500 about nothing.
 * Two seconds and not four, because Postgres counts each wait separately and there can be two: one
 * to be next in line for the row, and one for whoever holds it.
 */
async function lockBriefly(tx: Tx, lock: () => Promise<unknown>): Promise<void> {
  await tx.$executeRaw`SET LOCAL lock_timeout = '2s'`;
  try {
    await lock();
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      ((err.meta as { code?: string } | undefined)?.code === LOCK_NOT_AVAILABLE ||
        err.code === TRANSACTION_EXPIRED)
    ) {
      throw new HttpError(
        409,
        'Somebody else, or an import, is changing this at the moment — try again in a minute'
      );
    }
    throw err;
  }
  await tx.$executeRaw`SET LOCAL lock_timeout = DEFAULT`;
}
const LOCK_NOT_AVAILABLE = '55P03';
const TRANSACTION_EXPIRED = 'P2028';

/**
 * Refuse the release if any of these parts is in a stage that forbids it.
 *
 * Call it INSIDE the releasing transaction with every part being released, once. The rows are
 * locked before the stage is read, so a move to a no-release stage either commits first and is
 * seen, or waits. The lock covers every part and not only the offending ones, or the ones on a
 * track: filtering first would leave exactly the rows that are about to change unlocked. One
 * statement in id order, so two overlapping releases cannot deadlock on each other. Anything else
 * that updates several parts in one transaction has to take them in id order first
 * (`lockPartsInOrder`), or it can deadlock with a release.
 *
 * With no stage that forbids releases there is nothing to refuse and nothing is locked, so an
 * installation that does not use this never waits for it (rule PS1).
 */
export async function assertStagesAllowRelease(
  tx: Tx,
  partIds: number[],
  user: AclUser,
  verb: 'release' | 'approve' = 'release'
): Promise<void> {
  const ids = [...new Set(partIds)];
  if (ids.length === 0) return;
  const forbidding = await tx.partStage.findFirst({
    where: { releasesAllowed: false },
    select: { id: true },
  });
  if (!forbidding) return;
  await lockBriefly(
    tx,
    () => tx.$queryRaw`SELECT id FROM "Part" WHERE id = ANY(${ids}::int[]) ORDER BY id FOR SHARE`
  );
  const offenders = await partsInNoReleaseStage(tx, ids);
  if (offenders.size === 0) return;
  const visible = await visibleIds('PART', [...offenders.keys()], user);
  const sentences = [...offenders.entries()]
    .map(([id, part]) =>
      visible.has(id)
        ? stageForbidsRelease(part.partNumber, part.stageName)
        : 'A restricted part is in a stage where revisions cannot be released'
    )
    .sort();
  throw new HttpError(409, `Cannot ${verb}: ${sentences.join('; ')}`);
}

// ---------------------------------------------------------------------------
// Starting new parts (PS8)
// ---------------------------------------------------------------------------

/**
 * Put newly created parts on the track that claims their category, at its first stage.
 *
 * Also called when a part's category CHANGES, and only then: a form or a file that sends the
 * category it already has must not put a part on a track, or back on one an administrator took it
 * off. Without the call, though, creating a part in an unclaimed category and then correcting it
 * would be a way around the track. Parts already on a track are left where they are, and so are
 * parts with a released or obsolete revision, which have a history that "first stage" would
 * contradict. An admin places those deliberately.
 */
export async function startOnDefaultTrack(
  tx: Tx,
  partIds: number[],
  actorId: number
): Promise<number> {
  const ids = [...new Set(partIds)];
  if (ids.length === 0) return 0;
  const claims = await tx.partTrackCategory.findMany({
    where: { track: { active: true } },
    select: { category: true, trackId: true },
  });
  if (claims.length === 0) return 0;

  let started = 0;
  for (const claim of claims) {
    for (const batch of chunks(ids)) {
      const candidates = await tx.part.findMany({
        where: {
          id: { in: batch },
          category: claim.category,
          stageId: null,
          revisions: { none: { lifecycle: { in: [Lifecycle.RELEASED, Lifecycle.OBSOLETE] } } },
        },
        select: { id: true },
      });
      if (candidates.length === 0) continue;
      // Read again under the lock: the track may have been deleted, switched off or given other
      // categories since. Then the part simply has no track, which must not fail its creation.
      await shareTrack(tx, claim.trackId);
      const track = await tx.partTrack.findFirst({
        where: {
          id: claim.trackId,
          active: true,
          categories: { some: { category: claim.category } },
        },
        include: trackInclude,
      });
      const first = track?.stages[0];
      if (!track || !first) continue;
      started += await placeAt(tx, candidates.map((part) => part.id), {
        kind: PartStageMoveKind.START,
        trackName: track.name,
        stage: first,
        actorId,
        reason: null,
      });
    }
  }
  return started;
}

/** Write a stage and its history row for parts that are not on a track yet. */
async function placeAt(
  tx: Tx,
  partIds: number[],
  to: {
    kind: PartStageMoveKind;
    trackName: string;
    stage: { id: number; name: string };
    actorId: number;
    reason: string | null;
  }
): Promise<number> {
  const now = new Date();
  const written = await tx.part.updateMany({
    where: { id: { in: partIds }, stageId: null },
    data: { stageId: to.stage.id, stageEnteredAt: now },
  });
  if (written.count !== partIds.length) {
    throw new HttpError(409, 'A part was changed concurrently — reload and try again');
  }
  await tx.partStageMove.createMany({
    data: partIds.map((partId) => ({
      partId,
      kind: to.kind,
      status: PartStageMoveStatus.COMPLETED,
      trackName: to.trackName,
      toStageId: to.stage.id,
      toStageName: to.stage.name,
      requestedById: to.actorId,
      reason: to.reason,
      completedAt: now,
    })),
  });
  return written.count;
}

// ---------------------------------------------------------------------------
// Moving one part
// ---------------------------------------------------------------------------

const trackInclude = {
  stages: { orderBy: [{ seq: 'asc' as const }, { id: 'asc' as const }] },
} satisfies Prisma.PartTrackInclude;
type TrackRow = Prisma.PartTrackGetPayload<{ include: typeof trackInclude }>;

/**
 * Hold the track still while a move relies on its stages. Saving a track takes the exclusive
 * form, so a stage cannot be deleted between being chosen and being entered. That would not fail
 * loudly: Part.stageId is ON DELETE SET NULL, so the part would silently leave its track.
 */
const shareTrack = (tx: Tx, trackId: number) =>
  tx.$queryRaw`SELECT id FROM "PartTrack" WHERE id = ${trackId}::int FOR SHARE`;

async function lockTrack(tx: Tx, trackId: number): Promise<TrackRow> {
  await shareTrack(tx, trackId);
  const track = await tx.partTrack.findUnique({ where: { id: trackId }, include: trackInclude });
  if (!track) throw new HttpError(404, 'Track not found');
  return track;
}

async function lockPart(tx: Tx, partId: number) {
  await lockBriefly(
    tx,
    () => tx.$queryRaw`SELECT id FROM "Part" WHERE id = ${partId}::int FOR NO KEY UPDATE`
  );
  const part = await tx.part.findUnique({
    where: { id: partId },
    select: {
      id: true,
      partNumber: true,
      category: true,
      stage: { select: { id: true, name: true, seq: true, trackId: true, releasesAllowed: true } },
    },
  });
  if (!part) throw new HttpError(404, 'Part not found');
  const pending = await tx.partStageMove.findFirst({
    where: { partId, status: PartStageMoveStatus.PENDING },
  });
  return { part, pending };
}
type LockedPart = Awaited<ReturnType<typeof lockPart>>['part'];

async function onTrack(tx: Tx, part: LockedPart) {
  if (!part.stage) throw new HttpError(409, `${part.partNumber} is not on a track`);
  const track = await lockTrack(tx, part.stage.trackId);
  const current = track.stages.find((stage) => stage.id === part.stage!.id);
  if (!current) throw new HttpError(409, 'The track was changed concurrently — reload and try again');
  return { track, current };
}

/** Enter a stage: the part, its history and everybody who needs to hear about it. */
async function enterStage(
  tx: Tx,
  part: LockedPart,
  to: { id: number; name: string } | null,
  move: {
    /** A waiting request being finished, rather than a new row. */
    pendingId?: number;
    kind: PartStageMoveKind;
    trackName: string;
    actorId: number;
    reason: string | null;
    checks?: CheckOutcome[];
  }
): Promise<void> {
  const now = new Date();
  await tx.part.update({
    where: { id: part.id },
    data: { stageId: to?.id ?? null, stageEnteredAt: to ? now : null },
  });
  const checks = move.checks ? snapshot(move.checks) : undefined;
  if (move.pendingId !== undefined) {
    const closed = await tx.partStageMove.updateMany({
      where: { id: move.pendingId, status: PartStageMoveStatus.PENDING },
      data: { status: PartStageMoveStatus.COMPLETED, completedAt: now, checks },
    });
    if (closed.count === 0) {
      throw new HttpError(409, 'This move was changed concurrently — reload and try again');
    }
  } else {
    await tx.partStageMove.create({
      data: {
        partId: part.id,
        kind: move.kind,
        status: PartStageMoveStatus.COMPLETED,
        trackName: move.trackName,
        fromStageId: part.stage?.id ?? null,
        fromStageName: part.stage?.name ?? null,
        toStageId: to?.id ?? null,
        toStageName: to?.name ?? null,
        requestedById: move.actorId,
        reason: move.reason,
        completedAt: now,
        checks,
      },
    });
  }
  await emitEvent(tx, 'part.stage_changed', {
    partId: part.id,
    partNumber: part.partNumber,
    track: move.trackName,
    fromStage: part.stage?.name ?? null,
    toStage: to?.name ?? null,
  });
}

async function withdrawPending(tx: Tx, pending: { id: number } | null): Promise<void> {
  if (!pending) return;
  await tx.partStageMove.updateMany({
    where: { id: pending.id, status: PartStageMoveStatus.PENDING },
    data: { status: PartStageMoveStatus.WITHDRAWN, completedAt: new Date() },
  });
  await tx.partStageTask.updateMany({
    where: { moveId: pending.id, decision: TaskDecision.PENDING },
    data: { decision: TaskDecision.SKIPPED },
  });
}

/** Either the move happened (or is waiting for approval), or these checks stopped it. */
export type MoveResult = { failed: CheckOutcome[] } | { failed: null };

/** Start a part on a track at its first stage. */
export async function startPart(
  tx: Tx,
  partId: number,
  trackId: number | null,
  actorId: number
): Promise<void> {
  const { part } = await lockPart(tx, partId);
  if (part.stage) {
    throw new HttpError(409, `${part.partNumber} is already on a track, in stage ${part.stage.name}`);
  }
  let chosen = trackId;
  if (chosen === null) {
    const claim = await tx.partTrackCategory.findFirst({
      where: { category: part.category, track: { active: true } },
      select: { trackId: true },
    });
    if (!claim) throw new HttpError(409, `No track covers ${words(part.category)} parts — choose one`);
    chosen = claim.trackId;
  }
  const track = await lockTrack(tx, chosen);
  if (!track.active) throw new HttpError(409, `Track "${track.name}" is not active`);
  const first = track.stages[0];
  if (!first) throw new HttpError(409, `Track "${track.name}" has no stages`);
  await enterStage(tx, part, first, {
    kind: PartStageMoveKind.START,
    trackName: track.name,
    actorId,
    reason: null,
  });
}

/**
 * Move forward, or ask to (PS2-PS4).
 *
 * Also finishes a move whose approvals are all in but whose checks failed when the last one
 * landed: the same button, because to the person pressing it, it is the same action.
 */
export async function advancePart(
  tx: Tx,
  partId: number,
  toStageId: number | null,
  reason: string | null,
  actorId: number
): Promise<MoveResult> {
  const { part, pending } = await lockPart(tx, partId);
  const { track, current } = await onTrack(tx, part);

  if (pending) {
    if (pending.approvedAt === null) {
      throw new HttpError(
        409,
        `${part.partNumber} is already waiting for approval to move to ${pending.toStageName}`
      );
    }
    const target = track.stages.find((stage) => stage.id === pending.toStageId);
    if (!target || pending.fromStageId !== current.id) {
      throw new HttpError(409, 'The track has changed since this was approved — withdraw it and ask again');
    }
    if (toStageId !== null && toStageId !== target.id) {
      throw new HttpError(
        409,
        `${part.partNumber} is approved to move to ${target.name} — withdraw that before choosing another stage`
      );
    }
    const outcomes = await evaluateChecks(tx, part, target.id);
    const failed = blockingFailures(outcomes);
    if (failed.length > 0) return { failed };
    await enterStage(tx, part, target, {
      pendingId: pending.id,
      kind: PartStageMoveKind.ADVANCE,
      trackName: track.name,
      actorId,
      reason: pending.reason,
      checks: outcomes,
    });
    return { failed: null };
  }

  const position = track.stages.indexOf(current);
  const next = track.stages[position + 1];
  if (!next) throw new HttpError(409, `${current.name} is the last stage of ${track.name}`);
  const target = toStageId === null ? next : track.stages.find((stage) => stage.id === toStageId);
  if (!target) throw new HttpError(400, `That stage is not on ${track.name}`);
  const targetPosition = track.stages.indexOf(target);
  if (targetPosition <= position) {
    throw new HttpError(409, `${target.name} is not ahead of ${current.name} — move the part back instead`);
  }
  if (target.id !== next.id && !target.fromAnyStage) {
    throw new HttpError(409, `${part.partNumber} has to go through ${next.name} before ${target.name}`);
  }

  const outcomes = await evaluateChecks(tx, part, target.id);
  const failed = blockingFailures(outcomes);
  if (failed.length > 0) return { failed };

  const steps = await resolveApprovers(tx, target, part, actorId);
  if (steps.length === 0) {
    await enterStage(tx, part, target, {
      kind: PartStageMoveKind.ADVANCE,
      trackName: track.name,
      actorId,
      reason,
      checks: outcomes,
    });
    return { failed: null };
  }

  const move = await tx.partStageMove.create({
    data: {
      partId: part.id,
      kind: PartStageMoveKind.ADVANCE,
      trackName: track.name,
      fromStageId: current.id,
      fromStageName: current.name,
      toStageId: target.id,
      toStageName: target.name,
      requestedById: actorId,
      reason,
      checks: snapshot(outcomes),
    },
    select: { id: true },
  });
  await tx.partStageTask.createMany({
    data: steps.flatMap((step) =>
      step.userIds.map((userId) => ({
        moveId: move.id,
        seq: step.seq,
        stepName: step.name,
        rule: step.rule,
        userId,
      }))
    ),
  });
  await notifyApprovers(tx, part, target.name, steps[0].userIds, actorId);
  return { failed: null };
}

const notifyApprovers = async (
  tx: Tx,
  part: { id: number; partNumber: string },
  stageName: string,
  userIds: number[],
  actorId: number
) =>
  notifyUsers(tx, await whoCanRead(tx, part.id, userIds), actorId, {
    type: 'STAGE_APPROVAL',
    title: `${part.partNumber} is waiting for your approval to move to ${stageName}`,
    link: `/parts/${part.id}`,
  });

/**
 * Which of these people can read the part NOW. Asked again at every notification, because a move
 * can wait for weeks and the title names the part: somebody cut off from it since must not be
 * told what happened to it (rule PS12).
 */
async function whoCanRead(tx: Tx, partId: number, userIds: number[]): Promise<number[]> {
  const users = await tx.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true, role: true },
  });
  const readers: number[] = [];
  for (const user of users) {
    const readable = await tx.part.findFirst({
      where: { id: partId, ...(aclFilter('PART', user) as Prisma.PartWhereInput) },
      select: { id: true },
    });
    if (readable) readers.push(user.id);
  }
  return readers;
}

interface ResolvedStep {
  seq: number;
  name: string;
  rule: WorkflowRule;
  userIds: number[];
}

/**
 * Who has to approve, decided now and kept on the request (PS5).
 *
 * Every task created here must be one its owner can actually decide, because an ALL step waits
 * for every one of them. So viewers and people who cannot read the part are never given one, and
 * the requester is left out as long as anybody else remains. When nobody else does, they stay: a
 * one-person company still has to be able to use this, and the history shows who approved.
 */
async function resolveApprovers(
  tx: Tx,
  stage: { id: number; name: string },
  part: LockedPart,
  requesterId: number
): Promise<ResolvedStep[]> {
  const approvals = await tx.partStageApproval.findMany({
    where: { stageId: stage.id },
    orderBy: [{ seq: 'asc' }, { id: 'asc' }],
    include: { approvers: { select: { userId: true } } },
  });
  if (approvals.length === 0) return [];

  const roles = approvals.flatMap((step) => (step.role ? [step.role] : []));
  const named = approvals.flatMap((step) => step.approvers.map((a) => a.userId));
  const users = await tx.user.findMany({
    where: { OR: [{ id: { in: named } }, { role: { in: roles } }] },
    select: { id: true, name: true, role: true },
  });
  const eligible = new Set(
    await whoCanRead(
      tx,
      part.id,
      users.filter((user) => user.role !== Role.VIEWER).map((user) => user.id)
    )
  );

  return approvals.map((step, index) => {
    const namedIds = step.approvers.map((a) => a.userId);
    const unable = users.filter((user) => namedIds.includes(user.id) && !eligible.has(user.id));
    if (unable.length > 0) {
      throw new HttpError(
        409,
        `Approval "${step.name}" for ${stage.name} names people who cannot approve this part: ` +
          `${unable.map((user) => user.name).sort().join(', ')}. An administrator has to change ` +
          'the step or their access.'
      );
    }
    const ids = users
      .filter(
        (user) =>
          eligible.has(user.id) &&
          (namedIds.includes(user.id) || (step.role !== null && user.role === step.role))
      )
      .map((user) => user.id);
    if (ids.length === 0) {
      throw new HttpError(
        409,
        `Approval "${step.name}" for ${stage.name} has nobody who can approve it. An ` +
          'administrator has to add somebody.'
      );
    }
    const others = ids.filter((id) => id !== requesterId);
    return {
      seq: index + 1,
      name: step.name,
      rule: step.rule,
      userIds: others.length > 0 ? others : ids,
    };
  });
}

/** Back to an earlier stage, with a reason and no checks (PS2). */
export async function returnPart(
  tx: Tx,
  partId: number,
  toStageId: number,
  reason: string,
  user: AclUser
): Promise<void> {
  const { part, pending } = await lockPart(tx, partId);
  const { track, current } = await onTrack(tx, part);
  const target = track.stages.find((stage) => stage.id === toStageId);
  if (!target) throw new HttpError(400, `That stage is not on ${track.name}`);
  if (track.stages.indexOf(target) >= track.stages.indexOf(current)) {
    throw new HttpError(409, `${target.name} is not before ${current.name}`);
  }
  // Otherwise going back a stage would be a two-click way to make a release this one forbids.
  if (!current.releasesAllowed && target.releasesAllowed && user.role !== Role.ADMIN) {
    throw new HttpError(
      403,
      `Only an administrator can move a part from ${current.name}, where revisions cannot be released, back to ${target.name}, where they can`
    );
  }
  // Going back withdraws what was waiting, approvals already given included, so it takes the
  // same person as withdrawing it does.
  if (pending && !mayWithdraw(pending, user)) {
    throw new HttpError(
      403,
      `${part.partNumber} has a request to move to ${pending.toStageName} waiting. The person who ` +
        'asked, or an administrator, has to withdraw it first'
    );
  }
  await withdrawPending(tx, pending);
  await enterStage(tx, part, target, {
    kind: PartStageMoveKind.RETURN,
    trackName: track.name,
    actorId: user.id,
    reason,
  });
}

/** Administrator: put a part at any stage of any track, or take it off (PS9). */
export async function setPartStage(
  tx: Tx,
  partId: number,
  stageId: number | null,
  reason: string,
  actorId: number
): Promise<void> {
  const { part, pending } = await lockPart(tx, partId);
  if (stageId === null) {
    if (!part.stage) throw new HttpError(409, `${part.partNumber} is not on a track`);
    const { track } = await onTrack(tx, part);
    await withdrawPending(tx, pending);
    await enterStage(tx, part, null, {
      kind: PartStageMoveKind.REMOVE,
      trackName: track.name,
      actorId,
      reason,
    });
    return;
  }
  const { track, stage } = await stageOnLockedTrack(tx, stageId);
  if (part.stage?.id === stage.id) {
    throw new HttpError(409, `${part.partNumber} is already in ${stage.name}`);
  }
  await withdrawPending(tx, pending);
  await enterStage(tx, part, stage, {
    kind: PartStageMoveKind.SET,
    trackName: track.name,
    actorId,
    reason,
  });
}

async function stageOnLockedTrack(tx: Tx, stageId: number) {
  const row = await tx.partStage.findUnique({ where: { id: stageId }, select: { trackId: true } });
  if (!row) throw new HttpError(404, 'Stage not found');
  const track = await lockTrack(tx, row.trackId);
  const stage = track.stages.find((candidate) => candidate.id === stageId);
  if (!stage) throw new HttpError(404, 'Stage not found');
  return { track, stage };
}

/**
 * Administrator: add existing parts to a track at a chosen stage (PS9). Parts already on a track
 * are skipped, never moved: re-placing hundreds of parts that have a history is not something a
 * single bulk press should do. No webhook, because a few thousand deliveries would hold up every
 * later event in the queue, recalls included.
 */
export async function addPartsToTrack(
  tx: Tx,
  partIds: number[],
  stageId: number,
  reason: string | null,
  actorId: number
): Promise<{ added: number; skipped: number }> {
  const ids = [...new Set(partIds)];
  await lockPartsInOrder(tx, ids);
  const { track, stage } = await stageOnLockedTrack(tx, stageId);
  let added = 0;
  for (const batch of chunks(ids)) {
    const free = await tx.part.findMany({
      where: { id: { in: batch }, stageId: null },
      select: { id: true },
    });
    if (free.length === 0) continue;
    added += await placeAt(tx, free.map((part) => part.id), {
      kind: PartStageMoveKind.SET,
      trackName: track.name,
      stage,
      actorId,
      reason,
    });
  }
  return { added, skipped: ids.length - added };
}

const mayWithdraw = (pending: { requestedById: number }, user: AclUser) =>
  pending.requestedById === user.id || user.role === Role.ADMIN;

/** The requester, or an administrator, takes back a move that is waiting (PS5). */
export async function withdrawMove(tx: Tx, partId: number, user: AclUser): Promise<void> {
  const { part, pending } = await lockPart(tx, partId);
  if (!pending) throw new HttpError(409, `${part.partNumber} has no move waiting`);
  if (!mayWithdraw(pending, user)) {
    throw new HttpError(403, 'Only the person who asked, or an administrator, can withdraw this');
  }
  await withdrawPending(tx, pending);
}

/**
 * Decide one approval (PS3-PS5).
 *
 * When the last approval lands and a check has since failed, the approval is KEPT and the part
 * waits. Refusing the decision instead would hand the approver an error about a problem that is
 * the requester's to fix, and make them come back to say the same thing twice.
 */
export async function decideStageTask(
  tx: Tx,
  task: { id: number; moveId: number; seq: number; rule: WorkflowRule; partId: number },
  decision: 'approve' | 'reject',
  comment: string | null,
  actorId: number
): Promise<void> {
  const { part } = await lockPart(tx, task.partId);
  const move = await tx.partStageMove.findUnique({
    where: { id: task.moveId },
    include: { tasks: { select: { userId: true, seq: true } } },
  });
  if (!move || move.status !== PartStageMoveStatus.PENDING) {
    throw new HttpError(409, 'This move is no longer waiting for approval');
  }
  if (move.currentSeq !== task.seq) {
    throw new HttpError(409, 'An earlier approval has to be given first');
  }
  const now = new Date();
  const marked = await tx.partStageTask.updateMany({
    where: { id: task.id, decision: TaskDecision.PENDING },
    data: {
      decision: decision === 'approve' ? TaskDecision.APPROVED : TaskDecision.REJECTED,
      comment,
      decidedAt: now,
    },
  });
  if (marked.count === 0) throw new HttpError(409, 'You have already decided this');

  const skipRest = (where: Prisma.PartStageTaskWhereInput) =>
    tx.partStageTask.updateMany({
      where: { moveId: move.id, decision: TaskDecision.PENDING, ...where },
      data: { decision: TaskDecision.SKIPPED },
    });
  const tellRequester = async (type: string, title: string, body: string | null = null) =>
    notifyUsers(tx, await whoCanRead(tx, part.id, [move.requestedById]), actorId, {
      type,
      title,
      body,
      link: `/parts/${part.id}`,
    });

  if (decision === 'reject') {
    await skipRest({});
    await tx.partStageMove.update({
      where: { id: move.id },
      data: { status: PartStageMoveStatus.REJECTED, completedAt: now },
    });
    await tellRequester(
      'STAGE_REJECTED',
      `${part.partNumber} was not approved to move to ${move.toStageName}`,
      comment
    );
    return;
  }

  if (task.rule === WorkflowRule.ANY) {
    await skipRest({ seq: task.seq });
  } else {
    const left = await tx.partStageTask.count({
      where: { moveId: move.id, seq: task.seq, decision: TaskDecision.PENDING },
    });
    if (left > 0) return;
  }

  const lastSeq = Math.max(...move.tasks.map((t) => t.seq));
  if (task.seq < lastSeq) {
    const nextSeq = task.seq + 1;
    await tx.partStageMove.update({ where: { id: move.id }, data: { currentSeq: nextSeq } });
    await notifyApprovers(
      tx,
      part,
      move.toStageName ?? '',
      move.tasks.filter((t) => t.seq === nextSeq).map((t) => t.userId),
      actorId
    );
    return;
  }

  await tx.partStageMove.update({ where: { id: move.id }, data: { approvedAt: now } });
  const { track, current } = await onTrack(tx, part);
  const target = track.stages.find((stage) => stage.id === move.toStageId);
  const outcomes = target ? await evaluateChecks(tx, part, target.id) : [];
  if (!target || move.fromStageId !== current.id || blockingFailures(outcomes).length > 0) {
    await tellRequester(
      'STAGE_APPROVED',
      `${part.partNumber} is approved for ${move.toStageName}, but a check is not met`
    );
    return;
  }
  await enterStage(tx, part, target, {
    pendingId: move.id,
    kind: PartStageMoveKind.ADVANCE,
    trackName: track.name,
    actorId,
    reason: move.reason,
    checks: outcomes,
  });
  await tellRequester('STAGE_CHANGED', `${part.partNumber} moved to ${target.name}`);
}

// ---------------------------------------------------------------------------
// The inbox
// ---------------------------------------------------------------------------

export interface StageApprovalEntryDto {
  taskId: number;
  stepName: string;
  part: { id: number; partNumber: string; name: string };
  fromStage: string | null;
  toStage: string | null;
  requestedBy: { id: number; name: string };
  createdAt: string;
}

/**
 * Stage approvals this person can give right now, newest first. One query for /my-work and the
 * dashboard, which have disagreed about what is waiting before. `seq` is compared with the
 * current step here because Prisma cannot compare two columns in a `where`.
 */
export async function waitingStageApprovals(
  db: Db,
  user: AclUser
): Promise<StageApprovalEntryDto[]> {
  if (user.role === Role.VIEWER) return [];
  const tasks = await db.partStageTask.findMany({
    where: {
      userId: user.id,
      decision: TaskDecision.PENDING,
      move: {
        status: PartStageMoveStatus.PENDING,
        approvedAt: null,
        part: aclFilter('PART', user) as Prisma.PartWhereInput,
      },
    },
    orderBy: { id: 'desc' },
    take: 200,
    include: {
      move: {
        select: {
          currentSeq: true,
          fromStageName: true,
          toStageName: true,
          requestedBy: { select: { id: true, name: true } },
          part: { select: { id: true, partNumber: true, name: true } },
        },
      },
    },
  });
  return tasks
    .filter((task) => task.seq === task.move.currentSeq)
    .map((task) => ({
      taskId: task.id,
      stepName: task.stepName,
      part: task.move.part,
      fromStage: task.move.fromStageName,
      toStage: task.move.toStageName,
      requestedBy: task.move.requestedBy,
      createdAt: task.createdAt.toISOString(),
    }));
}
