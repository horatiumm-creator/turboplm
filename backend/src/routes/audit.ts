import { Request, Router } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { asyncHandler, HttpError } from '../lib/errors';
import { requireAuth } from '../middleware/auth';
import { AclType, AclUser, hiddenIds } from '../lib/acl';

const router = Router();
router.use(requireAuth);

function aclUser(req: Request): AclUser {
  if (!req.user) throw new HttpError(401, 'Not authenticated');
  return { id: req.user.id, role: req.user.role };
}

/**
 * The ACL-bearing entity types this trail ACTUALLY NAMES — three of the five `AclType`s.
 *
 * `PROJECT` and `BUILD_UNIT` are deliberately absent. `middleware/audit.ts`'s
 * `ENTITY_PATTERNS` has no `/projects` or `/build-units` entry, so `deriveEntity` returns
 * `entityType: null` for every project and build-unit mutation and no stored row can ever
 * carry those two values. Including them cost two `hiddenIds` queries per Activity page load
 * that could not affect the result, and — worse — made this list read as if the entity filter
 * covered five types when it covers three.
 *
 * What that leaves uncovered is a residual, not a hole: a project row is still your OWN row
 * (the scoping below is what bounds it), about an item you could read when you wrote it. It is
 * the same residual `details` leaves, and it is accepted for the same reason — you cannot be
 * told something you did not already know by being shown what you yourself did.
 *
 * `audit-acl.test.ts` asserts this list against `ENTITY_PATTERNS` at runtime, so adding a
 * `/projects` pattern to the middleware fails the suite instead of silently reopening the gap.
 */
export const PROTECTED: AclType[] = ['PART', 'DOCUMENT', 'ECN'];

/**
 * Hide the rows that describe items the caller may not read.
 *
 * The Activity view is open to every role, VIEWER included, and that is deliberate — it is a
 * documented feature, not an admin console. What was NOT deliberate is that it answered with
 * the whole trail regardless of item-level access, which made it a side channel straight
 * around rules X1-X7: a part the caller gets a 404 for, because the ACL hides its very
 * existence, still appeared here by id, by path, and — because `details` carries the request
 * body — by name, category, unit and attribute values. Restricted meant nothing to anyone who
 * opened the page.
 *
 * OMITTED, not redacted, which is rule X4a's second case. Rule X4 asks for redaction where a
 * missing row would make the answer a lie — where-used saying "nothing uses this part" invites
 * breaking a programme you cannot see. An activity feed makes no such claim: it is a list, and
 * the house pattern for a list is the one `GET /parts` uses, where `aclFilter` simply does not
 * return restricted rows. A redacted row here would also be worse than useless, since
 * "somebody changed something you cannot see" is both unactionable and still an existence
 * disclosure.
 *
 * Mutates `where` by APPENDING to an `AND` array rather than assigning one. No caller
 * currently puts a top-level `AND` on this `where` — it carries `entityType`, `entityId`,
 * `userId` and `path`, all plain keys — so the merge is precautionary and no test can reach
 * it. It is written this way because acl.ts's "Applying the filter" notes record that the one
 * shape which still breaks is composing with a `where` that already has its own `AND`, and
 * the next query parameter added here is where that would start to matter. A dropped `AND` is
 * silent, and silent here means the leak is back.
 *
 * SPELLED OUT AS A POSITIVE `OR`, AND NOT AS `NOT { entityType, entityId }`, BECAUSE OF SQL
 * NULLS. Prisma compiles the obvious `{ NOT: { entityType: type, entityId: { in: hidden } } }`
 * to a bare `NOT (entityType = $1 AND entityId IN ($2))`, with no null handling of its own —
 * `{ not: ... }` and `{ notIn: ... }` likewise compile to bare `<>` and `NOT IN`. A row where
 * BOTH columns are null then evaluates `NOT (NULL AND NULL)` = NULL, which is not TRUE, so
 * Postgres drops it. And `deriveEntity` in `middleware/audit.ts` returns `entityType` and
 * `entityId` null TOGETHER for every path its `ENTITY_PATTERNS` does not match — projects,
 * requirements, risks, waivers, suppliers, access groups, `/ai/key` and more. The obvious
 * spelling therefore deletes all of those rows from the feed, for every non-ADMIN, in any
 * deployment that restricts even one item: a user who edited a risk would silently not find
 * their own edit. Verified against Postgres rather than reasoned about, in both directions.
 *
 * So each arm says when the row is KEPT, and a row is dropped only when it positively names a
 * hidden item: either column being null keeps it, a different type keeps it, an id outside the
 * hidden set keeps it. `entityId: null` with `entityType: type` is a collection create that
 * names no particular item, and is kept for the same reason.
 */
async function excludeUnreadable(
  where: Prisma.AuditLogWhereInput,
  user: AclUser
): Promise<void> {
  const clauses: Prisma.AuditLogWhereInput[] = [];
  for (const type of PROTECTED) {
    const hidden = await hiddenIds(type, user);
    if (hidden.length === 0) continue;
    clauses.push({
      OR: [
        { entityType: null },
        { entityType: { not: type } },
        { entityId: null },
        { entityId: { notIn: hidden } },
      ],
    });
  }
  if (clauses.length === 0) return;
  where.AND = [...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []), ...clauses];
}

// GET /audit?entityType&entityId&userId&search&page&pageSize — newest first.
router.get(
  '/audit',
  asyncHandler(async (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 25));

    const where: Prisma.AuditLogWhereInput = {};
    if (typeof req.query.entityType === 'string' && req.query.entityType) {
      where.entityType = req.query.entityType;
    }
    const entityId = Number(req.query.entityId);
    if (Number.isInteger(entityId) && entityId > 0) where.entityId = entityId;
    const userId = Number(req.query.userId);
    if (Number.isInteger(userId) && userId > 0) where.userId = userId;
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      where.path = { contains: req.query.search.trim(), mode: 'insensitive' };
    }
    const caller = aclUser(req);
    /*
     * A non-ADMIN sees only their OWN rows, and this overrides `?userId=`.
     *
     * The entity filter below closes the direct case and provably cannot close `details`: on
     * an unrestricted parent, `POST /revisions/:id/bom` records a legitimately-readable row
     * whose body names a restricted `childPartId`. `details` is the request body, so it can
     * name anything the request named, and no filter keyed on the ROW's entity can reason
     * about that. `middleware/audit.ts`'s ENTITY_PATTERNS also emits fifteen types this filter
     * cannot act on at all — REVISION, BOM_LINE, BOM_LINE_ALTERNATE, PROCESS_PLAN, OPERATION,
     * OPERATION_MATERIAL, ECN_ITEM, ECN_REVIEW, ECR, DOCUMENT_LINK, MANUFACTURER,
     * MANUFACTURER_PART, BASELINE, ATTRIBUTE_DEF, USER — none of which is an AclType, and most
     * of which hang off something that CAN be restricted (`Ecr.partId`, `Baseline` via its
     * revision, `ManufacturerPart.partId`). The
     * only shapes that close all of it are restricting who may read the trail, or scrubbing
     * every id-bearing field of every body forever — and the second is a silent leak the first
     * time a field is missed.
     *
     * So: your own actions. You cannot be told something you did not already know by being
     * shown what you yourself did. An ADMIN keeps the whole trail, which costs nothing
     * because an ADMIN already bypasses item-level access everywhere (`aclFilter` returns
     * `{}` for them) — the trail tells them nothing they could not read directly.
     *
     * This narrows what CONTRACTS and the help page used to promise — a workspace-wide feed
     * for every role. That promise was the vulnerability: it is exactly what made the page a
     * way around rules X1-X7. The two options NOT taken, so the trade is not re-litigated:
     * admin-gating the page outright was smaller but deletes the screen for everyone else,
     * and scrubbing `details` field by field is permanently fragile.
     */
    if (caller.role !== 'ADMIN') where.userId = caller.id;
    /*
     * Still applied, and not redundant, because GRANTS ARE REVOCABLE. Your own row from last
     * March names a part your access to which was withdrawn in June; without this it would
     * keep showing you its id and its field values. (A residual remains inside `details` for
     * that case — values you supplied yourself at the time — which is data you have already
     * seen, and is why this is belt-and-braces rather than the main defence.)
     */
    await excludeUnreadable(where, caller);

    const [total, logs] = await Promise.all([
      prisma.auditLog.count({ where }),
      prisma.auditLog.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { user: { select: { id: true, name: true } } },
      }),
    ]);

    res.json({
      items: logs.map((log) => ({
        id: log.id,
        user: log.user ? { id: log.user.id, name: log.user.name } : null,
        method: log.method,
        path: log.path,
        entityType: log.entityType,
        entityId: log.entityId,
        summary: log.summary,
        details: log.details ?? null,
        createdAt: log.createdAt.toISOString(),
      })),
      total,
      page,
      pageSize,
    });
  })
);

export default router;
