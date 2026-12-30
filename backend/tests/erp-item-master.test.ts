/**
 * `GET /erp/items.*` — the revision the item master names.
 *
 * This feed is read by purchasing and MRP, so the revision it names is the one somebody will
 * build to. It used to report the newest RELEASED revision outright, with no regard for
 * effectivity and no column that could have revealed the omission.
 *
 * That was survivable only while nothing could release a future-dated revision in bulk. Since a
 * change order's effectivity date carries onto every revision it releases (rule RM2), the newest
 * released revision and the one in force diverge as a matter of course — and the feed answered
 * with the one nobody should be building yet, months early, which is the precise failure
 * phase-in exists to prevent. Every case below is about that divergence.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { Lifecycle } from '@prisma/client';
import { Client, createAndLogin } from './helpers/api';
import { prisma } from './helpers/db';
import { createPart, createReleasedPart } from './helpers/factories';

let engineer: Client;

beforeEach(async () => {
  engineer = await createAndLogin({ role: 'ENGINEER' });
});

/** The one row of the item master for a part number, from the JSON feed. */
async function itemFor(partNumber: string) {
  const res = await engineer.get('/api/erp/items.json');
  expect(res.status).toBe(200);
  const row = (res.body as { partNumber: string }[]).find((i) => i.partNumber === partNumber);
  expect(row, `no item master row for ${partNumber}`).toBeDefined();
  return row as {
    partNumber: string;
    releasedRevision: string;
    effectiveFrom: string;
    pendingRevision: string;
    pendingEffectiveFrom: string;
    lifecycle: string;
  };
}

/** A second RELEASED revision of an existing part, with the effectivity given. */
async function addReleasedRevision(partId: number, revision: string, effectiveFrom: Date | null) {
  return prisma.partRevision.create({
    data: {
      partId,
      revision,
      lifecycle: Lifecycle.RELEASED,
      createdById: engineer.id,
      releasedAt: new Date(),
      releasedById: engineer.id,
      effectiveFrom,
    },
    select: { id: true },
  });
}

describe('the revision the item master names', () => {
  it('names the revision in force, not the newest released one', async () => {
    const part = await createReleasedPart({ createdById: engineer.id, partNumber: 'ERP-IF-1' });
    await addReleasedRevision(part.id, 'B', new Date('2027-03-01T00:00:00.000Z'));

    const row = await itemFor('ERP-IF-1');
    // Rev A is what the shop floor builds until 1 March 2027.
    expect(row.releasedRevision).toBe('A');
    expect(row.effectiveFrom).toBe('');
    // ...and the change that is coming is visible rather than lost.
    expect(row.pendingRevision).toBe('B');
    expect(row.pendingEffectiveFrom).toBe('2027-03-01T00:00:00.000Z');
  });

  it('names a revision whose date has passed', async () => {
    const part = await createReleasedPart({ createdById: engineer.id, partNumber: 'ERP-IF-2' });
    const past = new Date('2020-01-05T00:00:00.000Z');
    await addReleasedRevision(part.id, 'B', past);

    const row = await itemFor('ERP-IF-2');
    expect(row.releasedRevision).toBe('B');
    expect(row.effectiveFrom).toBe(past.toISOString());
    expect(row.pendingRevision).toBe('');
    expect(row.pendingEffectiveFrom).toBe('');
  });

  it('names a first release that is future-dated, since there is nothing behind it', async () => {
    /*
     * The resolver picks a future-dated release when nothing effective stands behind it, so a
     * part never reads as having no revision. The feed follows it rather than reporting a part
     * with no revision at all — and the pending columns must NOT repeat it, or a planner would
     * read one revision as both current and pending.
     */
    const part = await createPart({ createdById: engineer.id, partNumber: 'ERP-IF-3' });
    await prisma.partRevision.updateMany({
      where: { partId: part.id },
      data: {
        lifecycle: Lifecycle.RELEASED,
        releasedAt: new Date(),
        releasedById: engineer.id,
        effectiveFrom: new Date('2027-03-01T00:00:00.000Z'),
      },
    });

    const row = await itemFor('ERP-IF-3');
    expect(row.releasedRevision).toBe('A');
    expect(row.effectiveFrom).toBe('2027-03-01T00:00:00.000Z');
    expect(row.pendingRevision).toBe('');
  });

  it('leaves the revision blank when nothing is released, rather than naming a draft', async () => {
    // `resolveDisplayRevision`'s last fallback is "any revision at all", which would put an
    // IN_WORK draft in a column called Released Revision. The released subset is what is
    // resolved, so this stays blank.
    await createPart({ createdById: engineer.id, partNumber: 'ERP-IF-4' });

    const row = await itemFor('ERP-IF-4');
    expect(row.releasedRevision).toBe('');
    expect(row.effectiveFrom).toBe('');
    expect(row.pendingRevision).toBe('');
    expect(row.lifecycle).toBe(Lifecycle.IN_WORK);
  });

  it('carries the same four columns in the CSV, in the header order', async () => {
    const part = await createReleasedPart({ createdById: engineer.id, partNumber: 'ERP-IF-5' });
    await addReleasedRevision(part.id, 'B', new Date('2027-03-01T00:00:00.000Z'));

    const res = await engineer.get('/api/erp/items.csv');
    expect(res.status).toBe(200);
    const lines = (res.text as string).trim().split('\n');
    const header = lines[0].split(',');
    expect(header.slice(5, 9)).toEqual([
      'Released Revision',
      'Effective From',
      'Pending Revision',
      'Pending Effective From',
    ]);
    const row = lines.find((l) => l.startsWith('ERP-IF-5,'))!.split(',');
    expect(row.slice(5, 9)).toEqual([
      'A',
      '',
      'B',
      '2027-03-01T00:00:00.000Z',
    ]);
  });
});
