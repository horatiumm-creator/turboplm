/**
 * The release record — rule RM5.
 *
 * What the record answers is "what was this revision when it was released", and the only
 * property that makes it worth having is that THE ANSWER MUST NOT CHANGE. Everything a
 * released revision is made of keeps moving afterwards — children get revised, documents get
 * a new version, requirements are added — so a record assembled from today's reads answers
 * "what would this be if it were released today", which is not the question an auditor or a
 * returns investigation is asking.
 *
 * Two cases carry the feature, and this file is written around them:
 *
 *  1. THE BOM COMES FROM THE PINS. `stays on the child revision pinned at release` releases a
 *     parent against child rev A, then releases rev B of that child, and requires the record
 *     to still say A. Today's resolution says B — the test asserts both, so a record that
 *     silently re-resolved would fail on the difference rather than pass on a 200.
 *  2. IT REFUSES AFTER A RECALL. The release it described was withdrawn, so there is
 *     deliberately nothing to show; continuing to serve it would leave a printable record of a
 *     release the system no longer claims. A recall touches the lifecycle and nothing this
 *     route reads directly, which is exactly why it is the case most likely to come back.
 *
 * `unpinnedLineCount` gets two tests rather than one, because a record with no rows means
 * either "released before pinning existed" or "the assembly was empty", both print as an empty
 * table, and a reader who cannot tell them apart reads the second as the first.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { AclPermission, EcnStatus, Lifecycle, Role } from '@prisma/client';
import { resolveDisplayRevision } from '../src/lib/plm';
import { Client, DEFAULT_PASSWORD, createAndLogin, createUser } from './helpers/api';
import { prisma } from './helpers/db';
import {
  addBomLine,
  addRevision,
  createDocumentVersion,
  createPart,
  createReleasedPart,
} from './helpers/factories';

let engineer: Client;

beforeEach(async () => {
  engineer = await createAndLogin({ role: Role.ENGINEER, name: 'Eve Engineer' });
});

function part(options: Partial<Parameters<typeof createPart>[0]> = {}) {
  return createPart({ createdById: engineer.id, ...options });
}

/**
 * The real release path: IN_WORK -> submit -> IN_REVIEW -> approve -> RELEASED.
 *
 * Deliberately not the factory's pre-released revision, which carries `releasedAt` and
 * nothing else — no releaser and no pins. A record built on one of those would assert
 * nothing about the two fields this rule exists to print.
 */
async function release(
  revisionId: number,
  body: Record<string, unknown> = {},
  as: Client = engineer
) {
  const submitted = await as.post(`/api/revisions/${revisionId}/transition`, { action: 'submit' });
  expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
  const approved = await as.post(`/api/revisions/${revisionId}/transition`, {
    action: 'approve',
    ...body,
  });
  expect(approved.status, JSON.stringify(approved.body)).toBe(200);
  return approved;
}

function record(revisionId: number, as: Client = engineer) {
  return as.get(`/api/revisions/${revisionId}/release-record`);
}

function csv(revisionId: number, as: Client = engineer) {
  return as.get(`/api/revisions/${revisionId}/release-record.csv`);
}

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
async function recordOf(revisionId: number, as: Client = engineer): Promise<any> {
  const res = await record(revisionId, as);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

/**
 * A part closed to everyone but one named user. The FIRST grant is what restricts an item
 * (rule X1), so no second grant is needed to lock `engineer` out.
 */
async function restrictTo(partId: number, owner: Client) {
  await prisma.partAcl.create({
    data: {
      partId,
      userId: owner.id,
      permission: AclPermission.WRITE,
      grantedById: owner.id,
    },
  });
}

/** What `resolveDisplayRevision` would answer for this part TODAY — the moving answer. */
async function resolvedToday(partId: number): Promise<string | null> {
  const revisions = await prisma.partRevision.findMany({
    where: { partId },
    select: { id: true, revision: true, lifecycle: true, effectiveFrom: true },
  });
  return resolveDisplayRevision(revisions)?.revision ?? null;
}

// ---------------------------------------------------------------------------
// CSV reading — RFC 4180 enough for the cells this export produces
// ---------------------------------------------------------------------------

function parseCsvRow(line: string): string[] {
  const fields: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      fields.push(field);
      field = '';
    } else {
      field += ch;
    }
  }
  fields.push(field);
  return fields;
}

/** Header row plus the data rows, as objects keyed by column name. */
function parseCsv(text: string): { header: string[]; rows: Record<string, string>[] } {
  const lines = text.split('\r\n').filter((line) => line.length > 0);
  const header = parseCsvRow(lines[0]);
  const rows = lines
    .slice(1)
    .map(parseCsvRow)
    // The trailing caveat rows are single-cell notices, not structure (see the CSV handler).
    .filter((fields) => fields.length === header.length)
    .map((fields) => Object.fromEntries(header.map((name, i) => [name, fields[i]])));
  return { header, rows };
}

// ---------------------------------------------------------------------------
// Refused unless the revision is RELEASED
// ---------------------------------------------------------------------------

describe('a record exists only for a release that happened', () => {
  /*
   * A draft has no release to describe. The refusal names the lifecycle it FOUND (rule X3)
   * rather than saying "not released": the two states below are reached by different mistakes
   * — nobody submitted it, versus nobody approved it — and the reader has to know which.
   */
  it('409s an IN_WORK revision and an IN_REVIEW one, quoting the lifecycle it found', async () => {
    const draft = await part({ partNumber: 'RR-DRAFT' });

    const inWork = await record(draft.revisionId);
    expect(inWork.status).toBe(409);
    expect(inWork.body.error).toBe(
      'No release record for RR-DRAFT rev A: it is IN_WORK, and only a RELEASED revision has one'
    );

    // The download refuses identically. A CSV that served what the screen refused would be a
    // printable record of a release that never happened.
    const inWorkCsv = await csv(draft.revisionId);
    expect(inWorkCsv.status).toBe(409);
    expect(inWorkCsv.body.error).toBe(inWork.body.error);

    const submitted = await engineer.post(`/api/revisions/${draft.revisionId}/transition`, {
      action: 'submit',
    });
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);

    const inReview = await record(draft.revisionId);
    expect(inReview.status).toBe(409);
    expect(inReview.body.error).toBe(
      'No release record for RR-DRAFT rev A: it is IN_REVIEW, and only a RELEASED revision has one'
    );
  });

  /*
   * THE REGRESSION CASE. A recall moves the lifecycle and clears the release metadata; it does
   * not delete anything this route reads, so an implementation that checked "is there
   * something to print" instead of "is it RELEASED" would keep serving the withdrawn release —
   * a printable record of a release the system no longer claims, which is exactly what RM4
   * withdrew. The record is fetched successfully FIRST, so the 409 afterwards is a change
   * rather than a revision that never had a record at all.
   */
  it('goes back to refusing after a recall', async () => {
    const p = await part({ partNumber: 'RR-RECALL' });
    await release(p.revisionId);

    const before = await recordOf(p.revisionId);
    expect(before.revision.lifecycle).toBe(Lifecycle.RELEASED);
    expect(before.releasedBy.id).toBe(engineer.id);

    const recalled = await engineer.post(`/api/revisions/${p.revisionId}/transition`, {
      action: 'recall',
      reason: 'Approved against the wrong drawing',
    });
    expect(recalled.status, JSON.stringify(recalled.body)).toBe(200);

    const after = await record(p.revisionId);
    expect(after.status).toBe(409);
    expect(after.body.error).toBe(
      'No release record for RR-RECALL rev A: it is IN_WORK, and only a RELEASED revision has one'
    );

    const afterCsv = await csv(p.revisionId);
    expect(afterCsv.status).toBe(409);
    expect(afterCsv.body.error).toBe(after.body.error);
  });
});

// ---------------------------------------------------------------------------
// Who, when, and from when
// ---------------------------------------------------------------------------

describe('the facts of the release itself', () => {
  /*
   * The releaser, the author and the approver are three different people in any real
   * workflow, and RM1 exists because the record could previously name none of them without a
   * trip to the audit log. The part is raised by one user and released by another so the two
   * fields are asserted to DISAGREE: a record that printed the author as the releaser would
   * pass a test where both were the same person.
   */
  it('names the releaser and the author separately, and carries releasedAt and effectiveFrom', async () => {
    const author = await createUser({ role: Role.ENGINEER, name: 'Al Author' });
    const p = await createPart({ createdById: author.id, partNumber: 'RR-WHO' });

    const phaseIn = '2027-03-01T00:00:00.000Z';
    await release(p.revisionId, { effectiveFrom: phaseIn });

    const body = await recordOf(p.revisionId);
    expect(body.part).toEqual({
      id: p.id,
      partNumber: 'RR-WHO',
      name: p.name,
      uom: 'ea',
    });
    expect(body.releasedBy).toEqual({
      id: engineer.id,
      name: 'Eve Engineer',
      email: engineer.user.email,
    });
    expect(body.createdBy).toEqual({
      id: author.id,
      name: 'Al Author',
      email: author.email,
    });
    // The point of recording both: they are allowed to differ, and here they do.
    expect(body.releasedBy.id).not.toBe(body.createdBy.id);

    expect(body.revision.revision).toBe('A');
    expect(body.revision.lifecycle).toBe(Lifecycle.RELEASED);
    expect(body.revision.releasedAt).not.toBeNull();
    expect(Number.isNaN(Date.parse(body.revision.releasedAt))).toBe(false);
    // The cut-in date is the release's own, not the moment it was pressed: a record that
    // printed releasedAt for both would say this revision is in force today, and it is not.
    expect(body.revision.effectiveFrom).toBe(phaseIn);
    expect(body.revision.effectiveFrom).not.toBe(body.revision.releasedAt);

    // Nothing was left unstated, so there is nothing to caveat.
    expect(body.notes).toEqual([]);
  });

  /*
   * A revision released before `releasedById` existed genuinely has no answer, and the record
   * prints the absence rather than inventing one from the audit trail (RM1). The factory's
   * pre-released revision is exactly that row: `releasedAt` set, no releaser.
   */
  it('prints the absence of a releaser on a revision released before the column existed', async () => {
    const legacy = await createReleasedPart({ createdById: engineer.id, partNumber: 'RR-LEGACY' });

    const body = await recordOf(legacy.revisionId);
    expect(body.releasedBy).toBeNull();
    expect(body.revision.releasedAt).not.toBeNull();
    expect(body.notes.some((note: string) => note.includes('before the releaser was recorded'))).toBe(
      true
    );
  });
});

// ---------------------------------------------------------------------------
// THE CENTRAL ASSERTION — the BOM is the as-released structure
// ---------------------------------------------------------------------------

describe('the BOM is what was released, not what resolves today', () => {
  /*
   * THE WHOLE FEATURE, IN ONE TEST.
   *
   * The parent is released against rev A of its child, which pins the line. The child is then
   * revised and rev B released — so "which revision of the child does this part mean today"
   * now answers B, and that is asserted here rather than assumed, because without it this
   * test would pass against a record that re-resolves and a child that never moved.
   *
   * The record must still say A. Releasing rev C of a child in June may not change what an
   * assembly released in March says it contained, and a document headed "release record" is
   * the last place that defect may reappear.
   */
  it('stays on the child revision pinned at release after the child is revised and released', async () => {
    const child = await createReleasedPart({ createdById: engineer.id, partNumber: 'RR-CHILD' });
    const parent = await part({ partNumber: 'RR-PARENT' });
    await addBomLine({
      parentRevisionId: parent.revisionId,
      childPartId: child.id,
      quantity: 3,
      refDesignators: 'R1',
    });

    await release(parent.revisionId);

    const atRelease = await recordOf(parent.revisionId);
    expect(atRelease.bom).toHaveLength(1);
    expect(atRelease.bom[0].pinnedRevision).toBe('A');

    // The child moves on, and is released. The live answer for this child is now B.
    const revB = await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.RELEASED,
    });
    expect(revB.revision).toBe('B');
    expect(await resolvedToday(child.id)).toBe('B');

    const afterChildRelease = await recordOf(parent.revisionId);
    // The assertion the whole feature is for: the pin, spelled out, not merely "unchanged".
    expect(afterChildRelease.bom[0].pinnedRevision).toBe('A');
    expect(afterChildRelease.bom[0].unpinned).toBe(false);
    expect(afterChildRelease.bom[0].child).toEqual({
      id: child.id,
      partNumber: 'RR-CHILD',
      name: child.name,
    });
    expect(afterChildRelease.bom[0].quantity).toBe(3);
    expect(afterChildRelease.bom[0].refDesignators).toBe('R1');
    expect(afterChildRelease.unpinnedLineCount).toBe(0);
    // Byte-for-byte the same structure before and after the child's release.
    expect(afterChildRelease.bom).toEqual(atRelease.bom);
  });
});

// ---------------------------------------------------------------------------
// unpinnedLineCount — "never recorded" is not "nothing in it"
// ---------------------------------------------------------------------------

describe('unpinnedLineCount separates a structure never recorded from an empty one', () => {
  /*
   * The pre-pinning state, reproduced by clearing the pins directly: a revision released
   * before `childRevisionId` existed has lines with no pin at all. Falling back to the child's
   * latest revision here would print a confident record of a structure nobody released, so the
   * lines are flagged and counted instead — and the count is what a reader has to tell this
   * case apart from the empty one below.
   */
  it('counts the lines that carry no pin, and still lists them', async () => {
    const first = await createReleasedPart({ createdById: engineer.id, partNumber: 'RR-UP-1' });
    const second = await createReleasedPart({ createdById: engineer.id, partNumber: 'RR-UP-2' });
    const parent = await part({ partNumber: 'RR-UNPINNED' });
    await addBomLine({ parentRevisionId: parent.revisionId, childPartId: first.id, quantity: 1 });
    await addBomLine({ parentRevisionId: parent.revisionId, childPartId: second.id, quantity: 2 });

    await release(parent.revisionId);
    const pinned = await recordOf(parent.revisionId);
    expect(pinned.unpinnedLineCount).toBe(0);

    // Back to how a revision released before pinning existed looks.
    await prisma.bomLine.updateMany({
      where: { parentRevisionId: parent.revisionId },
      data: { childRevisionId: null },
    });

    const body = await recordOf(parent.revisionId);
    expect(body.unpinnedLineCount).toBe(2);
    // The rows are still there — only the revision of each child is unknown.
    expect(body.bom).toHaveLength(2);
    expect(body.bom.map((line: { child: { partNumber: string } }) => line.child.partNumber)).toEqual([
      'RR-UP-1',
      'RR-UP-2',
    ]);
    for (const line of body.bom) {
      expect(line.unpinned).toBe(true);
      expect(line.pinnedRevision).toBeNull();
    }
    expect(
      body.notes.some((note: string) =>
        note.includes('2 of 2 BOM lines carry no pinned child revision')
      )
    ).toBe(true);

    // The caveat ships WITH the rows in the download too: an empty Pinned Revision cell is the
    // one thing a reader will quietly fill in from the live BOM, and a quote built that way
    // prices a structure nobody released.
    const download = await csv(parent.revisionId);
    expect(download.status).toBe(200);
    expect(download.text).toContain('2 of 2 BOM lines carry no pinned child revision');
  });

  /*
   * The other meaning of an empty table, and the one a reader must not mistake for the first:
   * the assembly genuinely had nothing in it. Zero rows AND zero unpinned is the only
   * combination that says "this is the structure that was released".
   */
  it('reports a genuinely empty BOM as empty, with nothing unpinned', async () => {
    const p = await part({ partNumber: 'RR-EMPTY' });
    await release(p.revisionId);

    const body = await recordOf(p.revisionId);
    expect(body.bom).toEqual([]);
    expect(body.unpinnedLineCount).toBe(0);
    // And nothing to caveat: the record is complete, which is the claim the unpinned case
    // above is not entitled to make.
    expect(body.notes).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Signatures and documents
// ---------------------------------------------------------------------------

describe('the evidence attached to the release', () => {
  /*
   * The signature records and the controlled documents are what make the record a record
   * rather than a summary: each signature captured the meaning, the printed name, the method
   * and the moment standalone (S2), so the record prints what was signed without re-deriving
   * it from today's requirements.
   */
  it('carries the executed signature and the documents linked to the revision', async () => {
    const admin = await createAndLogin({ role: Role.ADMIN, name: 'Ada Admin' });
    const requirement = await admin.post('/api/signature-requirements', {
      entityType: 'REVISION',
      meaning: 'APPROVED',
      seq: 1,
      role: Role.ENGINEER,
    });
    expect(requirement.status, JSON.stringify(requirement.body)).toBe(201);

    const p = await part({ partNumber: 'RR-SIGNED' });
    const doc = await createDocumentVersion({
      createdById: engineer.id,
      partRevisionId: p.revisionId,
    });

    const signed = await engineer.post(`/api/revisions/${p.revisionId}/signatures`, {
      meaning: 'APPROVED',
      password: DEFAULT_PASSWORD,
      comment: 'Checked against the layout drawing',
    });
    expect(signed.status, JSON.stringify(signed.body)).toBe(201);

    await release(p.revisionId);
    const body = await recordOf(p.revisionId);

    expect(body.signatures.complete).toBe(true);
    expect(body.signatures.outstanding).toEqual([]);
    expect(body.signatures.executed).toHaveLength(1);
    expect(body.signatures.executed[0]).toMatchObject({
      meaning: 'APPROVED',
      // The printed name as it was at signing (S2), not a join onto the user row today.
      signedName: 'Eve Engineer',
      signedRole: Role.ENGINEER,
      status: 'VALID',
      comment: 'Checked against the layout drawing',
    });
    expect(Number.isNaN(Date.parse(body.signatures.executed[0].signedAt))).toBe(false);

    expect(body.documents).toEqual([
      {
        id: doc.documentId,
        docNumber: expect.stringMatching(/^DOC-/),
        title: expect.any(String),
        category: 'OTHER',
      },
    ]);
    expect(body.restrictedDocumentCount).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// The change order, or the absence of one
// ---------------------------------------------------------------------------

describe('the change order the release went through', () => {
  /*
   * Whether a release went through a change order is part of the record, so the two cases must
   * be distinguishable: a null that also covered "released through an ECN somebody cannot
   * read" would make the record say "released directly" about a release that was anything but.
   */
  it('is null when the revision was released directly', async () => {
    const p = await part({ partNumber: 'RR-DIRECT' });
    await release(p.revisionId);

    const body = await recordOf(p.revisionId);
    expect(body.ecn).toBeNull();
  });

  it('names the ECN when the release came through one', async () => {
    const p = await part({ partNumber: 'RR-VIA-ECN' });
    const ecn = await engineer.post('/api/ecns', { title: 'Tolerance correction' });
    expect(ecn.status, JSON.stringify(ecn.body)).toBe(201);
    const item = await engineer.post(`/api/ecns/${ecn.body.id}/items`, { partId: p.id });
    expect(item.status, JSON.stringify(item.body)).toBe(201);
    const started = await engineer.post(`/api/ecn-items/${item.body.id}/revision`);
    expect([200, 201]).toContain(started.status);
    const revisionId = started.body.toRevision.id as number;

    await engineer.post(`/api/ecns/${ecn.body.id}/transition`, { action: 'submit' });
    await engineer.post(`/api/ecns/${ecn.body.id}/transition`, { action: 'approve' });
    const released = await engineer.post(`/api/ecns/${ecn.body.id}/transition`, {
      action: 'release',
    });
    expect(released.status, JSON.stringify(released.body)).toBe(200);
    expect(released.body.status).toBe(EcnStatus.RELEASED);

    const body = await recordOf(revisionId);
    expect(body.ecn).toEqual({ id: ecn.body.id, ecnNumber: ecn.body.ecnNumber });
  });
});

// ---------------------------------------------------------------------------
// The CSV download
// ---------------------------------------------------------------------------

describe('the CSV download', () => {
  /*
   * The CSV is the copy people paste into a quote, so it has to be the same assembly as the
   * record on screen — a record that disagrees with its own download is worse than no
   * download, because the two are read by different people and nobody finds out until the
   * parts arrive. The pinned revision strings are compared cell by cell for that reason.
   */
  it('agrees with the JSON record, cell for cell, and names a file a browser can save', async () => {
    const child = await createReleasedPart({ createdById: engineer.id, partNumber: 'RR-CSV-C' });
    const other = await createReleasedPart({ createdById: engineer.id, partNumber: 'RR-CSV-D' });
    const parent = await part({ partNumber: 'RR-CSV' });
    const line = await addBomLine({
      parentRevisionId: parent.revisionId,
      childPartId: child.id,
      quantity: 2,
      // A comma inside a cell: the quoting has to survive the round trip, or the columns
      // after it shift and the quote is priced off the wrong row.
      refDesignators: 'R1,R2',
    });
    await addBomLine({ parentRevisionId: parent.revisionId, childPartId: other.id, quantity: 1 });
    await prisma.bomLine.update({
      where: { id: line.id },
      data: { notes: 'Torque to 4 Nm' },
    });

    await release(parent.revisionId);

    // The child is revised and released AFTER the parent, so a download that re-resolved
    // would say B here while the JSON said A — the disagreement this test exists to catch.
    await addRevision({
      partId: child.id,
      createdById: engineer.id,
      revision: 'B',
      lifecycle: Lifecycle.RELEASED,
    });
    expect(await resolvedToday(child.id)).toBe('B');

    const body = await recordOf(parent.revisionId);
    const download = await csv(parent.revisionId);
    expect(download.status, download.text).toBe(200);
    expect(download.headers['content-type']).toContain('text/csv');
    expect(download.headers['content-disposition']).toBe(
      'attachment; filename="RR-CSV_revA_release-record.csv"'
    );

    const { header, rows } = parseCsv(download.text);
    expect(header).toEqual([
      'Find Number',
      'Part Number',
      'Name',
      'Pinned Revision',
      'Quantity',
      'UoM',
      'Ref Designators',
      'Notes',
    ]);

    // The pinned revision strings, stated outright: the download is the as-released
    // structure or it is nothing.
    expect(rows.map((row) => row['Pinned Revision'])).toEqual(['A', 'A']);

    // And the same rows, in the same order, as the record on screen.
    expect(
      rows.map((row) => ({
        findNumber: Number(row['Find Number']),
        partNumber: row['Part Number'],
        name: row.Name,
        pinnedRevision: row['Pinned Revision'],
        quantity: Number(row.Quantity),
        uom: row.UoM,
        refDesignators: row['Ref Designators'],
        notes: row.Notes,
      }))
    ).toEqual(
      body.bom.map(
        (bomLine: {
          findNumber: number;
          child: { partNumber: string; name: string };
          pinnedRevision: string | null;
          quantity: number;
          uom: string;
          refDesignators: string | null;
          notes: string | null;
        }) => ({
          findNumber: bomLine.findNumber,
          partNumber: bomLine.child.partNumber,
          name: bomLine.child.name,
          pinnedRevision: bomLine.pinnedRevision ?? '',
          quantity: bomLine.quantity,
          uom: bomLine.uom,
          refDesignators: bomLine.refDesignators ?? '',
          notes: bomLine.notes ?? '',
        })
      )
    );
  });
});

// ---------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------

describe('access', () => {
  /*
   * A printable export is not a side channel around item-level access: the record is exactly
   * as readable as the part, and a revision whose part is restricted answers like a revision
   * id that does not exist (rules X2–X3). A distinguishable answer would turn the endpoint
   * into an existence oracle for the parts somebody is not allowed to see.
   */
  it('404s a revision the caller cannot read, and says nothing about it', async () => {
    const owner = await createAndLogin({ role: Role.ENGINEER, name: 'Olga Owner' });
    const hidden = await createPart({ createdById: owner.id, partNumber: 'RR-SECRET' });
    await release(hidden.revisionId, {}, owner);
    await restrictTo(hidden.id, owner);

    const refused = await record(hidden.revisionId);
    expect(refused.status).toBe(404);
    expect(refused.body.error).toBe('Revision not found');
    expect(JSON.stringify(refused.body)).not.toContain('RR-SECRET');

    const refusedCsv = await csv(hidden.revisionId);
    expect(refusedCsv.status).toBe(404);
    expect(refusedCsv.text).not.toContain('RR-SECRET');

    // The owner's own read is unaffected — the 404 is about the grant, not the route.
    const allowed = await recordOf(hidden.revisionId, owner);
    expect(allowed.part.partNumber).toBe('RR-SECRET');
  });

  /*
   * Producing the record is a read, so a VIEWER may do it. Gating it behind the engineer
   * check would mean the people who most often need a release record — quality, purchasing,
   * whoever is answering a customer complaint — could not produce one.
   */
  it('lets a viewer produce the record and its download', async () => {
    const viewer = await createAndLogin({ role: Role.VIEWER });
    const child = await createReleasedPart({ createdById: engineer.id, partNumber: 'RR-VIEW-C' });
    const parent = await part({ partNumber: 'RR-VIEW' });
    await addBomLine({ parentRevisionId: parent.revisionId, childPartId: child.id, quantity: 1 });
    await release(parent.revisionId);

    const body = await recordOf(parent.revisionId, viewer);
    expect(body.part.partNumber).toBe('RR-VIEW');
    expect(body.bom[0].pinnedRevision).toBe('A');
    expect(body.releasedBy.id).toBe(engineer.id);

    const download = await csv(parent.revisionId, viewer);
    expect(download.status, download.text).toBe(200);
    expect(parseCsv(download.text).rows.map((row) => row['Pinned Revision'])).toEqual(['A']);
  });
});
