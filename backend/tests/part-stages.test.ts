/**
 * Part stages — the track a part moves along over its whole life (rules PS1-PS12).
 *
 * Three properties matter more than the rest:
 *
 *  1. OPT-IN. With no track configured, nothing anywhere behaves differently.
 *  2. A STAGE THAT FORBIDS RELEASES FORBIDS THEM ON EVERY PATH. There are three, and a gate on
 *     two of them is a gate nobody has.
 *  3. NOBODY GETS STUCK BY A CHECK THAT CHANGED ITS MIND. An approval that has been given stays
 *     given, and the part waits for the check rather than for the same person again.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  AclPermission,
  DocumentCategory,
  Lifecycle,
  PartCategory,
  PartStageMoveStatus,
  Prisma,
  Regulation,
  Role,
} from '@prisma/client';
import { app, Client, createAndLogin, createUser, login, request } from './helpers/api';
import { prisma } from './helpers/db';
import { assertStagesAllowRelease } from '../src/lib/partStages';
import {
  addBomLine,
  addRevision,
  createDocumentVersion,
  createPart,
  createReleasedPart,
  seedCadStructure,
} from './helpers/factories';

let admin: Client;
let engineer: Client;

beforeEach(async () => {
  admin = await createAndLogin({ role: Role.ADMIN, name: 'Ada Admin' });
  engineer = await createAndLogin({ role: Role.ENGINEER, name: 'Eve Engineer' });
});

type Stage = Record<string, unknown> & { name: string };
interface Track {
  id: number;
  name: string;
  categories: string[];
  unplacedCount: number;
  stages: (Stage & { id: number; partCount: number })[];
}

const definition = (stages: Stage[], over: Record<string, unknown> = {}) => ({
  name: 'Standard',
  categories: ['MECHANICAL'],
  stages,
  ...over,
});

async function makeTrack(stages: Stage[], over: Record<string, unknown> = {}): Promise<Track> {
  const res = await admin.post('/api/part-tracks', definition(stages, over));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Track;
}

const SIMPLE: Stage[] = [{ name: 'Concept' }, { name: 'Prototype' }, { name: 'Production' }];

/** A part made through the API, so it starts on its track the way a real one does. */
async function newPart(category = 'MECHANICAL', client = engineer) {
  const res = await client.post('/api/parts', { name: 'Bracket', category });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { id: res.body.id as number, partNumber: res.body.partNumber as string, revisionId: res.body.revisions[0].id as number };
}

const advance = (id: number, body: object = {}, client = engineer) =>
  client.post(`/api/parts/${id}/stage/advance`, body);
const stageOf = async (id: number) =>
  (await prisma.part.findUniqueOrThrow({ where: { id }, include: { stage: true } })).stage?.name ?? null;
const view = async (id: number, client = engineer) =>
  (await client.get(`/api/parts/${id}/stage`)).body;
const setStage = (id: number, stageId: number | null, client = admin) =>
  client.put(`/api/parts/${id}/stage`, { stageId, reason: 'because' });
const decide = (taskId: number, client: Client, decision = 'approve', comment?: string) =>
  client.post(`/api/part-stage-tasks/${taskId}/decision`, { decision, comment });
const restrict = (partId: number, userId: number, permission: AclPermission = AclPermission.WRITE) =>
  prisma.partAcl.create({
    data: { partId, userId, permission, grantedById: admin.id },
  });

/** Until some other transaction in this database is queued behind a lock. */
const somebodyWaits = () =>
  expect
    .poll(
      async () =>
        (
          await prisma.$queryRaw<{ n: number }[]>`
            SELECT count(*)::int AS n FROM pg_locks l JOIN pg_stat_activity a USING (pid)
            WHERE NOT l.granted AND a.datname = current_database()`
        )[0].n,
      { timeout: 8000 }
    )
    .toBeGreaterThan(0);

describe('nothing changes until a track exists (PS1)', () => {
  it('creates, reports and releases parts exactly as before', async () => {
    const part = await newPart();
    expect(await stageOf(part.id)).toBeNull();
    const body = await view(part.id);
    expect(body).toMatchObject({ track: null, current: null, next: null, startable: [] });

    await engineer.post(`/api/revisions/${part.revisionId}/transition`, { action: 'submit' });
    const res = await engineer.post(`/api/revisions/${part.revisionId}/transition`, { action: 'approve' });
    expect(res.status).toBe(200);
  });
});

describe('defining a track', () => {
  it('is an administrator action, and readable by everybody', async () => {
    expect((await engineer.post('/api/part-tracks', definition(SIMPLE))).status).toBe(403);
    const track = await makeTrack(SIMPLE);
    expect((await engineer.put(`/api/part-tracks/${track.id}`, definition(SIMPLE))).status).toBe(403);
    expect((await engineer.delete(`/api/part-tracks/${track.id}`)).status).toBe(403);
    const viewer = await createAndLogin({ role: Role.VIEWER });
    const list = await viewer.get('/api/part-tracks');
    expect(list.status).toBe(200);
    expect(list.body[0].stages.map((s: Stage) => s.name)).toEqual(['Concept', 'Prototype', 'Production']);
  });

  const approval = (over: object) => ({ name: 'Sign-off', rule: 'ANY', role: null, userIds: [], ...over });
  const cases: [string, Stage[], RegExp][] = [
    ['one stage', [{ name: 'Only' }], /at least two/],
    ['duplicate names', [{ name: 'Pilot' }, { name: 'pilot' }], /Two stages/],
    ['checks on the first stage', [{ name: 'A', checks: [{ kind: 'NO_OPEN_NCR' }] }, { name: 'B' }], /where parts start/],
    ['an approval with nobody', [{ name: 'A' }, { name: 'B', approvals: [approval({})] }], /needs a role/],
    ['a viewer role', [{ name: 'A' }, { name: 'B', approvals: [approval({ role: 'VIEWER' })] }], /Viewers cannot/],
    ['a check without its category', [{ name: 'A' }, { name: 'B', checks: [{ kind: 'DOCUMENT_PRESENT' }] }], /documentCategory/],
    [
      'a released revision no stage allows',
      [{ name: 'A', releasesAllowed: false }, { name: 'B', checks: [{ kind: 'HAS_RELEASED_REVISION' }] }],
      /no earlier stage allows/,
    ],
  ];
  it.each(cases)('refuses %s', async (_label, stages, message) => {
    const res = await admin.post('/api/part-tracks', definition(stages));
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(message);
    expect(await prisma.partTrack.count()).toBe(0);
  });

  it('refuses a named viewer', async () => {
    const viewer = await createUser({ role: Role.VIEWER, name: 'Vic Viewer' });
    const res = await admin.post(
      '/api/part-tracks',
      definition([{ name: 'A' }, { name: 'B', approvals: [approval({ userIds: [viewer.id] })] }])
    );
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Vic Viewer/);
  });

  it('gives each category to one track', async () => {
    await makeTrack(SIMPLE);
    const res = await admin.post('/api/part-tracks', definition(SIMPLE, { name: 'Other' }));
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/MECHANICAL.*Standard/);
    const twin = await admin.post('/api/part-tracks', definition(SIMPLE, { categories: [] }));
    expect(twin.status).toBe(409);
  });

  it('renames, reorders and adds stages without moving any part', async () => {
    const track = await makeTrack(SIMPLE);
    const part = await newPart();
    const [concept, prototype, production] = track.stages;
    const res = await admin.put(
      `/api/part-tracks/${track.id}`,
      definition([
        { id: concept.id, name: 'Idea' },
        { name: 'Design' },
        { id: production.id, name: 'Production' },
        { id: prototype.id, name: 'Prototype' },
      ])
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.stages.map((s: Stage) => s.name)).toEqual(['Idea', 'Design', 'Production', 'Prototype']);
    expect(await stageOf(part.id)).toBe('Idea');
  });

  it('will not delete a stage, or the track, out from under a part (PS11)', async () => {
    const track = await makeTrack(SIMPLE);
    const part = await newPart();
    const without = track.stages.slice(1).map(({ id, name }) => ({ id, name }));
    const res = await admin.put(`/api/part-tracks/${track.id}`, definition(without));
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/1 part is in Concept/);
    expect((await admin.delete(`/api/part-tracks/${track.id}`)).status).toBe(409);
    expect(await stageOf(part.id)).toBe('Concept');

    await setStage(part.id, null);
    expect((await admin.delete(`/api/part-tracks/${track.id}`)).status).toBe(204);
    // The history outlives the track it describes.
    expect((await view(part.id)).history.map((h: { track: string }) => h.track)).toEqual(['Standard', 'Standard']);
  });
});

describe('where a new part starts (PS8)', () => {
  beforeEach(() => makeTrack(SIMPLE));

  it('starts at the first stage when created, and only in a claimed category', async () => {
    expect(await stageOf((await newPart()).id)).toBe('Concept');
    expect(await stageOf((await newPart('ELECTRICAL')).id)).toBeNull();
    const numbered = await engineer.post('/api/parts', { name: 'N', category: 'MECHANICAL', partNumber: 'MY-1' });
    expect(await stageOf(numbered.body.id)).toBe('Concept');
  });

  it('starts when a part is recategorised into a claimed category', async () => {
    const part = await newPart('ELECTRICAL');
    await engineer.patch(`/api/parts/${part.id}`, { category: 'MECHANICAL' });
    expect(await stageOf(part.id)).toBe('Concept');
  });

  it('starts parts made by the item import, and by recategorising through it', async () => {
    const electrical = await newPart('ELECTRICAL');
    const csv = `Part Number,Name,Category\nIMP-1,Imported,MECHANICAL\n${electrical.partNumber},Bracket,MECHANICAL`;
    const dry = await engineer.post('/api/erp/import/parts', { csv, dryRun: true });
    expect(dry.status, JSON.stringify(dry.body)).toBe(200);
    expect(await stageOf(electrical.id)).toBeNull();
    const res = await engineer.post('/api/erp/import/parts', { csv, dryRun: false });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const made = await prisma.part.findFirstOrThrow({ where: { partNumber: 'IMP-1' } });
    expect(await stageOf(made.id)).toBe('Concept');
    expect(await stageOf(electrical.id)).toBe('Concept');
  });

  it('starts parts made by a BOM import', async () => {
    const top = await newPart();
    const res = await engineer
      .post(`/api/revisions/${top.revisionId}/bom-import`)
      .field('createMissing', 'true')
      .attach('file', Buffer.from('Level,Part Number,Name,Category,Qty\n1,NEW-1,New one,MECHANICAL,2'), 'bom.csv');
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    const made = await prisma.part.findFirstOrThrow({ where: { partNumber: 'NEW-1' } });
    expect([made.category, await stageOf(made.id)]).toEqual(['MECHANICAL', 'Concept']);
  });

  it('starts parts made from a CAD assembly', async () => {
    const assembly = await createPart({ createdById: engineer.id });
    const doc = await createDocumentVersion({ createdById: engineer.id, partId: assembly.id });
    await seedCadStructure(doc.versionId, { name: 'ASM', children: [{ name: 'CAD-A', instances: 1 }] });
    const res = await engineer.post(`/api/revisions/${assembly.revisionId}/bom-from-cad`, {
      documentVersionId: doc.versionId,
      apply: true,
      createMissingParts: true,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const made = await prisma.part.findFirstOrThrow({ where: { name: 'CAD-A' } });
    expect(await stageOf(made.id)).toBe(made.category === 'MECHANICAL' ? 'Concept' : null);
  });

  it('starts parts made by a vendor catalog import', async () => {
    const up = await engineer
      .post('/api/catalog-imports')
      .attach('file', Buffer.from('Internal PN,Description,Mfr,MPN\nCAT-1,Bolt,Acme,M1'), 'acme.csv');
    await engineer.post(`/api/catalog-imports/${up.body.id}/validate`, {
      fieldMap: { partNumber: 'Internal PN', name: 'Description', manufacturerName: 'Mfr', mpn: 'MPN' },
      defaultCategory: 'MECHANICAL',
    });
    const res = await engineer.post(`/api/catalog-imports/${up.body.id}/commit`, {
      createMissingManufacturers: true,
      defaultCategory: 'MECHANICAL',
    });
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    const made = await prisma.part.findFirstOrThrow({ where: { partNumber: 'CAT-1' } });
    expect(await stageOf(made.id)).toBe(made.category === 'MECHANICAL' ? 'Concept' : null);
  });

  const importFile = async (client: Client, rows: string) => {
    const up = await client
      .post('/api/catalog-imports')
      .attach('file', Buffer.from(`Internal PN,Description,Category,Mfr,MPN\n${rows}`), 'acme.csv');
    const checked = await client.post(`/api/catalog-imports/${up.body.id}/validate`, {
      fieldMap: {
        partNumber: 'Internal PN', name: 'Description', category: 'Category',
        manufacturerName: 'Mfr', mpn: 'MPN',
      },
    });
    expect(checked.status, JSON.stringify(checked.body)).toBe(200);
    // Returned in an object: a bare request would be sent by the `await` on this function.
    return {
      commit: () =>
        client.post(`/api/catalog-imports/${up.body.id}/commit`, {
          createMissingManufacturers: true,
          updateExisting: true,
        }),
    };
  };
  const itemFile = (client: Client, rows: string) =>
    client.post('/api/erp/import/parts', { csv: `Part Number,Name,Category\n${rows}`, dryRun: false });

  it('leaves a part alone when an edit or a file repeats the category it has', async () => {
    const made = await newPart();
    await setStage(made.id, null);
    const sameEdit = { name: 'Renamed', category: 'MECHANICAL', uom: 'ea' };
    expect((await engineer.patch(`/api/parts/${made.id}`, sameEdit)).status).toBe(200);
    expect(await stageOf(made.id)).toBeNull();

    const items = await itemFile(engineer, `${made.partNumber},By items,MECHANICAL`);
    expect(items.body, JSON.stringify(items.body)).toMatchObject({ updated: 1 });
    expect(await stageOf(made.id)).toBeNull();

    const catalog = await importFile(engineer, `${made.partNumber},By catalog,MECHANICAL,Acme,M1`);
    await catalog.commit();
    expect((await prisma.part.findUniqueOrThrow({ where: { id: made.id } })).name).toBe('By catalog');
    expect(await stageOf(made.id)).toBeNull();
  });

  it('starts a part recategorised by a vendor catalog', async () => {
    const part = await newPart('ELECTRICAL');
    const catalog = await importFile(engineer, `${part.partNumber},Bracket,MECHANICAL,Acme,M1`);
    await catalog.commit();
    expect(await stageOf(part.id)).toBe('Concept');
  });

  /*
   * A release locks its parts in id order. An import that has already updated a later part when
   * it comes to wait for an earlier one is half of a deadlock, so: hold the earlier part, as a
   * release would, wait for the import to queue behind it, and see that the later one is free.
   */
  it.each(['items', 'catalog'] as const)('locks parts in id order in the %s import (PS7)', async (kind) => {
    const low = await newPart();
    const high = await newPart();
    const rows = [high, low].map((p, i) => `${p.partNumber},New ${i},MECHANICAL${kind === 'items' ? '' : `,Acme,M${i}`}`);
    const catalog = kind === 'catalog' ? await importFile(engineer, rows.join('\n')) : null;
    let running: Promise<{ status: number }> | undefined;
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Part" WHERE id = ${low.id}::int FOR SHARE`;
        running = Promise.resolve(catalog ? catalog.commit() : itemFile(engineer, rows.join('\n')));
        await somebodyWaits();
        await tx.$queryRaw`SELECT id FROM "Part" WHERE id = ${high.id}::int FOR SHARE NOWAIT`;
      },
      { timeout: 15000 }
    );
    expect((await running!).status).toBeLessThan(300);
    expect((await prisma.part.findUniqueOrThrow({ where: { id: high.id } })).name).toBe('New 0');
  });

  it('creates the part on no track when the track is deleted or switched off meanwhile', async () => {
    const [track] = (await admin.get('/api/part-tracks')).body as Track[];
    const during = async (change: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
      let running: Promise<{ status: number; body: { id: number } }> | undefined;
      await prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM "PartTrack" WHERE id = ${track.id}::int FOR UPDATE`;
          await change(tx);
          running = Promise.resolve(engineer.post('/api/parts', { name: 'Late', category: 'MECHANICAL' }));
          await somebodyWaits();
        },
        { timeout: 15000 }
      );
      const res = await running!;
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(await stageOf(res.body.id)).toBeNull();
    };
    await during((tx) => tx.partTrack.update({ where: { id: track.id }, data: { active: false } }));
    await prisma.partTrack.update({ where: { id: track.id }, data: { active: true } });
    await during((tx) => tx.partTrack.delete({ where: { id: track.id } }));
  });

  it('leaves parts with a released history alone', async () => {
    const old = await createReleasedPart({ createdById: engineer.id, category: PartCategory.ELECTRICAL });
    await engineer.patch(`/api/parts/${old.id}`, { category: 'MECHANICAL' });
    expect(await stageOf(old.id)).toBeNull();
  });
});

describe('moving along the track (PS2)', () => {
  it('goes one stage at a time, and records who and when', async () => {
    const track = await makeTrack(SIMPLE);
    const part = await newPart();
    const skip = await advance(part.id, { toStageId: track.stages[2].id });
    expect(skip.status).toBe(409);
    expect(skip.body.error).toMatch(/go through Prototype/);

    const res = await advance(part.id, { reason: 'ready' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.current.name).toBe('Prototype');
    expect(res.body.history[0]).toMatchObject({
      kind: 'ADVANCE', from: 'Concept', to: 'Prototype', reason: 'ready', by: { name: 'Eve Engineer' },
    });
    await advance(part.id);
    const end = await advance(part.id);
    expect(end.status).toBe(409);
    expect(end.body.error).toMatch(/last stage/);
  });

  it('allows a stage marked reachable from any stage, and lists it', async () => {
    const track = await makeTrack([...SIMPLE, { name: 'Retired', fromAnyStage: true }]);
    const part = await newPart();
    const retired = track.stages[3];
    expect((await view(part.id)).shortcuts).toEqual([{ id: retired.id, name: 'Retired' }]);
    expect((await advance(part.id, { toStageId: retired.id })).body.current.name).toBe('Retired');
  });

  it('goes back with a reason, and not without one', async () => {
    const track = await makeTrack(SIMPLE);
    const part = await newPart();
    await advance(part.id);
    const back = { toStageId: track.stages[0].id };
    expect((await engineer.post(`/api/parts/${part.id}/stage/return`, back)).status).toBe(400);
    const res = await engineer.post(`/api/parts/${part.id}/stage/return`, { ...back, reason: 'redesign' });
    expect(res.status).toBe(200);
    expect(res.body.current.name).toBe('Concept');
  });

  it('does not let an engineer step back out of a no-release stage', async () => {
    const track = await makeTrack([{ name: 'Live' }, { name: 'Retired', releasesAllowed: false }]);
    const part = await newPart();
    await advance(part.id);
    const body = { toStageId: track.stages[0].id, reason: 'oops' };
    expect((await engineer.post(`/api/parts/${part.id}/stage/return`, body)).status).toBe(403);
    expect((await admin.post(`/api/parts/${part.id}/stage/return`, body)).status).toBe(200);
  });

  it('lets one of two people pressing at once through', async () => {
    await makeTrack(SIMPLE);
    const part = await newPart();
    // Both asked for "the next stage" from Concept by name, so the loser must not land in Production.
    const target = (await view(part.id)).next.stage.id;
    const results = await Promise.all([
      advance(part.id, { toStageId: target }),
      advance(part.id, { toStageId: target }, admin),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await stageOf(part.id)).toBe('Prototype');
  });
});

describe('entry checks (PS3)', () => {
  const withCheck = (check: object): Stage[] => [{ name: 'A' }, { name: 'B', checks: [check] }];

  it('refuses while a blocking check fails, and warns when it is not blocking', async () => {
    const track = await makeTrack(withCheck({ kind: 'HAS_RELEASED_REVISION' }));
    const part = await newPart();
    const res = await advance(part.id);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('Cannot move: no revision of this part is released');
    expect((await view(part.id)).next.ready).toBe(false);

    await admin.put(
      `/api/part-tracks/${track.id}`,
      definition([
        { id: track.stages[0].id, name: 'A' },
        { id: track.stages[1].id, name: 'B', checks: [{ kind: 'HAS_RELEASED_REVISION', blocking: false }] },
      ])
    );
    const again = await advance(part.id);
    expect(again.status).toBe(200);
    // PS10 — the part is there, and the screen still says what is missing.
    expect(again.body.unmet.map((c: { kind: string }) => c.kind)).toEqual(['HAS_RELEASED_REVISION']);
  });

  it('asks for released children, naming only the ones the reader may see (PS12)', async () => {
    await makeTrack(withCheck({ kind: 'BOM_CHILDREN_RELEASED' }));
    const part = await newPart();
    const open = await createPart({ createdById: engineer.id, partNumber: 'OPEN-1' });
    const secret = await createPart({ createdById: admin.id, partNumber: 'SECRET-1' });
    await restrict(secret.id, admin.id);
    await addBomLine({ parentRevisionId: part.revisionId, childPartId: open.id });
    await addBomLine({ parentRevisionId: part.revisionId, childPartId: secret.id });
    const res = await advance(part.id);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/OPEN-1/);
    expect(res.body.error).not.toMatch(/SECRET-1/);
    expect(JSON.stringify(await view(part.id))).not.toMatch(/SECRET-1/);

    await prisma.partRevision.updateMany({
      where: { partId: { in: [open.id, secret.id] } },
      data: { lifecycle: Lifecycle.RELEASED },
    });
    expect((await advance(part.id)).status).toBe(200);
  });

  it('asks for a compliance declaration, not merely a row', async () => {
    await makeTrack(withCheck({ kind: 'COMPLIANCE_DECLARED', regulation: 'ROHS' }));
    const part = await newPart();
    const row = await prisma.partCompliance.create({
      data: { partId: part.id, regulation: Regulation.ROHS, status: 'UNKNOWN' },
    });
    expect((await advance(part.id)).status).toBe(409);
    await prisma.partCompliance.update({
      where: { id: row.id },
      data: { status: 'EXEMPT', expiresAt: new Date(Date.now() - 86400000) },
    });
    expect((await advance(part.id)).status).toBe(409);
    await prisma.partCompliance.update({ where: { id: row.id }, data: { status: 'COMPLIANT' } });
    expect((await advance(part.id)).status).toBe(200);
  });

  it('asks for a document of a category', async () => {
    await makeTrack(withCheck({ kind: 'DOCUMENT_PRESENT', documentCategory: 'DRAWING' }));
    const part = await newPart();
    const spec = await prisma.document.create({
      data: { docNumber: 'D-1', title: 'x', category: DocumentCategory.SPECIFICATION, createdById: engineer.id },
    });
    await prisma.documentLink.create({ data: { documentId: spec.id, partId: part.id } });
    expect((await advance(part.id)).status).toBe(409);
    await prisma.document.update({ where: { id: spec.id }, data: { category: DocumentCategory.DRAWING } });
    expect((await advance(part.id)).status).toBe(200);
  });

  it('asks for required attributes and for no open NCR', async () => {
    await makeTrack([
      { name: 'A' },
      { name: 'B', checks: [{ kind: 'REQUIRED_ATTRIBUTES' }, { kind: 'NO_OPEN_NCR' }] },
    ]);
    const part = await newPart();
    const def = await admin.post('/api/attribute-defs', {
      category: 'MECHANICAL', name: 'material', label: 'Material', type: 'TEXT', required: true,
    });
    expect(def.status, JSON.stringify(def.body)).toBe(201);
    const ncr = await engineer.post('/api/ncrs', {
      title: 'Cracked', description: 'x', severity: 'MAJOR', partRevisionId: part.revisionId,
    });
    expect(ncr.status, JSON.stringify(ncr.body)).toBe(201);
    const res = await advance(part.id);
    expect(res.body.error).toMatch(/Material.*1 open NCR/);
  });
});

describe('approvals (PS4, PS5)', () => {
  const approvals = (...steps: object[]): Stage[] => [
    { name: 'Design' },
    { name: 'Pilot', checks: [{ kind: 'HAS_RELEASED_REVISION', blocking: true }], approvals: steps },
    { name: 'Production' },
  ];
  const released = async () => {
    const part = await newPart();
    await prisma.partRevision.update({ where: { id: part.revisionId }, data: { lifecycle: Lifecycle.RELEASED } });
    return part;
  };
  const inbox = async (client: Client) =>
    (await client.get('/api/my-work')).body.pendingStageApprovals as { taskId: number; stepName: string; toStage: string }[];

  it('waits, appears in the approver’s inbox, then moves', async () => {
    await makeTrack(approvals({ name: 'Management', role: 'ADMIN' }));
    const part = await released();
    const res = await advance(part.id);
    expect(res.status).toBe(200);
    expect(res.body.current.name).toBe('Design');
    expect(res.body.pending).toMatchObject({ toStage: 'Pilot', myTaskId: null, canWithdraw: true });
    expect(res.body.pending.waitingFor.map((u: { name: string }) => u.name)).toEqual(['Ada Admin']);
    expect((await advance(part.id)).status).toBe(409);

    const [entry] = await inbox(admin);
    expect(entry).toMatchObject({ stepName: 'Management', toStage: 'Pilot' });
    expect(await inbox(engineer)).toEqual([]);

    expect((await decide(entry.taskId, engineer)).status).toBe(403);
    const done = await decide(entry.taskId, admin);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.current.name).toBe('Pilot');
    expect(done.body.history[0]).toMatchObject({ by: { name: 'Eve Engineer' }, decisions: [{ user: { name: 'Ada Admin' }, decision: 'APPROVED' }] });
    expect(await inbox(admin)).toEqual([]);
    const note = await prisma.notification.findFirst({ where: { userId: engineer.id, type: 'STAGE_CHANGED' } });
    expect(note).not.toBeNull();
  });

  it('runs the steps in order, ALL meaning everybody', async () => {
    const second = await createAndLogin({ role: Role.ENGINEER });
    const third = await createAndLogin({ role: Role.ENGINEER });
    await makeTrack(
      approvals(
        { name: 'Peers', rule: 'ALL', userIds: [second.id, third.id] },
        { name: 'Management', role: 'ADMIN' }
      )
    );
    const part = await released();
    await advance(part.id);
    expect(await inbox(admin)).toEqual([]);
    const early = await prisma.partStageTask.findFirstOrThrow({ where: { userId: admin.id } });
    expect((await decide(early.id, admin)).status).toBe(409);
    await decide((await inbox(second))[0].taskId, second);
    expect(await inbox(admin)).toEqual([]);
    await decide((await inbox(third))[0].taskId, third);
    await decide((await inbox(admin))[0].taskId, admin);
    expect(await stageOf(part.id)).toBe('Pilot');
  });

  it('completes an ALL step that names the requester, who is not asked', async () => {
    await makeTrack(approvals({ name: 'Both', rule: 'ALL', userIds: [engineer.id, admin.id] }));
    const part = await released();
    await advance(part.id);
    expect(await inbox(engineer)).toEqual([]);
    await decide((await inbox(admin))[0].taskId, admin);
    expect(await stageOf(part.id)).toBe('Pilot');
  });

  it('asks the requester when there is nobody else', async () => {
    await makeTrack(approvals({ name: 'Management', role: 'ADMIN' }));
    const part = await released();
    await advance(part.id, {}, admin);
    await decide((await inbox(admin))[0].taskId, admin);
    expect(await stageOf(part.id)).toBe('Pilot');
  });

  it('keeps an approval when a check has since failed, and finishes on the next press', async () => {
    await makeTrack(approvals({ name: 'Management', role: 'ADMIN' }));
    const part = await released();
    await advance(part.id);
    const [entry] = await inbox(admin);
    await prisma.partRevision.update({ where: { id: part.revisionId }, data: { lifecycle: Lifecycle.IN_WORK } });
    const res = await decide(entry.taskId, admin);
    expect(res.status).toBe(200);
    expect(res.body.pending.approved).toBe(true);
    expect(await stageOf(part.id)).toBe('Design');
    expect(await prisma.notification.count({ where: { userId: engineer.id, type: 'STAGE_APPROVED' } })).toBe(1);

    expect((await advance(part.id)).status).toBe(409);
    await prisma.partRevision.update({ where: { id: part.revisionId }, data: { lifecycle: Lifecycle.RELEASED } });
    const finished = await advance(part.id);
    expect(finished.body.current.name).toBe('Pilot');
    expect(finished.body.pending).toBeNull();
    expect(await prisma.partStageMove.count({ where: { partId: part.id, kind: 'ADVANCE' } })).toBe(1);
  });

  it('stops on a rejection, and can be asked again', async () => {
    await makeTrack(approvals({ name: 'Management', role: 'ADMIN' }));
    const part = await released();
    await advance(part.id);
    const res = await decide((await inbox(admin))[0].taskId, admin, 'reject');
    expect(res.body.pending).toBeNull();
    expect(res.body.history[0].status).toBe('REJECTED');
    expect((await advance(part.id)).body.pending).not.toBeNull();
  });

  it('is withdrawn by the requester or an administrator, nobody else', async () => {
    await makeTrack(approvals({ name: 'Management', role: 'ADMIN' }));
    const part = await released();
    const other = await createAndLogin({ role: Role.ENGINEER });
    await advance(part.id);
    expect((await other.post(`/api/parts/${part.id}/stage/withdraw`)).status).toBe(403);
    expect((await engineer.post(`/api/parts/${part.id}/stage/withdraw`)).status).toBe(200);
    expect(await inbox(admin)).toEqual([]);
  });

  it('is not cancelled by somebody else moving the part back', async () => {
    const track = await makeTrack([{ name: 'Idea' }, ...approvals({ name: 'Management', role: 'ADMIN' })]);
    const part = await released();
    await advance(part.id);
    await advance(part.id);
    const other = await createAndLogin({ role: Role.ENGINEER });
    const back = (client: Client) =>
      client.post(`/api/parts/${part.id}/stage/return`, { toStageId: track.stages[0].id, reason: 'x' });
    const refused = await back(other);
    expect([refused.status, refused.body.error]).toEqual([403, expect.stringMatching(/move to Pilot waiting/)]);
    expect((await view(part.id)).pending).not.toBeNull();
    expect((await back(engineer)).status).toBe(200);
    expect(await stageOf(part.id)).toBe('Idea');
  });

  it('shows who rejected a move and why', async () => {
    await makeTrack(approvals({ name: 'Management', role: 'ADMIN' }));
    const part = await released();
    await advance(part.id);
    await decide((await inbox(admin))[0].taskId, admin, 'reject', 'Tolerance is wrong');
    expect((await view(part.id)).history[0].decisions).toEqual([
      { user: { id: admin.id, name: 'Ada Admin' }, decision: 'REJECTED', comment: 'Tolerance is wrong' },
    ]);
    const note = await prisma.notification.findFirstOrThrow({ where: { userId: engineer.id, type: 'STAGE_REJECTED' } });
    expect(note.body).toBe('Tolerance is wrong');
  });

  it('tells nobody about a part they have since lost access to (PS12)', async () => {
    const second = await createAndLogin({ role: Role.ENGINEER });
    await makeTrack(approvals({ name: 'Management', role: 'ADMIN' }, { name: 'Peer', userIds: [second.id] }));
    const part = await released();
    await advance(part.id);
    await restrict(part.id, admin.id);
    await decide((await inbox(admin))[0].taskId, admin);
    expect(await prisma.notification.count({ where: { userId: second.id } })).toBe(0);

    const other = await released();
    await advance(other.id);
    await restrict(other.id, admin.id);
    await decide((await inbox(admin))[0].taskId, admin, 'reject');
    expect(await prisma.notification.count({ where: { userId: engineer.id } })).toBe(0);
  });

  it('blocks deleting the stage it is waiting for', async () => {
    const track = await makeTrack(approvals({ name: 'Management', role: 'ADMIN' }));
    const part = await released();
    await advance(part.id);
    const without = [track.stages[0], track.stages[2]].map(({ id, name }) => ({ id, name }));
    const res = await admin.put(`/api/part-tracks/${track.id}`, definition(without));
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/waiting for approval to move to Pilot/);
  });

  it('never asks somebody who cannot read the part', async () => {
    const outsider = await createUser({ role: Role.ENGINEER, name: 'Otto Outsider' });
    await makeTrack(approvals({ name: 'Peer', userIds: [outsider.id] }));
    const part = await released();
    await restrict(part.id, engineer.id);
    const res = await advance(part.id);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Otto Outsider/);
  });

  it('hides a waiting approval from somebody who has lost access', async () => {
    const peer = await createAndLogin({ role: Role.ENGINEER });
    await makeTrack(approvals({ name: 'Peer', userIds: [peer.id] }));
    const part = await released();
    await advance(part.id);
    const [entry] = await inbox(peer);
    await restrict(part.id, engineer.id);
    expect(await inbox(peer)).toEqual([]);
    expect((await decide(entry.taskId, peer)).status).toBe(404);
  });

  it('cannot be given by an API key', async () => {
    await makeTrack(approvals({ name: 'Management', role: 'ADMIN' }));
    const part = await released();
    await advance(part.id);
    const [entry] = await inbox(admin);
    const key = await admin.post('/api/api-keys', { name: 'bot', scopes: 'write' });
    expect(key.status, JSON.stringify(key.body)).toBe(201);
    const res = await request(app)
      .post(`/api/part-stage-tasks/${entry.taskId}/decision`)
      .set('X-API-Key', key.body.key)
      .send({ decision: 'approve' });
    expect(res.status).toBe(403);
    expect(await stageOf(part.id)).toBe('Design');
  });

  it('counts one of two simultaneous approvals', async () => {
    const second = await createAndLogin({ role: Role.ADMIN });
    await makeTrack(approvals({ name: 'Management', role: 'ADMIN' }));
    const part = await released();
    await advance(part.id);
    const [a] = await inbox(admin);
    const [b] = await inbox(second);
    const results = await Promise.all([decide(a.taskId, admin), decide(b.taskId, second)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await stageOf(part.id)).toBe('Pilot');
  });
});

describe('a stage that forbids releases (PS6)', () => {
  let track: Track;
  beforeEach(async () => {
    track = await makeTrack([{ name: 'Live' }, { name: 'Retired', releasesAllowed: false }]);
  });
  const retiredPart = async () => {
    const part = await newPart();
    await prisma.partRevision.update({ where: { id: part.revisionId }, data: { lifecycle: Lifecycle.IN_REVIEW } });
    expect((await advance(part.id)).status).toBe(200);
    return part;
  };
  const lifecycleOf = async (id: number) =>
    (await prisma.partRevision.findUniqueOrThrow({ where: { id } })).lifecycle;

  it('refuses a single release, and readiness says so first', async () => {
    const part = await retiredPart();
    const ready = (await engineer.get(`/api/revisions/${part.revisionId}/release-readiness`)).body;
    expect(ready.ready).toBe(false);
    expect(ready.blockers.map((b: { kind: string }) => b.kind)).toEqual(['STAGE_FORBIDS_RELEASE']);
    const res = await engineer.post(`/api/revisions/${part.revisionId}/transition`, { action: 'approve' });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe(`Cannot release: ${part.partNumber} is in stage Retired, where revisions cannot be released`);

    await setStage(part.id, track.stages[0].id);
    const ok = await engineer.post(`/api/revisions/${part.revisionId}/transition`, { action: 'approve' });
    expect(ok.status).toBe(200);
  });

  it('refuses a cascade that contains the part, and releases none of it', async () => {
    const child = await retiredPart();
    const top = await createPart({ createdById: engineer.id, lifecycle: Lifecycle.IN_REVIEW });
    await addBomLine({ parentRevisionId: top.revisionId, childPartId: child.id });
    const plan = (await engineer.get(`/api/revisions/${top.revisionId}/release-plan`)).body;
    expect(plan.runnable).toBe(false);
    expect(plan.steps.find((s: { part: { id: number } }) => s.part.id === child.id).blockedBy).toBe('STAGE_FORBIDS_RELEASE');
    expect((await engineer.post(`/api/revisions/${top.revisionId}/release-cascade`, {})).status).toBe(409);
    expect(await lifecycleOf(top.revisionId)).toBe('IN_REVIEW');
  });

  it('refuses a cascade when a part is retired between the plan and the release', async () => {
    const track = (await admin.get('/api/part-tracks')).body[0] as Track;
    const retired = track.stages.find((stage) => stage.releasesAllowed === false)!;
    const child = await createPart({ createdById: engineer.id, lifecycle: Lifecycle.IN_REVIEW });
    const top = await createPart({ createdById: engineer.id, lifecycle: Lifecycle.IN_REVIEW });
    await addBomLine({ parentRevisionId: top.revisionId, childPartId: child.id });
    let running: Promise<{ status: number; body: { error: string } }> | undefined;
    await prisma.$transaction(
      async (tx) => {
        await tx.part.update({
          where: { id: child.id },
          data: { stageId: retired.id, stageEnteredAt: new Date() },
        });
        // Not committed, so the plan still sees a part that can be released.
        running = Promise.resolve(engineer.post(`/api/revisions/${top.revisionId}/release-cascade`, {}));
        await somebodyWaits();
      },
      { timeout: 15000 }
    );
    const res = await running!;
    expect([res.status, res.body.error]).toEqual([409, expect.stringContaining(child.partNumber)]);
    expect(await lifecycleOf(top.revisionId)).toBe('IN_REVIEW');
  });

  /** A change order whose item has a working revision, submitted. */
  const order = async (partId: number) => {
    const ecn = await engineer.post('/api/ecns', { title: 'Change' });
    const item = await engineer.post(`/api/ecns/${ecn.body.id}/items`, { partId });
    await engineer.post(`/api/ecn-items/${item.body.id}/revision`);
    await engineer.post(`/api/ecns/${ecn.body.id}/transition`, { action: 'submit' });
    return ecn.body.id as number;
  };

  it('refuses a change order at approval, and again at release', async () => {
    const part = await createReleasedPart({ createdById: engineer.id });
    await setStage(part.id, track.stages[1].id);
    const blocked = await order(part.id);
    const res = await engineer.post(`/api/ecns/${blocked}/transition`, { action: 'approve' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Cannot approve:.*Retired/);

    // Approved while the stage allowed it, then retired: the release is the gate that counts.
    await setStage(part.id, track.stages[0].id);
    expect((await engineer.post(`/api/ecns/${blocked}/transition`, { action: 'approve' })).status).toBe(200);
    await setStage(part.id, track.stages[1].id);
    const release = await engineer.post(`/api/ecns/${blocked}/transition`, { action: 'release' });
    expect(release.status).toBe(409);
    expect(release.body.error).toMatch(/Cannot release:.*Retired/);
    expect((await prisma.ecn.findUniqueOrThrow({ where: { id: blocked } })).status).toBe('APPROVED');
  });

  it('refuses the final approval of a change order that runs a workflow', async () => {
    const part = await createReleasedPart({ createdById: engineer.id });
    const template = await admin.post('/api/workflow-templates', {
      name: 'Flow', steps: [{ name: 'Sign', rule: 'ANY', role: 'ADMIN' }],
    });
    const ecn = await engineer.post('/api/ecns', { title: 'Change' });
    const item = await engineer.post(`/api/ecns/${ecn.body.id}/items`, { partId: part.id });
    await engineer.post(`/api/ecn-items/${item.body.id}/revision`);
    const sent = await engineer.post(`/api/ecns/${ecn.body.id}/transition`, {
      action: 'submit', workflowTemplateId: template.body.id,
    });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    await setStage(part.id, track.stages[1].id);
    const [task] = (await admin.get('/api/my-work')).body.pendingTasks;
    const res = await admin.post(`/api/workflow-tasks/${task.taskId}/decision`, { decision: 'approve' });
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body.error).toMatch(/Retired/);
  });

  it('makes a part on no track wait for a release of it too (PS7)', async () => {
    const part = await createPart({ createdById: engineer.id });
    // `beforeEach` has made a stage that forbids releases; without one nothing is locked.
    await prisma.$transaction(async (tx) => {
      await assertStagesAllowRelease(tx, [part.id], { id: admin.id, role: Role.ADMIN });
      await expect(
        prisma.$queryRaw`SELECT id FROM "Part" WHERE id = ${part.id}::int FOR NO KEY UPDATE NOWAIT`
      ).rejects.toThrow(/could not obtain lock/);
    });
  });

  it('answers, rather than hanging, when an import holds the part', async () => {
    const part = await newPart();
    await prisma.partRevision.update({ where: { id: part.revisionId }, data: { lifecycle: Lifecycle.IN_REVIEW } });
    const approve = () => engineer.post(`/api/revisions/${part.revisionId}/transition`, { action: 'approve' });
    const whileHeld = <T>(act: () => Promise<T>) =>
      prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Part" WHERE id = ${part.id}::int FOR NO KEY UPDATE`;
          return act();
        },
        { timeout: 15000 }
      );
    const [release, move] = await whileHeld(() => Promise.all([approve(), advance(part.id, {}, admin)]));
    expect([release.status, release.body.error]).toEqual([409, expect.stringMatching(/try again/)]);
    expect([move.status, move.body.error]).toEqual([409, expect.stringMatching(/try again/)]);

    // PS1: with no stage that forbids releases, a release does not even look at the lock.
    await prisma.partStage.updateMany({ data: { releasesAllowed: true } });
    expect((await whileHeld(async () => approve())).status).toBe(200);
  });

  it('never lets a release and a retirement both win', async () => {
    for (let i = 0; i < 5; i += 1) {
      const part = await newPart();
      await prisma.partRevision.update({ where: { id: part.revisionId }, data: { lifecycle: Lifecycle.IN_REVIEW } });
      const [release, move] = await Promise.all([
        engineer.post(`/api/revisions/${part.revisionId}/transition`, { action: 'approve' }),
        advance(part.id, {}, admin),
      ]);
      expect(move.status).toBe(200);
      const revision = await prisma.partRevision.findUniqueOrThrow({ where: { id: part.revisionId } });
      const entered = (await prisma.part.findUniqueOrThrow({ where: { id: part.id } })).stageEnteredAt!;
      if (release.status === 200) expect(revision.releasedAt!.getTime()).toBeLessThanOrEqual(entered.getTime() + 50);
      else expect([release.status, revision.lifecycle]).toEqual([409, 'IN_REVIEW']);
    }
  });
});

describe('what an administrator can do (PS9)', () => {
  it('sets any stage without the checks, with a reason, and cancels what was waiting', async () => {
    const track = await makeTrack([
      { name: 'A' },
      { name: 'B', approvals: [{ name: 'Mgmt', role: 'ADMIN' }] },
      { name: 'C', checks: [{ kind: 'HAS_RELEASED_REVISION' }] },
    ]);
    const part = await newPart();
    await advance(part.id);
    expect((await setStage(part.id, track.stages[2].id, engineer)).status).toBe(403);
    expect((await admin.put(`/api/parts/${part.id}/stage`, { stageId: track.stages[2].id })).status).toBe(400);
    const res = await setStage(part.id, track.stages[2].id);
    expect(res.body.current.name).toBe('C');
    expect(res.body.pending).toBeNull();
    expect(await prisma.partStageMove.count({ where: { partId: part.id, status: PartStageMoveStatus.PENDING } })).toBe(0);
    expect((await setStage(part.id, null)).body.track).toBeNull();
  });

  it('adds existing parts in bulk, skips those on a track, and sends no webhook', async () => {
    const a = await createReleasedPart({ createdById: engineer.id });
    await createReleasedPart({ createdById: engineer.id });
    await createReleasedPart({ createdById: engineer.id, category: PartCategory.ELECTRICAL });
    const track = await makeTrack(SIMPLE);
    expect(track.unplacedCount).toBe(2);
    await prisma.webhook.create({
      data: { name: 'w', url: 'https://example.com', secret: 's', events: 'part.stage_changed', createdById: admin.id },
    });
    const url = `/api/part-tracks/${track.id}/parts`;
    const stageId = track.stages[2].id;
    expect((await engineer.post(url, { stageId })).status).toBe(403);
    expect((await admin.post(url, { stageId, partIds: [a.id] })).body).toEqual({ added: 1, skipped: 0 });
    expect((await admin.post(url, { stageId, partIds: [a.id] })).body).toEqual({ added: 0, skipped: 1 });
    expect((await admin.post(url, { stageId })).body).toEqual({ added: 1, skipped: 0 });
    expect(await prisma.webhookDelivery.count()).toBe(0);
    // The subscription works — the silence above is the bulk add's, not the fixture's.
    await setStage(a.id, track.stages[0].id);
    expect(await prisma.webhookDelivery.count()).toBe(1);
  });
});

describe('who may do what', () => {
  it('counts only the parts the caller can read', async () => {
    await makeTrack(SIMPLE);
    await newPart();
    const hidden = await newPart();
    const unplaced = await newPart();
    await setStage(unplaced.id, null);
    await restrict(hidden.id, admin.id);
    await restrict(unplaced.id, admin.id);
    const counts = async (client: Client) => {
      const [track] = (await client.get('/api/part-tracks')).body as Track[];
      return [track.stages[0].partCount, track.unplacedCount];
    };
    expect(await counts(engineer)).toEqual([1, 0]);
    expect(await counts(admin)).toEqual([2, 1]);
  });

  it('offers setting a stage to an administrator, once there is a track', async () => {
    const part = await newPart('ELECTRICAL');
    expect((await view(part.id, admin)).canAdminister).toBe(false);
    await makeTrack(SIMPLE, { active: false });
    expect(await view(part.id, admin)).toMatchObject({ startable: [], canAdminister: true });
    expect((await view(part.id)).canAdminister).toBe(false);
  });

  it('404s a restricted part and refuses a viewer and a read-only grant', async () => {
    await makeTrack(SIMPLE);
    const part = await newPart();
    const viewer = await createAndLogin({ role: Role.VIEWER });
    expect((await viewer.get(`/api/parts/${part.id}/stage`)).body.canMove).toBe(false);
    expect((await advance(part.id, {}, viewer)).status).toBe(403);

    const reader = await createAndLogin({ role: Role.ENGINEER });
    await restrict(part.id, engineer.id);
    expect((await reader.get(`/api/parts/${part.id}/stage`)).status).toBe(404);
    expect((await advance(part.id, {}, reader)).status).toBe(404);
    await restrict(part.id, reader.id, AclPermission.READ);
    expect((await view(part.id, reader)).canMove).toBe(false);
    expect((await advance(part.id, {}, reader)).status).toBe(403);
    expect(await stageOf(part.id)).toBe('Concept');
  });
});

describe('where else the stage shows', () => {
  it('filters the parts list, including parts on no track', async () => {
    const track = await makeTrack(SIMPLE);
    const on = await newPart();
    const off = await newPart('ELECTRICAL');
    const ids = async (q: string) =>
      (await engineer.get(`/api/parts?stageId=${q}`)).body.items.map((p: { id: number }) => p.id);
    expect(await ids(String(track.stages[0].id))).toEqual([on.id]);
    expect(await ids('none')).toEqual([off.id]);
    expect((await engineer.get('/api/parts?stageId=x')).status).toBe(400);
    const detail = await engineer.get(`/api/parts/${on.id}`);
    expect(detail.body.stage).toEqual({ id: track.stages[0].id, name: 'Concept' });
  });

  it('puts moves on the activity timeline and in the webhook outbox', async () => {
    await makeTrack(SIMPLE);
    await prisma.webhook.create({
      data: { name: 'w', url: 'https://example.com', secret: 's', events: 'part.stage_changed', createdById: admin.id },
    });
    const part = await newPart();
    await advance(part.id);
    const feed = (await engineer.get(`/api/activity?subject=part&id=${part.id}`)).body;
    const stages = feed.entries.filter((e: { kind: string }) => e.kind === 'STAGE_CHANGED');
    expect(stages.map((e: { summary: string }) => e.summary)).toEqual([
      'Stage changed to Prototype', 'Stage changed to Concept',
    ]);
    const sent = await prisma.webhookDelivery.findMany({ where: { event: 'part.stage_changed' } });
    expect(sent.length).toBe(1);
  });

  it('survives a later revision and an obsoleted one (PS10)', async () => {
    await makeTrack(SIMPLE);
    const part = await newPart();
    await advance(part.id);
    await prisma.partRevision.update({ where: { id: part.revisionId }, data: { lifecycle: Lifecycle.OBSOLETE } });
    await addRevision({ partId: part.id, createdById: engineer.id, revision: 'B' });
    expect(await stageOf(part.id)).toBe('Prototype');
  });
});
