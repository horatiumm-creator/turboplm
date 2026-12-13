/**
 * Following an object, and the follow that commenting on one creates — `src/routes/collab.ts`.
 *
 * WHY THIS FILE EXISTS. `Watch` carried no unique constraint, while both of its writers were
 * written as though it did: `POST /watches` is a bare `create` whose catch swallows a unique
 * violation, and the auto-follow inside `POST /comments` is a `createMany` with
 * `skipDuplicates`, which compiles to `ON CONFLICT DO NOTHING`. With nothing to conflict with,
 * neither was idempotent — so following twice inserted a second row, and EVERY COMMENT ITS
 * AUTHOR POSTED inserted another follow row for the same object, without limit. Nothing
 * failed, which is why it went unnoticed: notification audiences de-duplicate in memory, and
 * `WatchToggle` asks `.some(...)` of the list rather than counting it. What grew was the list
 * itself, which every page carrying the control fetches in full.
 *
 * So the assertions here count ROWS, not responses. A response that says `watching: true`
 * proves nothing about this bug — it said that all along. The five uniques the schema now
 * declares are what these cases are really about (rule CL8), and the point of driving them
 * through the HTTP routes rather than asserting on the schema is that it is the writers'
 * reliance on the constraint, not the constraint itself, that was broken.
 *
 * The part/ECN case is not padding either: the subject is one of five nullable columns, so a
 * follow holds NULL in four of them, and Postgres treats NULLs as distinct in a unique index.
 * That is what makes five separate uniques correct rather than one — and what a single unique
 * over the whole tuple would have got wrong.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { Client, createAndLogin } from './helpers/api';
import { prisma } from './helpers/db';
import { createPart } from './helpers/factories';

let engineer: Client;
let colleague: Client;

beforeEach(async () => {
  engineer = await createAndLogin({ role: 'ENGINEER' });
  colleague = await createAndLogin({ role: 'ENGINEER' });
});

/** Every follow row of one person, oldest first. The subject columns come back with them. */
function follows(userId: number) {
  return prisma.watch.findMany({ where: { userId }, orderBy: { id: 'asc' } });
}

async function newPart() {
  return createPart({ createdById: engineer.id });
}

async function comment(as: Client, partId: number, body: string) {
  const res = await as.post('/api/comments', { subject: 'part', id: partId, body });
  expect(res.status).toBe(201);
  return res.body;
}

describe('POST /watches is idempotent in the table, not just in its answer', () => {
  it('leaves one row when the same person follows the same part twice', async () => {
    const part = await newPart();

    const first = await engineer.post('/api/watches', { subject: 'part', id: part.id });
    const second = await engineer.post('/api/watches', { subject: 'part', id: part.id });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body).toEqual({ subject: 'part', id: part.id, watching: true });

    const rows = await follows(engineer.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].partId).toBe(part.id);
  });

  it('keeps the ORIGINAL row rather than replacing it, so the follow keeps its date', async () => {
    const part = await newPart();
    await engineer.post('/api/watches', { subject: 'part', id: part.id });
    const [original] = await follows(engineer.id);

    await engineer.post('/api/watches', { subject: 'part', id: part.id });

    const rows = await follows(engineer.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(original.id);
    expect(rows[0].createdAt.getTime()).toBe(original.createdAt.getTime());
  });

  it('is per person: two people following one part are two rows', async () => {
    const part = await newPart();

    await engineer.post('/api/watches', { subject: 'part', id: part.id });
    await colleague.post('/api/watches', { subject: 'part', id: part.id });

    expect(await follows(engineer.id)).toHaveLength(1);
    expect(await follows(colleague.id)).toHaveLength(1);
  });

  it('is per subject: a part and an ECN are two rows, not a collision on the NULLs', async () => {
    const part = await newPart();
    const ecn = await engineer.post('/api/ecns', { title: 'Tighten the fit' });
    expect(ecn.status).toBe(201);
    const other = await engineer.post('/api/ecns', { title: 'And the finish' });
    expect(other.status).toBe(201);

    for (const body of [
      { subject: 'part', id: part.id },
      { subject: 'ecn', id: ecn.body.id },
      { subject: 'ecn', id: other.body.id },
    ]) {
      expect((await engineer.post('/api/watches', body)).status).toBe(200);
    }

    const rows = await follows(engineer.id);
    expect(rows).toHaveLength(3);
    // Three rows, and all three hold NULL in at least three of the five subject columns.
    expect(rows.filter((r) => r.partId !== null)).toHaveLength(1);
    expect(rows.filter((r) => r.ecnId !== null)).toHaveLength(2);
  });

  it('survives unfollowing and following again', async () => {
    const part = await newPart();

    await engineer.post('/api/watches', { subject: 'part', id: part.id });
    expect((await engineer.delete('/api/watches').send({ subject: 'part', id: part.id })).status).toBe(204);
    expect(await follows(engineer.id)).toHaveLength(0);

    await engineer.post('/api/watches', { subject: 'part', id: part.id });
    expect(await follows(engineer.id)).toHaveLength(1);
  });
});

describe("commenting follows the subject once, however much is said", () => {
  it('leaves one follow after two comments', async () => {
    const part = await newPart();

    await comment(engineer, part.id, 'First thought.');
    await comment(engineer, part.id, 'Second thought.');

    const rows = await follows(engineer.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].partId).toBe(part.id);
  });

  it('leaves one follow after a long conversation, and lists the part once', async () => {
    const part = await newPart();

    const root = await comment(engineer, part.id, 'Can this be a stock size?');
    for (let i = 0; i < 5; i += 1) {
      await comment(engineer, part.id, `Follow-up ${i}.`);
    }
    // A reply is the same write path, and must not add a row of its own either.
    const reply = await engineer.post('/api/comments', {
      subject: 'part',
      id: part.id,
      body: 'Replying to myself.',
      parentId: root.id,
    });
    expect(reply.status).toBe(201);

    expect(await follows(engineer.id)).toHaveLength(1);

    const list = await engineer.get('/api/watches');
    expect(list.status).toBe(200);
    expect(list.body.parts).toHaveLength(1);
    expect(list.body.parts[0].id).toBe(part.id);
  });

  it('does not disturb a follow the person had already made by hand', async () => {
    const part = await newPart();
    await engineer.post('/api/watches', { subject: 'part', id: part.id });
    const [original] = await follows(engineer.id);

    await comment(engineer, part.id, 'Now commenting on it too.');

    const rows = await follows(engineer.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(original.id);
    expect(rows[0].createdAt.getTime()).toBe(original.createdAt.getTime());
  });

  it('follows the commenter, and only the commenter', async () => {
    const part = await newPart();

    await comment(engineer, part.id, 'Mine.');
    await comment(colleague, part.id, 'Mine too.');
    await comment(colleague, part.id, 'Still mine.');

    expect(await follows(engineer.id)).toHaveLength(1);
    expect(await follows(colleague.id)).toHaveLength(1);
  });
});
