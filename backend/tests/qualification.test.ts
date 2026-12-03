/**
 * Supplier qualification — whether a supplier is approved to supply, against what evidence,
 * and until when.
 *
 * The four properties the route file says it exists to hold, each asserted against the path
 * that would break it:
 *
 *  1. EXPIRY IS COMPUTED ON READ, NEVER STORED AND NEVER WRITTEN BY A JOB. `enum
 *     QualificationStatus` has no EXPIRED member, so there is no column to drift and nothing
 *     for a cron to correct. Every expiry test therefore moves a stored date with `prisma` and
 *     reads the next response — and then re-reads the ROW, because the test is not only that
 *     the computed answer changed but that the stored decision did not.
 *  2. AN EXPIRED QUALIFICATION IS REPORTED, NEVER DOWNGRADED. SUSPENDED is somebody's
 *     decision; a lapsed certificate is nobody's. Expiry overrides only the two statuses that
 *     permit supply.
 *  3. "NO EXPIRY RECORDED" IS NOT "EXPIRES FAR AWAY". Its own bucket, never ordered against a
 *     dated row, counted and named when `expiring=` leaves it out.
 *  4. EVERY RESPONSE THAT COULD BE INCOMPLETE SAYS SO — a page, a redacted evidence document,
 *     and the open-ended rows a date comparison cannot match.
 *
 * Plus the one leak the register has to close: the evidence document is ACL-bearing, so
 * attaching one must not be a way to discover it exists, and reading one must redact rather
 * than omit.
 *
 * Fixtures are written straight to the database. A test about the register must not first have
 * to satisfy the rules of the creation endpoint — and the lapsed rows the register exists to
 * report are exactly the ones nothing creates on purpose.
 */
import { describe, expect, it } from 'vitest';
import { AclPermission, QualificationStatus, Role } from '@prisma/client';
import { createAndLogin, createUser, login } from './helpers/api';
import { prisma } from './helpers/db';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;

let seq = 0;

/** A date `days` from the moment of the call; negative is in the past. */
function daysFromNow(days: number): Date {
  return new Date(Date.now() + days * DAY_MS);
}

async function createSupplier(options: { code?: string; name?: string } = {}) {
  seq += 1;
  return prisma.supplier.create({
    data: {
      code: options.code ?? `SUP-Q${500 + seq}`,
      name: options.name ?? `Qualified Vendor ${seq}`,
    },
    select: { id: true, code: true, name: true },
  });
}

/**
 * A qualification row, written directly.
 *
 * The CHECK `SupplierQualification_expiry_after_grant` still applies to a direct write, so
 * every fixture here keeps `expiresAt >= qualifiedAt` — the default grant is a year ago so a
 * lapsed expiry is still legal to write.
 */
async function createQualification(options: {
  supplierId: number;
  approvedById: number;
  status?: QualificationStatus;
  qualifiedAt?: Date;
  /** Explicit `null` is an open-ended qualification; omitted is 90 days out. */
  expiresAt?: Date | null;
  scope?: string | null;
  evidenceDocumentId?: number | null;
  notes?: string | null;
}): Promise<{ id: number }> {
  return prisma.supplierQualification.create({
    data: {
      supplierId: options.supplierId,
      approvedById: options.approvedById,
      status: options.status ?? QualificationStatus.QUALIFIED,
      qualifiedAt: options.qualifiedAt ?? daysFromNow(-365),
      expiresAt: options.expiresAt === undefined ? daysFromNow(90) : options.expiresAt,
      scope: options.scope ?? 'Anodising to MIL-A-8625 Type II',
      evidenceDocumentId: options.evidenceDocumentId ?? null,
      notes: options.notes ?? null,
    },
    select: { id: true },
  });
}

let docSeq = 0;

async function createEvidenceDocument(options: {
  createdById: number;
  docNumber?: string;
  title?: string;
}): Promise<{ id: number; docNumber: string; title: string }> {
  docSeq += 1;
  return prisma.document.create({
    data: {
      docNumber: options.docNumber ?? `DOC-Q${30000 + docSeq}`,
      title: options.title ?? `Certificate of conformance ${docSeq}`,
      createdById: options.createdById,
    },
    select: { id: true, docNumber: true, title: true },
  });
}

/**
 * Grants are opt-in (lib/acl.ts invariant 1): the first row is what restricts the document, so
 * naming the owner here is what hides it from everybody else.
 */
async function restrictDocumentTo(documentId: number, userIds: number[], grantedById: number) {
  for (const userId of userIds) {
    await prisma.documentAcl.create({
      data: { documentId, userId, permission: AclPermission.READ, grantedById },
    });
  }
}

/** Move a stored date without going through any route — nothing runs on a schedule. */
async function setExpiry(id: number, to: Date | null) {
  await prisma.supplierQualification.update({ where: { id }, data: { expiresAt: to } });
}

function storedRow(id: number) {
  return prisma.supplierQualification.findUniqueOrThrow({ where: { id } });
}

interface EvidenceRefBody {
  id: number | null;
  docNumber: string;
  title: string;
  redacted?: true;
}

interface QualificationBody {
  id: number;
  supplier: { id: number; code: string; name: string };
  scope: string | null;
  status: QualificationStatus;
  effectiveStatus: QualificationStatus | 'EXPIRED';
  qualifiedAt: string;
  expiresAt: string | null;
  expired: boolean;
  daysRemaining: number | null;
  bucket: string;
  evidenceDocument: EvidenceRefBody | null;
  approvedBy: { id: number; name: string };
  notes: string | null;
}

interface ListBody {
  items: QualificationBody[];
  total: number;
  page: number;
  pageSize: number;
  redactedEvidenceCount: number;
  openEndedExcluded: number;
  ordering: string[];
  notes: string[];
}

/** The row for `id` on a register page, or a failure that names what was missing. */
function rowOf(body: ListBody, id: number): QualificationBody {
  const row = body.items.find((item) => item.id === id);
  if (!row) {
    throw new Error(
      `qualification #${id} is not on this page — ids present: ${body.items
        .map((item) => item.id)
        .join(', ') || '(none)'}`
    );
  }
  return row;
}

// ---------------------------------------------------------------------------
// Property 1: expiry is computed on read, never stored
// ---------------------------------------------------------------------------

describe('expiry is computed on read, never stored and never written by a job', () => {
  it('reports expired on the very next read with the stored decision untouched', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const supplier = await createSupplier();
    const qualification = await createQualification({
      supplierId: supplier.id,
      approvedById: client.id,
      status: QualificationStatus.QUALIFIED,
      expiresAt: daysFromNow(90),
    });

    const before: ListBody = (await client.get(`/api/suppliers/${supplier.id}/qualifications`))
      .body;
    expect(rowOf(before, qualification.id).effectiveStatus).toBe(QualificationStatus.QUALIFIED);
    expect(rowOf(before, qualification.id).expired).toBe(false);

    // Nothing runs. The date simply passes — written straight to the column, because there is
    // no cron in this product and no endpoint whose job is to let one lapse.
    await setExpiry(qualification.id, daysFromNow(-5));
    const stamped = await storedRow(qualification.id);

    const after: ListBody = (await client.get(`/api/suppliers/${supplier.id}/qualifications`))
      .body;
    const row = rowOf(after, qualification.id);
    expect(row.effectiveStatus).toBe('EXPIRED');
    expect(row.expired).toBe(true);
    expect(row.bucket).toBe('EXPIRED');
    expect(row.daysRemaining).toBeLessThan(0);
    // The computed answer changed and the stored decision did not: `status` is still what the
    // person decided, reported beside the expiry rather than replaced by it.
    expect(row.status).toBe(QualificationStatus.QUALIFIED);

    const re = await storedRow(qualification.id);
    expect(re.status).toBe(QualificationStatus.QUALIFIED);
    // And the READ WROTE NOTHING. `@updatedAt` moves on any update, so an unchanged timestamp
    // is the proof that no `materialiseExpiry` ran here — unlike routes/waivers.ts, which
    // corrects its column on write because `WaiverStatus.EXPIRED` exists to hold.
    expect(re.updatedAt.getTime()).toBe(stamped.updatedAt.getTime());
  });

  it('has no EXPIRED status to store, and refuses one offered to the column', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const supplier = await createSupplier();
    const qualification = await createQualification({
      supplierId: supplier.id,
      approvedById: client.id,
    });

    // The enum is the reason property 1 is a property and not a convention: there is no value
    // a job could write, so a stale column is unrepresentable rather than merely unlikely.
    expect(Object.values(QualificationStatus)).not.toContain('EXPIRED');

    const res = await client.patch(`/api/qualifications/${qualification.id}`, {
      status: 'EXPIRED',
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('QUALIFIED');
    expect((await storedRow(qualification.id)).status).toBe(QualificationStatus.QUALIFIED);
  });

  it('reports a PROVISIONAL qualification as expired as well', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const supplier = await createSupplier();
    const qualification = await createQualification({
      supplierId: supplier.id,
      approvedById: client.id,
      status: QualificationStatus.PROVISIONAL,
      expiresAt: daysFromNow(-1),
    });

    const body: ListBody = (await client.get('/api/qualifications')).body;
    // PROVISIONAL permits supply, so a passed date changes what it means — the same two
    // statuses `PERMITTING` names, not QUALIFIED alone.
    expect(rowOf(body, qualification.id).effectiveStatus).toBe('EXPIRED');
    expect(rowOf(body, qualification.id).status).toBe(QualificationStatus.PROVISIONAL);
  });

  it('leaves SUSPENDED and WITHDRAWN saying why they stopped, not expired', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const supplier = await createSupplier();
    const suspended = await createQualification({
      supplierId: supplier.id,
      approvedById: client.id,
      status: QualificationStatus.SUSPENDED,
      expiresAt: daysFromNow(-30),
    });
    const withdrawn = await createQualification({
      supplierId: supplier.id,
      approvedById: client.id,
      status: QualificationStatus.WITHDRAWN,
      expiresAt: daysFromNow(-30),
    });

    const body: ListBody = (await client.get('/api/qualifications')).body;
    // SUSPENDED is somebody's decision to stop buying; WITHDRAWN is why the approval ended.
    // Reporting either as expired would replace the reason with a weaker one — the date did
    // pass, which is reported on its own field, and that is all it is allowed to say.
    expect(rowOf(body, suspended.id).effectiveStatus).toBe(QualificationStatus.SUSPENDED);
    expect(rowOf(body, withdrawn.id).effectiveStatus).toBe(QualificationStatus.WITHDRAWN);
    expect(rowOf(body, suspended.id).expired).toBe(true);
    expect(rowOf(body, suspended.id).bucket).toBe('EXPIRED');
    // And no row on this page reports as expired, so the envelope must not say any does.
    expect(body.notes.join(' ')).not.toMatch(/report as expired/i);
  });

  it('still finds the lapsed row under the stored status it was filed with', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const supplier = await createSupplier();
    const qualification = await createQualification({
      supplierId: supplier.id,
      approvedById: client.id,
      status: QualificationStatus.QUALIFIED,
      expiresAt: daysFromNow(-10),
    });

    const res = await client.get('/api/qualifications?status=QUALIFIED');
    const body: ListBody = res.body;
    // The sharpest test of "never written": a filter on the STORED column still returns the
    // lapsed row. Anything that had downgraded it would have moved it out of this result.
    expect(body.total).toBe(1);
    expect(rowOf(body, qualification.id).effectiveStatus).toBe('EXPIRED');
    const notes = body.notes.join(' ');
    expect(notes).toMatch(/report as expired/i);
    expect(notes).toMatch(/filters the STORED decision/);
  });

  it('refuses status=EXPIRED and says where expiry actually lives', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const res = await client.get('/api/qualifications?status=EXPIRED');
    expect(res.status).toBe(400);
    // A caller asking for it is asking a real question, and the list of the four stored values
    // does not answer it.
    expect(res.body.error).toMatch(/computed on read/);
    expect(res.body.error).toMatch(/expiring=0/);
  });

  it('accepts a certificate that lapsed before it was recorded, and reports it as lapsed', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const supplier = await createSupplier();

    const res = await client.post(`/api/suppliers/${supplier.id}/qualifications`, {
      status: QualificationStatus.QUALIFIED,
      qualifiedAt: daysFromNow(-700).toISOString(),
      expiresAt: daysFromNow(-20).toISOString(),
      scope: 'Heat treatment to AMS2750',
    });
    // Refusing it would push the real state of the supply base into somebody's spreadsheet.
    // What it may not do is read as current: the row answers EXPIRED the moment it exists.
    expect(res.status).toBe(201);
    expect(res.body.qualification.effectiveStatus).toBe('EXPIRED');
    expect(res.body.qualification.status).toBe(QualificationStatus.QUALIFIED);
    expect(res.body.qualification.daysRemaining).toBeLessThan(0);
    const notes: string[] = res.body.notes;
    // The item note names the stored decision, so the reader is not left to infer that the
    // status they can see has been quietly reinterpreted.
    expect(notes.join(' ')).toMatch(/expired on \d{4}-\d{2}-\d{2}/);
    expect(notes.join(' ')).toMatch(/stored status is still QUALIFIED/);
  });
});

// ---------------------------------------------------------------------------
// Property 3: an open-ended qualification is not a long one
// ---------------------------------------------------------------------------

describe('no expiry recorded is not an expiry far away', () => {
  it('never reports an open-ended qualification as expired', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const supplier = await createSupplier();
    const qualification = await createQualification({
      supplierId: supplier.id,
      approvedById: client.id,
      status: QualificationStatus.QUALIFIED,
      expiresAt: null,
    });

    const body: ListBody = (await client.get('/api/qualifications')).body;
    const row = rowOf(body, qualification.id);
    expect(row.expiresAt).toBeNull();
    expect(row.expired).toBe(false);
    expect(row.effectiveStatus).toBe(QualificationStatus.QUALIFIED);
    expect(row.bucket).toBe('NO_EXPIRY');
    // Null rather than 0 or Infinity: both would read as a measurement somebody made. 0 in
    // particular would sit beside `expired: false` and read as "runs out today".
    expect(row.daysRemaining).toBeNull();
  });

  it('distinguishes it from one expiring far away', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const supplier = await createSupplier();
    const openEnded = await createQualification({
      supplierId: supplier.id,
      approvedById: client.id,
      expiresAt: null,
    });
    const faraway = await createQualification({
      supplierId: supplier.id,
      approvedById: client.id,
      expiresAt: daysFromNow(3000),
    });

    const body: ListBody = (await client.get('/api/qualifications')).body;
    // Two different states, two different buckets. Folding the absent date into LATER — or
    // giving it a large `daysRemaining` — would let a reviewer treat "nobody has said when
    // this runs out" as "it runs out in eight years".
    expect(rowOf(body, openEnded.id).bucket).toBe('NO_EXPIRY');
    expect(rowOf(body, faraway.id).bucket).toBe('LATER');
    expect(rowOf(body, openEnded.id).daysRemaining).toBeNull();
    expect(rowOf(body, faraway.id).daysRemaining).toBeGreaterThan(2990);
  });

  it('does not order the unfiltered register by a date the open-ended rows do not have', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const supplier = await createSupplier();
    const openEnded = await createQualification({
      supplierId: supplier.id,
      approvedById: client.id,
      qualifiedAt: daysFromNow(-100),
      expiresAt: null,
    });
    const soon = await createQualification({
      supplierId: supplier.id,
      approvedById: client.id,
      qualifiedAt: daysFromNow(-200),
      expiresAt: daysFromNow(10),
    });
    const later = await createQualification({
      supplierId: supplier.id,
      approvedById: client.id,
      qualifiedAt: daysFromNow(-300),
      expiresAt: daysFromNow(3000),
    });

    const body: ListBody = (await client.get('/api/qualifications')).body;
    // Newest DECISION first, and the sort inputs are published rather than implied. Ordering
    // this register by expiry would have to put the open-ended rows somewhere, and every
    // position is a claim about a date nobody recorded.
    expect(body.ordering).toEqual(['qualifiedAt', 'id']);
    expect(body.items.map((item) => item.id)).toEqual([openEnded.id, soon.id, later.id]);
    expect(body.total).toBe(3);
    // Nothing was left out, so nothing is counted as left out.
    expect(body.openEndedExcluded).toBe(0);

    const filtered: ListBody = (await client.get('/api/qualifications?expiring=30')).body;
    // With a horizon the question IS about the date, so soonest first is the order somebody
    // chasing certificates works in.
    expect(filtered.ordering).toEqual(['expiresAt', 'id']);
    expect(filtered.items.map((item) => item.id)).toEqual([soon.id]);
  });
});

// ---------------------------------------------------------------------------
// expiring=<days>
// ---------------------------------------------------------------------------

describe('expiring=<days> is a comparison against a date', () => {
  it('returns what lapses inside the window, counts the open-ended rows it cannot', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const supplier = await createSupplier();
    const lapsed = await createQualification({
      supplierId: supplier.id,
      approvedById: client.id,
      qualifiedAt: daysFromNow(-400),
      expiresAt: daysFromNow(-30),
    });
    const soon = await createQualification({
      supplierId: supplier.id,
      approvedById: client.id,
      expiresAt: daysFromNow(10),
    });
    const beyond = await createQualification({
      supplierId: supplier.id,
      approvedById: client.id,
      expiresAt: daysFromNow(200),
    });
    const openEnded = await createQualification({
      supplierId: supplier.id,
      approvedById: client.id,
      expiresAt: null,
    });

    const body: ListBody = (await client.get('/api/qualifications?expiring=30')).body;
    expect(body.total).toBe(2);
    expect(body.items.map((item) => item.id)).toEqual([lapsed.id, soon.id]);
    expect(body.items.map((item) => item.id)).not.toContain(beyond.id);

    // NEGATIVE once the date is behind us, and floored, so the number never reports more of
    // the window than is left: 30 days gone reads as -30 or -31, never 0.
    const lapsedRow = rowOf(body, lapsed.id);
    expect(lapsedRow.daysRemaining).toBeLessThanOrEqual(-30);
    expect(lapsedRow.daysRemaining).toBeGreaterThanOrEqual(-31);
    expect(rowOf(body, soon.id).daysRemaining).toBeLessThanOrEqual(10);
    expect(rowOf(body, soon.id).daysRemaining).toBeGreaterThanOrEqual(9);

    // A null date cannot match a comparison, so the open-ended row is correctly absent — and
    // an answer that left it at that would tell a supplier nobody set a review date for that
    // nothing is lapsing.
    expect(body.items.map((item) => item.id)).not.toContain(openEnded.id);
    expect(body.openEndedExcluded).toBe(1);
    const notes = body.notes.join(' ');
    expect(notes).toMatch(/NO expiry date recorded/);
    expect(notes).toMatch(/Query without expiring= to see them/);
  });

  it('accepts expiring=0 as the question "what has already lapsed"', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const supplier = await createSupplier();
    const lapsed = await createQualification({
      supplierId: supplier.id,
      approvedById: client.id,
      qualifiedAt: daysFromNow(-400),
      expiresAt: daysFromNow(-1),
    });
    await createQualification({
      supplierId: supplier.id,
      approvedById: client.id,
      expiresAt: daysFromNow(1),
    });

    const body: ListBody = (await client.get('/api/qualifications?expiring=0')).body;
    // `positiveIntQuery` starts at 1, so a shared parser would have refused the most urgent
    // question the endpoint can answer. This one has its own.
    expect(body.items.map((item) => item.id)).toEqual([lapsed.id]);
    expect(body.total).toBe(1);
  });

  it('counts the open-ended rows across the whole filter, not just the page', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const supplier = await createSupplier();
    for (const days of [5, 6, 7]) {
      await createQualification({
        supplierId: supplier.id,
        approvedById: client.id,
        expiresAt: daysFromNow(days),
      });
    }
    for (let i = 0; i < 2; i += 1) {
      await createQualification({
        supplierId: supplier.id,
        approvedById: client.id,
        expiresAt: null,
      });
    }

    const body: ListBody = (await client.get('/api/qualifications?expiring=30&pageSize=1')).body;
    expect(body.items).toHaveLength(1);
    // `total` is a count over the filter, not `items.length`, so a short page cannot be read
    // as a short register.
    expect(body.total).toBe(3);
    // And the excluded count is over the filter too: scoped to the page it would depend on
    // which page you happened to ask for.
    expect(body.openEndedExcluded).toBe(2);
    const notes = body.notes.join(' ');
    expect(notes).toMatch(/This page shows 1 of 3 matching qualifications/);
    expect(notes).toMatch(/2 qualification\(s\) have NO expiry date recorded/);
  });

  it('refuses a horizon that is not a whole number of days, or is absurd', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    for (const value of ['soon', '-1', '1.5', '4000']) {
      const res = await client.get(`/api/qualifications?expiring=${value}`);
      // A horizon of 10^9 days becomes an Invalid Date, which matches nothing while reading
      // like a filter that worked. Refused rather than quietly empty.
      expect(res.status, `expiring=${value}`).toBe(400);
      expect(res.body.error, `expiring=${value}`).toMatch(/expiring/);
    }
  });
});

// ---------------------------------------------------------------------------
// A qualification cannot expire before it was granted
// ---------------------------------------------------------------------------

describe('a qualification cannot expire before it was granted', () => {
  it('refuses it with a 400 naming the fields, not the database 500', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const supplier = await createSupplier();

    const res = await client.post(`/api/suppliers/${supplier.id}/qualifications`, {
      status: QualificationStatus.QUALIFIED,
      qualifiedAt: '2026-01-01T00:00:00.000Z',
      expiresAt: '2025-06-01T00:00:00.000Z',
    });
    // 400 AND the field names together are what prove the ROUTE check ran: left to the CHECK
    // `SupplierQualification_expiry_after_grant`, this arrives through errorMiddleware as an
    // unmapped 500 — a server fault reported for a transcription error, with nothing in the
    // response saying which of the two fields to fix.
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('expiresAt');
    expect(res.body.error).toContain('qualifiedAt');
    expect(res.body.error).toMatch(/cannot expire before it was granted/);
    expect(await prisma.supplierQualification.count({ where: { supplierId: supplier.id } })).toBe(0);
  });

  it('allows the same instant and refuses one millisecond before it', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const supplier = await createSupplier();
    const granted = new Date('2026-03-01T12:00:00.000Z');

    const equal = await client.post(`/api/suppliers/${supplier.id}/qualifications`, {
      status: QualificationStatus.QUALIFIED,
      qualifiedAt: granted.toISOString(),
      expiresAt: granted.toISOString(),
    });
    // The CHECK allows equality (`expiresAt >= qualifiedAt`), so a one-day certificate granted
    // and expiring on the same instant is legal — and the route must allow exactly what the
    // CHECK allows, or one of the two is the rule and the other is a bug.
    expect(equal.status).toBe(201);

    const before = await client.post(`/api/suppliers/${supplier.id}/qualifications`, {
      status: QualificationStatus.QUALIFIED,
      qualifiedAt: granted.toISOString(),
      expiresAt: new Date(granted.getTime() - 1).toISOString(),
    });
    expect(before.status).toBe(400);
    expect(before.body.error).toContain('expiresAt');
  });

  it('checks the merged pair on PATCH, so moving the grant date forward is refused', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const supplier = await createSupplier();
    const qualification = await createQualification({
      supplierId: supplier.id,
      approvedById: client.id,
      qualifiedAt: daysFromNow(-400),
      expiresAt: daysFromNow(-30),
    });

    const before = await storedRow(qualification.id);
    const res = await client.patch(`/api/qualifications/${qualification.id}`, {
      qualifiedAt: daysFromNow(10).toISOString(),
    });
    // The supplied field is a perfectly good date on its own: it is the MERGED pair that
    // breaks, and a route that validated only what was sent would hand the database a pair it
    // had approved and take a CHECK violation as a 500.
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('qualifiedAt');
    expect(res.body.error).toContain('expiresAt');
    const stored = await storedRow(qualification.id);
    expect(stored.qualifiedAt.getTime()).toBe(before.qualifiedAt.getTime());
  });

  it('lets a lapsed qualification be re-dated, the one repair it needs', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const supplier = await createSupplier();
    const qualification = await createQualification({
      supplierId: supplier.id,
      approvedById: client.id,
      qualifiedAt: daysFromNow(-400),
      expiresAt: daysFromNow(-30),
    });

    const res = await client.patch(`/api/qualifications/${qualification.id}`, {
      expiresAt: daysFromNow(365).toISOString(),
    });
    // A state check that refused an expired row would make the repair the single thing nobody
    // could do.
    expect(res.status).toBe(200);
    expect(res.body.qualification.expired).toBe(false);
    expect(res.body.qualification.effectiveStatus).toBe(QualificationStatus.QUALIFIED);

    const cleared = await client.patch(`/api/qualifications/${qualification.id}`, {
      expiresAt: null,
    });
    // Clearing it is always legal — `expiresAt IS NULL` satisfies the CHECK — and lands in the
    // open-ended bucket rather than reading as a date far away.
    expect(cleared.status).toBe(200);
    expect(cleared.body.qualification.bucket).toBe('NO_EXPIRY');
    expect(cleared.body.qualification.daysRemaining).toBeNull();
  });

  it('re-stamps the approver when the decision changes and not when a note does', async () => {
    const decider = await createUser({ role: Role.ENGINEER, name: 'First Decider' });
    const editor = await createAndLogin({ role: Role.ENGINEER });
    const supplier = await createSupplier();
    const qualification = await createQualification({
      supplierId: supplier.id,
      approvedById: decider.id,
    });

    const noted = await editor.patch(`/api/qualifications/${qualification.id}`, {
      notes: 'Scan re-filed from the supplier portal.',
    });
    // A note is not a decision, so the name beside the status stays with the person who made
    // one. Re-stamping here would attribute the first person's decision to the second.
    expect(noted.body.qualification.approvedBy.id).toBe(decider.id);

    const suspended = await editor.patch(`/api/qualifications/${qualification.id}`, {
      status: QualificationStatus.SUSPENDED,
    });
    // Suspending it IS a decision, and the register prints a name beside it.
    expect(suspended.body.qualification.approvedBy.id).toBe(editor.id);
    expect((await storedRow(qualification.id)).approvedById).toBe(editor.id);
  });
});

// ---------------------------------------------------------------------------
// Access: the evidence document is the one leak this file has to close
// ---------------------------------------------------------------------------

describe('the evidence document is resolved through the DOCUMENT filter', () => {
  it('404s an evidence document the caller cannot read, exactly like a missing one', async () => {
    const owner = await createUser({ role: Role.ENGINEER });
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    const supplier = await createSupplier();
    const secret = await createEvidenceDocument({
      createdById: owner.id,
      docNumber: 'DOC-QUAL-SECRET-1',
      title: 'Nadcap audit report',
    });
    await restrictDocumentTo(secret.id, [owner.id], owner.id);

    const restricted = await engineer.post(`/api/suppliers/${supplier.id}/qualifications`, {
      status: QualificationStatus.QUALIFIED,
      qualifiedAt: daysFromNow(-10).toISOString(),
      evidenceDocumentId: secret.id,
    });
    const missing = await engineer.post(`/api/suppliers/${supplier.id}/qualifications`, {
      status: QualificationStatus.QUALIFIED,
      qualifiedAt: daysFromNow(-10).toISOString(),
      evidenceDocumentId: 987654,
    });

    // Indistinguishable from a document that was never there, which is the whole point: a
    // different status or a different sentence would make the attach a probe for ids (rule X3).
    // 403 would simply confirm it exists.
    expect(restricted.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(restricted.body.error).toBe('Document not found');
    expect(restricted.body.error).toBe(missing.body.error);
    // And nothing was written, so the register cannot be read back for the title either.
    expect(await prisma.supplierQualification.count({ where: { supplierId: supplier.id } })).toBe(0);
  });

  it('404s it on PATCH too, and leaves the stored evidence alone', async () => {
    const owner = await createUser({ role: Role.ENGINEER });
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    const supplier = await createSupplier();
    const qualification = await createQualification({
      supplierId: supplier.id,
      approvedById: engineer.id,
    });
    const secret = await createEvidenceDocument({
      createdById: owner.id,
      docNumber: 'DOC-QUAL-SECRET-2',
    });
    await restrictDocumentTo(secret.id, [owner.id], owner.id);

    const res = await engineer.patch(`/api/qualifications/${qualification.id}`, {
      evidenceDocumentId: secret.id,
      notes: 'Attaching the audit report.',
    });
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Document not found');
    // The whole PATCH is refused, not just the one field: a partial write would have saved the
    // note and reported a failure, leaving the caller unsure which half landed.
    const stored = await storedRow(qualification.id);
    expect(stored.evidenceDocumentId).toBeNull();
    expect(stored.notes).toBeNull();
  });

  it('redacts the evidence in place rather than omitting it, number nowhere in the body', async () => {
    const owner = await createUser({ role: Role.ENGINEER });
    const outsider = await login(await createUser({ role: Role.ENGINEER }));
    const supplier = await createSupplier();
    const secret = await createEvidenceDocument({
      createdById: owner.id,
      docNumber: 'DOC-QUAL-SECRET-3',
      title: 'Classified process approval',
    });
    await restrictDocumentTo(secret.id, [owner.id], owner.id);
    const qualification = await createQualification({
      supplierId: supplier.id,
      approvedById: owner.id,
      evidenceDocumentId: secret.id,
    });

    const res = await outsider.get(`/api/suppliers/${supplier.id}/qualifications`);
    expect(res.status).toBe(200);
    const body: ListBody = res.body;
    const row = rowOf(body, qualification.id);
    // A qualification whose evidence was DROPPED reads as a qualification with no evidence at
    // all — a different and much more comfortable fact than the truth (rule X4).
    expect(row.evidenceDocument).not.toBeNull();
    expect(row.evidenceDocument?.redacted).toBe(true);
    expect(row.evidenceDocument?.docNumber).toBe('Restricted');
    expect(row.evidenceDocument?.title).toBe('Restricted');
    // `id: null` is the part that matters: a real id behind a 'Restricted' label still hands a
    // client everything it needs to render a link to the hidden document, and it will.
    expect(row.evidenceDocument?.id).toBeNull();
    expect(body.redactedEvidenceCount).toBe(1);
    // Counted, not dropped: the row is still on the page and still in the total.
    expect(body.total).toBe(1);
    expect(body.notes.join(' ')).toMatch(/marked Restricted/);

    const serialised = JSON.stringify(res.body);
    expect(serialised).not.toContain('DOC-QUAL-SECRET-3');
    expect(serialised).not.toContain('Classified process approval');
    expect(serialised).not.toContain(`"id":${secret.id},"docNumber"`);
  });

  it('says so on an item answer as well, where there is no envelope count to read', async () => {
    const owner = await createUser({ role: Role.ENGINEER });
    const outsider = await login(await createUser({ role: Role.ENGINEER }));
    const supplier = await createSupplier();
    const secret = await createEvidenceDocument({
      createdById: owner.id,
      docNumber: 'DOC-QUAL-SECRET-4',
    });
    await restrictDocumentTo(secret.id, [owner.id], owner.id);
    const qualification = await createQualification({
      supplierId: supplier.id,
      approvedById: owner.id,
      evidenceDocumentId: secret.id,
    });

    const res = await outsider.patch(`/api/qualifications/${qualification.id}`, {
      scope: 'Welding to AWS D17.1',
    });
    expect(res.status).toBe(200);
    expect(res.body.qualification.evidenceDocument.redacted).toBe(true);
    // `notes` is on the ENVELOPE, not the row: the row's own `notes` is the person's free text
    // about this qualification, and two different things cannot share one name on one object.
    expect(res.body.qualification.notes).toBeNull();
    expect((res.body.notes as string[]).join(' ')).toMatch(/Restricted rather than omitted/);
    expect(JSON.stringify(res.body)).not.toContain('DOC-QUAL-SECRET-4');
  });

  it('shows the same document in full to somebody who may read it', async () => {
    const owner = await createUser({ role: Role.ENGINEER });
    const ownerClient = await login(owner);
    const supplier = await createSupplier();
    const document = await createEvidenceDocument({
      createdById: owner.id,
      docNumber: 'DOC-QUAL-VISIBLE-1',
      title: 'ISO 9001 certificate',
    });
    await restrictDocumentTo(document.id, [owner.id], owner.id);
    const qualification = await createQualification({
      supplierId: supplier.id,
      approvedById: owner.id,
      evidenceDocumentId: document.id,
    });

    const body: ListBody = (await ownerClient.get(`/api/suppliers/${supplier.id}/qualifications`))
      .body;
    const row = rowOf(body, qualification.id);
    // The pair to the test above, and the one that makes it mean something: redaction is
    // driven by this caller's grants, not applied to everybody. An implementation that always
    // redacted would pass the previous test and fail here.
    expect(row.evidenceDocument?.redacted).toBeUndefined();
    expect(row.evidenceDocument?.id).toBe(document.id);
    expect(row.evidenceDocument?.docNumber).toBe('DOC-QUAL-VISIBLE-1');
    expect(body.redactedEvidenceCount).toBe(0);
    expect(body.notes.join(' ')).not.toMatch(/Restricted/);
  });
});

// ---------------------------------------------------------------------------
// Access: roles
// ---------------------------------------------------------------------------

describe('a VIEWER may read the register and may not write it', () => {
  it('refuses the create, the patch and the delete', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    const viewer = await login(await createUser({ role: Role.VIEWER }));
    const supplier = await createSupplier();
    const qualification = await createQualification({
      supplierId: supplier.id,
      approvedById: engineer.id,
    });

    const created = await viewer.post(`/api/suppliers/${supplier.id}/qualifications`, {
      status: QualificationStatus.QUALIFIED,
      qualifiedAt: daysFromNow(-1).toISOString(),
    });
    const patched = await viewer.patch(`/api/qualifications/${qualification.id}`, {
      status: QualificationStatus.SUSPENDED,
    });
    const deleted = await viewer.delete(`/api/qualifications/${qualification.id}`);

    // 403 and not 404 on purpose: a qualification is not one of the five ACL-bearing types, so
    // the viewer can already SEE this row. "You may look and not change it" tells them nothing
    // they did not know, which is exactly when 403 is the right answer (lib/acl.ts).
    expect(created.status).toBe(403);
    expect(patched.status).toBe(403);
    expect(deleted.status).toBe(403);
    expect(created.body.error).toMatch(/read-only/i);
    expect(await prisma.supplierQualification.count({ where: { supplierId: supplier.id } })).toBe(1);
    expect((await storedRow(qualification.id)).status).toBe(QualificationStatus.QUALIFIED);

    const read = await viewer.get(`/api/suppliers/${supplier.id}/qualifications`);
    // And the read is not gated at all, which is what makes the 403 above honest.
    expect(read.status).toBe(200);
    expect(rowOf(read.body, qualification.id).scope).toBe('Anodising to MIL-A-8625 Type II');
  });
});

// ---------------------------------------------------------------------------
// The supplier a qualification hangs off
// ---------------------------------------------------------------------------

describe('a qualification hangs off a supplier that must exist', () => {
  it('404s a missing supplier before any query parameter or body is read', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });

    const listed = await client.get('/api/suppliers/987654/qualifications?expiring=not-a-number');
    // A 400 about `expiring`, raised first, would answer a different question than the one
    // asked — and tell the caller which supplier ids exist by which error comes back.
    expect(listed.status).toBe(404);
    expect(listed.body.error).toBe('Supplier not found');

    const created = await client.post('/api/suppliers/987654/qualifications', {
      status: 'NOT_A_STATUS',
      qualifiedAt: 'also wrong',
    });
    expect(created.status).toBe(404);
    expect(created.body.error).toBe('Supplier not found');
  });

  it('refuses to re-point a qualification at another supplier', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const supplier = await createSupplier();
    const other = await createSupplier();
    const qualification = await createQualification({
      supplierId: supplier.id,
      approvedById: client.id,
    });

    const res = await client.patch(`/api/qualifications/${qualification.id}`, {
      supplierId: other.id,
      scope: 'Moved',
    });
    // Refused rather than ignored: carrying this approval, this evidence and this expiry onto
    // a different company is worse than an error, and a silently dropped field is worse again
    // because the caller is told the edit succeeded.
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/supplier cannot be changed/);
    const stored = await storedRow(qualification.id);
    expect(stored.supplierId).toBe(supplier.id);
    expect(stored.scope).not.toBe('Moved');
  });

  it('refuses a PATCH that names no field this endpoint accepts', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const supplier = await createSupplier();
    const qualification = await createQualification({
      supplierId: supplier.id,
      approvedById: client.id,
    });

    const res = await client.patch(`/api/qualifications/${qualification.id}`, {
      approvedById: 1,
    });
    // 200 with the unchanged row would be a lie of omission about a request that asked to
    // change the one field nobody may set by hand.
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/No editable field was supplied/);
  });

  it('404s a qualification that does not exist, on PATCH and on DELETE', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    expect((await client.patch('/api/qualifications/987654', { scope: 'x' })).status).toBe(404);
    expect((await client.delete('/api/qualifications/987654')).status).toBe(404);
  });

  it('keeps the register to one supplier, and names it on the envelope', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const mine = await createSupplier({ code: 'SUP-MINE', name: 'Mine Ltd' });
    const theirs = await createSupplier({ code: 'SUP-THEIRS', name: 'Theirs Ltd' });
    const ours = await createQualification({
      supplierId: mine.id,
      approvedById: client.id,
    });
    const other = await createQualification({
      supplierId: theirs.id,
      approvedById: client.id,
    });

    const res = await client.get(`/api/suppliers/${mine.id}/qualifications`);
    const body: ListBody & { supplier: { id: number; code: string } } = res.body;
    expect(body.supplier.code).toBe('SUP-MINE');
    expect(body.items.map((item) => item.id)).toEqual([ours.id]);
    expect(body.total).toBe(1);
    // The row names its supplier even here, where it is the same one every time: one mapper
    // serves both endpoints, and the cross-supplier register is unreadable without it.
    expect(rowOf(body, ours.id).supplier.code).toBe('SUP-MINE');

    const register: ListBody = (await client.get('/api/qualifications')).body;
    expect(register.total).toBe(2);
    expect(rowOf(register, other.id).supplier.code).toBe('SUP-THEIRS');
  });
});
