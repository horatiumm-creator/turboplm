/**
 * Importing a bill of materials from a spreadsheet.
 *
 * `POST /revisions/:id/bom-import`, one endpoint, called twice: once with `dryRun` to see
 * what the file would do, and once without to do it. There is no staging table, and that is
 * a decision rather than an omission — the vendor catalog importer stages because its files
 * are 25 MB price lists that take a human several minutes of mapping to interpret, while a
 * BOM is a few hundred rows and the browser already holds the file it just read. Re-posting
 * it to change a mapping costs the user nothing and saves two tables, a status machine and
 * every bug that lives in the gap between staged rows and the file they came from.
 *
 * WHAT THE FILE DOES NOT GET TO DECIDE. `lib/bomImport.ts` reads the file and reports the
 * problems the file has on its own. Four more questions need the database, and all four are
 * answered here, because all four can refuse an import that looked perfect in the preview:
 *
 *   1. Does each part number exist, and may this user read it? A part
 *      the caller cannot read answers exactly like one that does not exist, as everywhere
 *      else (rule X4).
 *   2. If not, may it be created? That is the caller's explicit `createMissing`, never
 *      implied, because a typo in a part number would otherwise quietly add a part rather
 *      than being reported as the typo it is.
 *   3. Is each PARENT's own latest revision editable? A multi-level file writes lines onto
 *      sub-assemblies too, and a released sub-assembly cannot take them. Refused by name
 *      rather than revised automatically: revising somebody's released part because their
 *      spreadsheet mentioned it is not a decision an importer gets to make.
 *   4. Would an edge close a cycle — against what is already in the database, and against
 *      the edges this same import has already added?
 *
 * ALL OR NOTHING. One transaction for the whole import. A BOM that is half imported is worse
 * than one that is not imported at all: the structure looks complete, nothing says which
 * level stopped, and the second attempt collides with the first.
 */
import fs from 'fs';
import path from 'path';
import { Lifecycle, PartCategory, Prisma } from '@prisma/client';
import { Request, Router } from 'express';
import { prisma } from '../lib/prisma';
import { asyncHandler, HttpError, idParam } from '../lib/errors';
import { requireAuth } from '../middleware/auth';
import { absoluteStoragePath, removeStoredFile, uploadSingle } from '../middleware/upload';
import { aclFilter, AclUser, assertCanWrite } from '../lib/acl';
import { startOnDefaultTrack } from '../lib/partStages';
import { parseDelimitedTable } from '../lib/catalogParse';
import {
  addEdge,
  allocateFindNumber,
  BomImportEdge,
  BomImportFieldMap,
  BomImportProblem,
  BOM_IMPORT_FIELDS,
  BomImportProfile,
  detectBomFieldMap,
  planBomImport,
  wouldCycle,
} from '../lib/bomImport';

const router = Router();
router.use(requireAuth);

/** 2 MB. A BOM of five thousand rows is well under a tenth of this. */
const MAX_BOM_BYTES = 2 * 1024 * 1024;

const IMPORT_TX_OPTIONS = { timeout: 120_000, maxWait: 20_000 };

function aclUser(req: Request): AclUser {
  if (!req.user) throw new HttpError(401, 'Not authenticated');
  return { id: req.user.id, role: req.user.role };
}

/**
 * Only parts the caller may read, so a hidden part is indistinguishable from an absent one.
 *
 * `aclFilter` and nothing hand-written: rule X2 puts item-level access behind one function
 * precisely so a new route cannot re-derive it slightly differently, and an importer that
 * got this subtly wrong would both place parts the caller cannot see and report which part
 * numbers exist to somebody not entitled to know.
 */
function partAcl(user: AclUser): Prisma.PartWhereInput {
  return aclFilter('PART', user) as Prisma.PartWhereInput;
}

/**
 * The mapping, from the request or guessed from the file.
 *
 * A caller-supplied map overrides field by field rather than wholesale: the mapping screen
 * sends back the one column the user corrected, and losing the nine the detector got right
 * would make correcting one of them feel like starting again.
 */
function resolveFieldMap(raw: unknown, detected: BomImportFieldMap): BomImportFieldMap {
  if (raw === undefined || raw === null || raw === '') return detected;
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new HttpError(400, 'fieldMap is not valid JSON');
    }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new HttpError(400, 'fieldMap must be an object of field → column name');
  }
  const map: BomImportFieldMap = { ...detected };
  for (const [field, column] of Object.entries(parsed as Record<string, unknown>)) {
    if (!(BOM_IMPORT_FIELDS as string[]).includes(field)) {
      throw new HttpError(400, `"${field}" is not a BOM import field`);
    }
    if (column === null || column === '') {
      delete map[field as keyof BomImportFieldMap];
      continue;
    }
    if (typeof column !== 'string') {
      throw new HttpError(400, `fieldMap.${field} must be a column name or null`);
    }
    map[field as keyof BomImportFieldMap] = column;
  }
  return map;
}

function boolField(value: unknown): boolean {
  return value === true || value === 'true' || value === '1' || value === 'on';
}

const partKey = (partNumber: string) => partNumber.trim().toUpperCase();

interface ResolvedPart {
  id: number;
  partNumber: string;
  uom: string;
  /** The revision lines would be added to, when this part is a parent in the file. */
  latestRevision: { id: number; revision: string; lifecycle: Lifecycle } | null;
}

export type BomImportMode = 'ADD' | 'REPLACE';

router.post(
  '/revisions/:id/bom-import',
  uploadSingle,
  asyncHandler(async (req, res) => {
    const file = req.file;
    try {
      if (!file) throw new HttpError(400, 'file is required');

      const revisionId = idParam(req.params.id);
      const user = aclUser(req);
      const dryRun = boolField(req.body?.dryRun);
      const createMissing = boolField(req.body?.createMissing);
      const mode: BomImportMode = req.body?.mode === 'REPLACE' ? 'REPLACE' : 'ADD';
      /*
       * Which tool wrote the file, as the user said in the dialog.
       *
       * Validated against the closed set rather than cast, because an unknown value must read
       * as GENERIC — the strictest behaviour — and not as a profile nobody implemented.
       */
      const profile: BomImportProfile =
        req.body?.profile === 'KICAD' || req.body?.profile === 'ALTIUM' ? req.body.profile : 'GENERIC';

      // Rule X3 ordering: 404 before 403 before 409.
      const target = await prisma.partRevision.findFirst({
        where: { id: revisionId, part: partAcl(user) },
        select: {
          id: true,
          revision: true,
          lifecycle: true,
          partId: true,
          part: { select: { partNumber: true } },
        },
      });
      if (!target) throw new HttpError(404, 'Revision not found');
      await assertCanWrite('PART', target.partId, user);
      if (target.lifecycle !== Lifecycle.IN_WORK) {
        throw new HttpError(
          409,
          `Revision ${target.revision} is ${target.lifecycle} and cannot be modified`
        );
      }

      /*
       * The cap is checked on the BUFFER's length, not on `file.size`.
       *
       * Both are correct under the disk engine this edition uses, and only one of them stays
       * correct if a storage driver is ever added: an engine that streams the upload elsewhere
       * leaves `size` undefined, and `undefined > MAX_BOM_BYTES` is silently false — a cap that
       * does not exist rather than one that fails. A buffer's length is true either way.
       * multer's own `limits.fileSize` still stops anything absurd long before this.
       */
      const buffer = await fs.promises.readFile(absoluteStoragePath(file.filename));
      if (buffer.length > MAX_BOM_BYTES) {
        throw new HttpError(413, 'File exceeds the 2 MB BOM upload limit');
      }
      const {
        columns,
        rows,
        lines: rowLines,
      } = parseDelimitedTable(buffer, path.basename(file.originalname));
      /*
       * `lines[index]`, not `index + 2`: the position in `rows` is NOT the row of the file.
       *
       * The parser drops blank rows, so one anywhere in the file shifted every problem after it
       * up by one — and "refuse the whole file, and say which row" is this importer's entire
       * design (rule B2), so the one number the user acts on was the wrong one. Excel writes a
       * blank row when a range is saved as CSV and KiCad's BOM scripts emit them between
       * sections, so the shift was the ordinary case. It sent people to an empty row while the
       * row actually at fault looked fine, and `rootLine` — the row the dialog highlights — was
       * out by the same amount.
       */
      const sourceRows = rows.map((values, index) => ({ line: rowLines[index], values }));

      const detected = detectBomFieldMap(columns, sourceRows, profile);
      const fieldMap = resolveFieldMap(req.body?.fieldMap, detected);

      const planned = planBomImport(sourceRows, fieldMap, {
        targetPartNumber: target.part.partNumber,
        profile,
      });
      if (!('edges' in planned)) {
        res.json({
          ok: false,
          columns,
          detectedFieldMap: detected,
          fieldMap,
          rowCount: sourceRows.length,
          /*
           * The count comes out on THIS path too, not only the one below.
           *
           * Without it the dialog's "N not fitted, left out" tag — which renders only when the
           * field is present — stayed hidden in the one case where it matters most: a file
           * refused because every row was dropped for fitment. The plan worked out the number
           * and the route threw it away one line before the response, so the user was told the
           * file could not be imported and never which rows went or why.
           */
          notFittedSkipped: planned.notFittedSkipped,
          notFittedImported: 0,
          problems: planned.problems,
          lines: [],
          missingParts: [],
        });
        return;
      }

      const problems: BomImportProblem[] = [...planned.problems];

      // ---- 1. which part numbers exist ----
      const existing = await prisma.part.findMany({
        where: {
          partNumber: { in: planned.partNumbers, mode: 'insensitive' },
          ...partAcl(user),
        },
        select: {
          id: true,
          partNumber: true,
          uom: true,
          revisions: {
            orderBy: { id: 'desc' },
            take: 1,
            select: { id: true, revision: true, lifecycle: true },
          },
        },
      });
      const byNumber = new Map<string, ResolvedPart>();
      for (const part of existing) {
        byNumber.set(partKey(part.partNumber), {
          id: part.id,
          partNumber: part.partNumber,
          uom: part.uom,
          latestRevision: part.revisions[0] ?? null,
        });
      }

      const missing = planned.partNumbers.filter((number) => !byNumber.has(partKey(number)));

      /*
       * "Missing" above means "not visible to this user", which is not the same as "not there".
       *
       * The existence query is ACL-filtered, so a part the organisation HAS but this user may not
       * read comes back absent and lands here. With `createMissing` the import then tried to
       * create it, hit the unique index on the part number inside the transaction, and the user
       * got a bare 409 "Duplicate value for a unique field" after a preview that had said ok,
       * with nothing to say which row caused it.
       *
       * THE MESSAGE MUST NOT SAY THE PART EXISTS. Rule X4: a restricted part answers exactly as an
       * absent one, and confirming the number to somebody not entitled to know it is the leak that
       * rule exists to stop — `bom-import.test.ts` pins it. So this says only that the row cannot
       * be created, which is true of other causes too and confirms nothing. There is no answer
       * here that is both leak-free and successful: the number is taken, so creating it is
       * impossible, and the only choice is between a refusal that says too much and one that says
       * too little. Too little, consistently, in the preview and the apply alike, beats a 409 that
       * says too much after the user has approved the screen.
       *
       * Only when `createMissing` is set: without it the absent-part message below already covers
       * the row, and adding to it would be the disclosure X4 forbids.
       */
      if (createMissing && missing.length > 0) {
        const cannotCreate = new Set(
          (
            await prisma.part.findMany({
              where: { partNumber: { in: missing, mode: 'insensitive' } },
              select: { partNumber: true },
            })
          ).map((part) => partKey(part.partNumber))
        );
        for (const number of missing) {
          if (!cannotCreate.has(partKey(number))) continue;
          const spec = planned.newParts.get(partKey(number));
          problems.push({
            line: spec?.line ?? null,
            message: `${number} cannot be created. Check the part number, or take the row out.`,
          });
        }
      }

      // ---- 2. may the missing ones be created ----
      if (missing.length > 0 && !createMissing) {
        for (const number of missing) {
          const spec = planned.newParts.get(partKey(number));
          problems.push({
            line: spec?.line ?? null,
            message: `${number} is not a part here. Check the part number, or tick "create the parts this file does not know" to add it.`,
          });
        }
      }

      /*
       * Which parents will be written to, and whether they can be. Computed from the edges
       * rather than from `newParts`, because only a part that is somebody's PARENT needs an
       * editable revision — a leaf is only ever referenced.
       *
       * EVERY ONE OF THEM IS WRITE-CHECKED, not just the revision in the URL.
       *
       * This route writes BOM lines onto any part the file names as a parent, and in the
       * PARENT_CHILD shape that column is taken verbatim from the file — so the parent need
       * not be under the target, or related to it at all. The target revision would otherwise
       * be nothing but a key that gets past the one check at the top, and a caller holding
       * READ on a part they are explicitly denied WRITE on could rebuild its bill of
       * materials by naming it in a spreadsheet. `aclFilter` (used to resolve these parts)
       * matches on ANY grant including a read-only one; only `assertCanWrite` narrows to
       * WRITE, which is why readability is not nearly enough here.
       *
       * The rule is the house's, stated in routes/bom.ts where the CAD import does the same
       * check per sub-assembly: WRITE on the top assembly does not extend downward.
       *
       * Reported as a `problem` rather than thrown, so it lands in the dry-run preview beside
       * everything else that would stop the import, named part by part. Any problem refuses
       * the whole import, so this is not a softer refusal — only a better-explained one.
       */
      const parentNumbers = new Set<string>();
      for (const edge of planned.edges) {
        if (edge.parentPartNumber !== null) parentNumbers.add(partKey(edge.parentPartNumber));
      }
      for (const key of parentNumbers) {
        const part = byNumber.get(key);
        if (!part) continue; // Missing parents are already reported, or will be created.
        try {
          await assertCanWrite('PART', part.id, user);
        } catch (err) {
          if (!(err instanceof HttpError)) throw err;
          problems.push({
            line: null,
            message: `You do not have write access to ${part.partNumber}, so its bill of materials cannot be changed. Remove its children from the file, or ask for access.`,
          });
          continue;
        }
        if (part.latestRevision === null) {
          problems.push({
            line: null,
            message: `${part.partNumber} has no revision to put a bill of materials on.`,
          });
          continue;
        }
        if (part.latestRevision.lifecycle !== Lifecycle.IN_WORK) {
          problems.push({
            line: null,
            message: `${part.partNumber} rev ${part.latestRevision.revision} is ${part.latestRevision.lifecycle}, so its bill of materials cannot be changed. Revise it first, or remove its children from the file.`,
          });
        }
      }

      // ---- 4. cycles, against the database and against this import ----
      const allEdges = await prisma.bomLine.findMany({
        select: { childPartId: true, parentRevision: { select: { partId: true } } },
      });
      const adjacency = new Map<number, Set<number>>();
      for (const edge of allEdges) addEdge(adjacency, edge.parentRevision.partId, edge.childPartId);

      /*
       * Cycles are checked with PLACEHOLDER ids for parts that do not exist yet, so a file
       * whose loop runs through a part being created is still caught in the preview. A part
       * that does not exist cannot be reachable from anything, so a negative id is as good as
       * the real one and needs no write to find out.
       */
      let placeholder = -1;
      const idFor = new Map<string, number>();
      for (const number of planned.partNumbers) {
        const key = partKey(number);
        const part = byNumber.get(key);
        idFor.set(key, part ? part.id : placeholder--);
      }

      /*
       * Existing lines on EVERY revision this import will write to, not only the target.
       *
       * The duplicate check used to cover the target alone, so a multi-level file re-listing
       * a component already on a sub-assembly sailed past the preview and hit the unique
       * index inside the transaction — a 500 for what is an ordinary, explainable mistake.
       */
      const writtenRevisionIds = new Set<number>([target.id]);
      for (const key of parentNumbers) {
        const part = byNumber.get(key);
        if (part?.latestRevision) writtenRevisionIds.add(part.latestRevision.id);
      }
      const existingLines = await prisma.bomLine.findMany({
        where: { parentRevisionId: { in: [...writtenRevisionIds] } },
        orderBy: { findNumber: 'asc' },
        select: {
          parentRevisionId: true,
          childPartId: true,
          quantity: true,
          findNumber: true,
          // Read so the preview can show the unit a REPLACE will CARRY, not the file's silence.
          uom: true,
          childPart: { select: { id: true, partNumber: true } },
          // Counted for the preview: a line is not just a part and a quantity, and a reader
          // approving a REPLACE is entitled to know what else is hanging off it.
          _count: { select: { alternates: true, optionConditions: true, asBuiltLines: true } },
        },
      });

      /** Children already present, per revision — what makes a row a duplicate. */
      const existingByRevision = new Map<number, Set<number>>();
      for (const line of existingLines) {
        const set = existingByRevision.get(line.parentRevisionId);
        if (set) set.add(line.childPartId);
        else existingByRevision.set(line.parentRevisionId, new Set([line.childPartId]));
      }
      const existingChildren = existingLines.filter((l) => l.parentRevisionId === target.id);
      /*
       * The unit a REPLACE will carry over, per child already on the target.
       *
       * The write keeps the old unit where the file is silent (`entry.edge.uom ?? previous?.uom`)
       * so that rebuilding a BOM does not reset a deliberate unit back to the default — but the
       * preview reported the file's own `uom`, which is null in exactly that case. A line held
       * in kilograms, re-imported from a file with no unit column, previewed as having no unit
       * and then kept kilograms. The preview said the one thing about the line that was going to
       * change, and it was not changing.
       */
      const carriedUom = new Map<number, string>();
      for (const line of existingChildren) carriedUom.set(line.childPartId, line.uom);

      /*
       * Which of those children the caller may actually see.
       *
       * `removing` names the lines a REPLACE would delete, and this query is by revision id,
       * so it returns children the caller has no grant on. Printing their part numbers back
       * would make the preview an existence oracle for restricted parts — rule X4's "redact,
       * never omit": the line is still counted and still shown as being removed, it simply
       * is not named.
       */
      const readableChildIds = new Set(
        (
          await prisma.part.findMany({
            where: { id: { in: existingChildren.map((l) => l.childPartId) }, ...partAcl(user) },
            select: { id: true },
          })
        ).map((part) => part.id)
      );

      interface PlannedLine {
        edge: BomImportEdge;
        parentPartId: number;
        childPartId: number;
        /** Null for a part that will be created; the id is only known after the write. */
        childExists: boolean;
        willReplace: boolean;
        /** What the line will be given, which is not always what its row asked for. */
        findNumber: number;
        /** What the line will be left holding, which a REPLACE may carry from the old one. */
        uom: string | null;
      }
      /*
       * The find numbers already on each revision, so the preview can state the number each
       * line will REALLY get rather than the one its row asked for.
       *
       * A REPLACE of the target starts that revision empty, because the write deletes its lines
       * before creating any — so a file that reuses numbers already there previews as the
       * numbers it states, which is what will happen.
       */
      const takenFindPreview = new Map<number, Set<number>>();
      for (const line of existingLines) {
        if (mode === 'REPLACE' && line.parentRevisionId === target.id) continue;
        const set = takenFindPreview.get(line.parentRevisionId) ?? new Set<number>();
        set.add(line.findNumber);
        takenFindPreview.set(line.parentRevisionId, set);
      }
      const takenFindByKey = new Map<string, Set<number>>();
      /** A parent this import will create has no revision yet, so it starts with none taken. */
      const takenFindFor = (revisionId: number | undefined, parentKey: string): Set<number> => {
        const id = revisionId ?? -1;
        const mapKey = id === -1 ? `new:${parentKey}` : String(id);
        let set = takenFindByKey.get(mapKey);
        if (set === undefined) {
          set = new Set(takenFindPreview.get(id) ?? []);
          takenFindByKey.set(mapKey, set);
        }
        return set;
      };

      const lines: PlannedLine[] = [];
      for (const edge of planned.edges) {
        const childKey = partKey(edge.childPartNumber);
        const childPartId = idFor.get(childKey) as number;
        const parentPartId =
          edge.parentPartNumber === null
            ? target.partId
            : (idFor.get(partKey(edge.parentPartNumber)) as number);

        if (wouldCycle(adjacency, parentPartId, childPartId)) {
          problems.push({
            line: edge.line,
            message: `${edge.childPartNumber} already contains ${
              edge.parentPartNumber ?? target.part.partNumber
            }, directly or further down, so this line would create a loop.`,
          });
          continue;
        }
        addEdge(adjacency, parentPartId, childPartId);

        /*
         * REPLACE clears the TARGET revision only, so a duplicate on a sub-assembly is still
         * a duplicate in both modes — that revision is not being rebuilt.
         */
        const parentRevisionId =
          edge.parentPartNumber === null
            ? target.id
            : byNumber.get(partKey(edge.parentPartNumber))?.latestRevision?.id;
        const onTarget = edge.parentPartNumber === null;
        const alreadyThere =
          parentRevisionId !== undefined &&
          (existingByRevision.get(parentRevisionId)?.has(childPartId) ?? false);

        if (alreadyThere && !(onTarget && mode === 'REPLACE')) {
          problems.push({
            line: edge.line,
            message: onTarget
              ? `${edge.childPartNumber} is already on this bill of materials. Import with "replace" to rebuild it, or remove the row.`
              : `${edge.childPartNumber} is already on ${edge.parentPartNumber}'s bill of materials. Remove the row, or edit the quantity there directly.`,
          });
          continue;
        }
        const onTargetAlready = onTarget && alreadyThere;

        lines.push({
          edge,
          parentPartId,
          childPartId,
          childExists: byNumber.has(childKey),
          willReplace: onTargetAlready,
          /*
           * What the line will be left holding, not what the row says. Mirrors the write's
           * `entry.edge.uom ?? previous?.uom`; `previous` exists only for a child that this
           * REPLACE is about to delete and recreate on the target.
           */
          uom:
            edge.uom ?? (onTarget && mode === 'REPLACE' ? (carriedUom.get(childPartId) ?? null) : null),
          findNumber: allocateFindNumber(
            takenFindFor(parentRevisionId, onTarget ? 'target' : partKey(edge.parentPartNumber as string)),
            edge.findNumber
          ),
        });
      }

      const missingSpecs = missing.map((number) => {
        const spec = planned.newParts.get(partKey(number));
        return {
          partNumber: number,
          name: spec?.name ?? number,
          description: spec?.description ?? null,
          category: spec?.category ?? null,
          uom: spec?.uom ?? null,
          line: spec?.line ?? null,
        };
      });

      /*
       * What REPLACE would DELETE, said out loud.
       *
       * The preview otherwise shows only what arrives, and "replace this BOM" quietly
       * removing six lines the file does not mention is data loss the reader approved without
       * being shown it. Listed for ADD too, as an empty array, so the client has one shape to
       * render rather than a conditional.
       */
      const removing =
        mode === 'REPLACE'
          ? existingChildren.map((line) => ({
              partNumber: readableChildIds.has(line.childPartId)
                ? line.childPart.partNumber
                : 'A part you do not have access to',
              quantity: Number(line.quantity),
              /** True when the file lists it again, so it is rebuilt rather than lost. */
              /** A restricted line is never "in the file": the file cannot name what it cannot see. */
              inFile:
                readableChildIds.has(line.childPartId) &&
                planned.edges.some(
                  (edge) =>
                    edge.parentPartNumber === null &&
                    partKey(edge.childPartNumber) === partKey(line.childPart.partNumber)
                ),
              /*
               * What the line is carrying. `alternates` and `optionConditions` are re-attached
               * to the rebuilt line, so these are reassurance; `asBuiltLines` is NOT —
               * AsBuiltLine.bomLineId is SetNull, so those links are severed by a rebuild and
               * this is the only warning the reader gets.
               */
              alternates: line._count.alternates,
              optionConditions: line._count.optionConditions,
              asBuiltLines: line._count.asBuiltLines,
            }))
          : [];

      const preview = {
        ok: problems.length === 0,
        removing,
        shape: planned.shape,
        levelConvention: planned.levelConvention,
        columns,
        detectedFieldMap: detected,
        fieldMap,
        rowCount: sourceRows.length,
        rootLine: planned.rootLine,
        profile,
        notFittedSkipped: planned.notFittedSkipped,
        notFittedImported: planned.notFittedImported,
        mode,
        problems,
        missingParts: missingSpecs,
        lines: lines.map((entry) => ({
          line: entry.edge.line,
          parentPartNumber: entry.edge.parentPartNumber ?? target.part.partNumber,
          childPartNumber: entry.edge.childPartNumber,
          quantity: entry.edge.quantity,
          uom: entry.uom,
          findNumber: entry.findNumber,
          // So the preview can tag the row before it is written, rather than the user finding
          // out what fitment the file claimed only after the import.
          fitted: entry.edge.fitted,
          refDesignators: entry.edge.refDesignators,
          notes: entry.edge.notes,
          childExists: entry.childExists,
        })),
      };

      if (dryRun || problems.length > 0) {
        // A problem refuses the import even when the caller asked to apply it. Importing
        // "the good rows" would leave a structure that is neither the file nor what was
        // there before, and nothing on screen would say which.
        res.status(dryRun ? 200 : 422).json(preview);
        return;
      }

      // ---- the write ----
      const result = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        /*
         * The SAME key, and the same one-argument form, as the hand BOM edits in routes/bom.ts
         * (lines 1122 and 1974).
         *
         * `pg_advisory_xact_lock(key)` and `pg_advisory_xact_lock(key, b)` are DIFFERENT lock
         * spaces — one bigint key versus a pair of int4 keys — so a lock taken the other way
         * round would serialise imports against each other and against nothing else, leaving
         * them unsynchronised with the very edits the lock exists to serialise against. Worst
         * of both: a queue that guards nothing.
         */
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('turboplm-bom-structure'))::text`;

        // Create the missing parts first, so every edge below has a real id.
        const created: { partNumber: string; id: number }[] = [];
        for (const spec of missingSpecs) {
          const partNumber = spec.partNumber.trim();
          /*
           * A file may name a part in the generated space — P-10005 — and nothing here has to
           * push a counter past it, because `generatePartNumber` (lib/plm.ts) allocates by
           * scanning `MAX(partNumber)` across the Part table rather than from a sequence. A
           * part this import creates is therefore already counted the next time a number is
           * generated, with no reservation to keep in step. The hosted edition, whose numbers
           * come from a sequence, has to reserve a supplied number here; this one does not.
           */
          const part = await tx.part.create({
            data: {
              partNumber,
              name: spec.name,
              description: spec.description,
              category: spec.category ?? PartCategory.PURCHASED,
              uom: spec.uom ?? 'ea',
              createdById: user.id,
              revisions: {
                create: { revision: 'A', lifecycle: Lifecycle.IN_WORK, createdById: user.id },
              },
            },
            select: {
              id: true,
              partNumber: true,
              uom: true,
              revisions: { select: { id: true, revision: true, lifecycle: true } },
            },
          });
          created.push({ partNumber: part.partNumber, id: part.id });
          byNumber.set(partKey(part.partNumber), {
            id: part.id,
            partNumber: part.partNumber,
            uom: part.uom,
            latestRevision: part.revisions[0] ?? null,
          });
        }

        await startOnDefaultTrack(tx, created.map((part) => part.id), user.id);

        /** The revision each parent's lines go on. */
        const revisionFor = (parentPartId: number, parentPartNumber: string | null): number => {
          if (parentPartNumber === null) return target.id;
          const part = byNumber.get(partKey(parentPartNumber));
          if (!part?.latestRevision) {
            throw new HttpError(409, `${parentPartNumber} has no revision to put a BOM on.`);
          }
          return part.latestRevision.id;
        };

        /*
         * REPLACE rebuilds a line; it must not quietly throw away what was hanging off it.
         *
         * `deleteMany` removes the BomLine row, and BomLineOption and BomLineAlternate are
         * both `onDelete: Cascade` — so approved alternate manufacturer parts and the option
         * conditions that make a BOM configurable go with it, along with `effectiveFrom` and
         * `effectiveTo`, which are columns on the row itself. The replacement insert writes
         * seven columns and knows nothing about any of that.
         *
         * The preview made it worse rather than better: a child the file lists again comes
         * back as `inFile: true`, which the modal renders as the REASSURING case — rebuilt,
         * not lost — while being exactly the row whose alternates were about to be destroyed.
         *
         * So everything that is not in the file is read first, keyed by child, and re-attached
         * to the new line afterwards. This is the same carry-across `routes/parts.ts` performs
         * when it revises a part, and for the same reason: option values live on the PART, so
         * their ids stay valid across a rebuild of the lines. What the file DOES state —
         * quantity, uom, find number, designators, notes — is the file's to change; what it
         * cannot state is not the file's to delete.
         *
         * Not carried, and said out loud: `AsBuiltLine.bomLineId` is SetNull, so a rebuilt
         * line loses its as-built genealogy links either way. That is reported in the preview
         * rather than silently repaired, because re-pointing shipped build records at a new
         * line is a claim about history this importer has no business making.
         */
        const carried = new Map<
          number,
          {
            uom: string;
            effectiveFrom: Date | null;
            effectiveTo: Date | null;
            alternates: { alternatePartId: number; note: string | null }[];
            optionConditions: { optionValueId: number }[];
          }
        >();
        if (mode === 'REPLACE') {
          const doomed = await tx.bomLine.findMany({
            where: { parentRevisionId: target.id },
            select: {
              childPartId: true,
              uom: true,
              effectiveFrom: true,
              effectiveTo: true,
              alternates: { select: { alternatePartId: true, note: true } },
              optionConditions: { select: { optionValueId: true } },
            },
          });
          for (const line of doomed) {
            carried.set(line.childPartId, {
              uom: line.uom,
              effectiveFrom: line.effectiveFrom,
              effectiveTo: line.effectiveTo,
              alternates: line.alternates,
              optionConditions: line.optionConditions,
            });
          }
          await tx.bomLine.deleteMany({ where: { parentRevisionId: target.id } });
        }

        /*
         * The preview's cycle and duplicate checks were read OUTSIDE this transaction and
         * before the lock, so they are a snapshot and nothing more. Re-checked here, under
         * the lock, against what the database actually holds now.
         *
         * Without this the lock guards nothing it was taken for: two imports, or an import
         * and a hand edit, can each read a graph in which their own edge is fine and then
         * both commit, leaving a cycle that neither check would ever have allowed. A snapshot
         * is the right thing to SHOW a user; it is not the right thing to write on.
         *
         * A failure here is deliberately a plain 409 rather than a per-row problem list: it
         * means the structure moved under the preview the user approved, and the honest
         * answer is to look again, not to apply a decision made about something else.
         */
        const freshEdges = await tx.bomLine.findMany({
          select: {
            childPartId: true,
            parentRevisionId: true,
            parentRevision: { select: { partId: true } },
          },
        });
        const freshAdjacency = new Map<number, Set<number>>();
        const freshByRevision = new Map<number, Set<number>>();
        for (const edge of freshEdges) {
          addEdge(freshAdjacency, edge.parentRevision.partId, edge.childPartId);
          const set = freshByRevision.get(edge.parentRevisionId);
          if (set) set.add(edge.childPartId);
          else freshByRevision.set(edge.parentRevisionId, new Set([edge.childPartId]));
        }

        for (const entry of lines) {
          const parentRevisionId = revisionFor(entry.parentPartId, entry.edge.parentPartNumber);
          const parentPartId =
            entry.edge.parentPartNumber === null
              ? target.partId
              : (byNumber.get(partKey(entry.edge.parentPartNumber)) as ResolvedPart).id;
          const childPartId =
            entry.childPartId < 0
              ? (byNumber.get(partKey(entry.edge.childPartNumber)) as ResolvedPart).id
              : entry.childPartId;

          if (wouldCycle(freshAdjacency, parentPartId, childPartId)) {
            throw new HttpError(
              409,
              `The product structure changed while this import was being reviewed — ${entry.edge.childPartNumber} on row ${entry.edge.line} would now create a loop. Nothing was imported; preview the file again.`
            );
          }
          addEdge(freshAdjacency, parentPartId, childPartId);

          if (freshByRevision.get(parentRevisionId)?.has(childPartId)) {
            throw new HttpError(
              409,
              `The product structure changed while this import was being reviewed — ${entry.edge.childPartNumber} on row ${entry.edge.line} is now already on that bill of materials. Nothing was imported; preview the file again.`
            );
          }
          const set = freshByRevision.get(parentRevisionId);
          if (set) set.add(childPartId);
          else freshByRevision.set(parentRevisionId, new Set([childPartId]));
        }

        /*
         * Find numbers, per revision, tracked as a SET of what is taken rather than a
         * high-water counter.
         *
         * A counter seeded from the current maximum does not know about the numbers the FILE
         * supplies. Allocate 10 and 20 for two rows, then let a third row ask for 20 from its
         * own column, and the counter happily hands 20 to a fourth — a unique-index violation
         * that aborts the entire import with a database error instead of any of the careful
         * sentences this route otherwise produces. Every number used, from either source,
         * goes into the same set.
         */
        const takenFind = new Map<number, Set<number>>();
        const takenFor = async (parentRevisionId: number): Promise<Set<number>> => {
          let taken = takenFind.get(parentRevisionId);
          if (taken === undefined) {
            const rows = await tx.bomLine.findMany({
              where: { parentRevisionId },
              select: { findNumber: true },
            });
            taken = new Set(rows.map((row) => row.findNumber));
            takenFind.set(parentRevisionId, taken);
          }
          return taken;
        };
        const takeFindNumber = async (
          parentRevisionId: number,
          requested: number | null
        ): Promise<number> => allocateFindNumber(await takenFor(parentRevisionId), requested);

        let linesCreated = 0;
        /*
         * What was ACTUALLY written, in `lines` order, so the 201 can report it.
         *
         * The response was `{...preview, ok: true}`, and the preview's numbers were worked out
         * before the transaction opened. Under concurrency they are simply wrong: eight imports
         * of eight children into one revision, each file asking for find number 10, all came
         * back 201 — seven of them naming a number another transaction had taken, while the
         * database held 10 through 80. The write re-reads inside the transaction and is right;
         * only the reply was stale.
         */
        const written: { findNumber: number; uom: string }[] = [];
        for (const entry of lines) {
          const parentRevisionId = revisionFor(entry.parentPartId, entry.edge.parentPartNumber);
          const childPartId =
            entry.childPartId < 0
              ? (byNumber.get(partKey(entry.edge.childPartNumber)) as ResolvedPart).id
              : entry.childPartId;

          /*
           * `allocateFindNumber` and nothing else, so this agrees with the preview by
           * construction rather than by two copies of the rule staying in step. A file-supplied
           * number is used when free and replaced when not; see that function for why a
           * collision is absorbed instead of refused.
           */
          const findNumber = await takeFindNumber(parentRevisionId, entry.edge.findNumber);

          // Only for a line REPLACE just deleted and the file listed again.
          const previous = parentRevisionId === target.id ? carried.get(childPartId) : undefined;

          const created = await tx.bomLine.create({
            data: {
              parentRevisionId,
              childPartId,
              findNumber,
              quantity: entry.edge.quantity,
              // The file's unit wins; the old one survives only where the file is silent,
              // so a rebuild does not reset a deliberate unit back to the default.
              uom: entry.edge.uom ?? previous?.uom ?? undefined,
              /*
               * Straight from the file, NOT carried over from `previous`.
               *
               * Fitment is the one field here that the file always states — every row either
               * carries a not-populated marker or does not — so there is no "the file is
               * silent" case for it to fall back on. Carrying the old value would mean a
               * footprint stuffed in the new revision of the schematic stayed empty in the BOM
               * because it was empty before, which is the import failing to import the change.
               */
              fitted: entry.edge.fitted,
              refDesignators: entry.edge.refDesignators,
              notes: entry.edge.notes,
              effectiveFrom: previous?.effectiveFrom ?? null,
              effectiveTo: previous?.effectiveTo ?? null,
            },
            // `uom` back as well: where the file is silent and nothing is carried over, the
            // column default decides it, so this is the only place its real value is known.
            select: { id: true, uom: true },
          });
          written.push({ findNumber, uom: created.uom });

          if (previous && previous.alternates.length > 0) {
            await tx.bomLineAlternate.createMany({
              data: previous.alternates.map((alt) => ({
                bomLineId: created.id,
                alternatePartId: alt.alternatePartId,
                note: alt.note,
              })),
            });
          }
          if (previous && previous.optionConditions.length > 0) {
            await tx.bomLineOption.createMany({
              data: previous.optionConditions.map((cond) => ({
                bomLineId: created.id,
                optionValueId: cond.optionValueId,
              })),
            });
          }
          linesCreated += 1;
        }

        return { partsCreated: created.length, linesCreated, createdParts: created, written };
      }, IMPORT_TX_OPTIONS);

      /*
       * The lines as WRITTEN, not as planned — see `written` above. Position for position: the
       * write loop walks `lines` in order and creates one row for each, with no branch that
       * skips one.
       */
      res.status(201).json({
        ...preview,
        ok: true,
        lines: preview.lines.map((line, index) => ({
          ...line,
          findNumber: result.written[index]?.findNumber ?? line.findNumber,
          uom: result.written[index]?.uom ?? line.uom,
        })),
        applied: {
          partsCreated: result.partsCreated,
          linesCreated: result.linesCreated,
          createdParts: result.createdParts,
        },
      });
    } finally {
      // Nothing reads the upload again: the rows became BOM lines, and keeping the file would
      // only leave a copy of somebody's product structure on the disk.
      if (file) removeStoredFile(file.filename);
    }
  })
);

export default router;
