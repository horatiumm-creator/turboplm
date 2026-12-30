import { Lifecycle, Prisma, PartRevision } from '@prisma/client';
import { prisma } from './prisma';

/**
 * Escape SQL LIKE metacharacters for Prisma `contains` filters (Prisma does not
 * escape them itself): a literal search for "FRAME_ARM" must not wildcard-match.
 */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/** Next revision label: A → B → … → Z → AA → AB → … */
export function nextRevisionLabel(current: string): string {
  const chars = current.split('');
  let i = chars.length - 1;
  while (i >= 0) {
    if (chars[i] !== 'Z') {
      chars[i] = String.fromCharCode(chars[i].charCodeAt(0) + 1);
      return chars.join('');
    }
    chars[i] = 'A';
    i -= 1;
  }
  return 'A' + chars.join('');
}

/**
 * Generate the next auto part number, P-10001 style. Derived from the highest
 * existing P-<digits> part number (not part ids, which drift on deletes and can
 * collide with user-chosen numbers); concurrent creates are handled by the
 * caller retrying on a unique-constraint violation.
 */
export async function generatePartNumber(db: Prisma.TransactionClient = prisma): Promise<string> {
  // The scan must run on the caller's transaction client: parts created earlier in an
  // open transaction are invisible from outside it, so a shared connection would hand
  // out the same number twice.
  const rows = await db.$queryRaw<{ max: number | null }[]>`
    SELECT MAX(SUBSTRING("partNumber" FROM 3)::int) AS max
    FROM "Part"
    WHERE "partNumber" ~ '^P-[0-9]{1,9}$'`;
  return `P-${Math.max(rows[0]?.max ?? 0, 10000) + 1}`;
}


/**
 * Serialize scan-max number allocation across concurrent requests.
 *
 * Every generator in this codebase reads `MAX(<number>)` and then inserts. With no lock,
 * concurrent callers all read the same maximum, all but one hit the unique constraint, and
 * the bounded retry runs out — so a burst of creates returns spurious 409s even though
 * uniqueness itself is never violated. Serializing allocation with the same advisory-lock
 * pattern BOM structure and ECN membership writes already use makes the retry a backstop
 * rather than the mechanism.
 *
 * The lock is transaction-scoped, so it releases on commit or rollback.
 */
export async function withNumberLock<T>(
  fn: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('turboplm-numbering'))::text`;
    return fn(tx);
  });
}

/** Take the same lock inside a transaction the caller already opened. */
export async function lockNumbering(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('turboplm-numbering'))::text`;
}

/**
 * Which revision of a child part a BOM line means.
 *
 * Two rules, and which one applies depends on whether the line is PINNED.
 *
 * `pinnedRevisionId` is `BomLine.childRevisionId`, written when the line's PARENT assembly
 * was released. Where it is set it wins outright — including over a newer released revision
 * of the child, including when the pinned revision has since been made OBSOLETE, and
 * including when its `effectiveFrom` is still in the future. That is the entire purpose: a
 * released assembly contains what it contained, and a later revision of a child is a
 * different assembly, not a correction to this one. Re-resolving a pinned line would rewrite
 * history, which is what this argument exists to stop. A pin names one revision deliberately,
 * so a phase-in date is not allowed to talk it out of that one either.
 *
 * Where it is null — every line of an unreleased parent — the old rule stands: latest
 * RELEASED, else latest of any state. A draft BOM SHOULD follow its children as they move.
 *
 * PHASE-IN narrows the released candidates by date. A RELEASED revision whose `effectiveFrom`
 * is still in the future is not in force yet, so it is not picked while an effective release
 * stands behind it: the shop floor keeps building the previous one until the date arrives,
 * which is the entire point of phasing a change in. `effectiveFrom` null means "in force from
 * the moment it was released", which is every revision created before phase-in existed. The
 * one exception is a future-dated release with nothing effective behind it — that IS still
 * picked, because the alternative is a part that reads as having no revision at all, and a
 * part with no revision is a dead BOM line rather than a cautious one.
 *
 * `effectiveFrom` is REQUIRED in the `Pick` rather than optional on purpose: a caller whose
 * query forgot to select it must fail to COMPILE. Optional would make that forgotten select
 * silent, and what it would silently do is show a revision that is not yet in force — the
 * exact defect phase-in exists to prevent, arriving as a missing line in a `select` instead
 * of as an error anybody can see.
 *
 * `now` is a parameter so that a caller resolving the structure as of some other moment, and
 * the tests, do not have to move the system clock to do it.
 *
 * Returns null for an empty list, and null when a pin names a revision that is not in the
 * list. The second case is deliberately not a silent fallback: the caller loaded a subset of
 * revisions, and quietly showing a different one than was released is precisely the defect
 * being fixed. A null is visible; a wrong revision is not.
 */
export function resolveDisplayRevision<
  T extends Pick<PartRevision, 'id' | 'lifecycle' | 'effectiveFrom'>
>(revisions: T[], pinnedRevisionId?: number | null, now: Date = new Date()): T | null {
  if (revisions.length === 0) return null;
  if (pinnedRevisionId !== undefined && pinnedRevisionId !== null) {
    return revisions.find((r) => r.id === pinnedRevisionId) ?? null;
  }
  const released = revisions.filter((r) => r.lifecycle === Lifecycle.RELEASED);
  const effective = released.filter((r) => r.effectiveFrom === null || r.effectiveFrom <= now);
  // The fallbacks are ordered worst-case-last: a release that is not in force yet beats no
  // revision at all, and any revision beats none. See the phase-in paragraph above.
  const pool = effective.length > 0 ? effective : released.length > 0 ? released : revisions;
  return pool.reduce((best, r) => (r.id > best.id ? r : best));
}

/**
 * Pin every BOM line of a revision to the child revision it resolves to right now.
 *
 * Called at the moment a parent assembly is RELEASED, from both release paths — the direct
 * lifecycle transition and the ECN one — because a BOM released through a change order must
 * be frozen exactly as firmly as one released on its own. A pin written by one path and not
 * the other would be worse than no pinning at all: the behaviour would depend on which
 * button somebody used.
 *
 * Idempotent, and it only ever fills a null. Re-running it must not re-point a line that is
 * already pinned — the second write would be the silent history rewrite this whole feature
 * exists to prevent, arriving by a different route.
 *
 * Takes the transaction client, so the pins and the lifecycle change commit together. A
 * release that committed without its pins would leave a released assembly reading as
 * unpinned, which is indistinguishable from one released before this feature existed.
 *
 * `effectiveFrom` is selected and no `now` is passed, so each line is pinned to the child
 * revision in force AT THE MOMENT OF RELEASE. A child release that has not phased in yet is
 * therefore not what gets frozen into the parent: the parent is released with the child the
 * shop floor is actually building, which is the one its drawings were checked against.
 *
 * `coReleased` is the ONE exception, and it exists because that rule inverts when the child is
 * being released in the same breath as the parent. A change order that phases in on 1 March
 * sets that date on every revision it releases, so at pin time a co-released child is released
 * but not yet in force — and resolving by effectivity would pin the parent to the very revision
 * the change order supersedes, so the child's new revision would never enter the parent's
 * structure at all. That is the opposite of what approving them together means. (A child with
 * no earlier release is already safe: the fallback above picks a future-dated release when
 * nothing effective stands behind it. It is the child that HAS a previous release where the
 * resolver reaches for the superseded one.) Keyed by child part id, so a caller releasing a set
 * says "within this set, pin to these" while the rule above still governs every other line.
 */
export async function pinChildRevisions(
  tx: Prisma.TransactionClient,
  parentRevisionId: number,
  coReleased?: ReadonlyMap<number, number>
): Promise<number> {
  const lines = await tx.bomLine.findMany({
    where: { parentRevisionId, childRevisionId: null },
    select: {
      id: true,
      childPart: {
        select: { id: true, revisions: { select: { id: true, lifecycle: true, effectiveFrom: true } } },
      },
    },
  });

  let pinned = 0;
  for (const line of lines) {
    // A co-released child is pinned to the revision it was released WITH, whatever its
    // effectivity says — see `coReleased` above. This changes only WHICH revision fills the
    // null, never whether one does, so the idempotence this function promises is untouched.
    const together = coReleased?.get(line.childPart.id);
    const resolved = together ?? resolveDisplayRevision(line.childPart.revisions)?.id;
    // No resolvable revision means the child has none at all. The release gate in
    // routes/parts.ts already refuses that case; leaving the line unpinned rather than
    // throwing keeps this function safe to call from a path whose gate differs.
    if (resolved === undefined) continue;
    await tx.bomLine.update({
      where: { id: line.id },
      data: { childRevisionId: resolved },
    });
    pinned += 1;
  }
  return pinned;
}
