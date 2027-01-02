/**
 * Part stages: configuring tracks, and moving parts along them (rules PS1-PS12).
 *
 * The rules live in lib/partStages.ts, because releases and part creation need them too. This
 * file is the surface: parsing, access, and what each reader is allowed to see.
 */
import { Request, Router } from 'express';
import {
  DocumentCategory,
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
import { prisma } from '../lib/prisma';
import { asyncHandler, HttpError, idParam } from '../lib/errors';
import { requireAuth } from '../middleware/auth';
import { requireAdmin } from '../middleware/rbac';
import { AclUser, aclFilter, assertCanRead, assertCanWrite, writableIds } from '../lib/acl';
import {
  addPartsToTrack,
  advancePart,
  CheckDto,
  decideStageTask,
  describeChecks,
  evaluateChecks,
  returnPart,
  setPartStage,
  startPart,
  withdrawMove,
} from '../lib/partStages';

const router = Router();
router.use(requireAuth);

const NAME_MAX = 60;
const REASON_MAX = 1000;
const MAX_STAGES = 20;
const MAX_PER_STAGE = 10;
const MAX_BULK = 20000;
const BULK_TIMEOUT_MS = 60000;

// ---------------------------------------------------------------------------
// DTO shapes (mirror frontend/src/api/types.ts exactly)
// ---------------------------------------------------------------------------

interface UserRefDto {
  id: number;
  name: string;
}

interface StageCheckDefDto {
  kind: PartStageCheckKind;
  blocking: boolean;
  documentCategory: DocumentCategory | null;
  regulation: Regulation | null;
}

interface StageApprovalDefDto {
  name: string;
  rule: WorkflowRule;
  role: Role | null;
  users: UserRefDto[];
}

interface PartStageDefDto {
  id: number;
  name: string;
  releasesAllowed: boolean;
  fromAnyStage: boolean;
  partCount: number;
  checks: StageCheckDefDto[];
  approvals: StageApprovalDefDto[];
}

interface PartTrackDto {
  id: number;
  name: string;
  description: string | null;
  active: boolean;
  categories: PartCategory[];
  stages: PartStageDefDto[];
  /** Parts in this track's categories that are not on any track. */
  unplacedCount: number;
}

interface StageRefDto {
  id: number;
  name: string;
}

interface PartStageViewDto {
  track: { id: number; name: string } | null;
  stages: (StageRefDto & { releasesAllowed: boolean })[];
  current: (StageRefDto & { enteredAt: string; releasesAllowed: boolean }) | null;
  /** Entry checks of the current stage that are not met now (rule PS10). */
  unmet: CheckDto[];
  next: {
    stage: StageRefDto;
    checks: CheckDto[];
    approvals: StageApprovalDefDto[];
    ready: boolean;
  } | null;
  /** Later stages reachable without going through the ones between. */
  shortcuts: StageRefDto[];
  pending: {
    toStage: string;
    requestedBy: UserRefDto;
    requestedAt: string;
    reason: string | null;
    approved: boolean;
    waitingFor: UserRefDto[];
    /** The caller's own undecided task on the current step, if any. */
    myTaskId: number | null;
    canWithdraw: boolean;
    steps: {
      name: string;
      rule: WorkflowRule;
      current: boolean;
      decisions: {
        user: UserRefDto;
        decision: TaskDecision;
        comment: string | null;
        decidedAt: string | null;
      }[];
    }[];
  } | null;
  history: {
    id: number;
    kind: PartStageMoveKind;
    status: PartStageMoveStatus;
    track: string;
    from: string | null;
    to: string | null;
    by: UserRefDto;
    reason: string | null;
    at: string;
    /** Who approved or rejected it, with what they wrote. */
    decisions: { user: { id: number; name: string }; decision: TaskDecision; comment: string | null }[];
  }[];
  /** Tracks this part could be started on. Empty once it is on one. */
  startable: { id: number; name: string; suggested: boolean }[];
  /** May this caller move the part at all. */
  canMove: boolean;
  canAdminister: boolean;
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

function aclUser(req: Request): AclUser {
  if (!req.user) throw new HttpError(401, 'Not authenticated');
  return { id: req.user.id, role: req.user.role };
}

function objectOf(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new HttpError(400, `${label} must be a JSON object`);
  }
  return value as Record<string, unknown>;
}

function arrayOf(value: unknown, label: string, max: number): unknown[] {
  if (!Array.isArray(value)) throw new HttpError(400, `${label} must be an array`);
  if (value.length > max) throw new HttpError(400, `${label} can hold at most ${max}`);
  return value;
}

function nameOf(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new HttpError(400, `${label} is required`);
  }
  const trimmed = value.trim();
  if (trimmed.length > NAME_MAX) {
    throw new HttpError(400, `${label} must be at most ${NAME_MAX} characters`);
  }
  return trimmed;
}

function textOf(value: unknown, label: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new HttpError(400, `${label} must be a string or null`);
  const trimmed = value.trim();
  if (trimmed.length > REASON_MAX) {
    throw new HttpError(400, `${label} must be at most ${REASON_MAX} characters`);
  }
  return trimmed === '' ? null : trimmed;
}

function reasonOf(value: unknown): string {
  const reason = textOf(value, 'reason');
  if (reason === null) throw new HttpError(400, 'reason is required');
  return reason;
}

function boolOf(value: unknown, label: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw new HttpError(400, `${label} must be a boolean`);
  return value;
}

function idOf(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0 || value > 2147483647) {
    throw new HttpError(400, `${label} must be a positive integer`);
  }
  return value;
}

function enumOf<T extends string>(value: unknown, all: Record<string, T>, label: string): T {
  if (typeof value !== 'string' || !(Object.values(all) as string[]).includes(value)) {
    throw new HttpError(400, `${label} must be one of ${Object.values(all).join(', ')}`);
  }
  return value as T;
}

interface StageInput {
  id: number | null;
  name: string;
  releasesAllowed: boolean;
  fromAnyStage: boolean;
  checks: StageCheckDefDto[];
  approvals: { name: string; rule: WorkflowRule; role: Role | null; userIds: number[] }[];
}

interface TrackInput {
  name: string;
  description: string | null;
  active: boolean;
  categories: PartCategory[];
  stages: StageInput[];
}

function parseTrack(raw: unknown): TrackInput {
  const body = objectOf(raw, 'Request body');
  const stages = arrayOf(body.stages, 'stages', MAX_STAGES).map((value, index): StageInput => {
    const label = `stages[${index}]`;
    const stage = objectOf(value, label);
    const checks = arrayOf(stage.checks ?? [], `${label}.checks`, MAX_PER_STAGE).map((c, i) => {
      const checkLabel = `${label}.checks[${i}]`;
      const check = objectOf(c, checkLabel);
      const kind = enumOf(check.kind, PartStageCheckKind, `${checkLabel}.kind`);
      return {
        kind,
        blocking: boolOf(check.blocking, `${checkLabel}.blocking`, true),
        documentCategory:
          kind === PartStageCheckKind.DOCUMENT_PRESENT
            ? enumOf(check.documentCategory, DocumentCategory, `${checkLabel}.documentCategory`)
            : null,
        regulation:
          kind === PartStageCheckKind.COMPLIANCE_DECLARED
            ? enumOf(check.regulation, Regulation, `${checkLabel}.regulation`)
            : null,
      };
    });
    const approvals = arrayOf(stage.approvals ?? [], `${label}.approvals`, MAX_PER_STAGE).map(
      (a, i) => {
        const stepLabel = `${label}.approvals[${i}]`;
        const step = objectOf(a, stepLabel);
        const role =
          step.role === undefined || step.role === null
            ? null
            : enumOf(step.role, Role, `${stepLabel}.role`);
        const userIds = [
          ...new Set(
            arrayOf(step.userIds ?? [], `${stepLabel}.userIds`, 50).map((id) =>
              idOf(id, `${stepLabel}.userIds`)
            )
          ),
        ];
        const name = nameOf(step.name, `${stepLabel}.name`);
        if (role === null && userIds.length === 0) {
          throw new HttpError(400, `Approval "${name}" needs a role or at least one person`);
        }
        if (role === Role.VIEWER) {
          throw new HttpError(400, 'Viewers cannot approve — choose ENGINEER or ADMIN');
        }
        return { name, rule: enumOf(step.rule ?? 'ANY', WorkflowRule, `${stepLabel}.rule`), role, userIds };
      }
    );
    return {
      id: stage.id === undefined || stage.id === null ? null : idOf(stage.id, `${label}.id`),
      name: nameOf(stage.name, `${label}.name`),
      releasesAllowed: boolOf(stage.releasesAllowed, `${label}.releasesAllowed`, true),
      fromAnyStage: boolOf(stage.fromAnyStage, `${label}.fromAnyStage`, false),
      checks,
      approvals,
    };
  });
  if (stages.length < 2) throw new HttpError(400, 'A track needs at least two stages');

  const seen = new Set<string>();
  for (const stage of stages) {
    const folded = stage.name.toLowerCase();
    if (seen.has(folded)) throw new HttpError(400, `Two stages are called "${stage.name}"`);
    seen.add(folded);
  }
  const ids = stages.flatMap((stage) => (stage.id === null ? [] : [stage.id]));
  if (new Set(ids).size !== ids.length) throw new HttpError(400, 'A stage is listed twice');

  // Refused rather than ignored: the admin would believe the first stage is guarded.
  const [first] = stages;
  if (first.checks.length > 0 || first.approvals.length > 0 || first.fromAnyStage) {
    throw new HttpError(
      400,
      `"${first.name}" is where parts start, so it cannot have checks or approvals`
    );
  }

  /*
   * A track nobody can finish. If every stage before this one forbids releases, no new part can
   * ever have the released revision this stage asks for. A part can also be stuck for reasons
   * only time reveals, which is what the administrator's "set stage" is for; this one is visible
   * in the definition itself.
   */
  for (const [index, stage] of stages.entries()) {
    const needsRelease = stage.checks.some(
      (check) => check.blocking && check.kind === PartStageCheckKind.HAS_RELEASED_REVISION
    );
    if (needsRelease && !stages.slice(0, index).some((earlier) => earlier.releasesAllowed)) {
      throw new HttpError(
        400,
        `"${stage.name}" requires a released revision, but no earlier stage allows releasing one`
      );
    }
  }

  return {
    name: nameOf(body.name, 'name'),
    description: textOf(body.description, 'description'),
    active: boolOf(body.active, 'active', true),
    categories: [
      ...new Set(
        arrayOf(body.categories ?? [], 'categories', 20).map((c) =>
          enumOf(c, PartCategory, 'categories')
        )
      ),
    ],
    stages,
  };
}

// ---------------------------------------------------------------------------
// Tracks
// ---------------------------------------------------------------------------

const approvalInclude = {
  orderBy: [{ seq: 'asc' as const }, { id: 'asc' as const }],
  include: {
    approvers: {
      orderBy: { id: 'asc' as const },
      include: { user: { select: { id: true, name: true } } },
    },
  },
};

const trackInclude = (readable: Prisma.PartWhereInput) =>
  ({
  categories: { orderBy: { id: 'asc' as const } },
  stages: {
    orderBy: [{ seq: 'asc' as const }, { id: 'asc' as const }],
    include: {
      checks: { orderBy: [{ seq: 'asc' as const }, { id: 'asc' as const }] },
      approvals: approvalInclude,
      _count: { select: { parts: { where: readable } } },
    },
  },
  }) satisfies Prisma.PartTrackInclude;

type ApprovalRow = Prisma.PartStageApprovalGetPayload<{ include: typeof approvalInclude.include }>;

const toApproval = (step: ApprovalRow): StageApprovalDefDto => ({
  name: step.name,
  rule: step.rule,
  role: step.role,
  users: step.approvers.map((a) => ({ id: a.user.id, name: a.user.name })),
});

/** The counts are of parts `user` may read: everybody may list tracks, and a total is a leak too. */
async function loadTracks(
  where: Prisma.PartTrackWhereInput,
  user: AclUser
): Promise<PartTrackDto[]> {
  const readable = aclFilter('PART', user) as Prisma.PartWhereInput;
  const tracks = await prisma.partTrack.findMany({
    where,
    orderBy: { name: 'asc' },
    include: trackInclude(readable),
  });
  const unplaced = await prisma.part.groupBy({
    by: ['category'],
    where: { stageId: null, ...readable },
    _count: { _all: true },
  });
  const unplacedByCategory = new Map(unplaced.map((row) => [row.category, row._count._all]));
  return tracks.map((track) => {
    const categories = track.categories.map((c) => c.category);
    return {
      id: track.id,
      name: track.name,
      description: track.description,
      active: track.active,
      categories,
      stages: track.stages.map((stage) => ({
        id: stage.id,
        name: stage.name,
        releasesAllowed: stage.releasesAllowed,
        fromAnyStage: stage.fromAnyStage,
        partCount: stage._count.parts,
        checks: stage.checks.map(({ kind, blocking, documentCategory, regulation }) => ({
          kind,
          blocking,
          documentCategory,
          regulation,
        })),
        approvals: stage.approvals.map(toApproval),
      })),
      unplacedCount: categories.reduce((sum, c) => sum + (unplacedByCategory.get(c) ?? 0), 0),
    };
  });
}

async function trackOrThrow(id: number, user: AclUser): Promise<PartTrackDto> {
  const [track] = await loadTracks({ id }, user);
  if (!track) throw new HttpError(404, 'Track not found');
  return track;
}

/** People and roles named by the approvals must be able to approve something. */
async function assertApproversUsable(tx: Prisma.TransactionClient, input: TrackInput) {
  const steps = input.stages.flatMap((stage) => stage.approvals);
  const ids = [...new Set(steps.flatMap((step) => step.userIds))];
  const users = await tx.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, role: true },
  });
  if (users.length !== ids.length) throw new HttpError(400, 'An approver no longer exists');
  const viewers = users.filter((user) => user.role === Role.VIEWER);
  if (viewers.length > 0) {
    throw new HttpError(
      400,
      `Viewers cannot approve — remove: ${viewers.map((user) => user.name).sort().join(', ')}`
    );
  }
  for (const role of new Set(steps.flatMap((step) => (step.role ? [step.role] : [])))) {
    if ((await tx.user.count({ where: { role } })) === 0) {
      const step = steps.find((candidate) => candidate.role === role && candidate.userIds.length === 0);
      if (step) {
        throw new HttpError(400, `Approval "${step.name}" has nobody: no user has the role ${role}`);
      }
    }
  }
}

/** Write a track's name, categories and stages. Assumes an exclusive lock on an existing track. */
async function writeTrack(
  tx: Prisma.TransactionClient,
  trackId: number,
  input: TrackInput
): Promise<void> {
  await assertApproversUsable(tx, input);

  const claimed = await tx.partTrackCategory.findMany({
    where: { category: { in: input.categories }, trackId: { not: trackId } },
    select: { category: true, track: { select: { name: true } } },
  });
  if (claimed.length > 0) {
    throw new HttpError(
      409,
      claimed
        .map((c) => `${c.category} parts already start on "${c.track.name}"`)
        .sort()
        .join('; ')
    );
  }

  const existing = await tx.partStage.findMany({
    where: { trackId },
    select: {
      id: true,
      name: true,
      _count: {
        select: {
          parts: true,
          movesTo: { where: { status: PartStageMoveStatus.PENDING } },
        },
      },
    },
  });
  const existingIds = new Set(existing.map((stage) => stage.id));
  const keptIds = new Set(input.stages.flatMap((stage) => (stage.id === null ? [] : [stage.id])));
  for (const id of keptIds) {
    if (!existingIds.has(id)) throw new HttpError(409, 'The track was changed concurrently — reload and try again');
  }
  const removed = existing.filter((stage) => !keptIds.has(stage.id));
  for (const stage of removed) {
    // Part.stageId is ON DELETE SET NULL: without this the parts would silently leave the track.
    if (stage._count.parts > 0) {
      const n = stage._count.parts;
      throw new HttpError(409, `${n} part${n === 1 ? ' is' : 's are'} in ${stage.name} — move ${n === 1 ? 'it' : 'them'} first`);
    }
    if (stage._count.movesTo > 0) {
      throw new HttpError(409, `A part is waiting for approval to move to ${stage.name}`);
    }
  }
  await tx.partStage.deleteMany({ where: { id: { in: removed.map((stage) => stage.id) } } });

  await tx.partTrackCategory.deleteMany({ where: { trackId } });
  await tx.partTrackCategory.createMany({
    data: input.categories.map((category) => ({ trackId, category })),
  });

  for (const [index, stage] of input.stages.entries()) {
    const data = {
      seq: index + 1,
      name: stage.name,
      releasesAllowed: stage.releasesAllowed,
      fromAnyStage: stage.fromAnyStage,
    };
    const stageId =
      stage.id === null
        ? (await tx.partStage.create({ data: { trackId, ...data }, select: { id: true } })).id
        : (await tx.partStage.update({ where: { id: stage.id }, data, select: { id: true } })).id;
    await tx.partStageCheck.deleteMany({ where: { stageId } });
    await tx.partStageCheck.createMany({
      data: stage.checks.map((check, i) => ({ stageId, seq: i + 1, ...check })),
    });
    await tx.partStageApproval.deleteMany({ where: { stageId } });
    for (const [i, step] of stage.approvals.entries()) {
      await tx.partStageApproval.create({
        data: {
          stageId,
          seq: i + 1,
          name: step.name,
          rule: step.rule,
          role: step.role,
          approvers: { create: step.userIds.map((userId) => ({ userId })) },
        },
      });
    }
  }
}

async function assertTrackNameFree(tx: Prisma.TransactionClient, name: string, exceptId?: number) {
  const clash = await tx.partTrack.findFirst({
    where: { name, ...(exceptId === undefined ? {} : { id: { not: exceptId } }) },
    select: { id: true },
  });
  if (clash) throw new HttpError(409, `A track named "${name}" already exists`);
}

router.get(
  '/part-tracks',
  asyncHandler(async (req, res) => {
    res.json(await loadTracks({}, aclUser(req)));
  })
);

router.post(
  '/part-tracks',
  asyncHandler(async (req, res) => {
    requireAdmin(req);
    const input = parseTrack(req.body);
    const id = await prisma.$transaction(async (tx) => {
      await assertTrackNameFree(tx, input.name);
      const track = await tx.partTrack.create({
        data: { name: input.name, description: input.description, active: input.active },
        select: { id: true },
      });
      await writeTrack(tx, track.id, input);
      return track.id;
    });
    res.status(201).json(await trackOrThrow(id, aclUser(req)));
  })
);

router.put(
  '/part-tracks/:id',
  asyncHandler(async (req, res) => {
    requireAdmin(req);
    const id = idParam(req.params.id);
    const input = parseTrack(req.body);
    await prisma.$transaction(async (tx) => {
      // Exclusive, against the shared form every move takes: no part can enter a stage that is
      // being deleted here.
      await tx.$queryRaw`SELECT id FROM "PartTrack" WHERE id = ${id}::int FOR UPDATE`;
      const track = await tx.partTrack.findUnique({ where: { id }, select: { id: true } });
      if (!track) throw new HttpError(404, 'Track not found');
      await assertTrackNameFree(tx, input.name, id);
      await tx.partTrack.update({
        where: { id },
        data: { name: input.name, description: input.description, active: input.active },
      });
      await writeTrack(tx, id, input);
    });
    res.json(await trackOrThrow(id, aclUser(req)));
  })
);

router.delete(
  '/part-tracks/:id',
  asyncHandler(async (req, res) => {
    requireAdmin(req);
    const id = idParam(req.params.id);
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PartTrack" WHERE id = ${id}::int FOR UPDATE`;
      const track = await tx.partTrack.findUnique({ where: { id }, select: { name: true } });
      if (!track) throw new HttpError(404, 'Track not found');
      const parts = await tx.part.count({ where: { stage: { trackId: id } } });
      if (parts > 0) {
        throw new HttpError(
          409,
          `${parts} part${parts === 1 ? ' is' : 's are'} on "${track.name}" — turn it off instead, or take them off first`
        );
      }
      await tx.partTrack.delete({ where: { id } });
    });
    res.status(204).end();
  })
);

/** Add existing parts: either the ones named, or every unplaced part in the track's categories. */
router.post(
  '/part-tracks/:id/parts',
  asyncHandler(async (req, res) => {
    requireAdmin(req);
    const id = idParam(req.params.id);
    const user = aclUser(req);
    const body = objectOf(req.body, 'Request body');
    const stageId = idOf(body.stageId, 'stageId');
    const reason = textOf(body.reason, 'reason');
    const named =
      body.partIds === undefined
        ? null
        : arrayOf(body.partIds, 'partIds', MAX_BULK).map((value) => idOf(value, 'partIds'));

    const track = await prisma.partTrack.findUnique({
      where: { id },
      select: { categories: true, stages: { select: { id: true } } },
    });
    if (!track) throw new HttpError(404, 'Track not found');
    if (!track.stages.some((stage) => stage.id === stageId)) {
      throw new HttpError(400, 'That stage is not on this track');
    }
    const partIds =
      named ??
      (
        await prisma.part.findMany({
          where: { stageId: null, category: { in: track.categories.map((c) => c.category) } },
          orderBy: { id: 'asc' },
          take: MAX_BULK,
          select: { id: true },
        })
      ).map((part) => part.id);

    const result = await prisma.$transaction((tx) => addPartsToTrack(tx, partIds, stageId, reason, user.id), {
      timeout: BULK_TIMEOUT_MS,
    });
    res.json(result);
  })
);

// ---------------------------------------------------------------------------
// One part
// ---------------------------------------------------------------------------

async function partStageView(partId: number, req: Request): Promise<PartStageViewDto> {
  const user = aclUser(req);
  const part = await prisma.part.findFirst({
    where: { id: partId, ...(aclFilter('PART', user) as Prisma.PartWhereInput) },
    select: {
      id: true,
      category: true,
      stageEnteredAt: true,
      stage: {
        include: {
          track: {
            include: {
              stages: {
                orderBy: [{ seq: 'asc' }, { id: 'asc' }],
                include: { approvals: approvalInclude },
              },
            },
          },
        },
      },
    },
  });
  if (!part) throw new HttpError(404, 'Part not found');

  const moves = await prisma.partStageMove.findMany({
    where: { partId },
    orderBy: { id: 'desc' },
    take: 100,
    include: {
      requestedBy: { select: { id: true, name: true } },
      tasks: {
        orderBy: [{ seq: 'asc' }, { id: 'asc' }],
        include: { user: { select: { id: true, name: true } } },
      },
    },
  });

  // Role and item access are separate gates on a write, and a button that checks only one of them
  // is a button that answers 403 (the lesson of rule RR1).
  const roleMayWrite = user.role !== Role.VIEWER;
  const canMove = roleMayWrite && (await writableIds('PART', [partId], user)).has(partId);
  // With no track there is nothing to set, and nothing about stages may show (PS1).
  const canAdminister =
    roleMayWrite &&
    user.role === Role.ADMIN &&
    (part.stage !== null || (await prisma.partTrack.count()) > 0);

  const stages = part.stage?.track.stages ?? [];
  const position = stages.findIndex((stage) => stage.id === part.stage?.id);
  const pendingMove = moves.find((move) => move.status === PartStageMoveStatus.PENDING) ?? null;
  const nextStage = pendingMove
    ? stages.find((stage) => stage.id === pendingMove.toStageId)
    : position >= 0
      ? stages[position + 1]
      : undefined;

  const [nextChecks, entryChecks] = await Promise.all([
    nextStage ? evaluateChecks(prisma, part, nextStage.id) : Promise.resolve([]),
    part.stage ? evaluateChecks(prisma, part, part.stage.id) : Promise.resolve([]),
  ]);
  const [next, unmet] = await Promise.all([
    describeChecks(nextChecks, user),
    describeChecks(entryChecks.filter((check) => !check.ok), user),
  ]);

  const startable =
    part.stage || !canMove
      ? []
      : (
          await prisma.partTrack.findMany({
            where: { active: true },
            orderBy: { name: 'asc' },
            select: { id: true, name: true, categories: { select: { category: true } } },
          })
        ).map((track) => ({
          id: track.id,
          name: track.name,
          suggested: track.categories.some((c) => c.category === part.category),
        }));

  let pending: PartStageViewDto['pending'] = null;
  if (pendingMove) {
    const onStep = pendingMove.tasks.filter(
      (task) => task.seq === pendingMove.currentSeq && task.decision === TaskDecision.PENDING
    );
    const seqs = [...new Set(pendingMove.tasks.map((task) => task.seq))];
    pending = {
      toStage: pendingMove.toStageName ?? '',
      requestedBy: pendingMove.requestedBy,
      requestedAt: pendingMove.createdAt.toISOString(),
      reason: pendingMove.reason,
      approved: pendingMove.approvedAt !== null,
      waitingFor: onStep.map((task) => task.user),
      myTaskId: roleMayWrite ? (onStep.find((task) => task.userId === user.id)?.id ?? null) : null,
      canWithdraw: canMove && (pendingMove.requestedById === user.id || user.role === Role.ADMIN),
      steps: seqs.map((seq) => {
        const tasks = pendingMove.tasks.filter((task) => task.seq === seq);
        return {
          name: tasks[0].stepName,
          rule: tasks[0].rule,
          current: pendingMove.approvedAt === null && seq === pendingMove.currentSeq,
          decisions: tasks.map((task) => ({
            user: task.user,
            decision: task.decision,
            comment: task.comment,
            decidedAt: task.decidedAt?.toISOString() ?? null,
          })),
        };
      }),
    };
  }

  return {
    track: part.stage ? { id: part.stage.track.id, name: part.stage.track.name } : null,
    stages: stages.map(({ id, name, releasesAllowed }) => ({ id, name, releasesAllowed })),
    current:
      part.stage && part.stageEnteredAt
        ? {
            id: part.stage.id,
            name: part.stage.name,
            enteredAt: part.stageEnteredAt.toISOString(),
            releasesAllowed: part.stage.releasesAllowed,
          }
        : null,
    unmet,
    next: nextStage
      ? {
          stage: { id: nextStage.id, name: nextStage.name },
          checks: next,
          approvals: nextStage.approvals.map(toApproval),
          ready: next.every((check) => check.ok || !check.blocking),
        }
      : null,
    shortcuts: pendingMove
      ? []
      : stages
          .slice(position + 2)
          .filter((stage) => position >= 0 && stage.fromAnyStage)
          .map(({ id, name }) => ({ id, name })),
    pending,
    history: moves
      .filter((move) => move.status !== PartStageMoveStatus.PENDING)
      .map((move) => ({
        id: move.id,
        kind: move.kind,
        status: move.status,
        track: move.trackName,
        from: move.fromStageName,
        to: move.toStageName,
        by: move.requestedBy,
        reason: move.reason,
        at: (move.completedAt ?? move.createdAt).toISOString(),
        decisions: move.tasks
          .filter(
            (task) =>
              task.decision === TaskDecision.APPROVED || task.decision === TaskDecision.REJECTED
          )
          .map(({ user: by, decision, comment }) => ({ user: by, decision, comment })),
      })),
    startable,
    canMove,
    canAdminister,
  };
}

router.get(
  '/parts/:id/stage',
  asyncHandler(async (req, res) => {
    res.json(await partStageView(idParam(req.params.id), req));
  })
);

router.post(
  '/parts/:id/stage/start',
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    const user = aclUser(req);
    await assertCanWrite('PART', id, user);
    const body = objectOf(req.body ?? {}, 'Request body');
    const trackId = body.trackId === undefined || body.trackId === null ? null : idOf(body.trackId, 'trackId');
    await prisma.$transaction((tx) => startPart(tx, id, trackId, user.id));
    res.json(await partStageView(id, req));
  })
);

router.post(
  '/parts/:id/stage/advance',
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    const user = aclUser(req);
    await assertCanWrite('PART', id, user);
    const body = objectOf(req.body ?? {}, 'Request body');
    const toStageId =
      body.toStageId === undefined || body.toStageId === null ? null : idOf(body.toStageId, 'toStageId');
    const reason = textOf(body.reason, 'reason');
    // The failed checks come back instead of being thrown, so the names in the message can be
    // resolved for this reader after the transaction has let go of its locks.
    const result = await prisma.$transaction((tx) => advancePart(tx, id, toStageId, reason, user.id));
    if (result.failed) {
      const failed = await describeChecks(result.failed, user);
      throw new HttpError(409, `Cannot move: ${failed.map((check) => check.detail).join('; ')}`);
    }
    res.json(await partStageView(id, req));
  })
);

router.post(
  '/parts/:id/stage/return',
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    const user = aclUser(req);
    await assertCanWrite('PART', id, user);
    const body = objectOf(req.body, 'Request body');
    const toStageId = idOf(body.toStageId, 'toStageId');
    const reason = reasonOf(body.reason);
    await prisma.$transaction((tx) => returnPart(tx, id, toStageId, reason, user));
    res.json(await partStageView(id, req));
  })
);

router.post(
  '/parts/:id/stage/withdraw',
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    const user = aclUser(req);
    await assertCanWrite('PART', id, user);
    await prisma.$transaction((tx) => withdrawMove(tx, id, user));
    res.json(await partStageView(id, req));
  })
);

/** Administrator: any stage of any track, or null to take the part off. Skips the checks. */
router.put(
  '/parts/:id/stage',
  asyncHandler(async (req, res) => {
    requireAdmin(req);
    const id = idParam(req.params.id);
    const user = aclUser(req);
    await assertCanRead('PART', id, user);
    const body = objectOf(req.body, 'Request body');
    if (body.stageId === undefined) throw new HttpError(400, 'stageId is required (null to take the part off its track)');
    const stageId = body.stageId === null ? null : idOf(body.stageId, 'stageId');
    const reason = reasonOf(body.reason);
    await prisma.$transaction((tx) => setPartStage(tx, id, stageId, reason, user.id));
    res.json(await partStageView(id, req));
  })
);

router.post(
  '/part-stage-tasks/:id/decision',
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    const user = aclUser(req);
    // Scoped through the part: an approver who can no longer read it cannot decide it, and is
    // told nothing about it.
    const task = await prisma.partStageTask.findFirst({
      where: { id, move: { part: aclFilter('PART', user) as Prisma.PartWhereInput } },
      select: { id: true, moveId: true, seq: true, rule: true, userId: true, move: { select: { partId: true } } },
    });
    if (!task) throw new HttpError(404, 'Approval not found');
    if (task.userId !== user.id) throw new HttpError(403, 'Only the assigned person can decide this');
    // A key acts as the person who created it, and an approval is that person's word.
    if (req.apiKeyAuth) throw new HttpError(403, 'An API key cannot approve on somebody’s behalf');

    const body = objectOf(req.body, 'Request body');
    if (body.decision !== 'approve' && body.decision !== 'reject') {
      throw new HttpError(400, "decision must be 'approve' or 'reject'");
    }
    const decision = body.decision;
    const comment = textOf(body.comment, 'comment');
    await prisma.$transaction((tx) =>
      decideStageTask(tx, { ...task, partId: task.move.partId }, decision, comment, user.id)
    );
    res.json(await partStageView(task.move.partId, req));
  })
);

export default router;
