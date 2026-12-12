/**
 * RISK REGISTER — design and process FMEA (`Risk`, `RiskMitigation`).
 *
 * One failure mode per row: what goes wrong, what it does, why, and the three judgements an
 * FMEA scores it with. See the doc comments on `model Risk` and `model RiskMitigation`, which
 * record the same two rules this file exists to hold.
 *
 * ---------------------------------------------------------------------------------
 * THE TWO RULES, AND THEY ARE THE WHOLE FEATURE
 * ---------------------------------------------------------------------------------
 *  A. RPN IS COMPUTED, NEVER STORED, AND NEVER THE ONLY THING REPORTED. Severity, occurrence
 *     and detection are three judgements about three different things; their product is a
 *     lossy summary of all three. 10x2x2 and 2x10x2 are both 40, and one of them kills
 *     somebody. So there is no RPN column, `rpn` is multiplied on every read, every response
 *     carries all four numbers, and the register is ordered by SEVERITY FIRST — then RPN, then
 *     occurrence — with the ordering published on the response (`ordering`) and the values it
 *     used printed on the row it decided (`sortKey`). A reader must be able to see which input
 *     put a row where it is, which a single score hides by construction. Same shape and the
 *     same reasoning as `GET /obsolescence/risk`.
 *  B. A MITIGATION MAY LOWER OCCURRENCE OR DETECTION. IT MAY NOT LOWER SEVERITY. Severity is a
 *     property of the EFFECT — how bad it is when it happens — and no amount of inspection or
 *     process control makes a consequence less bad. `assertResidualNotBelowSeverity` is the
 *     only place that rule lives: a column-local 1-10 bound cannot see the parent row, so no
 *     CHECK could express it — and this build has no CHECKs at all. That makes this route the
 *     rule's sole enforcement point, which makes it MORE important, not less — and it is
 *     enforced from both sides, because raising a risk's severity above an already-recorded
 *     residual would talk the same number down in the other direction.
 *
 * Residual scores are NULL until somebody re-scores, and an absent residual is never read as
 * "unchanged": it is reported as not re-scored, counted, and named in `notes`. A register that
 * inferred "the same as before" from a blank would be inventing the one judgement nobody made.
 *
 * ---------------------------------------------------------------------------------
 * WHY THE RAW STATEMENTS NAME NO ORGANISATION
 * ---------------------------------------------------------------------------------
 * This installation is ONE organisation. `Risk` and `RiskMitigation` carry no tenant column,
 * there are no row-level security policies, and the queries below are the whole of the access
 * story alongside the ACL checks described next. Do not read a multi-tenant rationale into the
 * absence of an org filter here: there is nothing to filter by. The advisory lock takes one
 * key for the same reason — a second key identifying the tenant would have nothing to name.
 *
 * ---------------------------------------------------------------------------------
 * ITEM-LEVEL ACCESS
 * ---------------------------------------------------------------------------------
 * `Risk` is not one of the five ACL-bearing types. The PART it is raised against is, and so is
 * the PROJECT — so this file follows the shape routes/waivers.ts uses:
 *
 *   - READS list and serve every risk row, with the identity of a restricted part, project,
 *     ECN or document stripped in place and COUNTED (rule X4). This is the X4a "YES" case: a
 *     risk register that silently dropped the rows a caller holds no grant for would answer
 *     "no outstanding exceptions" when there are three, and a reader would draw exactly the
 *     wrong conclusion from the absence. A redacted ref carries `redacted: true` and `id: null`
 *     so no client can link to the hidden item (rule X4b) — a real id with a 'Restricted'
 *     label still hands it everything it needs to render the link, and it will.
 *   - WRITES are gated with `assertCanWrite` on the risk's anchor, which answers 404 for an
 *     item the caller may not read (rule X3 — never 403, which would confirm it exists) and
 *     403 for one they may read but not change. Access is resolved BEFORE any body or enum
 *     validation, because a 400 raised ahead of the access check already tells the caller the
 *     item exists.
 */
import { Request, Router } from 'express';
import { MitigationState, PartCategory, Prisma, RiskKind, RiskStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { withNumberLock } from '../lib/plm';
import { AclUser, aclFilter, assertCanWrite, REDACTED, visibleIds } from '../lib/acl';
import { asyncHandler, HttpError, idParam } from '../lib/errors';
import { requireAuth } from '../middleware/auth';

const router = Router();
router.use(requireAuth);

// ---------------------------------------------------------------------------
// Response DTO shapes
// ---------------------------------------------------------------------------

interface UserRefDto {
  id: number;
  name: string;
}
interface PartRefDto {
  id: number;
  partNumber: string;
  name: string;
  category: PartCategory;
  uom: string;
}
interface ProjectRefDto {
  id: number;
  code: string;
  name: string;
}
/**
 * `Requirement` is NOT one of the five ACL-bearing types — it carries no `acls` relation — so
 * there is no redacted variant of this ref and none is faked. Inventing one would imply a
 * restriction the model cannot express and the enforcement point does not know about.
 */
interface RequirementRefDto {
  id: number;
  reqNumber: string;
  title: string;
}
interface EcnRefDto {
  id: number;
  ecnNumber: string;
}
interface DocumentRefDto {
  id: number;
  docNumber: string;
  title: string;
}

/**
 * The redacted stand-in for a linked item the caller may not read (rule X4), in the shape
 * routes/projects.ts fixed: the four core fields come from the shared `REDACTED`, and a ref
 * whose contract declares other identity fields gets them as the same constant — so nothing of
 * the hidden item's real data survives while every field the UI reads still exists.
 *
 * `id` IS NULL, which is the part that matters. `status`, `kind` and `category` are DROPPED
 * rather than nulled: the state of a hidden item is real data about a hidden item, and no
 * total on these responses is computed from it.
 */
type RedactedProjectRefDto = typeof REDACTED & { code: 'Restricted' };
type RedactedEcnRefDto = typeof REDACTED & { ecnNumber: 'Restricted' };
type RedactedDocumentRefDto = typeof REDACTED & { docNumber: 'Restricted'; title: 'Restricted' };

const REDACTED_PROJECT: RedactedProjectRefDto = Object.freeze({
  ...REDACTED,
  code: 'Restricted',
} as const);
const REDACTED_ECN: RedactedEcnRefDto = Object.freeze({
  ...REDACTED,
  ecnNumber: 'Restricted',
} as const);
const REDACTED_DOCUMENT: RedactedDocumentRefDto = Object.freeze({
  ...REDACTED,
  docNumber: 'Restricted',
  title: 'Restricted',
} as const);

/**
 * Rule A on the wire: the three inputs AND their product, together, always.
 *
 * `rpn` is a multiplication performed in `scoreOf`. There is no column, nothing to drift when
 * an input is edited, and nothing that can be reported without the inputs beside it.
 */
interface RiskScoreDto {
  severity: number;
  occurrence: number;
  detection: number;
  /** `severity * occurrence * detection`, computed on read. Never stored, never sorted alone. */
  rpn: number;
}

/**
 * What somebody re-scored a mitigation to, which is usually nothing yet.
 *
 * Each number is independently nullable, exactly as the column is, and `rpn` is null unless all
 * three are present — a product of two numbers and a blank is not a score. Nothing here is ever
 * filled in from the risk's own score: that would turn "nobody has re-scored this" into "it is
 * unchanged", which is a judgement nobody made.
 */
interface ResidualScoreDto {
  severity: number | null;
  occurrence: number | null;
  detection: number | null;
  rpn: number | null;
}

/** Said in a word, so no client has to re-derive it from three nulls and get it wrong. */
type ResidualState = 'RE_SCORED' | 'PARTIALLY_RE_SCORED' | 'NOT_RE_SCORED';

interface MitigationDto {
  id: number;
  description: string;
  state: MitigationState;
  requirement: RequirementRefDto | null;
  ecn: EcnRefDto | RedactedEcnRefDto | null;
  document: DocumentRefDto | RedactedDocumentRefDto | null;
  residual: ResidualScoreDto;
  residualState: ResidualState;
  completedAt: string | null;
  completedBy: UserRefDto | null;
  createdBy: UserRefDto;
  createdAt: string;
}

/** The lowest residual reached, and WHICH mitigation reached it. */
interface LowestResidualDto extends RiskScoreDto {
  mitigationId: number;
}

/**
 * What the mitigations add up to — reported as counts rather than as a verdict, because every
 * one of these numbers changes what the residual score means.
 */
interface RiskResidualDto {
  mitigations: number;
  done: number;
  abandoned: number;
  /** PLANNED or IN_PROGRESS: work somebody still owes. */
  outstanding: number;
  /** All three residual numbers recorded. */
  reScored: number;
  /** Some but not all three — no residual RPN can be computed from it. */
  partiallyReScored: number;
  notReScored: number;
  /** DONE, and nobody re-scored it. The gap that makes a register read better than it is. */
  doneNotReScored: number;
  /**
   * The lowest residual reached, by the SAME precedence the register publishes (severity, then
   * RPN, then occurrence), and the mitigation it came from.
   *
   * Non-null only when nothing is outstanding, at least one mitigation is DONE, and every DONE
   * mitigation has been re-scored. Anything less and this is null with the reason in `notes` —
   * a residual computed over a partly-finished, partly-scored set would be a lower number
   * presented as an achieved one. It NEVER replaces the risk's own score; it sits beside it.
   */
  lowest: LowestResidualDto | null;
}

interface RiskSummaryDto {
  id: number;
  riskNumber: string;
  kind: RiskKind;
  title: string;
  failureMode: string;
  effect: string;
  status: RiskStatus;
  /** Rule A: severity, occurrence, detection and their product, on every risk in every response. */
  score: RiskScoreDto;
  part: PartRefDto | typeof REDACTED | null;
  requirement: RequirementRefDto | null;
  project: ProjectRefDto | RedactedProjectRefDto | null;
  owner: UserRefDto | null;
  /** Counted, not loaded — the rows are on the detail. */
  mitigationCount: number;
  /**
   * The values the sort used, in the order it used them (`ordering` on the response names
   * them). Published so a reader can see WHICH input put a row where it is, rather than being
   * handed a score that hides it.
   */
  sortKey: { severity: number; rpn: number; occurrence: number };
  createdAt: string;
}

interface RiskDetailDto extends RiskSummaryDto {
  cause: string | null;
  /**
   * The risk's own `notes` COLUMN, served under a different name — and the rename is
   * deliberate rather than cosmetic.
   *
   * `notes: string[]` on every response in this surface is the list of caveats about the
   * ANSWER: what is missing from it, what has not been re-scored, what was redacted. The
   * column is free text a person typed about the RISK. Two different things called `notes` on
   * one object would be read for each other by the first client that renders either — and the
   * failure mode is the bad one: free text displayed as a list of caveats, or a caveat banner
   * shown for every risk somebody left a comment on. The REQUEST body keeps `notes`, which is
   * the column's name and the field this surface is specified with.
   */
  remarks: string | null;
  createdBy: UserRefDto;
  updatedAt: string;
  mitigations: MitigationDto[];
  residual: RiskResidualDto;
  /** Rule 6. Everything this answer does not contain, in plain words. */
  notes: string[];
}

interface RiskRegisterDto {
  items: RiskSummaryDto[];
  total: number;
  page: number;
  pageSize: number;
  /** The sort inputs, in precedence order. There is no composite score. */
  ordering: string[];
  counts: {
    /** Rows on this page whose part the caller may not read. Counted, never dropped (X4). */
    redactedParts: number;
    redactedProjects: number;
  };
  notes: string[];
}

// ---------------------------------------------------------------------------
// Rule A — the computation, and the order it drives
// ---------------------------------------------------------------------------

/**
 * The only place the three numbers are multiplied.
 *
 * Nothing stores this. An RPN column would be wrong the moment any input was edited, and the
 * wrongness would be invisible — which on a register whose job is to rank what to fix first is
 * the one failure that matters.
 */
function rpnOf(severity: number, occurrence: number, detection: number): number {
  return severity * occurrence * detection;
}

function scoreOf(row: { severity: number; occurrence: number; detection: number }): RiskScoreDto {
  return {
    severity: row.severity,
    occurrence: row.occurrence,
    detection: row.detection,
    rpn: rpnOf(row.severity, row.occurrence, row.detection),
  };
}

/**
 * The urgency order, as a precedence of NAMED inputs rather than a score.
 *
 * SEVERITY FIRST. This is the whole point of rule A. Ordering by RPN alone puts 2x10x2 (an
 * irritation that happens constantly) level with 10x2x2 (a rare safety consequence), and a
 * register that ranks those two the same will get the second one worked second. So:
 *
 *   1. severity, descending — how bad it is when it happens,
 *   2. RPN, descending — the FMEA's own summary, used only to order within equal severity,
 *   3. occurrence, descending — how often, used only to break an equal product,
 *   4. id, descending — a deterministic tiebreaker, so paging cannot repeat or skip a row.
 *
 * Published on the response as `ordering`, with every one of the first three printed on the row
 * it decided (`sortKey`). MUST be read together with the ORDER BY in `orderedRiskPage` below:
 * the SQL is the ordering, this array is the claim made about it, and the two disagreeing would
 * be a lie on a safety document.
 */
const RISK_ORDERING: readonly string[] = ['severity', 'rpn', 'occurrence', 'id'];

/**
 * The same precedence in TypeScript, for the one place it is applied in memory: picking the
 * lowest residual a risk reached. Descending, so the most severe sorts first and the LAST
 * element is the lowest.
 */
function compareScores(a: RiskScoreDto, b: RiskScoreDto): number {
  return b.severity - a.severity || b.rpn - a.rpn || b.occurrence - a.occurrence;
}

/** A standing caveat, on every register response. The product is not a ranking by itself. */
const RPN_CAVEAT =
  'RPN is severity x occurrence x detection, computed on read and never stored. It is not a ' +
  'ranking on its own: 10x2x2 and 2x10x2 are both 40, and one of them is a safety ' +
  'consequence. Rows are ordered by severity first, then RPN, then occurrence; `ordering` ' +
  'names that precedence and every row carries its own `sortKey` so the order can be checked.';

// ---------------------------------------------------------------------------
// Includes + mappers
// ---------------------------------------------------------------------------

/**
 * The list include carries `_count` and NOT the mitigation rows — the lesson routes/waivers.ts
 * records for usages. A register of 20 risks that included every mitigation would transfer the
 * whole mitigation history of every risk to render one number per row.
 */
const riskSummaryInclude = {
  part: true,
  requirement: { select: { id: true, reqNumber: true, title: true } },
  project: { select: { id: true, code: true, name: true } },
  owner: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
  _count: { select: { mitigations: true } },
} satisfies Prisma.RiskInclude;

const riskDetailInclude = {
  ...riskSummaryInclude,
  mitigations: {
    orderBy: { id: 'asc' as const },
    include: {
      requirement: { select: { id: true, reqNumber: true, title: true } },
      ecn: { select: { id: true, ecnNumber: true } },
      document: { select: { id: true, docNumber: true, title: true } },
      completedBy: { select: { id: true, name: true } },
      createdBy: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.RiskInclude;

type RiskSummaryRow = Prisma.RiskGetPayload<{ include: typeof riskSummaryInclude }>;
type RiskDetailRow = Prisma.RiskGetPayload<{ include: typeof riskDetailInclude }>;

/** What the caller may name, resolved once per response rather than per row (rule X4). */
interface RiskVisibility {
  parts: ReadonlySet<number>;
  projects: ReadonlySet<number>;
  ecns: ReadonlySet<number>;
  documents: ReadonlySet<number>;
}

async function riskVisibility(
  rows: {
    partId: number | null;
    projectId: number | null;
    mitigations?: { ecnId: number | null; documentId: number | null }[];
  }[],
  user: AclUser
): Promise<RiskVisibility> {
  const mitigations = rows.flatMap((row) => row.mitigations ?? []);
  const [parts, projects, ecns, documents] = await Promise.all([
    visibleIds(
      'PART',
      rows.flatMap((row) => (row.partId === null ? [] : [row.partId])),
      user
    ),
    visibleIds(
      'PROJECT',
      rows.flatMap((row) => (row.projectId === null ? [] : [row.projectId])),
      user
    ),
    visibleIds(
      'ECN',
      mitigations.flatMap((row) => (row.ecnId === null ? [] : [row.ecnId])),
      user
    ),
    visibleIds(
      'DOCUMENT',
      mitigations.flatMap((row) => (row.documentId === null ? [] : [row.documentId])),
      user
    ),
  ]);
  return { parts, projects, ecns, documents };
}

function iso(date: Date): string {
  return date.toISOString();
}

function toPartRef(
  part: RiskSummaryRow['part'],
  vis: RiskVisibility
): PartRefDto | typeof REDACTED | null {
  if (part === null) return null;
  if (!vis.parts.has(part.id)) return { ...REDACTED };
  return {
    id: part.id,
    partNumber: part.partNumber,
    name: part.name,
    category: part.category,
    uom: part.uom,
  };
}

function toProjectRef(
  project: RiskSummaryRow['project'],
  vis: RiskVisibility
): ProjectRefDto | RedactedProjectRefDto | null {
  if (project === null) return null;
  if (!vis.projects.has(project.id)) return { ...REDACTED_PROJECT };
  return { id: project.id, code: project.code, name: project.name };
}

function toRiskSummary(row: RiskSummaryRow, vis: RiskVisibility): RiskSummaryDto {
  const score = scoreOf(row);
  return {
    id: row.id,
    riskNumber: row.riskNumber,
    kind: row.kind,
    title: row.title,
    failureMode: row.failureMode,
    effect: row.effect,
    status: row.status,
    score,
    part: toPartRef(row.part, vis),
    requirement: row.requirement
      ? {
          id: row.requirement.id,
          reqNumber: row.requirement.reqNumber,
          title: row.requirement.title,
        }
      : null,
    project: toProjectRef(row.project, vis),
    owner: row.owner ? { id: row.owner.id, name: row.owner.name } : null,
    mitigationCount: row._count.mitigations,
    // The same three values the ORDER BY used, printed on the row they placed.
    sortKey: { severity: score.severity, rpn: score.rpn, occurrence: score.occurrence },
    createdAt: iso(row.createdAt),
  };
}

/**
 * Three nullable numbers, read honestly.
 *
 * A residual is COMPLETE only when all three are present. Two numbers and a blank produce no
 * product, because the blank is not a zero and it is not the original — it is the absence of a
 * judgement, and the only correct report of it is that it is absent.
 */
function toResidual(row: {
  residualSeverity: number | null;
  residualOccurrence: number | null;
  residualDetection: number | null;
}): { residual: ResidualScoreDto; state: ResidualState } {
  const { residualSeverity: s, residualOccurrence: o, residualDetection: d } = row;
  const present = [s, o, d].filter((value) => value !== null).length;
  return {
    residual: {
      severity: s,
      occurrence: o,
      detection: d,
      rpn: s !== null && o !== null && d !== null ? rpnOf(s, o, d) : null,
    },
    state: present === 3 ? 'RE_SCORED' : present === 0 ? 'NOT_RE_SCORED' : 'PARTIALLY_RE_SCORED',
  };
}

function toMitigation(
  row: RiskDetailRow['mitigations'][number],
  vis: RiskVisibility
): MitigationDto {
  const { residual, state } = toResidual(row);
  return {
    id: row.id,
    description: row.description,
    state: row.state,
    requirement: row.requirement
      ? { id: row.requirement.id, reqNumber: row.requirement.reqNumber, title: row.requirement.title }
      : null,
    ecn: row.ecn
      ? vis.ecns.has(row.ecn.id)
        ? { id: row.ecn.id, ecnNumber: row.ecn.ecnNumber }
        : { ...REDACTED_ECN }
      : null,
    document: row.document
      ? vis.documents.has(row.document.id)
        ? { id: row.document.id, docNumber: row.document.docNumber, title: row.document.title }
        : { ...REDACTED_DOCUMENT }
      : null,
    residual,
    residualState: state,
    completedAt: row.completedAt ? iso(row.completedAt) : null,
    completedBy: row.completedBy ? { id: row.completedBy.id, name: row.completedBy.name } : null,
    createdBy: { id: row.createdBy.id, name: row.createdBy.name },
    createdAt: iso(row.createdAt),
  };
}

/**
 * What the mitigations add up to, and whether a residual score may be reported at all.
 *
 * `lowest` is withheld unless the whole set is accounted for: nothing outstanding, at least one
 * mitigation DONE, and every DONE mitigation re-scored. A residual drawn from a half-finished
 * set is a lower number that reads as an achieved one, which is the way these registers get
 * talked down. ABANDONED is excluded from the denominator rather than counted as outstanding:
 * somebody decided it is not happening, which is a decision, not work in progress — but it
 * contributes no residual either, so a risk whose every mitigation was abandoned reports none.
 */
function residualSummary(mitigations: MitigationDto[]): RiskResidualDto {
  let done = 0;
  let abandoned = 0;
  let outstanding = 0;
  let reScored = 0;
  let partiallyReScored = 0;
  let notReScored = 0;
  let doneNotReScored = 0;
  const reached: LowestResidualDto[] = [];

  for (const mitigation of mitigations) {
    const isDone = mitigation.state === MitigationState.DONE;
    if (isDone) done += 1;
    else if (mitigation.state === MitigationState.ABANDONED) abandoned += 1;
    else outstanding += 1;

    if (mitigation.residualState === 'RE_SCORED') reScored += 1;
    else if (mitigation.residualState === 'PARTIALLY_RE_SCORED') partiallyReScored += 1;
    else notReScored += 1;

    if (isDone && mitigation.residualState !== 'RE_SCORED') doneNotReScored += 1;

    const { severity, occurrence, detection, rpn } = mitigation.residual;
    if (isDone && severity !== null && occurrence !== null && detection !== null && rpn !== null) {
      reached.push({ severity, occurrence, detection, rpn, mitigationId: mitigation.id });
    }
  }

  const complete = outstanding === 0 && done > 0 && doneNotReScored === 0;
  // Sorted by the published precedence and taken from the end: the lowest by the same rule the
  // register is ordered by, never by RPN alone.
  const lowest = complete ? [...reached].sort(compareScores).pop() ?? null : null;

  return {
    mitigations: mitigations.length,
    done,
    abandoned,
    outstanding,
    reScored,
    partiallyReScored,
    notReScored,
    doneNotReScored,
    lowest,
  };
}

function plural(count: number, noun: string): string {
  return count === 1 ? `1 ${noun}` : `${count} ${noun}s`;
}

/** Rule 6 for one risk: everything this answer does not say, said. */
function riskDetailNotes(detail: Omit<RiskDetailDto, 'notes'>): string[] {
  const notes: string[] = [RPN_CAVEAT];
  const residual = detail.residual;
  const label = `Risk ${detail.riskNumber}`;

  if (residual.mitigations === 0) {
    notes.push(
      `${label} has no mitigations recorded, so there is no residual score. The score above is ` +
        'the only score this risk has.'
    );
  } else if (residual.lowest === null) {
    const reasons: string[] = [];
    if (residual.outstanding > 0) {
      reasons.push(`${plural(residual.outstanding, 'mitigation')} is still PLANNED or IN_PROGRESS`);
    }
    if (residual.doneNotReScored > 0) {
      reasons.push(
        `${plural(residual.doneNotReScored, 'mitigation')} was completed without being re-scored`
      );
    }
    if (residual.outstanding === 0 && residual.done === 0) {
      reasons.push('no mitigation has been completed');
    }
    notes.push(
      `No residual score is reported for ${label}: ${reasons.join(', and ')}. An absent ` +
        'residual is NOT "unchanged" — nobody has re-scored it, so the score above is the ' +
        'only score this risk has.'
    );
  } else {
    notes.push(
      `The residual score is what mitigation ${residual.lowest.mitigationId} was re-scored to ` +
        'after the work was done. It is a RESIDUAL, reported beside the risk\'s own score and ' +
        'never in place of it: the register is ordered by the risk\'s score, because that is ' +
        'the judgement about the failure mode itself.'
    );
  }

  if (residual.partiallyReScored > 0) {
    notes.push(
      `${plural(residual.partiallyReScored, 'mitigation')} carries some but not all three ` +
        'residual numbers. A product of two numbers and a blank is not a score, so no residual ' +
        'RPN is reported for those.'
    );
  }
  if (detail.part !== null && 'redacted' in detail.part) {
    notes.push(
      'This risk is recorded against a part you may not read. The risk is shown in full; the ' +
        "part's identity is stripped and carries no id, so it cannot be opened from here."
    );
  }
  if (detail.project !== null && 'redacted' in detail.project) {
    notes.push('This risk belongs to a programme you may not read; its identity is stripped.');
  }
  const redactedLinks = detail.mitigations.filter(
    (mitigation) =>
      (mitigation.ecn !== null && 'redacted' in mitigation.ecn) ||
      (mitigation.document !== null && 'redacted' in mitigation.document)
  ).length;
  if (redactedLinks > 0) {
    notes.push(
      `${plural(redactedLinks, 'mitigation')} is carried by a change order or a document you ` +
        'may not read. The mitigation is listed and counted; only the identity of what carries ' +
        'it is stripped.'
    );
  }
  return notes;
}

function toRiskDetail(row: RiskDetailRow, vis: RiskVisibility): RiskDetailDto {
  const mitigations = row.mitigations.map((mitigation) => toMitigation(mitigation, vis));
  const body: Omit<RiskDetailDto, 'notes'> = {
    ...toRiskSummary(row, vis),
    cause: row.cause,
    remarks: row.notes,
    createdBy: { id: row.createdBy.id, name: row.createdBy.name },
    updatedAt: iso(row.updatedAt),
    mitigations,
    residual: residualSummary(mitigations),
  };
  return { ...body, notes: riskDetailNotes(body) };
}

// ---------------------------------------------------------------------------
// Request plumbing
// ---------------------------------------------------------------------------

function currentUserId(req: Request): number {
  if (!req.user) throw new HttpError(401, 'Not authenticated');
  return req.user.id;
}

function aclUser(req: Request): AclUser {
  if (!req.user) throw new HttpError(401, 'Not authenticated');
  return { id: req.user.id, role: req.user.role };
}

function requireBody(req: Request): Record<string, unknown> {
  const body: unknown = req.body;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new HttpError(400, 'Request body must be a JSON object');
  }
  return body as Record<string, unknown>;
}

function requireText(value: unknown, label: string, max = 200): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new HttpError(400, `${label} is required`);
  }
  const trimmed = value.trim();
  if (trimmed.length > max) throw new HttpError(400, `${label} must be at most ${max} characters`);
  return trimmed;
}

function optionalText(value: unknown, label: string, max = 5000): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') throw new HttpError(400, `${label} must be a string or null`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new HttpError(400, `${label} must be at most ${max} characters`);
  return trimmed === '' ? null : trimmed;
}

function optionalId(value: unknown, label: string): number | null {
  if (value === null) return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0 || n > 2147483647) {
    throw new HttpError(400, `${label} must be a positive integer`);
  }
  return n;
}

function parseEnum<T extends Record<string, string>>(
  value: unknown,
  enumObj: T,
  label: string
): T[keyof T] {
  const values = Object.values(enumObj);
  if (typeof value !== 'string' || !values.includes(value)) {
    throw new HttpError(400, `${label} must be one of ${values.join(', ')}`);
  }
  return value as T[keyof T];
}

function parseDate(value: unknown, label: string): Date | null {
  if (value === null) return null;
  if (typeof value !== 'string') throw new HttpError(400, `${label} must be an ISO date or null`);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new HttpError(400, `${label} is not a valid date`);
  return date;
}

/**
 * An FMEA score: a whole number from 1 to 10.
 *
 * In this build THIS CHECK IS THE WHOLE RULE. The schema is applied with `prisma db push`,
 * which carries no CHECK constraint, so there is no `Risk_severity_range` behind it: removing
 * this does not downgrade a 400 into a 500, it stores a severity of 40. (The hosted edition
 * does have the CHECKs and keeps this check anyway, because a CHECK violation has no Prisma
 * error code of its own and surfaces through `errorMiddleware` as a 500 — a server fault
 * reported for what is a plain bad request, naming no field.)
 */
function parseScore(value: unknown, label: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 10) {
    throw new HttpError(400, `${label} must be a whole number from 1 to 10`);
  }
  return n;
}

/** The same bounds, and null is allowed: null means nobody re-scored it. */
function parseOptionalScore(value: unknown, label: string): number | null {
  return value === null ? null : parseScore(value, label);
}

/**
 * `RSK-10001` upward, by scanning for the highest `RSK-<digits>` already stored — the same
 * scan-max shape `generatePartNumber` (lib/plm.ts), the NCR/CAPA numbering in
 * routes/quality.ts and the waiver numbering in routes/waivers.ts use, and deliberately not a
 * fourth scheme.
 *
 * The scan must run on the caller's transaction client: a risk created earlier in an open
 * transaction is invisible from outside it, so a shared connection would hand out the same
 * number twice. Allocation is serialized by `withNumberLock` at the call site, which makes the
 * P2002 retry there a backstop — for a hand-typed RSK- number the scan later reaches — rather
 * than the mechanism.
 */
async function nextRiskNumber(db: Prisma.TransactionClient = prisma): Promise<string> {
  const rows = await db.$queryRaw<{ max: number | null }[]>`
    SELECT MAX(SUBSTRING("riskNumber" FROM 5)::int) AS max
    FROM "Risk"
    WHERE "riskNumber" ~ '^RSK-[0-9]{1,9}$'`;
  return `RSK-${Math.max(rows[0]?.max ?? 0, 10000) + 1}`;
}

/**
 * One lock key, taken by every write whose decision depends on the risk<->mitigation pair.
 *
 * Rule B is a cross-row invariant — no mitigation's `residualSeverity` may be below its risk's
 * `severity` — and both halves are check-then-write on the OTHER row, which is the race
 * routes/waivers.ts closes for its allowance. Two requests, one adding a mitigation with
 * residual severity 5 against a risk whose severity is 5, one raising that risk's severity to
 * 8: each passes its own check against its own snapshot, both commit, and the register now
 * holds exactly the row the rule exists to forbid. The unique indexes do not help; they are
 * about different rows.
 *
 * One argument, because one installation is one organisation: there is no tenant to key the
 * lock by, so this serialises every scoring write in the database against every other. Taken
 * at the default READ COMMITTED so the statements after it see what the writer that held it
 * before committed.
 *
 * It is NOT the numbering lock, and the create path must not end up holding both: that is the
 * one way these two could deadlock against each other.
 */
async function lockRiskScoring(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('turboplm-risk-scoring'))::text`;
}

// ---------------------------------------------------------------------------
// RULE B — the one place it lives
// ---------------------------------------------------------------------------

/**
 * A MITIGATION MAY LOWER OCCURRENCE OR DETECTION. IT MAY NOT LOWER SEVERITY.
 *
 * Severity is a property of the EFFECT — how bad it is when the failure happens — and no amount
 * of inspection, screening or process control makes a consequence less bad. Lowering it is how
 * an FMEA gets talked down to an acceptable number without the design changing, and it is the
 * single most common way these registers become fiction: the row still says 10 in the column
 * nobody reads and 3 in the one everybody does.
 *
 * THERE IS NO DATABASE CHECK FOR THIS, and there could not be one even where CHECKs exist: it
 * compares a child row against its parent, which a CHECK cannot see. (A column-local 1-10 bound
 * is a different rule, held by `parseScore` above — and in this build by nothing else.) So this
 * function is the rule's ONLY enforcement point in the entire system — which makes it more
 * important than a rule the database also guards, not less. If it is removed or bypassed,
 * nothing else refuses.
 *
 * 409, not 400: the value is a well-formed score in range. What is refused is the business rule,
 * and the sentence says what to do instead — a worse-or-better EFFECT is a different failure
 * mode, which is a different risk, raised as one.
 */
function residualSeverityRefusal(
  riskNumber: string,
  riskSeverity: number,
  residualSeverity: number
): string {
  return (
    `Residual severity ${residualSeverity} is below risk ${riskNumber}'s severity of ` +
    `${riskSeverity}. A mitigation may lower occurrence or detection, never severity: ` +
    'severity is a property of the effect, and no amount of inspection or process control ' +
    'makes the consequence less bad. Record the residual severity as ' +
    `${riskSeverity} or higher. If the effect itself is different, that is a different ` +
    'failure mode — raise it as its own risk rather than re-scoring this one.'
  );
}

function assertResidualNotBelowSeverity(
  riskNumber: string,
  riskSeverity: number,
  residualSeverity: number | null
): void {
  if (residualSeverity !== null && residualSeverity < riskSeverity) {
    throw new HttpError(409, residualSeverityRefusal(riskNumber, riskSeverity, residualSeverity));
  }
}

/**
 * Rule B from the other side, and leaving it out would have left the rule with a back door.
 *
 * Raising a risk's severity above a residual somebody already recorded produces the same
 * forbidden state — a mitigation claiming the consequence is less bad than the risk says — by
 * moving the other number. It happens for an innocent reason: a reviewer decides the effect is
 * worse than first thought. The refusal names the mitigations and the action, because the fix is
 * to re-score them, not to leave the severity wrong.
 */
function raisedSeverityRefusal(
  riskNumber: string,
  newSeverity: number,
  offenders: { id: number; residualSeverity: number | null }[]
): string {
  const named = offenders
    .map((row) => `${row.id} (residual severity ${row.residualSeverity})`)
    .join(', ');
  return (
    `Cannot raise risk ${riskNumber} to severity ${newSeverity}: ` +
    `${plural(offenders.length, 'mitigation')} already records a residual severity below it — ` +
    `${named}. A mitigation may lower occurrence or detection, never severity. Re-score those ` +
    'mitigations to the new severity (or clear their residual severity, which records that ' +
    'nobody has re-scored them) and then raise it.'
  );
}

// ---------------------------------------------------------------------------
// Loading a risk, and the write gate
// ---------------------------------------------------------------------------

/**
 * Read a risk, with its part/project/ECN/document identities redacted where the caller holds no
 * grant.
 *
 * No ACL fragment narrows THIS query, deliberately: see the header. A risk on a restricted part
 * is served with `part: REDACTED`, not hidden, so the register cannot under-report outstanding
 * risks. Acting on it is a different question, and `assertCanWriteRisk` answers that one.
 */
async function getRiskOrThrow(id: number, user: AclUser): Promise<RiskDetailDto> {
  const row = await prisma.risk.findUnique({ where: { id }, include: riskDetailInclude });
  if (!row) throw new HttpError(404, 'Risk not found');
  return toRiskDetail(row, await riskVisibility([row], user));
}

/** The columns every mutation in this file needs before it decides anything. */
const riskWriteSelect = {
  id: true,
  riskNumber: true,
  status: true,
  severity: true,
  partId: true,
  projectId: true,
} satisfies Prisma.RiskSelect;

type RiskWriteRow = Prisma.RiskGetPayload<{ select: typeof riskWriteSelect }>;

/**
 * The write gate, on the risk's ANCHOR.
 *
 * `Risk` carries no grants of its own; `partId` and `projectId` point at two types that do.
 * The PART wins where there is one, because a risk against a part is part of that design's
 * engineering record and whoever may change the design is who may change its FMEA. Falling back
 * to the PROJECT covers the programme-level risk the model's own doc comment describes — one
 * raised at a review before any part exists.
 *
 * A risk with NEITHER has no item-level gate, and that is correct rather than an oversight: it
 * is lib/acl.ts invariant 1, an item with no grants is governed by the role rules alone. Those
 * rules are not absent — `requireWriteRole` is mounted app-wide, so a VIEWER cannot reach any
 * of the mutations in this file at all.
 *
 * Either way `assertCanWrite` answers 404 for an item the caller may not read (rule X3, never
 * 403, which would confirm it exists) and 403 for one they may read but not change.
 */
async function assertCanWriteRisk(risk: RiskWriteRow, user: AclUser): Promise<void> {
  if (risk.partId !== null) {
    await assertCanWrite('PART', risk.partId, user);
    return;
  }
  if (risk.projectId !== null) await assertCanWrite('PROJECT', risk.projectId, user);
}

/**
 * The row a mutation is about to change, plus the write check, in the order rule X3 requires:
 * 404 for a risk that is not there or whose anchor the caller cannot read, then 403 for one they
 * can read but not write, and only then any body validation or 409 of this file's own.
 */
async function loadWritableRisk(id: number, user: AclUser): Promise<RiskWriteRow> {
  const row = await prisma.risk.findUnique({ where: { id }, select: riskWriteSelect });
  if (!row) throw new HttpError(404, 'Risk not found');
  await assertCanWriteRisk(row, user);
  return row;
}

/** The 409 every concurrent-write refusal in this file speaks with. */
function concurrentChange(riskNumber: string): HttpError {
  return new HttpError(
    409,
    `Risk ${riskNumber} was changed concurrently — reload and try again`
  );
}

// ---------------------------------------------------------------------------
// Resolving the linked items on a write
// ---------------------------------------------------------------------------

/**
 * A linked ACL-bearing item the caller cannot read answers exactly like one that is not there —
 * 404, with the text lib/acl.ts uses for a genuinely missing item, so the two are
 * indistinguishable from outside (rules X2-X3). The shape routes/waivers.ts uses for the ECN on
 * a waiver.
 */
async function assertPartReadable(partId: number, user: AclUser): Promise<void> {
  const found = await prisma.part.findFirst({
    where: { id: partId, ...(aclFilter('PART', user) as Prisma.PartWhereInput) },
    select: { id: true },
  });
  if (!found) throw new HttpError(404, 'Part not found');
}

async function assertProjectReadable(projectId: number, user: AclUser): Promise<void> {
  const found = await prisma.project.findFirst({
    where: { id: projectId, ...(aclFilter('PROJECT', user) as Prisma.ProjectWhereInput) },
    select: { id: true },
  });
  if (!found) throw new HttpError(404, 'Project not found');
}

async function assertEcnReadable(ecnId: number, user: AclUser): Promise<void> {
  const found = await prisma.ecn.findFirst({
    where: { id: ecnId, ...(aclFilter('ECN', user) as Prisma.EcnWhereInput) },
    select: { id: true },
  });
  if (!found) throw new HttpError(404, 'ECN not found');
}

async function assertDocumentReadable(documentId: number, user: AclUser): Promise<void> {
  const found = await prisma.document.findFirst({
    where: { id: documentId, ...(aclFilter('DOCUMENT', user) as Prisma.DocumentWhereInput) },
    select: { id: true },
  });
  if (!found) throw new HttpError(404, 'Document not found');
}

/**
 * `Requirement` is not ACL-bearing, so this is an existence check and nothing more. Done
 * explicitly rather than left to the foreign key, because a P2003 surfaces through
 * `errorMiddleware` as a bare "Record not found" that names no field — and on a body with four
 * optional ids, which one was wrong is the whole of what the caller needs.
 */
async function assertRequirementExists(requirementId: number): Promise<void> {
  const found = await prisma.requirement.findUnique({
    where: { id: requirementId },
    select: { id: true },
  });
  if (!found) throw new HttpError(404, 'Requirement not found');
}

// ---------------------------------------------------------------------------
// GET /risks — the register
// ---------------------------------------------------------------------------

interface OrderedIdRow {
  id: number;
  total: bigint | number;
}

/**
 * The ordered page, in SQL.
 *
 * It is a raw statement for one reason: the second sort key is `severity * occurrence *
 * detection`, an expression, and Prisma's `orderBy` takes columns. The alternative — read the
 * page with an ordering the query CAN express and sort it in memory — reorders 20 rows within
 * themselves and silently returns the wrong 20, which is worse than slow: page 1 of a risk
 * register would not be the 20 most severe risks, and nothing on the screen would say so.
 *
 * `count(*) OVER ()` rides along, so `total` is the exact size of the filtered register taken by
 * the same statement that took the page, rather than a second query against a filter written
 * twice. When the requested page is past the end the window has no row to ride on, and the
 * count is then taken separately with the SAME `where` fragment.
 *
 * It runs in a transaction so the page and the count that rides with it are taken from one
 * snapshot: two separate statements could straddle a concurrent insert and report a `total`
 * the page itself contradicts.
 *
 * MUST be read together with `RISK_ORDERING`, which is the claim this ORDER BY makes.
 */
async function orderedRiskPage(
  whereSql: Prisma.Sql,
  pageSize: number,
  skip: number
): Promise<{ rows: RiskSummaryRow[]; total: number }> {
  return prisma.$transaction(async (tx) => {
    const ordered = await tx.$queryRaw<OrderedIdRow[]>(
      Prisma.sql`
        SELECT "id", count(*) OVER () AS "total"
        FROM "Risk"
        ${whereSql}
        ORDER BY "severity" DESC,
                 ("severity" * "occurrence" * "detection") DESC,
                 "occurrence" DESC,
                 "id" DESC
        LIMIT ${pageSize} OFFSET ${skip}`
    );

    if (ordered.length === 0) {
      const counted = await tx.$queryRaw<{ total: bigint | number }[]>(
        Prisma.sql`SELECT count(*) AS "total" FROM "Risk" ${whereSql}`
      );
      return { rows: [], total: Number(counted[0]?.total ?? 0) };
    }

    const ids = ordered.map((row) => row.id);
    const loaded = await tx.risk.findMany({
      where: { id: { in: ids } },
      include: riskSummaryInclude,
    });
    // `findMany` does not preserve the `IN` order, and the order is the answer here.
    const byId = new Map(loaded.map((row) => [row.id, row]));
    const rows = ids.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    });
    return { rows, total: Number(ordered[0].total) };
  });
}

router.get(
  '/risks',
  asyncHandler(async (req, res) => {
    const user = aclUser(req);
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));

    const filters: Prisma.Sql[] = [];

    /*
     * THE ID FILTERS ARE READ-CHECKED, AND THE ENUMS ARE VALIDATED AFTER THEM.
     *
     * The register deliberately discloses that a risk exists on an item the caller may not read
     * — that is rule X4 and the whole reason the rows are redacted rather than dropped — but it
     * never discloses the item's ID: a redacted ref carries `id: null`. A filter that accepted
     * `?partId=5` and answered with rows would confirm the id, which is the one thing the
     * redaction withholds. So an unreadable part or project answers 404, exactly as a missing
     * one does, and it answers BEFORE `kind` and `status` are parsed (rule X3: no 400 ahead of
     * the access check).
     */
    if (typeof req.query.partId === 'string' && req.query.partId) {
      const partId = idParam(req.query.partId, 'partId');
      await assertPartReadable(partId, user);
      filters.push(Prisma.sql`"partId" = ${partId}`);
    }
    if (typeof req.query.projectId === 'string' && req.query.projectId) {
      const projectId = idParam(req.query.projectId, 'projectId');
      await assertProjectReadable(projectId, user);
      filters.push(Prisma.sql`"projectId" = ${projectId}`);
    }
    // Compared as text so the statement does not have to name a Postgres enum type, and
    // nothing is lost: neither column is indexed on `Risk`, so no index scan is given up.
    if (typeof req.query.kind === 'string' && req.query.kind) {
      filters.push(Prisma.sql`"kind"::text = ${parseEnum(req.query.kind, RiskKind, 'kind')}`);
    }
    if (typeof req.query.status === 'string' && req.query.status) {
      filters.push(
        Prisma.sql`"status"::text = ${parseEnum(req.query.status, RiskStatus, 'status')}`
      );
    }

    const whereSql =
      filters.length === 0 ? Prisma.empty : Prisma.sql`WHERE ${Prisma.join(filters, ' AND ')}`;
    const { rows, total } = await orderedRiskPage(whereSql, pageSize, (page - 1) * pageSize);

    const vis = await riskVisibility(rows, user);
    const items = rows.map((row) => toRiskSummary(row, vis));
    const redactedParts = items.filter(
      (item) => item.part !== null && 'redacted' in item.part
    ).length;
    const redactedProjects = items.filter(
      (item) => item.project !== null && 'redacted' in item.project
    ).length;

    const notes: string[] = [RPN_CAVEAT];
    if (redactedParts > 0) {
      notes.push(
        `${redactedParts} of the risks on this page are recorded against a part you may not ` +
          "read. They are listed and counted with the part's identity stripped, never dropped " +
          '— a register that omitted them would report fewer outstanding risks than there are.'
      );
    }
    if (redactedProjects > 0) {
      notes.push(
        `${redactedProjects} of the risks on this page belong to a programme you may not read. ` +
          'The rows are listed and counted; only the identity of the programme is stripped.'
      );
    }
    if (items.length === 0 && total > 0) {
      notes.push(`Page ${page} is past the end of the register. ${total} risks match the filter.`);
    }

    const register: RiskRegisterDto = {
      items,
      total,
      page,
      pageSize,
      ordering: [...RISK_ORDERING],
      counts: { redactedParts, redactedProjects },
      notes,
    };
    res.json(register);
  })
);

// ---------------------------------------------------------------------------
// POST /risks
// ---------------------------------------------------------------------------

router.post(
  '/risks',
  asyncHandler(async (req, res) => {
    const user = aclUser(req);
    const actorId = currentUserId(req);
    const body = requireBody(req);

    const kind = parseEnum(body.kind, RiskKind, 'kind');
    const title = requireText(body.title, 'title');
    /*
     * Three fields, not one description, and all three of the first three are required — the
     * model's own doc comment says why: an FMEA that collapses the failure mode, the effect and
     * the cause into one paragraph cannot be reviewed, because the reviewer's question is always
     * which of the three the team is least sure about. `cause` is the one that may be absent: a
     * failure mode whose cause nobody has established yet is a real row, and often the most
     * important one on the register.
     */
    const failureMode = requireText(body.failureMode, 'failureMode', 2000);
    const effect = requireText(body.effect, 'effect', 2000);
    const cause = body.cause === undefined ? null : optionalText(body.cause, 'cause', 2000);
    const severity = parseScore(body.severity, 'severity');
    const occurrence = parseScore(body.occurrence, 'occurrence');
    const detection = parseScore(body.detection, 'detection');
    const partId = body.partId === undefined ? null : optionalId(body.partId, 'partId');
    const requirementId =
      body.requirementId === undefined ? null : optionalId(body.requirementId, 'requirementId');
    const projectId = body.projectId === undefined ? null : optionalId(body.projectId, 'projectId');
    const ownerId = body.ownerId === undefined ? null : optionalId(body.ownerId, 'ownerId');
    const notes = body.notes === undefined ? null : optionalText(body.notes, 'notes');

    /*
     * The anchor is write-gated and the rest are read-gated.
     *
     * Raising a risk against a part writes that design's engineering record, so it needs WRITE
     * on the part. A project named ALONGSIDE a part is a filing decision rather than a change to
     * the programme, so it needs only READ — but a project named with no part IS the anchor, and
     * then it needs WRITE. `assertCanWrite` runs the read check first either way, so an item the
     * caller may not read answers 404 before anything else is considered.
     */
    if (partId !== null) {
      await assertCanWrite('PART', partId, user);
      if (projectId !== null) await assertProjectReadable(projectId, user);
    } else if (projectId !== null) {
      await assertCanWrite('PROJECT', projectId, user);
    }
    if (requirementId !== null) await assertRequirementExists(requirementId);
    if (ownerId !== null) {
      const owner = await prisma.user.findUnique({ where: { id: ownerId }, select: { id: true } });
      if (!owner) throw new HttpError(404, 'Owner not found');
    }

    // The retry is a backstop for a hand-typed number the sequence later reaches; it wraps the
    // transaction because a P2002 raised inside one aborts it (the shape routes/waivers.ts uses).
    let created: { id: number } | undefined;
    for (let attempt = 0; ; attempt++) {
      try {
        created = await withNumberLock(async (tx) =>
          tx.risk.create({
            data: {
              riskNumber: await nextRiskNumber(tx),
              kind,
              title,
              failureMode,
              effect,
              cause,
              severity,
              occurrence,
              detection,
              partId,
              requirementId,
              projectId,
              ownerId,
              notes,
              createdById: actorId,
            },
            select: { id: true },
          })
        );
        break;
      } catch (err) {
        if ((err as { code?: string } | null)?.code === 'P2002' && attempt < 3) continue;
        throw err;
      }
    }

    res.status(201).json(await getRiskOrThrow(created.id, user));
  })
);

// ---------------------------------------------------------------------------
// GET /risks/:id — with its mitigations and what they were worth
// ---------------------------------------------------------------------------

router.get(
  '/risks/:id',
  asyncHandler(async (req, res) => {
    res.json(await getRiskOrThrow(idParam(req.params.id), aclUser(req)));
  })
);

// ---------------------------------------------------------------------------
// PATCH /risks/:id
// ---------------------------------------------------------------------------

/** PLANNED and IN_PROGRESS: work somebody still owes on this risk. */
const OUTSTANDING_STATES: MitigationState[] = [
  MitigationState.PLANNED,
  MitigationState.IN_PROGRESS,
];

router.patch(
  '/risks/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    const user = aclUser(req);
    // Access first, before any body or enum validation (rule X3).
    const risk = await loadWritableRisk(id, user);
    const body = requireBody(req);

    const data: Prisma.RiskUncheckedUpdateInput = {};
    if (body.kind !== undefined) data.kind = parseEnum(body.kind, RiskKind, 'kind');
    if (body.title !== undefined) data.title = requireText(body.title, 'title');
    if (body.failureMode !== undefined) {
      data.failureMode = requireText(body.failureMode, 'failureMode', 2000);
    }
    if (body.effect !== undefined) data.effect = requireText(body.effect, 'effect', 2000);
    if (body.cause !== undefined) data.cause = optionalText(body.cause, 'cause', 2000);
    if (body.notes !== undefined) data.notes = optionalText(body.notes, 'notes');
    if (body.occurrence !== undefined) data.occurrence = parseScore(body.occurrence, 'occurrence');
    if (body.detection !== undefined) data.detection = parseScore(body.detection, 'detection');

    const newSeverity =
      body.severity === undefined ? null : parseScore(body.severity, 'severity');
    if (newSeverity !== null) data.severity = newSeverity;

    const newStatus = body.status === undefined ? null : parseEnum(body.status, RiskStatus, 'status');
    if (newStatus !== null) data.status = newStatus;

    if (body.partId !== undefined) {
      const partId = optionalId(body.partId, 'partId');
      // Re-pointing a risk needs write access to where it is GOING as well as where it is —
      // the gate above answered for the current anchor only.
      if (partId !== null) await assertCanWrite('PART', partId, user);
      data.partId = partId;
    }
    if (body.projectId !== undefined) {
      const projectId = optionalId(body.projectId, 'projectId');
      if (projectId !== null) {
        const stillAnchoredToPart =
          body.partId === undefined ? risk.partId !== null : data.partId !== null;
        if (stillAnchoredToPart) await assertProjectReadable(projectId, user);
        else await assertCanWrite('PROJECT', projectId, user);
      }
      data.projectId = projectId;
    }
    if (body.requirementId !== undefined) {
      const requirementId = optionalId(body.requirementId, 'requirementId');
      if (requirementId !== null) await assertRequirementExists(requirementId);
      data.requirementId = requirementId;
    }
    if (body.ownerId !== undefined) {
      const ownerId = optionalId(body.ownerId, 'ownerId');
      if (ownerId !== null) {
        const owner = await prisma.user.findUnique({ where: { id: ownerId }, select: { id: true } });
        if (!owner) throw new HttpError(404, 'Owner not found');
      }
      data.ownerId = ownerId;
    }

    /*
     * Under the lock, because both refusals below read the MITIGATION rows to decide something
     * about the RISK row, which is the race `lockRiskScoring` exists for. Everything decided
     * here is therefore decided on the state the update will actually land on, not on the read
     * that preceded the lock.
     */
    await prisma.$transaction(async (tx) => {
      await lockRiskScoring(tx);
      const current = await tx.risk.findUnique({ where: { id }, select: riskWriteSelect });
      if (!current) throw new HttpError(404, 'Risk not found');

      if (newSeverity !== null && newSeverity > current.severity) {
        // Rule B from the other side — see `raisedSeverityRefusal`.
        const offenders = await tx.riskMitigation.findMany({
          where: { riskId: id, residualSeverity: { lt: newSeverity } },
          select: { id: true, residualSeverity: true },
          orderBy: { id: 'asc' },
        });
        if (offenders.length > 0) {
          throw new HttpError(
            409,
            raisedSeverityRefusal(current.riskNumber, newSeverity, offenders)
          );
        }
      }

      if (newStatus === RiskStatus.CLOSED) {
        /*
         * The one state rule here, and it is about what CLOSED means to a reader.
         *
         * A closed risk with a mitigation still PLANNED is a register that reports the work as
         * finished and the work as outstanding at the same time, and the screen that shows the
         * closure is not the screen that shows the mitigation. The action is named because there
         * are two honest ones: finish the mitigation (DONE), or record that it is not going to
         * happen (ABANDONED) — which is a decision somebody made, and the register keeps it.
         */
        const outstanding = await tx.riskMitigation.count({
          where: { riskId: id, state: { in: OUTSTANDING_STATES } },
        });
        if (outstanding > 0) {
          throw new HttpError(
            409,
            `Cannot close risk ${current.riskNumber}: ${plural(outstanding, 'mitigation')} is ` +
              'still PLANNED or IN_PROGRESS. Mark each one DONE, or ABANDONED if it is not ' +
              'going to happen, and then close the risk.'
          );
        }
      }

      // Guarded on the status it was read with inside the lock: a close or an acceptance that
      // landed in between must not have its decision silently edited out from under it.
      const result = await tx.risk.updateMany({ where: { id, status: current.status }, data });
      if (result.count === 0) throw concurrentChange(current.riskNumber);
    });

    res.json(await getRiskOrThrow(id, user));
  })
);

// ---------------------------------------------------------------------------
// DELETE /risks/:id
// ---------------------------------------------------------------------------

router.delete(
  '/risks/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    const user = aclUser(req);
    const risk = await loadWritableRisk(id, user);

    await prisma.$transaction(async (tx) => {
      await lockRiskScoring(tx);
      /*
       * REFUSED WHILE IT HAS MITIGATIONS, because of what the foreign key would do quietly.
       * `RiskMitigation_riskId_fkey` is ON DELETE CASCADE, so deleting the risk deletes the
       * record of everything that was done about it — the requirement raised, the change order,
       * the evidence document, the residual score and who completed it. That is the half of the
       * register an auditor actually asks for, and it would go without a word.
       *
       * Deleting a mitigation one at a time is a deliberate act with its own endpoint; this is
       * not, and the count makes the difference visible before it happens.
       *
       * Under the lock because this is check-then-delete on that count: a mitigation inserted
       * between the count and the DELETE would be cascaded away by a refusal that had already
       * decided there was nothing to lose. The insert path takes the same lock, so the count is
       * taken on the state the DELETE will land on.
       */
      const mitigations = await tx.riskMitigation.count({ where: { riskId: id } });
      if (mitigations > 0) {
        throw new HttpError(
          409,
          `Cannot delete risk ${risk.riskNumber}: it has ${plural(mitigations, 'mitigation')} ` +
            'recorded against it, which would be deleted with it. Delete those first if they ' +
            'were raised in error, or close the risk instead — a risk somebody worked on is a ' +
            'record, not a draft.'
        );
      }
      const result = await tx.risk.deleteMany({ where: { id } });
      if (result.count === 0) throw concurrentChange(risk.riskNumber);
    });

    res.status(204).end();
  })
);

// ---------------------------------------------------------------------------
// POST /risks/:id/mitigations
// ---------------------------------------------------------------------------

/** The residual fields, parsed once for both write paths. */
interface ResidualInput {
  residualSeverity: number | null;
  residualOccurrence: number | null;
  residualDetection: number | null;
  /** Whether `residualSeverity` was named at all — absent and null are different writes. */
  severityNamed: boolean;
}

function parseResidualInput(body: Record<string, unknown>): ResidualInput {
  return {
    residualSeverity:
      body.residualSeverity === undefined
        ? null
        : parseOptionalScore(body.residualSeverity, 'residualSeverity'),
    residualOccurrence:
      body.residualOccurrence === undefined
        ? null
        : parseOptionalScore(body.residualOccurrence, 'residualOccurrence'),
    residualDetection:
      body.residualDetection === undefined
        ? null
        : parseOptionalScore(body.residualDetection, 'residualDetection'),
    severityNamed: body.residualSeverity !== undefined,
  };
}

/** The link fields a mitigation may carry, resolved against the caller's grants. */
async function parseMitigationLinks(
  body: Record<string, unknown>,
  user: AclUser
): Promise<{ requirementId: number | null; ecnId: number | null; documentId: number | null }> {
  const requirementId =
    body.requirementId === undefined ? null : optionalId(body.requirementId, 'requirementId');
  const ecnId = body.ecnId === undefined ? null : optionalId(body.ecnId, 'ecnId');
  const documentId = body.documentId === undefined ? null : optionalId(body.documentId, 'documentId');
  if (requirementId !== null) await assertRequirementExists(requirementId);
  if (ecnId !== null) await assertEcnReadable(ecnId, user);
  if (documentId !== null) await assertDocumentReadable(documentId, user);
  return { requirementId, ecnId, documentId };
}

router.post(
  '/risks/:id/mitigations',
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    const user = aclUser(req);
    const actorId = currentUserId(req);
    // Access first (rule X3): a 400 about the body would already confirm the risk exists.
    await loadWritableRisk(id, user);
    const body = requireBody(req);

    const description = requireText(body.description, 'description', 2000);
    const links = await parseMitigationLinks(body, user);
    const residual = parseResidualInput(body);

    await prisma.$transaction(async (tx) => {
      await lockRiskScoring(tx);
      // Re-read the risk's severity inside the lock: rule B compares against the value this
      // insert will actually sit beside, not the one read before the lock was granted.
      const current = await tx.risk.findUnique({
        where: { id },
        select: { riskNumber: true, severity: true },
      });
      if (!current) throw new HttpError(404, 'Risk not found');
      assertResidualNotBelowSeverity(
        current.riskNumber,
        current.severity,
        residual.residualSeverity
      );

      /*
       * It starts PLANNED, which is the column default and the only honest starting state: a
       * mitigation exists before the work does. `state` is deliberately not accepted here —
       * every transition, and the completion stamp that goes with reaching DONE, lives in
       * PATCH /mitigations/:id, so there is one place that decides who completed what rather
       * than two that have to agree.
       */
      await tx.riskMitigation.create({
        data: {
          riskId: id,
          description,
          requirementId: links.requirementId,
          ecnId: links.ecnId,
          documentId: links.documentId,
          residualSeverity: residual.residualSeverity,
          residualOccurrence: residual.residualOccurrence,
          residualDetection: residual.residualDetection,
          createdById: actorId,
        },
        select: { id: true },
      });
    });

    // The risk detail, so the caller sees the recomputed residual summary rather than one row
    // in isolation — the numbers that matter are the ones the whole set adds up to.
    res.status(201).json(await getRiskOrThrow(id, user));
  })
);

// ---------------------------------------------------------------------------
// PATCH /mitigations/:id
// ---------------------------------------------------------------------------

/**
 * A mitigation, scoped through its risk's anchor: a mitigation on a risk whose part the caller
 * cannot read does not exist as far as they are concerned (rules X2-X3).
 */
async function loadWritableMitigation(
  id: number,
  user: AclUser
): Promise<{
  id: number;
  riskId: number;
  state: MitigationState;
  completedAt: Date | null;
  risk: RiskWriteRow;
}> {
  const row = await prisma.riskMitigation.findUnique({
    where: { id },
    select: {
      id: true,
      riskId: true,
      state: true,
      completedAt: true,
      risk: { select: riskWriteSelect },
    },
  });
  if (!row) throw new HttpError(404, 'Mitigation not found');
  await assertCanWriteRisk(row.risk, user);
  return row;
}

router.patch(
  '/mitigations/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    const user = aclUser(req);
    const actorId = currentUserId(req);
    const mitigation = await loadWritableMitigation(id, user);
    const body = requireBody(req);

    const data: Prisma.RiskMitigationUncheckedUpdateInput = {};
    if (body.description !== undefined) {
      data.description = requireText(body.description, 'description', 2000);
    }
    if (body.requirementId !== undefined) {
      const requirementId = optionalId(body.requirementId, 'requirementId');
      if (requirementId !== null) await assertRequirementExists(requirementId);
      data.requirementId = requirementId;
    }
    if (body.ecnId !== undefined) {
      const ecnId = optionalId(body.ecnId, 'ecnId');
      if (ecnId !== null) await assertEcnReadable(ecnId, user);
      data.ecnId = ecnId;
    }
    if (body.documentId !== undefined) {
      const documentId = optionalId(body.documentId, 'documentId');
      if (documentId !== null) await assertDocumentReadable(documentId, user);
      data.documentId = documentId;
    }

    const residual = parseResidualInput(body);
    if (body.residualSeverity !== undefined) data.residualSeverity = residual.residualSeverity;
    if (body.residualOccurrence !== undefined) {
      data.residualOccurrence = residual.residualOccurrence;
    }
    if (body.residualDetection !== undefined) data.residualDetection = residual.residualDetection;

    const newState =
      body.state === undefined ? null : parseEnum(body.state, MitigationState, 'state');
    const effectiveState = newState ?? mitigation.state;

    /*
     * COMPLETION IS ATTRIBUTED, AND ONLY WHERE IT IS TRUE.
     *
     * Reaching DONE stamps `completedAt` and `completedById` if nothing has stamped them yet —
     * a DONE mitigation with no completion is an unattributed claim that the work happened.
     * Leaving DONE clears both, because a completion stamp on a mitigation that is back
     * IN_PROGRESS says somebody finished something nobody finished. `completedAt` may also be
     * corrected explicitly, for work recorded after the fact; a date with no DONE state is
     * refused as a 400 rather than written, since it would be a completion of nothing.
     */
    if (body.completedAt !== undefined) {
      const completedAt = parseDate(body.completedAt, 'completedAt');
      if (completedAt !== null && effectiveState !== MitigationState.DONE) {
        throw new HttpError(
          400,
          'completedAt may only be set on a mitigation whose state is DONE — set state to DONE ' +
            'in the same request, or clear completedAt'
        );
      }
      data.completedAt = completedAt;
      data.completedById = completedAt === null ? null : actorId;
    }
    if (newState !== null) {
      data.state = newState;
      if (newState === MitigationState.DONE) {
        if (mitigation.completedAt === null && data.completedAt === undefined) {
          data.completedAt = new Date();
          data.completedById = actorId;
        }
      } else if (mitigation.completedAt !== null || data.completedAt !== undefined) {
        data.completedAt = null;
        data.completedById = null;
      }
    }

    await prisma.$transaction(async (tx) => {
      await lockRiskScoring(tx);
      const current = await tx.risk.findUnique({
        where: { id: mitigation.riskId },
        select: { riskNumber: true, severity: true },
      });
      if (!current) throw new HttpError(404, 'Risk not found');
      // Rule B, against the severity this row will sit beside — see
      // `assertResidualNotBelowSeverity`. Checked only when the field is being written: a patch
      // that does not name it cannot break the rule, and re-checking a stored value would
      // refuse an unrelated edit for a state the register is already in.
      if (residual.severityNamed) {
        assertResidualNotBelowSeverity(
          current.riskNumber,
          current.severity,
          residual.residualSeverity
        );
      }
      const result = await tx.riskMitigation.updateMany({
        where: { id, state: mitigation.state },
        data,
      });
      if (result.count === 0) throw concurrentChange(current.riskNumber);
    });

    res.json(await getRiskOrThrow(mitigation.riskId, user));
  })
);

// ---------------------------------------------------------------------------
// DELETE /mitigations/:id
// ---------------------------------------------------------------------------

router.delete(
  '/mitigations/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    const user = aclUser(req);
    await loadWritableMitigation(id, user);

    /*
     * No lock and no state check. Deleting a mitigation can only ever REMOVE a residual score,
     * never place one below a severity, so rule B cannot be broken by this path — and the risk's
     * residual summary is recomputed from the remaining rows on the next read, which is the
     * behaviour a stored residual would have got wrong.
     *
     * Allowed in any state, including DONE: this endpoint exists for a mitigation raised against
     * the wrong risk, and that is usually noticed after somebody has worked on it. Refusing the
     * correction would leave the register permanently wrong about what was done about which
     * failure mode, which is the question the register is kept for.
     */
    await prisma.riskMitigation.delete({ where: { id } });
    res.status(204).end();
  })
);

export default router;
