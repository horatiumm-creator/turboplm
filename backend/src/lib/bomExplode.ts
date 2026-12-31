/**
 * Exploding a BOM — walking a product structure and accumulating how much of each part one
 * finished assembly needs.
 *
 * ---------------------------------------------------------------------------------
 * WHY THIS IS A LIBRARY AND NOT A ROUTE HELPER
 * ---------------------------------------------------------------------------------
 * This walk started life inside routes/materials.ts, serving the material-requirements
 * sheet. Two endpoints now need the same arithmetic — material requirements, and the
 * summarized BOM that answers "how many of this screw does one product take, in total,
 * across every place it appears". A second implementation of a quantity roll-up is the
 * kind of duplication that ends with two numbers on two screens and no way to tell which
 * one a buyer should believe, so there is one walk and both callers use it.
 *
 * `explodeBom` is deliberately a PURE STRUCTURE WALK. It applies no access control and
 * takes no viewer: it reports what the structure contains, and the caller decides what the
 * viewer is allowed to see. That split is not laziness, it is rule X4 — a hidden descendant
 * keeps its quantity in a roll-up and loses its identity, because a censored stock buy is
 * wrong in the direction nobody checks. A walk that pruned restricted branches would make
 * that rule impossible to implement correctly.
 */
import { PartCategory } from '@prisma/client';
import { prisma } from './prisma';
import { resolveDisplayRevision } from './plm';

/** Same cap the BOM tree walk uses, so every view agrees how deep a product can be. */
export const MAX_EXPLODE_DEPTH = 15;

const round6 = (value: number) => Math.round(value * 1e6) / 1e6;

export interface ExplodedPart {
  id: number;
  partNumber: string;
  name: string;
  category: PartCategory;
  uom: string;
}

/** A position that exists in the structure with nothing installed in it. */
export interface NotFittedPosition {
  partNumber: string;
  /** How many positions across the whole walk, so a count can be reported honestly. */
  positions: number;
  /** The designators of those positions, where the lines name any. */
  refDesignators: string[];
}

export interface Explosion {
  /**
   * partId -> occurrences per one of the top assembly.
   *
   * Every part the walk reaches gets an entry, so this is a total map over `parts`. It is
   * typed and consumed as if it could be sparse because the callers' own contracts allow a
   * part to have no computable total — a quantity that cannot be worked out has to read as
   * blank rather than as zero, since on a purchasing document `0` means "order none". There
   * is nothing in this edition that can fail to compute (quantities are added as the lines
   * state them), so in practice the map is never missing a key; the callers keep the blank
   * path alive anyway rather than promising a number they would have to retract.
   */
  quantities: Map<number, number>;
  parts: Map<number, ExplodedPart>;
  notes: string[];
  /**
   * partId -> the not-fitted positions that were left out of the walk entirely.
   *
   * A KNOWN quantity of zero, not an unknown one, and that distinction is the whole reason
   * this map is separate rather than folded into a "could not compute" case. The assembly
   * genuinely needs none of the part, and saying so is the right answer rather than a gap in
   * the data — a position reported as unknown puts a permanent blank on every total above it.
   *
   * A part appears here only if EVERY position that reaches it is not fitted. One fitted
   * occurrence anywhere means the product does contain it, so it keeps its real total and is
   * absent from this map — otherwise a screw used twenty times and skipped once would be
   * reported as not fitted.
   *
   * Parts in here are absent from `quantities` AND from `parts`, so those two stay a matched
   * pair: the walk skips the line before either is touched.
   */
  notFitted: Map<number, NotFittedPosition>;
  /**
   * partId -> how many times it appears in the EXPLODED structure, counted per path.
   *
   * Not a count of BOM lines, and the difference is easy to get wrong. The schema already
   * forbids the same part twice on one assembly (`@@unique([parentRevisionId,
   * childPartId])`), so a line count would be the number of distinct parents. This counts
   * paths instead: a screw on a sub-assembly that is itself used twice is reached twice and
   * counts twice, because the product really does contain it twice.
   */
  occurrences: Map<number, number>;
  /** partId -> shallowest level it appears at; 1 is a direct child of the top assembly. */
  firstLevel: Map<number, number>;
  /**
   * partId -> the part IDS of the assemblies it sits directly under.
   *
   * Ids, not part numbers, and that is an access-control decision rather than a stylistic
   * one. A parent assembly can itself be restricted to the viewer, and a list of parent part
   * NUMBERS would hand back the identity of an assembly the caller is not allowed to see —
   * the exact leak rule X4 exists to prevent. Ids are meaningless without a readable row to
   * resolve them against, so the caller resolves and redacts them with the same
   * `visibleIds` pass it uses for the rows themselves.
   */
  parents: Map<number, Set<number>>;
}

/**
 * Explode the BOM under a revision, accumulating how many of each part one top-level
 * assembly needs.
 *
 * Quantities multiply down the tree, so a part four levels deep at quantity 2 under a
 * subassembly used 3 times contributes 6. A part reachable by two routes accumulates both —
 * that is the whole point, and de-duplicating by part id would under-report.
 *
 * Child revisions follow the same resolved-revision rule the BOM tree uses (latest RELEASED,
 * else latest), so requirements agree with what the BOM view shows rather than inventing a
 * second interpretation.
 */
export async function explodeBom(revisionId: number): Promise<Explosion> {
  const quantities = new Map<number, number>();
  const parts = new Map<number, ExplodedPart>();
  const notes: string[] = [];
  /*
   * Gathered during the walk and FILTERED AFTER it, because whether a part counts as not
   * fitted is not decidable at the line that mentions it — it depends on every other position
   * that reaches the same part. A part skipped here and installed elsewhere is installed.
   */
  const notFittedSeen = new Map<number, NotFittedPosition>();
  const occurrences = new Map<number, number>();
  const firstLevel = new Map<number, number>();
  const parents = new Map<number, Set<number>>();

  /*
   * The top assembly's own part id, so the first level has a parent to name.
   *
   * Its own query rather than a parameter, because both callers would otherwise have to
   * fetch it and pass it in, and one of them forgetting would silently produce rows that
   * claim a part sits under nothing.
   */
  const top = await prisma.partRevision.findUnique({
    where: { id: revisionId },
    select: { partId: true },
  });
  const topPartId = top?.partId ?? 0;

  // Guard against a cycle the write path should already prevent: a read must not hang.
  const walk = async (
    currentRevisionId: number,
    multiplier: number,
    depth: number,
    seen: Set<number>,
    parentPartId: number
  ) => {
    if (depth > MAX_EXPLODE_DEPTH) {
      notes.push(`Structure deeper than ${MAX_EXPLODE_DEPTH} levels was not expanded fully.`);
      return;
    }
    const lines = await prisma.bomLine.findMany({
      where: { parentRevisionId: currentRevisionId },
      orderBy: { findNumber: 'asc' },
      select: {
        quantity: true,
        // The pin, so a released parent explodes the children it was released with.
        childRevisionId: true,
        // Whether anything is installed here. A roll-up that ignored this bought and costed
        // parts for positions the BOM itself says are empty.
        fitted: true,
        // Only read to report WHICH positions were left out; never to compute a quantity.
        refDesignators: true,
        childPart: {
          select: {
            id: true,
            partNumber: true,
            name: true,
            category: true,
            uom: true,
            revisions: { select: { id: true, lifecycle: true, effectiveFrom: true } },
          },
        },
      },
    });

    for (const line of lines) {
      const child = line.childPart;

      /*
       * A position with nothing in it contributes nothing, AND PLACES NONE OF ITS CHILDREN.
       *
       * The second half is the part worth stating. An unstuffed sub-assembly is not a
       * sub-assembly that is present but empty — it is absent, and so is everything inside
       * it. Skipping the quantity while still walking into the subtree would roll every
       * descendant of an unfitted module into the purchase, which is the more expensive
       * direction of the two and the one nothing downstream would question.
       *
       * Recorded before the `continue` so the exclusion can be reported. What is NOT done
       * here is any entry in `parts`, `occurrences`, `firstLevel` or `parents`: those answer
       * "what does this product contain", and the honest answer for an empty position is
       * nothing. The part is still on the BOM, which is where someone looks to see the
       * position itself.
       */
      if (!line.fitted) {
        const seen = notFittedSeen.get(child.id);
        const designators = line.refDesignators?.trim();
        notFittedSeen.set(child.id, {
          partNumber: child.partNumber,
          positions: (seen?.positions ?? 0) + 1,
          refDesignators: designators
            ? [...(seen?.refDesignators ?? []), designators]
            : (seen?.refDesignators ?? []),
        });
        continue;
      }

      const contribution = multiplier * line.quantity;
      quantities.set(child.id, round6((quantities.get(child.id) ?? 0) + contribution));
      if (!parts.has(child.id)) parts.set(child.id, toExplodedPart(child));

      /*
       * Counted per PATH, not per line.
       *
       * The walk re-enters a shared sub-assembly once per parent that uses it, so a part
       * underneath one is counted once per route that reaches it. That is the honest answer
       * to "how many of these are in the product", which is what the totals beside it mean.
       * It is NOT a count of BOM lines: the schema permits only one line per (parent, child),
       * so a line count could never exceed the number of distinct parents.
       */
      occurrences.set(child.id, (occurrences.get(child.id) ?? 0) + 1);
      const seenAt = firstLevel.get(child.id);
      if (seenAt === undefined || depth < seenAt) firstLevel.set(child.id, depth);
      const under = parents.get(child.id) ?? new Set<number>();
      under.add(parentPartId);
      parents.set(child.id, under);

      const resolved = resolveDisplayRevision(child.revisions, line.childRevisionId);
      if (!resolved || seen.has(resolved.id)) continue;
      await walk(resolved.id, contribution, depth + 1, new Set([...seen, resolved.id]), child.id);
    }
  };

  await walk(revisionId, 1, 1, new Set([revisionId]), topPartId);

  /*
   * Narrowed to the parts NO fitted position reaches. A part is in `quantities` the moment one
   * installed occurrence is found, so presence there is the test: it means the product really
   * does contain the part and the skipped position was one variant of several.
   *
   * Computed before the note because the note is built from it.
   */
  const notFitted = new Map<number, NotFittedPosition>();
  for (const [partId, entry] of notFittedSeen) {
    if (quantities.has(partId)) continue;
    notFitted.set(partId, entry);
  }

  /*
   * ONE note for every not-fitted part, not one per part.
   *
   * These parts are absent from `quantities` and from `parts`, so without a word they simply
   * vanish from a material sheet or a summarized BOM — and a sheet that silently omits a part
   * reads as complete. A note is the honest middle: the totals stay correct, and the omission
   * is stated.
   *
   * Collapsed into a single sentence because a populated board routinely has dozens of empty
   * positions, and thirty notes would read as thirty problems. The count is of POSITIONS rather
   * than parts, since that is what somebody checking a board against its BOM is counting.
   */
  if (notFitted.size > 0) {
    const positions = [...notFitted.values()].reduce((sum, entry) => sum + entry.positions, 0);
    const named = [...notFitted.values()].map((entry) => entry.partNumber).sort();
    notes.push(
      `${positions} ${positions === 1 ? 'position is' : 'positions are'} marked not fitted and ` +
        `${positions === 1 ? 'is' : 'are'} excluded from the totals below: ${named.join(', ')}. ` +
        `${named.length === 1 ? 'It appears' : 'They appear'} on the bill of materials, but ` +
        `nothing is installed there.`
    );
  }

  return { quantities, parts, notes, notFitted, occurrences, firstLevel, parents };
}

function toExplodedPart(part: {
  id: number;
  partNumber: string;
  name: string;
  category: PartCategory;
  uom: string;
}): ExplodedPart {
  return {
    id: part.id,
    partNumber: part.partNumber,
    name: part.name,
    category: part.category,
    uom: part.uom,
  };
}
