/**
 * Risk register — design and process FMEA, and the two rules routes/risk.ts says it exists to
 * hold. Each group below is one of those rules, asserted against the path that would break it.
 *
 *  A. RPN IS COMPUTED, NEVER STORED, AND NEVER REPORTED ALONE. Every response carries severity,
 *     occurrence, detection AND their product; the register publishes its precedence in
 *     `ordering` and prints the values it used on the row it placed (`sortKey`); and the sort is
 *     by SEVERITY FIRST, so 10x2x2 outranks 2x10x2 although both are 40. That pair is the whole
 *     argument for not ranking by RPN, so it is built and asserted rather than described. The
 *     ordering is also asserted to happen in SQL BEFORE paging: page 1 of a register that sorted
 *     an already-paged slice would not be the most severe rows, and nothing on the screen would
 *     say so.
 *  B. A MITIGATION MAY LOWER OCCURRENCE OR DETECTION, NEVER SEVERITY — refused from both sides,
 *     because raising the risk's severity above a recorded residual reaches the same forbidden
 *     state by moving the other number. NO DATABASE CONSTRAINT STANDS BEHIND THIS RULE, or
 *     behind any rule in this file: this build applies the schema with `prisma db push` and
 *     keeps no migration files, so it has no CHECK constraints at all. The routes and these
 *     tests are the only thing holding every rule here, which is why they assert the refusal
 *     AND that nothing was written.
 *
 * Plus the three things this register must never do: infer "unchanged" from a blank residual,
 * report a residual drawn from half-finished work, and drop the rows a caller holds no grant
 * for — which would answer "no severity-9 risks" when there is one.
 */
import { describe, expect, it } from 'vitest';
import { AclPermission, MitigationState, RiskKind, RiskStatus, Role } from '@prisma/client';
import { Client, createAndLogin, createUser, login } from './helpers/api';
import { prisma } from './helpers/db';
import { createPart } from './helpers/factories';

// ---------------------------------------------------------------------------
// Fixtures — written straight to the database
// ---------------------------------------------------------------------------

let seq = 0;

/**
 * A risk row, written directly.
 *
 * Nothing here goes through POST /risks: a test about the register's ordering must not first
 * have to satisfy the creation endpoint's validation, and the residual states rule B is about
 * (a residual recorded against a severity that later moved) are reachable only by writing them.
 *
 * `RSK-F<n>` deliberately does not match `^RSK-(\d+)$`, the pattern `nextNumber` seeds its
 * counter from, so a fixture cannot move the numbers POST /risks hands out in the same test.
 */
async function seedRisk(options: {
  createdById: number;
  severity: number;
  occurrence: number;
  detection: number;
  kind?: RiskKind;
  status?: RiskStatus;
  title?: string;
  partId?: number;
  projectId?: number;
  requirementId?: number;
  ownerId?: number;
}): Promise<{ id: number; riskNumber: string }> {
  seq += 1;
  return prisma.risk.create({
    data: {
      riskNumber: `RSK-F${seq}`,
      kind: options.kind ?? RiskKind.DESIGN,
      title: options.title ?? `Seeded failure mode ${seq}`,
      failureMode: 'Retaining ring walks out of its groove',
      effect: 'Shaft migrates axially and the coupling lets go',
      cause: 'Groove depth at the bottom of tolerance',
      severity: options.severity,
      occurrence: options.occurrence,
      detection: options.detection,
      status: options.status ?? RiskStatus.OPEN,
      partId: options.partId ?? null,
      projectId: options.projectId ?? null,
      requirementId: options.requirementId ?? null,
      ownerId: options.ownerId ?? null,
      createdById: options.createdById,
    },
    select: { id: true, riskNumber: true },
  });
}

/**
 * A mitigation row, written directly — including the states and residuals the route refuses to
 * write, which is the only way to prove what the route is standing between.
 *
 * A DONE fixture carries its completion stamp, because the route never produces a DONE
 * mitigation without one and a fixture that did would be testing a state the product cannot
 * reach.
 */
async function seedMitigation(options: {
  riskId: number;
  createdById: number;
  state?: MitigationState;
  description?: string;
  residualSeverity?: number;
  residualOccurrence?: number;
  residualDetection?: number;
  requirementId?: number;
  ecnId?: number;
  documentId?: number;
}): Promise<{ id: number }> {
  seq += 1;
  const done = (options.state ?? MitigationState.PLANNED) === MitigationState.DONE;
  return prisma.riskMitigation.create({
    data: {
      riskId: options.riskId,
      description: options.description ?? `Seeded mitigation ${seq}`,
      state: options.state ?? MitigationState.PLANNED,
      residualSeverity: options.residualSeverity ?? null,
      residualOccurrence: options.residualOccurrence ?? null,
      residualDetection: options.residualDetection ?? null,
      requirementId: options.requirementId ?? null,
      ecnId: options.ecnId ?? null,
      documentId: options.documentId ?? null,
      completedAt: done ? new Date('2026-02-01T00:00:00.000Z') : null,
      completedById: done ? options.createdById : null,
      createdById: options.createdById,
    },
    select: { id: true },
  });
}

/** Rule X1: the first grant closes the item to everybody it does not name. */
async function restrictPartTo(partId: number, userIds: number[], grantedById: number) {
  for (const userId of userIds) {
    await prisma.partAcl.create({
      data: { partId, userId, permission: AclPermission.READ, grantedById },
    });
  }
}

async function restrictProjectTo(projectId: number, userIds: number[], grantedById: number) {
  for (const userId of userIds) {
    await prisma.projectAcl.create({
      data: { projectId, userId, permission: AclPermission.READ, grantedById },
    });
  }
}

async function createProject(options: { createdById: number; code: string; name: string }) {
  return prisma.project.create({
    data: {
      code: options.code,
      name: options.name,
      ownerId: options.createdById,
      createdById: options.createdById,
    },
    select: { id: true, code: true },
  });
}

/** The body POST /risks needs, so a test can vary one field and nothing else. */
function riskBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: RiskKind.DESIGN,
    title: 'Bearing seizes in service',
    failureMode: 'Grease migrates out of the housing',
    effect: 'Rotor locks at speed and the shaft shears',
    severity: 5,
    occurrence: 4,
    detection: 2,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Response shapes
// ---------------------------------------------------------------------------

interface ScoreBody {
  severity: number;
  occurrence: number;
  detection: number;
  rpn: number;
}
interface ResidualBody {
  severity: number | null;
  occurrence: number | null;
  detection: number | null;
  rpn: number | null;
}
interface RefBody {
  id: number | null;
  redacted?: true;
  [field: string]: unknown;
}
interface MitigationBody {
  id: number;
  description: string;
  state: MitigationState;
  requirement: RefBody | null;
  ecn: RefBody | null;
  document: RefBody | null;
  residual: ResidualBody;
  residualState: 'RE_SCORED' | 'PARTIALLY_RE_SCORED' | 'NOT_RE_SCORED';
  completedAt: string | null;
  completedBy: { id: number; name: string } | null;
}
interface RiskBody {
  id: number;
  riskNumber: string;
  status: RiskStatus;
  title: string;
  score: ScoreBody;
  sortKey: { severity: number; rpn: number; occurrence: number };
  part: RefBody | null;
  project: RefBody | null;
  mitigationCount: number;
  mitigations: MitigationBody[];
  residual: {
    mitigations: number;
    done: number;
    abandoned: number;
    outstanding: number;
    reScored: number;
    partiallyReScored: number;
    notReScored: number;
    doneNotReScored: number;
    lowest: (ScoreBody & { mitigationId: number }) | null;
  };
  notes: string[];
}
interface RegisterBody {
  items: RiskBody[];
  total: number;
  page: number;
  pageSize: number;
  ordering: string[];
  counts: { redactedParts: number; redactedProjects: number };
  notes: string[];
}

// ---------------------------------------------------------------------------
// Rule A — three numbers and their product, never one score
// ---------------------------------------------------------------------------

describe('rule A: RPN is computed, never stored, and never reported alone', () => {
  it('carries all four numbers on create, detail, register and patch', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    const part = await createPart({ createdById: engineer.id });

    const created = await engineer.post('/api/risks', riskBody({ partId: part.id }));
    expect(created.status).toBe(201);
    // `toEqual` rather than four `toBe`s on purpose: a response that reported the product
    // without the inputs — or an input without the product — must fail this.
    expect((created.body as RiskBody).score).toEqual({
      severity: 5,
      occurrence: 4,
      detection: 2,
      rpn: 40,
    });
    const id = (created.body as RiskBody).id;

    const detail = await engineer.get(`/api/risks/${id}`);
    expect((detail.body as RiskBody).score).toEqual({
      severity: 5,
      occurrence: 4,
      detection: 2,
      rpn: 40,
    });
    // The values the sort used, printed on the row it placed, so a reader can see WHICH input
    // put the row where it is instead of being handed a single number that hides all three.
    expect((detail.body as RiskBody).sortKey).toEqual({ severity: 5, rpn: 40, occurrence: 4 });

    const register = await engineer.get('/api/risks');
    const row = (register.body as RegisterBody).items.find((item) => item.id === id);
    expect(row?.score).toEqual({ severity: 5, occurrence: 4, detection: 2, rpn: 40 });
    expect(row?.sortKey).toEqual({ severity: 5, rpn: 40, occurrence: 4 });

    const patched = await engineer.patch(`/api/risks/${id}`, { occurrence: 9 });
    expect(patched.status).toBe(200);
    // Nothing was recomputed and nothing had to be: the product is a multiplication performed
    // on read, so editing one input cannot leave a stale total behind.
    expect((patched.body as RiskBody).score).toEqual({
      severity: 5,
      occurrence: 9,
      detection: 2,
      rpn: 90,
    });
    expect((patched.body as RiskBody).sortKey.rpn).toBe(90);
  });

  it('multiplies on read, so a change no endpoint made still reports the right product', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    const risk = await seedRisk({
      createdById: engineer.id,
      severity: 5,
      occurrence: 4,
      detection: 2,
    });

    // Moved behind the route's back. A cached or stored total would answer 40 for ever, and
    // the wrongness would be invisible on exactly the screen that decides what to fix first.
    await prisma.risk.update({ where: { id: risk.id }, data: { occurrence: 9 } });

    const res = await engineer.get(`/api/risks/${risk.id}`);
    expect((res.body as RiskBody).score.rpn).toBe(90);

    // And there is nowhere for a total to be stored: no column on either table whose name
    // mentions it, so no reader can be handed a score the inputs do not add up to.
    const columns = await prisma.$queryRaw<{ column_name: string }[]>`
      SELECT "column_name" FROM "information_schema"."columns"
      WHERE "table_schema" = 'public' AND "table_name" IN ('Risk', 'RiskMitigation')`;
    const names = columns.map((column) => column.column_name);
    // Asserted first, because a query that returned nothing would make the next line pass
    // while proving nothing at all.
    expect(names).toContain('severity');
    expect(names).toContain('residualSeverity');
    expect(names.filter((name) => /rpn/i.test(name))).toEqual([]);
  });

  it('ranks 10x2x2 above 2x10x2 although both are 40', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    // The safety consequence is created FIRST, so it holds the LOWER id — and the register's
    // final tiebreaker is id DESC. An implementation that ordered by id alone would therefore
    // put the nuisance first, which is what makes this assertion bite.
    const safety = await seedRisk({
      createdById: engineer.id,
      severity: 10,
      occurrence: 2,
      detection: 2,
      title: 'Rotor burst releases a blade',
    });
    const nuisance = await seedRisk({
      createdById: engineer.id,
      severity: 2,
      occurrence: 10,
      detection: 2,
      title: 'Trim panel squeaks',
    });

    const res = await engineer.get('/api/risks');
    expect(res.status).toBe(200);
    const register = res.body as RegisterBody;
    expect(register.items.map((item) => item.id)).toEqual([safety.id, nuisance.id]);
    // Both products are 40. Ranking by the product would have made these two rows
    // interchangeable, and the second one gets worked second.
    expect(register.items[0].score.rpn).toBe(40);
    expect(register.items[1].score.rpn).toBe(40);
    expect(register.items[0].sortKey).toEqual({ severity: 10, rpn: 40, occurrence: 2 });
    expect(register.items[1].sortKey).toEqual({ severity: 2, rpn: 40, occurrence: 10 });

    // The precedence is published, not implied — and the array is the claim the ORDER BY makes.
    expect(register.ordering).toEqual(['severity', 'rpn', 'occurrence', 'id']);
    const notes = register.notes.join(' ');
    expect(notes).toMatch(/10x2x2/);
    expect(notes).toMatch(/2x10x2/);
    expect(notes).toMatch(/never stored/);
  });

  it('orders in SQL before paging, so page 1 is the most severe rows', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    // Interleaved on purpose: by id ascending page 1 would be severity 4 and 10, by id
    // descending it would be 8 and 2. Neither is the answer, so a register that sorted an
    // already-paged slice in memory cannot pass this.
    for (const severity of [4, 10, 3, 9, 2, 8]) {
      await seedRisk({ createdById: engineer.id, severity, occurrence: 5, detection: 1 });
    }

    const page1 = await engineer.get('/api/risks?page=1&pageSize=2');
    expect(page1.status).toBe(200);
    expect((page1.body as RegisterBody).items.map((item) => item.score.severity)).toEqual([10, 9]);
    // `count(*) OVER ()` rides along on the same statement that took the page, so the total is
    // the size of the whole filtered register rather than of the slice.
    expect((page1.body as RegisterBody).total).toBe(6);
    expect((page1.body as RegisterBody).pageSize).toBe(2);

    const page2 = await engineer.get('/api/risks?page=2&pageSize=2');
    expect((page2.body as RegisterBody).items.map((item) => item.score.severity)).toEqual([8, 4]);

    const past = await engineer.get('/api/risks?page=9&pageSize=2');
    expect((past.body as RegisterBody).items).toEqual([]);
    // Past the end the window function has no row to ride on, so the count is taken separately
    // — with the same filter, or the total would disagree with the page that produced it.
    expect((past.body as RegisterBody).total).toBe(6);
    expect((past.body as RegisterBody).notes.join(' ')).toMatch(/past the end/);
  });
});

// ---------------------------------------------------------------------------
// Rule B — a mitigation may not lower severity, from either side
// ---------------------------------------------------------------------------

describe('rule B: a mitigation may lower occurrence or detection, never severity', () => {
  it('refuses a residual severity below the risk, naming both numbers', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    const risk = await seedRisk({
      createdById: engineer.id,
      severity: 8,
      occurrence: 6,
      detection: 5,
    });

    const res = await engineer.post(`/api/risks/${risk.id}/mitigations`, {
      description: 'Borescope inspection at every 500 h',
      residualSeverity: 3,
      residualOccurrence: 2,
      residualDetection: 2,
    });

    // 409 and not 400: 3 is a well-formed score inside the range. What is refused is the
    // business rule, so the status has to say "your request was understood and declined".
    expect(res.status).toBe(409);
    expect(res.body.error).toContain(`Residual severity 3 is below risk ${risk.riskNumber}`);
    expect(res.body.error).toContain('severity of 8');
    expect(res.body.error).toMatch(/never severity/);
    // There is NO database constraint behind this rule — a cross-row rule could not be a CHECK
    // anyway, and this build has no CHECK constraints to begin with. This route is its only
    // enforcement point: delete the check and the row below is written with nothing objecting.
    expect(await prisma.riskMitigation.count({ where: { riskId: risk.id } })).toBe(0);
  });

  it('refuses the same thing on a patch, and leaves the stored residual alone', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    const risk = await seedRisk({
      createdById: engineer.id,
      severity: 9,
      occurrence: 4,
      detection: 4,
    });
    const mitigation = await seedMitigation({ riskId: risk.id, createdById: engineer.id });

    const res = await engineer.patch(`/api/mitigations/${mitigation.id}`, { residualSeverity: 4 });
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('Residual severity 4 is below risk');
    expect(res.body.error).toContain('severity of 9');

    const stored = await prisma.riskMitigation.findUnique({
      where: { id: mitigation.id },
      select: { residualSeverity: true },
    });
    // The refusal is thrown inside the transaction that would have written it, so the whole
    // patch rolls back rather than landing minus the field that was refused.
    expect(stored?.residualSeverity).toBeNull();
  });

  it('allows a mitigation that lowers occurrence and detection, and leaves the risk score alone', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    const risk = await seedRisk({
      createdById: engineer.id,
      severity: 9,
      occurrence: 8,
      detection: 7,
    });

    const res = await engineer.post(`/api/risks/${risk.id}/mitigations`, {
      description: 'Second retaining feature plus 100% dimensional check',
      residualSeverity: 9,
      residualOccurrence: 2,
      residualDetection: 1,
    });
    expect(res.status).toBe(201);
    const detail = res.body as RiskBody;
    expect(detail.mitigations[0].residual).toEqual({
      severity: 9,
      occurrence: 2,
      detection: 1,
      rpn: 18,
    });
    expect(detail.mitigations[0].residualState).toBe('RE_SCORED');
    // The RISK's own score is untouched. A residual is reported BESIDE it, never in its place:
    // the register is ordered by the judgement about the failure mode, which no mitigation
    // changes — and 504 is still what this row is ranked on.
    expect(detail.score).toEqual({ severity: 9, occurrence: 8, detection: 7, rpn: 504 });
    // A mitigation starts PLANNED: it exists before the work does, and `state` is not accepted
    // here at all, so nothing can claim the work is finished on the way in.
    expect(detail.mitigations[0].state).toBe(MitigationState.PLANNED);
    expect(detail.mitigations[0].completedAt).toBeNull();
  });

  it('refuses raising a risk above an already-recorded residual severity', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    const risk = await seedRisk({
      createdById: engineer.id,
      severity: 4,
      occurrence: 5,
      detection: 5,
    });
    // Legal when it was written: residual severity 5 against a risk severity of 4.
    const mitigation = await seedMitigation({
      riskId: risk.id,
      createdById: engineer.id,
      state: MitigationState.DONE,
      residualSeverity: 5,
      residualOccurrence: 2,
      residualDetection: 2,
    });

    const res = await engineer.patch(`/api/risks/${risk.id}`, { severity: 7 });
    // Without this half the rule has a back door: the forbidden state — a mitigation claiming
    // the consequence is less bad than the risk says — is reachable by moving the other number,
    // and a reviewer deciding the effect is worse than first thought is the innocent way in.
    expect(res.status).toBe(409);
    expect(res.body.error).toContain(`Cannot raise risk ${risk.riskNumber} to severity 7`);
    expect(res.body.error).toContain(`${mitigation.id} (residual severity 5)`);
    expect(res.body.error).toMatch(/never severity/);
    expect(res.body.error).toMatch(/Re-score those mitigations/);

    const stored = await prisma.risk.findUnique({
      where: { id: risk.id },
      select: { severity: true },
    });
    expect(stored?.severity).toBe(4);
  });

  it('allows raising the severity when nobody has re-scored, and when only the other two are', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    const risk = await seedRisk({
      createdById: engineer.id,
      severity: 4,
      occurrence: 5,
      detection: 5,
    });
    await seedMitigation({ riskId: risk.id, createdById: engineer.id });
    // A residual with occurrence and detection but no severity: somebody re-scored two of the
    // three, which says nothing about the effect.
    await seedMitigation({
      riskId: risk.id,
      createdById: engineer.id,
      residualOccurrence: 2,
      residualDetection: 2,
    });

    const res = await engineer.patch(`/api/risks/${risk.id}`, { severity: 7 });
    // A blank residual severity is not a low one. The refusal has to be driven by a recorded
    // number — in JavaScript `null < 7` is true, so a filter written in memory over these rows
    // would refuse this patch and leave the severity permanently wrong because two mitigations
    // exist that nobody re-scored.
    expect(res.status).toBe(200);
    expect((res.body as RiskBody).score.severity).toBe(7);
    expect((res.body as RiskBody).score.rpn).toBe(7 * 5 * 5);
  });

  it('allows lowering the severity below a recorded residual', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    const risk = await seedRisk({
      createdById: engineer.id,
      severity: 8,
      occurrence: 5,
      detection: 5,
    });
    await seedMitigation({
      riskId: risk.id,
      createdById: engineer.id,
      state: MitigationState.DONE,
      residualSeverity: 8,
      residualOccurrence: 2,
      residualDetection: 2,
    });

    const res = await engineer.patch(`/api/risks/${risk.id}`, { severity: 3 });
    // The rule is one-directional and the direction matters: a residual ABOVE the risk's
    // severity breaks nothing, so refusing this would block a reviewer who decided the effect
    // is milder than first thought — and leave them editing the row in SQL instead.
    expect(res.status).toBe(200);
    expect((res.body as RiskBody).score.severity).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// A residual is complete, or it is absent — never inferred
// ---------------------------------------------------------------------------

describe('a residual is reported complete only when all three numbers are present', () => {
  it('distinguishes re-scored, partly re-scored and not re-scored, and infers nothing', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    const risk = await seedRisk({
      createdById: engineer.id,
      severity: 6,
      occurrence: 5,
      detection: 4,
    });
    const full = await seedMitigation({
      riskId: risk.id,
      createdById: engineer.id,
      residualSeverity: 6,
      residualOccurrence: 2,
      residualDetection: 2,
    });
    const partial = await seedMitigation({
      riskId: risk.id,
      createdById: engineer.id,
      residualSeverity: 6,
      residualOccurrence: 2,
    });
    const none = await seedMitigation({ riskId: risk.id, createdById: engineer.id });

    const res = await engineer.get(`/api/risks/${risk.id}`);
    const detail = res.body as RiskBody;
    const byId = new Map(detail.mitigations.map((row) => [row.id, row]));

    expect(byId.get(full.id)?.residualState).toBe('RE_SCORED');
    expect(byId.get(full.id)?.residual).toEqual({
      severity: 6,
      occurrence: 2,
      detection: 2,
      rpn: 24,
    });

    expect(byId.get(partial.id)?.residualState).toBe('PARTIALLY_RE_SCORED');
    // The blank is not a zero and it is not the risk's own 4 — it is the absence of a
    // judgement, and a product of two numbers and a blank is not a score.
    expect(byId.get(partial.id)?.residual).toEqual({
      severity: 6,
      occurrence: 2,
      detection: null,
      rpn: null,
    });

    expect(byId.get(none.id)?.residualState).toBe('NOT_RE_SCORED');
    // Nothing is filled in from the risk's 6/5/4. Reading a blank as "unchanged" would be
    // inventing the one judgement nobody made.
    expect(byId.get(none.id)?.residual).toEqual({
      severity: null,
      occurrence: null,
      detection: null,
      rpn: null,
    });

    // Reported as counts rather than as a verdict, because each of these changes what the
    // residual means.
    expect(detail.residual.mitigations).toBe(3);
    expect(detail.residual.reScored).toBe(1);
    expect(detail.residual.partiallyReScored).toBe(1);
    expect(detail.residual.notReScored).toBe(1);
    expect(detail.notes.join(' ')).toMatch(/some but not all three/);
    expect(detail.notes.join(' ')).toMatch(/not a score/);
  });

  it('reports the lowest residual only once nothing is outstanding and every DONE row is re-scored', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    const risk = await seedRisk({
      createdById: engineer.id,
      severity: 5,
      occurrence: 6,
      detection: 6,
    });
    const done = await seedMitigation({
      riskId: risk.id,
      createdById: engineer.id,
      state: MitigationState.DONE,
      residualSeverity: 5,
      residualOccurrence: 2,
      residualDetection: 2,
    });
    const planned = await seedMitigation({ riskId: risk.id, createdById: engineer.id });

    const withOutstanding = await engineer.get(`/api/risks/${risk.id}`);
    const before = withOutstanding.body as RiskBody;
    // One mitigation is done and re-scored, so a residual COULD be computed — and must not be.
    // A residual drawn from a half-finished set is a lower number that reads as an achieved
    // one, which is how these registers get talked down.
    expect(before.residual.lowest).toBeNull();
    expect(before.residual.outstanding).toBe(1);
    expect(before.notes.join(' ')).toMatch(/1 mitigation is still PLANNED or IN_PROGRESS/);
    expect(before.notes.join(' ')).toMatch(/An absent residual is NOT "unchanged"/);

    // ABANDONED is a decision somebody made, not work in progress: it leaves the denominator
    // rather than blocking the residual, and it contributes no residual of its own.
    await prisma.riskMitigation.update({
      where: { id: planned.id },
      data: { state: MitigationState.ABANDONED },
    });

    const res = await engineer.get(`/api/risks/${risk.id}`);
    const after = res.body as RiskBody;
    expect(after.residual.outstanding).toBe(0);
    expect(after.residual.abandoned).toBe(1);
    expect(after.residual.lowest).toEqual({
      severity: 5,
      occurrence: 2,
      detection: 2,
      rpn: 20,
      mitigationId: done.id,
    });
    // It sits beside the risk's own score and never replaces it.
    expect(after.score).toEqual({ severity: 5, occurrence: 6, detection: 6, rpn: 180 });
  });

  it('withholds the lowest residual when a DONE mitigation was never re-scored', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    const risk = await seedRisk({
      createdById: engineer.id,
      severity: 5,
      occurrence: 6,
      detection: 6,
    });
    await seedMitigation({
      riskId: risk.id,
      createdById: engineer.id,
      state: MitigationState.DONE,
      residualSeverity: 5,
      residualOccurrence: 2,
      residualDetection: 2,
    });
    await seedMitigation({
      riskId: risk.id,
      createdById: engineer.id,
      state: MitigationState.DONE,
    });

    const res = await engineer.get(`/api/risks/${risk.id}`);
    const detail = res.body as RiskBody;
    expect(detail.residual.done).toBe(2);
    expect(detail.residual.doneNotReScored).toBe(1);
    // This is the gap that makes a register read better than it is: work recorded as finished
    // with nobody saying what it achieved. Reporting the one score that exists as THE residual
    // would present half the work as all of it.
    expect(detail.residual.lowest).toBeNull();
    expect(detail.notes.join(' ')).toMatch(/1 mitigation was completed without being re-scored/);
  });

  it('withholds the lowest residual when every mitigation was abandoned', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    const risk = await seedRisk({
      createdById: engineer.id,
      severity: 7,
      occurrence: 3,
      detection: 3,
    });
    await seedMitigation({
      riskId: risk.id,
      createdById: engineer.id,
      state: MitigationState.ABANDONED,
    });
    await seedMitigation({
      riskId: risk.id,
      createdById: engineer.id,
      state: MitigationState.ABANDONED,
    });

    const res = await engineer.get(`/api/risks/${risk.id}`);
    const detail = res.body as RiskBody;
    expect(detail.residual.outstanding).toBe(0);
    expect(detail.residual.abandoned).toBe(2);
    // Nothing is outstanding, which is the first condition — and still no residual, because
    // nothing was done. "Nothing outstanding" alone would report a risk whose every mitigation
    // was abandoned as one whose work is complete.
    expect(detail.residual.lowest).toBeNull();
    expect(detail.notes.join(' ')).toMatch(/no mitigation has been completed/);
  });

  it('says the score is the only one there is when a risk has no mitigations', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    const risk = await seedRisk({
      createdById: engineer.id,
      severity: 7,
      occurrence: 3,
      detection: 3,
    });

    const res = await engineer.get(`/api/risks/${risk.id}`);
    const detail = res.body as RiskBody;
    expect(detail.residual).toMatchObject({
      mitigations: 0,
      done: 0,
      outstanding: 0,
      lowest: null,
    });
    expect(detail.notes.join(' ')).toMatch(/no mitigations recorded/);
    expect(detail.notes.join(' ')).toMatch(/the only score this risk has/);
  });

  it('picks the lowest residual by severity first, not by the product', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    const risk = await seedRisk({
      createdById: engineer.id,
      severity: 2,
      occurrence: 9,
      detection: 9,
    });
    // Both residuals are 40, and both are legal: a residual may sit above the risk's severity,
    // only never below it.
    const severe = await seedMitigation({
      riskId: risk.id,
      createdById: engineer.id,
      state: MitigationState.DONE,
      residualSeverity: 10,
      residualOccurrence: 2,
      residualDetection: 2,
    });
    const mild = await seedMitigation({
      riskId: risk.id,
      createdById: engineer.id,
      state: MitigationState.DONE,
      residualSeverity: 2,
      residualOccurrence: 10,
      residualDetection: 2,
    });

    const res = await engineer.get(`/api/risks/${risk.id}`);
    const lowest = (res.body as RiskBody).residual.lowest;
    // The same precedence the register publishes, applied here in memory. Ranked by the
    // product alone these two tie at 40 and the tie falls to occurrence — which would hand
    // back the 10-severity row as the "lowest" residual achieved.
    expect(lowest?.mitigationId).toBe(mild.id);
    expect(lowest).toEqual({
      severity: 2,
      occurrence: 10,
      detection: 2,
      rpn: 40,
      mitigationId: mild.id,
    });
    expect(lowest?.mitigationId).not.toBe(severe.id);
  });
});

// ---------------------------------------------------------------------------
// Scores are 1-10, and the route says so rather than the database
// ---------------------------------------------------------------------------

describe('a score outside 1-10 is refused with a 400 that names the field', () => {
  it('names each of the three inputs', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });

    for (const [field, value] of [
      ['severity', 11],
      ['occurrence', 0],
      ['detection', 2.5],
    ] as const) {
      const res = await engineer.post('/api/risks', riskBody({ [field]: value }));
      // The route is the ONLY thing checking the range. The hosted build has a CHECK
      // constraint behind this one; here there is none, so a 400 that named no field — or a
      // check that was quietly deleted — would not be caught further down.
      expect(res.status).toBe(400);
      expect(res.body.error).toBe(`${field} must be a whole number from 1 to 10`);
    }

    // Nothing in the database stops the out-of-range score being stored, which is why the
    // check above exists and why it is asserted field by field. This build applies the schema
    // with `prisma db push` and keeps no migration files, so it carries no CHECK constraints:
    // the write below succeeds, and an RPN computed from it would be arithmetic on a severity
    // of 11 out of 10.
    const stored = await prisma.risk.create({
      data: {
        riskNumber: 'RSK-NOCHECK-1',
        kind: RiskKind.DESIGN,
        title: 'Out of range',
        failureMode: 'x',
        effect: 'y',
        severity: 11,
        occurrence: 5,
        detection: 5,
        createdById: engineer.id,
      },
      select: { severity: true },
    });
    expect(stored.severity).toBe(11);
  });

  it('names each residual field, and refuses before anything is written', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    const risk = await seedRisk({
      createdById: engineer.id,
      severity: 5,
      occurrence: 5,
      detection: 5,
    });

    for (const field of ['residualSeverity', 'residualOccurrence', 'residualDetection']) {
      const res = await engineer.post(`/api/risks/${risk.id}/mitigations`, {
        description: 'Tighter process control',
        [field]: 0,
      });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe(`${field} must be a whole number from 1 to 10`);
    }
    expect(await prisma.riskMitigation.count({ where: { riskId: risk.id } })).toBe(0);

    // null is not out of range: it is the normal state of a residual nobody has re-scored.
    const ok = await engineer.post(`/api/risks/${risk.id}/mitigations`, {
      description: 'Tighter process control',
      residualSeverity: null,
    });
    expect(ok.status).toBe(201);
    expect((ok.body as RiskBody).mitigations[0].residualState).toBe('NOT_RE_SCORED');
  });
});

// ---------------------------------------------------------------------------
// Closing and deleting — what the record would lose
// ---------------------------------------------------------------------------

describe('a risk with work still owed cannot be closed, and one with a record cannot be deleted', () => {
  it('refuses to close a risk with PLANNED or IN_PROGRESS mitigations, and rolls the rest back', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    const risk = await seedRisk({
      createdById: engineer.id,
      severity: 6,
      occurrence: 4,
      detection: 4,
      title: 'Original title',
    });
    await seedMitigation({ riskId: risk.id, createdById: engineer.id });
    await seedMitigation({
      riskId: risk.id,
      createdById: engineer.id,
      state: MitigationState.IN_PROGRESS,
    });

    const res = await engineer.patch(`/api/risks/${risk.id}`, {
      status: RiskStatus.CLOSED,
      title: 'Renamed in the same request',
    });
    // A closed risk with a mitigation still PLANNED reports the work as finished and as
    // outstanding at once, and the screen showing the closure is not the screen showing the
    // mitigation.
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('2 mitigations is still PLANNED or IN_PROGRESS');
    // Two honest actions, both named: finish it, or record that it is not going to happen.
    expect(res.body.error).toMatch(/Mark each one DONE, or ABANDONED/);

    const stored = await prisma.risk.findUnique({
      where: { id: risk.id },
      select: { status: true, title: true },
    });
    expect(stored?.status).toBe(RiskStatus.OPEN);
    // The refusal is raised inside the transaction that would have written the update, so the
    // rename went with it rather than landing on a risk whose closure was refused.
    expect(stored?.title).toBe('Original title');
  });

  it('closes once every mitigation is DONE or ABANDONED', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    const risk = await seedRisk({
      createdById: engineer.id,
      severity: 6,
      occurrence: 4,
      detection: 4,
    });
    await seedMitigation({
      riskId: risk.id,
      createdById: engineer.id,
      state: MitigationState.DONE,
      residualSeverity: 6,
      residualOccurrence: 1,
      residualDetection: 1,
    });
    await seedMitigation({
      riskId: risk.id,
      createdById: engineer.id,
      state: MitigationState.ABANDONED,
    });

    const res = await engineer.patch(`/api/risks/${risk.id}`, { status: RiskStatus.CLOSED });
    // The refusal above is about outstanding WORK, not about having mitigations at all —
    // otherwise a mitigated risk could never be closed.
    expect(res.status).toBe(200);
    expect((res.body as RiskBody).status).toBe(RiskStatus.CLOSED);
  });

  it('refuses to delete a risk that has mitigations, because the FK would take them with it', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    const risk = await seedRisk({
      createdById: engineer.id,
      severity: 6,
      occurrence: 4,
      detection: 4,
    });
    const mitigation = await seedMitigation({
      riskId: risk.id,
      createdById: engineer.id,
      state: MitigationState.DONE,
      residualSeverity: 6,
      residualOccurrence: 2,
      residualDetection: 2,
    });

    const res = await engineer.delete(`/api/risks/${risk.id}`);
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('it has 1 mitigation recorded against it');
    expect(res.body.error).toMatch(/a record, not a draft/);
    expect(await prisma.risk.count({ where: { id: risk.id } })).toBe(1);
    expect(await prisma.riskMitigation.count({ where: { id: mitigation.id } })).toBe(1);

    // And the cascade the refusal exists for is real: with the route out of the way, deleting
    // the risk takes the residual score, the completion stamp and who recorded it — the half
    // of the register an auditor asks for — without a word.
    await prisma.risk.delete({ where: { id: risk.id } });
    expect(await prisma.riskMitigation.count({ where: { id: mitigation.id } })).toBe(0);
  });

  it('deletes a risk nobody has worked on', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    const risk = await seedRisk({
      createdById: engineer.id,
      severity: 6,
      occurrence: 4,
      detection: 4,
    });

    expect((await engineer.delete(`/api/risks/${risk.id}`)).status).toBe(204);
    expect(await prisma.risk.count({ where: { id: risk.id } })).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Access — redacted on reads, 404 on writes
// ---------------------------------------------------------------------------

describe('the register redacts rather than omits, and refuses writes with 404', () => {
  it('keeps a risk on a restricted part in the register, stripped and counted', async () => {
    const owner = await createUser({ role: Role.ENGINEER });
    const outsider = await createUser({ role: Role.ENGINEER });
    const outsiderClient = await login(outsider);
    const part = await createPart({
      createdById: owner.id,
      partNumber: 'RSK-SECRET-1',
      name: 'Classified impeller',
    });
    const risk = await seedRisk({
      createdById: owner.id,
      partId: part.id,
      severity: 9,
      occurrence: 3,
      detection: 3,
      title: 'Impeller cracks at the hub',
    });
    await restrictPartTo(part.id, [owner.id], owner.id);

    const res = await outsiderClient.get('/api/risks');
    expect(res.status).toBe(200);
    const register = res.body as RegisterBody;
    const row = register.items.find((item) => item.id === risk.id);
    // Dropping it would answer "no severity-9 risks" when there is one, and a reader would
    // draw exactly the wrong conclusion from the absence (rule X4a).
    expect(row).toBeDefined();
    expect(row?.part?.redacted).toBe(true);
    expect(row?.part?.partNumber).toBe('Restricted');
    // Rule PM1a: a real id with a 'Restricted' label still hands a client everything it needs
    // to render the link, and it will.
    expect(row?.part?.id).toBeNull();
    // Dropped, not nulled: the category of a hidden part is real data about a hidden part, and
    // nothing on this response totals it.
    expect(row?.part?.category).toBeUndefined();
    // The score is not redacted. The numbers are the whole point of the row staying.
    expect(row?.score).toEqual({ severity: 9, occurrence: 3, detection: 3, rpn: 81 });
    expect(register.counts.redactedParts).toBe(1);

    const body = JSON.stringify(register);
    expect(body).not.toContain('RSK-SECRET-1');
    expect(body).not.toContain('Classified impeller');
    expect(register.notes.join(' ')).toMatch(/never dropped/);
  });

  it('serves the detail with the part stripped, and says so in the notes', async () => {
    const owner = await createUser({ role: Role.ENGINEER });
    const outsider = await createUser({ role: Role.ENGINEER });
    const outsiderClient = await login(outsider);
    const part = await createPart({
      createdById: owner.id,
      partNumber: 'RSK-SECRET-2',
      name: 'Classified housing',
    });
    const risk = await seedRisk({
      createdById: owner.id,
      partId: part.id,
      severity: 8,
      occurrence: 2,
      detection: 2,
    });
    await restrictPartTo(part.id, [owner.id], owner.id);

    const res = await outsiderClient.get(`/api/risks/${risk.id}`);
    // 200, not 404: reads list and serve every risk row with the restricted identity stripped
    // in place, exactly as the register does — and for the same reason, since a detail that
    // 404'd would make the register's own row unopenable while reporting it as outstanding.
    // Acting on it is the separate question the write gate answers below.
    expect(res.status).toBe(200);
    const detail = res.body as RiskBody;
    expect(detail.part?.redacted).toBe(true);
    expect(detail.part?.id).toBeNull();
    expect(detail.score).toEqual({ severity: 8, occurrence: 2, detection: 2, rpn: 32 });
    expect(detail.notes.join(' ')).toMatch(/part you may not read/);
    expect(JSON.stringify(detail)).not.toContain('RSK-SECRET-2');
  });

  it('404s every write on a risk whose part the caller cannot read, never 403', async () => {
    const owner = await createUser({ role: Role.ENGINEER });
    const outsider = await createUser({ role: Role.ENGINEER });
    const outsiderClient = await login(outsider);
    const part = await createPart({ createdById: owner.id });
    const risk = await seedRisk({
      createdById: owner.id,
      partId: part.id,
      severity: 8,
      occurrence: 2,
      detection: 2,
      title: 'Untouched',
    });
    const mitigation = await seedMitigation({ riskId: risk.id, createdById: owner.id });
    await restrictPartTo(part.id, [owner.id], owner.id);

    // 403 would confirm it exists (rule X3) — and it is answered before any body validation,
    // because a 400 about the body says the same thing.
    expect((await outsiderClient.patch(`/api/risks/${risk.id}`, { severity: 99 })).status).toBe(404);
    expect((await outsiderClient.delete(`/api/risks/${risk.id}`)).status).toBe(404);
    expect(
      (await outsiderClient.post(`/api/risks/${risk.id}/mitigations`, { description: '' })).status
    ).toBe(404);
    // A mitigation is scoped through its risk's anchor: it does not exist either.
    expect(
      (await outsiderClient.patch(`/api/mitigations/${mitigation.id}`, { residualSeverity: 1 }))
        .status
    ).toBe(404);
    expect((await outsiderClient.delete(`/api/mitigations/${mitigation.id}`)).status).toBe(404);

    const stored = await prisma.risk.findUnique({
      where: { id: risk.id },
      select: { title: true },
    });
    expect(stored?.title).toBe('Untouched');
    expect(await prisma.riskMitigation.count({ where: { id: mitigation.id } })).toBe(1);
  });

  it('403s the write once the caller may read the part but not change it', async () => {
    const owner = await createUser({ role: Role.ENGINEER });
    const reader = await createUser({ role: Role.ENGINEER });
    const readerClient = await login(reader);
    const part = await createPart({ createdById: owner.id });
    const risk = await seedRisk({
      createdById: owner.id,
      partId: part.id,
      severity: 8,
      occurrence: 2,
      detection: 2,
    });
    // A READ grant and nothing more. The 404s above were about not being able to READ it; this
    // is the other answer, and the two must not be the same one.
    await restrictPartTo(part.id, [owner.id, reader.id], owner.id);

    expect((await readerClient.get(`/api/risks/${risk.id}`)).status).toBe(200);
    expect((await readerClient.patch(`/api/risks/${risk.id}`, { occurrence: 1 })).status).toBe(403);
  });

  it('404s a partId filter the caller cannot read, before the enums are parsed', async () => {
    const owner = await createUser({ role: Role.ENGINEER });
    const ownerClient = await login(owner);
    const outsider = await createUser({ role: Role.ENGINEER });
    const outsiderClient = await login(outsider);
    const part = await createPart({ createdById: owner.id });
    const risk = await seedRisk({
      createdById: owner.id,
      partId: part.id,
      severity: 8,
      occurrence: 2,
      detection: 2,
    });
    await restrictPartTo(part.id, [owner.id], owner.id);

    // The register discloses that a risk EXISTS on a part the caller may not read — that is the
    // whole reason the rows are redacted rather than dropped. What it never discloses is the
    // part's id, which a filter that answered with rows would confirm.
    expect((await outsiderClient.get(`/api/risks?partId=${part.id}`)).status).toBe(404);
    // And it answers before `kind` is parsed: a 400 raised first would already say the part
    // exists and is readable enough to get that far (rule X3).
    expect(
      (await outsiderClient.get(`/api/risks?partId=${part.id}&kind=NOT_A_KIND`)).status
    ).toBe(404);

    // For the owner the filter is an ordinary filter, and a bad enum is an ordinary 400.
    const ok = await ownerClient.get(`/api/risks?partId=${part.id}`);
    expect((ok.body as RegisterBody).items.map((item) => item.id)).toEqual([risk.id]);
    expect((await ownerClient.get('/api/risks?kind=NOT_A_KIND')).status).toBe(400);
  });

  it('redacts and counts a restricted programme, and 404s the write it anchors', async () => {
    const owner = await createUser({ role: Role.ENGINEER });
    const outsider = await createUser({ role: Role.ENGINEER });
    const outsiderClient = await login(outsider);
    const project = await createProject({
      createdById: owner.id,
      code: 'PRJ-RSK-SECRET',
      name: 'Classified programme',
    });
    // No part: a risk raised at a programme review before any part exists is still a risk, and
    // then the PROJECT is the anchor the write gate uses.
    const risk = await seedRisk({
      createdById: owner.id,
      projectId: project.id,
      severity: 7,
      occurrence: 4,
      detection: 2,
    });
    await restrictProjectTo(project.id, [owner.id], owner.id);

    const res = await outsiderClient.get('/api/risks');
    const register = res.body as RegisterBody;
    const row = register.items.find((item) => item.id === risk.id);
    expect(row).toBeDefined();
    expect(row?.project?.redacted).toBe(true);
    expect(row?.project?.id).toBeNull();
    expect(row?.project?.code).toBe('Restricted');
    expect(register.counts.redactedProjects).toBe(1);
    expect(JSON.stringify(register)).not.toContain('PRJ-RSK-SECRET');

    expect((await outsiderClient.patch(`/api/risks/${risk.id}`, { occurrence: 1 })).status).toBe(
      404
    );
  });

  it('lists and counts a mitigation carried by an ECN or document the caller cannot read', async () => {
    const owner = await createUser({ role: Role.ENGINEER });
    const outsider = await createUser({ role: Role.ENGINEER });
    const outsiderClient = await login(outsider);

    const ecn = await prisma.ecn.create({
      data: { ecnNumber: 'ECN-RSK-SECRET', title: 'Classified change', createdById: owner.id },
      select: { id: true },
    });
    const document = await prisma.document.create({
      data: { docNumber: 'DOC-RSK-SECRET', title: 'Classified evidence', createdById: owner.id },
      select: { id: true },
    });
    const requirement = await prisma.requirement.create({
      data: {
        reqNumber: 'REQ-RSK-1',
        title: 'Retention under vibration',
        statement: 'The ring shall stay in its groove through the vibration schedule.',
        createdById: owner.id,
      },
      select: { id: true },
    });
    await prisma.ecnAcl.create({
      data: { ecnId: ecn.id, userId: owner.id, permission: AclPermission.READ, grantedById: owner.id },
    });
    await prisma.documentAcl.create({
      data: {
        documentId: document.id,
        userId: owner.id,
        permission: AclPermission.READ,
        grantedById: owner.id,
      },
    });

    // The risk itself is unrestricted: what is hidden is only what carries the mitigation.
    const risk = await seedRisk({
      createdById: owner.id,
      severity: 5,
      occurrence: 6,
      detection: 6,
    });
    const mitigation = await seedMitigation({
      riskId: risk.id,
      createdById: owner.id,
      state: MitigationState.DONE,
      ecnId: ecn.id,
      documentId: document.id,
      requirementId: requirement.id,
      residualSeverity: 5,
      residualOccurrence: 2,
      residualDetection: 2,
    });

    const res = await outsiderClient.get(`/api/risks/${risk.id}`);
    expect(res.status).toBe(200);
    const detail = res.body as RiskBody;
    expect(detail.mitigations.map((row) => row.id)).toEqual([mitigation.id]);
    expect(detail.mitigations[0].ecn?.redacted).toBe(true);
    expect(detail.mitigations[0].ecn?.id).toBeNull();
    expect(detail.mitigations[0].ecn?.ecnNumber).toBe('Restricted');
    expect(detail.mitigations[0].document?.redacted).toBe(true);
    expect(detail.mitigations[0].document?.id).toBeNull();
    expect(detail.mitigations[0].document?.docNumber).toBe('Restricted');
    // `Requirement` carries no acls relation, so there is no redacted variant of this ref and
    // none is faked: a stand-in would imply a restriction the model cannot express and the
    // enforcement point does not know about.
    expect(detail.mitigations[0].requirement?.redacted).toBeUndefined();
    expect(detail.mitigations[0].requirement?.reqNumber).toBe('REQ-RSK-1');

    // Counted, not dropped — and the hidden ECN's mitigation still drives the whole residual
    // summary, which is what "counted" has to mean to be worth anything.
    expect(detail.residual.mitigations).toBe(1);
    expect(detail.residual.reScored).toBe(1);
    expect(detail.residual.lowest?.mitigationId).toBe(mitigation.id);
    expect(detail.mitigationCount).toBe(1);

    const body = JSON.stringify(detail);
    expect(body).not.toContain('ECN-RSK-SECRET');
    expect(body).not.toContain('DOC-RSK-SECRET');
    expect(body).not.toContain('Classified evidence');
    expect(detail.notes.join(' ')).toMatch(/change order or a document you may not read/);
  });

  it('refuses every write by a VIEWER and still serves them the register', async () => {
    const engineer = await createAndLogin({ role: Role.ENGINEER });
    const viewer = await createUser({ role: Role.VIEWER });
    const viewerClient = await login(viewer);
    // No part and no project, so no grants exist anywhere and the role rules are the only gate
    // there is — which is the case the route relies on `requireWriteRole` for.
    const risk = await seedRisk({
      createdById: engineer.id,
      severity: 5,
      occurrence: 5,
      detection: 5,
    });
    const mitigation = await seedMitigation({ riskId: risk.id, createdById: engineer.id });

    expect((await viewerClient.post('/api/risks', riskBody({ title: 'Viewer attempt' }))).status).toBe(
      403
    );
    expect((await viewerClient.patch(`/api/risks/${risk.id}`, { severity: 1 })).status).toBe(403);
    expect(
      (await viewerClient.post(`/api/risks/${risk.id}/mitigations`, { description: 'x' })).status
    ).toBe(403);
    expect((await viewerClient.delete(`/api/mitigations/${mitigation.id}`)).status).toBe(403);
    expect((await viewerClient.delete(`/api/risks/${risk.id}`)).status).toBe(403);
    expect(await prisma.risk.count({ where: { title: 'Viewer attempt' } })).toBe(0);
    expect(
      (await prisma.risk.findUnique({ where: { id: risk.id }, select: { severity: true } }))
        ?.severity
    ).toBe(5);

    // Refusing the write is not refusing the view: an FMEA is a document a read-only role is
    // exactly the audience for.
    const read = await viewerClient.get('/api/risks');
    expect(read.status).toBe(200);
    expect((read.body as RegisterBody).items.map((item) => item.id)).toContain(risk.id);

    // And an ENGINEER may change the same unanchored risk, so the 403s above are the role rule
    // and not an item gate that happens to refuse everybody.
    expect((await engineer.patch(`/api/risks/${risk.id}`, { severity: 6 })).status).toBe(200);
  });
});
