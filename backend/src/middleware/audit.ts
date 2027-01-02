import { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';

/**
 * Automatic audit trail: every successful (2xx) mutating /api call is logged with
 * the acting user, method, path, a derived entity reference, and the sanitized
 * request body. Mounted after requireAuth so req.user is set.
 */

/**
 * Body fields whose VALUE must never reach the audit trail.
 *
 * Matched on a normalised name — lower-cased with `_` and `-` removed — and as a SUBSTRING,
 * because the previous version was an exact, case-sensitive, top-level-only set of four
 * literal names and that is not a property anybody can maintain. `clientSecret` did not match
 * `secret`; `apiKey` matched nothing at all. The first endpoint to accept a credential under
 * a name nobody had thought of would have written it, in plaintext, into the one table this
 * product promises never to lose — and `GET /audit` hands `details` straight back to any
 * authenticated caller.
 *
 * Over-redaction is the safe direction here. A field called `tokenCount` losing its value in
 * the audit log costs a reader one lookup; a field called `openai_key` keeping its value costs
 * a user their credential.
 */
const SENSITIVE_SUBSTRING =
  /(password|passwd|secret|token|credential|authorization|accesskey|privatekey)/;

/*
 * ...and anything whose name ENDS in "key", which is the half a substring list keeps missing.
 * `openai_key` normalises to `openaikey`: it contains neither `apikey` nor `accesskey`, so a
 * list of known credential words let it straight through. The next provider will be called
 * something else too.
 *
 * It over-matches a hypothetical `sortKey` or `partKey`, neither of which exists in any body
 * this product accepts, and losing such a value in the trail costs a reader one lookup.
 */
function isSensitiveName(key: string): boolean {
  const normalised = key.toLowerCase().replace(/[_-]/g, '');
  return SENSITIVE_SUBSTRING.test(normalised) || normalised.endsWith('key');
}

/** Nested bodies are walked, but not forever: a cycle or a pathological nest must not hang. */
const MAX_SANITIZE_DEPTH = 6;

/** Path prefix → audit entity type. Longest match wins. */
/*
 * Exported so `audit-acl.test.ts` can assert the ACL filter's type list against the real
 * thing rather than a hand-written copy, in the spirit of rule X7: a list written twice
 * drifts, a list read at runtime cannot.
 */
export const ENTITY_PATTERNS: [RegExp, string][] = [
  [/^\/parts\/(\d+)\/revisions/, 'PART'],
  [/^\/parts\/(\d+)\/manufacturer-parts/, 'PART'],
  [/^\/parts\/(\d+)\/attributes/, 'PART'],
  [/^\/parts\/(\d+)/, 'PART'],
  [/^\/revisions\/(\d+)/, 'REVISION'],
  [/^\/bom-lines\/(\d+)/, 'BOM_LINE'],
  [/^\/bom-line-alternates\/(\d+)/, 'BOM_LINE_ALTERNATE'],
  [/^\/process-plans\/(\d+)/, 'PROCESS_PLAN'],
  [/^\/operations\/(\d+)/, 'OPERATION'],
  [/^\/operation-materials\/(\d+)/, 'OPERATION_MATERIAL'],
  [/^\/ecns\/(\d+)/, 'ECN'],
  [/^\/ecn-items\/(\d+)/, 'ECN_ITEM'],
  [/^\/ecn-reviews\/(\d+)/, 'ECN_REVIEW'],
  [/^\/ecrs\/(\d+)/, 'ECR'],
  [/^\/documents\/(\d+)/, 'DOCUMENT'],
  [/^\/document-versions\/(\d+)/, 'DOCUMENT'],
  [/^\/document-links\/(\d+)/, 'DOCUMENT_LINK'],
  [/^\/manufacturers\/(\d+)/, 'MANUFACTURER'],
  [/^\/manufacturer-parts\/(\d+)/, 'MANUFACTURER_PART'],
  [/^\/baselines\/(\d+)/, 'BASELINE'],
  [/^\/attribute-defs\/(\d+)/, 'ATTRIBUTE_DEF'],
  [/^\/users\/(\d+)/, 'USER'],
  [/^\/part-tracks\/(\d+)/, 'PART_TRACK'],
  [/^\/part-stage-tasks\/(\d+)/, 'PART_STAGE_APPROVAL'],
  // Collection creates (no id in path):
  [/^\/parts/, 'PART'],
  [/^\/ecns/, 'ECN'],
  [/^\/ecrs/, 'ECR'],
  [/^\/documents/, 'DOCUMENT'],
  [/^\/manufacturers/, 'MANUFACTURER'],
  [/^\/baselines/, 'BASELINE'],
  [/^\/part-tracks/, 'PART_TRACK'],
  [/^\/attribute-defs/, 'ATTRIBUTE_DEF'],
];

function deriveEntity(path: string): { entityType: string | null; entityId: number | null } {
  for (const [pattern, entityType] of ENTITY_PATTERNS) {
    const match = path.match(pattern);
    if (match) {
      return { entityType, entityId: match[1] ? Number(match[1]) : null };
    }
  }
  return { entityType: null, entityId: null };
}

/**
 * Walks the whole body, not just its top level.
 *
 * The old version replaced values on the first level and copied everything below it through
 * untouched, so `{credentials: {apiKey: "..."}}` was recorded in full. It also ran on arrays
 * by returning them verbatim.
 *
 * REDACTED, NOT REMOVED. The key stays with `'[redacted]'` in place of its value, because the
 * audit trail's job is to say what happened: "they set a key" is the fact being recorded, and
 * a field that vanishes reads as a field that was never sent.
 */
function scrub(value: unknown, depth: number): unknown {
  if (depth > MAX_SANITIZE_DEPTH) return '[too deep]';
  if (Array.isArray(value)) return value.map((entry) => scrub(entry, depth + 1));
  if (value === null || typeof value !== 'object') return value;
  const clean: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    clean[key] = isSensitiveName(key) ? '[redacted]' : scrub(inner, depth + 1);
  }
  return clean;
}

function sanitize(body: unknown): Prisma.InputJsonValue | undefined {
  if (body === null || body === undefined || typeof body !== 'object') return undefined;
  return scrub(body, 0) as Prisma.InputJsonValue;
}

/**
 * Audit writes that have been started but have not landed yet.
 *
 * The write below is deliberately fire-and-forget — the response has already gone out and
 * nothing should be able to delay it — which means it outlives the request that caused it.
 * That is right in production and fatal in a test suite: the next test truncates every table,
 * which needs ACCESS EXCLUSIVE on each, while the audit INSERT still holds ROW SHARE on
 * `User` for its foreign key check. Postgres resolves the cycle as a deadlock (40P01) and the
 * reset fails — in whichever test happens to run next, never the one that caused it.
 *
 * Tracking the promises is what lets a caller wait for them; see `flushAuditWrites`, which
 * tests/helpers/db.ts awaits before it truncates.
 */
const inFlight = new Set<Promise<unknown>>();

/** Wait for every audit write started so far to finish (or fail). */
export async function flushAuditWrites(): Promise<void> {
  while (inFlight.size > 0) {
    // A settling write can start another; loop until the set actually drains.
    await Promise.allSettled([...inFlight]);
  }
}

export function auditMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }
  const userId = req.user?.id ?? null;
  const path = req.path;
  const method = req.method;
  const details = sanitize(req.body);

  /*
   * The slot is claimed NOW, not when the write starts.
   *
   * Registering it inside the listener below would leave a real gap: an HTTP client resolves
   * as soon as it has the response, but `finish` fires slightly later on the server. A caller
   * that drains between those two moments sees an empty set, and the write then begins and
   * races whatever the caller was draining for. Claiming it up front means `flushAuditWrites`
   * cannot observe "nothing pending" for a request that is still in play.
   */
  let settle!: () => void;
  const pending = new Promise<void>((resolve) => {
    settle = resolve;
  });
  inFlight.add(pending);
  void pending.finally(() => inFlight.delete(pending));

  /*
   * `started` exists because a normal response emits BOTH `finish` and `close`, in that
   * order. `close` is only here for the abnormal case — a client that disconnects
   * mid-response never emits `finish`, and a slot nothing releases would hang
   * `flushAuditWrites` for ever. Without the flag, `close` would settle the slot moments
   * after `finish` handed it to the INSERT, so a drain would stop waiting while the write it
   * is waiting for is still in flight: the deadlock this tracking exists to prevent, with the
   * tracking in place.
   */
  let started = false;
  res.on('close', () => {
    if (!started) settle();
  });

  res.on('finish', () => {
    if (res.statusCode < 200 || res.statusCode >= 300) {
      settle();
      return;
    }
    started = true;
    const { entityType, entityId } = deriveEntity(path);
    const summary = `${method} ${path}`;
    prisma.auditLog
      .create({
        data: {
          userId,
          method,
          path,
          entityType,
          entityId,
          summary,
          ...(details !== undefined ? { details } : {}),
        },
      })
      .catch((err) => console.error('Audit log write failed:', err))
      .finally(settle);
  });
  next();
}
