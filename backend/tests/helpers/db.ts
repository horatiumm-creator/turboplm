/**
 * Test-database plumbing.
 *
 * A live TurboPLM instance runs from this repo, so the guard below matters more than the
 * reset does: `resetDatabase` truncates every table in the schema, and running it against
 * the application database would destroy production data. Nothing here touches the
 * database until `assertTestDatabase` has proved which one is connected.
 */
import { prisma } from '../../src/lib/prisma';
import { flushAuditWrites } from '../../src/middleware/audit';

let verified = false;

/** Database name in the connection string, or '' when it cannot be parsed. */
function configuredDatabaseName(): string {
  const url = process.env.DATABASE_URL || '';
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  } catch {
    return '';
  }
}

/**
 * Prove the connection points at a throwaway database before anything writes.
 *
 * Checked twice on purpose: the connection string can say one thing while the server
 * resolves another (a pooler, a `PGDATABASE`, a stale env), so the authority is what
 * Postgres reports for the live session.
 */
export async function assertTestDatabase(): Promise<void> {
  if (verified) return;

  const configured = configuredDatabaseName();
  if (!/_test$/.test(configured)) {
    throw new Error(
      `Refusing to touch database "${configured || '<unparseable DATABASE_URL>'}": ` +
        'the test database name must end in "_test".'
    );
  }

  const rows = await prisma.$queryRaw<{ db: string }[]>`SELECT current_database() AS db`;
  const actual = rows[0]?.db ?? '';
  if (!/_test$/.test(actual)) {
    throw new Error(
      `Refusing to touch database "${actual}": the connected database name must end in "_test".`
    );
  }

  const tables = await listTables();
  if (tables.length === 0) {
    throw new Error(
      `Test database "${actual}" has no tables — run "npm run test:db:setup" (prisma db push).`
    );
  }

  verified = true;
}

async function listTables(): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename NOT LIKE '\\_prisma%'`;
  return rows.map((r) => r.tablename);
}

/**
 * Empty every table and restart the id sequences, so each test starts from a known state
 * and ids are comparable across runs. One TRUNCATE keeps it a single round trip and lets
 * CASCADE sort out the foreign keys rather than requiring a hand-maintained delete order.
 */
export async function resetDatabase(): Promise<void> {
  await assertTestDatabase();
  /*
   * Wait for the PREVIOUS test's audit writes before truncating.
   *
   * `auditMiddleware` writes from `res.on('finish')` without awaiting it, so the INSERT
   * routinely outlives the request that caused it. TRUNCATE needs ACCESS EXCLUSIVE on every
   * table while that INSERT still holds ROW SHARE on `User` for its foreign key check, and
   * Postgres resolves the cycle as a deadlock (40P01). The reset then fails in whichever test
   * happens to run next rather than the one that caused it, which is what makes the symptom so
   * misleading: the failure was observed in cbom-mbom.test.ts, whose own code has nothing to do
   * with the audit trail.
   */
  await flushAuditWrites();
  const tables = await listTables();
  const quoted = tables.map((t) => `"public"."${t}"`).join(', ');
  /*
   * Retried, because the flush above covers the routine case and not every case.
   *
   * Other writes are detached the same way and are not tracked: the API-key last-used stamp
   * (src/middleware/apikey.ts), the project, CAPA and service notifications, and document
   * conversion. A test that timed out can leave any of them running. Since TRUNCATE takes
   * ACCESS EXCLUSIVE on every table at once, anything still holding a row lock deadlocks it.
   *
   * A deadlock is by definition resolved by one side giving up, so retrying is the correct
   * response here rather than a papered-over race — and without it one slow test fails, then
   * every test after it fails on a reset that had nothing to do with it, burying the real
   * failure a hundred lines up.
   *
   * Note that `listTables` does not order its results, so TRUNCATE's lock-acquisition order
   * varies between runs. That is why the deadlock is intermittent rather than reliable: the
   * cycle only closes when the tables happen to be locked in the order that crosses the
   * in-flight INSERT.
   */
  for (let attempt = 1; ; attempt += 1) {
    try {
      await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${quoted} RESTART IDENTITY CASCADE`);
      return;
    } catch (err) {
      const message = (err as Error).message;
      if (/deadlock detected|40P01/.test(message) && attempt < 5) {
        await new Promise((resolve) => setTimeout(resolve, 50 * attempt));
        continue;
      }
      throw err;
    }
  }
}

export { prisma };
