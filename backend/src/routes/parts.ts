import { Request, Router } from 'express';
import {
  AttributeType,
  EcnStatus,
  Lifecycle,
  PartCategory,
  Prisma,
  SignedEntityType,
} from '@prisma/client';
import { prisma } from '../lib/prisma';
import { asyncHandler, HttpError, idParam } from '../lib/errors';
import { requireAuth } from '../middleware/auth';
import {
  aclFilter,
  assertCanRead,
  assertCanWrite,
  visibleIds,
  REDACTED,
  type AclUser,
} from '../lib/acl';
import { assertStagesAllowRelease, startOnDefaultTrack } from '../lib/partStages';
import { pinChildRevisions, escapeLike, generatePartNumber, nextRevisionLabel, withNumberLock } from '../lib/plm';
import { assertSignaturesComplete } from './signatures';
import { emitEvent } from '../lib/webhooks';

const router = Router();
router.use(requireAuth);

// ---------------------------------------------------------------------------
// Response DTO shapes (mirror frontend/src/api/types.ts exactly)
// ---------------------------------------------------------------------------

interface UserRefDto {
  id: number;
  name: string;
}

/**
 * A user ref with a contact address. Wider than `UserRefDto` and used for the RELEASER alone:
 * a release is read about months later by somebody who needs to go and ask why it was made,
 * and in a company with two people called Chen a bare display name reaches neither of them.
 */
interface UserContactDto extends UserRefDto {
  email: string;
}

/** The target of a part's replacement pointer — what a "use this instead" link needs. */
interface PartLinkDto {
  id: number;
  partNumber: string;
  name: string;
}

interface RevisionRefDto {
  id: number;
  revision: string;
  lifecycle: Lifecycle;
}

interface PartRefDto {
  id: number;
  partNumber: string;
  name: string;
  category: PartCategory;
  uom: string;
}

interface PartSummaryDto extends PartRefDto {
  description: string | null;
  createdAt: string;
  createdBy: UserRefDto;
  latestRevision: RevisionRefDto | null;
  revisionCount: number;
  /** Where the part is on its track; null when it is not on one (rule PS1). */
  stage: { id: number; name: string } | null;
  /**
   * Where to go instead. On the SUMMARY and not only the detail payload, because the screen
   * that most needs it is a list: a search that turns up four obsolete parts is useless unless
   * it also says what replaced each one.
   *
   * REDACTED rather than omitted when the replacement is restricted (rule X4). "Superseded, by
   * something you cannot see" still tells the reader to stop using this part, which a silent
   * null does not — it reads as "still current".
   */
  supersededByPart: PartLinkDto | typeof REDACTED | null;
  supersessionNote: string | null;
}

interface RevisionSummaryDto {
  id: number;
  revision: string;
  lifecycle: Lifecycle;
  changeNote: string | null;
  createdAt: string;
  releasedAt: string | null;
  /** When it takes effect, where that is not the moment it was released. */
  effectiveFrom: string | null;
  createdBy: UserRefDto;
  releasedBy: UserContactDto | null;
}

interface AttributeDefDto {
  id: number;
  category: PartCategory;
  name: string;
  label: string;
  type: AttributeType;
  /** Choices for LIST attributes; empty otherwise. */
  options: string[];
  required: boolean;
  sortOrder: number;
}

interface PartAttributeDto {
  def: AttributeDefDto;
  value: string | null;
}

interface PartDetailDto extends PartSummaryDto {
  revisions: RevisionSummaryDto[];
  unitCost: number | null;
  attributes: PartAttributeDto[];
}

interface RevisionDetailDto {
  id: number;
  partId: number;
  revision: string;
  lifecycle: Lifecycle;
  changeNote: string | null;
  createdAt: string;
  releasedAt: string | null;
  effectiveFrom: string | null;
  createdBy: UserRefDto;
  releasedBy: UserContactDto | null;
  part: PartRefDto;
  bomLineCount: number;
  hasProcessPlan: boolean;
  ecn: { id: number; ecnNumber: string; status: EcnStatus } | null;
}

interface PagedDto<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

// ---------------------------------------------------------------------------
// Access control helpers (rule X3)
// ---------------------------------------------------------------------------

/**
 * The ACL principal for this request. Separate from `currentUserId` because access control
 * needs the role as well, and the acl module deliberately accepts nothing wider than the two
 * fields it uses.
 */
function aclUser(req: Request): AclUser {
  if (!req.user) throw new HttpError(401, 'Not authenticated');
  return { id: req.user.id, role: req.user.role };
}

/**
 * `aclFilter` is typed as `object` so one fragment serves all five protected models; these
 * wrappers name the model at the single point that knows which one is being filtered, so a
 * fragment can never be dropped into the wrong `where` unnoticed.
 */
function partAcl(user: AclUser): Prisma.PartWhereInput {
  return aclFilter('PART', user) as Prisma.PartWhereInput;
}

function ecnAcl(user: AclUser): Prisma.EcnWhereInput {
  return aclFilter('ECN', user) as Prisma.EcnWhereInput;
}

/**
 * A PartRevision carries no grants of its own — it inherits its part's — so every revision
 * route resolves the revision *through* the part's read filter.
 *
 * Why not load the revision and then `assertCanRead('PART', partId)`: that answers
 * 'Part not found' for a revision whose part is restricted, while a genuinely missing revision
 * id answers 'Revision not found'. The difference between the two messages is an existence
 * oracle for revision ids, so both cases must fail identically.
 */
async function readableRevisionOrThrow(
  revisionId: number,
  user: AclUser
): Promise<{ id: number; partId: number }> {
  const revision = await prisma.partRevision.findFirst({
    where: { id: revisionId, part: partAcl(user) },
    select: { id: true, partId: true },
  });
  if (!revision) throw new HttpError(404, 'Revision not found');
  return revision;
}

/**
 * Read gate first, then the write gate on the owning part: a 403 is only ever shown to someone
 * who has already been told the revision exists.
 */
async function writableRevisionOrThrow(
  revisionId: number,
  user: AclUser
): Promise<{ id: number; partId: number }> {
  const revision = await readableRevisionOrThrow(revisionId, user);
  await assertCanWrite('PART', revision.partId, user);
  return revision;
}

// ---------------------------------------------------------------------------
// Fetch helpers + mappers
// ---------------------------------------------------------------------------

async function fetchPartDetail(id: number) {
  return prisma.part.findUnique({
    where: { id },
    include: {
      createdBy: { select: { id: true, name: true } },
      supersededByPart: { select: { id: true, partNumber: true, name: true } },
      stage: { select: { id: true, name: true } },
      revisions: {
        orderBy: { id: 'desc' },
        include: {
          createdBy: { select: { id: true, name: true } },
          releasedBy: { select: { id: true, name: true, email: true } },
        },
      },
      attributeValues: { select: { attributeDefId: true, value: true } },
    },
  });
}

async function getPartDetailOrThrow(id: number) {
  const part = await fetchPartDetail(id);
  if (!part) throw new HttpError(404, 'Part not found');
  return part;
}

async function fetchRevisionDetail(id: number, user: AclUser) {
  return prisma.partRevision.findUnique({
    where: { id },
    include: {
      createdBy: { select: { id: true, name: true } },
      releasedBy: { select: { id: true, name: true, email: true } },
      part: true,
      // Counts every line on this revision's BOM, including lines whose child part is
      // restricted. That is deliberate: the BOM itself returns those lines as redacted nodes
      // (rule X4), so a filtered count here would contradict the list it labels.
      _count: { select: { bomLines: true } },
      processPlan: { select: { id: true } },
      ecnItemsTo: {
        // The ECN link is a nested read of a protected type, and an `include` carries no
        // filter of its own — without this a restricted ECN is named on every revision it
        // touches. Filtered rather than redacted because the field is a single reference with
        // no quantity to keep honest: the caller gets their newest visible link, or null.
        where: { ecn: ecnAcl(user) },
        orderBy: { id: 'desc' as const },
        select: { ecn: { select: { id: true, ecnNumber: true, status: true } } },
      },
    },
  });
}

async function getRevisionDetailOrThrow(id: number, user: AclUser) {
  const revision = await fetchRevisionDetail(id, user);
  if (!revision) throw new HttpError(404, 'Revision not found');
  return revision;
}

type PartSummaryRow = {
  id: number;
  partNumber: string;
  name: string;
  description: string | null;
  category: PartCategory;
  uom: string;
  createdAt: Date;
  createdBy: { id: number; name: string };
  /** Must be ordered newest first (highest id first). */
  revisions: { id: number; revision: string; lifecycle: Lifecycle }[];
  stage: { id: number; name: string } | null;
  supersessionNote: string | null;
  /*
   * Both the id and the relation, and neither optional. The id is what the visibility question
   * is asked about, and a row type that let a query bring the relation without the id (or the
   * other way round) would render "not superseded" for a part that is.
   */
  supersededByPartId: number | null;
  supersededByPart: { id: number; partNumber: string; name: string } | null;
};

/**
 * The subset of these parts' replacement targets the caller may see, in ONE query.
 *
 * A replacement is another part, and a part can be restricted (rule X1), so the pointer has to
 * be labelled before it is rendered. Asked once for the whole page rather than per row:
 * `assertCanRead` would be a query per part AND it throws, where this must only label (rule
 * X4). `visibleIds` short-circuits an empty list, so a page with nothing superseded — the
 * common case — costs no query at all.
 */
async function visibleSupersessionTargets(
  parts: { supersededByPartId: number | null }[],
  user: AclUser
): Promise<Set<number>> {
  const ids = parts.map((p) => p.supersededByPartId).filter((id): id is number => id !== null);
  return visibleIds('PART', ids, user);
}

/**
 * The visibility set is a REQUIRED argument rather than something this mapper looks up for
 * itself: a signature a caller could forget would quietly publish a restricted part's number
 * from every list that happens to contain a superseded part.
 */
function toPartSummary(part: PartSummaryRow, visibleTargets: Set<number>): PartSummaryDto {
  const latest = part.revisions.length > 0 ? part.revisions[0] : null;
  return {
    id: part.id,
    partNumber: part.partNumber,
    name: part.name,
    category: part.category,
    uom: part.uom,
    description: part.description,
    createdAt: part.createdAt.toISOString(),
    createdBy: { id: part.createdBy.id, name: part.createdBy.name },
    latestRevision: latest
      ? { id: latest.id, revision: latest.revision, lifecycle: latest.lifecycle }
      : null,
    revisionCount: part.revisions.length,
    stage: part.stage,
    supersededByPart: part.supersededByPart
      ? visibleTargets.has(part.supersededByPart.id)
        ? {
            id: part.supersededByPart.id,
            partNumber: part.supersededByPart.partNumber,
            name: part.supersededByPart.name,
          }
        : { ...REDACTED }
      : null,
    /*
     * Not redacted with the pointer. The note is free text written on THIS part by somebody who
     * could already write it, like `description` beside it — it is not an identity this handler
     * derived from a restricted row, and blanking a part's own field on another part's grants
     * would hide the one sentence explaining a part the reader can see.
     */
    supersessionNote: part.supersessionNote,
  };
}

type PartDetailRow = NonNullable<Awaited<ReturnType<typeof fetchPartDetail>>>;

/** Parse the stored options JSON into a string[] — only meaningful for LIST defs. */
function parseAttributeOptions(def: { type: AttributeType; options: string | null }): string[] {
  if (def.type !== AttributeType.LIST || !def.options) return [];
  try {
    const parsed: unknown = JSON.parse(def.options);
    return Array.isArray(parsed) ? parsed.filter((o): o is string => typeof o === 'string') : [];
  } catch {
    return [];
  }
}

async function toPartDetail(part: PartDetailRow, user: AclUser): Promise<PartDetailDto> {
  const [defs, visibleTargets] = await Promise.all([
    prisma.attributeDef.findMany({
      where: { category: part.category },
      orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }],
    }),
    visibleSupersessionTargets([part], user),
  ]);
  const valueByDefId = new Map(part.attributeValues.map((v) => [v.attributeDefId, v.value]));
  return {
    ...toPartSummary(part, visibleTargets),
    revisions: part.revisions.map((rev) => ({
      id: rev.id,
      revision: rev.revision,
      lifecycle: rev.lifecycle,
      changeNote: rev.changeNote,
      createdAt: rev.createdAt.toISOString(),
      releasedAt: rev.releasedAt ? rev.releasedAt.toISOString() : null,
      effectiveFrom: rev.effectiveFrom ? rev.effectiveFrom.toISOString() : null,
      createdBy: { id: rev.createdBy.id, name: rev.createdBy.name },
      releasedBy: rev.releasedBy
        ? { id: rev.releasedBy.id, name: rev.releasedBy.name, email: rev.releasedBy.email }
        : null,
    })),
    unitCost: part.unitCost,
    attributes: defs.map((def) => ({
      def: {
        id: def.id,
        category: def.category,
        name: def.name,
        label: def.label,
        type: def.type,
        options: parseAttributeOptions(def),
        required: def.required,
        sortOrder: def.sortOrder,
      },
      value: valueByDefId.get(def.id) ?? null,
    })),
  };
}

type RevisionDetailRow = NonNullable<Awaited<ReturnType<typeof fetchRevisionDetail>>>;

function toRevisionDetail(rev: RevisionDetailRow): RevisionDetailDto {
  return {
    id: rev.id,
    partId: rev.partId,
    revision: rev.revision,
    lifecycle: rev.lifecycle,
    changeNote: rev.changeNote,
    createdAt: rev.createdAt.toISOString(),
    releasedAt: rev.releasedAt ? rev.releasedAt.toISOString() : null,
    effectiveFrom: rev.effectiveFrom ? rev.effectiveFrom.toISOString() : null,
    createdBy: { id: rev.createdBy.id, name: rev.createdBy.name },
    releasedBy: rev.releasedBy
      ? { id: rev.releasedBy.id, name: rev.releasedBy.name, email: rev.releasedBy.email }
      : null,
    part: {
      id: rev.part.id,
      partNumber: rev.part.partNumber,
      name: rev.part.name,
      category: rev.part.category,
      uom: rev.part.uom,
    },
    bomLineCount: rev._count.bomLines,
    hasProcessPlan: rev.processPlan !== null,
    ecn: (() => {
      // A revision can appear on several ECNs over time (e.g. after a cancel);
      // an active ECN wins, otherwise the newest link.
      const links = rev.ecnItemsTo.map((item) => item.ecn);
      const active = links.find(
        (ecn) =>
          ecn.status === EcnStatus.DRAFT ||
          ecn.status === EcnStatus.IN_REVIEW ||
          ecn.status === EcnStatus.APPROVED
      );
      const chosen = active ?? links[0] ?? null;
      return chosen
        ? { id: chosen.id, ecnNumber: chosen.ecnNumber, status: chosen.status }
        : null;
    })(),
  };
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function currentUserId(req: Request): number {
  if (!req.user) throw new HttpError(401, 'Not authenticated');
  return req.user.id;
}

function requireBody(req: Request): Record<string, unknown> {
  const body: unknown = req.body;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new HttpError(400, 'Request body must be a JSON object');
  }
  return body as Record<string, unknown>;
}

function requiredString(body: Record<string, unknown>, field: string): string {
  const value = body[field];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new HttpError(400, `${field} is required and must be a non-empty string`);
  }
  return value.trim();
}

/** Returns undefined when absent; 400 when present but not a string. */
function optionalString(body: Record<string, unknown>, field: string): string | undefined {
  const value = body[field];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new HttpError(400, `${field} must be a string`);
  return value;
}

/** Returns undefined when absent; null allowed; 400 on any other non-string. */
function optionalNullableString(
  body: Record<string, unknown>,
  field: string
): string | null | undefined {
  const value = body[field];
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') throw new HttpError(400, `${field} must be a string or null`);
  return value;
}

function parseCategory(value: unknown): PartCategory {
  if (typeof value !== 'string' || !(Object.values(PartCategory) as string[]).includes(value)) {
    throw new HttpError(400, 'Invalid category');
  }
  return value as PartCategory;
}

/** Normalize an optional/nullable description-style value: blank → null. */
function normalizeNullable(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function parsePositiveInt(value: unknown, label: string, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || value.trim() === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, `Invalid ${label}`);
  return n;
}

/** Returns null for absent or null; 400 when present and not a parseable ISO date. */
function parseDate(value: unknown, label: string): Date | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new HttpError(400, `${label} must be an ISO date or null`);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new HttpError(400, `${label} is not a valid date`);
  return date;
}

/**
 * Returns undefined when the key is absent, null when it is null, otherwise a positive int32.
 *
 * The three cases are kept apart because they mean three different things to a supersession
 * pointer: leave it alone, clear it, point it somewhere.
 */
function optionalNullablePartId(
  body: Record<string, unknown>,
  field: string
): number | null | undefined {
  if (!(field in body)) return undefined;
  const value = body[field];
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0 || value > 2147483647) {
    throw new HttpError(400, `${field} must be a positive whole number or null`);
  }
  return value;
}

/** Returns undefined when absent; null allowed; otherwise a finite number >= 0 (400). */
function parseOptionalUnitCost(body: Record<string, unknown>): number | null | undefined {
  if (!('unitCost' in body)) return undefined;
  const value = body.unitCost;
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new HttpError(400, 'unitCost must be a non-negative number or null');
  }
  return value;
}

const PART_NUMBER_RE = /^[A-Za-z0-9._-]+$/;

/**
 * How far the replacement chain is walked before the request gives up on it.
 *
 * A BACKSTOP, not the cycle check. The visited set below is what catches a loop, including one
 * that was ALREADY in the data — written before this check existed, or by an import or a
 * restore — because such a loop need not pass through the part being changed, and comparing
 * each hop against that part alone would never notice `B -> C -> B`. This cap is what remains
 * for the other case: a chain that is genuinely acyclic and absurdly long. Fifty generations of
 * one part number is not a lineage anybody is maintaining deliberately, and walking it is one
 * serial query per hop.
 */
const SUPERSESSION_MAX_HOPS = 50;

/** Part numbers for a chain, with the ones the caller may not see replaced (rule X4). */
async function namedChain(
  chain: { id: number; partNumber: string }[],
  user: AclUser
): Promise<string[]> {
  const visible = await visibleIds(
    'PART',
    chain.map((p) => p.id),
    user
  );
  return chain.map((p) => (visible.has(p.id) ? p.partNumber : REDACTED.partNumber));
}

/**
 * Check a replacement pointer before it is written: not the part itself, readable, terminating.
 *
 * CHAINS ARE THE POINT, so only a return to `part` is refused. A -> B -> C is how a lineage
 * really evolves, and pointing at a part that is itself already obsolete is what makes the
 * third link; refusing that would force everyone to re-point every historical part at the
 * newest one by hand, which nobody does, so the chain would simply go unrecorded.
 *
 * The walk is deliberately NOT acl-filtered. A loop that passes through a part the caller
 * cannot see is still a loop, and filtering those hops away would mean the people with the
 * narrowest access are the only ones able to create one. Only the NAMES in the refusal are
 * redacted.
 */
async function assertSupersessionTargetOk(
  db: Prisma.TransactionClient,
  part: { id: number; partNumber: string },
  targetId: number,
  user: AclUser
): Promise<void> {
  if (targetId === part.id) {
    throw new HttpError(400, `Cannot supersede: ${part.partNumber} cannot replace itself`);
  }
  // Missing and restricted answer identically, copied from every other read of a part: which
  // of the two it is would otherwise be an existence oracle for part ids (rule X3).
  await assertCanRead('PART', targetId, user);

  const chain: { id: number; partNumber: string }[] = [];
  const seen = new Set<number>();
  let cursor: number | null = targetId;
  let overran = false;
  let loopedAt: number | null = null;
  while (cursor !== null) {
    /*
     * A hop we have already stood on. This is a loop that does NOT pass through `part` — the
     * `hop.id === part.id` test below cannot see it — so it is a loop somebody else's write
     * left behind. Caught here rather than by the hop cap so the refusal can name the part
     * that repeats, instead of printing the same two numbers twenty-five times.
     */
    if (seen.has(cursor)) {
      loopedAt = cursor;
      break;
    }
    if (chain.length === SUPERSESSION_MAX_HOPS) {
      overran = true;
      break;
    }
    seen.add(cursor);
    const hop: { id: number; partNumber: string; supersededByPartId: number | null } | null =
      await db.part.findUnique({
        where: { id: cursor },
        select: { id: true, partNumber: true, supersededByPartId: true },
      });
    // Deleted from under the pointer that named it. Nothing further to check, and that dangling
    // pointer is the other part's problem, not this request's.
    if (!hop) break;
    chain.push({ id: hop.id, partNumber: hop.partNumber });
    if (hop.id === part.id) {
      const named = await namedChain(chain, user);
      throw new HttpError(
        409,
        `Cannot supersede: ${named.join(' -> ')} already leads back to ${part.partNumber} — ` +
          'a replacement chain has to end somewhere'
      );
    }
    cursor = hop.supersededByPartId;
  }
  if (loopedAt !== null) {
    const named = await namedChain(chain, user);
    const repeatAt = chain.findIndex((hop) => hop.id === loopedAt);
    throw new HttpError(
      409,
      `Cannot supersede: the replacement chain from ${named[0]} already contains a loop ` +
        `(${named.join(' -> ')} -> ${named[repeatAt]}) — untangle that chain before pointing ` +
        'another part into it'
    );
  }
  if (overran) {
    const named = await namedChain(chain, user);
    throw new HttpError(
      409,
      `Cannot supersede: the replacement chain from ${named[0]} passes through more than ` +
        `${SUPERSESSION_MAX_HOPS} parts (${named.join(' -> ')}) — untangle that chain before ` +
        'pointing another part into it'
    );
  }
}

// ---------------------------------------------------------------------------
// GET /parts — list with filters + pagination (rule 10)
// ---------------------------------------------------------------------------

router.get(
  '/parts',
  asyncHandler(async (req, res) => {
    const user = aclUser(req);
    const page = parsePositiveInt(req.query.page, 'page', 1);
    let pageSize = parsePositiveInt(req.query.pageSize, 'pageSize', 20);
    if (pageSize > 100) pageSize = 100;

    const where: Prisma.PartWhereInput = {};

    const searchRaw = req.query.search;
    if (typeof searchRaw === 'string' && searchRaw.trim() !== '') {
      const q = escapeLike(searchRaw.trim());
      where.OR = [
        { partNumber: { contains: q, mode: 'insensitive' } },
        { name: { contains: q, mode: 'insensitive' } },
      ];
    }

    const categoryRaw = req.query.category;
    if (categoryRaw !== undefined && categoryRaw !== '') {
      where.category = parseCategory(categoryRaw);
    }

    const stageRaw = req.query.stageId;
    if (stageRaw !== undefined && stageRaw !== '') {
      where.stageId = stageRaw === 'none' ? null : parsePositiveInt(stageRaw, 'stageId', 1);
    }

    let lifecycleFilter: Lifecycle | undefined;
    const lifecycleRaw = req.query.lifecycle;
    if (lifecycleRaw !== undefined && lifecycleRaw !== '') {
      if (
        typeof lifecycleRaw !== 'string' ||
        !(Object.values(Lifecycle) as string[]).includes(lifecycleRaw)
      ) {
        throw new HttpError(400, 'Invalid lifecycle');
      }
      lifecycleFilter = lifecycleRaw as Lifecycle;
    }

    const parts = await prisma.part.findMany({
      // Nested rather than spread: `where` already carries a top-level `OR` when a search term
      // is given, and the acl fragment must compose with it instead of racing it for a key.
      where: { AND: [where, partAcl(user)] },
      orderBy: { partNumber: 'asc' },
      include: {
        createdBy: { select: { id: true, name: true } },
        /*
         * One to-one join on an indexed foreign key, taken on the list and not deferred to the
         * detail page: a list is where a reader decides which part to use, so "this one is
         * obsolete, use that one instead" has to be legible without opening every row. There
         * is nothing here to bound — a part has at most one replacement.
         */
        supersededByPart: { select: { id: true, partNumber: true, name: true } },
        stage: { select: { id: true, name: true } },
        revisions: {
          select: { id: true, revision: true, lifecycle: true },
          orderBy: { id: 'desc' },
        },
      },
    });

    // Rule 10: lifecycle filters by the part's LATEST revision lifecycle.
    const filtered = lifecycleFilter
      ? parts.filter((p) => p.revisions.length > 0 && p.revisions[0].lifecycle === lifecycleFilter)
      : parts;

    const start = (page - 1) * pageSize;
    // Asked for the page that is actually returned and not for every row the filters let
    // through: a matching part is cheap to count and only one page of them is rendered.
    const pageRows = filtered.slice(start, start + pageSize);
    const visibleTargets = await visibleSupersessionTargets(pageRows, user);
    const items = pageRows.map((row) => toPartSummary(row, visibleTargets));

    const payload: PagedDto<PartSummaryDto> = {
      items,
      total: filtered.length,
      page,
      pageSize,
    };
    res.json(payload);
  })
);

// ---------------------------------------------------------------------------
// POST /parts — create part + revision A (rule 6)
// ---------------------------------------------------------------------------

router.post(
  '/parts',
  asyncHandler(async (req, res) => {
    const userId = currentUserId(req);
    const body = requireBody(req);

    const name = requiredString(body, 'name');
    const category = parseCategory(body.category);
    const description = normalizeNullable(optionalNullableString(body, 'description'));

    let uom: string | undefined;
    const uomRaw = optionalString(body, 'uom');
    if (uomRaw !== undefined && uomRaw.trim() !== '') uom = uomRaw.trim();

    const unitCost = parseOptionalUnitCost(body);

    const partNumberRaw = optionalString(body, 'partNumber');
    const autoNumber = partNumberRaw === undefined || partNumberRaw.trim() === '';
    let partNumber = '';
    if (!autoNumber) {
      partNumber = partNumberRaw!.trim();
      if (partNumber.length > 40 || !PART_NUMBER_RE.test(partNumber)) {
        throw new HttpError(
          400,
          'partNumber must be at most 40 characters of letters, digits, ".", "_" or "-"'
        );
      }
      const existing = await prisma.part.findUnique({
        where: { partNumber },
        select: { id: true },
      });
      if (existing) throw new HttpError(409, `Part number ${partNumber} already exists`);
    }

    const createPartRecord = async (pn: string, db: Prisma.TransactionClient) => {
      const part = await db.part.create({
        data: {
          partNumber: pn,
          name,
          description,
          category,
          ...(uom !== undefined ? { uom } : {}),
          ...(unitCost !== undefined ? { unitCost } : {}),
          createdById: userId,
          revisions: {
            create: { revision: 'A', lifecycle: Lifecycle.IN_WORK, createdById: userId },
          },
        },
        select: { id: true },
      });
      await startOnDefaultTrack(db, [part.id], userId);
      return part;
    };

    // Scan-and-insert under the numbering lock so concurrent creates queue instead of all
    // reading the same maximum. The retry stays as a backstop for a number a user typed
    // manually between the scan and the insert.
    const created = autoNumber
      ? await withNumberLock(async (tx) => {
          for (let attempt = 0; ; attempt++) {
            try {
              return await createPartRecord(await generatePartNumber(tx), tx);
            } catch (err) {
              if ((err as { code?: string } | null)?.code === 'P2002' && attempt < 3) continue;
              throw err;
            }
          }
        })
      : await prisma.$transaction((tx) => createPartRecord(partNumber, tx));

    const detail = await getPartDetailOrThrow(created.id);
    res.status(201).json(await toPartDetail(detail, aclUser(req)));
  })
);

// ---------------------------------------------------------------------------
// GET /parts/:id
// ---------------------------------------------------------------------------

router.get(
  '/parts/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    const user = aclUser(req);
    await assertCanRead('PART', id, user);
    const part = await getPartDetailOrThrow(id);
    res.json(await toPartDetail(part, user));
  })
);

// ---------------------------------------------------------------------------
// PATCH /parts/:id
// ---------------------------------------------------------------------------

router.patch(
  '/parts/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    const user = aclUser(req);
    // Rule X3 — before any body validation. A 400 naming a field, or the old existence check,
    // would both confirm the part exists to a caller who may not know that. This also replaces
    // that existence check: an unreadable and a missing part both 404 here.
    await assertCanWrite('PART', id, user);

    const body = requireBody(req);

    const data: Prisma.PartUpdateInput = {};
    if ('name' in body) data.name = requiredString(body, 'name');
    if ('description' in body) {
      data.description = normalizeNullable(optionalNullableString(body, 'description'));
    }
    if ('category' in body) data.category = parseCategory(body.category);
    if ('uom' in body) data.uom = requiredString(body, 'uom');
    if ('unitCost' in body) data.unitCost = parseOptionalUnitCost(body);

    if (Object.keys(data).length > 0) {
      // Rule PS8 — otherwise creating a part in a category no track covers, then correcting the
      // category, would be a way around the track. Changed, not merely sent: the edit form always
      // sends it.
      const before =
        data.category === undefined
          ? null
          : await prisma.part.findUnique({ where: { id }, select: { category: true } });
      if (data.category !== undefined && data.category !== before?.category) {
        await prisma.$transaction(
          async (tx) => {
            await tx.part.update({ where: { id }, data });
            await startOnDefaultTrack(tx, [id], user.id);
          },
          // Long enough to wait for an item import holding this part, as the plain update does.
          { timeout: 130_000 }
        );
      } else {
        await prisma.part.update({ where: { id }, data });
      }
    }

    const detail = await getPartDetailOrThrow(id);
    res.json(await toPartDetail(detail, user));
  })
);

// ---------------------------------------------------------------------------
// PATCH /parts/:id/supersession — set, correct or clear the replacement pointer
// ---------------------------------------------------------------------------

/*
 * Its own route, and not part of PATCH /parts/:id, for two reasons.
 *
 * The pointer is the one field on a part whose value has to be checked against the rest of the
 * parts master — not itself, readable, terminating — so it carries validation that has nothing
 * to do with editing a name.
 *
 * And it is routinely CORRECTED long after the obsoleting transition that first set it: the
 * replacement gets superseded in turn, or was recorded against the wrong part number, or was
 * not known on the day the part was retired. If `obsolete` were the only way in, fixing a
 * pointer would mean obsoleting an already-obsolete revision, which the lifecycle refuses — so
 * the field would be write-once in practice and wrong forever.
 */
router.patch(
  '/parts/:id/supersession',
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    const user = aclUser(req);
    // Rule X3 — ahead of the body, like every other part write: the refusals below quote part
    // numbers and the shape of this part's replacement chain.
    await assertCanWrite('PART', id, user);

    const body = requireBody(req);
    const supersededByPartId = optionalNullablePartId(body, 'supersededByPartId');
    const noteGiven = 'supersessionNote' in body;
    const supersessionNote = normalizeNullable(optionalNullableString(body, 'supersessionNote'));

    const part = await prisma.part.findUnique({
      where: { id },
      select: { id: true, partNumber: true, supersededByPartId: true, supersessionNote: true },
    });
    if (!part) throw new HttpError(404, 'Part not found');

    /*
     * Editing only the note is legitimate — the replacement is right and the sentence
     * explaining it is not — but only where there is a pointer for it to annotate. The
     * invariant `obsolete` sets up (never a note without a replacement) has to hold however
     * the two fields are reached, or the part ends up saying "replaced, see note" with the
     * replacement recorded nowhere.
     */
    const pointerAfter =
      supersededByPartId === undefined ? part.supersededByPartId : supersededByPartId;
    if (noteGiven && supersessionNote !== null && pointerAfter === null) {
      throw new HttpError(400, 'supersessionNote requires supersededByPartId');
    }

    if (supersededByPartId !== undefined || noteGiven) {
      if (supersededByPartId !== undefined && supersededByPartId !== null) {
        await assertSupersessionTargetOk(prisma, part, supersededByPartId, user);
      }

      const data: Prisma.PartUncheckedUpdateInput = {};
      if (supersededByPartId !== undefined) data.supersededByPartId = supersededByPartId;
      if (noteGiven) data.supersessionNote = supersessionNote;
      /*
       * The note follows the pointer it annotates, exactly as it does on the obsoleting
       * transition. A note explains ONE replacement: moved to a different part, or cleared,
       * without a new sentence supplied, the old sentence describes something that is no
       * longer the replacement — and a confidently wrong "why" is worse than none. A
       * mis-aimed re-point is reconstructed from the audit trail, which records the body of
       * every request that moved the pointer.
       */
      const pointerMoved =
        supersededByPartId !== undefined && supersededByPartId !== part.supersededByPartId;
      if (pointerMoved && !noteGiven) data.supersessionNote = null;

      await prisma.part.update({ where: { id }, data });
    }

    const detail = await getPartDetailOrThrow(id);
    res.json(await toPartDetail(detail, user));
  })
);

// ---------------------------------------------------------------------------
// PATCH /revisions/:id/effective-from — move or clear a phase-in date (rule RM2)
// ---------------------------------------------------------------------------

/*
 * Why this is a route of its own rather than a field on PATCH /revisions/:id.
 *
 * That route is gated to IN_WORK by the edit gate (rule 1), which is right for everything it
 * carries: a released revision's content must not change. An effective date is the one thing
 * about a release that is a PLAN rather than content, and plans slip. Without this route a
 * date set at release could never be moved, and the only ways out would be a recall — refused
 * the moment anything pins or was built to the revision (RM4) — or a whole new revision for a
 * change nobody made to the design. So the lifecycle gate here is the opposite of the usual
 * one: the revision must BE released.
 *
 * What moving the date does and does not touch: BOM lines already pinned at release keep their
 * pins, because a pin records what the assembly contained and that did not change (PN3).
 * Resolutions computed from now on follow the new date, which is the entire point.
 */
router.patch(
  '/revisions/:id/effective-from',
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    const user = aclUser(req);
    // Rule X3 — access before the body, like every other revision write.
    await writableRevisionOrThrow(id, user);

    const body = requireBody(req);
    if (!('effectiveFrom' in body)) {
      throw new HttpError(400, 'effectiveFrom is required (an ISO date, or null to clear it)');
    }
    const effectiveFrom = parseDate(body.effectiveFrom, 'effectiveFrom');

    const revision = await prisma.partRevision.findUnique({
      where: { id },
      select: { id: true, revision: true, lifecycle: true, effectiveFrom: true },
    });
    if (!revision) throw new HttpError(404, 'Revision not found');
    if (revision.lifecycle !== Lifecycle.RELEASED) {
      throw new HttpError(
        409,
        `Revision ${revision.revision} is ${revision.lifecycle} — an effective date applies ` +
          'only to a released revision (set one when releasing, with the approve transition)'
      );
    }

    await prisma.partRevision.update({ where: { id }, data: { effectiveFrom } });

    const detail = await getRevisionDetailOrThrow(id, user);
    res.json(toRevisionDetail(detail));
  })
);

// ---------------------------------------------------------------------------
// DELETE /parts/:id (rule 7)
// ---------------------------------------------------------------------------

router.delete(
  '/parts/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    // Ahead of the reference counts: those 409s describe how the part is used, which is more
    // than a caller who cannot read it should learn (rule X3). Replaces the existence check —
    // missing and unreadable both 404 with the same message.
    await assertCanWrite('PART', id, aclUser(req));

    const [bomRefs, materialRefs, ecnRefs, baselineRefs, alternateRefs] = await Promise.all([
      prisma.bomLine.count({ where: { childPartId: id } }),
      prisma.operationMaterial.count({ where: { partId: id } }),
      prisma.ecnItem.count({ where: { partId: id } }),
      prisma.baselineLine.count({ where: { partId: id } }),
      prisma.bomLineAlternate.count({ where: { alternatePartId: id } }),
    ]);
    if (bomRefs > 0 || materialRefs > 0) {
      throw new HttpError(409, 'Part is used in a BOM / process plan and cannot be deleted');
    }
    if (alternateRefs > 0) {
      throw new HttpError(409, 'Part is referenced as a BOM alternate and cannot be deleted');
    }
    if (ecnRefs > 0) {
      throw new HttpError(409, 'Part is referenced by an ECN and cannot be deleted');
    }
    if (baselineRefs > 0) {
      throw new HttpError(409, 'Part is referenced by a baseline and cannot be deleted');
    }

    await prisma.part.delete({ where: { id } });
    res.status(204).end();
  })
);

// ---------------------------------------------------------------------------
// POST /parts/:id/revisions — revise (rule 3)
// ---------------------------------------------------------------------------

router.post(
  '/parts/:id/revisions',
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    const user = aclUser(req);
    // Revising creates a revision of this part, so it is a write on the part.
    await assertCanWrite('PART', id, user);
    const userId = currentUserId(req);

    const part = await prisma.part.findUnique({
      where: { id },
      include: {
        revisions: {
          orderBy: { id: 'desc' },
          take: 1,
          include: {
            bomLines: { include: { alternates: true, optionConditions: true } },
            processPlan: {
              include: {
                operations: {
                  orderBy: { seq: 'asc' },
                  include: { materials: true },
                },
              },
            },
          },
        },
      },
    });
    if (!part) throw new HttpError(404, 'Part not found');

    const latest = part.revisions.length > 0 ? part.revisions[0] : null;
    if (!latest) throw new HttpError(409, 'Part has no revisions to revise');
    if (latest.lifecycle !== Lifecycle.RELEASED && latest.lifecycle !== Lifecycle.OBSOLETE) {
      throw new HttpError(
        409,
        `Cannot revise: latest revision ${latest.revision} is ${latest.lifecycle} (must be RELEASED or OBSOLETE)`
      );
    }

    const label = nextRevisionLabel(latest.revision);

    const newRevisionId = await prisma.$transaction(async (tx) => {
      const rev = await tx.partRevision.create({
        data: {
          partId: part.id,
          revision: label,
          lifecycle: Lifecycle.IN_WORK,
          createdById: userId,
        },
        select: { id: true },
      });

      // The structure is copied wholesale, children the caller cannot read included. Nothing
      // about them is disclosed (the response carries no child identities), and dropping them
      // would silently mutilate the new revision's BOM — the write-side reading of rule X4.
      if (latest.bomLines.length > 0) {
        await tx.bomLine.createMany({
          data: latest.bomLines.map((line) => ({
            parentRevisionId: rev.id,
            childPartId: line.childPartId,
            findNumber: line.findNumber,
            quantity: line.quantity,
            uom: line.uom,
            refDesignators: line.refDesignators,
            notes: line.notes,
            effectiveFrom: line.effectiveFrom,
            effectiveTo: line.effectiveTo,
          })),
        });
        // Copy each line's alternates and variant option conditions onto the
        // matching new line (option groups live on the part, so the value ids
        // stay valid across revisions).
        const newLines = await tx.bomLine.findMany({
          where: { parentRevisionId: rev.id },
          select: { id: true, childPartId: true },
        });
        const newIdByChild = new Map(newLines.map((l) => [l.childPartId, l.id]));
        const altRows = latest.bomLines.flatMap((line) =>
          line.alternates.map((alt) => ({
            bomLineId: newIdByChild.get(line.childPartId)!,
            alternatePartId: alt.alternatePartId,
            note: alt.note,
          }))
        );
        if (altRows.length > 0) await tx.bomLineAlternate.createMany({ data: altRows });
        const optionRows = latest.bomLines.flatMap((line) =>
          line.optionConditions.map((cond) => ({
            bomLineId: newIdByChild.get(line.childPartId)!,
            optionValueId: cond.optionValueId,
          }))
        );
        if (optionRows.length > 0) await tx.bomLineOption.createMany({ data: optionRows });
      }

      if (latest.processPlan) {
        await tx.processPlan.create({
          data: {
            partRevisionId: rev.id,
            name: latest.processPlan.name,
            description: latest.processPlan.description,
            operations: {
              create: latest.processPlan.operations.map((op) => ({
                seq: op.seq,
                name: op.name,
                workCenter: op.workCenter,
                description: op.description,
                setupMinutes: op.setupMinutes,
                runMinutes: op.runMinutes,
                materials: {
                  create: op.materials.map((mat) => ({
                    partId: mat.partId,
                    quantity: mat.quantity,
                    uom: mat.uom,
                    notes: mat.notes,
                  })),
                },
              })),
            },
          },
        });
      }

      return rev.id;
    });

    const detail = await getRevisionDetailOrThrow(newRevisionId, user);
    res.status(201).json(toRevisionDetail(detail));
  })
);

// ---------------------------------------------------------------------------
// GET /revisions/:id
// ---------------------------------------------------------------------------

router.get(
  '/revisions/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    const user = aclUser(req);
    await readableRevisionOrThrow(id, user);
    const revision = await getRevisionDetailOrThrow(id, user);
    res.json(toRevisionDetail(revision));
  })
);

// ---------------------------------------------------------------------------
// PATCH /revisions/:id — changeNote (edit gate, rule 1)
// ---------------------------------------------------------------------------

router.patch(
  '/revisions/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    const user = aclUser(req);
    // Access first, then the body, then the lifecycle gate: the 409 below quotes the
    // revision's label and state, which is already more than an outsider may learn.
    await writableRevisionOrThrow(id, user);

    const body = requireBody(req);

    const revision = await prisma.partRevision.findUnique({
      where: { id },
      select: { id: true, revision: true, lifecycle: true },
    });
    if (!revision) throw new HttpError(404, 'Revision not found');
    if (revision.lifecycle !== Lifecycle.IN_WORK) {
      throw new HttpError(
        409,
        `Revision ${revision.revision} is ${revision.lifecycle} and cannot be modified`
      );
    }

    if ('changeNote' in body) {
      const changeNote = normalizeNullable(optionalNullableString(body, 'changeNote'));
      await prisma.partRevision.update({ where: { id }, data: { changeNote } });
    }

    const detail = await getRevisionDetailOrThrow(id, user);
    res.json(toRevisionDetail(detail));
  })
);

// ---------------------------------------------------------------------------
// POST /revisions/:id/transition — lifecycle state machine
// ---------------------------------------------------------------------------

type TransitionAction = 'submit' | 'approve' | 'reject' | 'obsolete' | 'recall';

/** How much recall reason text is kept. Long enough for an explanation, short of an essay. */
const RECALL_REASON_MAX_LENGTH = 2000;

const TRANSITIONS: Record<TransitionAction, { from: Lifecycle; to: Lifecycle }> = {
  submit: { from: Lifecycle.IN_WORK, to: Lifecycle.IN_REVIEW },
  approve: { from: Lifecycle.IN_REVIEW, to: Lifecycle.RELEASED },
  reject: { from: Lifecycle.IN_REVIEW, to: Lifecycle.IN_WORK },
  obsolete: { from: Lifecycle.RELEASED, to: Lifecycle.OBSOLETE },
  /*
   * A release taken back, for a release that should not have happened — the wrong revision
   * approved, a drawing that was not the one reviewed.
   *
   * Back to IN_WORK rather than forward into a new revision, because nothing about the design
   * changed: a corrective revision would leave the mistaken release standing as a released
   * revision forever, and every where-used and compare view would treat it as a real step in
   * the part's history. The cost of allowing it is that a release can be un-made, so the guards
   * in the handler are the feature, not an afterthought.
   */
  recall: { from: Lifecycle.RELEASED, to: Lifecycle.IN_WORK },
};

router.post(
  '/revisions/:id/transition',
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    const user = aclUser(req);
    const userId = currentUserId(req);
    // Rule X3 — ahead of the action parse: every refusal below quotes the revision's state.
    await writableRevisionOrThrow(id, user);

    const body = requireBody(req);

    const action = body.action;
    if (typeof action !== 'string' || !Object.prototype.hasOwnProperty.call(TRANSITIONS, action)) {
      throw new HttpError(
        400,
        'Unknown action (expected submit, approve, reject, obsolete or recall)'
      );
    }
    const transition = TRANSITIONS[action as TransitionAction];

    /*
     * The action's own arguments are parsed here, before the state gates below: a body that
     * cannot be read is the caller's mistake whatever state the revision happens to be in.
     *
     * PHASE-IN. `effectiveFrom` is the date the release takes effect in production, when that
     * is not the moment of release. A past or present date is accepted without comment —
     * backdating is how a release that happened on paper last Tuesday gets recorded correctly,
     * and refusing it would only push people into releasing with today's date and no record
     * that it is wrong. Absent means in force immediately.
     */
    const effectiveFrom =
      action === 'approve' ? parseDate(body.effectiveFrom, 'effectiveFrom') : null;

    let supersededByPartId: number | null | undefined;
    let supersessionNote: string | null = null;
    if (action === 'obsolete') {
      supersededByPartId = optionalNullablePartId(body, 'supersededByPartId');
      supersessionNote = normalizeNullable(optionalNullableString(body, 'supersessionNote'));
      // A note with no replacement to annotate is not a partial record, it is a lost one: the
      // part would read "replaced, see note" with the replacement itself written down nowhere.
      const replacementGiven = supersededByPartId !== undefined && supersededByPartId !== null;
      if (supersessionNote !== null && !replacementGiven) {
        throw new HttpError(400, 'supersessionNote requires supersededByPartId');
      }
    }

    if (action === 'recall') {
      /*
       * A reason is required, and then deliberately NOT stored on the revision.
       *
       * middleware/audit.ts writes the sanitized request body into an audit row for every 2xx
       * non-GET request, so `reason` is already recorded against the acting user and the
       * moment, which is what anyone asking "why was this release withdrawn" needs. A
       * `recallReason` column would be a second copy that can only ever hold the MOST RECENT
       * recall, so the second recall of a revision would overwrite the explanation of the
       * first. Do not add one.
       */
      const reason = requiredString(body, 'reason');
      if (reason.length > RECALL_REASON_MAX_LENGTH) {
        throw new HttpError(400, `reason must be at most ${RECALL_REASON_MAX_LENGTH} characters`);
      }
    }

    const revision = await prisma.partRevision.findUnique({
      where: { id },
      select: {
        id: true,
        revision: true,
        lifecycle: true,
        partId: true,
        part: { select: { partNumber: true } },
      },
    });
    if (!revision) throw new HttpError(404, 'Revision not found');

    // Rule E7 — revisions managed by an active ECN are progressed via the ECN.
    // The lookup itself is deliberately NOT acl-filtered: an ECN the caller cannot see still
    // governs this revision, and filtering it away would let them bypass the gate entirely.
    // Only the message is redacted.
    const managedBy = await prisma.ecnItem.findFirst({
      where: {
        toRevisionId: id,
        ecn: { status: { in: [EcnStatus.DRAFT, EcnStatus.IN_REVIEW, EcnStatus.APPROVED] } },
      },
      include: { ecn: { select: { id: true, ecnNumber: true, status: true } } },
    });
    if (managedBy) {
      const visibleEcns = await visibleIds('ECN', [managedBy.ecn.id], user);
      throw new HttpError(
        409,
        visibleEcns.has(managedBy.ecn.id)
          ? `Revision is managed by ${managedBy.ecn.ecnNumber} (${managedBy.ecn.status}) — progress the change through the ECN`
          : 'Revision is managed by a restricted ECN — progress the change through the ECN'
      );
    }

    if (revision.lifecycle !== transition.from) {
      throw new HttpError(
        409,
        `Cannot ${action}: revision ${revision.revision} is ${revision.lifecycle} (requires ${transition.from})`
      );
    }

    // Rule S4 — a revision released on its own needs its signature manifest complete.
    // A revision released *through* an ECN is gated by that ECN's manifest instead, so it
    // is not asked to satisfy both. Checked outside the transaction because voiding stale
    // signatures writes, and this must not sit inside the conditional-update window.
    if (action === 'approve' && !managedBy) {
      await assertSignaturesComplete(SignedEntityType.REVISION, id, 'release');
    }

    await prisma.$transaction(async (tx) => {
      if (action === 'approve') {
        // Rule PS6 — the part's stage may forbid releasing. First, because it locks the part row
        // against a concurrent stage change for the rest of this transaction.
        await assertStagesAllowRelease(tx, [revision.partId], aclUser(req));

        // Rule 2 — release gate: every BOM child part must have a RELEASED revision.
        const lines = await tx.bomLine.findMany({
          where: { parentRevisionId: id },
          include: {
            childPart: {
              select: {
                id: true,
                partNumber: true,
                revisions: { select: { lifecycle: true } },
              },
            },
          },
        });
        const offending = lines.filter(
          (line) => !line.childPart.revisions.some((r) => r.lifecycle === Lifecycle.RELEASED)
        );
        if (offending.length > 0) {
          // The gate must still block on a restricted child — the release would otherwise
          // depend on who is looking — but naming it would leak a part number through an
          // error message. One name per offender, so the count stays honest.
          const visible = await visibleIds(
            'PART',
            offending.map((line) => line.childPart.id),
            user
          );
          const offenders = offending
            .map((line) =>
              visible.has(line.childPart.id) ? line.childPart.partNumber : REDACTED.partNumber
            )
            .sort();
          throw new HttpError(
            409,
            `Cannot release: child parts without a released revision: ${offenders.join(', ')}`
          );
        }
      }

      if (action === 'recall') {
        /*
         * EVERY guard is evaluated and the refusal names ALL of them.
         *
         * A recall that is blocked is almost never blocked for a single reason — a revision
         * frozen into a released assembly has usually been built and baselined as well — and
         * refusing one reason at a time turns clearing a recall into a guessing game played
         * one request at a time against production data, with a release left standing in the
         * meantime.
         *
         * What every one of these has in common: something OUTSIDE this revision has already
         * taken the release as settled fact. A recall rewrites the revision; it cannot rewrite
         * the assembly that contains it or the unit somebody shipped.
         */
        const [frozenInto, builtUnits, baselines, actionedEcnItems, laterRevisions] =
          await Promise.all([
            // Pinned into an assembly that is itself released or retired. The pin IS the
            // record of what that assembly contains (rule PN3), so taking this revision back
            // to IN_WORK would leave a released assembly pointing at in-work content.
            tx.bomLine.findMany({
              where: {
                childRevisionId: id,
                parentRevision: { lifecycle: { in: [Lifecycle.RELEASED, Lifecycle.OBSOLETE] } },
              },
              select: {
                parentRevision: {
                  select: { revision: true, part: { select: { id: true, partNumber: true } } },
                },
              },
            }),
            // Physically built. Only the count: a BuildUnit is an access-controlled item of
            // its own, and the guard must fire for units the caller cannot read without
            // naming them (rule X4).
            tx.buildUnit.count({ where: { partRevisionId: id } }),
            // Captured in a baseline. A baseline is somebody's "this is what we agreed", taken
            // against a revision that was released; un-releasing it underneath makes the
            // baseline cite a draft.
            tx.baseline.findMany({ where: { partRevisionId: id }, select: { name: true } }),
            /*
             * The outcome of a change order that has already been actioned. APPROVED is
             * listed as well as RELEASED even though the rule E7 gate above normally refuses
             * any transition on a revision an APPROVED ECN governs: this must not depend on
             * that gate's exact status list staying the same, because the failure mode is a
             * silently recalled ECN outcome rather than an error.
             */
            tx.ecnItem.findMany({
              where: {
                toRevisionId: id,
                ecn: { status: { in: [EcnStatus.APPROVED, EcnStatus.RELEASED] } },
              },
              select: { ecn: { select: { id: true, ecnNumber: true } } },
            }),
            // A newer release of the same part has already taken over. Recalling the release
            // it replaced is incoherent: the shop floor moved on, and the revision this would
            // reopen is not the one anybody is building.
            tx.partRevision.findMany({
              where: {
                partId: revision.partId,
                id: { gt: id },
                lifecycle: { in: [Lifecycle.RELEASED, Lifecycle.OBSOLETE] },
              },
              select: { revision: true, lifecycle: true },
              orderBy: { id: 'asc' },
            }),
          ]);

        const blockers: string[] = [];

        if (frozenInto.length > 0) {
          // Same reasoning as the release gate above: the guard fires for a restricted parent
          // either way, but naming it would leak a part number through an error message.
          const visible = await visibleIds(
            'PART',
            frozenInto.map((line) => line.parentRevision.part.id),
            user
          );
          const named = [
            ...new Set(
              frozenInto.map((line) =>
                visible.has(line.parentRevision.part.id)
                  ? `${line.parentRevision.part.partNumber} rev ${line.parentRevision.revision}`
                  : REDACTED.partNumber
              )
            ),
          ].sort();
          blockers.push(`it is pinned into assemblies that were released: ${named.join(', ')}`);
        }

        if (builtUnits > 0) {
          blockers.push(
            builtUnits === 1
              ? '1 build unit was built to it'
              : `${builtUnits} build units were built to it`
          );
        }

        if (baselines.length > 0) {
          const named = baselines.map((b) => b.name).sort();
          blockers.push(`it is captured by baselines: ${named.join(', ')}`);
        }

        if (actionedEcnItems.length > 0) {
          const visibleEcnIds = await visibleIds(
            'ECN',
            actionedEcnItems.map((item) => item.ecn.id),
            user
          );
          const named = [
            ...new Set(
              actionedEcnItems.map((item) =>
                visibleEcnIds.has(item.ecn.id) ? item.ecn.ecnNumber : 'a restricted ECN'
              )
            ),
          ].sort();
          blockers.push(`it is the outcome of actioned change orders: ${named.join(', ')}`);
        }

        if (laterRevisions.length > 0) {
          const named = laterRevisions.map((r) => `${r.revision} (${r.lifecycle})`);
          blockers.push(`a later revision has already been released: ${named.join(', ')}`);
        }

        if (blockers.length > 0) {
          throw new HttpError(
            409,
            `Cannot recall revision ${revision.revision}: ${blockers.join('; ')}`
          );
        }
      }

      // Conditional write: only transition from the expected state, so two
      // concurrent conflicting transitions can't both win.
      const result = await tx.partRevision.updateMany({
        where: { id, lifecycle: transition.from },
        data: {
          lifecycle: transition.to,
          ...(action === 'approve'
            ? { releasedAt: new Date(), releasedById: userId, effectiveFrom }
            : {}),
          /*
           * A recalled revision is not a released revision, so its release metadata is not
           * merely stale — it is false. Left in place, the part reads as in-work and released
           * at once, a release record could still be printed for a release that was taken
           * back, and a future `effectiveFrom` would quietly bring the withdrawn release into
           * force on its own.
           */
          ...(action === 'recall'
            ? { releasedAt: null, releasedById: null, effectiveFrom: null }
            : {}),
        },
      });
      if (result.count === 0) {
        throw new HttpError(
          409,
          `Cannot ${action}: revision ${revision.revision} was changed concurrently — reload and try again`
        );
      }

      /*
       * Freeze the structure at the moment it is released.
       *
       * Inside the same transaction as the lifecycle write, so a released assembly can never
       * exist without its pins — an unpinned released revision is indistinguishable from one
       * released before this feature, and would silently resume following its children.
       */
      if (action === 'approve') {
        await pinChildRevisions(tx, id);
      }

      /*
       * Unpin this revision's OWN BOM lines — the one place in the system where a pin is taken
       * back, and a deliberate exception to rule PN3's "it only ever fills a null".
       *
       * PN3 refuses to re-point a pin because a pin is the record of what a RELEASED assembly
       * contained, and re-pointing it rewrites history. A recalled revision is not released:
       * there is no released structure left for these pins to be the record of, so nothing is
       * being rewritten. Keeping them would be the actual damage — the BOM of an IN_WORK
       * revision would stay frozen against children that are free to move, and because
       * `pinChildRevisions` only fills nulls, re-releasing it later would re-pin nothing and
       * ship the structure from the release that was withdrawn.
       *
       * Inside the same transaction as the lifecycle write, for the mirror of the reason the
       * pinning is: an IN_WORK revision that kept its pins is indistinguishable from a
       * released one that lost its lifecycle.
       */
      if (action === 'recall') {
        await tx.bomLine.updateMany({
          where: { parentRevisionId: id },
          data: { childRevisionId: null },
        });
      }

      /*
       * The forward pointer, recorded as the part is retired.
       *
       * It lands on the PART, not on the revision, because "what do I buy instead" is a
       * question about the part — obsoleting revision A while revision B is released replaces
       * nothing, and the revision list already says so. In the SAME transaction as the
       * lifecycle change: an obsolete part without its pointer is precisely the dead end this
       * exists to remove, and a pointer written by a second request is one that gets lost
       * when that request never arrives.
       *
       * Checked here rather than at parse time because the cycle walk has to see the state the
       * transaction is committing, not the state it started from.
       */
      if (action === 'obsolete' && supersededByPartId !== undefined) {
        if (supersededByPartId !== null) {
          await assertSupersessionTargetOk(
            tx,
            { id: revision.partId, partNumber: revision.part.partNumber },
            supersededByPartId,
            user
          );
        }
        await tx.part.update({
          where: { id: revision.partId },
          data: {
            supersededByPartId,
            // The note annotates the pointer, so an explicit clear takes it along.
            supersessionNote: supersededByPartId === null ? null : supersessionNote,
          },
        });
      }

      // Rule I2 — queue outbound webhooks inside the transaction, so deliveries
      // only exist once the release actually commits.
      if (action === 'approve') {
        const payload = {
          partId: revision.partId,
          partNumber: revision.part.partNumber,
          revisionId: revision.id,
          revision: revision.revision,
          lifecycle: Lifecycle.RELEASED,
        };
        await emitEvent(tx, 'revision.released', payload);
        await emitEvent(tx, 'part.released', payload);
      }

      /*
       * And the matching withdrawal. Only 'revision.recalled' is emitted, with no
       * 'part.recalled' counterpart: 'part.released' fires alongside a release because the
       * part itself became orderable, and a recall does not necessarily reverse that — an
       * earlier revision may still be released and in force. Saying the part was recalled
       * would be a stronger claim than the data supports.
       */
      if (action === 'recall') {
        await emitEvent(tx, 'revision.recalled', {
          partId: revision.partId,
          partNumber: revision.part.partNumber,
          revisionId: revision.id,
          revision: revision.revision,
          lifecycle: Lifecycle.IN_WORK,
        });
      }
    });

    const detail = await getRevisionDetailOrThrow(id, user);
    res.json(toRevisionDetail(detail));
  })
);

export default router;
