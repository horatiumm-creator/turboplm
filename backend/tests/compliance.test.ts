/**
 * Substance compliance: the reference list, a part's declarations, and the assembly roll-up
 * (`src/routes/compliance.ts`).
 *
 * WHICH CONTRACT THIS ASSERTS, AND WHERE IT IS WRITTEN DOWN
 * --------------------------------------------------------
 * CONTRACTS.md has no compliance section. The rules the code cites as CM1 and CM2 are stated
 * in `frontend/src/api/types.ts` (the DTO pinning CONTRACTS.md requires) and in the doc
 * comments of the route itself; CONTRACTS.md names this module twice in passing — once in
 * RM2's list of `resolveDisplayRevision` call sites, once in PN2 as the home of one of the
 * three deliberately unpinned sites. So the contract asserted below is:
 *
 *   - CM1 / CM2 and the roll-up's arithmetic, from the route's own doc comments and the
 *     `ComplianceRollup` DTO in frontend/src/api/types.ts;
 *   - PN2 and PN3, from CONTRACTS.md, at BOTH of this file's call sites — the pinned one in
 *     the structure walk and the deliberately unpinned by-part root;
 *   - X4 ("redact, never omit") and X3 (404, never 403), from CONTRACTS.md.
 *
 * Where the code and a written rule disagree, the test asserts the written rule and says so
 * in a comment; `counts a restricted child without naming it` carries the one such note.
 *
 * TWO THINGS THIS MODULE DOES NOT DO, asserted here so a reader is not left assuming they do:
 *
 *  1. THERE IS NO SUBSTANCE ROLL-UP. `GET /parts/:id/compliance-rollup` aggregates
 *     `PartCompliance` DECLARATIONS, never the `PartSubstance` rows. A substance declared on
 *     a child — at any ppm, against any threshold — does not reach its parent's roll-up, and
 *     nothing in this codebase compares a declared `ppm` against a substance's
 *     `thresholdPpm`. See `declared substances never reach the parent's roll-up`.
 *  2. WAIVERS ARE NOT PART OF IT. `routes/waivers.ts` waives a departure from a released
 *     DESIGN for a bounded quantity of build units; it says nothing about substances, and
 *     `compliance.ts` exposes no waiver endpoint. The compliance analogue of a bounded
 *     permission is the EXEMPT status with its `exemptionCode` and `expiresAt`, and the rule
 *     that matters about it is that lapsing never reclassifies it — see
 *     `reports a lapsed EXEMPT declaration without reclassifying it`.
 *
 * Declarations hang off the PART, not the revision, which is what makes the PN2 tests below
 * look the way they do: pinning a line cannot change what a child part has declared, so the
 * observable consequence of the pin is WHICH PARTS the walk reaches. Same observable the
 * cost roll-up and the explosion use in tests/pin-child-revision.test.ts.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { AclPermission, ComplianceStatus, Lifecycle, Regulation, Role } from '@prisma/client';
import { Client, createAndLogin } from './helpers/api';
import { prisma } from './helpers/db';
import {
  addBomLine,
  addRevision,
  createPart,
  createReleasedPart,
  setLifecycle,
} from './helpers/factories';

let engineer: Client;

beforeEach(async () => {
  engineer = await createAndLogin({ role: Role.ENGINEER });
});

// ---------------------------------------------------------------------------
// The response shapes, mirroring frontend/src/api/types.ts (section CM)
// ---------------------------------------------------------------------------

interface PartRef {
  id: number | null;
  partNumber: string;
  name: string;
}

interface ExpiredDeclaration {
  part: PartRef;
  status: ComplianceStatus;
  expiresAt: string;
}

interface RegulationRollup {
  regulation: Regulation;
  status: ComplianceStatus;
  counts: {
    compliant: number;
    nonCompliant: number;
    exempt: number;
    unknown: number;
    redacted: number;
  };
  nonCompliantParts: PartRef[];
  unknownParts: PartRef[];
  expired: ExpiredDeclaration[];
  oldestEvidenceAt: string | null;
  undatedEvidenceCount: number;
}

interface Rollup {
  part: PartRef;
  revision: { id: number; revision: string; lifecycle: Lifecycle } | null;
  partsExamined: number;
  redactedCount: number;
  truncated: boolean;
  regulations: RegulationRollup[];
  notes: string[];
}

interface ComplianceRow {
  id: number | null;
  regulation: Regulation;
  status: ComplianceStatus;
  declared: boolean;
  evidenceDocument: { id: number | null; docNumber: string; title: string; redacted?: true } | null;
  declaredAt: string | null;
  expiresAt: string | null;
  declaredBy: { id: number; name: string } | null;
  notes: string | null;
  updatedAt: string | null;
}

interface PartComplianceView {
  part: PartRef;
  compliances: ComplianceRow[];
  substances: {
    id: number;
    substance: { id: number; name: string; regulation: Regulation; thresholdPpm: number | null };
    ppm: number | null;
    exemptionCode: string | null;
    notes: string | null;
  }[];
}

/** The order the route always answers in — `REGULATIONS` in compliance.ts. */
const ALL_REGULATIONS: Regulation[] = [
  Regulation.ROHS,
  Regulation.REACH_SVHC,
  Regulation.PFAS,
  Regulation.PROP65,
  Regulation.CONFLICT_MINERALS,
  Regulation.TSCA,
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** The real release path. Pins are written by it and by nothing else (rule PN3). */
async function release(revisionId: number): Promise<void> {
  const submitted = await engineer.post(`/api/revisions/${revisionId}/transition`, {
    action: 'submit',
  });
  expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
  const approved = await engineer.post(`/api/revisions/${revisionId}/transition`, {
    action: 'approve',
  });
  expect(approved.status, JSON.stringify(approved.body)).toBe(200);
}

async function declare(
  partId: number,
  regulation: Regulation,
  body: {
    status: ComplianceStatus;
    declaredAt?: string;
    expiresAt?: string;
    notes?: string;
    evidenceDocumentId?: number;
  },
  client: Client = engineer
): Promise<PartComplianceView> {
  const res = await client.put(`/api/parts/${partId}/compliance/${regulation}`, body);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as PartComplianceView;
}

async function complianceView(
  partId: number,
  client: Client = engineer
): Promise<PartComplianceView> {
  const res = await client.get(`/api/parts/${partId}/compliance`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as PartComplianceView;
}

async function rollup(partId: number, client: Client = engineer): Promise<Rollup> {
  const res = await client.get(`/api/parts/${partId}/compliance-rollup`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as Rollup;
}

/** One regulation's answer out of a roll-up, asserted present rather than assumed. */
function forRegulation(body: Rollup, regulation: Regulation): RegulationRollup {
  const entry = body.regulations.find((item) => item.regulation === regulation);
  expect(entry, `${regulation} missing from ${JSON.stringify(body.regulations.map((r) => r.regulation))}`).toBeDefined();
  return entry as RegulationRollup;
}

/** Every part named anywhere in a roll-up's actionable lists. */
function namedParts(body: Rollup): PartRef[] {
  return body.regulations.flatMap((entry) => [
    ...entry.nonCompliantParts,
    ...entry.unknownParts,
    ...entry.expired.map((row) => row.part),
  ]);
}

let substanceSeq = 0;

async function createSubstance(
  options: {
    name?: string;
    regulation?: Regulation;
    casNumber?: string | null;
    thresholdPpm?: number | null;
  } = {}
): Promise<{ id: number; name: string }> {
  substanceSeq += 1;
  const row = await prisma.substance.create({
    data: {
      name: options.name ?? `Test substance ${substanceSeq}`,
      regulation: options.regulation ?? Regulation.ROHS,
      casNumber: options.casNumber === undefined ? `000-00-${substanceSeq}` : options.casNumber,
      thresholdPpm: options.thresholdPpm === undefined ? 1000 : options.thresholdPpm,
    },
  });
  return { id: row.id, name: row.name };
}

// ---------------------------------------------------------------------------
// The reference list
// ---------------------------------------------------------------------------

describe('the substance reference list', () => {
  it('installs the canonical starting list for an admin, and only for an admin', async () => {
    const refused = await engineer.post('/api/substances/seed-defaults', {});
    expect(refused.status).toBe(403);
    expect(await prisma.substance.count()).toBe(0);

    const admin = await createAndLogin({ role: Role.ADMIN });
    const res = await admin.post('/api/substances/seed-defaults', {});
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    // Nothing was on file, so everything the list holds was created and nothing skipped.
    expect(res.body.created).toBe(res.body.items.length);
    expect(res.body.skipped).toBe(0);
    expect(res.body.created).toBeGreaterThan(0);
    // The notes are the labelling the doc comment promises: what the list is and is not.
    expect(res.body.notes.join(' ')).toContain('SVHC');
    expect(res.body.notes.join(' ')).toContain('null threshold is not zero');
  });

  it('is idempotent, and reports a second call as created: 0', async () => {
    const admin = await createAndLogin({ role: Role.ADMIN });
    const first = await admin.post('/api/substances/seed-defaults', {});
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const installed = first.body.created as number;

    const second = await admin.post('/api/substances/seed-defaults', {});
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body.created).toBe(0);
    expect(second.body.skipped).toBe(installed);
    expect(second.body.items).toHaveLength(installed);
    expect(await prisma.substance.count()).toBe(installed);
  });

  /*
   * The one completeness claim the doc comment actually makes: RoHS Annex II is all ten
   * entries, because it is ten entries fixed in law. Everything else in the list is labelled
   * a starting point, so this is the only count worth pinning — and the restriction limits
   * are the figures a declaration is compared against, so they are checked rather than
   * assumed.
   */
  it('installs all ten RoHS Annex II entries with the limits the directive states', async () => {
    const admin = await createAndLogin({ role: Role.ADMIN });
    const res = await admin.post('/api/substances/seed-defaults', {});
    expect(res.status, JSON.stringify(res.body)).toBe(200);

    const rohs = (res.body.items as { name: string; regulation: Regulation; casNumber: string | null; thresholdPpm: number | null }[]).filter(
      (item) => item.regulation === Regulation.ROHS
    );
    expect(rohs).toHaveLength(10);
    expect(rohs.find((item) => item.name === 'Cadmium')?.thresholdPpm).toBe(100);
    expect(rohs.find((item) => item.name === 'Lead')?.thresholdPpm).toBe(1000);
    // A substance GROUP has no single CAS number, and inventing one is the error the shared
    // list exists to stop.
    expect(rohs.find((item) => item.name.includes('(PBB)'))?.casNumber).toBeNull();
    // A null threshold is not zero: PROP65 states none at all.
    const prop65 = (res.body.items as { regulation: Regulation; thresholdPpm: number | null }[]).filter(
      (item) => item.regulation === Regulation.PROP65
    );
    expect(prop65.length).toBeGreaterThan(0);
    expect(prop65.every((item) => item.thresholdPpm === null)).toBe(true);
  });

  it('refuses a second entry with the same name under the same regulation', async () => {
    const created = await engineer.post('/api/substances', {
      name: 'Unobtainium',
      regulation: Regulation.ROHS,
      thresholdPpm: 10,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.partCount).toBe(0);

    const clash = await engineer.post('/api/substances', {
      name: 'Unobtainium',
      regulation: Regulation.ROHS,
    });
    expect(clash.status).toBe(409);
    // The same name under a DIFFERENT regulation is a different substance, and allowed.
    const other = await engineer.post('/api/substances', {
      name: 'Unobtainium',
      regulation: Regulation.TSCA,
    });
    expect(other.status, JSON.stringify(other.body)).toBe(201);
  });

  it('refuses to re-point a substance at another regulation, but accepts the current value', async () => {
    const substance = await createSubstance({ name: 'Plumbum', regulation: Regulation.ROHS });
    const part = await createPart({ createdById: engineer.id });
    const declared = await engineer.post(`/api/parts/${part.id}/substances`, {
      substanceId: substance.id,
      ppm: 500,
    });
    expect(declared.status, JSON.stringify(declared.body)).toBe(201);

    const moved = await engineer.patch(`/api/substances/${substance.id}`, {
      regulation: Regulation.REACH_SVHC,
    });
    expect(moved.status).toBe(409);
    expect(moved.body.error).toContain('1 part');

    // Echoing the current regulation back is how a client PATCHes the whole object.
    const renamed = await engineer.patch(`/api/substances/${substance.id}`, {
      name: 'Lead',
      regulation: Regulation.ROHS,
    });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    expect(renamed.body.name).toBe('Lead');
    expect(renamed.body.partCount).toBe(1);
  });

  it('refuses to delete a substance that is declared, naming the count', async () => {
    const substance = await createSubstance({ name: 'Cadmium' });
    const part = await createPart({ createdById: engineer.id });
    const declared = await engineer.post(`/api/parts/${part.id}/substances`, {
      substanceId: substance.id,
    });
    expect(declared.status, JSON.stringify(declared.body)).toBe(201);

    const refused = await engineer.delete(`/api/substances/${substance.id}`);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toContain('1 part');
    expect(await prisma.substance.count({ where: { id: substance.id } })).toBe(1);

    // Remove the declaration and the reference entry can go.
    const partSubstanceId = (await complianceView(part.id)).substances[0].id;
    expect((await engineer.delete(`/api/part-substances/${partSubstanceId}`)).status).toBe(204);
    expect((await engineer.delete(`/api/substances/${substance.id}`)).status).toBe(204);
  });
});

// ---------------------------------------------------------------------------
// A part's own declarations
// ---------------------------------------------------------------------------

describe("a part's declarations", () => {
  /*
   * Rule CM1 at the part level: six rows of UNKNOWN rather than an empty card. An absent row
   * and a stored UNKNOWN roll up identically and are not the same fact, so `declared` carries
   * the difference.
   */
  it('reports every regulation for a part nobody has declared anything about', async () => {
    const part = await createPart({ createdById: engineer.id });
    const view = await complianceView(part.id);

    expect(view.part.id).toBe(part.id);
    expect(view.compliances.map((row) => row.regulation)).toEqual(ALL_REGULATIONS);
    expect(
      view.compliances.every(
        (row) => row.status === ComplianceStatus.UNKNOWN && row.declared === false && row.id === null
      )
    ).toBe(true);
    expect(view.substances).toEqual([]);
  });

  it('records a declaration, and re-records it in place', async () => {
    const part = await createPart({ createdById: engineer.id });
    const first = await declare(part.id, Regulation.ROHS, {
      status: ComplianceStatus.COMPLIANT,
      declaredAt: '2019-03-01T00:00:00.000Z',
      notes: 'Supplier declaration on file',
    });

    const rohs = first.compliances.find((row) => row.regulation === Regulation.ROHS);
    expect(rohs?.declared).toBe(true);
    expect(rohs?.status).toBe(ComplianceStatus.COMPLIANT);
    expect(rohs?.declaredAt).toBe('2019-03-01T00:00:00.000Z');
    expect(rohs?.declaredBy?.id).toBe(engineer.id);
    expect(rohs?.notes).toBe('Supplier declaration on file');
    // The other five are untouched and still UNKNOWN.
    expect(
      first.compliances.filter((row) => row.status === ComplianceStatus.UNKNOWN)
    ).toHaveLength(5);

    const second = await declare(part.id, Regulation.ROHS, {
      status: ComplianceStatus.NON_COMPLIANT,
    });
    expect(second.compliances.find((row) => row.regulation === Regulation.ROHS)?.status).toBe(
      ComplianceStatus.NON_COMPLIANT
    );
    // `@@unique([partId, regulation])`: one row per part and regulation, updated not appended.
    expect(await prisma.partCompliance.count({ where: { partId: part.id } })).toBe(1);
  });

  /*
   * A PUT, so it REPLACES: every optional field clears when it is left out. The `?` in the
   * contract means "may be omitted", not "omit to leave alone" — a client editing one field
   * must read the rest back and echo them. Asserted because the other reading silently drops
   * somebody's evidence document and both dates, and no other test would notice.
   */
  it('clears every field a second PUT leaves out', async () => {
    const part = await createPart({ createdById: engineer.id });
    const document = await prisma.document.create({
      data: {
        docNumber: 'CM-EVIDENCE-1',
        title: 'Supplier declaration',
        createdById: engineer.id,
      },
    });
    const rohsRow = (view: PartComplianceView) =>
      view.compliances.find((row) => row.regulation === Regulation.ROHS);

    const before = rohsRow(
      await declare(part.id, Regulation.ROHS, {
        status: ComplianceStatus.COMPLIANT,
        declaredAt: '2021-06-01T00:00:00.000Z',
        expiresAt: '2031-06-01T00:00:00.000Z',
        notes: 'Full declaration',
        evidenceDocumentId: document.id,
      })
    );
    expect(before?.declaredAt).toBe('2021-06-01T00:00:00.000Z');
    expect(before?.expiresAt).toBe('2031-06-01T00:00:00.000Z');
    expect(before?.notes).toBe('Full declaration');
    expect(before?.evidenceDocument?.id).toBe(document.id);

    // Only `status`, as a client treating PUT as a patch would send.
    const after = rohsRow(
      await declare(part.id, Regulation.ROHS, { status: ComplianceStatus.EXEMPT })
    );
    expect(after?.status).toBe(ComplianceStatus.EXEMPT);
    expect(after?.declaredAt).toBeNull();
    expect(after?.expiresAt).toBeNull();
    expect(after?.notes).toBeNull();
    expect(after?.evidenceDocument).toBeNull();
    // Replaced in place, and the document it detached still exists.
    expect(await prisma.partCompliance.count({ where: { partId: part.id } })).toBe(1);
    expect(await prisma.document.count({ where: { id: document.id } })).toBe(1);
  });

  /*
   * Deliberate, and documented: recording a declaration that has already lapsed is recording
   * the truth. Refusing it would push the real state out of the database and into somebody's
   * spreadsheet, which is where it cannot be rolled up.
   */
  it('accepts a declaration whose expiry has already passed', async () => {
    const part = await createPart({ createdById: engineer.id });
    const view = await declare(part.id, Regulation.ROHS, {
      status: ComplianceStatus.EXEMPT,
      expiresAt: '2020-01-01T00:00:00.000Z',
    });
    expect(view.compliances.find((row) => row.regulation === Regulation.ROHS)?.expiresAt).toBe(
      '2020-01-01T00:00:00.000Z'
    );
  });

  it('rejects a status or a date it cannot parse', async () => {
    const part = await createPart({ createdById: engineer.id });
    const badStatus = await engineer.put(`/api/parts/${part.id}/compliance/ROHS`, {
      status: 'PROBABLY_FINE',
    });
    expect(badStatus.status).toBe(400);
    const badRegulation = await engineer.put(`/api/parts/${part.id}/compliance/EU_VIBES`, {
      status: ComplianceStatus.COMPLIANT,
    });
    expect(badRegulation.status).toBe(400);
    const badDate = await engineer.put(`/api/parts/${part.id}/compliance/ROHS`, {
      status: ComplianceStatus.COMPLIANT,
      declaredAt: 'soon',
    });
    expect(badDate.status).toBe(400);
    expect(await prisma.partCompliance.count({ where: { partId: part.id } })).toBe(0);
  });

  it('records declared substances on a part, once each', async () => {
    const substance = await createSubstance({ name: 'Mercury', thresholdPpm: 1000 });
    const part = await createPart({ createdById: engineer.id });

    const created = await engineer.post(`/api/parts/${part.id}/substances`, {
      substanceId: substance.id,
      ppm: 1200,
      exemptionCode: '6(c)',
      notes: 'In the solder',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const view = created.body as PartComplianceView;
    expect(view.substances).toHaveLength(1);
    expect(view.substances[0].ppm).toBe(1200);
    expect(view.substances[0].exemptionCode).toBe('6(c)');
    expect(view.substances[0].substance.thresholdPpm).toBe(1000);

    // A second measurement is an edit to the first, not a second presence: two rows would
    // double the substance in anything that sums them.
    const again = await engineer.post(`/api/parts/${part.id}/substances`, {
      substanceId: substance.id,
      ppm: 1300,
    });
    expect(again.status).toBe(409);
    expect(again.body.error).toContain('Mercury');
  });

  it('refuses a negative ppm rather than storing it', async () => {
    const substance = await createSubstance();
    const part = await createPart({ createdById: engineer.id });
    const res = await engineer.post(`/api/parts/${part.id}/substances`, {
      substanceId: substance.id,
      ppm: -5,
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('ppm');
  });

  /*
   * A declaration arriving at NON_COMPLIANT is the one state change somebody needs to hear
   * about, and only on a CHANGE: re-saving a row that already said NON_COMPLIANT is an edit
   * to the notes, not news.
   */
  it('notifies followers when a part becomes NON_COMPLIANT, and not again afterwards', async () => {
    const follower = await createAndLogin({ role: Role.ENGINEER });
    const part = await createPart({ createdById: engineer.id });
    await prisma.watch.create({ data: { userId: follower.id, partId: part.id } });

    await declare(part.id, Regulation.ROHS, { status: ComplianceStatus.COMPLIANT });
    expect(
      await prisma.notification.count({ where: { userId: follower.id, type: 'part.compliance' } })
    ).toBe(0);

    await declare(part.id, Regulation.ROHS, { status: ComplianceStatus.NON_COMPLIANT });
    const sent = await prisma.notification.findMany({
      where: { type: 'part.compliance' },
      select: { userId: true, title: true, link: true },
    });
    expect(sent).toHaveLength(1);
    expect(sent[0].userId).toBe(follower.id);
    expect(sent[0].title).toContain(part.partNumber);
    expect(sent[0].title).toContain(Regulation.ROHS);
    expect(sent[0].link).toBe(`/parts/${part.id}`);

    // Re-saving the same status is not news.
    await declare(part.id, Regulation.ROHS, {
      status: ComplianceStatus.NON_COMPLIANT,
      notes: 'Chasing the supplier',
    });
    expect(await prisma.notification.count({ where: { type: 'part.compliance' } })).toBe(1);
  });

  it('refuses a declaration from a VIEWER', async () => {
    const viewer = await createAndLogin({ role: Role.VIEWER });
    const part = await createPart({ createdById: engineer.id });

    const res = await viewer.put(`/api/parts/${part.id}/compliance/ROHS`, {
      status: ComplianceStatus.COMPLIANT,
    });
    expect(res.status).toBe(403);
    // Reading is allowed; writing is not.
    expect((await viewer.get(`/api/parts/${part.id}/compliance`)).status).toBe(200);
    expect(await prisma.partCompliance.count()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// The roll-up over a multi-level BOM
// ---------------------------------------------------------------------------

/**
 * top
 *  └─ sub      (1 off)
 *      ├─ leafA (2 off)
 *      └─ leafB (3 off)
 *
 * Quantities are deliberately not 1: nothing in this roll-up is quantity-weighted — a
 * contributor contributes once however many of it the assembly holds — and a test built on
 * quantity 1 throughout could not tell that apart from a count that happened to match.
 */
async function threeLevelAssembly(): Promise<{
  top: Awaited<ReturnType<typeof createPart>>;
  sub: Awaited<ReturnType<typeof createPart>>;
  leafA: Awaited<ReturnType<typeof createPart>>;
  leafB: Awaited<ReturnType<typeof createPart>>;
}> {
  const leafA = await createReleasedPart({ createdById: engineer.id });
  const leafB = await createReleasedPart({ createdById: engineer.id });
  const sub = await createPart({ createdById: engineer.id });
  const top = await createPart({ createdById: engineer.id });
  await addBomLine({ parentRevisionId: sub.revisionId, childPartId: leafA.id, quantity: 2 });
  await addBomLine({ parentRevisionId: sub.revisionId, childPartId: leafB.id, quantity: 3 });
  await addBomLine({ parentRevisionId: top.revisionId, childPartId: sub.id, quantity: 1 });
  return { top, sub, leafA, leafB };
}

describe('the compliance roll-up', () => {
  it('walks every level and answers all six regulations independently', async () => {
    const { top, leafA, leafB } = await threeLevelAssembly();
    await declare(leafA.id, Regulation.ROHS, { status: ComplianceStatus.COMPLIANT });

    const body = await rollup(top.id);
    expect(body.part.id).toBe(top.id);
    expect(body.revision?.revision).toBe('A');
    expect(body.revision?.lifecycle).toBe(Lifecycle.IN_WORK);
    // top, sub, leafA, leafB — the distinct parts reached, the root included.
    expect(body.partsExamined).toBe(4);
    expect(body.redactedCount).toBe(0);
    expect(body.truncated).toBe(false);
    expect(body.regulations.map((entry) => entry.regulation)).toEqual(ALL_REGULATIONS);

    /*
     * RULE CM1, in one assertion: leafA is COMPLIANT and leafB is undeclared, so the assembly
     * is UNKNOWN — not compliant, and not non-compliant. The undeclared leaf is NAMED, since
     * a status with no "which parts" cannot be worked.
     */
    const rohs = forRegulation(body, Regulation.ROHS);
    expect(rohs.counts).toEqual({
      compliant: 1,
      nonCompliant: 0,
      exempt: 0,
      unknown: 1,
      redacted: 0,
    });
    expect(rohs.status).toBe(ComplianceStatus.UNKNOWN);
    expect(rohs.unknownParts.map((part) => part.partNumber)).toEqual([leafB.partNumber]);
    expect(rohs.nonCompliantParts).toEqual([]);

    // The ROHS declaration says nothing about REACH: there, BOTH leaves are undeclared.
    const reach = forRegulation(body, Regulation.REACH_SVHC);
    expect(reach.status).toBe(ComplianceStatus.UNKNOWN);
    expect(reach.counts.unknown).toBe(2);
    expect(reach.unknownParts.map((part) => part.partNumber).sort()).toEqual(
      [leafA.partNumber, leafB.partNumber].sort()
    );
  });

  /*
   * The empty case, which rule CM1 calls the vacuous-truth version of the same lie: an
   * assembly nobody has said anything about is not compliant by default.
   */
  it('answers UNKNOWN, never COMPLIANT, when nothing has been declared', async () => {
    const { top, leafA, leafB } = await threeLevelAssembly();
    const rohs = forRegulation(await rollup(top.id), Regulation.ROHS);
    expect(rohs.status).toBe(ComplianceStatus.UNKNOWN);
    expect(rohs.counts.compliant).toBe(0);
    expect(rohs.counts.unknown).toBe(2);
    expect(rohs.unknownParts.map((part) => part.partNumber).sort()).toEqual(
      [leafA.partNumber, leafB.partNumber].sort()
    );
  });

  it('does not hold an empty position against the assembly', async () => {
    /*
     * A part that is not installed is not in the product, so its substances are not in the
     * product either. This is the one narrowing in the compliance walk that is not the
     * fail-open direction it looks like: it is a statement about what the assembly physically
     * contains, not an assumption about data that is missing.
     *
     * Left in, an undeclared DNP footprint would hold the whole assembly at UNKNOWN for ever,
     * and every exemption chased for it would be chased for a part that is not there.
     */
    const declared = await createReleasedPart({ createdById: engineer.id });
    const empty = await createReleasedPart({ createdById: engineer.id });
    const top = await createPart({ createdById: engineer.id });
    await addBomLine({ parentRevisionId: top.revisionId, childPartId: declared.id });
    await addBomLine({ parentRevisionId: top.revisionId, childPartId: empty.id, fitted: false });
    await declare(declared.id, Regulation.ROHS, { status: ComplianceStatus.COMPLIANT });
    await declare(top.id, Regulation.ROHS, { status: ComplianceStatus.COMPLIANT });

    const rohs = forRegulation(await rollup(top.id), Regulation.ROHS);
    expect(rohs.unknownParts.map((part) => part.partNumber)).not.toContain(empty.partNumber);
    expect(rohs.status).toBe(ComplianceStatus.COMPLIANT);
  });

  it('still walks the parts that ARE installed beside an empty position', async () => {
    // The guard on the guard: skipping the empty line must not skip the line after it.
    const empty = await createReleasedPart({ createdById: engineer.id });
    const undeclared = await createReleasedPart({ createdById: engineer.id });
    const top = await createPart({ createdById: engineer.id });
    await addBomLine({ parentRevisionId: top.revisionId, childPartId: empty.id, fitted: false });
    await addBomLine({ parentRevisionId: top.revisionId, childPartId: undeclared.id });
    await declare(top.id, Regulation.ROHS, { status: ComplianceStatus.COMPLIANT });

    const rohs = forRegulation(await rollup(top.id), Regulation.ROHS);
    expect(rohs.unknownParts.map((part) => part.partNumber)).toEqual([undeclared.partNumber]);
    expect(rohs.status).toBe(ComplianceStatus.UNKNOWN);
  });

  it('requires every contributor to be COMPLIANT or EXEMPT before it says COMPLIANT', async () => {
    const { top, leafA, leafB } = await threeLevelAssembly();
    await declare(leafA.id, Regulation.ROHS, { status: ComplianceStatus.COMPLIANT });
    await declare(leafB.id, Regulation.ROHS, {
      status: ComplianceStatus.EXEMPT,
      notes: 'Annex III 6(c)',
    });

    const rohs = forRegulation(await rollup(top.id), Regulation.ROHS);
    expect(rohs.status).toBe(ComplianceStatus.COMPLIANT);
    expect(rohs.counts.compliant).toBe(1);
    expect(rohs.counts.exempt).toBe(1);
    expect(rohs.counts.unknown).toBe(0);
    expect(rohs.unknownParts).toEqual([]);
  });

  it('lets a known failure outrank an absence, and names it', async () => {
    const { top, leafA, leafB } = await threeLevelAssembly();
    await declare(leafA.id, Regulation.ROHS, { status: ComplianceStatus.NON_COMPLIANT });
    // leafB stays undeclared: an UNKNOWN is present and must not hide the failure.

    const rohs = forRegulation(await rollup(top.id), Regulation.ROHS);
    expect(rohs.status).toBe(ComplianceStatus.NON_COMPLIANT);
    expect(rohs.counts.nonCompliant).toBe(1);
    expect(rohs.counts.unknown).toBe(1);
    expect(rohs.nonCompliantParts.map((part) => part.partNumber)).toEqual([leafA.partNumber]);
    expect(rohs.unknownParts.map((part) => part.partNumber)).toEqual([leafB.partNumber]);
  });

  /*
   * A purchased module declared compliant answers for its own internals. Without this every
   * bought-in assembly is UNKNOWN for ever, and a screen that is always UNKNOWN is one nobody
   * reads — which is how rule CM1 gets switched off in practice rather than on purpose.
   */
  it('lets a declaration on a sub-assembly answer for its undeclared children', async () => {
    const { top, sub } = await threeLevelAssembly();
    await declare(sub.id, Regulation.ROHS, { status: ComplianceStatus.COMPLIANT });

    const body = await rollup(top.id);
    const rohs = forRegulation(body, Regulation.ROHS);
    expect(rohs.status).toBe(ComplianceStatus.COMPLIANT);
    expect(rohs.counts.compliant).toBe(1);
    expect(rohs.counts.unknown).toBe(0);
    // The leaves were still WALKED — they are simply answered for, not skipped.
    expect(body.partsExamined).toBe(4);
  });

  /*
   * An undeclared ASSEMBLY never contributes itself — its children answer — which is the same
   * shape rule T8 gives the cost roll-up, where a part with no unit cost takes the sum of its
   * children and only a childless one is reported as missing. Both leaves are COMPLIANT here
   * and both `sub` and `top` are undeclared: were an undeclared assembly a contributor, this
   * would be UNKNOWN on two counts rather than COMPLIANT.
   */
  it('never lets an undeclared assembly contribute itself', async () => {
    const { top, sub, leafA, leafB } = await threeLevelAssembly();
    await declare(leafA.id, Regulation.ROHS, { status: ComplianceStatus.COMPLIANT });
    await declare(leafB.id, Regulation.ROHS, { status: ComplianceStatus.COMPLIANT });

    const body = await rollup(top.id);
    const rohs = forRegulation(body, Regulation.ROHS);

    // Still walked — not contributing is not the same as not being visited.
    expect(body.partsExamined).toBe(4);
    expect(rohs.status).toBe(ComplianceStatus.COMPLIANT);
    expect(rohs.counts.compliant).toBe(2);
    expect(rohs.counts.unknown).toBe(0);
    expect(rohs.unknownParts).toEqual([]);
    // Neither assembly is named as a contributor under ANY regulation, including the five
    // nobody has declared, where both leaves are.
    const named = namedParts(body).map((part) => part.id);
    expect(named).not.toContain(sub.id);
    expect(named).not.toContain(top.id);
    expect(named).toContain(leafA.id);
  });

  it('never lets a covering declaration un-say one beneath it', async () => {
    const { top, sub, leafB } = await threeLevelAssembly();
    await declare(sub.id, Regulation.ROHS, { status: ComplianceStatus.COMPLIANT });
    await declare(leafB.id, Regulation.ROHS, { status: ComplianceStatus.NON_COMPLIANT });

    const rohs = forRegulation(await rollup(top.id), Regulation.ROHS);
    expect(rohs.status).toBe(ComplianceStatus.NON_COMPLIANT);
    expect(rohs.counts.compliant).toBe(1);
    expect(rohs.counts.nonCompliant).toBe(1);
    expect(rohs.counts.unknown).toBe(0);
    expect(rohs.nonCompliantParts.map((part) => part.partNumber)).toEqual([leafB.partNumber]);
  });

  /*
   * RULE CM2. The declaration on the part being asked about is the claim this endpoint was
   * called to check, so it cannot also be the evidence: letting it cover its own descendants
   * makes the answer circular, and it is reached by the most ordinary route there is —
   * record the conformity claim, then open the roll-up to check it.
   */
  it('never lets the root’s own declaration cover the root’s own subtree', async () => {
    const { top } = await threeLevelAssembly();
    await declare(top.id, Regulation.ROHS, { status: ComplianceStatus.COMPLIANT });

    const body = await rollup(top.id);
    const rohs = forRegulation(body, Regulation.ROHS);
    expect(rohs.status).toBe(ComplianceStatus.UNKNOWN);
    // The root's claim is a fact and is still counted; the two undeclared leaves are too.
    expect(rohs.counts.compliant).toBe(1);
    expect(rohs.counts.unknown).toBe(2);
    // And the disagreement is named rather than resolved in either direction.
    expect(body.notes.join(' ')).toContain('carries its own declaration for ROHS');
    // The claim itself is untouched — this endpoint reports, it does not overwrite.
    expect(
      (await complianceView(top.id)).compliances.find((row) => row.regulation === Regulation.ROHS)
        ?.status
    ).toBe(ComplianceStatus.COMPLIANT);
  });

  it('counts a part reached by two routes once', async () => {
    const shared = await createReleasedPart({ createdById: engineer.id });
    const subOne = await createPart({ createdById: engineer.id });
    const subTwo = await createPart({ createdById: engineer.id });
    const top = await createPart({ createdById: engineer.id });
    await addBomLine({ parentRevisionId: subOne.revisionId, childPartId: shared.id, quantity: 1 });
    await addBomLine({ parentRevisionId: subTwo.revisionId, childPartId: shared.id, quantity: 4 });
    await addBomLine({ parentRevisionId: top.revisionId, childPartId: subOne.id, quantity: 1 });
    await addBomLine({ parentRevisionId: top.revisionId, childPartId: subTwo.id, quantity: 1 });

    const body = await rollup(top.id);
    expect(body.partsExamined).toBe(4);
    const rohs = forRegulation(body, Regulation.ROHS);
    expect(rohs.counts.unknown).toBe(1);
    expect(rohs.unknownParts.map((part) => part.partNumber)).toEqual([shared.partNumber]);
  });

  /*
   * The compliance analogue of a waiver — `routes/waivers.ts` waives a departure from a
   * released DESIGN and has nothing to do with substances; a bounded permission HERE is an
   * EXEMPT declaration with its exemption code and expiry.
   *
   * A lapsed one is reported with its date and its status and a person decides. Flipping it
   * to NON_COMPLIANT would be a second, quieter lie than rounding UNKNOWN up to green: it
   * invents a fact instead of hiding one.
   */
  it('reports a lapsed EXEMPT declaration without reclassifying it', async () => {
    const { top, sub } = await threeLevelAssembly();
    await declare(sub.id, Regulation.ROHS, {
      status: ComplianceStatus.EXEMPT,
      declaredAt: '2019-01-01T00:00:00.000Z',
      expiresAt: '2020-06-30T00:00:00.000Z',
    });

    const body = await rollup(top.id);
    const rohs = forRegulation(body, Regulation.ROHS);
    expect(rohs.counts.exempt).toBe(1);
    expect(rohs.status).toBe(ComplianceStatus.COMPLIANT);
    expect(rohs.expired).toHaveLength(1);
    expect(rohs.expired[0].part.partNumber).toBe(sub.partNumber);
    // Which KIND of declaration lapsed: an expired EXEMPT and an expired COMPLIANT are
    // different problems.
    expect(rohs.expired[0].status).toBe(ComplianceStatus.EXEMPT);
    expect(rohs.expired[0].expiresAt).toBe('2020-06-30T00:00:00.000Z');
    expect(body.notes.join(' ')).toContain('expiry date');
  });

  it('reports how old its oldest evidence is, and how much of it carries no date', async () => {
    const { top, leafA, leafB } = await threeLevelAssembly();
    await declare(leafA.id, Regulation.ROHS, {
      status: ComplianceStatus.COMPLIANT,
      declaredAt: '2019-02-03T00:00:00.000Z',
    });
    // Declared, with no date at all — not the same as undeclared, and not datable.
    await declare(leafB.id, Regulation.ROHS, { status: ComplianceStatus.COMPLIANT });

    const rohs = forRegulation(await rollup(top.id), Regulation.ROHS);
    expect(rohs.status).toBe(ComplianceStatus.COMPLIANT);
    expect(rohs.oldestEvidenceAt).toBe('2019-02-03T00:00:00.000Z');
    expect(rohs.undatedEvidenceCount).toBe(1);
  });

  /*
   * THE BOUNDARY, asserted so nobody reads this endpoint as something it is not: the roll-up
   * aggregates DECLARATIONS. A substance declared on a child, at any concentration, against
   * any threshold, does not reach it. Nor is the measurement ever evaluated: nothing in this
   * product compares a declared `ppm` with its substance's `thresholdPpm` — the part's own
   * Compliance tab prints the two in adjacent columns for a person to compare, and that is the
   * whole of it. A reader who assumed otherwise would take the COMPLIANT below as "no lead
   * over the limit in this assembly", which it does not say.
   */
  it('never lets declared substances reach the parent’s roll-up', async () => {
    const substance = await createSubstance({ name: 'ZZ-TRACER-LEAD', thresholdPpm: 1000 });
    const { top, leafA, leafB } = await threeLevelAssembly();
    const added = await engineer.post(`/api/parts/${leafA.id}/substances`, {
      substanceId: substance.id,
      ppm: 5000,
    });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    await declare(leafA.id, Regulation.ROHS, { status: ComplianceStatus.COMPLIANT });
    await declare(leafB.id, Regulation.ROHS, { status: ComplianceStatus.COMPLIANT });

    const body = await rollup(top.id);
    // Five times the threshold, declared on a child, and the roll-up still says COMPLIANT:
    // the declaration is the authority, the measurement is not consulted.
    expect(forRegulation(body, Regulation.ROHS).status).toBe(ComplianceStatus.COMPLIANT);
    expect(JSON.stringify(body)).not.toContain('ZZ-TRACER-LEAD');
    expect(JSON.stringify(body)).not.toContain('5000');

    // It is on the part's own view, which is the only place it is reported.
    const view = await complianceView(leafA.id);
    expect(view.substances.map((row) => row.substance.name)).toEqual(['ZZ-TRACER-LEAD']);
    expect(view.substances[0].ppm).toBe(5000);
  });

  it('says so when a part has no revisions to walk', async () => {
    const part = await prisma.part.create({
      data: { partNumber: 'NO-REVS-1', name: 'Never revised', createdById: engineer.id },
    });

    const body = await rollup(part.id);
    expect(body.revision).toBeNull();
    expect(body.partsExamined).toBe(1);
    expect(body.notes.join(' ')).toContain('no revisions');
    // The part itself is a childless contributor, so the answer is UNKNOWN rather than empty.
    expect(forRegulation(body, Regulation.ROHS).counts.unknown).toBe(1);
    expect(forRegulation(body, Regulation.ROHS).status).toBe(ComplianceStatus.UNKNOWN);
  });

  /*
   * A cycle cannot be written through the API, and a restore or a direct database write can
   * still produce one. The roll-up must stop and SAY it stopped: a truncated roll-up
   * presented as complete is the worst case this endpoint has.
   */
  it('stops on a cycle in the stored structure and reports the walk as truncated', async () => {
    const outer = await createPart({ createdById: engineer.id });
    const inner = await createPart({ createdById: engineer.id });
    await addBomLine({ parentRevisionId: outer.revisionId, childPartId: inner.id, quantity: 1 });
    await addBomLine({ parentRevisionId: inner.revisionId, childPartId: outer.id, quantity: 1 });

    const body = await rollup(outer.id);
    expect(body.partsExamined).toBe(2);
    expect(body.truncated).toBe(true);
    expect(body.notes.join(' ')).toContain('cycle');
    // Nothing was declared and nothing could be concluded: UNKNOWN, not COMPLIANT.
    expect(forRegulation(body, Regulation.ROHS).status).toBe(ComplianceStatus.UNKNOWN);
  });
});

// ---------------------------------------------------------------------------
// PN2 — the pin at the structure walk, and the by-part root that has none
// ---------------------------------------------------------------------------

/**
 * The two call sites in this file, from CONTRACTS.md's PN2:
 *
 *   - inside `walkStructure`, which has a BOM line in hand and passes its pin. Twelve of the
 *     fifteen sites in the product do this; the other eleven are covered by
 *     tests/pin-child-revision.test.ts and this is the twelfth.
 *   - the by-part root in the roll-up route, one of the three that deliberately resolve
 *     WITHOUT a pin, because the endpoint is addressed by PART: there is no single answer to
 *     "which revision is this part pinned to" across every assembly that uses it.
 *
 * Since a declaration belongs to a PART, the pin cannot change what a child says about
 * itself. What it changes is WHICH PARTS the walk reaches, and therefore which declarations
 * are in the answer — so each test below gives the newer child revision a structure the
 * older one does not have, exactly as the cost and explosion tests do.
 */
describe('PN2 at the compliance walk', () => {
  /** A released assembly, pinned, whose child later grows a NON_COMPLIANT grandchild. */
  async function pinnedParentWithLaterGrandchild(): Promise<{
    parent: Awaited<ReturnType<typeof createPart>>;
    child: Awaited<ReturnType<typeof createPart>>;
    grandchild: Awaited<ReturnType<typeof createPart>>;
    lineId: number;
    childRevB: { id: number; revision: string };
  }> {
    const grandchild = await createReleasedPart({ createdById: engineer.id });
    const child = await createReleasedPart({ createdById: engineer.id });
    const parent = await createPart({ createdById: engineer.id });
    const line = await addBomLine({
      parentRevisionId: parent.revisionId,
      childPartId: child.id,
      quantity: 2,
    });
    await declare(child.id, Regulation.ROHS, { status: ComplianceStatus.COMPLIANT });
    await declare(grandchild.id, Regulation.ROHS, { status: ComplianceStatus.NON_COMPLIANT });

    await release(parent.revisionId);

    // The child moves on, is released, and rev B contains the non-compliant grandchild.
    const childRevB = await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.RELEASED,
    });
    await addBomLine({ parentRevisionId: childRevB.id, childPartId: grandchild.id, quantity: 1 });

    return { parent, child, grandchild, lineId: line.id, childRevB };
  }

  /*
   * The whole point, at this call site: the compliance of a released assembly is the
   * compliance of what it was released with. A roll-up that followed the child forward would
   * report a conformity answer about an assembly nobody shipped — and it would be the answer
   * somebody signs a declaration of conformity against.
   */
  it('reports the structure the parent was released with, not the newer one', async () => {
    const grandchild = await createReleasedPart({ createdById: engineer.id });
    const child = await createReleasedPart({ createdById: engineer.id });
    const parent = await createPart({ createdById: engineer.id });
    const line = await addBomLine({
      parentRevisionId: parent.revisionId,
      childPartId: child.id,
      quantity: 2,
    });
    await declare(child.id, Regulation.ROHS, { status: ComplianceStatus.COMPLIANT });
    await declare(grandchild.id, Regulation.ROHS, { status: ComplianceStatus.NON_COMPLIANT });
    await release(parent.revisionId);

    // Read once before the child changes, so the comparison is against this same answer.
    const before = await rollup(parent.id);
    expect(before.partsExamined).toBe(2);
    expect(forRegulation(before, Regulation.ROHS).status).toBe(ComplianceStatus.COMPLIANT);

    const childRevB = await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.RELEASED,
    });
    await addBomLine({ parentRevisionId: childRevB.id, childPartId: grandchild.id, quantity: 1 });

    // The released assembly still says what it said. This is the assertion that matters.
    const after = await rollup(parent.id);
    expect(after.partsExamined).toBe(before.partsExamined);
    expect(forRegulation(after, Regulation.ROHS).status).toBe(ComplianceStatus.COMPLIANT);
    expect(forRegulation(after, Regulation.ROHS).nonCompliantParts).toEqual([]);
    expect(forRegulation(after, Regulation.ROHS).counts.nonCompliant).toBe(0);

    // The pin is what did it, and it names the revision the parent was released with.
    expect(
      (await prisma.bomLine.findUniqueOrThrow({ where: { id: line.id } })).childRevisionId
    ).toBe(child.revisionId);

    /*
     * The control, and the second call site: the child part's OWN roll-up is addressed by
     * part, resolves its root without a pin, and therefore follows the part forward to rev B
     * — where it does find the non-compliant grandchild. Without this the test above would
     * pass just as well against a walk that had quietly stopped descending.
     */
    const childRollup = await rollup(child.id);
    expect(childRollup.revision?.id).toBe(childRevB.id);
    expect(childRollup.revision?.revision).toBe('B');
    expect(childRollup.partsExamined).toBe(2);
    expect(forRegulation(childRollup, Regulation.ROHS).status).toBe(
      ComplianceStatus.NON_COMPLIANT
    );
    expect(
      forRegulation(childRollup, Regulation.ROHS).nonCompliantParts.map((part) => part.partNumber)
    ).toEqual([grandchild.partNumber]);
  });

  /*
   * A pin wins over the pinned revision having since been made OBSOLETE. Re-resolving it
   * would rewrite what the assembly contained; an obsolete child is a fact about the
   * assembly, not a reason to answer about a different one.
   */
  it('walks the pinned child revision even after it has been obsoleted', async () => {
    const { parent, child, grandchild } = await pinnedParentWithLaterGrandchild();
    await setLifecycle(child.revisionId, Lifecycle.OBSOLETE);

    const body = await rollup(parent.id);
    expect(body.partsExamined).toBe(2);
    const rohs = forRegulation(body, Regulation.ROHS);
    expect(rohs.status).toBe(ComplianceStatus.COMPLIANT);
    expect(rohs.nonCompliantParts).toEqual([]);
    expect(namedParts(body).map((part) => part.partNumber)).not.toContain(grandchild.partNumber);
  });

  /*
   * The other direction, and the reason the test above is not vacuous: a DRAFT parent has no
   * pins (rule PN1) and must follow its children, so an engineer can see the effect of a
   * child's change before committing to it. Here that means the new grandchild's
   * non-compliance DOES reach the draft.
   */
  it('lets an unreleased parent follow its children into the newer structure', async () => {
    const grandchild = await createReleasedPart({ createdById: engineer.id });
    const child = await createReleasedPart({ createdById: engineer.id });
    const parent = await createPart({ createdById: engineer.id });
    const line = await addBomLine({
      parentRevisionId: parent.revisionId,
      childPartId: child.id,
      quantity: 1,
    });
    await declare(child.id, Regulation.ROHS, { status: ComplianceStatus.COMPLIANT });
    await declare(grandchild.id, Regulation.ROHS, { status: ComplianceStatus.NON_COMPLIANT });

    const childRevB = await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.RELEASED,
    });
    await addBomLine({ parentRevisionId: childRevB.id, childPartId: grandchild.id, quantity: 1 });

    // Nothing is pinned, so the answer below comes from the rules and not from a stale pin.
    expect(
      (await prisma.bomLine.findUniqueOrThrow({ where: { id: line.id } })).childRevisionId
    ).toBeNull();

    const body = await rollup(parent.id);
    expect(body.partsExamined).toBe(3);
    const rohs = forRegulation(body, Regulation.ROHS);
    expect(rohs.status).toBe(ComplianceStatus.NON_COMPLIANT);
    expect(rohs.nonCompliantParts.map((part) => part.partNumber)).toEqual([
      grandchild.partNumber,
    ]);
  });

  /*
   * RULE PN4, which is deliberate rather than an oversight: a revision released before the
   * pin column existed has null pins on every line, so it keeps the pre-pinning behaviour and
   * its structure can still drift. `setLifecycle` writes RELEASED without going through a
   * release path, which is exactly the shape such a revision has in a real upgraded database.
   */
  it('lets a revision released without pins keep following its children (PN4)', async () => {
    const grandchild = await createReleasedPart({ createdById: engineer.id });
    const child = await createReleasedPart({ createdById: engineer.id });
    const parent = await createPart({ createdById: engineer.id });
    const line = await addBomLine({
      parentRevisionId: parent.revisionId,
      childPartId: child.id,
      quantity: 1,
    });
    await declare(child.id, Regulation.ROHS, { status: ComplianceStatus.COMPLIANT });
    await declare(grandchild.id, Regulation.ROHS, { status: ComplianceStatus.NON_COMPLIANT });

    // RELEASED, with no pins written — a pre-pinning release.
    await setLifecycle(parent.revisionId, Lifecycle.RELEASED);
    expect(
      (await prisma.bomLine.findUniqueOrThrow({ where: { id: line.id } })).childRevisionId
    ).toBeNull();

    const childRevB = await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.RELEASED,
    });
    await addBomLine({ parentRevisionId: childRevB.id, childPartId: grandchild.id, quantity: 1 });

    const body = await rollup(parent.id);
    expect(body.partsExamined).toBe(3);
    expect(forRegulation(body, Regulation.ROHS).status).toBe(ComplianceStatus.NON_COMPLIANT);
  });

  /*
   * The by-part root, on its own: latest RELEASED and in force, else latest — the rule the
   * BOM tab shows, and the one rule PN2 names this site as deliberately following.
   */
  it('resolves the root by part, taking the latest released and in-force revision', async () => {
    const part = await createReleasedPart({ createdById: engineer.id });

    // A later IN_WORK revision is not what the roll-up answers about.
    const draft = await addRevision({
      partId: part.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.IN_WORK,
    });
    expect((await rollup(part.id)).revision?.id).toBe(part.revisionId);

    // Released, and in force immediately: now it is.
    await setLifecycle(draft.id, Lifecycle.RELEASED);
    expect((await rollup(part.id)).revision?.id).toBe(draft.id);

    /*
     * Phase-in (rule RM2) at this site: a release that takes effect later does not displace
     * the revision in force. The shop floor keeps building the previous one, so that is the
     * one a conformity question is answered about.
     */
    const future = await addRevision({
      partId: part.id,
      createdById: engineer.id,
      revision: 'C',
      lifecycle: Lifecycle.RELEASED,
    });
    await prisma.partRevision.update({
      where: { id: future.id },
      data: { effectiveFrom: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) },
    });
    const body = await rollup(part.id);
    expect(body.revision?.id).toBe(draft.id);
    expect(body.revision?.revision).toBe('B');
  });
});

// ---------------------------------------------------------------------------
// X4 — item-level access: redact, never omit
// ---------------------------------------------------------------------------

/**
 * Rule X4 asks a traversal to keep the row and drop the identity, and rule X3 asks for 404
 * rather than 403 so an error cannot confirm that an item exists.
 *
 * ONE NOTE ON THE SHAPE, since the contract and the code are not written in the same terms.
 * X4 describes a redacted NODE — `{ redacted: true, id: null, partNumber: 'Restricted', … }`
 * keeping find number and quantity — because it is written for the BOM traversals, which
 * return a row per line. `ComplianceRollup` has no per-part structure at all: its surface is
 * `partsExamined`, `redactedCount` and the per-regulation `counts.redacted`, which is what
 * "the caller learns that something is there and how much of it, but nothing about what it
 * is" amounts to here. The route builds its hidden walk node with the part's REAL id and no
 * `redacted` flag, which diverges from X4's shape in memory, and today no response path
 * serializes one: every named list skips hidden contributors. The assertions below therefore
 * pin the observable contract — a restricted part is counted, is never named, and its id
 * never appears in a part reference — so that a later change which starts returning those
 * nodes fails here rather than shipping the id.
 */
const SECRET_PN = 'XCMSECRET-PN-991';
const SECRET_NAME = 'XCMSECRET-NAME-991';
const SECRET_DOC_NUMBER = 'XCMSECRET-DOC-991';
const SECRET_DOC_TITLE = 'XCMSECRET-DOCTITLE-991';

/** A restricted part, granted to the insider alone, with a revision and optional children. */
async function createRestrictedPart(options: {
  insider: Client;
  partNumber?: string;
  name?: string;
}): Promise<{ id: number; partNumber: string; name: string; revisionId: number }> {
  const part = await prisma.part.create({
    data: {
      partNumber: options.partNumber ?? SECRET_PN,
      name: options.name ?? SECRET_NAME,
      createdById: options.insider.id,
      revisions: {
        create: {
          revision: 'A',
          lifecycle: Lifecycle.RELEASED,
          releasedAt: new Date(),
          createdById: options.insider.id,
        },
      },
    },
    include: { revisions: true },
  });
  // The first grant closes the item (rule X1). WRITE, so the insider can also declare.
  await prisma.partAcl.create({
    data: {
      partId: part.id,
      userId: options.insider.id,
      permission: AclPermission.WRITE,
      grantedById: options.insider.id,
    },
  });
  return {
    id: part.id,
    partNumber: part.partNumber,
    name: part.name,
    revisionId: part.revisions[0].id,
  };
}

describe('item-level access in the roll-up (rule X4)', () => {
  it('counts a restricted child, never names it, and says the reading is incomplete', async () => {
    const outsider = await createAndLogin({ role: Role.ENGINEER });
    const restricted = await createRestrictedPart({ insider: engineer });
    // The restricted part has a structure of its own, which must not be read either.
    const hiddenGrandchild = await createReleasedPart({ createdById: engineer.id });
    await addBomLine({
      parentRevisionId: restricted.revisionId,
      childPartId: hiddenGrandchild.id,
      quantity: 1,
    });
    const top = await createPart({ createdById: engineer.id });
    await addBomLine({ parentRevisionId: top.revisionId, childPartId: restricted.id, quantity: 2 });

    await declare(restricted.id, Regulation.ROHS, { status: ComplianceStatus.NON_COMPLIANT });

    // The insider sees the whole thing, which is what makes the outsider's answer meaningful.
    const insiderBody = await rollup(top.id);
    expect(insiderBody.partsExamined).toBe(3);
    expect(insiderBody.redactedCount).toBe(0);
    const insiderRohs = forRegulation(insiderBody, Regulation.ROHS);
    expect(insiderRohs.status).toBe(ComplianceStatus.NON_COMPLIANT);
    expect(insiderRohs.nonCompliantParts.map((part) => part.partNumber)).toEqual([SECRET_PN]);

    const body = await rollup(top.id, outsider);
    // The row is kept: something is there, and it was not read past.
    expect(body.partsExamined).toBe(2);
    expect(body.redactedCount).toBe(1);
    expect(body.truncated).toBe(true);
    expect(body.notes.join(' ')).toContain('restricted');

    const rohs = forRegulation(body, Regulation.ROHS);
    /*
     * A hidden part is always a contributor and is never covered, and its own declaration is
     * not loaded for this caller — so the answer is UNKNOWN rather than the NON_COMPLIANT the
     * insider sees. Fail-closed is the only safe direction: the alternative is an assembly
     * whose unreadable child is the non-compliant one reading clean.
     */
    expect(rohs.status).toBe(ComplianceStatus.UNKNOWN);
    expect(rohs.counts.unknown).toBe(1);
    expect(rohs.counts.redacted).toBe(1);
    expect(rohs.counts.nonCompliant).toBe(0);
    // The identity is gone: counted, not named. This is the asymmetry `counts.redacted`
    // exists to explain on screen.
    expect(rohs.unknownParts).toEqual([]);

    // Nothing identifying it anywhere in the response — not its number, name or id.
    const text = JSON.stringify(body);
    expect(text).not.toContain(SECRET_PN);
    expect(text).not.toContain(SECRET_NAME);
    expect(text).not.toContain(hiddenGrandchild.partNumber);
    expect(namedParts(body).map((part) => part.id)).not.toContain(restricted.id);
  });

  /*
   * The security-relevant case, and the one the roll-up's own comment singles out: if an
   * ancestor's COMPLIANT declaration could cover a hidden child, an assembly whose
   * unreadable child is the non-compliant one would read clean.
   */
  it('never lets an ancestor’s declaration answer for a restricted child', async () => {
    const outsider = await createAndLogin({ role: Role.ENGINEER });
    const restricted = await createRestrictedPart({ insider: engineer });
    const sub = await createPart({ createdById: engineer.id });
    const top = await createPart({ createdById: engineer.id });
    await addBomLine({ parentRevisionId: sub.revisionId, childPartId: restricted.id, quantity: 1 });
    await addBomLine({ parentRevisionId: top.revisionId, childPartId: sub.id, quantity: 1 });
    await declare(sub.id, Regulation.ROHS, { status: ComplianceStatus.COMPLIANT });

    // For the insider the declaration covers the child, and the assembly is COMPLIANT.
    const insiderRohs = forRegulation(await rollup(top.id), Regulation.ROHS);
    expect(insiderRohs.status).toBe(ComplianceStatus.COMPLIANT);
    expect(insiderRohs.counts.unknown).toBe(0);

    // For the outsider the same declaration cannot answer for a part it may not see.
    const body = await rollup(top.id, outsider);
    const rohs = forRegulation(body, Regulation.ROHS);
    expect(rohs.status).toBe(ComplianceStatus.UNKNOWN);
    expect(rohs.counts.compliant).toBe(1);
    expect(rohs.counts.unknown).toBe(1);
    expect(rohs.counts.redacted).toBe(1);
    expect(body.redactedCount).toBe(1);
    expect(JSON.stringify(body)).not.toContain(SECRET_PN);
  });

  it('answers 404, never 403, for a restricted part on every compliance route', async () => {
    const outsider = await createAndLogin({ role: Role.ENGINEER });
    const restricted = await createRestrictedPart({ insider: engineer });
    const substance = await createSubstance();

    for (const res of [
      await outsider.get(`/api/parts/${restricted.id}/compliance`),
      await outsider.get(`/api/parts/${restricted.id}/compliance-rollup`),
      await outsider.put(`/api/parts/${restricted.id}/compliance/ROHS`, {
        status: ComplianceStatus.COMPLIANT,
      }),
      await outsider.post(`/api/parts/${restricted.id}/substances`, {
        substanceId: substance.id,
      }),
    ]) {
      expect(res.status, JSON.stringify(res.body)).toBe(404);
      expect(JSON.stringify(res.body)).not.toContain(SECRET_PN);
    }
    // Nothing was written by the refused calls.
    expect(await prisma.partCompliance.count()).toBe(0);
    expect(await prisma.partSubstance.count()).toBe(0);

    // The insider, whose grant carries WRITE and therefore READ (rule X1), reaches all four.
    expect((await engineer.get(`/api/parts/${restricted.id}/compliance`)).status).toBe(200);
    expect((await engineer.get(`/api/parts/${restricted.id}/compliance-rollup`)).status).toBe(200);
  });

  /*
   * Access is resolved before the body and the enums (rule X3), and the ORDER is the whole
   * protection: a 400 about a malformed status, raised ahead of the access check, already
   * tells the caller the part exists.
   */
  it('answers 404 rather than 400 when the body is malformed and the part restricted', async () => {
    const outsider = await createAndLogin({ role: Role.ENGINEER });
    const restricted = await createRestrictedPart({ insider: engineer });

    const badStatus = await outsider.put(`/api/parts/${restricted.id}/compliance/ROHS`, {
      status: 'PROBABLY_FINE',
    });
    expect(badStatus.status, JSON.stringify(badStatus.body)).toBe(404);
    const badRegulation = await outsider.put(`/api/parts/${restricted.id}/compliance/EU_VIBES`, {
      status: ComplianceStatus.COMPLIANT,
    });
    expect(badRegulation.status, JSON.stringify(badRegulation.body)).toBe(404);

    /*
     * The same two bodies against a part this caller CAN write are 400s — so the 404s above
     * are the access check answering first, not the validation being lax.
     */
    const open = await createPart({ createdById: outsider.id });
    const openBadStatus = await outsider.put(`/api/parts/${open.id}/compliance/ROHS`, {
      status: 'PROBABLY_FINE',
    });
    expect(openBadStatus.status, JSON.stringify(openBadStatus.body)).toBe(400);
    const openBadRegulation = await outsider.put(`/api/parts/${open.id}/compliance/EU_VIBES`, {
      status: ComplianceStatus.COMPLIANT,
    });
    expect(openBadRegulation.status, JSON.stringify(openBadRegulation.body)).toBe(400);
  });

  /*
   * The evidence document is a DOCUMENT with its own ACL, and it is not necessarily as
   * visible as the part pointing at it. Omitting the field would tell a caller their
   * declaration has no evidence behind it when it has.
   */
  it('redacts an evidence document the caller may not read, and refuses to attach one', async () => {
    const outsider = await createAndLogin({ role: Role.ENGINEER });
    const part = await createPart({ createdById: engineer.id });
    const document = await prisma.document.create({
      data: {
        docNumber: SECRET_DOC_NUMBER,
        title: SECRET_DOC_TITLE,
        createdById: engineer.id,
      },
    });
    await prisma.documentAcl.create({
      data: { documentId: document.id, userId: engineer.id, grantedById: engineer.id },
    });

    await declare(part.id, Regulation.ROHS, {
      status: ComplianceStatus.COMPLIANT,
      evidenceDocumentId: document.id,
    });

    const insiderRow = (await complianceView(part.id)).compliances.find(
      (row) => row.regulation === Regulation.ROHS
    );
    expect(insiderRow?.evidenceDocument?.id).toBe(document.id);
    expect(insiderRow?.evidenceDocument?.docNumber).toBe(SECRET_DOC_NUMBER);
    expect(insiderRow?.evidenceDocument?.redacted).toBeUndefined();

    const outsiderView = await complianceView(part.id, outsider);
    const outsiderRow = outsiderView.compliances.find(
      (row) => row.regulation === Regulation.ROHS
    );
    // The row stays and says there IS evidence; `id` is null exactly where `redacted` is set,
    // so a client renders a label and never a link.
    expect(outsiderRow?.evidenceDocument).toEqual({
      id: null,
      docNumber: 'Restricted',
      title: 'Restricted',
      redacted: true,
    });
    expect(JSON.stringify(outsiderView)).not.toContain(SECRET_DOC_NUMBER);
    expect(JSON.stringify(outsiderView)).not.toContain(SECRET_DOC_TITLE);

    /*
     * And the write side of the same leak: attaching a document the caller may not read would
     * let them read its number and title straight back out of the part's compliance view.
     */
    const attached = await outsider.put(`/api/parts/${part.id}/compliance/REACH_SVHC`, {
      status: ComplianceStatus.COMPLIANT,
      evidenceDocumentId: document.id,
    });
    expect(attached.status, JSON.stringify(attached.body)).toBe(404);
    expect(attached.body.error).toBe('Document not found');
    expect(
      await prisma.partCompliance.count({
        where: { partId: part.id, regulation: Regulation.REACH_SVHC },
      })
    ).toBe(0);
  });
});
