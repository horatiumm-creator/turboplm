/**
 * SUPPLIER QUALIFICATION — whether a supplier is approved to supply, against what evidence,
 * and until when.
 *
 * ---------------------------------------------------------------------------------
 * THE FOUR PROPERTIES THIS FILE EXISTS TO HOLD
 * ---------------------------------------------------------------------------------
 *  1. EXPIRY IS COMPUTED ON READ, NEVER STORED AND NEVER WRITTEN BY A JOB. `enum
 *     QualificationStatus` has no EXPIRED member on purpose: the stored status is what a
 *     person DECIDED, and a qualification does not become something else at midnight by
 *     itself. Every response carries `effectiveStatus`, which is the stored status unless
 *     `expiresAt` has passed, in which case it reports as expired — exactly the shape
 *     routes/waivers.ts computes `effectiveStatus` with, and for the same reason: there is no
 *     cron in this product, so no status may depend on a background job having run.
 *
 *     THIS FILE WRITES NO STATUS OF ITS OWN, and that is the one difference from waivers
 *     worth knowing. `materialiseExpiry` there corrects a stale column on write because
 *     `WaiverStatus.EXPIRED` exists and the column can hold it. Here there is no such value,
 *     and inventing the nearest one would be worse than a stale column — see (2).
 *
 *  2. AN EXPIRED QUALIFICATION IS REPORTED, NEVER SILENTLY DOWNGRADED TO SUSPENDED.
 *     SUSPENDED is somebody's decision to stop buying from a supplier; a lapsed certificate
 *     is nobody's decision at all. Writing one over the other invents a fact rather than
 *     hiding one, which is the second and quieter lie — the same reasoning routes/compliance.ts
 *     gives for not reclassifying an expired declaration as NON_COMPLIANT. Expiry overrides
 *     only the two statuses that PERMIT supply (see `effectiveStatus`): reporting a WITHDRAWN
 *     qualification as expired would overwrite WHY it stopped being usable.
 *
 *  3. "NO EXPIRY RECORDED" IS NOT "EXPIRES FAR AWAY". An open-ended qualification has its own
 *     bucket (`NO_EXPIRY`), is never ordered against a dated one, and is COUNTED AND NAMED on
 *     the responses that filter it out — `expiring=` is a comparison against a date, and a
 *     null date does not match a comparison. A register that dropped those rows silently would
 *     answer "nothing lapsing" for a supplier nobody ever set a review date for.
 *
 *  4. EVERY RESPONSE THAT COULD BE INCOMPLETE SAYS SO, in `notes`, in plain words. Three
 *     things make one incomplete here: a page that is a window on a longer register, an
 *     evidence document the caller may not read, and the `expiring=` filter leaving the
 *     open-ended rows out. All three are reported rather than inferred.
 *
 *     `notes` IS ON THE ENVELOPE, NOT THE ROW, because the row already has a `notes` column —
 *     a person's free text about this qualification. Two different things cannot share one
 *     name on one object, and the person's note is the one that was there first. So the item
 *     endpoints answer `{ qualification, notes }` rather than the bare DTO that waivers
 *     returns; the array is the machine's account of what this answer is missing, never a
 *     human's remark.
 *
 * ---------------------------------------------------------------------------------
 * NUMBERING — there is none, deliberately
 * ---------------------------------------------------------------------------------
 * `model SupplierQualification` carries no number column, so there is no scan-max generator
 * here of the kind routes/risk.ts, routes/waivers.ts and routes/quality.ts each hold.
 * A qualification is identified by its supplier and its scope, not by a document number of its
 * own, and a generated `SQ-10001` nobody asked for would be a second identifier for the same
 * row. Records are referred to as `qualification #<id>` in refusals, the way routes/markup.ts
 * refers to a markup. Said here so a reader does not take the absence for an omission.
 *
 * ---------------------------------------------------------------------------------
 * WHY THERE IS NO ORGANISATION FILTER
 * ---------------------------------------------------------------------------------
 * This installation is ONE organisation. `SupplierQualification` carries no tenant column and
 * there are no row-level security policies, so there is nothing here to filter by — do not read
 * a multi-tenant rationale into the absence. The ACL checks described below, and nothing else,
 * are what decide who sees which row.
 *
 * Every write is a single statement, so none of them opens a transaction: there is no number to
 * allocate and no count to decide under a lock.
 *
 * ---------------------------------------------------------------------------------
 * ACCESS
 * ---------------------------------------------------------------------------------
 * `Supplier` is NOT one of the five ACL-bearing types (lib/acl.ts: PART, DOCUMENT, ECN,
 * PROJECT, BUILD_UNIT), and neither is a qualification. So a supplier's qualifications are
 * governed by the role rules alone — `requireWriteRole` is mounted app-wide in src/index.ts and
 * holds every mutation here to ENGINEER or ADMIN. A missing supplier or qualification answers
 * 404 and nothing else is gated. Stated explicitly because the alternative reading, that an
 * `assertCanWrite` was forgotten, is the one a reader will reach for.
 *
 * The EVIDENCE DOCUMENT is ACL-bearing, and it is the one leak this file has to close:
 *
 *   - ON WRITE it is resolved through `aclFilter('DOCUMENT', …)` and answers 404 exactly like a
 *     missing one, so attaching a document cannot be used to discover that it exists (rule X3).
 *     Without that check a caller could attach a document they may not read and then read its
 *     number and title back out of the register — a leak by way of a write.
 *   - ON READ a nested `include` is a separate query with its own `where`, which is the bypass
 *     lib/acl.ts warns about by name. So the ids go through `visibleIds` and a restricted
 *     document KEEPS ITS ROW AND LOSES ITS IDENTITY (rule X4): `redacted: true`, `id: null` so
 *     no client can link to it, and `redactedEvidenceCount` on the envelope. A qualification
 *     whose evidence is dropped instead reads as a qualification with no evidence at all, which
 *     is a different and much more comfortable fact than the truth.
 */
import { Request, Router } from 'express';
import { Prisma, QualificationStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { AclUser, REDACTED, aclFilter, visibleIds } from '../lib/acl';
import { asyncHandler, HttpError, idParam, positiveIntQuery } from '../lib/errors';
import { requireAuth } from '../middleware/auth';

const router = Router();
router.use(requireAuth);

const DAY_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Response DTO shapes
// ---------------------------------------------------------------------------

interface UserRefDto {
  id: number;
  name: string;
}

interface SupplierRefDto {
  id: number;
  code: string;
  name: string;
}

/**
 * The redacted stand-in for a linked item the caller may not read (rule X4), built from the
 * shared `REDACTED` so the four core fields cannot drift from every other redaction in the
 * process, plus the two fields a document ref is read for. The shape routes/projects.ts and
 * routes/obsolescence.ts already redact a document with.
 *
 * `id` IS NULL, which is the part that matters. A real id with a 'Restricted' label still hands
 * a client everything it needs to render a link to the hidden document, and it will, because
 * nothing in the payload tells it not to.
 */
type RedactedDocumentRefDto = typeof REDACTED & { docNumber: 'Restricted'; title: 'Restricted' };

const REDACTED_DOCUMENT: RedactedDocumentRefDto = Object.freeze({
  ...REDACTED,
  docNumber: 'Restricted',
  title: 'Restricted',
} as const);

type DocumentRefDto = { id: number; docNumber: string; title: string } | RedactedDocumentRefDto;

/**
 * What the stored status MEANS right now (property 1).
 *
 * A widened union rather than `QualificationStatus`, because the enum deliberately has no
 * EXPIRED member: the column holds decisions, and this field holds the decision read against
 * the clock. `'EXPIRED'` cannot collide with a stored value precisely because it is not one.
 */
export type EffectiveQualificationStatus = QualificationStatus | 'EXPIRED';

const EXPIRED = 'EXPIRED' as const;

/**
 * How `expiresAt` sits against the clock.
 *
 * `NO_EXPIRY` is its own value for the same reason `LastTimeBuyBucket.NO_DATE` is in
 * routes/obsolescence.ts and `ComplianceStatus.UNKNOWN` is in routes/compliance.ts: an absent
 * expiry is not a distant one. Nobody has been told when this approval runs out, which is a
 * different state from "it runs out in three years" and must not be sorted or displayed as
 * though it were (property 3).
 */
type ExpiryBucket =
  | 'EXPIRED'
  | 'WITHIN_30_DAYS'
  | 'WITHIN_90_DAYS'
  | 'WITHIN_365_DAYS'
  | 'LATER'
  | 'NO_EXPIRY';

interface QualificationDto {
  id: number;
  /**
   * Carried on every row, including on the per-supplier list where it is the same supplier
   * each time. One mapper serves both endpoints, and a register row that did not name its
   * supplier would be unreadable in the only place it matters — the cross-supplier register.
   */
  supplier: SupplierRefDto;
  scope: string | null;
  /** The stored column, exactly as it is on disk: what a person decided. */
  status: QualificationStatus;
  /**
   * What the qualification IS, now (properties 1 and 2). Differs from `status` for a QUALIFIED
   * or PROVISIONAL row whose date has passed and which nothing has touched since — with no
   * cron in this product, that is the normal case rather than an edge one.
   */
  effectiveStatus: EffectiveQualificationStatus;
  qualifiedAt: string;
  expiresAt: string | null;
  /** Past `expiresAt` as of this response. False when no expiry is recorded. */
  expired: boolean;
  /**
   * Whole days from now, NEGATIVE once the date is behind us; null when there is no expiry —
   * null rather than 0 or Infinity, both of which would read as a measurement nobody made.
   */
  daysRemaining: number | null;
  bucket: ExpiryBucket;
  /** Null when none is attached; redacted in place when the caller may not read it (rule X4). */
  evidenceDocument: DocumentRefDto | null;
  /** Who decided this, re-stamped when the decision changes — see PATCH. */
  approvedBy: UserRefDto;
  /** The PERSON'S free text. Not the envelope's `notes` array; see header property 4. */
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

/** An item answer: the row, plus what this answer may be missing (property 4). */
interface QualificationItemDto {
  qualification: QualificationDto;
  notes: string[];
}

interface QualificationListDto {
  items: QualificationDto[];
  /** Rows matching the filter, from a `count` — NOT the length of `items`, which is a page. */
  total: number;
  page: number;
  pageSize: number;
  /**
   * Evidence documents stripped on THIS PAGE. Counted, identity gone: a register that silently
   * dropped the rows would under-report the qualifications on file (rule X4).
   */
  redactedEvidenceCount: number;
  /**
   * Qualifications with NO expiry recorded that `expiring=` left out, across the whole filter
   * rather than this page. 0 when no `expiring=` was given, because then nothing was left out.
   */
  openEndedExcluded: number;
  /** The sort inputs, in precedence order. There is no composite score. */
  ordering: string[];
  notes: string[];
}

interface SupplierQualificationsDto extends QualificationListDto {
  supplier: SupplierRefDto;
}

// ---------------------------------------------------------------------------
// Include + mapper
// ---------------------------------------------------------------------------

const qualificationInclude = {
  supplier: { select: { id: true, code: true, name: true } },
  approvedBy: { select: { id: true, name: true } },
  // Read unfiltered on purpose — and therefore NEVER mapped without `visibleIds` first. See the
  // header: the nested read is the bypass, and `toQualification` takes the visible set so the
  // type system makes forgetting it awkward.
  evidenceDocument: { select: { id: true, docNumber: true, title: true } },
} satisfies Prisma.SupplierQualificationInclude;

type QualificationRow = Prisma.SupplierQualificationGetPayload<{
  include: typeof qualificationInclude;
}>;

// ---------------------------------------------------------------------------
// The computed answers — properties 1, 2 and 3 live in these three functions
// ---------------------------------------------------------------------------

/** Day precision, which is what a granted-on or expires-on date is read at. */
function dateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * The bound a qualification is valid until, measured against a clock the caller cannot set.
 *
 * `<=`, matching `isPastExpiry` in routes/waivers.ts: the instant the window shuts, it is shut.
 */
function isPastExpiry(row: { expiresAt: Date | null }, now: Date): boolean {
  return row.expiresAt !== null && row.expiresAt.getTime() <= now.getTime();
}

/**
 * The two statuses that PERMIT supply, and therefore the only two a passed date changes the
 * meaning of (property 2).
 *
 * SUSPENDED and WITHDRAWN already permit nothing, so reporting one of them as expired would
 * replace the reason it stopped being usable with a weaker one — the same restriction
 * routes/waivers.ts puts on expiry overriding `APPROVED` alone, and the same reason
 * `POST /waivers/:id/close` refuses to close an already-expired waiver.
 */
const PERMITTING: QualificationStatus[] = [
  QualificationStatus.QUALIFIED,
  QualificationStatus.PROVISIONAL,
];

function effectiveStatus(
  row: { status: QualificationStatus; expiresAt: Date | null },
  now: Date
): EffectiveQualificationStatus {
  if (!PERMITTING.includes(row.status)) return row.status;
  return isPastExpiry(row, now) ? EXPIRED : row.status;
}

/**
 * Whole days, FLOORED rather than rounded, so the number never reports more of the window than
 * is left: an expiry 18 hours away reads as 0 days, not 1. routes/obsolescence.ts rounds its
 * last-time-buy days; the floor is chosen here because this field must go NEGATIVE the moment
 * the date is behind us, and rounding a date a few hours past would report `-0` as `0` beside
 * `expired: true`.
 *
 * At the single instant `expiresAt === now` the answer is `expired: true` with 0 days left. The
 * bucket is EXPIRED, which is what a reader acts on.
 */
function expiryOf(
  row: { expiresAt: Date | null },
  now: Date
): { expired: boolean; daysRemaining: number | null; bucket: ExpiryBucket } {
  if (row.expiresAt === null) {
    return { expired: false, daysRemaining: null, bucket: 'NO_EXPIRY' };
  }
  const expired = isPastExpiry(row, now);
  const days = Math.floor((row.expiresAt.getTime() - now.getTime()) / DAY_MS);
  const bucket: ExpiryBucket = expired
    ? 'EXPIRED'
    : days <= 30
      ? 'WITHIN_30_DAYS'
      : days <= 90
        ? 'WITHIN_90_DAYS'
        : days <= 365
          ? 'WITHIN_365_DAYS'
          : 'LATER';
  return { expired, daysRemaining: days, bucket };
}

function toQualification(
  row: QualificationRow,
  visibleDocs: ReadonlySet<number>,
  now: Date
): QualificationDto {
  const expiry = expiryOf(row, now);
  return {
    id: row.id,
    supplier: { id: row.supplier.id, code: row.supplier.code, name: row.supplier.name },
    scope: row.scope,
    status: row.status,
    effectiveStatus: effectiveStatus(row, now),
    qualifiedAt: row.qualifiedAt.toISOString(),
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    expired: expiry.expired,
    daysRemaining: expiry.daysRemaining,
    bucket: expiry.bucket,
    // The row stays and only the identity goes: an attached certificate nobody here may name is
    // still an attached certificate, and omitting it would report the qualification as
    // unevidenced (rule X4).
    evidenceDocument: row.evidenceDocument
      ? visibleDocs.has(row.evidenceDocument.id)
        ? {
            id: row.evidenceDocument.id,
            docNumber: row.evidenceDocument.docNumber,
            title: row.evidenceDocument.title,
          }
        : { ...REDACTED_DOCUMENT }
      : null,
    approvedBy: { id: row.approvedBy.id, name: row.approvedBy.name },
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Resolved once per response rather than per row (rule X4's `visibleIds`, not N asserts). */
async function visibleEvidence(
  rows: readonly { evidenceDocumentId: number | null }[],
  user: AclUser
): Promise<Set<number>> {
  return visibleIds(
    'DOCUMENT',
    rows.flatMap((row) => (row.evidenceDocumentId === null ? [] : [row.evidenceDocumentId])),
    user
  );
}

/** How many rows on this page had their evidence stripped. */
function countRedactedEvidence(items: readonly QualificationDto[]): number {
  return items.filter((item) => item.evidenceDocument !== null && 'redacted' in item.evidenceDocument)
    .length;
}

// ---------------------------------------------------------------------------
// The notes every list and item answer carries (property 4)
// ---------------------------------------------------------------------------

/**
 * What this answer is missing, in plain words.
 *
 * Every branch names a specific, checkable thing. An incomplete answer that reads as complete
 * is the failure this file is built against, and a note that only says "some data may be
 * missing" is the same failure with a disclaimer on it.
 */
function listNotes(options: {
  items: readonly QualificationDto[];
  total: number;
  redactedEvidenceCount: number;
  openEndedExcluded: number;
  statusFilter: QualificationStatus | null;
  expiringDays: number | null;
}): string[] {
  const notes: string[] = [];
  const shown = options.items.length;
  if (options.total > shown) {
    notes.push(
      `This page shows ${shown} of ${options.total} matching qualifications. The remaining ` +
        'rows are on later pages — this is not the whole register.'
    );
  }
  if (options.redactedEvidenceCount > 0) {
    notes.push(
      `${options.redactedEvidenceCount} of these qualifications cite an evidence document you ` +
        'do not have access to. The row is shown and the document is marked Restricted — it ' +
        'is on file, you cannot open it from here.'
    );
  }
  if (options.expiringDays !== null && options.openEndedExcluded > 0) {
    notes.push(
      `${options.openEndedExcluded} qualification(s) have NO expiry date recorded and are not ` +
        `in this list: expiring=${options.expiringDays} can only compare against a date. An ` +
        'open-ended qualification is not a long one — nobody has said when it runs out, so it ' +
        'is never reviewed by this filter. Query without expiring= to see them.'
    );
  }
  const expired = options.items.filter((item) => item.effectiveStatus === EXPIRED);
  if (expired.length > 0) {
    notes.push(
      `${expired.length} of the qualifications shown report as expired. Their stored status is ` +
        'still what a person decided — expiry is computed on read and nothing is reclassified, ' +
        'so review them rather than reading the stored status as current.'
    );
  }
  if (options.statusFilter !== null && expired.length > 0) {
    notes.push(
      `status=${options.statusFilter} filters the STORED decision, which is the only thing ` +
        'stored. Rows whose expiry has passed still match it and are reported above as expired.'
    );
  }
  return notes;
}

/** The item-answer equivalent: one row, and the one thing that can be missing from it. */
function itemNotes(qualification: QualificationDto): string[] {
  const notes: string[] = [];
  if (qualification.evidenceDocument !== null && 'redacted' in qualification.evidenceDocument) {
    notes.push(
      'This qualification cites an evidence document you do not have access to. It is marked ' +
        'Restricted rather than omitted — the evidence exists, you cannot open it from here.'
    );
  }
  if (qualification.effectiveStatus === EXPIRED) {
    // `expiresAt` cannot be null here — nothing reports as expired without a date — but the
    // sentence is built from what is actually present rather than from a cast, because the one
    // way this line could fail is by calling toISOString on an Invalid Date.
    const when = qualification.expiresAt === null ? null : dateOnly(new Date(qualification.expiresAt));
    notes.push(
      `This qualification ${when === null ? 'has expired' : `expired on ${when}`}. Its stored ` +
        `status is still ${qualification.status}, which is what a person decided — expiry is ` +
        'computed on read and nothing has been reclassified.'
    );
  }
  return notes;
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

/** A required instant. 400 naming the field, never a Prisma cast error. */
function requireDate(value: unknown, label: string): Date {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new HttpError(400, `${label} is required`);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new HttpError(400, `${label} is not a valid date`);
  return date;
}

function optionalDate(value: unknown, label: string): Date | null {
  if (value === null) return null;
  if (typeof value !== 'string') throw new HttpError(400, `${label} must be an ISO date or null`);
  if (value.trim() === '') return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new HttpError(400, `${label} is not a valid date`);
  return date;
}

/**
 * `expiresAt >= qualifiedAt`, as a 400 naming the field — and in this build THIS CHECK IS THE
 * WHOLE RULE. The schema is applied with `prisma db push`, which carries no CHECK constraint,
 * so there is no `SupplierQualification_expiry_after_grant` underneath: removing this does not
 * downgrade a 400 into a 500, it stores a certificate that expired before it was granted.
 *
 * Equality is legal — a one-day certificate granted and expiring on the same instant — because
 * the rule is about a date BEFORE the grant, not about a window having length.
 */
function assertExpiryAfterGrant(qualifiedAt: Date, expiresAt: Date | null): void {
  if (expiresAt !== null && expiresAt.getTime() < qualifiedAt.getTime()) {
    throw new HttpError(
      400,
      `expiresAt (${dateOnly(expiresAt)}) is before qualifiedAt (${dateOnly(qualifiedAt)}) — ` +
        'a qualification cannot expire before it was granted'
    );
  }
}

/**
 * The evidence document, resolved through the DOCUMENT filter.
 *
 * 404 with the wording a genuinely missing document gets, so attaching one cannot be used to
 * discover that it exists (rule X3). The same shape and the same reason as the evidence check in
 * `PUT /parts/:id/compliance/:regulation`.
 */
async function assertEvidenceReadable(documentId: number, user: AclUser): Promise<void> {
  const document = await prisma.document.findFirst({
    where: { id: documentId, ...(aclFilter('DOCUMENT', user) as Prisma.DocumentWhereInput) },
    select: { id: true },
  });
  if (!document) throw new HttpError(404, 'Document not found');
}

/** The supplier a qualification hangs off. Not ACL-bearing — see the header. */
async function loadSupplierOrThrow(id: number): Promise<SupplierRefDto> {
  const supplier = await prisma.supplier.findUnique({
    where: { id },
    select: { id: true, code: true, name: true },
  });
  if (!supplier) throw new HttpError(404, 'Supplier not found');
  return supplier;
}

/** One qualification, mapped, with its evidence resolved. Used by every item answer. */
async function qualificationItem(id: number, user: AclUser): Promise<QualificationItemDto> {
  const row = await prisma.supplierQualification.findUnique({
    where: { id },
    include: qualificationInclude,
  });
  if (!row) throw new HttpError(404, 'Qualification not found');
  const visibleDocs = await visibleEvidence([row], user);
  const qualification = toQualification(row, visibleDocs, new Date());
  return { qualification, notes: itemNotes(qualification) };
}

/**
 * `?expiring=` — a horizon in days, which may be 0.
 *
 * Its own parser rather than `positiveIntQuery`, which starts at 1: `expiring=0` is the useful
 * question "what has already lapsed", and refusing it would push the most urgent case out of
 * the only endpoint that answers it. Capped at ten years because a horizon of 10^9 days is not
 * a question anybody is asking and the date arithmetic silently becomes an Invalid Date, which
 * would match nothing while reading like a filter that worked.
 */
const MAX_EXPIRING_DAYS = 3650;

function parseExpiringDays(value: unknown): number {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    throw new HttpError(
      400,
      `expiring must be a whole number of days from 0 to ${MAX_EXPIRING_DAYS}`
    );
  }
  const days = Number(value);
  if (days > MAX_EXPIRING_DAYS) {
    throw new HttpError(400, `expiring must be at most ${MAX_EXPIRING_DAYS} days`);
  }
  return days;
}

/**
 * `?status=` — a STORED status, and the one value that looks like a member and is not.
 *
 * `EXPIRED` is refused with a sentence that says where expiry actually lives, because a caller
 * who asks for it is asking a real question and "status must be one of QUALIFIED, PROVISIONAL,
 * SUSPENDED, WITHDRAWN" does not answer it.
 */
function parseStatusFilter(value: string): QualificationStatus {
  if (value === EXPIRED) {
    throw new HttpError(
      400,
      'status=EXPIRED is not a stored status: expiry is computed on read, never stored, so ' +
        'nothing is filed under it. Use expiring=0 for the qualifications that have already ' +
        'lapsed, or expiring=<days> for the ones about to.'
    );
  }
  return parseEnum(value, QualificationStatus, 'status');
}

interface RegisterQuery {
  statusFilter: QualificationStatus | null;
  expiringDays: number | null;
  page: number;
  pageSize: number;
}

function parseRegisterQuery(req: Request): RegisterQuery {
  const statusFilter =
    typeof req.query.status === 'string' && req.query.status
      ? parseStatusFilter(req.query.status)
      : null;
  const expiringDays =
    typeof req.query.expiring === 'string' && req.query.expiring !== ''
      ? parseExpiringDays(req.query.expiring)
      : null;
  return {
    statusFilter,
    expiringDays,
    page: positiveIntQuery(req.query.page, 'page', 1),
    pageSize: Math.min(100, positiveIntQuery(req.query.pageSize, 'pageSize', 20)),
  };
}

/**
 * The sort, as a precedence of NAMED inputs rather than a score (the shape
 * routes/obsolescence.ts publishes its ordering with).
 *
 * With `expiring=`, soonest first — and because an already-lapsed date is the smallest date,
 * the ones that have already gone come first, which is the order somebody chasing certificates
 * works in. Without it, newest decision first, which makes no claim about expiry at all: that
 * matters because the unfiltered register CONTAINS the open-ended rows, and ordering them by a
 * date they do not have would put a position on them the data does not support (property 3).
 */
const ORDER_BY_EXPIRY = ['expiresAt', 'id'];
const ORDER_BY_GRANTED = ['qualifiedAt', 'id'];

function orderFor(expiringDays: number | null): {
  orderBy: Prisma.SupplierQualificationOrderByWithRelationInput[];
  ordering: string[];
} {
  if (expiringDays !== null) {
    return { orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }], ordering: ORDER_BY_EXPIRY };
  }
  return { orderBy: [{ qualifiedAt: 'desc' }, { id: 'desc' }], ordering: ORDER_BY_GRANTED };
}

/**
 * The shared body of both list endpoints: the same filter, paging, redaction and notes, with
 * `scope` holding whatever narrows the query (one supplier, or the whole org).
 *
 * `total` comes from a `count` over the same `where`, never from `items.length`, so a caller can
 * tell a short page from a short register — the distinction rule WV5 pins for waivers, and the
 * one that keeps "no outstanding exceptions" from being inferred from a page that simply ended.
 */
async function listQualifications(
  scope: Prisma.SupplierQualificationWhereInput,
  query: RegisterQuery,
  user: AclUser
): Promise<QualificationListDto> {
  const now = new Date();
  const where: Prisma.SupplierQualificationWhereInput = { ...scope };
  if (query.statusFilter !== null) where.status = query.statusFilter;
  if (query.expiringDays !== null) {
    // A null `expiresAt` never matches a comparison, so this filter silently excludes every
    // open-ended qualification. That is the right rows to return and the wrong answer to leave
    // unexplained, so they are counted below and named in `notes` (property 3).
    where.expiresAt = { lte: new Date(now.getTime() + query.expiringDays * DAY_MS) };
  }

  const { orderBy, ordering } = orderFor(query.expiringDays);
  const [total, rows, openEndedExcluded] = await Promise.all([
    prisma.supplierQualification.count({ where }),
    prisma.supplierQualification.findMany({
      where,
      orderBy,
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: qualificationInclude,
    }),
    query.expiringDays === null
      ? Promise.resolve(0)
      : prisma.supplierQualification.count({
          where: {
            ...scope,
            ...(query.statusFilter !== null ? { status: query.statusFilter } : {}),
            expiresAt: null,
          },
        }),
  ]);

  const visibleDocs = await visibleEvidence(rows, user);
  const items = rows.map((row) => toQualification(row, visibleDocs, now));
  const redactedEvidenceCount = countRedactedEvidence(items);
  return {
    items,
    total,
    page: query.page,
    pageSize: query.pageSize,
    redactedEvidenceCount,
    openEndedExcluded,
    ordering,
    notes: listNotes({
      items,
      total,
      redactedEvidenceCount,
      openEndedExcluded,
      statusFilter: query.statusFilter,
      expiringDays: query.expiringDays,
    }),
  };
}

// ---------------------------------------------------------------------------
// GET /suppliers/:id/qualifications — one supplier's, newest first
// ---------------------------------------------------------------------------

router.get(
  '/suppliers/:id/qualifications',
  asyncHandler(async (req, res) => {
    const supplierId = idParam(req.params.id);
    const user = aclUser(req);
    // The supplier first: a missing one is a 404 before any query parameter is read, so a 400
    // about `expiring` cannot be the thing that tells a caller which supplier ids exist.
    const supplier = await loadSupplierOrThrow(supplierId);
    const query = parseRegisterQuery(req);
    const list = await listQualifications({ supplierId }, query, user);
    const payload: SupplierQualificationsDto = { supplier, ...list };
    res.json(payload);
  })
);

// ---------------------------------------------------------------------------
// POST /suppliers/:id/qualifications
// ---------------------------------------------------------------------------

router.post(
  '/suppliers/:id/qualifications',
  asyncHandler(async (req, res) => {
    const supplierId = idParam(req.params.id);
    const user = aclUser(req);
    const actorId = currentUserId(req);
    // Before any body or enum validation: a 400 about `status`, raised ahead of this, would
    // tell the caller the supplier exists (rule X3). The supplier carries no grants, so this is
    // an existence check — the ordering discipline is the same either way.
    await loadSupplierOrThrow(supplierId);

    const body = requireBody(req);
    const status = parseEnum(body.status, QualificationStatus, 'status');
    const qualifiedAt = requireDate(body.qualifiedAt, 'qualifiedAt');
    const expiresAt = body.expiresAt === undefined ? null : optionalDate(body.expiresAt, 'expiresAt');
    const scope = body.scope === undefined ? null : optionalText(body.scope, 'scope', 200);
    const notes = body.notes === undefined ? null : optionalText(body.notes, 'notes');
    assertExpiryAfterGrant(qualifiedAt, expiresAt);

    const evidenceDocumentId =
      body.evidenceDocumentId === undefined
        ? null
        : optionalId(body.evidenceDocumentId, 'evidenceDocumentId');
    if (evidenceDocumentId !== null) await assertEvidenceReadable(evidenceDocumentId, user);

    /*
     * A PAST `expiresAt` IS ACCEPTED, with no warning and no refusal.
     *
     * Recording a certificate that lapsed last month is recording the truth, and the register
     * is what reports it: the row answers `effectiveStatus: EXPIRED` the moment it is created,
     * with a negative `daysRemaining` and an EXPIRED bucket. Refusing it would push the real
     * state of the supply base out of the database and into somebody's spreadsheet, which is
     * the reasoning routes/compliance.ts gives for accepting a lapsed declaration and
     * routes/waivers.ts for accepting a retrospective waiver.
     *
     * An INACTIVE supplier is qualifiable for the same reason: what was approved, and until
     * when, is a historical fact that does not stop being true when somebody deactivates the
     * company record.
     *
     * `approvedById` is the ACTOR. There is no second approval step on this surface, so the
     * person who recorded the decision is the person it is attributed to — and the column is
     * NOT NULL, so there is no unattributed qualification to write.
     */
    const created = await prisma.supplierQualification.create({
      data: {
        supplierId,
        scope,
        status,
        qualifiedAt,
        expiresAt,
        evidenceDocumentId,
        approvedById: actorId,
        notes,
      },
      select: { id: true },
    });

    res.status(201).json(await qualificationItem(created.id, user));
  })
);

// ---------------------------------------------------------------------------
// PATCH /qualifications/:id
// ---------------------------------------------------------------------------

router.patch(
  '/qualifications/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    const user = aclUser(req);
    const actorId = currentUserId(req);

    // The row before the body, for the ordering reason above.
    const existing = await prisma.supplierQualification.findUnique({
      where: { id },
      // Only what the merge and the guard below actually read. `approvedById` is deliberately
      // not here: whether it is re-stamped depends on what CHANGED, never on who it names.
      select: { id: true, status: true, qualifiedAt: true, expiresAt: true, updatedAt: true },
    });
    if (!existing) throw new HttpError(404, 'Qualification not found');

    const body = requireBody(req);
    if (body.supplierId !== undefined) {
      // Refused rather than ignored. Re-pointing a qualification at another supplier would
      // carry this approval, this evidence and this expiry onto a different company — and a
      // silently dropped field is worse, because the caller is told the edit succeeded.
      throw new HttpError(
        400,
        "A qualification's supplier cannot be changed — record a qualification against the " +
          'other supplier instead'
      );
    }

    const data: Prisma.SupplierQualificationUncheckedUpdateInput = {};
    if (body.scope !== undefined) data.scope = optionalText(body.scope, 'scope', 200);
    if (body.notes !== undefined) data.notes = optionalText(body.notes, 'notes');
    // Held as a plain local as well as in `data`, so the re-attribution test below compares two
    // enum values rather than reaching into a Prisma update input that may hold an operation.
    const nextStatus =
      body.status === undefined ? null : parseEnum(body.status, QualificationStatus, 'status');
    if (nextStatus !== null) data.status = nextStatus;
    if (body.evidenceDocumentId !== undefined) {
      const evidenceDocumentId = optionalId(body.evidenceDocumentId, 'evidenceDocumentId');
      if (evidenceDocumentId !== null) await assertEvidenceReadable(evidenceDocumentId, user);
      data.evidenceDocumentId = evidenceDocumentId;
    }

    /*
     * THE DATES ARE CHECKED AGAINST THE MERGED PAIR, not the supplied one.
     *
     * Clearing `expiresAt` is always legal, but moving `qualifiedAt` forward past an expiry
     * that stays where it is — or setting an `expiresAt` before a `qualifiedAt` nobody touched
     * — breaks the rule while naming only one half of it. Nothing underneath catches that: the
     * check above is the only guard. Same shape as `assertBounded` on the merged values in
     * routes/waivers.ts.
     *
     * A LAPSED QUALIFICATION IS STILL PATCHABLE, and that is deliberate. Re-dating it is the
     * one repair it needs, so a state check that refused an expired row would make the repair
     * the single thing nobody could do — the reason waivers refuses to collapse a DRAFT whose
     * date has slipped.
     */
    const qualifiedAt =
      body.qualifiedAt === undefined
        ? existing.qualifiedAt
        : requireDate(body.qualifiedAt, 'qualifiedAt');
    const expiresAt =
      body.expiresAt === undefined ? existing.expiresAt : optionalDate(body.expiresAt, 'expiresAt');
    assertExpiryAfterGrant(qualifiedAt, expiresAt);
    if (body.qualifiedAt !== undefined) data.qualifiedAt = qualifiedAt;
    if (body.expiresAt !== undefined) data.expiresAt = expiresAt;

    /*
     * THE DECISION IS RE-ATTRIBUTED WHEN THE DECISION CHANGES.
     *
     * `approvedById` names who decided this, and the register prints that name beside the
     * status. If one person qualifies a supplier and another suspends it, leaving the first
     * name on the row attributes the second person's decision to somebody who did not make it —
     * which is inventing a fact, the thing property 2 exists to refuse. So the status and the
     * window it is valid for re-stamp the approver; `scope`, `notes` and swapping in a better
     * scan of the same certificate do not, because they do not change what was decided.
     *
     * Compared against the stored values, so re-sending an unchanged `status` is not a new
     * decision. The audit trail (middleware/audit.ts) records every caller either way.
     */
    const decisionChanged =
      (nextStatus !== null && nextStatus !== existing.status) ||
      (body.qualifiedAt !== undefined && qualifiedAt.getTime() !== existing.qualifiedAt.getTime()) ||
      (body.expiresAt !== undefined &&
        (expiresAt?.getTime() ?? null) !== (existing.expiresAt?.getTime() ?? null));
    if (decisionChanged) data.approvedById = actorId;

    if (Object.keys(data).length === 0) {
      // Nothing to write. Answering 200 with the unchanged row would be a lie of omission about
      // a request that named no field this endpoint accepts.
      throw new HttpError(
        400,
        'No editable field was supplied — send at least one of scope, status, qualifiedAt, ' +
          'expiresAt, evidenceDocumentId or notes'
      );
    }

    /*
     * Guarded on the `updatedAt` the row was READ with, because the dates above are merged from
     * that read: a concurrent edit that moved `qualifiedAt` while this request was checking
     * `expiresAt` against the old one would land a pair the route approved and nothing else
     * checks: there is no `SupplierQualification_expiry_after_grant` in this build, so the
     * merged pair would be STORED rather than refused — an expiry before its grant, sitting in
     * the table. Zero rows matched means somebody else got there first, and the caller is told
     * to reload rather than having their decision silently merged with one they never saw.
     */
    const result = await prisma.supplierQualification.updateMany({
      where: { id, updatedAt: existing.updatedAt },
      data,
    });
    if (result.count === 0) {
      throw new HttpError(
        409,
        `Qualification #${id} was changed concurrently — reload and try again`
      );
    }

    res.json(await qualificationItem(id, user));
  })
);

// ---------------------------------------------------------------------------
// DELETE /qualifications/:id
// ---------------------------------------------------------------------------

router.delete(
  '/qualifications/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    const existing = await prisma.supplierQualification.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) throw new HttpError(404, 'Qualification not found');

    /*
     * FOR A ROW RECORDED IN ERROR — against the wrong supplier, or twice — and not for ending
     * a qualification that has run its course. That one is WITHDRAWN or SUSPENDED through
     * PATCH, which keeps the decision and who made it; deleting it instead would leave a
     * supplier with no qualification history at all, which reads as "never qualified" rather
     * than "no longer qualified".
     *
     * Not refused on any state, though, and that is the same judgement
     * `DELETE /waiver-usages/:id` makes: a mistake is usually noticed later, and there is no
     * column here that distinguishes the mistake from the record, so a refusal would leave the
     * register permanently wrong about a supplier it names. The audit trail carries who deleted
     * what.
     */
    await prisma.supplierQualification.delete({ where: { id } });
    res.status(204).end();
  })
);

// ---------------------------------------------------------------------------
// GET /qualifications — the register across all suppliers
// ---------------------------------------------------------------------------

router.get(
  '/qualifications',
  asyncHandler(async (req, res) => {
    const user = aclUser(req);
    const query = parseRegisterQuery(req);
    res.json(await listQualifications({}, query, user));
  })
);

export default router;
