import { Request, Router } from 'express';
import { Lifecycle, PartCategory, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { asyncHandler, HttpError, idParam } from '../lib/errors';
import { requireAuth } from '../middleware/auth';
import { resolveDisplayRevision } from '../lib/plm';
import { AclUser, aclFilter, REDACTED, visibleIds } from '../lib/acl';

const router = Router();
router.use(requireAuth);

function aclUser(req: Request): AclUser {
  if (!req.user) throw new HttpError(401, 'Not authenticated');
  return { id: req.user.id, role: req.user.role };
}

const MAX_DEPTH = 15;

// ---------------------------------------------------------------------------
// Response DTO shapes (mirror frontend/src/api/types.ts exactly)
// ---------------------------------------------------------------------------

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

interface CostRollupNodeDto {
  part: PartRefDto | typeof REDACTED;
  quantity: number;
  unitCost: number | null;
  /** unitCost when set, else the sum of children's extended costs (null if unknowable). */
  effectiveUnitCost: number | null;
  extendedCost: number | null;
  missing: boolean;
  /**
   * False when this position is deliberately empty.
   *
   * Sent so the screen can say WHY a line in the middle of a priced assembly costs nothing.
   * Without it a zero reads as a free part or a missing price, and the one thing it must not
   * read as is an oversight.
   */
  fitted: boolean;
  children: CostRollupNodeDto[];
}

interface CostRollupDto {
  revision: RevisionRefDto;
  part: PartRefDto;
  totalCost: number | null;
  missingCosts: string[];
  nodes: CostRollupNodeDto[];
}

// ---------------------------------------------------------------------------
// Data access + helpers
// ---------------------------------------------------------------------------

const lineInclude = {
  childPart: {
    include: {
      revisions: {
        select: { id: true, revision: true, lifecycle: true, effectiveFrom: true },
      },
    },
  },
} as const;

function toPartRef(part: {
  id: number;
  partNumber: string;
  name: string;
  category: PartCategory;
  uom: string;
}): PartRefDto {
  return {
    id: part.id,
    partNumber: part.partNumber,
    name: part.name,
    category: part.category,
    uom: part.uom,
  };
}

/** Sum a list of costs; null when any entry is null (unknowable). Empty → 0. */
function sumOrNull(values: (number | null)[]): number | null {
  let sum = 0;
  for (const value of values) {
    if (value === null) return null;
    sum += value;
  }
  return sum;
}

// ---------------------------------------------------------------------------
// Roll-up traversal (rule T8) — resolved revisions, depth cap, cycle-stop
// ---------------------------------------------------------------------------

async function buildCostLevel(
  parentRevisionId: number,
  ancestorPartIds: ReadonlySet<number>,
  depth: number,
  missingCosts: Set<string>,
  user: AclUser
): Promise<CostRollupNodeDto[]> {
  const lines = await prisma.bomLine.findMany({
    where: { parentRevisionId },
    orderBy: { findNumber: 'asc' },
    include: lineInclude,
  });
  const visible = await visibleIds('PART', lines.map((line) => line.childPartId), user);

  const nodes: CostRollupNodeDto[] = [];
  for (const line of lines) {
    // Rule X4 — a hidden child contributes an UNKNOWN cost, which nulls every total above it
    // exactly as an unpriced part does. Skipping it would produce a smaller number that still
    // looks authoritative; its unit cost is its own data and is withheld with its identity.
    const hidden = !visible.has(line.childPartId);

    /*
     * An empty position costs ZERO, and zero is a known number.
     *
     * So it does NOT join `missingCosts` and does not null the totals above it, which is the
     * whole difference between this and an unpriced part. A position the BOM says is empty
     * has no price to find: treating it as a gap would put a permanent "cost unknown" on every
     * assembly above a DNP resistor, and the figure a buyer needs would never resolve.
     *
     * Its children are not priced either, for the reason the explode walk gives: nothing
     * inside an uninstalled module is installed. `children` stays empty, which also keeps
     * `effectiveUnitCost` from falling back to a sum over a subtree that is not there.
     *
     * Fitment is read BEFORE the access check on purpose. It is a property of the LINE, and
     * anyone who can see this BOM can see it; the child part's identity and price are still
     * withheld under rule X4 by `hidden`. A restricted part at an empty position costs zero,
     * and saying so discloses nothing about the part.
     */
    if (!line.fitted) {
      nodes.push({
        part: hidden ? { ...REDACTED } : toPartRef(line.childPart),
        quantity: line.quantity,
        unitCost: hidden ? null : line.childPart.unitCost,
        effectiveUnitCost: hidden ? null : line.childPart.unitCost,
        extendedCost: 0,
        missing: false,
        fitted: false,
        children: [],
      });
      continue;
    }

    const resolved = hidden ? null : resolveDisplayRevision(line.childPart.revisions, line.childRevisionId);
    const cycle = !hidden && ancestorPartIds.has(line.childPartId);
    let children: CostRollupNodeDto[] = [];
    if (!hidden && !cycle && resolved && depth < MAX_DEPTH) {
      const branch = new Set(ancestorPartIds);
      branch.add(line.childPartId);
      children = await buildCostLevel(resolved.id, branch, depth + 1, missingCosts, user);
    }

    const unitCost = hidden ? null : line.childPart.unitCost;
    const effectiveUnitCost =
      unitCost !== null
        ? unitCost
        : children.length === 0
          ? null
          : sumOrNull(children.map((child) => child.extendedCost));
    const extendedCost = effectiveUnitCost === null ? null : effectiveUnitCost * line.quantity;

    const missing = unitCost === null && children.length === 0;
    if (missing) missingCosts.add(hidden ? REDACTED.name : line.childPart.partNumber);

    nodes.push({
      part: hidden ? { ...REDACTED } : toPartRef(line.childPart),
      quantity: line.quantity,
      unitCost,
      effectiveUnitCost,
      extendedCost,
      missing,
      fitted: true,
      children,
    });
  }
  return nodes;
}

// ---------------------------------------------------------------------------
// GET /revisions/:id/cost-rollup
// ---------------------------------------------------------------------------

router.get(
  '/revisions/:id/cost-rollup',
  asyncHandler(async (req, res) => {
    const revisionId = idParam(req.params.id);
    const user = aclUser(req);
    const revision = await prisma.partRevision.findFirst({
      where: { id: revisionId, part: aclFilter('PART', user) as Prisma.PartWhereInput },
      include: { part: true },
    });
    if (!revision) throw new HttpError(404, 'Revision not found');

    const missingCosts = new Set<string>();
    const nodes = await buildCostLevel(revision.id, new Set([revision.partId]), 1, missingCosts, user);

    const result: CostRollupDto = {
      revision: { id: revision.id, revision: revision.revision, lifecycle: revision.lifecycle },
      part: toPartRef(revision.part),
      totalCost: sumOrNull(nodes.map((node) => node.extendedCost)),
      missingCosts: [...missingCosts].sort(),
      nodes,
    };
    res.json(result);
  })
);

export default router;
