/**
 * The harness's own guarantees.
 *
 * A live TurboPLM instance runs from this repo, so "the tests cannot reach the
 * application database" is itself a property worth asserting — a broken guard would be
 * discovered by data loss otherwise.
 */
import { EventEmitter } from 'events';
import { describe, expect, it } from 'vitest';
import type { Request, Response } from 'express';
import { Role } from '@prisma/client';
import { assertTestDatabaseUrl } from '../vitest.config';
import { prisma } from '../src/lib/prisma';
import { createAndLogin, createUser, loginWithoutPassword, request } from './helpers/api';
import { auditMiddleware, flushAuditWrites } from '../src/middleware/audit';
import { resetDatabase } from './helpers/db';
import { app } from './helpers/api';
import { createPart } from './helpers/factories';

describe('database isolation', () => {
  it('is connected to a database whose name ends in _test', async () => {
    const rows = await prisma.$queryRaw<{ db: string }[]>`SELECT current_database() AS db`;
    expect(rows[0].db).toMatch(/_test$/);
  });

  it('is not connected to the application database', async () => {
    const rows = await prisma.$queryRaw<{ db: string }[]>`SELECT current_database() AS db`;
    expect(rows[0].db).not.toBe('turboplm');
  });

  it('refuses a connection string that does not name a _test database', () => {
    expect(() =>
      assertTestDatabaseUrl('postgresql://turboplm:turboplm@localhost:5442/turboplm')
    ).toThrow(/must end in "_test"/);
    expect(() =>
      assertTestDatabaseUrl('postgresql://turboplm:turboplm@localhost:5442/production')
    ).toThrow(/must end in "_test"/);
    expect(() =>
      assertTestDatabaseUrl('postgresql://turboplm:turboplm@localhost:5442/anything_test')
    ).not.toThrow();
  });

  it('starts every test from an empty schema', async () => {
    const [users, parts, ecns] = await Promise.all([
      prisma.user.count(),
      prisma.part.count(),
      prisma.ecn.count(),
    ]);
    expect({ users, parts, ecns }).toEqual({ users: 0, parts: 0, ecns: 0 });
  });

  it('restarts identity sequences, so generated numbers are deterministic', async () => {
    const user = await createUser();
    const part = await createPart({ createdById: user.id, partNumber: 'SEQ-1' });
    expect(part.id).toBe(1);
  });
});

describe('GET /auth/me — which credential this account can be asked for', () => {
  /*
   * The fact the signing dialog reads, and the reason it is a fact rather than an inference.
   *
   * The dialog chose between a password field and a retyped email with
   * `user.provider !== 'GOOGLE'`, while POST /signatures branches on `passwordHash`. Those
   * two agree only while GOOGLE is the only federated provider. Add a second one — which is
   * what an open-source deployment is most likely to do — and the dialog renders a password
   * field for an account the server will not accept one from: it answers 400 asking for a
   * field that was never shown, and electronic signing becomes unreachable for those users
   * with nothing logged anywhere. `hasPassword` is read off the same column the signature
   * endpoint checks, so it cannot drift from it.
   */
  it('reports hasPassword for a password account', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const res = await client.get('/api/auth/me');
    expect(res.status).toBe(200);
    expect(res.body.hasPassword).toBe(true);
  });

  it('reports hasPassword false for an account that has none', async () => {
    const federated = await createUser({ role: Role.ENGINEER, password: null });
    const row = await prisma.user.findUniqueOrThrow({ where: { id: federated.id } });
    // The fixture models the SSO case: a provider account carries no password hash.
    expect(row.passwordHash).toBeNull();

    const res = await loginWithoutPassword(federated).get('/api/auth/me');
    expect(res.status).toBe(200);
    expect(res.body.hasPassword).toBe(false);
  });
});

describe('app harness', () => {
  it('serves the health endpoint without a session', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });

  it('rejects an unauthenticated API call', async () => {
    const res = await request(app).get('/api/parts');
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('Not authenticated');
  });

  it('issues a working session cookie for each role', async () => {
    for (const role of [Role.ADMIN, Role.ENGINEER, Role.VIEWER]) {
      const client = await createAndLogin({ role });
      const res = await client.get('/api/auth/me');
      expect(res.status).toBe(200);
      expect(res.body.role).toBe(role);
    }
  });
});


/*
 * The audit flush seam.
 *
 * `auditMiddleware` writes the audit row from `res.on('finish')` without awaiting it, so the
 * INSERT outlives the request: by the time an HTTP client has its response, the write may not
 * have landed. That is deliberate in production — nothing should delay a response for the
 * trail — and it cost one intermittent failure a run.
 *
 * `resetDatabase` truncates every table, which needs ACCESS EXCLUSIVE on each, while an
 * in-flight audit INSERT holds ROW SHARE on `User` for its foreign key check. Postgres
 * resolves the cycle as 40P01, and it surfaced as a failed reset in whichever test ran next —
 * once, in cbom-mbom.test.ts, whose own code never touches the audit trail. It is intermittent
 * because `listTables` does not order its results, so the lock order varies between runs.
 *
 * A slot is therefore claimed when a request enters the middleware and released when its write
 * settles; `flushAuditWrites` waits for the set to drain, and `resetDatabase` awaits it.
 *
 * TWO THINGS THESE CASES DO NOT DO, both learned by getting them wrong first:
 *
 * They do not assert through HTTP that "the row is readable straight after the response". That
 * passes WITHOUT the seam — a local Postgres lands the INSERT inside the next query's round
 * trip — so it proves nothing. The slot is driven directly instead.
 *
 * They do not mock `prisma.auditLog.create`. `vi.spyOn` on a Prisma delegate leaves the method
 * broken once restored, so the next real write throws inside the `finish` listener before the
 * promise chain exists, its slot is never released, and every later flush in the process hangs.
 * The suite runs single-threaded, so that corrupts every test file after this one. To hold a
 * write open, the case below takes a real lock on the table and lets Postgres do it.
 */
describe('the audit flush seam', () => {
  /** A `res` the test drives: the middleware only needs the emitter and the status code. */
  function fakeResponse(statusCode: number): Response {
    const res = new EventEmitter() as unknown as Response;
    (res as unknown as { statusCode: number }).statusCode = statusCode;
    return res;
  }

  /** No `user`, so the row's `userId` is null and needs no User to exist. */
  function fakeRequest(method = 'POST'): Request {
    return { method, path: '/ecns', body: {} } as unknown as Request;
  }

  /** Resolves to 'flushed' or 'pending' — never hangs the test. */
  async function raceFlush(ms = 200): Promise<'flushed' | 'pending'> {
    let timer: NodeJS.Timeout;
    const pending = new Promise<'pending'>((resolve) => {
      timer = setTimeout(() => resolve('pending'), ms);
    });
    try {
      return await Promise.race([flushAuditWrites().then(() => 'flushed' as const), pending]);
    } finally {
      clearTimeout(timer!);
    }
  }

  it('claims the slot when the request arrives, not when the write starts', async () => {
    /*
     * Nothing has been emitted, so no write has begun — and the flush must still wait. This is
     * the window the claim-at-entry exists to close: an HTTP client resolves as soon as it has
     * the response, but `finish` fires slightly later on the server, and a caller that drained
     * in between would see an empty set and truncate into a write that was about to start.
     */
    const res = fakeResponse(201);
    auditMiddleware(fakeRequest(), res, () => undefined);
    expect(await raceFlush()).toBe('pending');

    res.emit('close');
    expect(await raceFlush()).toBe('flushed');
  });

  it('waits for a write in flight, and the response closing does not settle it early', async () => {
    /*
     * The write is held open by Postgres rather than by a mock: this transaction holds ACCESS
     * EXCLUSIVE on "AuditLog", so the audit INSERT on another pooled connection blocks until
     * the transaction ends. That is the production failure mode in miniature.
     *
     * `close` is emitted too, right after `finish`, because a normal response emits both in
     * that order. `close` exists only for the abnormal case — a client that disconnects never
     * emits `finish` — so it must not release a slot the write already owns. Releasing it there
     * would reintroduce the deadlock with the seam in place.
     */
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe('LOCK TABLE "AuditLog" IN ACCESS EXCLUSIVE MODE');

        const res = fakeResponse(201);
        auditMiddleware(fakeRequest(), res, () => undefined);
        res.emit('finish');
        res.emit('close');

        expect(await raceFlush()).toBe('pending');
      },
      { timeout: 20_000 }
    );

    // The lock is gone with the transaction, so the INSERT completes and the slot is released.
    expect(await raceFlush()).toBe('flushed');
    const rows = await prisma.auditLog.findMany({ where: { path: '/ecns' } });
    expect(rows).toHaveLength(1);
    expect(rows[0].userId).toBeNull();
  });

  it('releases a refused request, which records nothing', async () => {
    const res = fakeResponse(400);
    auditMiddleware(fakeRequest(), res, () => undefined);
    res.emit('finish');

    expect(await raceFlush()).toBe('flushed');
    expect(await prisma.auditLog.findMany()).toEqual([]);
  });

  it('claims nothing for a read', async () => {
    const res = fakeResponse(200);
    auditMiddleware(fakeRequest('GET'), res, () => undefined);
    res.emit('finish');

    expect(await raceFlush()).toBe('flushed');
    expect(await prisma.auditLog.findMany()).toEqual([]);
  });

  it('lets the reset truncate straight after a real mutating request', async () => {
    const engineer = await createAndLogin();
    expect((await engineer.post('/api/ecns', { title: 'A change' })).status).toBe(201);

    // The deadlock's shape, end to end: truncate with an audit INSERT possibly still in flight.
    // Last in the file, because it leaves every table empty.
    await expect(resetDatabase()).resolves.toBeUndefined();
    expect(await prisma.auditLog.findMany()).toEqual([]);
  });
});
