#!/usr/bin/env node
/**
 * Collapse duplicate follow rows, once, before upgrading to a schema that makes them unique.
 *
 * WHY THIS EXISTS. `Watch` records "user U follows object O" and carried no unique
 * constraint, while both of its writers assumed one: `POST /watches` is a bare `create`
 * whose catch swallows a unique violation, and the auto-follow in `POST /comments` is a
 * `createMany` with `skipDuplicates`. With nothing to conflict with, neither was idempotent —
 * so every comment its author posted inserted another follow row for the same object, without
 * limit. The schema now declares five uniques, one per subject column, and `prisma db push`
 * cannot build them while duplicates are in the table:
 *
 *     Unique constraint failed on the fields: (`userId`,`partId`)
 *
 * That refusal is PARTLY APPLIED, which is the one thing to know before running this. The
 * indexes are built one at a time in declaration order, so a push that trips on a later
 * subject leaves the earlier constraints in place — measured against a copy of this schema,
 * duplicates on `projectId` alone left `partId`, `ecnId` and `ecrId` constrained and stopped
 * there. Nothing is damaged: every surviving constraint is one that held. Run this script and
 * the push again and the upgrade finishes; both are idempotent.
 *
 * Note what the operator meets FIRST, which is not about duplicates at all: `prisma db push`
 * counts "a unique constraint will be added" as a data-loss warning and refuses even a table
 * with no duplicates in it, with `Error: Use the --accept-data-loss flag …`. The API
 * container's own boot push deliberately carries no such flag (backend/Dockerfile) — it is
 * what stands between a future schema edit and a silently dropped column — so an upgrading
 * instance needs the one-time step in the README's Deployment Notes before the container can
 * come up. A fresh database and one already carrying the constraints both push with no flag,
 * so this is one step, once, and not a change to how the app boots.
 *
 * WHAT IT KEEPS. The LOWEST id of each group — the row written when the user first followed
 * the object, with the `createdAt` of that moment. Keeping the newest would move every
 * follow's date to the last comment its owner happened to write.
 *
 * ONE PASS PER CONSTRAINT, not one over the whole row. Each pass partitions by
 * (`userId`, <subject>) with `WHERE <subject> IS NOT NULL`, which is exactly the set its
 * unique index governs: Postgres treats NULLs as DISTINCT in a unique index, so the part
 * unique never sees a row that follows an ECN. Grouping by all six columns at once would be
 * subtly wrong, because GROUP BY and PARTITION BY treat NULLs as EQUAL — the opposite rule —
 * and a row that names two subjects at once (which no route can write, but nothing in the
 * database forbids) would then be left to fail the push.
 *
 * Dry run by default: it deletes rows, and the operator should see the count first. Pass
 * --apply to perform the deletion. Stop the API before applying, so a comment posted
 * mid-upgrade cannot reintroduce a duplicate between this script and the push.
 *
 *   node scripts/dedupe-watches.js            # report only
 *   node scripts/dedupe-watches.js --apply    # delete
 */
const { PrismaClient } = require('@prisma/client');

/** The five follow subjects, in schema order. Fixed list — never interpolated from input. */
const SUBJECTS = ['partId', 'ecnId', 'ecrId', 'projectId', 'requirementId'];

const apply = process.argv.slice(2).includes('--apply');

if (!process.env.DATABASE_URL) {
  console.error(
    'DATABASE_URL is not set. Point it at the instance being upgraded, e.g.\n' +
      '  DATABASE_URL=postgresql://turboplm:…@localhost:5442/turboplm node scripts/dedupe-watches.js'
  );
  process.exit(1);
}

/** Rows a given unique would reject: every member of a group except its lowest id. */
function duplicateIdsSql(column) {
  return `
    SELECT id FROM (
      SELECT id, row_number() OVER (PARTITION BY "userId", "${column}" ORDER BY id) AS rn
        FROM "Watch"
       WHERE "${column}" IS NOT NULL
    ) ranked WHERE ranked.rn > 1`;
}

async function main() {
  const prisma = new PrismaClient();
  try {
    try {
      await prisma.$queryRawUnsafe('SELECT 1 FROM "Watch" LIMIT 1');
    } catch (err) {
      // 42P01 undefined_table: a database that has never had the schema pushed.
      if (err && typeof err.message === 'string' && /does not exist/.test(err.message)) {
        console.log('No "Watch" table in this database yet — nothing to de-duplicate.');
        return;
      }
      throw err;
    }

    const malformed = await prisma.$queryRawUnsafe(
      `SELECT count(*)::int AS n FROM "Watch" WHERE (${SUBJECTS.map(
        (c) => `CASE WHEN "${c}" IS NULL THEN 0 ELSE 1 END`
      ).join(' + ')}) <> 1`
    );
    if (malformed[0].n > 0) {
      console.warn(
        `WARNING: ${malformed[0].n} row(s) in "Watch" name zero or several subjects, which no ` +
          'route can write. They are left alone — decide what they mean before deleting them, ' +
          'and expect the push to fail if one of them collides with a real follow.'
      );
    }

    let total = 0;
    const perSubject = [];
    for (const column of SUBJECTS) {
      const rows = await prisma.$queryRawUnsafe(
        `SELECT count(*)::int AS n FROM (${duplicateIdsSql(column)}) dup`
      );
      const n = rows[0].n;
      total += n;
      perSubject.push(`${column}: ${n}`);
    }

    if (total === 0) {
      console.log(`No duplicate follows (${perSubject.join(', ')}). Nothing to do.`);
      return;
    }

    console.log(`${total} duplicate follow row(s) — ${perSubject.join(', ')}.`);
    if (!apply) {
      console.log('Dry run. Re-run with --apply to delete them, keeping the earliest of each.');
      return;
    }

    // One transaction for all five: a half-de-duplicated table is a state nothing expects,
    // and the push that follows needs every constraint satisfied at the same instant.
    const deleted = await prisma.$transaction(async (tx) => {
      let n = 0;
      for (const column of SUBJECTS) {
        n += await tx.$executeRawUnsafe(
          `DELETE FROM "Watch" WHERE id IN (${duplicateIdsSql(column)})`
        );
      }
      return n;
    });

    console.log(
      `Deleted ${deleted} duplicate follow row(s). Now apply the schema, once, with the flag ` +
        'the added constraints need:\n  npx prisma db push --skip-generate --accept-data-loss'
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
