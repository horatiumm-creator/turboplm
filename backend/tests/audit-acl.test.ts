/**
 * The Activity view must not be a way around item-level access control.
 *
 * `/activity` is open to every role, VIEWER included, and that is deliberate — the help page
 * says so, and it is a feature rather than an admin console. What was not deliberate is that
 * it answered with the whole trail regardless of rules X1-X7. A part the
 * caller gets a 404 for, because its grants hide even its existence, still appeared here by
 * id, by path and — because `AuditLog.details` carries the sanitized request body — by name,
 * category, unit and attribute values.
 *
 * Nothing tested who could read this endpoint, which is why it survived. `acl.test.ts`'s rule
 * X7 sweep does drive `GET /audit` with the restricted world's ids, but passes over it
 * VACUOUSLY: `buildRestrictedWorld` creates every fixture straight through Prisma, so no HTTP
 * request is ever audited and the table holds no row naming a marker. Reachability is measured
 * by the insider getting a non-404, and an empty feed answers 200 — so the route scored as
 * covered while proving nothing. That gap is closed in two places: a marker-bearing row is now
 * written into the sweep's list probes, and this file drives the real thing over HTTP.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { Client, createAndLogin } from './helpers/api';
import { prisma } from './helpers/db';
import { createPart } from './helpers/factories';
import { PROTECTED } from '../src/routes/audit';
import { ENTITY_PATTERNS, flushAuditWrites } from '../src/middleware/audit';

let owner: Client;

beforeEach(async () => {
  owner = await createAndLogin({ role: 'ENGINEER' });
});

const SECRET_NAME = 'Classified Thruster Assembly';

/** A part only `owner` may read, which `owner` has just renamed. */
async function restrictedAndEdited() {
  const part = await createPart({ createdById: owner.id, partNumber: `SECRET-${Date.now()}` });
  await prisma.partAcl.create({
    data: { partId: part.id, userId: owner.id, grantedById: owner.id, permission: 'WRITE' },
  });
  const res = await owner.patch(`/api/parts/${part.id}`, { name: SECRET_NAME });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  await settle(`/parts/${part.id}`);
  return part;
}

/** An ordinary part nobody has restricted, also renamed. */
async function openAndEdited() {
  const part = await createPart({ createdById: owner.id, partNumber: `OPEN-${Date.now()}` });
  const res = await owner.patch(`/api/parts/${part.id}`, { name: 'Ordinary Bracket' });
  expect(res.status).toBe(200);
  await settle(`/parts/${part.id}`);
  return part;
}

/*
 * `flushAuditWrites()` is the real barrier — `middleware/audit.ts` claims the in-flight slot at
 * request ENTRY, so the set is never empty for a request still in play, which is why
 * `audit-redaction.test.ts` was able to replace its old retry loop with a single flush.
 *
 * The loop around it is belt-and-braces for the one thing the flush cannot promise here: these
 * tests assert on a row found by PATH, and a path is not unique — `restrictedAndEdited()` and a
 * later edit of the same part both write `/parts/<id>`. So the wait can be satisfied by an
 * earlier row. Where that matters the caller asserts on the row's CONTENT, not on its mere
 * existence, which is what actually pins the later write.
 */
async function settle(path: string) {
  for (let i = 0; i < 50; i += 1) {
    await flushAuditWrites();
    const row = await prisma.auditLog.findFirst({ where: { path } });
    if (row) return;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error(`no audit row was ever written for ${path}`);
}

/**
 * Move a restricted part's grant to somebody else, so `owner` keeps the audit row it wrote
 * and loses the right to read the part. This is what makes the entity filter matter at all
 * once the trail is scoped to your own rows: grants are revocable, and a row from March must
 * not keep showing a part whose access was withdrawn in June.
 */
async function revokeOwnersAccess(partId: number, newHolderId: number) {
  await prisma.partAcl.create({
    data: { partId, userId: newHolderId, grantedById: owner.id, permission: 'WRITE' },
  });
  await prisma.partAcl.deleteMany({ where: { partId, userId: owner.id } });
}

async function activity(client: Client) {
  const res = await client.get('/api/audit?pageSize=100');
  expect(res.status).toBe(200);
  return JSON.stringify(res.body);
}

describe('the Activity trail and item-level access', () => {
  it('does not show a restricted part to someone who cannot read it', async () => {
    const secret = await restrictedAndEdited();
    const outsider = await createAndLogin({ role: 'ENGINEER' });

    // The ACL hides the part's very existence, not merely its contents.
    expect((await outsider.get(`/api/parts/${secret.id}`)).status).toBe(404);

    const body = await activity(outsider);
    expect(body).not.toContain(SECRET_NAME);
    expect(body).not.toContain(`/parts/${secret.id}`);
  });

  /* The lowest role, because it is the one most likely to be given to an outside contractor. */
  it('does not show it to a VIEWER either', async () => {
    const secret = await restrictedAndEdited();
    const viewer = await createAndLogin({ role: 'VIEWER' });
    const body = await activity(viewer);
    expect(body).not.toContain(SECRET_NAME);
    expect(body).not.toContain(`/parts/${secret.id}`);
  });

  /*
   * The other half of the contract. A filter that hid everything would also pass the tests
   * above, and would have quietly deleted the feature instead of fixing it.
   */
  it('still shows the part to someone who may read it', async () => {
    const secret = await restrictedAndEdited();
    const body = await activity(owner);
    expect(body).toContain(SECRET_NAME);
    expect(body).toContain(`/parts/${secret.id}`);
  });

  it('still shows unrestricted parts in the ADMIN view', async () => {
    const open = await openAndEdited();
    const admin = await createAndLogin({ role: 'ADMIN' });
    const body = await activity(admin);
    expect(body).toContain(`/parts/${open.id}`);
    expect(body).toContain('Ordinary Bracket');
  });

  /*
   * The precise shape of the filter: it subtracts ONE part's rows, it does not switch the
   * feed off for anyone who is denied anything. A filter that hid everything would satisfy
   * every "does not show" test above while quietly deleting the feature.
   */
  it('hides only the part access was withdrawn for, leaving the rest of my feed intact', async () => {
    const secret = await restrictedAndEdited();
    const open = await openAndEdited();
    const holder = await createAndLogin({ role: 'ENGINEER' });
    await revokeOwnersAccess(secret.id, holder.id);

    // `owner` wrote both rows, and can now read only one of the two parts.
    expect((await owner.get(`/api/parts/${secret.id}`)).status).toBe(404);
    const body = await activity(owner);
    expect(body).not.toContain(`/parts/${secret.id}`);
    expect(body).not.toContain(SECRET_NAME);
    expect(body).toContain(`/parts/${open.id}`);
  });

  /*
   * The entity TYPE is half of the match. Ids are per-table sequences, so a document and a
   * part routinely share a number — dropping rows by id alone would hide an unrelated
   * document because a part with that id happened to be restricted. Written straight to the
   * table because making two sequences collide on demand is not something a test should try
   * to arrange.
   */
  it('matches on entity type as well as id, so a collision does not hide the wrong thing', async () => {
    const secret = await restrictedAndEdited();
    const holder = await createAndLogin({ role: 'ENGINEER' });
    await prisma.auditLog.create({
      data: {
        userId: owner.id,
        method: 'PATCH',
        path: `/documents/${secret.id}`,
        entityType: 'DOCUMENT',
        entityId: secret.id,
        summary: `PATCH /documents/${secret.id}`,
        details: { title: 'An unrestricted document that shares a number' },
      },
    });
    await revokeOwnersAccess(secret.id, holder.id);

    const body = await activity(owner);
    expect(body).not.toContain(`/parts/${secret.id}`);
    expect(body).toContain(`/documents/${secret.id}`);
  });

  /*
   * The second, decisive narrowing: a non-ADMIN sees only their OWN rows.
   *
   * The entity filter above cannot close `details`, which is the raw request body and so can
   * name restricted ids that have nothing to do with the row's own entity — proven by the
   * next test. Scoping to your own actions closes that by construction: being shown what you
   * did tells you nothing you did not already know.
   */
  it('shows a non-admin only their own rows', async () => {
    const open = await openAndEdited();
    const other = await createAndLogin({ role: 'ENGINEER' });

    const body = await activity(other);
    // Someone else's edit of a part this caller CAN read is still not their row.
    expect(body).not.toContain(`/parts/${open.id}`);

    // Their own action does appear.
    const mine = await createPart({ createdById: other.id, partNumber: `MINE-${Date.now()}` });
    const res = await other.patch(`/api/parts/${mine.id}`, { name: 'My Own Bracket' });
    expect(res.status).toBe(200);
    await settle(`/parts/${mine.id}`);
    expect(await activity(other)).toContain(`/parts/${mine.id}`);
  });

  /*
   * `?userId=` must not be a way back to someone else's trail — and "ignores" has two halves.
   * Asserting only that the feed does not WIDEN is satisfied by an implementation that answers
   * empty whenever the parameter names somebody else, which would be a different bug wearing
   * this test as cover. So the caller's own row has to survive the same request.
   */
  it('ignores ?userId= from a non-admin, without emptying their own feed', async () => {
    const open = await openAndEdited();
    const other = await createAndLogin({ role: 'ENGINEER' });
    const mine = await createPart({ createdById: other.id, partNumber: `UID-${Date.now()}` });
    const edited = await other.patch(`/api/parts/${mine.id}`, { name: 'My Own Bracket' });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    await settle(`/parts/${mine.id}`);

    const res = await other.get(`/api/audit?userId=${owner.id}&pageSize=100`);
    expect(res.status).toBe(200);
    const body = JSON.stringify(res.body);
    expect(body, 'the parameter widened the feed to another user').not.toContain(
      `/parts/${open.id}`
    );
    expect(body, 'the parameter emptied the caller\'s own feed').toContain(`/parts/${mine.id}`);
  });

  /*
   * The leak the entity filter provably cannot reach, kept as a live assertion rather than a
   * comment: the PARENT is unrestricted, so its row is legitimately readable, and the
   * restricted child's id is inside `details`. Own-rows-only is what closes it.
   */
  it('keeps a restricted id out of details by not showing other people\'s rows at all', async () => {
    const parent = await createPart({ createdById: owner.id, partNumber: `OPENP-${Date.now()}` });
    const child = await createPart({ createdById: owner.id, partNumber: `SEC-${Date.now()}` });
    await prisma.partAcl.create({
      data: { partId: child.id, userId: owner.id, grantedById: owner.id, permission: 'WRITE' },
    });
    const added = await owner.post(`/api/revisions/${parent.revisionId}/bom`, {
      childPartId: child.id,
      quantity: 7,
    });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    await settle(`/revisions/${parent.revisionId}/bom`);

    const outsider = await createAndLogin({ role: 'ENGINEER' });
    // The parent is readable, so no ownership filter could have hidden that row.
    expect((await outsider.get(`/api/parts/${parent.id}`)).status).toBe(200);
    expect((await outsider.get(`/api/parts/${child.id}`)).status).toBe(404);
    expect(await activity(outsider)).not.toContain(`"childPartId":${child.id}`);
  });

  /*
   * THE FILTER MUST NOT EAT THE ROWS IT HAS NO OPINION ABOUT, and the obvious spelling did.
   *
   * `deriveEntity` in `middleware/audit.ts` returns `entityType` and `entityId` null TOGETHER
   * for every path its `ENTITY_PATTERNS` does not match, which is a large part of the app —
   * projects, requirements, risks, waivers, suppliers, access groups, `/ai/key`. Written as
   * `{ NOT: { entityType, entityId: { in: hidden } } }`, Prisma emits a bare
   * `NOT (entityType = $1 AND entityId IN ($2))`; on such a row that is `NOT (NULL AND NULL)`
   * = NULL, which is not TRUE, so Postgres drops it. Every one of those rows would have
   * vanished from the feed — silently, and only in a deployment that restricts something,
   * since the clause is not added at all until `hiddenIds` returns anything.
   *
   * `/projects` is the vehicle because it matches no pattern, and the restricted part is here
   * only to make `hiddenIds` non-empty so the clause is actually applied. Without that part
   * this test passes against the broken spelling.
   */
  it('still shows my own rows for paths that carry no entity reference at all', async () => {
    /*
     * The grant has to be MOVED AWAY, not merely created.
     *
     * `hiddenIds` returns the restricted items that do NOT match the caller, so while `owner`
     * holds the grant it returns nothing, no clause is appended, and the broken spelling is
     * never reached — the first draft of this test passed against both spellings for exactly
     * that reason. Withdrawing the access is what makes the filter live, which is why the
     * assertion that the secret part is gone sits beside the one that the project survived:
     * the first proves the clause is being applied at all, and without it the second proves
     * nothing.
     */
    const secret = await restrictedAndEdited();
    const holder = await createAndLogin({ role: 'ENGINEER' });
    await revokeOwnersAccess(secret.id, holder.id);

    const code = `PRJ${Date.now()}`.slice(0, 20);
    const created = await owner.post('/api/projects', {
      code,
      name: 'Null Entity Programme',
      ownerId: owner.id,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    await settle('/projects');

    // Pinned: the row really does carry both columns null, or the test proves nothing.
    const row = await prisma.auditLog.findFirst({ where: { path: '/projects' } });
    expect(row?.entityType, 'the fixture stopped being a null-entity row').toBeNull();
    expect(row?.entityId).toBeNull();

    const body = await activity(owner);
    // The filter is live — without this the assertion below passes vacuously.
    expect(body, 'the entity filter was not applied, so this proves nothing').not.toContain(
      `/parts/${secret.id}`
    );
    // ...and it has not eaten the rows it has no opinion about.
    expect(body).toContain('/projects');
  });

  /*
   * DOCUMENT is the second of the three types the entity filter actually covers, and until
   * this test only PART was ever exercised on the DROP arm. A `DOCUMENT` row reaching the
   * filter at all depends on `ENTITY_PATTERNS` mapping `/documents/:id`, on `hiddenIds`
   * accepting 'DOCUMENT', and on `DocumentAcl` resolving the same way `PartAcl` does — three
   * things that are true for PART and were simply assumed for the others.
   */
  it('hides a restricted DOCUMENT the same way, once access is withdrawn', async () => {
    const SECRET_TITLE = 'Classified Interface Control Drawing';
    const doc = await prisma.document.create({
      data: {
        docNumber: `DOC-SEC-${Date.now()}`,
        title: SECRET_TITLE,
        category: 'DRAWING',
        createdById: owner.id,
      },
    });
    await prisma.documentAcl.create({
      data: { documentId: doc.id, userId: owner.id, grantedById: owner.id, permission: 'WRITE' },
    });
    const renamed = await owner.patch(`/api/documents/${doc.id}`, { title: SECRET_TITLE });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    await settle(`/documents/${doc.id}`);

    // Still the author's own row, so only the entity filter can remove it.
    expect(await activity(owner)).toContain(`/documents/${doc.id}`);

    const holder = await createAndLogin({ role: 'ENGINEER' });
    await prisma.documentAcl.create({
      data: {
        documentId: doc.id,
        userId: holder.id,
        grantedById: owner.id,
        permission: 'WRITE',
      },
    });
    await prisma.documentAcl.deleteMany({ where: { documentId: doc.id, userId: owner.id } });

    expect((await owner.get(`/api/documents/${doc.id}`)).status).toBe(404);
    const after = await activity(owner);
    expect(after).not.toContain(`/documents/${doc.id}`);
    expect(after).not.toContain(SECRET_TITLE);
  });

  /*
   * THE GUARD. `PROTECTED` names the ACL-bearing types the trail can actually carry, and it is
   * three rather than five because `ENTITY_PATTERNS` emits no PROJECT or BUILD_UNIT. That is a
   * fact about another file, so the moment somebody adds a `/projects` pattern there — a
   * one-line change, in a different module, for an unrelated reason — the entity filter would
   * silently stop covering a type it now receives.
   *
   * Read at runtime rather than written down twice, which is rule X7's reasoning applied to a
   * list instead of a router: a hand-copied list drifts and nothing says so.
   */
  it('covers every ACL-bearing type the audit middleware can actually record', async () => {
    const ACL_TYPES = ['PART', 'DOCUMENT', 'ECN', 'PROJECT', 'BUILD_UNIT'];
    const emitted = new Set(ENTITY_PATTERNS.map(([, type]) => type));

    // The enumeration itself is under test: an empty read would pass vacuously.
    expect(emitted.size).toBeGreaterThan(10);

    const shouldCover = ACL_TYPES.filter((type) => emitted.has(type)).sort();
    expect(
      [...PROTECTED].sort(),
      'the audit middleware now records an ACL-bearing entity type that the Activity ' +
        'feed\'s filter does not exclude — add it to PROTECTED in src/routes/audit.ts'
    ).toEqual(shouldCover);
  });

  /* An ADMIN is not subject to item-level grants anywhere else, and must not be here. */
  it('shows everything to an ADMIN', async () => {
    const secret = await restrictedAndEdited();
    const admin = await createAndLogin({ role: 'ADMIN' });
    const body = await activity(admin);
    expect(body).toContain(SECRET_NAME);
    expect(body).toContain(`/parts/${secret.id}`);
  });

  /*
   * A grant through a group has to count as access, or the filter hides a part from exactly
   * the people an admin deliberately gave it to — the common case in a real deployment, where
   * access is managed by group rather than user by user. Tested on the group member's OWN
   * row, since that is all anyone sees now.
   */
  it('counts a grant made through a group as access', async () => {
    const secret = await restrictedAndEdited();
    const colleague = await createAndLogin({ role: 'ENGINEER' });
    const group = await prisma.accessGroup.create({
      data: { name: `Programme ${Date.now()}`, createdById: owner.id },
    });
    await prisma.accessGroupMember.create({
      data: { groupId: group.id, userId: colleague.id },
    });
    await prisma.partAcl.create({
      data: { partId: secret.id, groupId: group.id, grantedById: owner.id, permission: 'WRITE' },
    });

    // The colleague writes their own row, which they must then be able to see.
    const edited = await colleague.patch(`/api/parts/${secret.id}`, { name: 'Renamed By Group' });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    await settle(`/parts/${secret.id}`);

    const body = await activity(colleague);
    expect(body).toContain(`/parts/${secret.id}`);
    expect(body).toContain('Renamed By Group');
  });
});
