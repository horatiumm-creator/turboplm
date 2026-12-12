/**
 * Supersession — an obsolete part as a signpost rather than a dead end (rule RM3).
 *
 * "Do not use this" was the whole of what an obsolete part said. The question people
 * actually ask is "what do I buy instead", and before these two columns the answer lived in
 * somebody's head, in a spreadsheet, or in a `changeNote` on a revision nobody reading the
 * part screen ever opens.
 *
 * Four decisions in RM3 are the ones that regress silently, and this file is written around
 * them:
 *
 *  1. The pointer lands on the PART and in the SAME transaction as the retirement.
 *     Obsoleting revision A while revision B is released replaces nothing — superseding is
 *     what happens when the part number stops being the thing to buy — and a pointer left to
 *     a second request that never arrives is the dead end this rule exists to remove.
 *  2. CHAINS are legitimate and CYCLES are not. A -> B -> C is how a lineage really evolves;
 *     refusing it would force everyone to re-point every historical part at the newest one by
 *     hand, which nobody does, so the chain would simply go unrecorded. A cycle makes "what do
 *     I buy instead" non-terminating for every screen that follows the pointer.
 *  3. A note annotates ONE replacement, so it never outlives the pointer it describes.
 *  4. A replacement the reader cannot see keeps its row and loses its name (rule X4). The
 *     difference between the REDACTED node and `null` is the difference between "superseded,
 *     by something you cannot see" and "still current", so the redaction case asserts the
 *     node itself rather than merely asserting the hidden part number is absent.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { AclPermission, Lifecycle, Role } from '@prisma/client';
import { REDACTED } from '../src/lib/acl';
import { Client, createAndLogin } from './helpers/api';
import { prisma } from './helpers/db';
import { createPart, createReleasedPart } from './helpers/factories';

let engineer: Client;

beforeEach(async () => {
  engineer = await createAndLogin({ role: Role.ENGINEER });
});

/** A part whose revision A is RELEASED — the only state the obsolete transition accepts. */
function releasedPart(partNumber: string) {
  return createReleasedPart({ createdById: engineer.id, partNumber });
}

function obsolete(revisionId: number, body: Record<string, unknown> = {}, as: Client = engineer) {
  return as.post(`/api/revisions/${revisionId}/transition`, { action: 'obsolete', ...body });
}

function patchSupersession(partId: number, body: unknown, as: Client = engineer) {
  return as.patch(`/api/parts/${partId}/supersession`, body);
}

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
async function partDetail(partId: number, as: Client = engineer): Promise<any> {
  const res = await as.get(`/api/parts/${partId}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

/** The two columns as the database holds them, which is where "same transaction" is visible. */
function storedSupersession(partId: number) {
  return prisma.part.findUniqueOrThrow({
    where: { id: partId },
    select: { supersededByPartId: true, supersessionNote: true },
  });
}

function storedLifecycle(revisionId: number): Promise<Lifecycle> {
  return prisma.partRevision
    .findUniqueOrThrow({ where: { id: revisionId }, select: { lifecycle: true } })
    .then((r) => r.lifecycle);
}

/**
 * A part closed to everyone but one named user. The FIRST grant is what restricts an item
 * (rule X1), so no second grant is needed to lock `engineer` out.
 */
async function restrictedPart(owner: Client, partNumber: string) {
  const p = await createPart({ createdById: owner.id, partNumber });
  await prisma.partAcl.create({
    data: {
      partId: p.id,
      userId: owner.id,
      permission: AclPermission.WRITE,
      grantedById: owner.id,
    },
  });
  return p;
}

describe('the obsolete transition writes the signpost', () => {
  it('writes the pointer and the note onto the revision\'s PARENT PART', async () => {
    const old = await releasedPart('SS-OLD');
    const replacement = await releasedPart('SS-NEW');

    const res = await obsolete(old.revisionId, {
      supersededByPartId: replacement.id,
      supersessionNote: 'Same envelope and footprint, RoHS compliant.',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.lifecycle).toBe(Lifecycle.OBSOLETE);

    const detail = await partDetail(old.id);
    expect(detail.supersededByPart).toEqual({
      id: replacement.id,
      partNumber: 'SS-NEW',
      name: replacement.name,
    });
    expect(detail.supersessionNote).toBe('Same envelope and footprint, RoHS compliant.');

    // On the PART. A revision-level column would be filled in on every routine retirement,
    // where it means nothing, and the one case it exists for would be lost among them.
    expect(await storedSupersession(old.id)).toEqual({
      supersededByPartId: replacement.id,
      supersessionNote: 'Same envelope and footprint, RoHS compliant.',
    });
    // And one way only: the replacement is not marked as replacing anything.
    expect(await storedSupersession(replacement.id)).toEqual({
      supersededByPartId: null,
      supersessionNote: null,
    });
  });

  it('accepts a replacement with no note at all', async () => {
    // The common case: the part number that replaces this one is known and needs no essay.
    // A pointer without a note is a complete record; a note without a pointer is not.
    const old = await releasedPart('SS-BARE-OLD');
    const replacement = await releasedPart('SS-BARE-NEW');

    const res = await obsolete(old.revisionId, { supersededByPartId: replacement.id });
    expect(res.status, JSON.stringify(res.body)).toBe(200);

    expect(await storedSupersession(old.id)).toEqual({
      supersededByPartId: replacement.id,
      supersessionNote: null,
    });
  });

  it('leaves the part alone when the transition carries no pointer', async () => {
    // Retiring a part with no replacement is ordinary end-of-life. The columns stay null
    // rather than being written with anything.
    const old = await releasedPart('SS-PLAIN');

    expect((await obsolete(old.revisionId)).status).toBe(200);

    expect(await storedSupersession(old.id)).toEqual({
      supersededByPartId: null,
      supersessionNote: null,
    });
  });

  it('refuses a part pointed at ITSELF, and retires nothing', async () => {
    const part = await releasedPart('SS-SELF');

    const res = await obsolete(part.revisionId, { supersededByPartId: part.id });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Cannot supersede: SS-SELF cannot replace itself');

    /*
     * The check runs inside the transaction that retires the revision, so the refusal takes
     * the retirement with it. That matters: a part left OBSOLETE with a refused signpost is
     * exactly the dead end RM3 removes, and it would have been created by the request that
     * was trying to avoid one.
     */
    expect(await storedLifecycle(part.revisionId)).toBe(Lifecycle.RELEASED);
    expect(await storedSupersession(part.id)).toEqual({
      supersededByPartId: null,
      supersessionNote: null,
    });
  });

  it('404s a replacement that does not exist and one the caller cannot read, identically', async () => {
    const owner = await createAndLogin({ role: Role.ENGINEER });
    const hidden = await restrictedPart(owner, 'SS-HIDDEN');
    const absentTarget = await releasedPart('SS-ABSENT');
    const hiddenTarget = await releasedPart('SS-UNREADABLE');

    const absent = await obsolete(absentTarget.revisionId, { supersededByPartId: 999999 });
    expect(absent.status).toBe(404);

    const unreadable = await obsolete(hiddenTarget.revisionId, { supersededByPartId: hidden.id });
    /*
     * 404 and NOT 403, with the same text a genuinely missing part gets. A 403 — or any
     * distinguishable message — would confirm that this part id exists, which turns the
     * pointer into an existence oracle for the parts somebody is not allowed to see.
     */
    expect(unreadable.status).toBe(404);
    expect(unreadable.body.error).toBe('Part not found');
    expect(unreadable.body.error).toBe(absent.body.error);
    expect(JSON.stringify(unreadable.body)).not.toContain('SS-HIDDEN');
    expect(await storedLifecycle(hiddenTarget.revisionId)).toBe(Lifecycle.RELEASED);
  });
});

describe('chains are allowed, cycles are refused', () => {
  it('records the chain A -> B -> C, every hop succeeding', async () => {
    const a = await releasedPart('SS-CHAIN-A');
    const b = await releasedPart('SS-CHAIN-B');
    const c = await releasedPart('SS-CHAIN-C');

    // B is already obsolete and already superseded by the time A points at it. That is what
    // makes the third link, and refusing it is what would leave the lineage unrecorded.
    expect((await obsolete(b.revisionId, { supersededByPartId: c.id })).status).toBe(200);
    expect((await obsolete(a.revisionId, { supersededByPartId: b.id })).status).toBe(200);

    // A's pointer is NOT rewritten to C. Collapsing the chain would destroy the record of
    // what replaced what; following it to the end is the reader's job.
    expect((await partDetail(a.id)).supersededByPart.partNumber).toBe('SS-CHAIN-B');
    expect((await partDetail(b.id)).supersededByPart.partNumber).toBe('SS-CHAIN-C');
    expect((await partDetail(c.id)).supersededByPart).toBeNull();
  });

  it('refuses a two-part loop, naming the chain that closes it', async () => {
    const a = await releasedPart('SS-LOOP-A');
    const b = await releasedPart('SS-LOOP-B');
    expect((await obsolete(a.revisionId, { supersededByPartId: b.id })).status).toBe(200);

    const res = await obsolete(b.revisionId, { supersededByPartId: a.id });
    expect(res.status).toBe(409);
    /*
     * The chain is named rather than merely reported, because "that would make a loop" is not
     * actionable: the reader has to know which hop to re-point to untangle it.
     */
    expect(res.body.error).toContain('SS-LOOP-A -> SS-LOOP-B');
    expect(res.body.error).toContain('already leads back to SS-LOOP-B');

    expect(await storedSupersession(b.id)).toEqual({
      supersededByPartId: null,
      supersessionNote: null,
    });
    expect(await storedLifecycle(b.revisionId)).toBe(Lifecycle.RELEASED);
  });

  it('refuses a three-part loop, naming every hop of it', async () => {
    const a = await releasedPart('SS-TRI-A');
    const b = await releasedPart('SS-TRI-B');
    const c = await releasedPart('SS-TRI-C');
    expect((await obsolete(a.revisionId, { supersededByPartId: b.id })).status).toBe(200);
    expect((await obsolete(b.revisionId, { supersededByPartId: c.id })).status).toBe(200);

    // The loop is only visible two hops out, which is the whole reason the walk exists rather
    // than a one-step "does the target point back at me" check.
    const res = await obsolete(c.revisionId, { supersededByPartId: a.id });
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('SS-TRI-A -> SS-TRI-B -> SS-TRI-C');
    expect(res.body.error).toContain('already leads back to SS-TRI-C');

    expect(await storedSupersession(c.id)).toEqual({
      supersededByPartId: null,
      supersessionNote: null,
    });
  });

  it('refuses a loop ALREADY in the data that does not pass through the part being changed', async () => {
    /*
     * The guard that compares each hop against the part being changed cannot see this one.
     * `SS-STORED-B -> SS-STORED-C -> SS-STORED-B` closes without ever touching SS-STORED-D, so
     * walking it while only asking "have I arrived back at D" never terminates on its own — it
     * runs to the hop cap, 50 serial queries later, and reports a chain that is the same two
     * part numbers twenty-five times over. The visited set is what turns that into an immediate
     * refusal naming the part that repeats.
     *
     * Written straight to the column on purpose: the API refuses to CREATE this state, which is
     * exactly why it has to be tested. It arrives from a restore, a platform script or a
     * catalog import, and the request that discovers it must not be the one that hangs.
     */
    const b = await releasedPart('SS-STORED-B');
    const c = await releasedPart('SS-STORED-C');
    const d = await releasedPart('SS-STORED-D');
    await prisma.part.update({ where: { id: b.id }, data: { supersededByPartId: c.id } });
    await prisma.part.update({ where: { id: c.id }, data: { supersededByPartId: b.id } });

    const res = await obsolete(d.revisionId, { supersededByPartId: b.id });
    expect(res.status).toBe(409);
    // The loop, named once and ending at the hop that repeats — not the cap message, and not
    // fifty hops of it.
    expect(res.body.error).toContain('already contains a loop');
    expect(res.body.error).toContain('SS-STORED-B -> SS-STORED-C -> SS-STORED-B');
    expect(res.body.error).not.toContain('passes through more than');

    // D is untouched: a refusal on a check that did not finish must not have written anything.
    expect(await storedSupersession(d.id)).toEqual({
      supersededByPartId: null,
      supersessionNote: null,
    });
    expect(await storedLifecycle(d.revisionId)).toBe(Lifecycle.RELEASED);
  });

  it('refuses a loop closed through PATCH as well as through the transition', async () => {
    // Both write paths share one guard, and the one that is routinely used to CORRECT a
    // pointer is the one a loop is most likely to arrive through.
    const a = await releasedPart('SS-PLOOP-A');
    const b = await releasedPart('SS-PLOOP-B');
    expect((await obsolete(a.revisionId, { supersededByPartId: b.id })).status).toBe(200);

    const res = await patchSupersession(b.id, { supersededByPartId: a.id });
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('already leads back to SS-PLOOP-B');
    expect((await storedSupersession(b.id)).supersededByPartId).toBeNull();
  });
});

describe('a note never exists without the pointer it annotates', () => {
  it('refuses a note with no replacement on the obsolete transition', async () => {
    const part = await releasedPart('SS-NOTE-ONLY');

    const res = await obsolete(part.revisionId, {
      supersessionNote: 'Ask purchasing which one to buy.',
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('supersessionNote requires supersededByPartId');
    /*
     * A note with no replacement is not a partial record, it is a lost one: the part would
     * read "replaced, see note" with the replacement itself written down nowhere. The body is
     * parsed before the state gates, so nothing is attempted either.
     */
    expect(await storedLifecycle(part.revisionId)).toBe(Lifecycle.RELEASED);
    expect(await storedSupersession(part.id)).toEqual({
      supersededByPartId: null,
      supersessionNote: null,
    });
  });

  it('refuses a note-only PATCH on a part with no pointer', async () => {
    const part = await createPart({ createdById: engineer.id, partNumber: 'SS-NOTE-PATCH' });

    const res = await patchSupersession(part.id, { supersessionNote: 'Superseded, see note.' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('supersessionNote requires supersededByPartId');
    expect((await storedSupersession(part.id)).supersessionNote).toBeNull();
  });
});

describe('PATCH /parts/:id/supersession', () => {
  it('sets the pointer and the note on a part that was never obsoleted', async () => {
    // The replacement is often chosen long after the part was retired — and sometimes before
    // it is retired at all — so this route does not require any particular lifecycle.
    const part = await createPart({ createdById: engineer.id, partNumber: 'SS-SET' });
    const replacement = await createPart({ createdById: engineer.id, partNumber: 'SS-SET-NEW' });

    const res = await patchSupersession(part.id, {
      supersededByPartId: replacement.id,
      supersessionNote: 'Chosen after the retirement, which is the normal case.',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.supersededByPart).toEqual({
      id: replacement.id,
      partNumber: 'SS-SET-NEW',
      name: replacement.name,
    });
    expect(res.body.supersessionNote).toBe('Chosen after the retirement, which is the normal case.');
  });

  it('clears both columns when the pointer is set to null', async () => {
    const part = await releasedPart('SS-CLEAR');
    const replacement = await releasedPart('SS-CLEAR-NEW');
    await obsolete(part.revisionId, {
      supersededByPartId: replacement.id,
      supersessionNote: 'Recorded against the wrong part number.',
    });

    const res = await patchSupersession(part.id, { supersededByPartId: null });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.supersededByPart).toBeNull();
    // The note goes with it: a sentence explaining a replacement that no longer exists is a
    // confidently wrong answer to "what do I buy instead".
    expect(res.body.supersessionNote).toBeNull();
    expect(await storedSupersession(part.id)).toEqual({
      supersededByPartId: null,
      supersessionNote: null,
    });
  });

  it('edits ONLY the note when a pointer already exists', async () => {
    // The replacement is right and the sentence explaining it is not. This is the edit that
    // has to be possible without re-stating the pointer.
    const part = await releasedPart('SS-EDIT');
    const replacement = await releasedPart('SS-EDIT-NEW');
    await obsolete(part.revisionId, {
      supersededByPartId: replacement.id,
      supersessionNote: 'Drop-in replacement.',
    });

    const res = await patchSupersession(part.id, {
      supersessionNote: 'Drop-in replacement, but check the torque spec.',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.supersededByPart.id).toBe(replacement.id);
    expect(res.body.supersessionNote).toBe('Drop-in replacement, but check the torque spec.');
  });

  it('clears the old note when the pointer MOVES without a new one', async () => {
    const part = await releasedPart('SS-MOVE');
    const first = await releasedPart('SS-MOVE-FIRST');
    const second = await releasedPart('SS-MOVE-SECOND');
    await obsolete(part.revisionId, {
      supersededByPartId: first.id,
      supersessionNote: 'Same envelope as SS-MOVE-FIRST, no requalification needed.',
    });

    const res = await patchSupersession(part.id, { supersededByPartId: second.id });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.supersededByPart.id).toBe(second.id);
    /*
     * RM3's reason, and the subtle half of this route: a note describes ONE specific
     * replacement. Carried across a move it would describe a part that is no longer the
     * replacement — a confidently wrong "why", which is worse than none. The previous value
     * is in the audit snapshot, which is where a mis-aimed re-point is recovered from.
     */
    expect(res.body.supersessionNote).toBeNull();
    expect((await storedSupersession(part.id)).supersessionNote).toBeNull();
  });

  it('keeps a note supplied together with the move', async () => {
    const part = await releasedPart('SS-MOVE2');
    const first = await releasedPart('SS-MOVE2-FIRST');
    const second = await releasedPart('SS-MOVE2-SECOND');
    await obsolete(part.revisionId, {
      supersededByPartId: first.id,
      supersessionNote: 'First answer.',
    });

    const res = await patchSupersession(part.id, {
      supersededByPartId: second.id,
      supersessionNote: 'Second answer, and this one is right.',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.supersededByPart.id).toBe(second.id);
    expect(res.body.supersessionNote).toBe('Second answer, and this one is right.');
  });

  it('does not treat re-sending the SAME pointer as a move', async () => {
    // The boundary of the clearing rule above. Re-sending the pointer a screen already shows
    // is not a decision to replace the note, and losing the sentence on an idempotent write
    // would be data loss nobody asked for.
    const part = await releasedPart('SS-SAME');
    const replacement = await releasedPart('SS-SAME-NEW');
    await obsolete(part.revisionId, {
      supersededByPartId: replacement.id,
      supersessionNote: 'Still the right explanation.',
    });

    const res = await patchSupersession(part.id, { supersededByPartId: replacement.id });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.supersessionNote).toBe('Still the right explanation.');
  });

  it('refuses a VIEWER and writes nothing', async () => {
    const viewer = await createAndLogin({ role: Role.VIEWER });
    const part = await createPart({ createdById: engineer.id, partNumber: 'SS-VIEWER' });
    const replacement = await createPart({ createdById: engineer.id, partNumber: 'SS-VIEWER-NEW' });

    const res = await patchSupersession(part.id, { supersededByPartId: replacement.id }, viewer);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('Viewers have read-only access');
    expect((await storedSupersession(part.id)).supersededByPartId).toBeNull();
  });

  it('404s a part the caller cannot write, before reading the body at all', async () => {
    const owner = await createAndLogin({ role: Role.ENGINEER });
    const hidden = await restrictedPart(owner, 'SS-WRITE-HIDDEN');

    const res = await patchSupersession(hidden.id, { supersededByPartId: 'nonsense' });
    // Unreadable is 404 and never 403 (rule X2), and the access check precedes validation so
    // the 400 this body deserves never leaks the fact that the part exists (rule X3).
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Part not found');
  });
});

describe('a replacement the reader cannot see (rule X4)', () => {
  /**
   * The pointer is written directly, because the route refuses to point at a part the caller
   * cannot read (404 — asserted above). That is the other half of the same rule: this state is
   * created by somebody who could see both parts, and the question here is only how it reads
   * back to somebody who cannot.
   */
  async function worldWithHiddenReplacement() {
    const owner = await createAndLogin({ role: Role.ENGINEER });
    const hidden = await restrictedPart(owner, 'SS-SECRET');
    const visible = await createPart({ createdById: engineer.id, partNumber: 'SS-OPEN' });
    await prisma.part.update({
      where: { id: visible.id },
      data: {
        supersededByPartId: hidden.id,
        supersessionNote: 'Buy the replacement instead.',
      },
    });
    return { owner, hidden, visible };
  }

  it('returns the shared REDACTED node and NOT null', async () => {
    const { owner, hidden, visible } = await worldWithHiddenReplacement();

    const detail = await partDetail(visible.id);
    /*
     * THE DISTINCTION THIS FEATURE TURNS ON. A null pointer reads as "nothing replaces this
     * part, it is still current" — the opposite of the truth, and a stronger claim than the
     * data supports. "Superseded, by something you cannot see" still tells the reader to stop
     * using this part, which is the useful half of the answer and the half they are entitled
     * to.
     */
    expect(detail.supersededByPart).not.toBeNull();
    expect(detail.supersededByPart).toEqual({ ...REDACTED });
    expect(detail.supersededByPart.partNumber).toBe('Restricted');
    expect(detail.supersededByPart.id).toBeNull();
    expect(JSON.stringify(detail)).not.toContain('SS-SECRET');

    // The note is this part's OWN field and is not redacted with the pointer: blanking a
    // readable part's text on another part's grants would hide the one sentence explaining it.
    expect(detail.supersessionNote).toBe('Buy the replacement instead.');

    // Same row, a reader who holds the grant: the name is there. Proves the redaction above
    // is access control and not a mapper that cannot render a pointer at all.
    const insider = await partDetail(visible.id, owner);
    expect(insider.supersededByPart).toEqual({
      id: hidden.id,
      partNumber: 'SS-SECRET',
      name: hidden.name,
    });
  });

  it('carries the pointer on the DASHBOARD list, which is a second serialiser', async () => {
    /*
     * GET /stats builds PartSummary from its OWN `toPartSummary`, separate from the one in
     * routes/parts.ts. That duplication is how this field went missing once already: parts.ts
     * emitted the pointer, stats.ts did not, and nothing failed to compile because the stats
     * function has no declared return type. RM3 puts the pointer on the summary precisely
     * because a LIST is where it earns its keep, and the dashboard is a list.
     */
    const replacement = await releasedPart('SS-DASH-NEW');
    const retired = await releasedPart('SS-DASH-OLD');
    expect(
      (await obsolete(retired.revisionId, { supersededByPartId: replacement.id })).status
    ).toBe(200);

    const res = await engineer.get('/api/stats');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const row = res.body.recentParts.find(
      (p: { partNumber: string }) => p.partNumber === 'SS-DASH-OLD'
    );
    expect(row, 'SS-DASH-OLD missing from recentParts').toBeTruthy();
    expect(row.supersededByPart).toMatchObject({ partNumber: 'SS-DASH-NEW' });
    // And a part with no replacement says so explicitly rather than omitting the key, so the
    // frontend's three-way narrowing (link / redacted / null) has a null to narrow on.
    const current = res.body.recentParts.find(
      (p: { partNumber: string }) => p.partNumber === 'SS-DASH-NEW'
    );
    expect(current.supersededByPart).toBeNull();
    expect(current.supersessionNote).toBeNull();
  });

  it('redacts it in the part LIST too, where the reader is choosing what to use', async () => {
    // The summary carries the pointer precisely because a search that turns up four obsolete
    // parts is useless unless it also says what replaced each one — so the list is a second
    // place the hidden part number could escape from.
    const { visible } = await worldWithHiddenReplacement();

    const res = await engineer.get('/api/parts?search=SS-OPEN');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const row = res.body.items.find((p: { id: number }) => p.id === visible.id);
    expect(row.supersededByPart).toEqual({ ...REDACTED });
    expect(JSON.stringify(res.body)).not.toContain('SS-SECRET');
  });
});
