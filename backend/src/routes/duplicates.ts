/**
 * DUPLICATE CANDIDATES — parts that are probably the same thing.
 *
 * A part master grows duplicates the way a shared drive grows copies of a spreadsheet: an
 * engineer cannot find the resistor that is already there, enters it again under a different
 * number, and from then on two part numbers mean one physical thing. Nobody notices until a
 * BOM roll-up double-counts it or two purchase orders buy the same reel twice.
 *
 * ---------------------------------------------------------------------------------
 * THIS ENDPOINT PROPOSES AND NEVER MERGES
 * ---------------------------------------------------------------------------------
 * There is no merge action in this file. There will not be one here as a follow-up either,
 * and that is a decision rather than an omission: merging two parts would rewrite BOM lines,
 * released structures, as-built genealogy, baselines and the change history that says what
 * shipped. Those records are the evidence that the product was built the way the drawings
 * said. A button that rewrote them in one unreviewed POST would be the most destructive
 * operation in the product, and the destruction would be invisible afterwards — the old rows
 * would simply not be there to compare against.
 *
 * The right way to retire a duplicate already exists: replace it where it is used
 * (`POST /parts/:id/replace`, which refuses every usage on a released revision and says so)
 * and carry the retirement through the change process, so somebody approved it and the record
 * says who. This endpoint's whole job is to hand a human the shortlist. It says so in the
 * response `notes` as well, because the response is what a client renders and a client that
 * never read this header will put a button next to it.
 *
 * ---------------------------------------------------------------------------------
 * FOUR SIGNALS, REPORTED SEPARATELY — NEVER COLLAPSED INTO ONE NUMBER
 * ---------------------------------------------------------------------------------
 * Every group names each signal that fired on it, with a sentence saying what that signal
 * means and how many distinct matches of that kind joined the group. `score` IS NOT A
 * COMPOSITE: it is the published strength of the STRONGEST signal that fired, a selection and
 * never a sum, and `signalStrength` on the response publishes the whole scale. Two weak
 * signals must not add up to a strong one — a part sharing a category and one attribute value
 * with another part is not evidence of anything, and arithmetic that made it look like
 * evidence would put it above a genuine same-MPN duplicate.
 *
 * NO FUZZY NAME DISTANCE, deliberately. Names are compared only after normalisation (lower
 * case, every run of punctuation and whitespace reduced to one space) and then exactly. An
 * edit-distance threshold would be a number nobody in the organisation could explain, it
 * would differ between two deployments of the same product, and the list it produced would be
 * argued with once and then ignored. An exact normalised match is a claim a reader can check
 * by looking at the two names.
 *
 * ---------------------------------------------------------------------------------
 * COMPUTED, NOT STORED
 * ---------------------------------------------------------------------------------
 * Nothing here is written. There is no duplicate-candidate table, no score column and no
 * background job that populates one — there is no cron in this product, and a stored
 * candidate list would be wrong from the moment the next part was created. The grouping is
 * done in SQL on every request, so the answer is about the part master as it is now. No
 * record is created, so there is nothing to number.
 *
 * ---------------------------------------------------------------------------------
 * WHY THE RAW SQL HAS NO WHERE CLAUSE
 * ---------------------------------------------------------------------------------
 * This installation is ONE organisation. There is no tenant column on any table the SQL below
 * reads, so there is no predicate to write and nothing is being omitted — every Part in the
 * database belongs to the one installation by definition.
 *
 * Said explicitly because the hosted build of this same file answers the question differently,
 * and the difference matters to anyone comparing them. There, the statements run under
 * PostgreSQL row-level security as a NOBYPASSRLS role, and the absence of a WHERE clause is
 * safe BECAUSE the database adds one. Here there is no policy underneath: the absence of a
 * WHERE clause is safe because there is nothing to separate. Do not read the hosted file's
 * reasoning into this one, and do not add an org filter here — there is no column to filter on.
 *
 * Item-level access is a different question and IS enforced, below.
 *
 * ---------------------------------------------------------------------------------
 * ITEM-LEVEL ACCESS (rules X2–X4)
 * ---------------------------------------------------------------------------------
 * The grouping SQL is deliberately NOT access-filtered, for the reason rule X4 gives. A
 * register that silently dropped the parts a caller holds no grant for would answer "no
 * duplicate candidates" when there are three, and the one thing this screen must never do is
 * report a clean part master that is not clean. So:
 *
 *   - A part the caller may not read KEEPS ITS PLACE IN THE GROUP and loses its identity:
 *     `{ redacted: true, id: null, partNumber: 'Restricted', name: 'Restricted' }` from
 *     lib/acl.ts. `id` is null so no client can render a link to it, and `partCount` and
 *     `redactedParts` keep the size of the group honest.
 *   - A group in which the caller may read NOTHING is not listed — four `Restricted` rows are
 *     not an actionable duplicate candidate — but it is COUNTED in
 *     `counts.fullyRestrictedGroups`, with a note saying so, so the register never reads as
 *     complete when it is not.
 *   - A signal's `examples` (the MPN or the normalised name that matched) are published only
 *     from matches that contain at least one readable part, where the label is already a fact
 *     about a part the caller can see. A match whose parts are all restricted is counted in
 *     `redactedMatches` and named nowhere.
 *
 * There is no item in the request, so there is no 404-before-400 ordering to get wrong here
 * (rule X3): the endpoint names no part, and a 400 about `minScore` cannot tell a caller that
 * any particular part exists. Access is resolved against the grouped parts, before any
 * identity is read, by `hiddenIds` for the counts and `aclFilter` for the identities — two
 * questions, and the filter is the one that governs disclosure.
 */
import { Request, Router } from 'express';
import { PartCategory, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { asyncHandler, HttpError, positiveIntQuery } from '../lib/errors';
import { requireAuth } from '../middleware/auth';
import { AclUser, REDACTED, aclFilter, hiddenIds } from '../lib/acl';

const router = Router();
router.use(requireAuth);

// ---------------------------------------------------------------------------
// The signals
// ---------------------------------------------------------------------------

/**
 * The four things this endpoint can observe. Each is a separate SELECT in the SQL below and a
 * separate entry on every group that it fired on; there is no fifth, derived, blended one.
 */
const SIGNALS = [
  'SAME_MPN',
  'SAME_MPN_OTHER_MANUFACTURER',
  'SAME_NAME',
  'SAME_CATEGORY_AND_ATTRIBUTES',
] as const;

type DuplicateSignal = (typeof SIGNALS)[number];

/**
 * How much each signal is worth, published on every response so the ranking is arguable
 * rather than hidden. It is a judgement, and the reason for each step is in
 * `SIGNAL_MEANING` — a reader who disagrees with the ranking still has every signal reported
 * separately and can order the list their own way.
 *
 * `SAME_MPN` is 4 because it is very nearly proof: one manufacturer, one part number, two
 * internal parts. `SAME_CATEGORY_AND_ATTRIBUTES` is 1 because two parts can legitimately
 * share every attribute anybody bothered to fill in.
 */
const SIGNAL_STRENGTH: Record<DuplicateSignal, number> = {
  SAME_MPN: 4,
  SAME_MPN_OTHER_MANUFACTURER: 3,
  SAME_NAME: 2,
  SAME_CATEGORY_AND_ATTRIBUTES: 1,
};

/** The top of the published scale, and the ceiling `minScore` is validated against. */
const MAX_SIGNAL_STRENGTH = 4;

/**
 * What each signal actually asserts, in one sentence, carried on every group it fired on.
 *
 * These are on the response rather than in a UI string table on purpose: the sentence has to
 * state the LIMIT of the signal as well as its meaning, and a client that invented its own
 * wording would drop the limit first. "Same MPN, different manufacturer" reading as a
 * confirmed duplicate is the specific misunderstanding this text exists to prevent.
 */
const SIGNAL_MEANING: Record<DuplicateSignal, string> = {
  SAME_MPN:
    'These parts carry the same manufacturer part number from the same manufacturer. That is ' +
    'nearly always one physical part entered twice.',
  SAME_MPN_OTHER_MANUFACTURER:
    'The same manufacturer part number appears on these parts, but not always under one ' +
    'manufacturer. Manufacturer part numbers are not globally unique, so this can be a ' +
    'coincidence between two unrelated catalogues.',
  SAME_NAME:
    'These parts have the same name once upper and lower case, punctuation and spacing are ' +
    'ignored. Nothing fuzzier than that was compared: two names that differ by a character ' +
    'do not match here.',
  SAME_CATEGORY_AND_ATTRIBUTES:
    'These parts are in the same category and every custom attribute value they both carry ' +
    'is equal. It is the weakest signal here — two genuinely different parts can share every ' +
    'attribute somebody filled in.',
};

/**
 * The sort inputs, in precedence order, published on the response the way
 * routes/obsolescence.ts publishes `RISK_ORDERING`. There is no composite score to sort by,
 * so the precedence has to be visible or nobody can tell why a row is where it is.
 */
const DUPLICATE_ORDERING = ['score', 'signalCount', 'partCount', 'lowestVisiblePartId'];

// ---------------------------------------------------------------------------
// The caps — stated, never silent
// ---------------------------------------------------------------------------

/**
 * How many parts a single match may join before it stops being a duplicate signal.
 *
 * Forty parts sharing one normalised name, or one attribute value, is a naming convention or
 * a common value — not forty copies of one part. Worse, a match that broad would chain every
 * part it touches into one enormous group through the merging below and bury the real
 * candidates inside it. So a match over this size is EXCLUDED FROM THE GROUPING and counted
 * in `counts.overBroadMatches`, with a note that says how many and why; it is not silently
 * dropped and it is not silently included.
 */
const MAX_MATCH_PARTS = 25;

/**
 * How large a merged group may get. Matches that overlap are merged (see `PartGroups`), so
 * chains form: A shares a name with B, B shares attributes with C. Past this size the chain
 * is no longer a claim that these are all the same thing, so it is excluded and counted in
 * `counts.overLargeGroups`.
 */
const MAX_GROUP_PARTS = 40;

/**
 * How many matches the grouping reads before it stops.
 *
 * Scanned in signal-strength order, so the cap can only ever cost the WEAKEST signals: the
 * same-MPN matches are read first and are never the ones left behind. `counts.matchesMatching`
 * is complete (it comes from a count over all matches, not from the length of this list), so a
 * capped report still states the size of the problem, and `truncated` plus a note say that it
 * was capped.
 */
const MAX_MATCHES_SCANNED = 2000;

/** Labels published per signal per group. Enough to see what matched, not a second register. */
const EXAMPLES_PER_SIGNAL = 3;

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

// ---------------------------------------------------------------------------
// Response DTO shapes
// ---------------------------------------------------------------------------

interface PartRefDto {
  id: number;
  partNumber: string;
  name: string;
  description: string | null;
  category: PartCategory;
  uom: string;
  /**
   * Carried so a reader can see which of a group came first. It is NOT a recommendation about
   * which to keep — see the note of the same name on the response.
   */
  createdAt: string;
}

interface SignalDto {
  signal: DuplicateSignal;
  /** From `SIGNAL_STRENGTH`, published per row as well as in the response-level scale. */
  strength: number;
  /** How many distinct matches of this kind joined parts in this group. */
  matches: number;
  /**
   * What matched — an MPN, a normalised name, or the category and attribute count. Taken only
   * from matches holding at least one readable part, so a label is never a fact about a part
   * the caller may not see.
   */
  examples: string[];
  /** Matches of this kind in which no part was readable, so nothing could be named. */
  redactedMatches: number;
  /** From `SIGNAL_MEANING` — what this signal means, and what it does not. */
  meaning: string;
}

interface DuplicateGroupDto {
  /**
   * The parts in the group, in id order, which is creation order. A part the caller may not
   * read keeps its place as `REDACTED` (rule X4) rather than being dropped.
   */
  parts: (PartRefDto | typeof REDACTED)[];
  /** Every part in the group, readable or not. */
  partCount: number;
  /** How many of them were stripped. `partCount - redactedParts` is what is named above. */
  redactedParts: number;
  /** Every signal that fired, strongest first. */
  signals: SignalDto[];
  /** The strongest signal that fired. */
  strongestSignal: DuplicateSignal;
  /**
   * `SIGNAL_STRENGTH[strongestSignal]`, and NOTHING ELSE. Not a sum, not an average and not a
   * blend: the strength of the strongest signal that fired, so two weak signals cannot add up
   * to a strong one. `minScore` filters on exactly this.
   */
  score: number;
  /** The values the sort used, in the order it used them — see `ordering` on the response. */
  sortKey: {
    score: number;
    signalCount: number;
    partCount: number;
    /**
     * The lowest part id in the group THAT THIS CALLER MAY READ. Never a restricted part's id:
     * a redacted part's identity is kept out of the payload entirely (rule X4), and a
     * tie-breaker is still an identity.
     */
    lowestVisiblePartId: number;
  };
}

interface DuplicateReportDto {
  asOf: string;
  items: DuplicateGroupDto[];
  /** Groups listed for this caller at this `minScore` — the length of the whole list. */
  total: number;
  page: number;
  pageSize: number;
  /** True when the match cap was reached, so there may be further groups not found. */
  truncated: boolean;
  counts: {
    /** Same as `total`. Repeated here so the counts block reads on its own. */
    groups: number;
    /** Groups that fired each signal, over the whole list rather than the page. */
    groupsBySignal: Record<DuplicateSignal, number>;
    /** Matches of each kind within the breadth cap. Complete — from a count, not a length. */
    matchesBySignal: Record<DuplicateSignal, number>;
    /** Matches read by the grouping, and matches within the breadth cap in all. */
    matchesScanned: number;
    matchesWithinCap: number;
    /** Matches too broad to be a duplicate signal — see `MAX_MATCH_PARTS`. */
    overBroadMatches: number;
    /** Groups that chained past `MAX_GROUP_PARTS` and were excluded. */
    overLargeGroups: number;
    /** Groups excluded by `minScore`. Counted so the filter cannot hide its own effect. */
    belowMinScore: number;
    /**
     * Groups at this `minScore` in which the caller may read no part at all. Counted, never
     * listed: there is nothing in them to act on, and a register that omitted them without
     * saying so would read as complete when it is not. Counted AFTER `belowMinScore` so the
     * two cannot describe the same group — see the funnel in the handler.
     */
    fullyRestrictedGroups: number;
  };
  /** The whole published strength scale, so `score` is never an unexplained number. */
  signalStrength: Record<DuplicateSignal, number>;
  /** The sort inputs, in precedence order. There is no composite score. */
  ordering: string[];
  notes: string[];
}

// ---------------------------------------------------------------------------
// The grouping SQL
// ---------------------------------------------------------------------------

/**
 * A match: one key that two or more internal parts share, and the parts that share it.
 *
 * Grouped in SQL rather than in Node, because a part master is tens of thousands of rows with
 * an AML row or several on each. Loading them to group them in memory would transfer the whole
 * part master on every request; these are four hash aggregates that transfer only the matches.
 */
interface MatchRow {
  signal: string;
  label: string;
  parts: number;
  ids: number[];
}

interface MatchStatRow {
  signal: string;
  withinCap: number;
  overBroad: number;
}

/**
 * The four signals, as one CTE each.
 *
 * Shared between the two statements below as one `Prisma.Sql` fragment, so the rows and the
 * counts cannot be computed from two different definitions of what a match is — which is the
 * way a "showing 20 of 60" that does not add up gets written.
 *
 * NOTES ON THE PREDICATES, each of which is a decision:
 *  - No `orgId` anywhere. See the header: RLS scopes every one of these tables.
 *  - MPNs are compared case-insensitively and trimmed (`lower(btrim(...))`), matching
 *    `nameKey` in routes/catalog.ts, which is how the catalog importer already decides that
 *    two MPNs are the same MPN. A blank MPN matches nothing — it is an empty cell, not a
 *    shared value.
 *  - AML sourcing status is deliberately ignored. A part whose AML row is OBSOLETE to us was
 *    still entered twice, and filtering by status would hide exactly the historical duplicates
 *    somebody is trying to clean up.
 *  - Names: lower case, then every run of characters that is not a-z or 0-9 becomes one space,
 *    then trim. Deliberately not locale-dependent: `[[:alnum:]]` would behave differently
 *    under a C collation than under en_US, so the same two parts would group on one deployment
 *    and not another. A name that normalises to the empty string is EXCLUDED — without that
 *    guard every part named only in a non-Latin script would collide into one enormous group.
 *  - Attributes: a part's values are fingerprinted as `attributeDefId=value` pairs ordered by
 *    definition id, so the comparison is "the same definitions with the same values", not "the
 *    same number of values". `AttributeDef` is unique per (category, name), so the definition
 *    ids already imply the category; it is in the GROUP BY anyway so the label can state it.
 *    Values are compared exactly after trimming surrounding whitespace — deciding that 'Black'
 *    and 'black' are the same value is a judgement about the data that this endpoint does not
 *    make. A blank value is not a value and is excluded.
 *  - `array_agg(DISTINCT ...)` returns the ids ascending, so `ids[1]` is the lowest and the
 *    ordering below is deterministic.
 */
const MATCH_CTE = Prisma.sql`
  WITH aml AS (
    SELECT "partId", "manufacturerId", lower(btrim("mpn")) AS k
    FROM "ManufacturerPart"
    WHERE btrim("mpn") <> ''
  ),
  same_mpn AS (
    SELECT 1 AS signal_rank,
           'SAME_MPN' AS signal,
           k AS label,
           count(DISTINCT "partId")::int AS parts,
           array_agg(DISTINCT "partId") AS ids
    FROM aml
    GROUP BY "manufacturerId", k
    HAVING count(DISTINCT "partId") > 1
  ),
  cross_mpn AS (
    SELECT 2 AS signal_rank,
           'SAME_MPN_OTHER_MANUFACTURER' AS signal,
           k AS label,
           count(DISTINCT "partId")::int AS parts,
           array_agg(DISTINCT "partId") AS ids
    FROM aml
    GROUP BY k
    HAVING count(DISTINCT "partId") > 1 AND count(DISTINCT "manufacturerId") > 1
  ),
  part_name AS (
    SELECT "id" AS "partId",
           btrim(regexp_replace(lower("name"), '[^a-z0-9]+', ' ', 'g')) AS k
    FROM "Part"
  ),
  same_name AS (
    SELECT 3 AS signal_rank,
           'SAME_NAME' AS signal,
           k AS label,
           count(DISTINCT "partId")::int AS parts,
           array_agg(DISTINCT "partId") AS ids
    FROM part_name
    WHERE k <> ''
    GROUP BY k
    HAVING count(DISTINCT "partId") > 1
  ),
  part_attrs AS (
    SELECT "partId",
           count(*)::int AS n,
           md5(
             string_agg(
               "attributeDefId"::text || '=' || btrim("value"),
               chr(31) ORDER BY "attributeDefId"
             )
           ) AS fp
    FROM "PartAttributeValue"
    WHERE btrim("value") <> ''
    GROUP BY "partId"
  ),
  same_attrs AS (
    SELECT 4 AS signal_rank,
           'SAME_CATEGORY_AND_ATTRIBUTES' AS signal,
           p."category"::text || ', all ' || a.n::text || ' attribute values equal' AS label,
           count(DISTINCT a."partId")::int AS parts,
           array_agg(DISTINCT a."partId") AS ids
    FROM part_attrs a
    JOIN "Part" p ON p."id" = a."partId"
    GROUP BY p."category", a.n, a.fp
    HAVING count(DISTINCT a."partId") > 1
  ),
  matches AS (
    SELECT signal_rank, signal, label, parts, ids FROM same_mpn
    UNION ALL SELECT signal_rank, signal, label, parts, ids FROM cross_mpn
    UNION ALL SELECT signal_rank, signal, label, parts, ids FROM same_name
    UNION ALL SELECT signal_rank, signal, label, parts, ids FROM same_attrs
  )`;

/**
 * The matches the grouping will read: within the breadth cap, strongest signal first.
 *
 * `ORDER BY signal_rank` before anything else is what makes the scan cap safe to state — see
 * `MAX_MATCHES_SCANNED`. Within a signal the widest matches come first, because a key shared
 * by five parts is a bigger problem than one shared by two.
 */
const matchesSql = Prisma.sql`
  ${MATCH_CTE}
  SELECT signal, label, parts, ids
  FROM matches
  WHERE parts <= ${MAX_MATCH_PARTS}
  ORDER BY signal_rank ASC, parts DESC, ids[1] ASC
  LIMIT ${MAX_MATCHES_SCANNED}`;

/**
 * The complete counts, per signal, over every match — including the ones the scan cap and the
 * breadth cap leave out. This is what lets a capped report still say how big the problem is,
 * which is the trade routes/obsolescence.ts makes at its own row caps.
 */
const matchStatsSql = Prisma.sql`
  ${MATCH_CTE}
  SELECT signal,
         (count(*) FILTER (WHERE parts <= ${MAX_MATCH_PARTS}))::int AS "withinCap",
         (count(*) FILTER (WHERE parts > ${MAX_MATCH_PARTS}))::int AS "overBroad"
  FROM matches
  GROUP BY signal`;

// ---------------------------------------------------------------------------
// Merging matches into groups
// ---------------------------------------------------------------------------

/**
 * Union-find over part ids: two parts are in the same group when some match named them both,
 * directly or through another part.
 *
 * A match is a SET, not a pair, so a match of five parts is five unions rather than ten pair
 * comparisons — which is why the grouping stays linear in the number of parts rather than
 * quadratic. Chains are inherent to this (A~B by name, B~C by attributes puts A, B and C
 * together); `MAX_GROUP_PARTS` is what stops a chain from becoming the whole part master, and
 * the group reports every signal that fired inside it so a reader can see what joined what.
 */
class PartGroups {
  private readonly parent = new Map<number, number>();

  private find(id: number): number {
    let root = id;
    for (;;) {
      const next = this.parent.get(root);
      if (next === undefined) {
        this.parent.set(root, root);
        break;
      }
      if (next === root) break;
      root = next;
    }
    // Path compression, so a long chain is walked once rather than on every lookup.
    let walk = id;
    for (;;) {
      const next = this.parent.get(walk);
      if (next === undefined || next === walk) break;
      this.parent.set(walk, root);
      walk = next;
    }
    return root;
  }

  /** Put every part of one match in the same group. */
  add(ids: readonly number[]): void {
    if (ids.length === 0) return;
    const first = ids[0];
    for (const id of ids) this.union(first, id);
  }

  private union(a: number, b: number): void {
    const rootA = this.find(a);
    const rootB = this.find(b);
    if (rootA === rootB) return;
    // The lower id always wins, so the same input produces the same roots every time.
    if (rootA < rootB) this.parent.set(rootB, rootA);
    else this.parent.set(rootA, rootB);
  }

  /** The group a part ended up in. */
  rootOf(id: number): number {
    return this.find(id);
  }
}

/** One group under construction: its parts, and the matches that joined them. */
interface GroupDraft {
  partIds: Set<number>;
  matches: MatchRow[];
}

/** A group that survived the funnel, with everything the sort and the DTO need. */
interface ScoredGroup {
  draft: GroupDraft;
  /** Every part in the group, id order, which is creation order. */
  sortedIds: number[];
  /** The subset this caller may read. Never empty — an empty one is counted, not listed. */
  visibleIds: number[];
  /** Every signal that fired, strongest first. Never empty. */
  signals: DuplicateSignal[];
  score: number;
  lowestVisiblePartId: number;
}

// ---------------------------------------------------------------------------
// Request plumbing
// ---------------------------------------------------------------------------

function aclUser(req: Request): AclUser {
  if (!req.user) throw new HttpError(401, 'Not authenticated');
  return { id: req.user.id, role: req.user.role };
}

/**
 * `minScore` — a floor on the STRENGTH OF THE STRONGEST SIGNAL, not on a composite.
 *
 * Validated here rather than through `positiveIntQuery` because this one has a ceiling as well
 * as a floor, and the refusal has to say what the scale is: a caller who passes 7 has
 * misunderstood what the parameter is, and `Invalid minScore` would not tell them. This is not
 * a second copy of a shared validator — it is a different rule, and the message says so.
 *
 * Refused rather than clamped: a silently-ignored `minScore` would under- or over-report with
 * no sign on the response that the filter the caller asked for was not the filter applied.
 */
function parseMinScore(value: unknown): number {
  if (typeof value !== 'string' || value.trim() === '') return 1;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_SIGNAL_STRENGTH) {
    throw new HttpError(
      400,
      `minScore must be a whole number from 1 to ${MAX_SIGNAL_STRENGTH}: 1 includes every ` +
        `signal, ${MAX_SIGNAL_STRENGTH} only parts carrying the same manufacturer part number ` +
        'from the same manufacturer'
    );
  }
  return parsed;
}

/**
 * The SQL emits only the four literals in `SIGNALS`, and this guards the cast anyway. A
 * mistyped literal in a future edit to the CTE would otherwise index `SIGNAL_STRENGTH` with a
 * key it does not have, and the group would sort on `NaN` — a silently misordered register
 * rather than a loud error.
 */
function asSignal(value: string): DuplicateSignal | null {
  return (SIGNALS as readonly string[]).includes(value) ? (value as DuplicateSignal) : null;
}

function emptySignalCounts(): Record<DuplicateSignal, number> {
  return {
    SAME_MPN: 0,
    SAME_MPN_OTHER_MANUFACTURER: 0,
    SAME_NAME: 0,
    SAME_CATEGORY_AND_ATTRIBUTES: 0,
  };
}

function byStrengthDesc(a: DuplicateSignal, b: DuplicateSignal): number {
  return SIGNAL_STRENGTH[b] - SIGNAL_STRENGTH[a];
}

// ---------------------------------------------------------------------------
// GET /parts/duplicates — the shortlist
// ---------------------------------------------------------------------------

/**
 * The shortlist.
 *
 * This router is mounted AHEAD of `partsRouter` in src/index.ts, because `GET /parts/:id` is
 * a matching route for this path and Express takes the first match. Mounted after it, every
 * request here would be answered by `idParam('duplicates')` with `400 Invalid id` — loud
 * rather than silent, but wrong. The mount order carries a comment saying so.
 */
router.get(
  '/parts/duplicates',
  asyncHandler(async (req, res) => {
    const user = aclUser(req);
    const asOf = new Date();

    // No item is named by this request, so nothing here can leak an item's existence (rule
    // X3): these three are refused before any database work for the ordinary reason, that a
    // request whose paging nobody can parse should not be answered with a guess.
    const minScore = parseMinScore(req.query.minScore);
    const page = positiveIntQuery(req.query.page, 'page', 1);
    const pageSize = Math.min(
      MAX_PAGE_SIZE,
      positiveIntQuery(req.query.pageSize, 'pageSize', DEFAULT_PAGE_SIZE)
    );

    /*
     * Both statements in ONE transaction, at REPEATABLE READ.
     *
     * They have to agree about which parts exist: the rows say "these two parts share an MPN"
     * and the counts say "of 60 matches". Read at READ COMMITTED each statement takes its own
     * snapshot, so a part created between them would make the counts describe a different part
     * master from the groups — and a "showing 20 of 60" that does not add up is exactly the
     * kind of quietly wrong number this report exists to replace. Read-only, so there is no
     * write conflict to serialise against and the isolation level costs nothing.
     *
     * This is NOT the waiver-consumption case (routes/waivers.ts), where the transaction
     * deliberately passes no isolation level: there the point is a fresh snapshot per
     * statement under an advisory lock, so a count cannot miss a row that just landed. Here
     * nothing is written and nothing is locked.
     *
     * Everything that does not need to agree — the access resolution and the part identities —
     * runs AFTER the transaction has closed, on the pooled client, rather than opening a
     * second connection while this one is still held.
     */
    const { matchRows, statRows } = await prisma.$transaction(
      async (tx) => ({
        matchRows: await tx.$queryRaw<MatchRow[]>(matchesSql),
        statRows: await tx.$queryRaw<MatchStatRow[]>(matchStatsSql),
      }),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
    );

    const matchesBySignal = emptySignalCounts();
    let matchesWithinCap = 0;
    let overBroadMatches = 0;
    for (const row of statRows) {
      const signal = asSignal(row.signal);
      if (!signal) continue;
      matchesBySignal[signal] = row.withinCap;
      matchesWithinCap += row.withinCap;
      overBroadMatches += row.overBroad;
    }

    // Merge the matches into groups. Rows with an unrecognised signal are dropped here rather
    // than grouped under a strength nobody published.
    const usable = matchRows.filter((row) => asSignal(row.signal) !== null && row.ids.length > 1);
    const groups = new PartGroups();
    for (const row of usable) groups.add(row.ids);

    const drafts = new Map<number, GroupDraft>();
    for (const row of usable) {
      const root = groups.rootOf(row.ids[0]);
      let draft = drafts.get(root);
      if (!draft) {
        draft = { partIds: new Set<number>(), matches: [] };
        drafts.set(root, draft);
      }
      draft.matches.push(row);
      for (const id of row.ids) draft.partIds.add(id);
    }

    /*
     * Who may read what, once, from the SMALL side of the question (lib/acl.ts `hiddenIds`).
     *
     * `visibleIds` is the usual primitive for a redacted traversal, but it takes an `IN` list,
     * and the list here is every part in every group — up to `MAX_MATCHES_SCANNED` ×
     * `MAX_MATCH_PARTS` ids, which is the bind-parameter ceiling `visibleIds` documents as its
     * own limit. `hiddenIds` is the complement and is deliberately the small side: only a part
     * somebody deliberately restricted can be hidden at all. It is one query whose cost does
     * not grow with the number of groups, and it is what the module documents for a list whose
     * rows cannot be reached relationally — which a raw-SQL aggregate's output cannot be.
     *
     * It governs the COUNTS. What is actually NAMED is governed by `aclFilter` on the identity
     * read below, so a disagreement between the two can only ever redact more, never less.
     */
    const hidden = new Set(await hiddenIds('PART', user));

    let overLargeGroups = 0;
    let fullyRestrictedGroups = 0;
    let belowMinScore = 0;

    /*
     * THE FUNNEL, AND ITS ORDER IS PART OF WHAT THE COUNTS MEAN.
     *
     * Each count below describes the population left by the step before it, so the three can
     * be read as one sentence and cannot overlap: too broad to be a group, then too weak for
     * the filter the caller asked for, then nothing in it the caller may name. Moving the
     * access step above `minScore` would make `fullyRestrictedGroups` include groups the
     * filter would have excluded anyway, and the note about it would then imply there is more
     * behind the wall than there is.
     */
    const scored: ScoredGroup[] = [];
    for (const draft of drafts.values()) {
      if (draft.partIds.size > MAX_GROUP_PARTS) {
        // A chain this wide is not a claim that these are all the same thing. Counted, with a
        // note, rather than listed as a group nobody could act on or dropped in silence.
        overLargeGroups += 1;
        continue;
      }
      const signals = [
        ...new Set(
          draft.matches.flatMap((row) => {
            const signal = asSignal(row.signal);
            return signal === null ? [] : [signal];
          })
        ),
      ].sort(byStrengthDesc);
      // `usable` only admits rows whose signal is one of the four, so this cannot be empty —
      // and if a future edit made it possible, an empty group is dropped rather than scored
      // against a `Math.max` of nothing, which is `-Infinity`.
      if (signals.length === 0) continue;
      const score = Math.max(...signals.map((signal) => SIGNAL_STRENGTH[signal]));
      if (score < minScore) {
        belowMinScore += 1;
        continue;
      }
      const sortedIds = [...draft.partIds].sort((a, b) => a - b);
      const visible = sortedIds.filter((id) => !hidden.has(id));
      if (visible.length === 0) {
        // Rule X4's count-don't-drop, in the only form that makes sense here: there is nothing
        // in this group the caller may name, so the group is a number rather than a row.
        fullyRestrictedGroups += 1;
        continue;
      }
      scored.push({
        draft,
        sortedIds,
        visibleIds: visible,
        signals,
        score,
        lowestVisiblePartId: visible[0],
      });
    }

    // The published ordering (`DUPLICATE_ORDERING`), in the same order: strongest signal first,
    // then the number of independent signals agreeing, then the size of the group, then the
    // lowest readable part id so paging is stable.
    scored.sort(
      (a, b) =>
        b.score - a.score ||
        b.signals.length - a.signals.length ||
        b.sortedIds.length - a.sortedIds.length ||
        a.lowestVisiblePartId - b.lowestVisiblePartId
    );

    const groupsBySignal = emptySignalCounts();
    for (const group of scored) {
      for (const signal of group.signals) groupsBySignal[signal] += 1;
    }

    const pageGroups = scored.slice((page - 1) * pageSize, (page - 1) * pageSize + pageSize);

    /*
     * The identities, for this page only, through `aclFilter` (rule X2) — bounded by
     * `pageSize` × `MAX_GROUP_PARTS` whatever the size of the part master.
     *
     * The filter is applied even though `hidden` has already excluded these ids: it is the
     * enforcement point, and a part it does not return is redacted below. Reading identities
     * for a whole report rather than a page is the mistake `waiverSummaryInclude` avoids by
     * not including usage rows — the same trade, one level up.
     */
    const pageIds = pageGroups.flatMap((group) => group.visibleIds);
    const partRows =
      pageIds.length === 0
        ? []
        : await prisma.part.findMany({
            where: { id: { in: pageIds }, ...(aclFilter('PART', user) as Prisma.PartWhereInput) },
            select: {
              id: true,
              partNumber: true,
              name: true,
              description: true,
              category: true,
              uom: true,
              createdAt: true,
            },
          });
    const partById = new Map(partRows.map((row) => [row.id, row]));

    const items: DuplicateGroupDto[] = pageGroups.map((group) => {
      const parts = group.sortedIds.map((id) => {
        const row = partById.get(id);
        // The row stays and the identity goes (rule X4). `id` is null in `REDACTED`, so a
        // client cannot link to a part it was not allowed to be told about.
        if (!row) return { ...REDACTED };
        return {
          id: row.id,
          partNumber: row.partNumber,
          name: row.name,
          description: row.description,
          category: row.category,
          uom: row.uom,
          createdAt: row.createdAt.toISOString(),
        };
      });
      const redactedParts = parts.filter((part) => 'redacted' in part).length;

      const signals: SignalDto[] = group.signals.map((signal) => {
        const matches = group.draft.matches.filter((row) => row.signal === signal);
        const named = matches.filter((row) => row.ids.some((id) => partById.has(id)));
        return {
          signal,
          strength: SIGNAL_STRENGTH[signal],
          matches: matches.length,
          // Labels only from matches holding a part this caller can read — where the label is
          // already a fact about a part they can see. A match whose parts are all restricted is
          // counted and named nowhere.
          examples: named.slice(0, EXAMPLES_PER_SIGNAL).map((row) => row.label),
          redactedMatches: matches.length - named.length,
          meaning: SIGNAL_MEANING[signal],
        };
      });

      return {
        parts,
        partCount: group.sortedIds.length,
        redactedParts,
        signals,
        strongestSignal: group.signals[0],
        score: group.score,
        sortKey: {
          score: group.score,
          signalCount: group.signals.length,
          partCount: group.sortedIds.length,
          lowestVisiblePartId: group.lowestVisiblePartId,
        },
      };
    });

    const truncated = matchesWithinCap > matchRows.length;

    const notes: string[] = [
      'This report proposes; it never merges. There is no merge action here and there will ' +
        'not be one: merging two parts would rewrite BOM lines, released structures, as-built ' +
        'genealogy and the change history that says what shipped. Retire a duplicate the way ' +
        'the product already supports — replace it where it is used, and carry the retirement ' +
        'through the change process, so somebody approved it and the record says who.',
      'What this looks at: manufacturer part numbers, part names and custom attribute ' +
        'values. Nothing else. It cannot know that two differently-named parts are ' +
        'interchangeable, and a part with no AML rows and a name nothing else shares will ' +
        'never appear here however many times it has been duplicated. An empty list is not ' +
        'evidence that the part master is clean.',
      'Names are compared only after lower-casing and reducing every run of punctuation and ' +
        'whitespace to one space, and then exactly. There is no fuzzy distance scoring: two ' +
        'names that differ by a character do not match, because a threshold nobody can ' +
        'explain produces a list nobody trusts. Only letters a-z and digits survive the ' +
        'normalisation, so a name written in another script is compared on what remains, and ' +
        'a name with none of them is not compared at all.',
      '`score` is the strength of the strongest signal that fired, never a sum: two weak ' +
        'signals do not add up to a strong one. Every signal is reported separately with its ' +
        'own strength and its own meaning, and `signalStrength` publishes the whole scale.',
      'This report does not say which part in a group is the one to keep. That depends on ' +
        'what is released, what is used where and what has shipped, which is a judgement for ' +
        'the people making the change. The parts are listed oldest first only so the order is ' +
        'predictable.',
    ];

    if (minScore > 1) {
      notes.push(
        `Only groups whose strongest signal is at least ${minScore} are shown. ` +
          `${belowMinScore} further ${belowMinScore === 1 ? 'group was' : 'groups were'} found ` +
          'and excluded by that filter.'
      );
    }
    if (truncated) {
      notes.push(
        `The grouping stopped after reading ${matchRows.length} of ${matchesWithinCap} ` +
          'matches, strongest signal first — so the same-manufacturer-part-number matches are ' +
          'all in, and what was left behind is the weaker end. There may be further groups ' +
          'this report does not show. `counts.matchesBySignal` is complete.'
      );
    }
    if (overBroadMatches > 0) {
      notes.push(
        `${overBroadMatches} ${overBroadMatches === 1 ? 'match is' : 'matches are'} shared by ` +
          `more than ${MAX_MATCH_PARTS} parts — a naming convention or a common attribute ` +
          'value rather than a duplicate. They are counted here and excluded from the ' +
          'grouping, because including them would chain unrelated parts into one group and ' +
          'bury the real candidates in it.'
      );
    }
    if (overLargeGroups > 0) {
      notes.push(
        `${overLargeGroups} ${overLargeGroups === 1 ? 'group was' : 'groups were'} excluded ` +
          `for holding more than ${MAX_GROUP_PARTS} parts. Signals chain — one part can be ` +
          'joined to the next by a name and to another by its attributes — and past that size ' +
          'the chain is no longer a claim that these are all the same thing.'
      );
    }
    if (fullyRestrictedGroups > 0) {
      notes.push(
        `${fullyRestrictedGroups} further ${fullyRestrictedGroups === 1 ? 'group' : 'groups'} ` +
          'hold only parts you do not have access to. They are counted rather than listed — ' +
          'there is nothing in them you could act on — but they are counted, because a ' +
          'register that left them out in silence would read as complete when it is not.'
      );
    }
    if (items.some((item) => item.redactedParts > 0)) {
      notes.push(
        'Some groups contain a part you do not have access to. It keeps its place in the ' +
          'group and shows as Restricted with no id: the group would otherwise look smaller ' +
          'than it is. `redactedParts` says how many per group.'
      );
    }

    const report: DuplicateReportDto = {
      asOf: asOf.toISOString(),
      items,
      total: scored.length,
      page,
      pageSize,
      truncated,
      counts: {
        groups: scored.length,
        groupsBySignal,
        matchesBySignal,
        matchesScanned: matchRows.length,
        matchesWithinCap,
        overBroadMatches,
        overLargeGroups,
        belowMinScore,
        fullyRestrictedGroups,
      },
      signalStrength: SIGNAL_STRENGTH,
      ordering: DUPLICATE_ORDERING,
      notes,
    };
    res.json(report);
  })
);

export default router;
