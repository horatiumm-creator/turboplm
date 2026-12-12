/**
 * The release record — what a revision WAS at the moment it was released.
 *
 * WHY THIS EXISTS. Everything a released revision is made of keeps moving after the release:
 * children get revised, documents get a new version, signature requirements are added and
 * retired, the part gets superseded. So reading a released assembly off the live screens
 * answers "what would this be if it were released today", which is not the question an
 * auditor, a customer complaint or a returns investigation is asking. They are asking what
 * shipped, and that question has exactly one correct answer, fixed on the release date.
 *
 * THE ONE PROPERTY THAT MAKES IT WORTH HAVING: THE ANSWER MUST NOT CHANGE.
 *
 * The BOM below is therefore read from each line's `childRevisionId` PIN — the child revision
 * the line was frozen to when this parent was released — and never from
 * `resolveDisplayRevision`, which deliberately follows a child part forward as it is revised.
 * A record assembled from today's resolution is a record that later work silently rewrites,
 * which is the exact defect pinning was added to fix; producing one here would reintroduce it
 * on the single screen whose whole job is to be stable.
 *
 * WHERE THERE IS NO PIN, THE RECORD SAYS SO. Revisions released before pinning existed carry
 * no pins at all, and falling back to the latest revision there would produce a confident
 * record of a structure nobody ever released. Those lines are flagged, and counted in
 * `unpinnedLineCount` so a caller can tell "nothing was pinned" from "nothing is in the BOM".
 *
 * REFUSED UNLESS THE REVISION IS RELEASED. A record of a release that has not happened is
 * nonsense, and after a recall there is deliberately nothing to show — a recalled revision is
 * no longer what the shop floor builds, and a record of it would be read as current.
 */
import { Request, Router } from 'express';
import { DocumentCategory, EcnStatus, Lifecycle, Prisma, SignedEntityType } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { asyncHandler, HttpError, idParam } from '../lib/errors';
import { requireAuth } from '../middleware/auth';
import { AclUser, aclFilter, REDACTED, visibleIds } from '../lib/acl';
import { csvRow, safeFileToken, sendCsv } from '../lib/csv';
import { Manifest, buildManifest } from './signatures';

const router = Router();
router.use(requireAuth);

// ---------------------------------------------------------------------------
// Response DTO shapes
// ---------------------------------------------------------------------------

interface PartRefDto {
  id: number;
  partNumber: string;
  name: string;
}

/** A linked item the caller may not read: counted, never named (rule X4). */
interface RedactedPartRefDto {
  redacted: true;
  id: null;
  partNumber: 'Restricted';
  name: 'Restricted';
}

type MaybePartRefDto = PartRefDto | RedactedPartRefDto;

interface UserRefDto {
  id: number;
  name: string;
  email: string;
}

interface AsReleasedLineDto {
  findNumber: number;
  quantity: number;
  uom: string;
  refDesignators: string | null;
  notes: string | null;
  child: MaybePartRefDto;
  /**
   * The revision string the line's pin names — null on an unpinned line, and null on a
   * restricted child, whose revision the BOM tree already withholds for the same reason.
   */
  pinnedRevision: string | null;
  /**
   * True when the line carries no pin at all. Reported separately from `pinnedRevision`
   * rather than inferred from it, because a withheld revision and a missing pin are
   * different facts: without the flag a reader takes every restricted line for an unpinned
   * one and concludes the release was never frozen.
   */
  unpinned: boolean;
}

interface DocumentRefDto {
  id: number;
  docNumber: string;
  title: string;
  category: DocumentCategory;
}

interface EcnRefDto {
  id: number;
  ecnNumber: string;
}

/** The change order exists and governed this release, but the caller may not read it. */
interface RedactedEcnRefDto {
  redacted: true;
  id: null;
  ecnNumber: 'Restricted';
}

interface ReleaseRecordDto {
  part: PartRefDto & { uom: string };
  revision: {
    id: number;
    revision: string;
    lifecycle: Lifecycle;
    changeNote: string | null;
    releasedAt: string | null;
    effectiveFrom: string | null;
  };
  /** Null on every revision released before the column existed — see the schema note. */
  releasedBy: UserRefDto | null;
  createdBy: UserRefDto;
  bom: AsReleasedLineDto[];
  unpinnedLineCount: number;
  signatures: {
    complete: boolean;
    /** Every signature ever executed against this revision, voided ones included. */
    executed: Manifest['history'];
    /** Active requirements with no valid signature. */
    outstanding: Manifest['outstanding'];
  };
  documents: DocumentRefDto[];
  /** Documents on this revision the caller may not open: counted, never named (rule X4). */
  restrictedDocumentCount: number;
  ecn: EcnRefDto | RedactedEcnRefDto | null;
  /** What this record could not state completely. Always render it. */
  notes: string[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function aclUser(req: Request): AclUser {
  if (!req.user) throw new HttpError(401, 'Not authenticated');
  return { id: req.user.id, role: req.user.role };
}

/**
 * A revision carries no grants of its own; it is exactly as visible as its part. Resolved
 * through the part's read filter so a restricted part's revision fails identically to a
 * revision id that does not exist (rules X2–X3) — the same construction routes/release.ts
 * uses for the same reason.
 */
async function readableRevision(id: number, user: AclUser) {
  const revision = await prisma.partRevision.findFirst({
    where: { id, part: aclFilter('PART', user) as Prisma.PartWhereInput },
    select: {
      id: true,
      revision: true,
      lifecycle: true,
      changeNote: true,
      releasedAt: true,
      effectiveFrom: true,
      partId: true,
      part: { select: { id: true, partNumber: true, name: true, uom: true } },
      releasedBy: { select: { id: true, name: true, email: true } },
      createdBy: { select: { id: true, name: true, email: true } },
    },
  });
  if (!revision) throw new HttpError(404, 'Revision not found');
  return revision;
}

/**
 * The access check, the lifecycle refusal and the as-released structure — everything both
 * responses below need, in one place.
 *
 * Shared rather than written twice because the CSV is the copy people paste into a quote: if
 * it resolved its lines even slightly differently from the record on screen, the quoted
 * structure and the audited structure would be two different assemblies, and nobody would
 * find out until the parts arrived.
 */
async function loadAsReleased(id: number, user: AclUser) {
  const revision = await readableRevision(id, user);

  if (revision.lifecycle !== Lifecycle.RELEASED) {
    throw new HttpError(
      409,
      `No release record for ${revision.part.partNumber} rev ${revision.revision}: it is ` +
        `${revision.lifecycle}, and only a RELEASED revision has one`
    );
  }

  const lines = await prisma.bomLine.findMany({
    where: { parentRevisionId: id },
    orderBy: { findNumber: 'asc' },
    select: {
      findNumber: true,
      quantity: true,
      uom: true,
      refDesignators: true,
      notes: true,
      childPartId: true,
      childPart: { select: { id: true, partNumber: true, name: true } },
      childRevisionId: true,
      // The PIN, and the only child revision this file reads. See the file header.
      childRevision: { select: { revision: true } },
    },
  });

  // One bulk lookup for every child named below, rather than a read check per line (rule X4).
  const visibleChildren = await visibleIds(
    'PART',
    lines.map((line) => line.childPartId),
    user
  );
  const bom: AsReleasedLineDto[] = lines.map((line) => {
    const visible = visibleChildren.has(line.childPartId);
    return {
      findNumber: line.findNumber,
      quantity: line.quantity,
      uom: line.uom,
      refDesignators: line.refDesignators,
      notes: line.notes,
      child: visible
        ? { id: line.childPart.id, partNumber: line.childPart.partNumber, name: line.childPart.name }
        : { ...REDACTED },
      pinnedRevision: visible ? line.childRevision?.revision ?? null : null,
      unpinned: line.childRevisionId === null,
    };
  });

  return {
    revision,
    bom,
    unpinnedLineCount: bom.filter((line) => line.unpinned).length,
    restrictedLineCount: bom.filter((line) => 'redacted' in line.child).length,
  };
}

function unpinnedNote(unpinnedLineCount: number, lineCount: number): string {
  return (
    `${unpinnedLineCount} of ${lineCount} BOM line${lineCount === 1 ? '' : 's'} carry no ` +
    'pinned child revision, so the revision of those children at release is not recorded. ' +
    'Revisions released before BOM pinning existed genuinely have none — the latest revision ' +
    'of a child today is not evidence of what was released with it.'
  );
}

function restrictedLinesNote(restrictedLineCount: number): string {
  return (
    `${restrictedLineCount} BOM line${restrictedLineCount === 1 ? '' : 's'} name a part you ` +
    'cannot read and are shown as "Restricted" with no revision. They were part of this ' +
    'release — somebody with access to them can produce the full record.'
  );
}

// ---------------------------------------------------------------------------
// GET /revisions/:id/release-record
// ---------------------------------------------------------------------------

router.get(
  '/revisions/:id/release-record',
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    const user = aclUser(req);
    const { revision, bom, unpinnedLineCount, restrictedLineCount } = await loadAsReleased(
      id,
      user
    );

    /*
     * NOTE THAT THIS READ WRITES. `buildManifest` voids any signature whose content has
     * changed since it was given, which is the only reason a stale signature cannot satisfy a
     * gate. A cheaper non-voiding copy of the validity rules here would eventually disagree
     * with the gate, and this record would then certify a release with a signature the
     * product itself no longer accepts. routes/release.ts accepts the same trade for the same
     * reason.
     */
    const manifest = await buildManifest(SignedEntityType.REVISION, id, null);

    const documentLinks = await prisma.documentLink.findMany({
      where: {
        partRevisionId: id,
        document: aclFilter('DOCUMENT', user) as Prisma.DocumentWhereInput,
      },
      orderBy: { documentId: 'asc' },
      select: {
        document: { select: { id: true, docNumber: true, title: true, category: true } },
      },
    });
    /*
     * Counted WITHOUT the read filter, which is the one place in this file that deliberately
     * ignores the "count needs the filter too" rule in lib/acl.ts — and rule X4 is why. A
     * controlled drawing that is part of a release must not silently vanish from the record of
     * it, because a reader cannot tell an omitted document from one that was never attached.
     * The count is the honest middle: the document is reported as present and never named.
     */
    const documentLinkCount = await prisma.documentLink.count({ where: { partRevisionId: id } });

    /*
     * Deliberately NOT acl-filtered, and redacted by name only — the same choice
     * routes/release.ts makes about the ECN that governs a revision. Whether this release went
     * through a change order is part of the record, so filtering the row away would make the
     * record say "released directly" to one reader and "released through ECN-0007" to another.
     *
     * RELEASED ECNs only: an ECN still in draft cannot be the one this revision was released
     * through, and an item added to a new ECN after the fact must not be presented as the
     * authority for a release that happened without it. Ordered by release date, so where two
     * change orders touched this revision the one that actually released it is the one named.
     */
    const ecnItem = await prisma.ecnItem.findFirst({
      where: { toRevisionId: id, ecn: { status: EcnStatus.RELEASED } },
      orderBy: { ecn: { releasedAt: 'asc' } },
      select: { ecn: { select: { id: true, ecnNumber: true } } },
    });
    let ecn: EcnRefDto | RedactedEcnRefDto | null = null;
    if (ecnItem) {
      const visibleEcn = await visibleIds('ECN', [ecnItem.ecn.id], user);
      ecn = visibleEcn.has(ecnItem.ecn.id)
        ? { id: ecnItem.ecn.id, ecnNumber: ecnItem.ecn.ecnNumber }
        : { redacted: true, id: null, ecnNumber: 'Restricted' };
    }

    const notes: string[] = [];
    if (unpinnedLineCount > 0) notes.push(unpinnedNote(unpinnedLineCount, bom.length));
    if (restrictedLineCount > 0) notes.push(restrictedLinesNote(restrictedLineCount));
    const restrictedDocumentCount = documentLinkCount - documentLinks.length;
    if (restrictedDocumentCount > 0) {
      notes.push(
        `${restrictedDocumentCount} document${restrictedDocumentCount === 1 ? '' : 's'} ` +
          'linked to this revision are restricted and are counted here rather than listed.'
      );
    }
    if (revision.releasedBy === null) {
      notes.push(
        'This revision was released before the releaser was recorded, so the record cannot ' +
          'name who released it. The audit log may still have it.'
      );
    }
    if (!manifest.complete) {
      notes.push(
        'Signature requirements are outstanding on this released revision. A requirement ' +
          'added after the release, or a signature voided by a later content change, both ' +
          'read this way — the release itself was gated by the requirements in force at the time.'
      );
    }

    const payload: ReleaseRecordDto = {
      part: {
        id: revision.part.id,
        partNumber: revision.part.partNumber,
        name: revision.part.name,
        uom: revision.part.uom,
      },
      revision: {
        id: revision.id,
        revision: revision.revision,
        lifecycle: revision.lifecycle,
        changeNote: revision.changeNote,
        releasedAt: revision.releasedAt ? revision.releasedAt.toISOString() : null,
        effectiveFrom: revision.effectiveFrom ? revision.effectiveFrom.toISOString() : null,
      },
      releasedBy: revision.releasedBy,
      createdBy: revision.createdBy,
      bom,
      unpinnedLineCount,
      signatures: {
        complete: manifest.complete,
        executed: manifest.history,
        outstanding: manifest.outstanding,
      },
      documents: documentLinks.map((link) => link.document),
      restrictedDocumentCount,
      ecn,
      notes,
    };
    res.json(payload);
  })
);

// ---------------------------------------------------------------------------
// GET /revisions/:id/release-record.csv — the as-released BOM, for a quote
// ---------------------------------------------------------------------------

const CSV_HEADER = csvRow([
  'Find Number',
  'Part Number',
  'Name',
  'Pinned Revision',
  'Quantity',
  'UoM',
  'Ref Designators',
  'Notes',
]);

router.get(
  '/revisions/:id/release-record.csv',
  asyncHandler(async (req, res) => {
    const id = idParam(req.params.id);
    const user = aclUser(req);
    const { revision, bom, unpinnedLineCount, restrictedLineCount } = await loadAsReleased(
      id,
      user
    );

    const rows = [
      CSV_HEADER,
      ...bom.map((line) =>
        csvRow([
          String(line.findNumber),
          line.child.partNumber,
          line.child.name,
          line.pinnedRevision ?? '',
          String(line.quantity),
          line.uom,
          line.refDesignators ?? '',
          line.notes ?? '',
        ])
      ),
    ];
    /*
     * The caveats ship WITH the rows, as trailing notice rows rather than as a header the
     * export drops. An empty Pinned Revision cell is the one thing in this export that a
     * reader will quietly fill in from the live BOM, and a quote built that way prices a
     * structure nobody released. It has to be on the same piece of paper as the numbers.
     */
    if (unpinnedLineCount > 0) rows.push(csvRow([unpinnedNote(unpinnedLineCount, bom.length)]));
    if (restrictedLineCount > 0) rows.push(csvRow([restrictedLinesNote(restrictedLineCount)]));

    const name = safeFileToken(`${revision.part.partNumber}_rev${revision.revision}`);
    sendCsv(res, `${name}_release-record.csv`, rows);
  })
);

export default router;
