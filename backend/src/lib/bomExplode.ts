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

  return { quantities, parts, notes, occurrences, firstLevel, parents };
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
