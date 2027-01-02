# TurboPLM — API & Component Contracts

This file is the single source of truth for how the backend and frontend fit together.
DTO shapes live in `frontend/src/api/types.ts` and the typed HTTP client in
`frontend/src/api/client.ts`. Those two files are the pinned wire format: backend routes
must produce exactly the shapes in `types.ts`, and changing a shape means changing both
sides plus this document in the same commit.

## General conventions

- All API routes are under `/api`. Errors are JSON: `{ "error": "human readable message" }`.
- Status codes: 400 validation, 401 unauthenticated, 404 not found, 409 business-rule
  conflict / duplicates, 204 for deletes with no body.
- Backend: Express 4 routers, `export default router`. Wrap async handlers in
  `asyncHandler` from `src/lib/errors.ts`; throw `new HttpError(status, message)`.
  Prisma client: `import { prisma } from '../lib/prisma'`.
  Auth: `import { requireAuth } from '../middleware/auth'` and apply `router.use(requireAuth)`
  at the top of every feature router (auth router excluded). `req.user` is then set
  (`{ id, email, name, role, avatarUrl, provider }`).
- All ids are integer autoincrement. Dates serialize as ISO strings via `res.json`.
- Quantities/minutes are `Float` (plain JS numbers).

## Domain model (see backend/prisma/schema.prisma)

Part (part master, immutable identity) → PartRevision (A, B, … with lifecycle) →
BomLine (eBOM: parentRevision → childPart) and ProcessPlan → Operation → OperationMaterial
(mBOM: materials consumed by an operation).

Lifecycle: `IN_WORK → (submit) → IN_REVIEW → (approve) → RELEASED → (obsolete) → OBSOLETE`,
plus `IN_REVIEW → (reject) → IN_WORK`. `approve` sets `releasedAt`.

## Business rules (enforce in backend)

1. **Edit gate** — BOM lines, changeNote, and the process plan (plan, operations, materials)
   can only be created/updated/deleted while the owning revision is `IN_WORK`; otherwise 409
   `"Revision <rev> is <state> and cannot be modified"`.
2. **Release gate** — `approve` fails with 409 if any BOM child part of the revision has no
   RELEASED revision. Message: `"Cannot release: child parts without a released revision: P-10004, P-10007"`.
3. **Revise** — `POST /api/parts/:id/revisions` allowed only when the part's latest revision
   (highest id) is RELEASED or OBSOLETE (409 otherwise). Creates the next revision label
   (A→B→…→Z→AA→AB, helper `nextRevisionLabel` in `src/lib/plm.ts`), lifecycle IN_WORK,
   and deep-copies the previous revision's BOM lines and process plan (operations + materials).
4. **Cycle prevention** — adding/updating a BOM line is rejected (409 `"Adding this part would create a BOM cycle"`)
   if childPartId === parent part id, or if the parent part is reachable from the child via
   BOM edges. Traverse edges `(revision.partId → line.childPartId)` across ALL revisions
   (conservative BFS over `BomLine` joined to `PartRevision`).
5. **Resolved revision** — when displaying a BOM child: latest RELEASED revision of the child;
   if none, the child's latest revision (highest id); `unreleased = resolved.lifecycle !== 'RELEASED'`.
   `resolvedRevision` is null only if the child somehow has zero revisions.
6. **Part numbers** — if `partNumber` omitted/blank on create, generate via `generatePartNumber`
   (`src/lib/plm.ts`, `P-10001` style). Custom part numbers must match `/^[A-Za-z0-9._-]+$/`
   (max 40 chars); duplicates → 409. Creating a part also creates revision `A` (IN_WORK) by `req.user`.
7. **Delete part** — 409 if the part is referenced by any BomLine or OperationMaterial
   (`"Part is used in a BOM / process plan and cannot be deleted"`). Otherwise delete (cascades).
8. **findNumber** — auto-assign next multiple of 10 (max existing + 10, start 10) when omitted.
   Unique per parent revision (409 `"Find number already used"`). A child part may appear only
   once per parent revision (409 `"Part is already on this BOM"`).
9. **Operation seq** — same auto-assign rule per plan; unique per plan (409).
10. **List filter** — `GET /api/parts?lifecycle=X` filters by the part's LATEST revision lifecycle.
    `search` matches partNumber or name, case-insensitive contains. `category` exact.
    Default page=1, pageSize=20 (max 100), ordered by partNumber asc.

## Endpoints

Auth (`backend/src/routes/auth.ts`):
| Method/Path | Body → Response |
|---|---|
| POST /api/auth/register | {name,email,password} → UserInfo (sets cookie) |
| POST /api/auth/login | {email,password} → UserInfo (sets cookie) |
| POST /api/auth/logout | → 204 |
| GET /api/auth/me | → UserInfo |
| GET /api/auth/providers | → {google: boolean} |
| GET /api/auth/google, /google/callback | OAuth redirect flow |

Feature routers (mounted at `/api` in `src/index.ts`):

`src/routes/parts.ts`:
| Method/Path | Body → Response |
|---|---|
| GET /parts?search&category&lifecycle&stageId&page&pageSize | → Paged<PartSummary> |
| POST /parts | {partNumber?,name,description?,category,uom?} → 201 PartDetail |
| GET /parts/:id | → PartDetail |
| PATCH /parts/:id | {name?,description?,category?,uom?} → PartDetail |
| DELETE /parts/:id | → 204 |
| POST /parts/:id/revisions | (no body) → 201 RevisionDetail |
| GET /revisions/:id | → RevisionDetail |
| PATCH /revisions/:id | {changeNote?} → RevisionDetail (edit gate) |
| POST /revisions/:id/transition | {action: 'submit'\|'approve'\|'reject'\|'obsolete'} → RevisionDetail |

`src/routes/bom.ts`:
| Method/Path | Body → Response |
|---|---|
| GET /revisions/:id/bom | → BomLineDetail[] (findNumber asc) |
| GET /revisions/:id/bom/tree | → BomTreeNode[] (recursive, resolved-revision rule; depth cap 15; mark `cycle:true` and stop if a part repeats on its own branch) |
| POST /revisions/:id/bom | {childPartId,quantity,uom?,findNumber?,refDesignators?,notes?} → 201 BomLineDetail |
| PATCH /bom-lines/:id | {quantity?,uom?,findNumber?,refDesignators?,notes?} → BomLineDetail |
| DELETE /bom-lines/:id | → 204 |
| GET /parts/:id/where-used | → WhereUsedEntry[] (every BomLine where part is child, newest parent revision first) |

`src/routes/process.ts` (every mutation passes the edit gate of the owning revision):
| Method/Path | Body → Response |
|---|---|
| GET /revisions/:id/process-plan | → ProcessPlanDetail \| null (JSON null when absent) |
| PUT /revisions/:id/process-plan | {name?,description?} → ProcessPlanDetail (create default name "Manufacturing Process" if missing, else update) |
| POST /process-plans/:id/operations | {seq?,name,workCenter?,description?,setupMinutes?,runMinutes?} → 201 OperationDetail |
| PATCH /operations/:id | same fields optional → OperationDetail |
| DELETE /operations/:id | → 204 |
| POST /operations/:id/materials | {partId,quantity,uom?,notes?} → 201 OperationMaterialDetail |
| PATCH /operation-materials/:id | {quantity?,uom?,notes?} → OperationMaterialDetail |
| DELETE /operation-materials/:id | → 204 |

`src/routes/stats.ts`:
| GET /stats | → DashboardStats (parts, plans, users counts; revisionsByLifecycle with all four keys; recentParts: 8 newest PartSummary; myInWork: current user's IN_WORK revisions, newest first, max 8) |

## DTO composition notes (must match `frontend/src/api/types.ts` exactly)

- `PartSummary.latestRevision` = revision with highest id. `revisionCount` = total revisions.
- `PartDetail.revisions` ordered newest first (highest id first).
- `RevisionDetail.bomLineCount` = count of its BOM lines; `hasProcessPlan` = plan exists.
- `BomTreeNode.children` come from the resolved revision of the child (rule 5); leaf/purchased
  parts naturally have empty children. `line.id` at tree root level refers to the BomLine.

## Frontend conventions

- Pages default-export a React component. Imports: `import * as api from '../api/client'`
  (from components dir: `../../api/client`), types from `../api/types`,
  `useAuth` from `../auth/AuthContext`, `LifecycleTag, CategoryTag, formatDate,
  CATEGORY_OPTIONS, LIFECYCLE_OPTIONS, LIFECYCLE_META, CATEGORY_META` from `../components/meta`.
- Ant Design 5 only (no other UI libs). Use `const { message, modal } = AntdApp.useApp()`
  (`import { App as AntdApp } from 'antd'`) for toasts/confirms — never static `message.x`.
  Show `err instanceof ApiError ? err.message : 'Something went wrong'` on failures.
- After any mutation, refetch the affected data (no optimistic updates).
- Routes: `/login`, `/register`, `/` (Dashboard), `/parts`, `/parts/:id` (+ `?rev=<revisionId>`
  to select a revision). Part links go to `/parts/${id}`.

### Component prop contracts (PartDetail composes these tabs)

```tsx
// frontend/src/components/part/BomTab.tsx
export default function BomTab(props: { revision: RevisionDetail; editable: boolean; onChanged: () => void }): JSX.Element
// frontend/src/components/part/WhereUsedTab.tsx
export default function WhereUsedTab(props: { partId: number }): JSX.Element
// frontend/src/components/part/ProcessTab.tsx
export default function ProcessTab(props: { revision: RevisionDetail; editable: boolean; onChanged: () => void }): JSX.Element
```

`editable === (revision.lifecycle === 'IN_WORK')`. `onChanged` tells the parent to refetch the
revision (counts may change); tabs still manage/refetch their own data internally.

## ECN — Engineering Change Notice

Change management for parts/products: an ECN collects the parts being changed
("affected items"), tracks who changed what and why, carries the manufacturing
notice fields (effectivity date, stock disposition per item), and releases all
new revisions atomically when the change is approved.

ECN lifecycle: `DRAFT → (submit) → IN_REVIEW → (approve) → APPROVED → (release) → RELEASED`,
plus `IN_REVIEW → (reject) → DRAFT` and `DRAFT|IN_REVIEW|APPROVED → (cancel) → CANCELLED`.
"Active" ECN status = DRAFT, IN_REVIEW or APPROVED.

### ECN business rules

- **E1 Numbering** — auto `ECN-10001` style: scan max existing `ECN-<digits>` number
  (same approach as generatePartNumber; ECNs are never deleted after numbering issues,
  concurrency handled by retry on P2002).
- **E2 Edit gates** — ECN header fields (title/description/reason/priority/effectivityDate)
  PATCHable only in DRAFT. Items added/removed only in DRAFT. Item fields
  (changeDescription/disposition) PATCHable in DRAFT and IN_REVIEW. Violations → 409
  `"ECN <number> is <status> and cannot be modified"`.
- **E3 One active ECN per part** — adding a part that is an item of another active ECN
  → 409 `"Part <pn> is already on active ECN <number>"`. Adding a part twice to the same
  ECN → 409 `"Part is already on this ECN"`.
- **E4 Start change** (`POST /ecn-items/:id/revision`) — allowed only while the ECN is
  DRAFT or IN_REVIEW (409 otherwise); 409 if item already has a
  toRevision. Look at the part's latest revision (highest id):
  - `IN_WORK` and not linked to any other EcnItem as toRevision → attach it as
    toRevision; fromRevision = the part's latest RELEASED revision or null.
  - `IN_WORK` but linked elsewhere → 409 (covered by E3 in practice).
  - `IN_REVIEW` → 409 `"Latest revision of <pn> is in review — resolve it first"`.
  - `RELEASED`/`OBSOLETE` → create the next revision (same deep-copy semantics as
    POST /parts/:id/revisions: next label, IN_WORK, copy BOM + process plan, createdBy
    req.user), fromRevision = that latest revision, toRevision = the new one.
- **E5 Transition gates** — submit requires ≥1 item (409 `"Add at least one affected part"`).
  approve requires every item to have a toRevision (409 listing part numbers without one)
  and sets approvedBy/approvedAt.
- **E6 Release (atomic)** — in ONE transaction: every item's toRevision must currently be
  IN_WORK or IN_REVIEW; for each toRevision, every BOM child part must have a RELEASED
  revision **or** be itself an affected part of this ECN (its toRevision releases in the
  same transaction) — otherwise 409 naming the offending child part numbers. Then set all
  toRevisions to RELEASED (releasedAt = now), ECN.status = RELEASED, ECN.releasedAt = now,
  and ECN.effectivityDate = now when not already set.
- **E7 Managed revisions** — `POST /revisions/:id/transition` (any action) on a revision
  that is the toRevision of an item whose ECN is active → 409
  `"Revision is managed by <ecnNumber> (<status>) — progress the change through the ECN"`.
  BOM/process edits on IN_WORK revisions stay allowed (normal rule 1).
- **E8 Concurrency** — all ECN status transitions use a conditional
  `updateMany({ where: { id, status: from } })` and 409 on count 0, like part revisions.
- **E9 Deletion** — DELETE an ECN only in DRAFT with no item having a toRevision (409
  otherwise). DELETE an item only in DRAFT; an attached toRevision is simply unlinked
  and remains a normal IN_WORK revision.
- **E10 Part deletion** — DELETE /parts/:id additionally 409s when the part is
  referenced by any EcnItem (message mentions the ECN reference).

### ECN endpoints (`src/routes/ecns.ts`, mounted at /api, requireAuth)

| Method/Path | Body → Response |
|---|---|
| GET /ecns?search&status&page&pageSize | search matches ecnNumber/title (insensitive contains), status exact; page defaults like /parts; ordered ecnNumber desc → Paged<EcnSummary> |
| POST /ecns | {title, description?, reason?, priority?, effectivityDate? (ISO string)} → 201 EcnDetail (title required non-blank ≤200 chars) |
| GET /ecns/:id | → EcnDetail |
| PATCH /ecns/:id | any header field, effectivityDate nullable → EcnDetail (E2) |
| DELETE /ecns/:id | → 204 (E9) |
| POST /ecns/:id/items | {partId, changeDescription?, disposition?} → 201 EcnItemDetail (E2, E3; fromRevision snapshot = part's latest RELEASED revision or null) |
| PATCH /ecn-items/:id | {changeDescription?, disposition?} → EcnItemDetail (E2) |
| DELETE /ecn-items/:id | → 204 (E9) |
| POST /ecn-items/:id/revision | (no body) → EcnItemDetail (E4 "start change") |
| POST /ecns/:id/transition | {action: 'submit'\|'approve'\|'reject'\|'release'\|'cancel'} → EcnDetail (E5, E6, E8) |

DTO shapes are pinned in `frontend/src/api/types.ts`: `EcnSummary`, `EcnDetail`,
`EcnItemDetail`, plus `RevisionDetail.ecn` (the active-or-not ECN ref a revision is
managed by — null when the revision is no ECN's toRevision; when it is one, always the
newest such item's ECN) and `DashboardStats.openEcns`/`recentEcns`.

### ECN frontend

Routes: `/ecns` (list) and `/ecns/:id` (workspace). Sidebar entry "Changes"
(`AuditOutlined` icon). Shared meta in `components/meta.tsx`: `EcnStatusTag`,
`EcnPriorityTag`, `ECN_STATUS_META/OPTIONS`, `ECN_PRIORITY_META/OPTIONS`,
`ECN_DISPOSITION_META/OPTIONS`. ECN links render as `<ecnNumber> — <title>`.
PartDetail: when `revision.ecn` is set and its status is active, show an Alert
"Managed by <ecnNumber> (<status>)" linking to `/ecns/:id` and HIDE the
submit/approve/reject/obsolete action buttons for that revision.

### ECN reviewers & approval workflow

- **E11 Reviewers** — any user can be assigned as a reviewer while the ECN is DRAFT or
  IN_REVIEW (409 otherwise; duplicate reviewer 409 `"User is already a reviewer"`).
  Removal allowed in the same statuses, only while the review is PENDING.
- **E12 Decisions** — `POST /ecn-reviews/:id/decision {decision:'approve'|'reject', comment?}`:
  only the assigned reviewer may decide (403 `"Only the assigned reviewer can decide"`),
  only while the ECN is IN_REVIEW (409). Re-deciding while IN_REVIEW is allowed;
  sets decision APPROVED/REJECTED, comment, decidedAt.
- **E13 Approve gate extension** — when an ECN has ≥1 reviewer, the `approve` transition
  additionally requires every review APPROVED (409 listing reviewer names that are
  pending/rejected). The `submit` transition resets every review to PENDING
  (comment kept, decidedAt cleared).
- Endpoints: `GET /users` → UserSummary[] (id, name, email; ordered by name),
  `POST /ecns/:id/reviewers {userId}` → 201 EcnReviewDetail,
  `DELETE /ecn-reviews/:id` → 204, `POST /ecn-reviews/:id/decision` → EcnReviewDetail.
  `EcnDetail.reviews: EcnReviewDetail[]` (ordered by id asc).

### ECN change impact

`GET /ecns/:id/impact` → EcnImpactEntry[] — one entry per affected item (ordered like
items): `{ part, toRevision, usedIn }` where usedIn = the part's where-used list
(every BomLine referencing it as child, newest parent revision first, same shape as
GET /parts/:id/where-used). Shows which assemblies a change ripples into.

## BOM compare

`GET /bom-compare?left=<revisionId>&right=<revisionId>` — compare the product structures
of any two revisions (same part or different parts). 404 when either revision is missing.

Alignment: at each level, children are matched by child **part id**. Each side expands
through the child's resolved revision (rule 5). Node statuses:
- `ADDED` — only on the right; `REMOVED` — only on the left (their whole subtree is
  expanded one-sided with the same status).
- `CHANGED` — on both sides but differing in any of `quantity`, `uom`, `findNumber`,
  `refDesignators`, `notes`, or `revision` (resolved revision id differs);
  `changedFields` lists which. `UNCHANGED` otherwise.
- Matched nodes recurse both-sided. Depth cap 15; if a part repeats on its own ancestor
  branch, set `cycle: true` and stop recursing.
- `summary` counts nodes by status across ALL levels. DTOs (`BomCompareResult`,
  `BomCompareNode`, `BomCompareSide`) pinned in types.ts. Implemented in
  `backend/src/routes/compare.ts`, mounted at /api.

Frontend: `/compare?left=&right=` page (sidebar "BOM Compare", `DiffOutlined`): two
pickers (part search + revision select per side), summary tiles, indented tree table
with status tags and side-by-side qty/rev columns. EcnDetail item rows link to
`/compare?left=<fromRevId>&right=<toRevId>` when both exist.

## Documents, RBAC, audit, ECR, AML, effectivity, alternates, baselines, attributes, cost

Foundations already in place (do not re-implement): `middleware/rbac.ts`
(requireWriteRole app-wide: VIEWER read-only 403; `requireAdmin(req)` helper),
`middleware/audit.ts` (automatic audit of successful mutations), `middleware/upload.ts`
(`uploadSingle` multer single-file "file" field, `UPLOAD_DIR`, `removeStoredFile`,
`absoluteStoragePath`), `routes/users.ts` (GET /users incl. role, PATCH /users/:id role,
admin-only), `routes/audit.ts` (GET /audit paged). requireAuth+guards are mounted
app-wide in index.ts; routers may keep their own `router.use(requireAuth)` (idempotent).

### Rules

- **T1 Documents** — `DOC-10001` scan-based numbering (like parts/ECNs). Creating a
  document requires a file (400 `"file is required"`), title (1..200), category enum.
  New versions auto-increment `version`. DELETE removes stored files best-effort
  (`removeStoredFile`) and cascades versions+links. Download streams with
  `Content-Disposition: attachment; filename="<fileName>"`. Links: exactly one of
  partId/partRevisionId/ecnId (400 otherwise); duplicate link to same target → 409;
  target must exist (404). Entity listings return `EntityDocument[]` (newest doc first).
- **T2 ECR** — `ECR-10001` numbering. Machine: OPEN → accept → ACCEPTED,
  OPEN → reject(resolution required) → REJECTED; both set resolvedBy/resolvedAt; 409 when
  not OPEN. PATCH only while OPEN. accept: `{ecnId}` links an existing ECN (404 if
  missing) OR omitted → auto-create a DRAFT ECN titled from the ECR (`title`, reason =
  ECR description, priority copied; if ECR has a part, add it as an ECN item) and link
  it. List filters: search (ecrNumber/title, insensitive), status; order id desc.
- **T3 AML** — Manufacturers: GET (search by name, order name asc, max 50), POST
  {name unique 409, website?}. ManufacturerParts per part: POST validates mpn non-blank
  ≤80 chars, status enum; duplicate (partId,manufacturerId,mpn) → 409. GET ordered by
  status (PREFERRED first) then mpn — implement via fetch + sort in JS.
- **T4 Effectivity** — BomLine gains effectiveFrom/effectiveTo (ISO strings, nullable).
  Validate parseable dates and from < to (400). `?asOf=<ISO date>` on GET bom + bom/tree
  filters lines to those effective at that instant (null bounds = open). Tree recursion
  applies the same asOf at every level.
- **T5 Alternates** — POST /bom-lines/:id/alternates {partId, note?}: edit gate (owning
  revision IN_WORK, 409 rule-1 message), alternate ≠ line's child part (409), part must
  exist (404), duplicate → 409. DELETE /bom-line-alternates/:id with same edit gate.
  BomLineDetail and BomTreeNode.line include `alternates` (and effectivity fields).
- **T6 Baselines** — POST snapshots the revision's resolved structure (same traversal
  as bom/tree: resolved revisions, depth cap 15, cycle-stop) into BaselineLine rows
  (parentLineId tree, revisionLabel = resolved rev letter, sortOrder = sibling index).
  name 1..120 required. GET /baselines/:id rebuilds `nodes` from stored rows. DELETE:
  creator or admin (403 otherwise). GET /baseline-compare?left&right aligns stored
  trees by partId per level — same statuses/changedFields semantics as /bom-compare
  but `revision` comparisons use `revisionLabel` (sides set `revision: null` and
  `revisionLabel`). DELETE /parts/:id additionally 409s when the part appears in any
  BaselineLine ("Part is referenced by a baseline...").
- **T7 Attributes** — AttributeDef CRUD is admin-only (`requireAdmin`). name
  `/^[a-z][a-z0-9_]*$/` ≤40, unique per category (409). options only for LIST (else
  ignored/empty). DELETE cascades values. `PUT /parts/:id/attributes {values: {<defId>: value|null}}`:
  defs must belong to the part's category (400); validate by type (NUMBER finite,
  DATE parseable, BOOLEAN "true"/"false", LIST value ∈ options); null removes the
  value; returns the full PartAttribute[] list. GET /parts/:id (PartDetail) includes
  `attributes` (every def of its category, value or null, sortOrder then label order)
  and `unitCost`. POST/PATCH parts accept optional `unitCost` (≥ 0 or null).
- **T8 Cost roll-up** — GET /revisions/:id/cost-rollup walks the resolved structure
  (depth 15, cycle-stop, no asOf): node.effectiveUnitCost = part.unitCost if non-null,
  else sum of children extendedCost (null if any child null or no children);
  extendedCost = effectiveUnitCost × quantity (root nodes' quantity from their lines).
  totalCost = sum of root nodes' extendedCost (null if any null). missingCosts = sorted
  unique part numbers where unitCost is null AND the node has no children.
- **T9 RBAC specifics** — attribute-def CRUD and user role changes are ADMIN-only;
  everything else follows the global write guard. Document DELETE and baseline DELETE:
  creator or ADMIN.

### Endpoints (all under /api; DTOs pinned in frontend/src/api/types.ts)

`routes/documents.ts`: GET /documents (Paged<DocumentSummary>; search matches
docNumber/title), POST /documents (multipart via uploadSingle) → 201 DocumentDetail,
GET/PATCH/DELETE /documents/:id, POST /documents/:id/versions (multipart) →
DocumentDetail, GET /document-versions/:id/file (download), POST /documents/:id/links →
DocumentDetail, DELETE /document-links/:id → 204, GET /parts/:id/documents,
GET /revisions/:id/documents, GET /ecns/:id/documents → EntityDocument[].
Link labels: PART → partNumber; REVISION → `<partNumber> rev <rev>`; ECN → ecnNumber.

`routes/ecrs.ts`: GET /ecrs, POST /ecrs → 201 EcrDetail, GET/PATCH /ecrs/:id,
POST /ecrs/:id/accept, POST /ecrs/:id/reject.

`routes/sourcing.ts`: GET/POST /manufacturers, GET /parts/:id/manufacturer-parts,
POST /parts/:id/manufacturer-parts → 201, PATCH/DELETE /manufacturer-parts/:id.

`routes/attributes.ts`: GET /attribute-defs?category, POST/PATCH/DELETE
/attribute-defs[/:id] (admin), PUT /parts/:id/attributes.

`routes/baselines.ts`: GET /baselines (Paged; search matches name/part number),
POST /baselines → 201 BaselineDetail, GET/DELETE /baselines/:id,
GET /baseline-compare?left&right → BaselineCompareResult.

`routes/cost.ts`: GET /revisions/:id/cost-rollup → CostRollup.

### Frontend contracts

New tab/panel components (default exports, api imports `../../api/client`):
```tsx
// components/DocumentsCard.tsx — reusable on parts, revisions and ECNs
export default function DocumentsCard(props: {
  title?: string;
  partId?: number; revisionId?: number; ecnId?: number;   // exactly one set
  editable: boolean;
}): JSX.Element
// components/part/SourcingTab.tsx
export default function SourcingTab(props: { part: PartDetail; editable: boolean }): JSX.Element
// components/part/CostTab.tsx
export default function CostTab(props: { revision: RevisionDetail }): JSX.Element
// components/part/AttributesPanel.tsx — shown inside PartDetail Overview tab
export default function AttributesPanel(props: { part: PartDetail; onChanged: () => void }): JSX.Element
// components/CompareResultView.tsx — extracted from BomCompare, reused by baselines
export default function CompareResultView(props: {
  summary: { added: number; removed: number; changed: number; unchanged: number };
  nodes: BomCompareNode[];
  leftTitle: string; rightTitle: string;
}): JSX.Element
```
Pages: /documents (list+create), /documents/:id (versions/links), /ecrs, /ecrs/:id,
/baselines (list + create-from-picker + view modal + compare two), /activity (audit),
/admin/users, /admin/attributes. `useAuth().user.role` gates admin UI ("Admin" menu
section) — server remains the authority. Meta helpers exist in components/meta.tsx:
DOC_CATEGORY_META/OPTIONS, ECR_STATUS_META/OPTIONS + EcrStatusTag, AML_STATUS_META/
OPTIONS + AmlStatusTag, ATTRIBUTE_TYPE_OPTIONS, ROLE_OPTIONS, formatBytes, formatMoney.

## Enterprise layer — inbox, search, notifications, exports

### Notifications (`src/routes/notifications.ts`, helper `src/lib/notify.ts`)

- Model: Notification (userId, type, title, body?, link?, readAt?, createdAt).
  `notifyUsers(db, userIds, actorId, {type,title,body?,link?})` dedupes and skips the actor.
- Events (hooked into existing routes, using the SAME transaction where the action runs):
  - `REVIEWER_ASSIGNED` (POST /ecns/:id/reviewers → notify the reviewer; link /ecns/:id)
  - `ECN_SUBMITTED` (transition submit → notify all reviewers)
  - `REVIEW_DECIDED` (POST /ecn-reviews/:id/decision → notify the ECN creator; title includes reviewer name + decision)
  - `ECN_APPROVED` / `ECN_REJECTED` / `ECN_RELEASED` / `ECN_CANCELLED` (transitions → notify creator + all reviewers)
  - `ECR_ACCEPTED` / `ECR_REJECTED` (→ notify the ECR creator; link /ecrs/:id)
  - `ECR_RAISED` (POST /ecrs → notify all ADMIN users)
- Endpoints: GET /notifications?unread=1&page&pageSize (newest first; response = NotificationList
  in types.ts — `unread` is the caller's total unread count regardless of filters);
  POST /notifications/read {ids:[..]} or {all:true} → {unread} (only the caller's own rows).

### Global search (`src/routes/search.ts`)

GET /search?q= (min 2 chars after trim, else all-empty result) → SearchResults (types.ts):
max 5 hits per group, insensitive contains. parts: partNumber/name → route /parts/:id,
label `PN — name`, sublabel category label. documents: docNumber/title → /documents/:id.
ecns: ecnNumber/title → /ecns/:id, sublabel status. ecrs: ecrNumber/title → /ecrs/:id.
manufacturers: name → sublabel `<n> linked parts`, route /parts (no detail page; label name).

### My Work (`src/routes/mywork.ts`)

GET /my-work → MyWork (types.ts), all scoped to req.user:
pendingReviews (my EcnReviews with decision PENDING on IN_REVIEW ECNs, newest first);
pendingStageApprovals (my undecided stage approvals on the current step, newest first);
inWorkRevisions (my created IN_WORK revisions + the managing active ECN ref via ecnItemsTo, newest first, max 20);
openEcrs (my created OPEN ECRs as EcrSummary, newest first, max 20);
activeEcns (ECNs I created with active status, as EcnSummary, newest first, max 20).

### BOM export (in `src/routes/bom.ts`)

GET /revisions/:id/bom/export.csv → text/csv attachment `<partNumber>_rev<label>_bom.csv`.
Multi-level walk identical to the tree endpoint (resolved revisions, depth cap, cycle stop,
no asOf filter). Columns: Level,Find,Part Number,Part Name,Category,Revision,Lifecycle,
Quantity,UoM,RefDes,Notes,Effective From,Effective To. Proper CSV quoting (RFC 4180).

GET /revisions/:id/export/step → `application/step` attachment
`<partNumber>_rev<label>.stp`. ISO 10303-21 (Part 21) AP242 physical file carrying the
**product structure only** — the assembly tree, quantities and part identification. It holds
no geometry: opened in a CAD system it yields an empty assembly, not a model. Same walk,
resolved revisions, depth cap and cycle stop as the CSV export, and the same item-level
filter and redaction (rules X4/X5) — a part the caller may not read becomes a
`RESTRICTED-<walkOrder>` node holding its position, never a silently dropped line.
One `PRODUCT_RELATED_PRODUCT_CATEGORY('part', ...)` instance per file carrying every product
(PDM Schema Usage Guide r4.3 §2.1.1), with the TurboPLM category hung beneath it via
`PRODUCT_CATEGORY_RELATIONSHIP`. Strings escaped per Part 21: apostrophe and backslash
doubled, non-ASCII via `\X2\` (4 hex per BMP code point) or `\X4\` (8 hex above U+FFFF).

### Consolidated BOM (in `src/routes/bom.ts`, walk in `src/lib/bomExplode.ts`)

`GET /revisions/:id/bom/summarized` and `…/bom/summarized.csv` — one row per DISTINCT part in
the exploded structure with the quantity the whole product takes, which is a different question
from the indented tree and the one a buyer or a contract manufacturer actually asks. Both take
`?buildQuantity=` (integer, 1…1,000,000, default 1; anything else is a 400, including `1.5`).
CSV columns: Part Number,Part Name,Category,Stock UoM,Qty Per Assembly,Total Qty,Occurrences,
Lowest Level,Used Under,Note — `Used Under` is space-separated inside the field, and `csvField`
neutralises leading formula characters as everywhere else.

Rules, all of them load-bearing:

- **SB1 — one walk.** `lib/bomExplode.ts` holds the single multi-level explosion, used by this
  endpoint AND by the material-requirements sheet in `routes/materials.ts` (rule N3). Two
  roll-ups of the same structure is how a product ends with two quantities on two screens and
  no way to tell a buyer which to believe. Same resolved-revision rule, depth cap
  (`MAX_EXPLODE_DEPTH = 15`) and cycle stop as the tree.
- **SB2 — the walk applies NO access control.** It takes no viewer and prunes nothing; the
  caller redacts. That is rule X4 made implementable: a hidden descendant keeps its quantity in
  the roll-up and loses its identity, because a censored stock buy is wrong in the direction
  nobody checks. `parents` therefore carries part IDS out of the library, never part numbers —
  the route resolves them through the same `visibleIds` pass as the rows, so a restricted
  assembly cannot be named in the `Used Under` column of a part that happens to be readable.
- **SB3 — null, never 0, and what this edition does NOT yet compute.** The payload reserves
  `quantityPerAssembly: null`, `totalQuantity: null` and `unreconciled: {lineUom, partUom}` for
  a part whose LINE unit cannot be converted to its STOCK unit, and clients must render that
  null as blank: on a purchasing document `0` reads as "order none", which is a wrong number
  wearing the clothes of a real one. **This edition has no unit-conversion table, so the walk
  never produces it** — `unreconciled` is always `null` and quantities are summed exactly as the
  lines state them, the same arithmetic the material-requirements sheet has always used
  (rule N3). The consequence is worth stating plainly rather than discovering: a line that calls
  out a part in millimetres while the part is stocked in metres rolls up as a raw sum, and
  nothing on the screen says so. The null arm stays in the contract anyway, because adding
  conversion later is then a change to the walk plus one assignment rather than a renegotiation
  of a payload clients already read — and the CSV keeps its always-empty `Note` column for the
  same reason, since the header is what a saved spreadsheet was built against.
- **SB4 — `occurrences` counts PATHS, not BOM lines.** The schema permits one line per
  (parent, child) (`@@unique([parentRevisionId, childPartId])`), so a line count could never
  exceed the number of distinct parents. A part under a sub-assembly used twice is reached
  twice and counted twice, because the product contains it twice.
- **SB5 — the build quantity multiplies on the SERVER.** The screen and the CSV must round at
  the same point; multiplying in the browser is the two-line change that makes an export
  disagree with the page it was exported from.

### Editing a BOM in place (`bomEditable` on the tree, `src/routes/bom.ts`)

`GET /revisions/:id/bom/tree` carries **`bomEditable: boolean`** on every node: may the caller
change the lines of THAT node's own BOM. True requires both halves — the node's resolved
revision is `IN_WORK` **and** the caller holds write on the part — and it is false on a
redacted node and on one with no resolved revision.

- **S6 — the flag is about the node's assembly, not about the line that put the node there.**
  A line belongs to the assembly ABOVE it, so a row reads its own editability from its
  PARENT's flag, and the first level reads it from the revision being viewed. `toRows` in
  `BomTab.tsx` resolves that once on the way down and every row carries the answer as
  `lineEditable`; `bom.logic.test.ts` pins the off-by-one with a fixture where the released
  sub-assembly holds an In Work child and vice versa.
- **S7 — the flag must agree with the endpoint it predicts.** Nothing about the write side
  changed: `PATCH /bom-lines/:id` always took a line id and re-checked that line's own parent
  revision, at any depth. What is new is that a screen can know the answer before drawing a
  control. An Edit button that 409s on nearly every sub-assembly is worse than no button, and
  one that 403s on a closed programme is worse again — `tests/bom-tree-editable.test.ts`
  asserts both directions against the real endpoint, not against the flag's own inputs.
- **S8 — write access does not inherit downward.** Writing to a child's eBOM needs a write
  grant on the CHILD part; a grant on the top assembly carries none. That is the rule the CAD
  import walk already follows, and `writableIds` in `lib/acl.ts` is how the tree answers it —
  one query per level, never `assertCanWrite` per node (two queries each, and it throws where
  a walk must label a node and carry on).
- **S9 — the server reports capability, the client decides policy.** `bomEditable` describes
  each assembly on its own terms even under a RELEASED top assembly. `BomTab` gates the whole
  Actions column and every editable cell on the revision it is showing, so a frozen BOM reads
  as frozen; the route to a sub-assembly that is still In Work is its own page, which is what
  the locked rows' tooltips say.

### Frontend

- `pages/MyWork.tsx` at /my-work, sidebar "My Work" (InboxOutlined) first after Dashboard.
- Header (AppLayout): global search AutoComplete (debounced ≥2 chars, grouped options,
  navigate on select) + notifications Badge/bell Dropdown (poll every 30s; click item →
  mark read + navigate; "Mark all read"). Bell count = unread.
- `pages/EcnReport.tsx` at /ecns/:id/report — printable ECN notice (white page, no app
  chrome, print button → window.print(), @media print CSS): header (number/title/status/
  priority/effectivity/reason/description), affected items table (from→to, disposition,
  change description), reviewers/sign-offs, impact list. Route registered INSIDE RequireAuth
  but OUTSIDE AppLayout. EcnDetail gets a "Print notice" button linking there.
- BomTab toolbar gets an "Export CSV" button (href = api.bomExportUrl(revision.id)).
- BomTab carries an **Indented / Consolidated** Segmented toggle. Indented is the editable
  product structure; Consolidated renders `SummarizedBomTable.tsx` — read-only, its own build
  quantity (debounced into one request, and the same value in the Export CSV href), the
  server's `notes` shown as a visible warning, and a null quantity rendered as a labelled
  "unit clash" rather than blank or 0 — a branch this edition cannot currently reach, kept so
  the view needs no change when SB3's conversion lands. The tree stays mounted and hidden behind the toggle, so
  switching views keeps a half-expanded tree and the add/edit Form instance. The indented
  view's `asOf` filter does NOT apply to the roll-up, and the roll-up says so when one is set.
- BomTab's indented view is **directly editable** (`EditableBomCell.tsx`): Find #, Qty, UoM
  and RefDes are click-to-edit on any row whose `lineEditable` is true. Enter and blur commit,
  Escape abandons, an unchanged value sends nothing, and a FAILED save keeps the editor open
  with the draft in it — a colliding find number is correctable, and discarding what was typed
  is the wrong answer to it. Saves are PATCHes, one line at a time, SERIALISED through a queue:
  two find-number PATCHes in flight together both pass `assertFindNumberFree` and the loser
  trips the unique index, surfacing as "Duplicate value for a unique field". Reordering several
  numbers at once is still "Renumber in tens" — one `POST /revisions/:id/bom/bulk` call,
  checked against the BOM the batch would produce and parking the changing numbers before it
  writes the final ones. That call reads the lines from `getBom(revision.id)` with NO `asOf`,
  never from the rendered rows: renumbering is a property of the assembly, not of the view of
  it, and a subset renumbers onto numbers the omitted lines still hold. Its button is gated on
  `revision.bomLineCount`, for the same reason. Notes stays out of the cells deliberately: it
  is a paragraph shown ellipsised, and a one-line input over it would hide what it is about to
  overwrite. Every field remains reachable through the modal, because any column can be hidden
  from the ColumnPicker.
- After an inline save the tree is REFETCHED, quietly (no spinner, and the expanded rows are
  left alone). Patching in place would have to find every copy of the edited line — a
  sub-assembly used twice appears twice — and a changed find number reorders a level anyway.
- BomTab rows carry up to three actions, as icons with tooltips and aria-labels: Edit line and
  Remove line where `lineEditable`, and **Add a component under X** where the node's own
  `bomEditable` is true. The add form then POSTs to that node's revision, names the assembly
  in its title, warns that the change applies everywhere that assembly is used, and HIDES the
  option-conditions field (the server only accepts option values from the line's own parent
  part). A locked row shows a dash whose tooltip distinguishes the two reasons: the owning
  revision is not In Work ("revise SUB-204 to change its BOM"), or no write access to it.
- The component Select offers **New part** (a nested modal: name, category, optional part
  number, stock UoM) so a missing component does not end the task. It is NOT atomic with the
  line and says so — the part is announced as created in its own right, because `POST /parts`
  then `POST …/bom` is two transactions and the second can fail. The created part is pinned
  OUTSIDE the searched list (`fetchParts` replaces that list wholesale on a 300 ms debounce,
  which would otherwise drop it), and its stock UoM is copied onto the line, because neither
  add endpoint copies it and the default `ea` against a part stocked in metres is an
  immediate unit clash.

## Email, requirements and the workflow engine

### Email (`lib/mailer.ts` outbox dispatcher, `routes/email.ts`)

### Requirements & traceability (`src/routes/requirements.ts`)

Rules: **R1** numbering REQ-10001 (scan + P2002 retry). **R2** title/statement required
(statement ≤ 4000); type/priority enums; parentId must exist and must not create a cycle
(walk ancestors). **R3** edit gate: PATCH only while DRAFT (409 otherwise); transitions:
approve DRAFT→APPROVED, obsolete APPROVED→OBSOLETE (conditional updateMany). **R4** DELETE
only DRAFT with no children (409). **R5** links: exactly one of partId/documentId (400);
target must exist (404); duplicate (same requirement+target) 409; link/unlink allowed any
status. **R6** matrix: rows ordered reqNumber asc; covered = ≥1 part link; totals over all
requirements.
Endpoints: GET /requirements (search on reqNumber/title via escapeLike, status/type filters,
paged like /parts) · POST /requirements · GET /requirements/matrix (register BEFORE
/requirements/:id) · GET /requirements/:id · PATCH · POST /requirements/:id/transition
{action} · DELETE · POST /requirements/:id/links · DELETE /requirement-links/:id ·
GET /parts/:id/requirements (RequirementSummary[] satisfied by the part, reqNumber asc).

ReqIF 1.2 (OMG, namespace `http://www.omg.org/spec/ReqIF/20110401/reqif.xsd`):
GET /requirements/export/reqif → `application/xml` attachment; every requirement in scope,
reqNumber asc, hierarchy expressed by SPEC-HIERARCHY nesting rather than a parent attribute.
Link targets the caller may not read are redacted, not omitted (rules X4/X5).
POST /requirements/import/reqif (multipart) — ADMIN and ENGINEER only, VIEWER 403. Parses a
ReqIF document back into requirements; attributes this data model has nowhere to put are
dropped and counted in `unknownAttributesDropped`, which is the only trace of that and so is
reported to the caller rather than swallowed.
DTOs pinned in types.ts (linkedParts/linkedDocuments = counts of respective link kinds;
childCount; RequirementDetail.children as summaries ordered reqNumber asc).

### Workflow engine (`src/routes/workflows.ts` + hooks in ecns.ts)

Rules: **W1** templates admin-managed (requireAdmin on POST/PATCH/DELETE; GET any user):
name unique 1..100; steps array ≥1, each {name 1..100, rule ANY|ALL, role? OR userIds?
(≥1 total assignee source; both allowed)}; PATCH replaces steps wholesale when `steps`
present — 409 if the template has RUNNING instances; DELETE only with zero instances
(otherwise 409 "deactivate instead"). **W2** instantiation: POST /ecns/:id/transition
submit accepts optional workflowTemplateId — template must exist, be active, have ≥1 step
(400/404/409). In the SAME transaction as the status change: create EcnWorkflow
(templateName snapshot, currentSeq 1) + WorkflowTasks for ALL steps upfront (per step:
explicit assignees ∪ users with the step's role at instantiation, deduped; a step
resolving to 0 users → 409 naming the step). Notify TASK_ASSIGNED to step-1 users
(link /ecns/:id). With a workflow attached, flat-reviewer reset still runs (harmless).
**W3** decision: POST /workflow-tasks/:id/decision {decision:'approve'|'reject',comment?}
— 403 unless req.user is the task's user; 409 unless task PENDING, workflow RUNNING,
task.seq === currentSeq, and ecn.status IN_REVIEW. All effects in ONE transaction:
approve → mark task APPROVED; step completes when rule ANY (mark sibling PENDING tasks
of that seq SKIPPED) or rule ALL with no PENDING left in seq. Step complete: last step →
workflow COMPLETED (completedAt), ECN → APPROVED via conditional updateMany from
IN_REVIEW (approvedById = actor) + notify creator+all task users (ECN_APPROVED); else
currentSeq+1 + notify next-step users (TASK_ASSIGNED). reject → task REJECTED, workflow
REJECTED, ECN → DRAFT (conditional) + notify creator + task users (ECN_REJECTED).
**W4** gates in ecns.ts transition: `approve` 409 when a RUNNING workflow exists
("approval is managed by workflow <templateName>"); `reject`/`cancel` set a RUNNING
workflow to CANCELLED in the same transaction. **W5** GET /ecns/:id/workflow →
EcnWorkflowDetail (tasks ordered seq asc then id asc) or JSON null. **W6** my-work adds
pendingTasks (my PENDING tasks, task.seq = currentSeq, workflow RUNNING, ecn IN_REVIEW,
newest first). **W7** E13 flat-reviewer approve gate applies only when NO workflow
instance exists for the ECN. **W8** search gains a requirements group
(reqNumber/title → route /requirements/:id, sublabel = status).

### Frontend

- `pages/RequirementsList.tsx` (/requirements, sidebar "Requirements", ProfileOutlined,
  after Documents): Tabs "Requirements" (filterable paged table: REQ # link, title,
  ReqTypeTag, EcnPriorityTag, ReqStatusTag, links count, children count, created; New
  requirement modal incl. optional parent picker searching requirements) and
  "Traceability matrix" (totals Statistic tiles incl. uncovered highlighted; table:
  requirement, status, satisfied-by part links, doc count; uncovered rows tinted).
- `pages/RequirementDetail.tsx` (/requirements/:id): header (REQ # + title, tags,
  approve/obsolete/delete per R3/R4, edit modal while DRAFT), statement/rationale/
  acceptance, parent link + children table, links card (add part via part search, add
  document via document search — api.listDocuments exists; remove; role-gated).
- `components/part/RequirementsTab.tsx` — `{ part: PartDetailDto }` prop; lists
  api.getPartRequirements; PartDetail gets a "Requirements" tab (wired by integrator).
- `pages/WorkflowsAdmin.tsx` (/admin/workflows, admin section): template table
  (name, active Switch, steps summary, instances) + create/edit modal with a steps
  builder (add/remove/reorder rows: name, rule Select, role Select allowClear
  ADMIN/ENGINEER/VIEWER, users multi-Select from api.listUsers) + delete.
- `pages/EmailAdmin.tsx` (/admin/email): status card (configured/host/from via
  api.getEmailStatus, M365 setup instructions when unconfigured) + "Send test email"
  (admin) showing result.
- EcnDetail: Submit-for-review now opens a small modal with optional workflow template
  Select (active templates; "No workflow — flat reviewers" default) → transitionEcn with
  workflowTemplateId. When api.getEcnWorkflow(ecn.id) is non-null: hide the Reviewers
  card, show a "Approval workflow" card instead — antd Steps (one per seq: title=stepName,
  status by tasks) + task table (step, user, TaskDecisionTag, comment, decided) + inline
  Approve/Request-changes buttons with comment box when I have the actionable task.
  Refetch workflow with the ECN.
- MyWork: "Workflow tasks waiting on you" card (from pendingTasks) above reviews.
- AppLayout SEARCH_GROUPS gains Requirements group.

## Integration — API keys, webhooks, ERP exchange, variants, analytics

Foundations: `src/middleware/apikey.ts`
(apiKeyAuth, generateApiKey, hashApiKey), `src/lib/webhooks.ts` (WEBHOOK_EVENTS,
emitEvent, signPayload, dispatchPendingWebhooks). Routers `integration.ts`, `erp.ts`,
`variants.ts`, `analytics.ts` are already imported+mounted at /api in index.ts.

### I1 — API keys (`src/routes/integration.ts`, admin only for all three)
- GET /api-keys → ApiKeySummary[] (newest first; never returns key material).
- POST /api-keys {name, scopes:'read'|'write'} → 201 ApiKeyCreated — generateApiKey(),
  store prefix+keyHash, return `key` (full string) EXACTLY ONCE.
- POST /api-keys/:id/revoke → ApiKeySummary with revokedAt set (409 if already revoked).

### I2 — Webhooks (`src/routes/integration.ts`, admin only)
- GET /webhook-events → WEBHOOK_EVENTS as string[] (non-admin allowed).
- GET /webhooks → WebhookSummary[] with recentDeliveries = 5 newest deliveries.
- POST /webhooks {name, url (must parse as http/https URL, else 400), events: string[]
  (non-empty; every entry must be in WEBHOOK_EVENTS, else 400)} → 201 WebhookCreated
  (secret = crypto.randomBytes(24).toString('hex'), returned once).
- PATCH /webhooks/:id {name?,url?,events?,active?} → WebhookSummary. DELETE → 204.
- POST /webhooks/:id/test → {queued:true}: queue a `part.released` sample delivery to
  that hook only (insert a WebhookDelivery directly; dispatcher sends it).
- Event emission (call `emitEvent(tx, ...)` inside the existing transactions):
  `revision.released` + `part.released` when a revision reaches RELEASED (both the
  direct approve transition in parts.ts AND the ECN atomic release in ecns.ts);
  `revision.recalled` when a release is withdrawn (RM4) — emitted because
  `revision.released` is, since a subscriber that acted on the release has the revision
  live in a system this one cannot reach; **no** `part.recalled` counterpart, because an
  earlier revision of the part may still be released and in force, so claiming the part
  was recalled would outrun the data;
  `part.stage_changed` when a part moves (PS9 says when it is withheld);
  `ecn.submitted` / `ecn.approved` / `ecn.released` in the ECN transition;
  `ecr.raised` on ECR create; `document.created` on document create.
  Payload data: compact, ids + numbers + names (e.g. {partId, partNumber, revisionId,
  revision, lifecycle} / {ecnId, ecnNumber, title, status}).

### I3 — ERP exchange (`src/routes/erp.ts`)
- GET /erp/items.csv | /erp/items.json → the item master: every part with
  partNumber, name, category, uom, unitCost, the **in-force** released revision label (blank
  when the part has none released), its effectiveFrom, a pendingRevision + pendingEffectiveFrom
  for a released revision whose date has not arrived, lifecycle of latest revision, preferred
  MPN + manufacturer (AmlStatus PREFERRED, else blank). CSV uses the same csvField
  quoting/neutralization approach as bom.ts.
  - **In force, not newest.** It reported the newest RELEASED revision with no effectivity test
    and no column that could reveal the omission. That agreed with the rest of the product only
    while nothing released a future-dated revision in bulk; since a change order carries its
    effectivity date onto the revisions it releases (rule RM2) the two answers diverge routinely,
    and this feed — the one wired into purchasing and MRP — named the revision nobody should
    build yet, months before the cut-in. Resolved through `resolveDisplayRevision` over the
    RELEASED subset only: narrowing the input first keeps the effectivity rules in the one place
    that owns them, while stopping the resolver's last fallback ("any revision at all") from
    putting an IN_WORK draft in a column called Released Revision.
  - The pending columns exist because correcting the revision alone would make the feed go quiet
    exactly when a cut-in becomes certain. They never repeat the in-force revision, which they
    otherwise would for a part whose first release is future-dated.
  - One `now` for the whole export, so no two rows disagree about what is in force.
- GET /erp/bom/:revisionId.csv | .json → single-level BOM for ERP: parentPartNumber,
  findNumber, childPartNumber, quantity, uom, refDesignators. 404 if revision missing.
- POST /erp/import/parts {csv, dryRun} → ImportResult. Header row required with columns
  partNumber,name,category,uom,unitCost,description (order-independent, case-insensitive;
  unknown columns ignored; partNumber+name required). Existing partNumber → update
  (name/category/uom/unitCost/description), else create with revision A IN_WORK by the
  caller. Invalid category/unitCost → issue for that row, row skipped. dryRun=true does
  ALL validation and returns counts WITHOUT writing (wrap in a transaction that throws a
  sentinel to roll back, or validate-only path). Non-dry-run writes in ONE transaction.
- POST /erp/import/bom/:revisionId {csv, dryRun} → ImportResult. Columns
  childPartNumber,quantity,uom,findNumber,refDesignators. Edit gate: revision must be
  IN_WORK (409 otherwise). Unknown childPartNumber → issue+skip. Existing line for that
  child → update quantity/uom/refDes; else create (auto findNumber when blank, same
  rule 8 as bom.ts). Cycle rule 4 must still hold — reuse the same reachability check
  (import a part that would create a cycle → issue+skip, never a 500).

### I4 — Variants (`src/routes/variants.ts`)
- GET /parts/:id/option-groups → OptionGroupDetail[] (sortOrder, then id).
  `lineCount` per value = BomLineOption rows for that value.
- POST /parts/:id/option-groups {code,name,description?,required?,multiSelect?} → 201
  (code: /^[A-Z0-9_-]{1,20}$/i, unique per part → 409). DELETE /option-groups/:id → 204.
- POST /option-groups/:id/values {code,name,isDefault?} → OptionGroupDetail (the parent
  group, refreshed). DELETE /option-values/:id → 204.
- PUT /bom-lines/:id/options {optionValueIds:number[]} → {optionValueIds} — replaces the
  line's conditions. Edit gate: owning revision must be IN_WORK (409). Every id must
  exist and belong to a group of the revision's OWN part (409 otherwise).
- POST /revisions/:id/resolve-variant {selections:[{groupCode,valueCodes[]}]} →
  VariantResolution. Rules: a line with no conditions is ALWAYS included
  (`unconditionalCount`); a conditioned line is included iff at least one of its
  condition values is selected. Validate: unknown groupCode/valueCode → 400; a required
  group with no selection → 400 `"Select an option for <groupName>"`; a non-multiSelect
  group given >1 value → 400. `conditions` on each line = the option value codes.
  included/excluded ordered by findNumber.

### I5 — Analytics (`src/routes/analytics.ts`)
GET /analytics → AnalyticsKpis (types.ts). changeCycle: releasedLast90 = ECNs with
releasedAt within 90 days; avgDraftToReleaseDays = mean(releasedAt − createdAt) over
released ECNs (null when none, round to 1 decimal); avgReviewDays = mean(approvedAt −
createdAt) over approved-or-later ECNs; openByStatus covers all five EcnStatus keys.
bomHealth: partsNeverReleased = parts with no RELEASED revision; partsMissingCost =
unitCost null; revisionsInWork; releasedWithUnreleasedChildren = RELEASED revisions
having ≥1 BOM child part with no RELEASED revision. requirements: total/covered
(≥1 link)/approved. throughput: last 6 calendar months, `month` = 'YYYY-MM',
created = ECNs created that month, released = ECNs released that month, oldest first.
topCostDrivers: 5 parts with the highest rolled-up cost — reuse the roll-up logic in
`src/routes/cost.ts` (import or replicate; depth-capped, cycle-safe).

### Frontend — integration, ERP, variants, analytics
- `pages/IntegrationAdmin.tsx` at /admin/integration (admin): API keys table (name,
  prefix, scope, last used, created, Revoke) + create modal that shows the full key ONCE
  in a copyable Alert with a "copy" button and a warning it won't be shown again;
  Webhooks table (name, url, events tags, active Switch → updateWebhook, Test, Delete)
  + create modal (name, url, events multi-Select from listWebhookEvents) showing the
  secret once; expandable row per webhook listing recentDeliveries (event, status tag,
  attempts, response code, time).
- `pages/ErpExchange.tsx` at /erp (sidebar "ERP Exchange", under Sourcing): export card
  with download links (items CSV/JSON) and a revision picker (part search → revision
  select) for the BOM export; import card with a TextArea/Upload for CSV, target
  selector (Parts | BOM into a chosen revision), "Validate (dry run)" and "Import"
  buttons, and a result panel (counts + issues table).
- `components/part/OptionsTab.tsx` — part tab "Options" (shown for ASSEMBLY parts, or
  always): manage option groups/values; per BOM line condition editing lives in BomTab's
  edit modal (add an "Options" Select there: multi-select of the part's option values,
  loaded via listOptionGroups(revision.partId), saved with setBomLineOptions after the
  line save; only when the part has ≥1 option group).
- `pages/Configurator.tsx` at /configure (sidebar "Configurator", `ControlOutlined`):
  pick part+revision, render one Select per option group (multiple when multiSelect,
  defaults preselected from isDefault), Resolve button → summary Statistic row
  (included/excluded/unconditional) + included lines table (find, part link, qty, rev,
  condition tags) + collapsible excluded table.
- `pages/Analytics.tsx` at /analytics (sidebar "Analytics", `BarChartOutlined`):
  KPI Statistic cards (released last 90d, avg draft→release days, avg review days,
  open changes), BOM health card (list with counts, warning colouring when >0),
  requirement coverage (Progress), throughput table/inline bars by month, and a
  top cost drivers table. No chart library — use antd Progress/Table/Statistic only.
- AppLayout: add sidebar entries "ERP Exchange" (/erp), "Configurator" (/configure),
  "Analytics" (/analytics), and (admin only, alongside the other admin links)
  "Integration" (/admin/integration); extend the selectedKey prefix list. App.tsx:
  register all four routes (Integration wrapped in RequireAdmin like other /admin pages).

## Quality, projects, RFQ and CAD conversion

New routers to create and mount at /api in index.ts: `quality.ts`, `projects.ts`, `rfq.ts`.
Schema models: Nonconformance, CorrectiveAction, Project, ProjectPhase, ProjectDeliverable,
Supplier, Rfq, RfqLine, RfqQuote, plus DocumentVersion conversion columns.
Numbering: scan-max + retry on P2002, exactly like generatePartNumber —
`NCR-10001`, `CAPA-10001`, `RFQ-10001`. Project `code` is user-supplied
(`/^[A-Z0-9-]{2,20}$/i`, unique, 409 on duplicate).

### Q1 — CAD derivatives (EDIT `src/routes/documents.ts`)
- The CAD service (compose service `cad`, `CAD_SERVICE_URL`, default http://cad:4100)
  exposes POST /convert {storagePath, fileName} → {status:'DONE',glbPath,triangleCount,
  boundingBox} | {status:'SKIPPED',reason} | {status:'FAILED',error}.
- After a version is created (document create AND add-version), if the extension is
  step/stp/iges/igs/brep/brp set conversionStatus PENDING, respond immediately, then
  fire-and-forget the conversion and persist the outcome (DONE with glbPath/
  triangleCount/boundingBox, or FAILED with conversionError). Never block or fail the
  upload because of the CAD service — a request error just marks FAILED.
- DocumentVersionDetail gains conversionStatus, conversionError, hasGlb (glbPath != null),
  triangleCount, boundingBox (per types.ts).
- GET /document-versions/:id/glb → streams the derivative as model/gltf-binary, inline,
  404 when there is none. Reuse the existing header-sanitizing approach.
- POST /document-versions/:id/convert → re-runs conversion synchronously and returns the
  updated DocumentVersionDetail (409 when the format is not convertible).

### Q2 — Quality (`src/routes/quality.ts`)
| Endpoint | Behavior |
|---|---|
| GET /ncrs?status&search&page&pageSize | Paged<NcrSummary>, newest first; search matches ncrNumber/title |
| POST /ncrs | title+description required; optional partId/partRevisionId (must belong to that part, else 400), severity, quantityAffected>0, lotOrSerial → 201 NcrDetail (status OPEN) |
| GET/PATCH /ncrs/:id | PATCH blocked once CLOSED (409 "NCR <n> is closed"); capaId must exist |
| POST /ncrs/:id/transition {action} | contain: OPEN→CONTAINED; close: OPEN\|CONTAINED→CLOSED (requires a disposition, else 409 "Set a disposition before closing") sets closedBy/closedAt; reopen: CLOSED→OPEN clears closedBy/closedAt. Conditional updateMany + 409 on concurrent change |
| POST /ncrs/:id/escalate | 409 if the NCR already has an ecnId or has no part. Creates a DRAFT ECN (title `NCR <ncrNumber>: <title>`, reason = the NCR description, priority from severity: CRITICAL→CRITICAL, MAJOR→HIGH, else MEDIUM) with one EcnItem for the NCR's part — honoring rule E3 (advisory lock + active-ECN check; 409 with the existing message when the part is already on an active ECN) — links it, and notifies the NCR creator (`NCR_ESCALATED`) |
| GET /capas, POST /capas, GET/PATCH /capas/:id | ownerId must exist; PATCH blocked once CLOSED |
| POST /capas/:id/transition {action} | start: OPEN→IN_PROGRESS; verify: IN_PROGRESS→VERIFIED (requires rootCause AND correctiveAction, else 409) sets verifiedAt; close: VERIFIED→CLOSED sets closedAt (409 if any linked NCR is not CLOSED, listing their numbers); reopen: VERIFIED\|CLOSED→IN_PROGRESS clears verifiedAt/closedAt |

### Q3 — Projects (`src/routes/projects.ts`)
- GET /projects (Paged<ProjectSummary>; `currentPhase` = lowest-seq phase not PASSED,
  null when all passed; passedPhases counts PASSED).
- POST /projects: code/name/ownerId required; `phases` optional — when omitted create the
  default gate set seq 1..5: Concept, Design, Validation, Pilot, Production (status
  NOT_STARTED). Phase seq is assigned by array order.
- GET/PATCH /projects/:id; POST /projects/:id/phases (seq = max+1).
- POST /project-phases/:id/pass — **the gate rule**: 409 when any earlier-seq phase is not
  PASSED ("Pass gate <name> first"); 409 listing names when required deliverables are not
  COMPLETE or WAIVED ("Blocked by: <a>, <b>"); otherwise PASSED + passedAt/passedBy, and
  the next phase (if any) moves NOT_STARTED→IN_PROGRESS. Returns the full ProjectDetail.
- POST /project-phases/:id/deliverables, PATCH /deliverables/:id, DELETE /deliverables/:id
  (all return ProjectDetail except the delete → 204). Linked entity ids must exist (404).
- PhaseDetail.blockingCount = required deliverables not COMPLETE/WAIVED.

### Q4 — Supplier RFQ (`src/routes/rfq.ts`)
- Suppliers: GET /suppliers (all, name asc, quoteCount), POST (code unique, `/^[A-Z0-9-]{2,20}$/i`),
  PATCH /suppliers/:id.
- RFQ: GET /rfqs, POST /rfqs (DRAFT), GET/PATCH /rfqs/:id (PATCH DRAFT-only),
  POST /rfqs/:id/transition {send|close|cancel}: send DRAFT→SENT (409 when no lines) sets
  sentAt; close SENT→CLOSED sets closedAt; cancel DRAFT|SENT|CLOSED→CANCELLED.
- Lines: POST /rfqs/:id/lines (DRAFT only; quantity>0; duplicate part → 409
  "Part is already on this RFQ"), DELETE /rfq-lines/:id (DRAFT only, 204).
- Quotes: POST /rfq-lines/:id/quotes — allowed while the RFQ is SENT or CLOSED (409 in
  DRAFT: "Send the RFQ before recording quotes"); unitPrice>0; one quote per supplier per
  line (409 on duplicate); DELETE /rfq-quotes/:id (204, not after award).
- Award: POST /rfq-lines/:id/award {supplierId} — 409 unless the RFQ is SENT or CLOSED,
  409 when that supplier has not quoted the line. Sets awardedSupplier/awardedAt; when
  every line is awarded the RFQ becomes AWARDED (closedAt if unset).
- `RfqQuoteDetail.extendedPrice` = unitPrice × line quantity; `isLowest` = true for the
  minimum unitPrice on that line (ties: all tied quotes true). Quotes ordered price asc.

### Frontend — quality, projects, RFQ, CAD
- `pages/Quality.tsx` at /quality — Tabs "Nonconformances" / "Corrective actions", each a
  filterable paginated table + create modal; rows link to detail pages.
- `pages/NcrDetail.tsx` at /ncrs/:id — header (number/title/severity/status tags), details
  Descriptions (part link, revision, quantity, lot/serial, disposition, CAPA link, ECN
  link), edit modal, action bar (Contain / Close / Reopen; "Raise ECN" when no ecn and a
  part is set), and a CAPA linker (Select of open CAPAs → updateNcr{capaId}).
- `pages/CapaDetail.tsx` at /capas/:id — 8D-style sections (problem, root cause,
  containment, corrective, preventive) each editable via one modal, owner/due, action bar
  (Start / Verify / Close / Reopen) surfacing the 409 messages, and the linked NCR table.
- `pages/Projects.tsx` at /projects and `pages/ProjectDetail.tsx` at /projects/:id — the
  detail page renders the phase gates as a vertical timeline (antd Steps or a Card per
  phase, PASSED green / IN_PROGRESS blue / BLOCKED red), each phase listing deliverables
  with status Select (inline updateDeliverable), an "Add deliverable" modal (optional
  links to part/document/requirement/ECN via search Selects), and a "Pass gate" button
  disabled with a tooltip when blockingCount > 0.
- `pages/Rfqs.tsx` at /rfqs, `pages/RfqDetail.tsx` at /rfqs/:id (lines with an expandable
  quote comparison table — lowest price highlighted, award button per quote, awarded
  supplier tag), and `pages/Suppliers.tsx` at /suppliers.
- DocumentDetail: show the conversion state (Tag + triangle count + bounding-box size),
  a "Convert now" button when SKIPPED/FAILED and the format is convertible, and pass the
  GLB URL to CadViewer when `hasGlb` so heavy assemblies skip the browser CAD kernel.
- CadViewer: accept an optional `glbUrl` prop; when present load that instead of parsing
  the source file, and label the viewer "converted derivative".
- AppLayout + App.tsx: sidebar entries Quality (/quality, SafetyCertificateOutlined),
  Projects (/projects, ProjectOutlined), RFQs (/rfqs, ShoppingOutlined), Suppliers
  (/suppliers, ShopOutlined); register every route above; extend the selectedKey prefixes
  (including /ncrs and /capas mapping to /quality).

## CAD-driven BOM and eBOM / mBOM reconciliation

The eBOM is `BomLine` on a `PartRevision` — what engineering designed. The mBOM is the
`ProcessPlan` → `Operation` → `OperationMaterial` chain — what manufacturing consumes, and
where. They are deliberately separate structures; these rules connect them.

Schema additions to `OperationMaterial`:
`scrapFactor Float @default(0)` (0.02 = 2 % expected loss) and
`consumable Boolean @default(false)` (adhesive, solder, thread-lock — legitimately absent
from the eBOM, so it must not read as an mBOM-only defect).

### C1 — Assembly extraction (`cad/src/index.js`)
- `POST /assembly {storagePath, fileName}` → same status envelope as `/convert`:
  `{status:'SKIPPED',reason}` for non-CAD extensions, `{status:'FAILED',error}` when the
  kernel cannot read the file, else `{status:'DONE', root, nodeCount, maxDepth}`.
- `root` is an `{name, instances, children[]}` tree built from the occt `root` node.
  Siblings with the same name **and** the same subtree shape collapse into one node with
  `instances` summed — a STEP file repeats an instanced part once per placement, and a BOM
  wants quantity 4, not four lines. Unnamed products become `Unnamed`.
- occt wraps the real product in an anonymous root; when the root name is empty and it has
  exactly one child, that child becomes the returned root.

### C2 — The cBOM: persisted CAD structure (EDIT `src/routes/documents.ts`)
The CAD BOM is a first-class structure, not a transient read. Models `CadStructure`
(one per `DocumentVersion`, cascade-deleted with it) and `CadNode` (self-referencing tree:
`parentId`, `name`, `instances`, `depth`, `seq`). A `DocumentVersion` is immutable, so its
snapshot is versioned with the file and cannot drift from it.

- Extraction runs exactly where conversion does — after document create and add-version,
  fire-and-forget, and again on `POST /document-versions/:id/convert`. It reuses the
  `ConversionStatus` enum (`PENDING`/`DONE`/`SKIPPED`/`FAILED`) on `CadStructure.status`,
  with `error` for the failure text. Extraction never fails the upload.
- `GET /document-versions/:id/assembly` → `CadAssembly` serves the **persisted** tree and
  extracts on first access when no snapshot exists yet, so the kernel is not re-run per
  page view. Never 409 on format — a non-CAD file is `status:'SKIPPED'`.
- `POST /document-versions/:id/assembly/refresh` re-extracts and returns the new snapshot.
- **Part matches are resolved at read time, never stored.** A part created after the CAD
  upload must start matching immediately; a stored match would go stale. Resolution is one
  query over the distinct names: exact case-insensitive `partNumber` (`by:'PART_NUMBER'`),
  then case-insensitive `name` (`by:'NAME'`), else `match:null`. A name matching more than
  one part stays unmatched — guessing would put the wrong part on a BOM.

### C2a — cBOM ↔ eBOM reconciliation (`src/routes/bom.ts`)
- `GET /revisions/:id/cbom-reconciliation?documentVersionId=` → `CbomReconciliation`.
  Without the query parameter it picks the newest readable CAD version linked to the part
  or the revision; 409 `No CAD model is linked to this part` when there is none.
- Compares the CAD root's immediate children against the revision's eBOM, one row per
  part or unmatched CAD name, with `status`: `MATCH`, `QTY_MISMATCH`,
  `MISSING_IN_EBOM` (modelled but not released), `EXTRA_IN_EBOM` (released but not
  modelled), `UNMATCHED` (CAD product with no part). Same severity-first ordering as
  the eBOM ↔ mBOM view. This is the design-vs-engineering half of the triangle
  cBOM → eBOM → mBOM.

### C2b — cBOM version diff (`src/routes/documents.ts`)
- `GET /document-versions/:fromId/cad-diff/:toId` → `CadStructureDiff`: what changed in
  the model between two CAD versions. Rows are keyed by **full node path** (`A/B/C`) so a
  part appearing at two places in the tree is two rows, with `change`: `ADDED`, `REMOVED`,
  `QTY_CHANGED`, `UNCHANGED`. 409 when either version has no DONE snapshot.

### C3 — CAD → eBOM (EDIT `src/routes/bom.ts`, to reuse the cycle/find-number helpers)
- `POST /revisions/:id/bom-from-cad {documentVersionId, apply?, removeMissing?,
  createMissingParts?, recursive?}` → `CadBomProposal`. Reads the persisted cBOM (rule C2).
- Default scope is **one level**: the immediate children of the CAD assembly root map to
  this revision's eBOM lines. Deeper CAD levels belong to the child parts' own BOMs and are
  reported in `deeperNodeCount`.
- `recursive:true` imports the whole tree: every CAD node that matches a part **and** has
  children contributes its children to that part's latest IN_WORK revision. A matched part
  with no IN_WORK revision is skipped and reported in `skippedAssemblies` (with the reason)
  rather than failing the request — one un-editable sub-assembly must not block the rest.
  The response gains `assemblies[]`, one entry per imported level with its own counts.
- Each proposal line carries `change`: `ADD` (CAD node matched to a part not on the BOM),
  `QTY_CHANGE` (on the BOM with a different quantity), `UNCHANGED`, `UNMATCHED` (no part
  matched — nothing to add), `REMOVE` (BOM line with no corresponding CAD node).
- `apply:false` (default) computes the proposal and writes nothing.
- `apply:true` requires IN_WORK (409 with the standard lifecycle message) and applies
  `ADD` + `QTY_CHANGE` only. `REMOVE` is applied **only** when `removeMissing:true`, so a
  partial CAD export cannot silently strip a BOM.
- `createMissingParts:true` first creates a part per `UNMATCHED` name (generated part
  number, name = the CAD name, category `MECHANICAL`, plus revision `A`), turning those
  lines into `ADD`.
- 409 `The CAD file has no readable assembly structure` when the assembly status is not
  DONE. Cycle and find-number rules are the existing ones — a CAD node that would create a
  cycle fails the whole request with the existing cycle message.

### C4 — mBOM from eBOM (EDIT `src/routes/process.ts`)
- `POST /revisions/:id/process-plan/from-bom` → `ProcessPlanDetail`. Requires IN_WORK.
- 409 `Add eBOM lines before generating a manufacturing plan` when the eBOM is empty.
- Creates the plan when absent, then appends one operation (`seq` = max+1, name
  `Assembly`) consuming every eBOM line **not already consumed anywhere in the plan**,
  copying quantity and uom. 409 `Every eBOM line is already consumed by an operation` when
  there is nothing left to add — so the button is safe to press twice.
- `POST /operations/:id/materials` and `PATCH /operation-materials/:id` accept
  `scrapFactor` (>= 0, < 1) and `consumable`.

### C5 — Reconciliation (EDIT `src/routes/process.ts`)
- `GET /revisions/:id/bom-reconciliation` → `BomReconciliation` (per types.ts). Works with
  no plan (`hasPlan:false`, every eBOM line `MISSING_IN_MBOM`).
- One row per part appearing in either structure, with two mBOM figures rounded to 6 dp:
  `mbomNominalQuantity` = `Σ quantity` and `mbomQuantity` = `Σ quantity × (1 + scrapFactor)`.
  **The status compares the nominal figure** — a scrap factor is expected process loss, so
  it must not read as a discrepancy; `mbomQuantity` is reported for planning.
- `status`: `MATCH` (both, nominal quantities within 1e-6), `QTY_MISMATCH` (both, differ),
  `MISSING_IN_MBOM` (eBOM only — nothing consumes it), `CONSUMABLE_ONLY` (mBOM only and
  every consuming material is `consumable`), `EXTRA_IN_MBOM` (mBOM only, not consumable).
- Rows sort by severity — QTY_MISMATCH, MISSING_IN_MBOM, EXTRA_IN_MBOM, CONSUMABLE_ONLY,
  MATCH — then by partNumber, so defects are at the top.

### Frontend — the three BOMs
- Part tabs read design → engineering → manufacturing: `cBOM`, `eBOM`,
  `mBOM / Manufacturing`.
- `components/part/CbomTab.tsx`: a CAD-version selector, the extraction status with a
  refresh action, the cBOM as an expandable tree (product name, instances, matched part,
  unmatched flagged), the cBOM ↔ eBOM reconciliation panel, and a second selector to diff
  this CAD version against another.
- `components/part/BomTab.tsx`: an "Import from CAD" button (IN_WORK only) opens a modal
  that lists the CAD document versions linked to this part or revision, fetches the
  assembly, and shows the proposal table (change tag, CAD name, matched part, CAD qty vs
  BOM qty) with checkboxes for `removeMissing` / `createMissingParts` before Apply.
  Surface `deeperNodeCount` as a note, not an error.
- `components/part/ProcessTab.tsx`: a reconciliation Card above the operations — counts as
  a summary, a row per part with a status tag, and the consuming operations listed. A
  "Generate from eBOM" button when IN_WORK. Operation-material forms gain scrap % and a
  consumable switch.
- Tab labels on PartDetail become `eBOM` and `mBOM / Manufacturing` so the two structures
  are named the way manufacturing names them.

## Electronic signatures and controlled release

Shaped after 21 CFR Part 11 and ISO 13485: a signature is an immutable record of *who*
signed, *what* they signed, *what it meant*, and *when* — and it must stop being trusted
the moment the signed content changes. Models `SignatureRequirement` and
`ElectronicSignature`, enums `SignedEntityType` (`ECN` | `REVISION` | `DOCUMENT`),
`SignatureMeaning` (`AUTHORED` | `REVIEWED` | `APPROVED` | `QA_APPROVED`),
`SignatureStatus` (`VALID` | `VOIDED`), `SignatureAuthMethod` (`PASSWORD` | `EMAIL_CONFIRM`).

### S1 — Requirements (admin-configurable)
- `SignatureRequirement`: `entityType`, `meaning`, `seq`, and exactly one of `role` (any
  user holding it may sign) or `userId` (a named signer); `active` toggles it off without
  losing history. Unique on (`entityType`, `meaning`, `seq`).
- Admin-only CRUD at `/signature-requirements` (GET list, POST, PATCH, DELETE). 400 when
  neither or both of `role`/`userId` are given.

### S2 — Executing a signature (`src/routes/signatures.ts`)
- `POST /:entityType/:id/signatures {meaning, password?, confirmEmail?, comment?}` → 201.
- **Re-authentication is mandatory.** An account with a password must re-enter it
  (`authMethod:'PASSWORD'`); 401 `Password is incorrect` on mismatch. A Google-only account
  has no password, so it must retype its own email address exactly
  (`authMethod:'EMAIL_CONFIRM'`); 401 when it does not match. The method used is stored on
  the record, so the strength of each signature is auditable. Never accept a signature with
  neither component.
- 403 for VIEWER. 409 when the acting user does not satisfy any active requirement for that
  meaning, listing what is required. 409 `You have already signed this as <meaning>` when a
  VALID signature by the same user with the same meaning exists.
- The record captures a **standalone** copy of the signer's printed name and role plus the
  content hash — Part 11 §11.50 requires the record to be readable without joining to a
  user row that may later change.
- Signatures are append-only: there is no PATCH and no DELETE. They are voided, never
  removed.

### S3 — Content hashing and voiding
- `contentHash` is a SHA-256 over a **canonical** projection of the signed entity, built by
  `lib/signing.ts`:
  - `REVISION` — the part number, revision label, and every BOM line (find number, child
    part number, quantity, uom, ref designators) sorted. **Lifecycle is excluded**:
    advancing it is what the signature authorizes, so hashing it would make a release void
    its own authorization.
  - `ECN` — the ECN number, title, priority, disposition, and every item
    (part number, from/to revision labels) sorted by part number.
  - `DOCUMENT` — the doc number, title, category, and the latest version's file name plus
    byte size.
- `GET /:entityType/:id/signatures` → `SignatureManifest`: the current hash, every
  requirement with its signature (or null), and `complete`. Any VALID signature whose
  `contentHash` differs from the current hash is **voided in place on read**
  (`status:'VOIDED'`, `voidedReason` naming the change) before the manifest is returned —
  so a stale signature can never satisfy a release gate, even if nothing wrote to the
  entity through the API.

### S4 — Release gates
- ECN `approve` additionally requires every active `ECN` requirement to hold a VALID
  signature; 409 `Cannot approve: signatures outstanding for: <meanings>`.
- Revision `approve` (IN_REVIEW → RELEASED) requires the same for `REVISION`
  requirements; 409 with the same shape. Revisions released *through* an ECN are gated by
  the ECN's own manifest, not twice.
- With no active requirements for an entity type, nothing is gated — the feature is opt-in
  so an unregulated shop is unaffected.

### Frontend — signatures
- `components/SignaturePanel.tsx`, reused on `EcnDetail` and the part revision: the
  manifest as a table (meaning, who may sign, signer, date/time, method, status), a "Sign"
  button per unmet requirement the current user may satisfy, and a modal that takes the
  password (or email confirmation) plus an optional comment. Voided rows render struck
  through with their reason.
- A signature block suitable for printing appears on `EcnReport`: printed name, meaning,
  date/time and method per Part 11 §11.50.
- `pages/SignatureRequirementsAdmin.tsx` at `/admin/signatures` (ADMIN only, sidebar entry
  "Signatures" under Admin) for the requirement matrix.

## Supplier portal

External suppliers get their own scoped accounts, their own login, and their own thin UI.
The whole feature exists to let a supplier quote an RFQ **without** being able to see the
PLM — so the isolation rules below are the feature, not an afterthought.

Models `SupplierUser` (belongs to a `Supplier`; unique email; nullable `passwordHash`
until the invitation is accepted; single-use `inviteToken` + `inviteExpiresAt`; `active`)
and `RfqInvitation` (unique on `rfqId` + `supplierId`, with `invitedById`, `invitedAt`,
`respondedAt`).

### P1 — Two separate identities
- A supplier session is a **different kind of token** from an internal one: the JWT carries
  `kind:'supplier'` and rides in the `turboplm_portal` cookie, distinct from the internal
  `turboplm_token`, so the two sessions can coexist in one browser.
- `requireAuth` rejects a supplier token (401). `requireSupplierAuth` rejects an internal
  token (401). Neither is a superset of the other: an internal admin does **not** get
  portal access by virtue of being an admin, and a supplier can never reach `/api/*`
  internal routes. This is enforced at the middleware, not per-route.
- Portal routes live under `/api/portal/*` and are the only routes the supplier middleware
  guards.

### P2 — Accounts and invitations (internal side)
- `POST /suppliers/:id/users {email, name}` → 201 `SupplierUserDto` and a single-use
  invitation token valid 14 days. The token is returned **once** in the response (as
  `inviteUrl`) and stored hashed-at-rest is not required, but it is never returned again by
  any later read. 409 on a duplicate email.
- `POST /supplier-users/:id/reset-invite` → issues a fresh token, invalidating the old one.
- `PATCH /supplier-users/:id {active}` deactivates without deleting: a supplier who has
  quoted is part of the record.
- All three are ENGINEER-or-above; VIEWER is rejected by the existing write guard.
- `POST /rfqs/:id/invitations {supplierId}` (409 unless the RFQ is DRAFT or SENT; 409 if
  the supplier is already invited), `GET /rfqs/:id/invitations`,
  `DELETE /rfq-invitations/:id` (409 once that supplier has quoted — removing it would
  orphan the quote).

### P3 — Accepting and signing in (portal side, unauthenticated)
- `POST /portal/accept-invite {token, password}` → sets the password (min 12 chars, same
  rule as the admin bootstrap), clears the token, returns a portal session. 400 on an
  unknown, used, or expired token — with the same message for all three, so the endpoint
  cannot be used to probe which tokens exist.
- `POST /portal/login {email, password}` → 401 `Invalid email or password` for a wrong
  password, an unknown email, an inactive account, or an account that has not accepted its
  invitation. One message for every case.
- `POST /portal/logout`, `GET /portal/me`.

### P4 — What a supplier may see (the isolation rules)
- `GET /portal/rfqs` lists **only** RFQs this supplier is invited to **and** whose status is
  SENT, CLOSED or AWARDED. A DRAFT RFQ is never visible — invitations may be prepared
  before the RFQ is sent.
- `GET /portal/rfqs/:id` 404s (not 403) for any RFQ the supplier is not invited to, so the
  endpoint does not confirm that an RFQ exists.
- A supplier sees the lines, and **only their own quotes**. Competitors' prices, the
  quote count, `isLowest`, and which supplier won are all withheld. A line awarded
  elsewhere reports `awardedToMe:false` with no supplier named; awarded to them reports
  `awardedToMe:true`.
- `POST /portal/rfq-lines/:id/quotes` creates or replaces this supplier's own quote for the
  line (409 unless the RFQ is SENT; 409 once the line is awarded), stamps
  `RfqInvitation.respondedAt`, and reuses the existing quote validation (unitPrice > 0).
- `DELETE /portal/rfq-quotes/:id` withdraws their own quote while the RFQ is still SENT;
  404 for a quote that is not theirs.

### Frontend — portal
- Routes outside `AppLayout` so the PLM chrome never renders for a supplier:
  `/portal/login`, `/portal/accept-invite`, `/portal` (RFQ list), `/portal/rfqs/:id`.
  A minimal `PortalLayout` with the supplier's name and a sign-out control.
- `pages/portal/PortalRfqDetail.tsx` shows the lines with the supplier's own quote inline
  and a single "Submit quote" form per line — never a comparison table.
- Internal side: a "Suppliers invited" card on `RfqDetail` (invite, revoke, and whether
  each has responded), and supplier-user management on `Suppliers` with the one-time
  invitation link surfaced for copying.

## Serial / lot tracking and as-built records

The eBOM says what *should* be built; the as-built record says what *was*. This module
records real physical output and makes it traceable in both directions — the capability that
turns "a bad lot of cells shipped" from a guess into a list of serial numbers.

**One node type, deliberately.** A serialized unit (quantity 1, unique serial) and a lot
(quantity N, one code) are modelled as a single `BuildUnit` discriminated by `kind`, rather
than two tables. Genealogy is then a tree over one node type, so a recursive trace does not
need to branch on which table it landed in — the alternative doubles every query in the
module for no expressive gain.

Models: `BuildUnit` (kind `SERIAL`|`LOT`, unique `identifier`, `partId`,
`partRevisionId` — the revision it was built to, `quantity`, status, `builtAt`,
`shippedAt`, `notes`) and `AsBuiltLine` (`parentId`, `childId`, `quantity`, nullable
`bomLineId`, `substitution`, `recordedById`, unique on `parentId`+`childId`).
Enums `BuildKind` and `BuildStatus` (`IN_PROGRESS`|`COMPLETED`|`SCRAPPED`|`SHIPPED`).

### U1 — Identity and numbering
- `identifier` is user-supplied or generated. Generated serials are `SN-10001` upwards and
  lots `LOT-10001`, both scan-max **through `withNumberLock`** (lib/plm.ts) like every other
  generator — never the unlocked pattern.
- A `SERIAL` unit has `quantity` exactly 1; 400 otherwise. A `LOT` requires `quantity > 0`.
- `partRevisionId` must belong to `partId` (400) and must be RELEASED (409
  `Cannot build to <rev>: it is <lifecycle>`) — you do not build production hardware to an
  unreleased revision.

### U2 — Build status (`src/routes/units.ts`)
- `GET /build-units?kind&status&partId&search&page&pageSize` → `Paged<BuildUnitSummary>`,
  newest first; search matches identifier.
- `POST /build-units`, `GET/PATCH /build-units/:id`. PATCH is blocked once SHIPPED or
  SCRAPPED (409 `<identifier> is <status> and cannot be modified`).
- `POST /build-units/:id/transition {action}`: `complete` IN_PROGRESS→COMPLETED sets
  `builtAt`; `ship` COMPLETED→SHIPPED sets `shippedAt`; `scrap` from IN_PROGRESS or
  COMPLETED → SCRAPPED; `reopen` COMPLETED→IN_PROGRESS clears `builtAt` (409 when it is
  already consumed by a parent — reopening would invalidate that parent's record).
  Conditional `updateMany` + 409 on concurrent change, as elsewhere.

### U3 — Recording what was consumed
- `POST /build-units/:id/as-built {childId, quantity, bomLineId?}` → 201 `BuildUnitDetail`.
- The parent must be IN_PROGRESS (409 `<identifier> is <status> — reopen it to change the
  as-built record`).
- The child must be COMPLETED or SHIPPED (409 `<identifier> is <status> and cannot be
  consumed`): you cannot build something into a product before it is itself finished.
- **Cycle prevention**, same shape as the BOM's: a unit may not appear in its own genealogy,
  transitively. Serialize with `pg_advisory_xact_lock(hashtext('turboplm-as-built'))` and
  check inside the transaction, so two concurrent records cannot both pass.
- A SERIAL child may be consumed by at most one parent (409 `<identifier> is already built
  into <parent>`) — one physical object is in one place. A LOT child may be split across
  many parents, but the total consumed may not exceed its `quantity` (409 naming the
  remaining balance).
- `substitution` is computed, never supplied: true when the child's part differs from the
  part on the referenced `bomLineId`. A `bomLineId` from a different revision than the
  parent's is 400. Omitting `bomLineId` records an unplanned consumption and is allowed —
  reality is what is being recorded.
- `DELETE /as-built-lines/:id` → 204, parent must be IN_PROGRESS.

### U4 — Genealogy, both directions (`src/routes/traceability.ts`)
- `GET /build-units/:id/genealogy` → `GenealogyNode` tree: what went into this unit,
  recursively, depth-capped at 15 with `truncated:true` at the cap. Each node carries the
  unit, the part, the consumed quantity, `substitution`, and whether it has open
  nonconformances.
- `GET /build-units/:id/where-consumed` → the forward trace: every unit this one ended up
  in, recursively, up to the topmost parents. This is the recall query — given a suspect
  lot, it answers which shipped serials contain it. Response includes `shippedUnits`, the
  subset with status SHIPPED, because that is the list someone has to act on.
- Both 404 on an unknown id and are read-only for any authenticated role.

### U5 — As-built vs as-designed (`src/routes/traceability.ts`)
- `GET /build-units/:id/deviations` → `DeviationReport` comparing the unit's as-built lines
  against the eBOM of its `partRevisionId`, one row per part with `status`:
  `MATCH`, `QTY_MISMATCH`, `MISSING` (on the eBOM, never consumed), `UNPLANNED` (consumed,
  not on the eBOM), `SUBSTITUTED` (an approved `BomLineAlternate` was used — reported
  distinctly, not as a defect). Severity-first ordering, then partNumber, matching the
  eBOM↔mBOM view.

### U6 — Unit effectivity on changes
- `Ecn.effectiveFromSerial String?` alongside the existing `effectivityDate`. Free text, not
  a foreign key: "effective from S/N 0042" is routinely written before that unit exists.
- Surfaced on `EcnDetail` and editable while the ECN is DRAFT or IN_REVIEW. 400 when both
  `effectivityDate` and `effectiveFromSerial` are set — an ECN is effective by date or by
  unit, and claiming both makes the cut-in ambiguous.
- **Releasing an ECN carries its `effectivityDate` onto every revision it releases**, as those
  revisions' `effectiveFrom`. Before this the date was recorded on the ECN and shown on screen
  but never applied, so a change order reading "effective 1 March" released revisions that were
  current immediately — two answers to one question, both on display. Only the EXPLICIT date is
  carried: the ECN's own `effectivityDate` falls back to the release instant when no cut-in was
  named, and an `effectiveFrom` of "now" means exactly what null means while reading as a
  decision somebody made. A unit cut-in carries no date at all (U6 makes the two exclusive), so
  those revisions are in force at release and the serial says which unit to cut in at.
- **Within one change order, a parent pins to the child released beside it**, not to the
  revision that change order supersedes. `pinChildRevisions` otherwise pins to the child in
  force at the moment of release — a child phasing in later is deliberately not what gets frozen
  into a parent — but that rule inverts for revisions released together: with a phase-in date
  neither is in force yet, and resolving by effectivity would pin the parent to the superseded
  child, so the new child revision would never enter the parent's structure. A child with no
  earlier release was already safe, since the resolver picks a future-dated release when nothing
  effective stands behind it; it is the child WITH a previous release where this matters.

### U7 — Quality linkage
- `Nonconformance.buildUnitId Int?` joins an NCR to a real unit. The existing free-text
  `lotOrSerial` stays for records that predate a tracked unit; when `buildUnitId` is set the
  API also returns the resolved unit, and `lotOrSerial` is left untouched.
- `GET /build-units/:id` includes its nonconformances, so a unit's quality history is on one
  page.

### Frontend — traceability
- `pages/BuildUnits.tsx` at `/build-units` (filterable table, create modal) and
  `pages/BuildUnitDetail.tsx` at `/build-units/:id`: header with kind/status tags, the
  status action bar, the as-built lines with an "Add consumed unit" modal (searchable unit
  picker, eBOM line selector), the genealogy tree, the deviation report, and linked NCRs.
- `pages/Traceability.tsx` at `/traceability`: pick a unit and see the forward trace, with
  shipped units called out as the actionable set — the recall view.
- Sidebar entries Build Units (`/build-units`) and Traceability (`/traceability`), both under
  Manufacturing; extend the `selectedKey` prefixes.

## Enterprise access — SSO and project permissions

Two capabilities: sign-in federated to a corporate identity provider, and project-scoped
access for people who should not see everything.

**Read this section as a DESIGN, not as a description of what runs.** What has shipped is A1
(the `state` cookie and the `email_verified` check in `src/routes/auth.ts`), A5's decision, and
the four models the rest of it needs — `IdentityProvider`, `SsoIdentity`, `ProjectMember` and
`Project.restricted`, all present in `schema.prisma`. What has NOT shipped is every endpoint
below it: there is no `src/routes/sso.ts`, no `/identity-providers` CRUD, no `sso` array on
`GET /auth/providers`, no `pages/IdentityProvidersAdmin.tsx`, and no project-member routes. So
the paths and files A2, A3, A4 and A6 name are the ones to create, not ones to look for. (A7 is
already superseded; item-level access shipped instead, as rules X1–X7.)

### A1 — Harden the existing OAuth callback first (`src/routes/auth.ts`)
The Google flow has two defects that must be fixed before any further provider is added,
because generalising the flow would multiply them:
- **No `state`.** The callback accepts any authorization code, so it is open to login-CSRF.
  Generate a random `state`, store it in a short-lived signed httpOnly cookie
  (`turboplm_oauth`, 10 minutes, `sameSite:'lax'`), and reject a callback whose `state` does
  not match (redirect to `/login?error=state`). Clear the cookie on use — one state, one
  callback.
- **No `email_verified` check.** The callback links a provider identity to an existing local
  account purely on matching email, which lets whoever controls an unverified address at an
  IdP take over the matching account. Never link or provision on an unverified email:
  redirect to `/login?error=unverified`. Google returns `email_verified` in userinfo; OIDC
  returns it as an id_token claim.

### A2 — Provider configuration (`IdentityProvider`)
Model: `slug` (unique, URL-safe), `displayName`, `protocol` (`OIDC` only — see A5),
`issuer`, `clientId`, `clientSecretEnc`, `discoveryUrl`, `enabled`, `autoProvision`,
`allowedEmailDomains` (String[]), `defaultRole`, `groupClaim`, `groupRoleMap` (Json),
`createdAt`/`updatedAt`.
- The client secret is **encrypted at rest** with AES-256-GCM under a key from
  `SSO_ENCRYPTION_KEY` (falling back to a key derived from `JWT_SECRET`, with a startup
  warning when the dedicated variable is absent). It is a write-only field: **no read
  endpoint ever returns it**, not even masked-but-recoverable.
- Admin-only CRUD at `/identity-providers` (GET list, POST, PATCH, DELETE). GET returns
  `hasClientSecret: boolean` instead of the value.
- `GET /auth/providers` (already public) gains `sso: [{slug, displayName}]` for enabled
  providers, so the login page can render the buttons. It must expose nothing else.

### A3 — The OIDC flow (`src/routes/sso.ts`)
- `GET /auth/sso/:slug/start` → 302 to the provider's authorization endpoint, resolved from
  the discovery document (cached in memory for 10 minutes; a fetch failure is 503
  `Identity provider is unavailable`, never a 500).
- Uses **PKCE** (S256), plus `state` and `nonce`, all three carried in the same short-lived
  signed cookie as A1. A callback missing or mismatching any of them is rejected.
- `GET /auth/sso/:slug/callback` exchanges the code, then validates the id_token
  **before trusting any claim**: signature against the provider's JWKS (cached), `iss`
  exactly equal to the configured issuer, `aud` containing the client id, `exp`/`iat` within
  60 seconds of clock skew, and `nonce` matching. Any failure redirects to
  `/login?error=sso`, and the reason is logged server-side only.
- On success the user gets the ordinary internal session cookie: SSO is a way to
  authenticate, not a third kind of identity. (Contrast the supplier portal, rule P1, which
  deliberately *is* a separate identity.)

### A4 — Provisioning and linking
- Linking order: existing `SsoIdentity` (provider + subject) → else a user with that verified
  email, which is linked and recorded → else provision, if `autoProvision`.
- `allowedEmailDomains`, when non-empty, is enforced on both provisioning **and** linking;
  otherwise redirect `/login?error=domain`.
- Role comes from `groupRoleMap` applied to the `groupClaim` values, first match wins, else
  `defaultRole`. A mapping may never grant ADMIN by default — an explicit map entry is
  required, so a misconfigured group claim cannot mint administrators.
- On every subsequent sign-in the role is **re-evaluated** from claims, so removing someone
  from an IdP group removes their access here. A role set manually in TurboPLM is overwritten
  by the mapping — the IdP is the authority when one is configured. `SsoIdentity` model:
  `providerId`, `subject`, `userId`, `lastLoginAt`, unique on (`providerId`, `subject`).

### A5 — SAML is deliberately out of scope
`protocol` is an enum with one value so the shape is ready, but SAML 2.0 is not implemented.
Correct SAML means XML canonicalisation and signature verification, where subtle bugs are
silent authentication bypasses; it is not something to hand-roll alongside everything else.
The login page must not advertise it. Revisit with a vetted library, as its own piece of work.

### A6 — Project membership (`ProjectMember`)
Model: `projectId`, `userId`, `projectRole` (`LEAD`|`CONTRIBUTOR`|`OBSERVER`), `addedById`,
`addedAt`, unique on (`projectId`, `userId`). `Project.restricted Boolean @default(false)`.
- An unrestricted project behaves exactly as today: every authenticated user may read it.
- A restricted project is visible only to its members and to global ADMINs. It is omitted
  from `GET /projects` and 404s (not 403) on direct access, so a restricted project's
  existence is not disclosed — the same rule as the supplier portal's RFQs.
- Writes to a restricted project require LEAD or CONTRIBUTOR; OBSERVER is read-only within
  it regardless of global role. Passing a phase gate requires LEAD.
- `GET/POST /projects/:id/members`, `PATCH/DELETE /project-members/:id`. Only a LEAD or a
  global ADMIN may change membership. The last LEAD cannot be removed or demoted (409),
  so a restricted project cannot be orphaned.

### A7 — (superseded)
This tier adds **project**-level roles. Item-level access control, originally scoped out
here, now exists: see the "Item-level access control" section (rules X1–X7), whose grants
govern parts, documents, ECNs, projects and build units independently of project
membership.

### Frontend — enterprise access
- `pages/IdentityProvidersAdmin.tsx` at `/admin/sso` (ADMIN only, `KeyOutlined`): provider
  table, create/edit modal with the group→role map editor, and a secret field that shows
  "configured" rather than any value.
- `pages/Login.tsx`: a button per enabled SSO provider from `GET /auth/providers`, and
  friendly text for each `?error=` code (`state`, `unverified`, `domain`, `sso`).
- `ProjectDetail`: a Members card (add/remove, role select) and a "Restricted" toggle, both
  visible only to a LEAD or global ADMIN. (Item visibility is governed separately by the
  X-rules' grants.)

## Spreadsheet BOM import (`backend/src/lib/bomImport.ts`, `backend/src/routes/bomImport.ts`)

A multi-level bill of materials read out of a CSV export, previewed before anything is
written. Distinct from the ERP exchange import (`POST /erp/import/bom/:revisionId`) and
**the two must not be merged**: that one is a machine round-trip — a fixed
`childPartNumber,quantity` contract posted as raw CSV text, paired with the matching export,
single level, and it UPDATES the quantity on a line that already exists. This one is for a
person holding a spreadsheet: a file upload with column mapping, several levels at once,
parts it may create, and all-or-nothing. Same noun, two different jobs.

### B1 — The file is read by one pure function (`lib/bomImport.ts`)
- `planBomImport(rows, fieldMap, {targetPartNumber, profile})` is the only thing that interprets the
  file. It reports every problem the file has on its own and returns the edges it wants; it
  never claims they are legal.
- Two shapes are **detected, not asked for**: `PARENT_CHILD` when a parent column is mapped,
  otherwise `INDENTED` from a level column. A stated parent wins over an implied one. Neither
  → refused with "a list of parts with no parent is a catalog import, not a BOM". A third shape,
  `FLAT`, exists but is never detected — it is reachable only by the user naming the tool that
  wrote the file (rule B4), which is what makes it a statement rather than a guess.
- **The level convention is a property of the COLUMN, not the cell.** `OUTLINE` as soon as any
  cell carries a separator, else `PLAIN`. In an outline column `2` is the second top-level
  item (depth 1); in a plain column `2` is depth 2. Read per cell it is unanswerable, and
  reading it wrong puts a top-level sub-assembly one level down — saved, plausible, and wrong
  with nothing logged.
- `1.1.2` is depth 3 by segment count, never the number 1.12.
- **A first row naming the target is consumed as the root.** A CAD export lists the assembly
  itself at level 1 with components at level 2; imported naively the assembly becomes a
  component of itself and the cycle check reports a loop for an ordinary file. Consumed only
  when exactly one row sits at the shallowest depth, it is the first row, and it matches the
  target's part number — a lone shallowest row naming anything else is a sub-assembly with
  children, and guessing would silently drop a level.
- Header detection: `detectBomFieldMap(columns, rows?)`. **No spelling appears under two
  fields**, which is what keeps "Parent Part Number" from being claimed as the child and the
  whole BOM from importing inverted; the invariant is asserted in the tests, and the field
  resolution order is only a deterministic tiebreak. A lone `Item`/`Pos` column is
  reclassified from find number to level **only when its own values hold at least TWO outline
  codes**. Plain 1, 2, 3 is equally a find number and a flat BOM; and one hyphenated position
  (`3-1`, an ordinary find number) used to promote the whole column, after which every bare
  integer read as depth 1 and a flat parts list silently acquired a structure nobody asked
  for. Any real outline column has two multi-segment codes. A one-code outline column stays a
  find number and is recovered by mapping it by hand — the direction that fails loudly.
- **The decimal separator is a property of the COLUMN**, like the level convention and for the
  same reason: `1.500` is fifteen hundred or one and a half and the cell cannot say which.
  `detectNumberConvention` reads the column and lets only unambiguous cells vote — a cell with
  BOTH separators settles it (the last is the decimal), as does any lone separator NOT followed
  by exactly three digits. When nothing settles it, an ambiguous cell is **refused with both
  readings named**, never guessed: reading a German `1.500` as 1.5 understates every rollup
  that touches the line by a factor of a thousand, silently.
- An unreadable cell is a problem on its row, never a silent 1.
- Refused per row: no part number, no quantity, zero or negative quantity, an unparseable
  level, a level that skips a generation, a part listed inside itself, and a loop the file
  closes on its own.
- **The same child twice under one parent is two different things.** An indented export prints
  the tree depth-first and expands a sub-assembly's contents at EVERY place it is used, so a
  sub-assembly used twice restates its children identically — that is the format, not a
  mistake. A restatement (same parent, child and quantity) is dropped silently; a
  CONTRADICTION (different quantity) is a problem naming both numbers. Refusing the
  restatement rejected the commonest multi-level export there is, and the old advice ("add the
  quantities together") would have doubled the BOM.
- **A part is described by its own row, or by nothing.** In a parent/child file the parent is
  named on the CHILD's row, where Name, Description, UoM and Category all describe the child —
  so taking a new part's spec from the first row that merely mentioned it created the
  sub-assembly with the bolt's name and category, uncorrectable by its own later row. A parent
  the file never describes falls back to its part number (and still picks up the ASSEMBLY
  inference, since it has children). A row whose quantity is unusable is
  still kept as a structural position, so the rows below it keep the right parent instead of
  each reporting an invented second problem.
- Problems are collected, all of them, not thrown on the first — a user fixing a spreadsheet
  wants every bad row in one pass.
- Cap: 5,000 data rows.

### B2 — `POST /revisions/:id/bom-import` (multipart, field `file`, 2 MB)
- One endpoint, called twice: `dryRun=true` to preview, without it to apply. **No staging
  table** — the browser already holds the file, so re-posting to change a mapping costs the
  user nothing and saves two tables, a status machine and the gap between staged rows and the
  file they came from.
- Fields: `fieldMap` (JSON, **merged** field-by-field over the detected map so correcting one
  column does not discard the nine that were right), `createMissing`, `mode` = `ADD` |
  `REPLACE`, `dryRun`.
- 404 / 403 / 409 in rule X3 order on the target; 409 unless the target revision is IN_WORK.
- .csv/.tsv only. An .xlsx gets the same "open the workbook and save it as CSV" sentence as
  the catalog importer, because a second importer inventing a second answer to the same
  question is how a product starts contradicting itself.
- **The 2 MB cap is measured on the buffer, not on `req.file.size`.** Uploads are stored on
  local disk in this edition, so reading the file is correct; the cap is what would go wrong if
  that ever changed. An engine that streams the upload elsewhere leaves `size` undefined, and
  `undefined > MAX_BOM_BYTES` is silently false — a cap that does not exist rather than one that
  fails. A buffer's length is true either way, and it is the bytes this route actually parses.
  multer's 50 MB `limits.fileSize` is still the first-line cap; note it bounds what reaches
  storage, so a 50 MB upload is written to disk before the 2 MB rule rejects it.
- Four things the file does not get to decide, all answered here:
  1. **Does the part exist, and may this caller read it?** Resolved through `aclFilter('PART')`
     — never hand-written — so a restricted part answers exactly like an absent one. It must
     not report "already exists" either: that confirms a part number to somebody not entitled
     to know it.
  2. **May a missing part be created?** Only on explicit `createMissing`. Never implied: a
     typo in a part number must be reported as the typo it is, not quietly added as a part.
     Created as IN_WORK rev A, named from Name then Description then the part number, and unit
     to `ea`. A supplied number in the generated space needs no reservation here, because
     `generatePartNumber` allocates by scanning `MAX(partNumber)` rather than from a sequence,
     so a part this import creates is already counted the next time a number is generated.
     **Category: a part the file gives children to is an ASSEMBLY**, whatever its own row
     said is absent — being somebody's parent is not a guess about a part, it is the
     definition of the word. Applied only where the file stated no category, so it never
     overrides the user. Everything else defaults to PURCHASED. Without the inference a
     three-level import creates every new sub-assembly as PURCHASED, and the part master
     comes out of its first import claiming the input shaft assembly is bought in.
  3. **Can each PARENT take children?** A multi-level file writes onto sub-assemblies too.
     A parent whose own latest revision is not IN_WORK is refused **by name** — revising
     somebody's released part because a spreadsheet mentioned it is not a decision an importer
     makes. A released part is still fine as a leaf.
  4. **Would an edge close a cycle?** Checked against existing structure AND against the edges
     this same import has already accepted, over an adjacency map read once (`wouldCycle` /
     `addEdge`). `routes/bom.ts`'s `assertNoCycle` re-reads every BomLine per call, which is
     quadratic for an import and would not see the import's own earlier edges. Parts being
     created get placeholder negative ids, so a loop running through a new part is caught in
     the preview without writing anything.

  **Write access is checked on EVERY parent, not only the URL's revision.** This route writes
  lines onto any part the file names as a parent, and in the PARENT_CHILD shape that column is
  verbatim — so the parent need not be under the target or related to it at all. Checking only
  the target made the target revision a key that got past the one check at the top, and a
  caller holding READ on a part they were denied WRITE on could rebuild its BOM by naming it
  in a spreadsheet. `aclFilter` matches on ANY grant including read-only; only
  `assertCanWrite` narrows to WRITE. The rule is the house's, already stated in `routes/bom.ts`
  where the CAD import checks each sub-assembly: **WRITE on the top assembly does not extend
  downward.** Reported as a `problem` so it appears in the dry-run preview, named part by part.

- **The structure lock is `pg_advisory_xact_lock(hashtext('turboplm-bom-structure'))`** — the
  one-argument form, identical to `routes/bom.ts`. The two-argument form is a different lock
  space, so a lock taken that way round would serialise imports against each other and against
  nothing else, leaving them unsynchronised with the hand BOM edits the lock exists to serialise
  against. Worst of both.
- **The commit re-checks cycles and duplicates under that lock, on `tx`.** The preview's
  checks are read outside the transaction and are a snapshot — right to show a user, wrong to
  write on. Without the re-check two imports, or an import and a hand edit, can each read a
  graph in which their own edge is fine and both commit a cycle. A failure is a plain 409
  saying the structure moved, not a per-row problem: the preview the user approved was about
  something else. Note this is pinned structurally, not behaviourally — a single-threaded
  suite cannot interleave a competing write into the window.
- **`removing` redacts children the caller cannot read** ("A part you do not have access to"),
  and counts them. It is built by revision id, so without redaction the REPLACE preview is an
  existence oracle for restricted part numbers. Rule X4: redact, never omit.
- **Find numbers are tracked as a set of what is taken, per revision, not a high-water
  counter.** A counter cannot see the numbers the file supplies, so it re-issues one and the
  unique index aborts the whole import with a database error instead of a sentence.
- **The already-on-BOM check covers every revision written to**, not only the target. REPLACE
  clears the target alone, so a component already on a sub-assembly is still a duplicate in
  both modes — reported by name rather than hitting the unique index as a 500.
- `ADD` refuses a child already on the target BOM, naming it; `REPLACE` deletes the target
  revision's lines first and rebuilds. **A dry run in REPLACE mode returns `removing`** — the
  lines about to be deleted, each flagged `inFile` when the file lists it again and so rebuilds
  it. A preview that showed only what ARRIVES would invite the reader to approve deletions
  they were never shown.
- A row naming the target part is consumed as the root when it is first (see B1) and
  otherwise refused **by name** — "this would create a loop" is true and tells the reader
  nothing, while "ASM-1000 is the assembly this bill of materials belongs to" names the row
  and the mistake. A find number supplied by the file is used when free
  and **silently replaced when taken** — it orders a printed BOM and carries nothing the
  structure depends on, so failing a whole import over one would be the importer breaking on
  its least important column.
- **All or nothing.** One transaction, and any problem refuses the whole import with 422 and
  the full preview in the body — even when the caller asked to apply it. Importing "the good
  rows" leaves a structure that is neither the file nor what was there before, with nothing
  saying which level stopped and a second attempt that collides with the first.
- 200 for a dry run, 201 with `applied: {partsCreated, linesCreated}` on success, 422 with
  `problems` otherwise. Audited as `entityType: 'BOM_IMPORT'`.

### B3 — Frontend
- "Import from spreadsheet" on the BOM tab, beside "Import from CAD", editable revisions only.
- The preview table IS the server's answer about the file that is about to be applied, not a
  client-side rehearsal of it — same request, `dryRun` the only difference.
- Import is **disabled** while any problem stands, with the reason on the hover. Changing the
  mapping, `createMissing` or the mode re-previews immediately.
- The client reads this endpoint's 422 body instead of throwing it away (`alsoOk` on
  `requestForm`), because the problem list is the most useful thing it returns.

### B4 — ECAD profiles: reading a KiCad or Altium export (`BomImportProfile`)
- Three profiles — `GENERIC`, `KICAD`, `ALTIUM` — **chosen by the user, never detected.** An
  unknown value on the wire reads as `GENERIC`, the strictest behaviour, not as a profile nobody
  implemented. `GENERIC` is the server default and travels as the absence of the field.
- A chosen profile is the ONLY way to reach the third shape, `FLAT`. B1's refusal of a file with
  no structure column stands for every generic file and is not weakened: what changes is that a
  schematic tool exports one level by construction, and the parent is not being guessed at all —
  it is the revision in the URL. A parent or level column still wins if the file has one.
- **In a `FLAT` file the same part again is another placement, and the rows are MERGED.** This
  is the exact opposite of B1's restatement rule, so the shape decides and never the row. An
  ungrouped export writes one row per designator — R1, R2, R3, quantity 1 each — which the
  restatement rule drops as two identical repeats, leaving an assembly needing one resistor
  instead of three, silently. No contradiction is reported, because two rows naming the same part
  is what the format is.
- **The merged quantity is COUNTED off the merged designators, not added up.** Where a row says
  where its parts go, the designators are the placements. Adding was wrong in both directions and
  the designator merge proved it, because that merge de-duplicates: the same row twice,
  `C13,C14,C15` at a quantity of three, came out as six against three designators, and the
  overlapping groups `R1,R2` and `R2,R3` as four against three. Each wrote a line the part page
  then complains about on sight — the disagreement `countDesignators` exists to make impossible —
  and each would have bought parts the board does not take. Counting the union keeps every case
  adding got right, one row per designator included, because there each row contributes a
  designator no other row has. With no designators to count the sum stands: a file that does not
  say where its parts go cannot tell another placement from the same one restated, and the
  understated BOM is the worse reading.
- **Quantity comes from the designator cell only when no quantity column is mapped.** A file that
  has the column and left a cell empty has a hole in it, and inventing a quantity would hide it.
  A cell naming nothing counts as 1.
- **Designator ranges expand.** `C13-C15` is three components. `countDesignators` must stay in
  step with `countRefDesignators` in `frontend/src/components/part/BomTab.tsx`: if the importer
  read a range as one and the BOM table read it as three, the table would warn about a line the
  importer had just written.
- **Profile header overrides live outside `BOM_HEADER_ALIASES`** and win over it for that run.
  The alias table carries one meaning per spelling, asserted by test, so a spelling whose meaning
  depends on the writing tool cannot live there. Altium's `Comment` and KiCad's `Value` hold the
  component value, not a remark, and map to `name`; a `Description` column still wins for
  `description`. Overridden spellings are also WITHHELD from the generic pass — claiming first is
  not enough, because `notes` resolves before `name` and would take `Comment` anyway.
- **Rows the file marks as not populated are IMPORTED as empty positions**, as lines with
  `BomLine.fitted` false, counted as `notFittedImported`. Two polarities, because the tools chose
  opposite ones: KiCad's `DNP` cell means do-not-place when it has a value, Altium's `Fitted`
  means the opposite, and a cell that names itself (`DNP`, `Not Fitted`, `Fitted`) is read as
  what it says whatever the column is called. A blank or unreadable cell reads as fitted.
  Fitment is read for `FLAT` only.
- **A not-fitted row that names NO part is still dropped**, counted separately as
  `notFittedSkipped`. There is nothing to attach an empty position to. This is the case the
  read-order rule below exists for, and it is the only remaining drop.
- **Fitment is read BEFORE the part number, and the order is load-bearing.** A not-fitted row
  with no part number is dropped before the part-number check can refuse it: KiCad's CLI emits a
  row per DNP component, and a test point, fiducial or mounting hole marked DNP has no part
  number to give — reaching the ordinary refusal raised "No part number on this row.", and one
  problem refuses the whole import (rule B2). A stock KiCad export could not be imported without
  hand-editing it. Altium hid this by omitting not-fitted rows altogether, so only KiCad showed
  it. A row that IS fitted and names no part is still reported.
- A BOM line **has a fitment column** (`BomLine.fitted`, default true), which is why those rows
  are now imported rather than left out. Before it existed the importer had to choose between two
  wrong answers — out understates the BOM where the user can see it, in overstates it where
  nothing surfaces — and it chose out. The column makes the position importable without asserting
  the assembly needs the part: see rule BF1.
- **No part number, no import.** A schematic export identifies a component by designator and
  value, neither of which says which part it is, and a part number is never inferred from a value.
  Under a profile the refusal says what to add to the schematic rather than only that it is
  missing.
- **A manufacturer part number is a part number here, and it beats a distributor code.** The
  refusal above tells the user to export "the part number (or the manufacturer part number you buy
  against)", so `mpn`, `manufacturerpartnumber`, `manufacturerpartnumber1` (Altium's own spelling)
  and `mfrpartnumber` all map to the child part number — and they are listed BEFORE `sku`, because
  aliases are tried in order and an export carrying both must resolve to the part, not to the
  order code. Until they existed the instruction could not be followed: a file with an MPN column
  and nothing else was refused a second time, while one that also carried a Digi-Key SKU imported
  and created parts numbered by it.
- **EVERY fitment column is read, and `notFittedSkipped` counts PLACEMENTS.** KiCad emits
  `${EXCLUDE_FROM_BOM}` beside `${DNP}`, and taking only the first match meant the second was
  ignored without a word — which column won was decided by the order of the alias table rather
  than by the file. A row is not fitted if ANY of its fitment cells says so; an empty cell says
  nothing in either polarity, so a column an export leaves blank cannot drop a row by itself.
  "Excluded", which is what KiCad writes into that column, is in the VOCABULARY — an unrecognised
  cell still leaves the row in. Making an unknown cell mean "not placed" was tried and reverted:
  it was unnecessary, since the vocabulary already covered the case that motivated it, and it
  silently dropped eighteen ordinary values that had always imported ('n/a', 'none', 'tbd', a
  bare date, and every number but 0 and 1 — so '2' dropped while '0' kept). A row lost that way
  is lost quietly, since the count says a position went but never which.
- **`notFittedSkipped` counts POSITIONS, merged.** The dialog shows it as a component count and a
  grouped export puts many designators on one row, so counting rows understated it. Dropped rows
  that name designators are MERGED before counting, exactly as kept rows are, or "R1,R2" and
  "R2,R3" come to four positions on a board that has three. A dropped row with no designator cell
  contributes its own quantity, because reading designators alone reported one position for a row
  of twenty in a file with no reference column — the grouped case this count exists for.
- **A file whose rows are ALL not fitted says so, and keeps the count.** A depopulated variant
  was refused with "The file has no rows with a part number on them.", which was untrue — the
  rows had part numbers and were dropped as not placed — and the early return discarded
  `notFittedSkipped`, so nothing on screen could even show that rows had been left out. The
  message is chosen by whether anything was dropped for fitment, NOT by `problems` being empty:
  guarding on that brought the false message straight back as soon as one unrelated row also had
  something wrong with it, which is when the user most needs to know what became of the rest. The
  count goes out on the REFUSAL response as well as the success one, since the tag that displays
  it renders only when the field is there.
- **A problem's `line` is the row number the SPREADSHEET shows.** The parser drops blank rows, so
  reporting the position in the array it returns shifted every problem after a blank row by one;
  Excel writes blank rows when a range is saved as CSV and KiCad's BOM scripts emit them between
  sections. "Refuse the whole file, and say which row" (rule B2) makes that number the one thing
  that has to be right. `parseDelimitedTable` returns the numbers alongside the rows. A row, not
  a file line: a quoted field may contain newlines, so one record can span several lines, and the
  number the user can act on is the one down the side of their spreadsheet.
- **The find number the preview shows is the find number that will be written.** Both go through
  `allocateFindNumber`, which is the only place that decides one. The preview used to report the
  file's own value while the write silently replaced a value already taken on that revision, so a
  row asking for 10 against a revision that already had a 10 was approved as 10 and written as
  20. A collision is still absorbed rather than refused — the number orders a printed BOM and
  nothing structural depends on it — but a number quietly changed after approval is the kind of
  difference that makes a preview worth less than none. A REPLACE of the target allocates against
  an EMPTY set, because those lines are deleted before any are created.
- **The advice on a row that names the assembly itself depends on the shape.** In `FLAT`,
  `rootLine` is always null, so "move it to the top of the file" was printed on every such row —
  including one already at the top — and one problem refuses the whole file, so the user was
  refused and told to do what they had already done. A schematic export has no hierarchy to put a
  root row at the top of, so there the advice is to take the row out.
- **A find number out of int4 range is UNREADABLE, like a cell of "abc".** `findNumber` is an
  int4 and `allocateFindNumber` needs ten more than the highest it finds, so `FIND_NUMBER_MAX` is
  ten below the ceiling. A column of 3000000000 used to pass the safe-integer check and 500 on
  apply from a conversion error, after a preview that said ok — and it poisoned the next row too,
  since the allocator seeds from the highest number it has seen, so a row with an EMPTY cell was
  handed 3000000010. It is refused by row and by name, with the limit stated; silently treating
  it as absent would substitute a number the file did not ask for, which is what the preview
  exists to prevent. The allocator also never RETURNS one out of range: a row written before the
  cap existed can sit at the ceiling, and the next multiple of ten past it is not storable, so it
  falls back to the lowest free number and gives up the tidy multiples of ten.
- **A part number taken by a part the caller cannot see refuses the row without saying why.**
  The existence query is ACL-filtered, so such a part reads as absent; with `createMissing` the
  import tried to create it, hit the unique index and returned a bare 409 after an ok preview.
  The message says only that the row cannot be created — rule X4 forbids confirming the number
  to someone not entitled to know it, and no answer here is both leak-free and successful, since
  the number is taken and creating it is impossible. Too little said, consistently in the preview
  and the apply, beats a 409 that says too much after approval. Only with `createMissing`:
  without it the absent-part message already covers the row, and adding to it would be the
  disclosure X4 forbids.
- **The preview states the unit the line will be LEFT holding.** The write keeps the old unit
  where the file is silent, so rebuilding a BOM does not reset a deliberate one — but the preview
  reported the file's own null, so a line held in kilograms, re-imported from a file with no unit
  column, previewed as having no unit and then kept kilograms. The preview named the one thing
  about the line that looked like it was changing, and it was not.
- **The 201 reports the lines as WRITTEN, not as planned.** The response was the preview with
  `ok: true` on it, and the preview's find numbers are worked out before the transaction opens.
  Concurrently that is simply wrong: eight imports of eight children into one revision, each
  asking for find number 10, all returned 201 — seven naming a number another transaction had
  taken, while the database held 10 through 80. The write re-reads inside the transaction and is
  right; only the reply was stale. The unit comes back from the created row for the same reason,
  since where the file is silent and nothing is carried the column default decides it.
- Assembly variants and `Qty@<Variant>` columns are **not** imported; options (rule I4) are the
  mechanism for a line present only in some builds.

## Vendor catalog import

Bringing a vendor's parts catalog into the PLM. The hard part is not reading files — it is
that every vendor names its columns differently and that a careless import silently creates
thousands of duplicate parts. So the design is: stage everything, map explicitly, classify
every row, show the user what will happen, and only then write.

### BF1 — A BOM position that exists and is deliberately empty (`BomLine.fitted`)
`fitted` is a `Boolean NOT NULL DEFAULT true` on `BomLine`. False means the position is part of
the structure and nothing is installed in it: a footprint stuffed only on another variant, a
jumper fitted at test and removed, a connector the enclosure is drilled for but the base model
does not carry. The default is what makes every line written before the column keep meaning what
it meant — a false is always a deliberate statement, never an absence of data.

- **The structure views SHOW it; the roll-ups LEAVE IT OUT.** That split is the whole rule. A BOM
  is the one place that can say which footprint is empty, so `GET /revisions/:id/bom`, the tree,
  where-used and the ERP BOM export all carry the flag and keep the line. Cost, the quantity
  roll-up, material requirements, the substance roll-up and the STEP assembly all skip it.
- **Nothing inside an uninstalled assembly is installed.** Every reader that skips a not-fitted
  line also skips its SUBTREE. Zeroing the line while still walking into it would roll every
  descendant of an unstuffed module into the purchase — the expensive direction, and the one
  nothing downstream would question.
- **Zero is a KNOWN cost, not a missing one.** An empty position has `extendedCost: 0` and
  `missing: false`, and does NOT join `missingCosts`. Treating it as a gap would put a permanent
  "cost unknown" on every assembly above a DNP resistor and the buyer's figure would never
  resolve. This is the one way it differs from an unpriced part, which nulls every total above it.
- **Exclusion is decided per PART, after the walk, not per line.** `Explosion.notFitted` holds
  only parts that NO fitted position reaches: presence in `quantities` means the product really
  does contain the part, so a screw used twenty times and skipped once keeps its real total.
- **Every exclusion is said out loud.** `explodeBom` pushes ONE note naming the parts and counting
  the positions, so a part that vanishes from a material sheet or a summarized BOM does not make
  the sheet read as complete. Collapsed into one sentence because a populated board routinely has
  dozens of empty positions and thirty notes would read as thirty problems. The STEP export notes
  each omission by find number for the same reason.
- **The ERP BOM export KEEPS the row and adds a `Fitted` column** rather than dropping it: the ERP
  needs the structure to add up, and a row removed from an export is a structure that disagrees
  with the screen it came from. The column sits between `UoM` and `Ref Designators`, so a
  positional parser downstream needs updating.
- **Fitment is read before the access check, and discloses nothing.** It is a property of the
  LINE, which anyone who can read the BOM can read. A restricted part at an empty position costs
  zero; its identity and price stay withheld under rule X4.
- **Reference designators of an empty position still count under rule BW1.** The footprint is a
  real board location whether or not it is stuffed, so the quantity-versus-designators check is
  unchanged.
- **The importer writes it straight from the file, never carried over.** Every row either carries a
  not-populated marker or does not, so there is no "the file is silent" case to fall back on.
  Carrying the old value would leave a footprint stuffed in the new schematic empty in the BOM
  because it was empty before — the import failing to import the change.

### What the formats actually are (why the design looks like this)

| Source | Format | Notes |
|---|---|---|
| Anything, in practice | CSV / XLSX | The overwhelming majority. No agreed columns at all. |
| Digi-Key export | CSV | `Digi-Key Part Number`, `Manufacturer`, `Manufacturer Part Number`, `Description`, `RoHS Status`, `Lead Free Status`, `REACH Status` |
| Mouser export | CSV | `Mouser Part Number`, `Mfr. Part Number`, `Manufacturer Name`, `Description` |
| Farnell / Newark | CSV | `Order Code` / `Newark Part Number`, `Manufacturer Part Number` |
| RS Components | CSV | `RS Stock No.`, `Manufacturer Part Number` |
| BMEcat (+ ETIM) | XML | The formal standard, v5.0, from BME (1999). Dominant in EU electrical / HVAC / plumbing / MRO. Products in `<ARTICLE>` with `SUPPLIER_AID`, `MANUFACTURER_AID`, `MANUFACTURER_NAME`, `DESCRIPTION_SHORT`, and ETIM class/feature blocks. |
| McMaster-Carr | REST API | Client-certificate auth, approved customers only — no bulk file. Out of scope; noted so nobody looks for it. |

The through-line: **column mapping is the feature**, not parsing. Hence reusable named
mappings, vendor auto-detection from the header signature, and a mandatory preview.

Models: `CatalogMapping`, `CatalogImport`, `CatalogImportRow`. Enums `CatalogFormat`
(`CSV`|`XLSX`|`BMECAT_XML`), `CatalogImportStatus`
(`DRAFT`|`VALIDATED`|`COMMITTED`|`FAILED`|`CANCELLED`), `CatalogRowStatus`
(`NEW`|`UPDATE`|`DUPLICATE`|`INVALID`|`SKIPPED`|`COMMITTED`).

### V1 — Target of an import
A catalog row becomes up to three records, reusing the existing AML models rather than a
parallel universe of vendor parts:
- `Part` — the internal part (partNumber, name, description, category, uom, unitCost)
- `Manufacturer` — matched by name, case-insensitively
- `ManufacturerPart` — the MPN linking them, plus two new optional columns
  `distributorName` and `distributorPartNumber` recording the offer the row came from.
  One offer per row: multiple competing distributor offers for one MPN are **out of scope**
  (that is what the RFQ module is for), and the contract says so rather than implying more.

### V2 — Upload and staging (`src/routes/catalog.ts`)
- `POST /catalog-imports` (multipart, field `file`, 25 MB cap) → 201 `CatalogImportDetail`.
  Parses headers only far enough to stage rows; **writes nothing outside the import tables**.
  Detects the format from the extension and, for XML, from a `<BMECAT>` root.
  Auto-detects the vendor by header signature and returns `detectedVendor` plus
  `suggestedMappingId` when a built-in preset matches.
- Every source row is stored verbatim in `CatalogImportRow.raw`, so a mapping can be
  re-applied later without re-uploading the file.
- 400 `Unsupported file type` for anything but .csv/.tsv/.xlsx/.xml; 400
  `The file has no data rows` for a header-only file; 413 for oversize (the existing
  body-parser mapping already covers it).
- `GET /catalog-imports` (Paged), `GET /catalog-imports/:id`, `DELETE /catalog-imports/:id`
  (only while DRAFT/VALIDATED/FAILED/CANCELLED — a COMMITTED import is a record of what
  entered the system and is 409 `<file> is committed and cannot be deleted`).

### V3 — Mapping and validation
- `POST /catalog-imports/:id/validate {mappingId?, fieldMap?, defaults?}` → `CatalogImportDetail`.
  Re-runnable any number of times with a different mapping; each run replaces the previous
  classification and **writes nothing to Part, Manufacturer or ManufacturerPart**.
- `fieldMap` maps target field → source column name. Targets: `partNumber`, `name`,
  `description`, `category`, `uom`, `unitCost`, `manufacturerName`, `mpn`,
  `distributorName`, `distributorPartNumber`. `defaults` supplies values the file lacks
  (e.g. `category: 'PURCHASED'`).
- `name` and `mpn` are the only required targets: a catalog row without a description of
  what it is, or without a manufacturer part number, is not importable. 400 naming what is
  missing.
- Per-row classification, in this order:
  1. `INVALID` — a required target is empty, `unitCost` is not a number, or `category`/`uom`
     is not a valid value. `message` says which field and why.
  2. `DUPLICATE` — the same (manufacturerName, mpn) already appeared earlier **in this
     file**. The first occurrence keeps its own status; later ones are DUPLICATE, so one
     messy export cannot create the same part twice.
  3. `UPDATE` — a `ManufacturerPart` already exists for that (manufacturer, mpn). The row
     will amend the existing part rather than create one.
  4. `NEW` — everything else.
- The import moves to VALIDATED. Counts on the import are per status.

### V4 — Commit
- `POST /catalog-imports/:id/commit {createMissingManufacturers?, updateExisting?}` →
  `CatalogImportDetail`. 409 unless the import is VALIDATED (`Validate the import before
  committing`).
- Processes NEW and, when `updateExisting`, UPDATE rows. INVALID, DUPLICATE and SKIPPED rows
  are never written. Each committed row records its `partId`/`manufacturerPartId` and flips
  to COMMITTED, so the import is an audit trail of exactly what it created.
- A missing manufacturer is created only when `createMissingManufacturers` is true;
  otherwise those rows fail individually with `message` set, and the rest still commit — one
  unknown manufacturer must not abandon a 5,000-row import.
- Parts without a `partNumber` in the file get generated ones **through `withNumberLock`**.
  A bulk import is precisely the concurrent-burst case that made unlocked scan-max numbering
  fail, so this path must not reintroduce it.
- Commits in chunks inside a transaction per chunk, not one transaction for 5,000 rows, and
  reports partial success honestly: status becomes COMMITTED when every eligible row landed,
  FAILED when none did, and COMMITTED with a non-zero `failedCount` when some did.

### V5 — Reusable mappings
- `GET /catalog-mappings`, `POST`, `PATCH`, `DELETE` (`builtIn` mappings are read-only: 409
  `<name> is a built-in mapping`). Unique on `name`.
- Built-in presets seeded idempotently on boot for Digi-Key, Mouser, Farnell/Newark, RS
  Components and BMEcat, each with the `headerSignature` that identifies it.
- Saving a mapping from a completed import is the normal path to a house mapping, so
  `POST /catalog-mappings` accepts `fromImportId` to seed `fieldMap` from that import.

### Frontend — catalog import
- `pages/CatalogImports.tsx` at `/catalog-imports`: the import list with status and counts,
  and an upload control.
- `pages/CatalogImportDetail.tsx` at `/catalog-imports/:id`: a three-step flow — **Map**
  (target-field → column selects, pre-filled from the detected preset, with the first few
  source rows shown so the user can see what they are mapping), **Preview** (rows grouped by
  status, filterable, each INVALID row showing its reason, per-row skip), **Commit** (the two
  toggles, a plain-language summary of what is about to be created or amended, then the
  result). Never let Commit be the first button a user can reach.
- `pages/CatalogMappingsAdmin.tsx` at `/admin/catalog-mappings` for the mapping library,
  built-ins visibly read-only.
- Sidebar entry Catalog Import (`/catalog-imports`, `ImportOutlined`).

## Part classification, custom-attribute import, and materials

Three connected additions. Classification already exists and already drives per-class data;
the gaps are that the importer cannot reach custom attributes, and that nothing records what
raw material a part is *made from*.

### Where classification already stands (no new taxonomy)
`Part.category` (`ASSEMBLY`|`MECHANICAL`|`ELECTRICAL`|`PURCHASED`|`RAW_MATERIAL`|`SOFTWARE`)
is the classification, and `AttributeDef` is already keyed on `(category, name)` with a
`type` and a `required` flag — so each class already defines its own attributes, managed at
`/admin/attributes`. Nothing here replaces that. A second parallel taxonomy would split the
truth about a part across two systems, which is worse than the one that exists.

### N1 — Import can target custom attributes (EDIT the catalog import, rules V1-V5)
- `CatalogTargetField` gains a dynamic form: besides the ten fixed fields, a mapping target
  may be `attr:<attributeDefId>`, mapping a source column onto a custom attribute.
- `GET /catalog-imports/:id/targets` → the mappable targets: the fixed fields plus every
  `AttributeDef`, each with `{ key, label, category, type, required, options }`, so the
  mapping UI can group attributes by the class they belong to.
- Validation resolves each `attr:` target and checks, per row:
  - the def exists (else INVALID `Unknown attribute target attr:<id>`);
  - **the def's category matches the row's resolved category** (else INVALID
    `<label> only applies to <category> parts`) — an attribute belongs to a class, so a
    sheet-metal thickness must not land on a software part;
  - the value coerces to the def's `type` (`NUMBER` parses, `BOOLEAN` accepts
    true/false/yes/no/1/0, `DATE` parses ISO or `YYYY-MM-DD`, `LIST` must be one of
    `options`), else INVALID naming the field and the expected form.
- A `required` `AttributeDef` for the row's category with no mapped column and no default is
  INVALID: importing a part that violates its own class definition is not a favour.
- Commit writes `PartAttributeValue` rows alongside the part, in the same transaction, so a
  part never lands with half its attributes.
- `CatalogMappedRow` gains `attributes: { attributeDefId: number; value: string }[]`.

### N2 — Materials (`src/routes/materials.ts`)
Models `Material` and `PartMaterial`, enums `MaterialClass` and `MaterialForm`.

`Material` is the raw stock itself: `code` (unique), `name`, `materialClass`,
`specification` (the controlling spec — `AL 6061-T6`, `ASTM A36`, `PA66-GF30`), `density`
(g/cm³, so a volume can become a mass), `stockUom` (default `kg`), `unitCost`, `notes`,
`active`.

`PartMaterial` is what a part is **made from** — deliberately distinct from both `BomLine`
(which composes *parts*) and `OperationMaterial` (which consumes *parts* at an operation):
`partId`, `materialId`, `form`, `netQuantity` (what ends up in the finished part, in the
material's `stockUom`), `scrapFactor` (fraction lost to machining, trim or sprue — gross =
net × (1 + scrapFactor)), `stockSize` (free text the buyer orders against, e.g.
`40 × 40 × 220 mm bar`), `notes`. Unique on (`partId`, `materialId`, `form`).

- `GET /materials?search&materialClass&active&page&pageSize` → Paged, name asc, each with
  `partCount`. `POST /materials` (code `/^[A-Z0-9._-]{2,32}$/i`, unique, 409 on duplicate),
  `GET/PATCH /materials/:id`, `DELETE /materials/:id` (409 `<code> is used by <n> parts`
  when referenced — deactivate instead).
- `GET /parts/:id/materials`, `POST /parts/:id/materials`, `PATCH /part-materials/:id`,
  `DELETE /part-materials/:id` (204). `netQuantity > 0`; `scrapFactor >= 0 and < 1`, the same
  rule the mBOM already uses.
- Attaching material to an `ASSEMBLY` is allowed but reported as a note by N3, not blocked:
  an assembly's material normally comes from its children, yet adhesives and potting compound
  are real. Blocking it would make the honest case impossible.

### N3 — Material requirements for the mBOM (`src/routes/materials.ts`)
The point of the whole addition: **what do we need to buy to build this?**

`GET /revisions/:id/material-requirements?quantity=N` (N default 1, > 0) →
`MaterialRequirements`:
- Walks the released BOM tree from this revision using the existing resolved-revision rule
  and depth cap, accumulating each part's total quantity per build.
- `materials[]` — one row per `Material`, with `netQuantity`, `grossQuantity`
  (Σ net × (1 + scrapFactor) × cumulative part quantity × N), `stockUom`, `estimatedCost`
  (gross × `unitCost`, null when the material has no cost), and `fromParts[]` showing which
  parts contribute how much, so a surprising total can be traced to its source.
- `unspecified[]` — parts in the tree with **no** `PartMaterial` that plausibly need one:
  category `MECHANICAL` or `RAW_MATERIAL`. These are the holes in material planning, and
  reporting them is as valuable as the totals; a report that silently omits them would read
  as complete when it is not.
- `notes[]` — assemblies carrying direct material, and any truncation at the depth cap.
- Totals rounded to 6 dp before comparison or display, as elsewhere.
- `GET /revisions/:id/material-requirements/export.csv` for the buyer, reusing the existing
  CSV cell-escaping helper (which prefixes `'` to cells starting with `=+-@`).

### Frontend — materials
- `pages/Materials.tsx` at `/materials`: filterable list, create/edit modal, usage count.
- `PartDetail` gains a **Materials** tab (after mBOM): the part's materials with form, net,
  scrap %, gross, stock size, inline add/edit. For a `MECHANICAL` part with none, an
  informational Alert saying material is unspecified and will show as a planning gap —
  informational, never blocking.
- `components/part/MaterialRequirementsCard.tsx` on the mBOM tab: a build-quantity input,
  the totals table with estimated cost, the unspecified-parts warning, and a CSV export.
- Sidebar entry Materials (`/materials`, `ExperimentOutlined`); extend `selectedKey`.

## Document vault — check-out, check-in and locking

Right now two engineers can upload versions of the same document minutes apart and the second
silently wins. That is the gap Upchain closes with a vault, and it is the reason CAD-managed
PLM insists on check-out before edit.

Models: `Document` gains `lockedById`, `lockedAt`, `lockExpiresAt`, `lockNote`. A lock lives on
the **document**, not a version — you reserve the right to produce the next version.

### D1 — Taking and releasing a lock (`src/routes/documents.ts`)
- `POST /documents/:id/checkout {note?}` → `DocumentDetail`. 409
  `<docNumber> is checked out by <name>` when someone else holds it. Re-checking out your own
  lock is idempotent and refreshes the expiry rather than erroring — a user who lost their tab
  should not be stuck.
- `POST /documents/:id/checkin` (multipart `file`, `note?`) → creates the next version **and**
  releases the lock, in one transaction: a check-in that stored the file but left the lock
  held would be worse than either outcome alone. 409 `<docNumber> is not checked out by you`.
- `POST /documents/:id/cancel-checkout` → releases without a version. The holder, or an ADMIN.
- Locks expire after 7 days (`lockExpiresAt`). An **expired** lock may be taken by anyone; the
  response says whose lock was broken so it is never silent.
- `POST /documents/:id/break-lock {reason}` → ADMIN only, `reason` required, works on a live
  lock. Every one of these five actions is recorded by the existing audit middleware, and the
  reason is stored in `lockNote` so the trail explains itself.

### D2 — Vault discipline
- `POST /documents/:id/versions` (the existing direct upload) now **requires** the caller to
  hold the lock: 409 `Check out <docNumber> before uploading a new version`. This is a
  deliberate behaviour change and the whole point of the feature — without it the lock is
  decorative.
- Deleting a document requires no lock (it is not an edit of content) but is refused while
  someone else holds one: 409, so a delete cannot yank a file from under an editor.
- `DocumentDetail` gains `lock: { user, lockedAt, expiresAt, note, isMine, expired } | null`,
  so the UI can show state without a second call.

### D3 — Frontend
- `DocumentDetail`: a lock bar — "Check out" when free; "Check in" + "Cancel check-out" when
  mine; "Checked out by <name> since <date>" plus "Break lock" for an admin when someone
  else's. The upload control is disabled with the reason as a tooltip when the lock is not
  mine, rather than failing after the file is chosen.
- `DocumentsList` shows a lock column so a vault-wide view of who is holding what exists.

## Design review markup

Comment on a specific place in a model or drawing, discuss it, resolve it, and turn it into a
change request when it is real. This is Aras Visual Collaboration's job and Upchain's markup,
and it is the natural payoff for the CAD viewer and cBOM work already done.

Models `Markup` and `MarkupComment`; enums `MarkupKind` (`PIN_3D` | `BOX_2D` | `POINT_2D` |
`NOTE`) and `MarkupStatus` (`OPEN` | `RESOLVED` | `WONT_FIX`).

### K1 — Anchoring a markup
- A markup belongs to a `DocumentVersion`, never to a document: a comment about geometry is
  about *that* geometry, and must not silently follow a new upload.
- `geometry` is JSON whose shape depends on `kind`, and the contract fixes it:
  - `PIN_3D` — `{ point: [x,y,z], camera: { position: [x,y,z], target: [x,y,z] } }`. The
    camera is stored so "look at what I was looking at" actually works.
  - `BOX_2D` / `POINT_2D` — `{ page: number, x: number, y: number, w?: number, h?: number }`
    in **normalized 0–1 coordinates**, so a markup survives a zoom, a different screen and a
    re-render at another size.
  - `NOTE` — `{}`; a version-level remark with no position.
- 400 when geometry does not match the kind, naming the missing key. Out-of-range normalized
  coordinates are 400, not clamped: silently moving someone's markup is worse than refusing it.

### K2 — Endpoints (`src/routes/markup.ts`)
- `GET /document-versions/:id/markups?status=` → `MarkupDetail[]`, oldest first, each with its
  comment thread.
- `POST /document-versions/:id/markups {kind, geometry, body, page?}` → 201. `body` is the
  opening comment and is required — an anchor with nothing said is noise.
- `PATCH /markups/:id` (geometry and body of the opening comment, author or ADMIN only),
  `DELETE /markups/:id` (author or ADMIN; deletes its thread).
- `POST /markups/:id/comments {body}` → 201 `MarkupCommentDto`. Any write-role user.
- `POST /markups/:id/transition {action}` — `resolve` OPEN→RESOLVED, `wont-fix`
  OPEN→WONT_FIX, `reopen` from either back to OPEN. Records `resolvedById`/`resolvedAt`.
  Conditional update + 409 on concurrent change.
- `POST /markups/:id/escalate` → creates an `Ecr` from the markup (title from the opening
  comment, description carrying the thread and a link back), links it via `Markup.ecrId`, and
  409s if it already has one. This is the path from "that hole is in the wrong place" to a
  governed change.
- `GET /my-markups` → markups the caller opened or commented on that are still OPEN, so a
  reviewer can find their own open points.

### K3 — Notifications
Commenting notifies the markup author and every prior commenter except the actor; resolving
notifies the author. Reuses the existing outbox (`notifyUsers`), types `MARKUP_COMMENTED` and
`MARKUP_RESOLVED`.

### K4 — Frontend
- `components/cad/MarkupLayer.tsx` — a self-contained overlay taking
  `{ documentVersionId, kind, readOnly }`. It renders existing markups, places new ones on
  click, and shows the thread in a side panel. It must **not** modify `CadViewer`'s own
  behaviour when no markup is active.
- `components/DocumentMarkupPanel.tsx` — the composed unit (viewer + layer + thread list) that
  the caller drops into `DocumentDetail`. Exported self-contained so the page owner and the
  markup owner do not edit the same file.
- Resolved markups render muted and are hidden behind a "show resolved" toggle, because an
  old review should not clutter a current one.

## Service and as-maintained records

A shipped unit keeps changing: parts get replaced, upgrades get installed. The as-built record
says what left the factory; the as-maintained record says what is in the field now. This
extends the serial/lot work rather than duplicating it.

Models `ServiceRecord` and `ServicePartSwap`; enums `ServiceKind` (`REPAIR` | `UPGRADE` |
`INSPECTION` | `WARRANTY_CLAIM` | `DECOMMISSION`) and `ServiceStatus` (`OPEN` |
`IN_PROGRESS` | `CLOSED` | `CANCELLED`).

### G1 — Records
- A `ServiceRecord` is against a `BuildUnit` — only one with status SHIPPED or COMPLETED (409
  otherwise: you do not service something that was never finished).
- Fields: `serviceNumber` (`SVC-10001`, scan-max **through `withNumberLock`**), `buildUnitId`,
  `kind`, `status`, `title`, `description`, `reportedAt`, `closedAt`, `technicianId`,
  `ncrId?` (a field failure is often a nonconformance), `ecnId?` (an upgrade usually
  implements a change).
- `GET /service-records?buildUnitId&status&kind&search&page&pageSize`, `POST`, `GET/PATCH /:id`
  (PATCH refused once CLOSED), `POST /:id/transition {start|close|cancel|reopen}`.

### G2 — Part swaps: the as-maintained delta
- `ServicePartSwap`: `serviceRecordId`, `removedUnitId?`, `installedUnitId?`, `position?`
  (free text, e.g. "left motor"), `reason`. At least one of removed/installed is required
  (400) — a swap that neither removes nor installs anything is not an event.
- Rules: the removed unit must currently be inside the serviced unit's genealogy (409
  `<identifier> is not part of <serviced>`); the installed unit must be COMPLETED and not
  already consumed elsewhere, reusing the rule U3 single-parent check.
- Committing a swap **rewrites the as-built graph**: the removed unit's `AsBuiltLine` is
  deleted and the installed unit's created, under the same
  `pg_advisory_xact_lock(hashtext('turboplm-as-built'))` rule U3 uses. Doing it any other way
  would let genealogy and service history disagree, and then neither can be trusted.
- The removed unit is written off only when the request says so: `scrapRemoved` (boolean,
  default false). **Never inferred from `reason`.** Inferring it from prose scrapped working
  hardware on the standard phrasing "removed for bench test, no fault found" — SCRAPPED has no
  way back through the API, so a keyword match became permanent data loss. Otherwise the unit
  stays COMPLETED and, its as-built line now gone, is free to be installed elsewhere.
- Deleting a swap undoes **only what that swap did**: it un-scraps the removed unit only when
  that swap set `scrapRemoved`, so hardware written off independently afterwards is not
  resurrected. The restore also re-checks rule U3's consumable set, or it could re-create an
  edge whose child is IN_PROGRESS.

### G3 — As-maintained view
- `GET /build-units/:id/as-maintained` → the genealogy **as it stands now** plus
  `changes[]`: every swap that has touched this unit, newest first, with the service record,
  what came out, what went in and when. The existing `/genealogy` endpoint already returns
  current state; this one adds the history that explains how it got there.
- `GET /build-units/:id/service-history` → the unit's service records with their swaps.

### G4 — Frontend
- `pages/ServiceRecords.tsx` at `/service`, `pages/ServiceRecordDetail.tsx` at
  `/service/:id` (header, status bar, swaps table with an add-swap modal using searchable unit
  pickers, links to the NCR and ECN).
- `BuildUnitDetail` gains an **As maintained** section: the current genealogy with a change
  log beneath it, and a "Raise service record" action.
- Sidebar entry Service (`/service`, `ToolOutlined`).

## Item-level access control

The one architectural gap. Everything else so far has been additive; this changes what **every
read path** returns. A missed route is a data leak, not a cosmetic bug, so the rules below are
deliberately conservative and the verification requirement is part of the contract rather than
an afterthought.

Earlier work (rule A7) deliberately scoped this out and said so in the UI. That statement must
be removed as part of this change — a permission model users half-believe in is worse than none.

Models `AccessGroup`, `AccessGroupMember`, `ItemAcl`; enums `AclEntityType` (`PART` |
`DOCUMENT` | `ECN` | `PROJECT` | `BUILD_UNIT`) and `AclPermission` (`READ` | `WRITE`).

### X1 — The model
- `AccessGroup`: `name` (unique), `description`, `active`. `AccessGroupMember`:
  (`groupId`, `userId`) unique.
- **Five grant tables, one per protected type** — `PartAcl`, `DocumentAcl`, `EcnAcl`,
  `ProjectAcl`, `BuildUnitAcl`. Each holds the owning item's id, exactly one of `groupId` /
  `userId`, `permission`, `grantedById`, `grantedAt`, and carries **two** uniques:
  (`<item>Id`, `groupId`) and (`<item>Id`, `userId`). One polymorphic `ItemAcl` keyed by
  (`entityType`, `entityId`) was the original sketch and is deliberately NOT what shipped: a
  polymorphic pair cannot carry a foreign key, so deleting an item would leave its grants
  behind to be inherited by the next row to take that id, and X2's filter needs a real `acls`
  relation on each owning model rather than an id lookup. `AclType` (`src/lib/acl.ts`) is the
  string form — `'PART' | 'DOCUMENT' | 'ECN' | 'PROJECT' | 'BUILD_UNIT'` — and maps to the
  table.
- **Opt-in, exactly like signatures.** An item with **no** grant rows is readable and
  writable by everyone the existing role rules already allow. The instant it has one row, only
  the listed principals qualify. This is the only migration story that does not break a running
  install on deploy.
- A global `ADMIN` always passes, read and write. Otherwise no permission model can be
  recovered from once someone locks themselves out of an item.
- `WRITE` implies `READ`. A principal granted WRITE need not also be granted READ.

### X2 — One enforcement point (`src/lib/acl.ts`)
Enforcement must not be re-implemented per route. This module is the only place the rules live:
- `aclFilter(entityType, user)` → a Prisma `where` fragment restricting a query to visible
  ids. It must express "no ACL rows exist for this item **OR** the user is listed", which is
  `{ OR: [{ acls: { none: {} } }, { acls: { some: <principal> } }] }` — so every ACL-bearing
  model carries an `acls` relation and the filter is a relation filter, not an id list. An id
  list would not survive a table of any size.
- `assertCanRead(entityType, id, user)` → throws **404**, never 403: a 403 confirms the item
  exists, which is the leak the whole feature exists to prevent. Same rule the supplier portal
  already follows.
- `assertCanWrite(entityType, id, user)` → 404 when not readable, 403 `You do not have write
  access to this <type>` when readable but read-only.
- `visibleIds(entityType, ids, user)` → the subset of a given set that is visible, for
  redacting traversals in bulk without N queries.

### X3 — Where it is applied
Every list endpoint for an ACL-bearing type applies `aclFilter`. Every detail, update and
delete endpoint calls `assertCanRead`/`assertCanWrite` **before** any other validation, so an
error message cannot reveal an item's contents. This covers, at minimum: parts and revisions,
documents and versions, ECNs and items, projects, build units — and every nested read that
returns one of them (BOM lines, where-used, ECN impact, genealogy, deviations, baselines,
search, dashboards, analytics, exports).

### X4 — Traversals: redact, never omit
A BOM containing a part the caller cannot see is the hard case. Omitting the line is a lie
about the structure — quantities would not add up and a cost roll-up would silently
under-report. So a hidden child is returned as a **redacted node**: `{ redacted: true, id:
null, partNumber: 'Restricted', name: 'Restricted', … }` keeping find number and quantity.
The caller learns that something is there and how much of it, but nothing about what it is.
The same rule applies to genealogy, where-used and the deviation report.

Roll-ups (cost, material requirements) must report `redactedCount` when any contributor was
hidden, so a total is never presented as complete when it is not.

### X4a — Which of the two policies a list uses, and how to tell
X4 says redact rather than omit; X5 says search omits rather than redacts. Both are right, and
every new list endpoint has to pick between them. The question that decides it:

**Does the caller already know the thing exists, and would hiding it take away something of
theirs?**

- **YES → redact and keep the row.** A BOM line, a where-used consumer, a genealogy node: the
  structure is a fact the caller is entitled to, and omitting a row misstates it. `GET /watches`
  is the same case for a different reason — a follow is the caller's OWN row, which they created
  and can cancel. Drop it and they have an invisible subscription they cannot turn off; name it
  and the object is disclosed. So it is listed with `redacted: true` and the label
  "Restricted", which stays actionable without saying what it is. The same answer covers the
  risk register, the waiver register, the compliance roll-up and the duplicate-candidate list:
  a row dropped from any of them reads as "there is no exception here", which is the one
  conclusion a reader must never draw from an access grant they do not hold.
- **NO → omit, and do not count.** Global search, the filtered list endpoints and the activity
  trail (X5a). Here the
  list IS the answer rather than a traversal through an object the caller holds: nothing is
  misstated by an item's absence, and a `{ redacted: true }` row would publish how many
  restricted items exist — which is exactly the fact restricting them was meant to protect. A
  count is a disclosure when the count is the secret.

The test for a new endpoint: if a reader could draw a WRONG CONCLUSION from the row's absence
(a quantity that does not add up, a change that looks safe, a subscription they cannot find),
redact it. If the only thing absence hides is existence, omit it.

The omit case is pinned by `backend/tests/acl.test.ts` ("keeps restricted items out of search,
filtered lists and exports") and, for the activity trail, by `backend/tests/audit-acl.test.ts`. The redact case is pinned for traversals by the same file, and
for the registers by `backend/tests/risk.test.ts`; `GET /watches` is **not** yet pinned by a
test, and is the one standing case that could drift into the other without failing anything.

### X4b — A redacted reference renders as a tag, never a link
Any field that can arrive as the X4 stand-in must be rendered as a plain tag. `id` is null
exactly when `redacted` is set, so a client that links unconditionally produces a live link to
`/parts/null` labelled "Restricted" — a dead click that also puts the shape of a hidden item in
the URL bar.

Correcting the TYPE is not enough to catch this: TypeScript accepts `${null}` inside a template
literal, so ``<Link to={`/parts/${ref.id}`}>`` compiles whether or not the field is nullable.
Only an explicit branch catches it, and the narrowing must be on `'redacted' in ref` — not on
the truthiness of `ref.id`, which is null in exactly the case the branch is for. `RedactedRef`'s
own doc comment in `frontend/src/api/types.ts` has said "render the strings and do not link"
since it was written; the obligation is to use it.

(The hosted edition files this same rule as PM1a, where the first instance of it was found.)

### X5 — Search, notifications and exports
- Global search filters every group through `aclFilter`. A restricted item must not appear as
  a search hit, which is the most commonly missed leak.
- A notification whose `link` points at an item the recipient can no longer read is still
  listed (it is their history) but its link is nulled rather than 404ing on click.
- CSV and report exports apply the same filter and redaction as the screen they mirror.

### X5a — The activity trail (`src/routes/audit.ts`)
- **The trail is filtered by item-level access, and was not.** `/activity` is open to every
  role, `VIEWER` included, and that stays — the help page says so and it is a feature, not an
  admin console. But the endpoint answered with the whole trail regardless of grants, which
  made it a side channel straight around X1-X7: a part whose grants make it 404 for a caller
  still appeared here by id, by `path`, and — because `AuditLog.details` carries the sanitized
  request body — by name, category, unit and attribute values. Confirmed by test, not inferred.
- Rows naming an item the caller cannot read are **OMITTED, not redacted** — X4a's second case.
  A feed claims nothing by an item's absence, so nothing is misstated; "somebody changed
  something you cannot see" would be unactionable and still an existence disclosure.
- The filter uses `hiddenIds(type, user)`, the **complement** of `aclFilter`. `AuditLog` names
  its subject with a string column and an integer column and has no relation to walk, so
  `aclFilter` has nothing to attach to. The match is on **entity type AND id**: ids are
  per-table sequences, so a document and a part routinely share a number, and dropping rows by
  id alone hides an unrelated document.
- **`PROTECTED` IS THREE TYPES, NOT FIVE, AND THAT IS NOT AN OVERSIGHT.** `AclType` has five
  members but `ENTITY_PATTERNS` has no `/projects` or `/build-units` entry, so no stored row can
  carry `entityType` `PROJECT` or `BUILD_UNIT` — those two clauses could never match, and listing
  them made the filter read as if it covered five types while costing two `hiddenIds` queries per
  page load. What that leaves is a residual rather than a hole: a project row is still the
  caller's OWN row, about an item they could read when they wrote it, which is the same residual
  `details` leaves and is accepted for the same reason. `audit-acl.test.ts` asserts `PROTECTED`
  against `ENTITY_PATTERNS` **at runtime**, so adding a `/projects` pattern fails the suite
  rather than silently reopening it — X7's "read the real thing" applied to a list.
- **THAT FILTER IS PARTIAL AND CANNOT BE COMPLETED ALONG THIS PATH.** It closes the direct case
  — a row whose own `entityType`/`entityId` names a restricted item. It does not close
  `details`, and no ownership-based filter can: `POST /revisions/:id/bom` on an **unrestricted**
  parent records `{childPartId: N}` where `N` is restricted, and that row is legitimately
  readable. `ENTITY_PATTERNS` also emits **fifteen** types this filter cannot act on at all —
  `REVISION`, `BOM_LINE`, `BOM_LINE_ALTERNATE`, `PROCESS_PLAN`, `OPERATION`,
  `OPERATION_MATERIAL`, `ECN_ITEM`, `ECN_REVIEW`, `ECR`, `DOCUMENT_LINK`, `MANUFACTURER`,
  `MANUFACTURER_PART`, `BASELINE`, `ATTRIBUTE_DEF`, `USER` — none of which is an `AclType`, and
  most of which hang off something that CAN be restricted (`Ecr.partId`, `Baseline` through its
  revision, `ManufacturerPart.partId`). Count them from the source, not from this list: it has
  already been wrong once, having been carried over from the hosted edition whose patterns
  differ. And `/document-versions/(\d+)` is typed `DOCUMENT` while carrying a
  **DocumentVersion** id, so comparing it against hidden Document ids is the wrong id space
  **in both directions** — it keeps a row for version 9 of a restricted document 3 (9 is not a
  hidden Document id), and it drops a readable row for version 77 as soon as some unrelated
  Document 77 is restricted.
- **Resolved by scoping.** A non-ADMIN sees only rows whose `userId` is their own, and that
  overrides `?userId=`. Being shown what you yourself did cannot tell you anything you did not
  already know, so `details` stops mattering. An ADMIN keeps the whole trail, which costs
  nothing because an ADMIN already bypasses item-level access everywhere. The two options NOT
  taken, recorded so the trade is not re-litigated: admin-gating the page outright was smaller
  but deletes the screen for everyone else, and scrubbing `details` field by field against all
  five ACL types is permanently fragile — every id-bearing field of every request body,
  forever, where one miss is a silent leak.
- **The entity filter is still applied and is not redundant, because GRANTS ARE REVOCABLE.**
  Your own row from March names a part whose access was withdrawn in June. A residual remains
  inside `details` for that case — values you supplied yourself at the time, which you have
  already seen — and is why the filter is belt-and-braces rather than the defence.
- This narrows what this document and the help page previously promised: a workspace-wide feed
  for every role. **That promise was the vulnerability**, and the help article
  (`insights/analytics-and-activity`) stated it in as many words, so it had to change in the
  same commit. The Activity page states the scope in its heading — the fact visible, the reason
  behind a hint icon, per the no-standing-prose rule.
- **THE CLAUSE IS SPELLED AS A POSITIVE `OR`, AND THE OBVIOUS `NOT` IS A TRAP.** Prisma compiles
  `{ NOT: { entityType, entityId: { in: hidden } } }` to a bare
  `NOT (entityType = $1 AND entityId IN ($2))` and adds no null handling of its own; `{ not: }`
  and `{ notIn: }` likewise compile to bare `<>` and `NOT IN`. A row with BOTH columns null then
  evaluates `NOT (NULL AND NULL)` = NULL, which is not TRUE, so Postgres drops it — and
  `deriveEntity` returns both columns null TOGETHER for every path `ENTITY_PATTERNS` misses.
  The effect is not a partial loss but an **empty feed**: in a deployment that restricts one
  item, a non-ADMIN's Activity page goes blank. Verified against Postgres in both directions
  rather than reasoned about. Each arm therefore says when a row is KEPT, and a row is dropped
  only when it positively names a hidden item.
- Pinned by `backend/tests/audit-acl.test.ts`, which asserts both halves: the restricted item is
  absent for an outsider and a `VIEWER`, and still present for the holder and for an `ADMIN`. A
  filter that hid everything would satisfy the first half alone while quietly deleting the
  feature, so **every "does not show" case is paired with a "still shows" case in the same
  test** — the first draft of the null-entity case passed against the broken spelling precisely
  because it lacked that pairing, the caller still holding the grant, so `hiddenIds` returned
  nothing and the clause was never applied. Both `PART` and `DOCUMENT` are exercised on the drop
  arm; `ECN` is covered by the runtime assertion against `ENTITY_PATTERNS` rather than by a row.
- **The X7 sweep covered this route and proved nothing.** `GET /audit` has always been
  discovered and driven by `acl.test.ts`, but `buildRestrictedWorld` creates every fixture
  straight through Prisma, so no HTTP request is ever audited and the table holds no row naming
  a marker. An empty feed answers 200, which is also how the sweep measures reachability — so
  the route scored as covered while the trail was in fact answering with every row. The fixture
  now plants one marker-bearing row, authored by the **outsider**, which is the one shape that
  reaches the entity filter rather than the scoping in front of it. **A sweep that drives a
  route holding no data is not coverage**, and this is the second time that shape has hidden a
  leak here (the first is recorded in X7 itself).

### X6 — Administration
- `GET/POST /access-groups`, `PATCH/DELETE /access-groups/:id` (ADMIN only; delete refused
  while the group holds any ACL, 409 naming the count).
- `GET /access-groups/:id` → the group **with its members**; `POST /access-groups/:id/members`
  to add one (it returns the whole group, so a client's member list and counts cannot drift
  from the server's); `DELETE /access-group-members/:id` to remove one. There is no
  `GET .../members`: a group is never large enough for its members to need their own page.
- `GET /:entityType/:id/access` → the item's grants, `POST` to the same path to add one,
  `DELETE /item-grants/:id` to remove one (`src/routes/access.ts`). Managing an item's ACL
  requires WRITE on that item, or ADMIN — otherwise a user with write access could not
  delegate, and only an admin could ever share anything.
- The UI must show, on any restricted item, who can see it, and warn before the **first** grant
  is added that doing so restricts the item to that list.

### X7 — Verification is part of the feature
A permission bug is invisible until it is exploited, so this rule is not optional:
- A test file `tests/acl.test.ts` must **enumerate the router stack** at runtime and assert
  that every registered `GET` route either applies the filter or is on an explicit, commented
  allow-list of genuinely public endpoints. A hand-written list of routes to check will drift;
  reading the stack cannot.
- For each ACL-bearing type: a restricted item is absent from the list endpoint, 404s on
  detail, 404s in search, is redacted in every traversal that reaches it, and is invisible in
  exports — asserted for a user in no group, a user in a granted group, and a global admin.
- **A route the sweep drives while it holds no data is not covered by it.** Enumerating the
  stack proves a route was *called*, not that anything identifying was there to leak. `GET
  /audit` passed for as long as it existed because the fixture writes through Prisma and never
  audits a request (X5a). When a route's answer depends on rows the fixture does not create,
  the fixture has to create them — otherwise the sweep's own "must stay substantial" guard
  counts the route and proves nothing.
- A7's boundary note — "item-level access control is out of scope" — had to go from this file
  and from any UI copy repeating it in the same change that made it untrue. That is done: A7
  now reads "(superseded)" and points here. Kept as a rule because the next tier to ship will
  have its own stale boundary note somewhere, and this is where to look for it.

## Seed data (backend/src/seed.ts)

Idempotent: exit early if any Part exists. Users: `demo@turboplm.local` / `demo1234`
("Demo Engineer", ENGINEER) and `admin@turboplm.local` / `admin1234` ("Ada Admin", ADMIN).
Product: **TurboDrone X1** quadcopter — top assembly with rev A RELEASED and rev B IN_WORK,
4-level eBOM (~25 parts: frame, propulsion, power/battery pack, avionics subassemblies with
mechanical/electrical/purchased/raw-material leaves), realistic part numbers/names/quantities,
refDesignators on electrical items, a mix of RELEASED and IN_WORK leaf revisions, process
plans with operations + operation materials for the battery pack and the top assembly.

## AI — AI-assisted change management

Three feature endpoints in `routes/ai.ts`, plus `lib/ai.ts` as the only place this product
talks to a language model, and the credential endpoints that decide who pays for it.

A key can come from either of two places, and `GET /ai/capabilities` is therefore answered PER
CALLER rather than per deployment: the caller's own key if they have one, otherwise the
deployment's `ANTHROPIC_API_KEY`. With neither, the feature does not exist for that person —
capabilities says so and the UI renders nothing, the same contract the sign-in buttons have
(`GET /auth/providers`: a provider nobody configured is never rendered). So `configured` means
"this caller can use it", not "the operator turned it on": one person on an instance may have a
key and the next may not, and the question stopped being one about the environment with the
same answer for everybody.

| Method/Path | Body → Response |
|---|---|
| GET /ai/capabilities | → {configured, source, ownKey, canStoreKeys, model, features} — answers WITHOUT a key |
| PUT /ai/key | {provider, apiKey} → {stored, provider, hint, verified, reason} |
| DELETE /ai/key | → 204. The caller's own. |
| DELETE /ai/key/:userId | → 204. ADMIN only, clear-only (rule AI5). |
| POST /ai/ecns/:id/narrative | → {narrative, model, paidBy, inputTruncated, brief, advisory} |
| POST /ai/draft-change-order | {description} → {draft, discardedPartNumbers, candidatesConsidered, model, paidBy, advisory} |
| POST /ai/ecns/:id/suggest-reviewers | → {suggestions, reasoning, evidence, model, paidBy, advisory} |

### AI1 — The model explains retrieved data. It never supplies a fact.
Everything is given data already read from this instance's own database and asked to EXPLAIN
it. It is never asked for an engineering fact, a quantity, a cost, or a judgement the database
could have answered. That is not squeamishness: this codebase refuses to produce numbers it
cannot stand behind — a cost roll-up goes null rather than smaller and names the parts that
made it incomplete (rule T8), reconciliation reports `QTY_MISMATCH` rather than splitting the
difference (rule C5), a roll-up that lost a contributor to an access rule reports
`redactedCount` rather than a total that reads complete (rule X4) — and a feature that invented
an impact assessment would invert all of it on the screen where the stakes are highest.
`AI_GROUND_RULES` states the prohibitions in the prompt; the checks below are what enforce
them, because **a prompt is a request, not a constraint**.

- **Part numbers are checked, not trusted.** `draft-change-order` retrieves candidate parts
  under the caller's ACL filter (rule X2) and the model may only choose from them; anything
  else is dropped and reported in `discardedPartNumbers`. Part-number formats are guessable
  (rule 6), so a model asked to fill that field invents numbers that look exactly like this
  instance's own — and a plausible wrong part number in a change order is worse than a blank
  field, because it gets accepted.
- **Suggested people are resolved back to real users.** A name that matches nobody in the
  evidence is dropped rather than offered as a reviewer.
- **An unparsable answer is a 502**, never blank fields passed on to a form.
- **The facts come back with the answer.** `narrative` returns the whole `brief` it was written
  from, and `suggest-reviewers` returns the `evidence` counts. A summary the reader cannot
  check is a claim; next to the data it is a reading aid. Every response carries
  `advisory: true`.

### AI2 — Redaction happens before the prompt exists
The change brief is built with the CALLER's access (rule CB4), so a part or product they may
not see never reaches the prompt and therefore cannot leak through the answer. Restricted
products are still COUNTED in the prompt ("hidden from this reader"), so the model cannot
describe the change as safer than it is. **Asking a model to keep a secret is not an access
control.**

Note that the engineer's own description IS echoed verbatim into the `draft-change-order`
prompt, as it must be — it is their text. Only the candidate list is ACL-derived.

### AI3 — It costs money, so it is gated twice and metered
`requireAi()` runs in the route BEFORE the allowance is spent, and that ordering is the reason
the check exists in the route as well as in `lib/ai.ts`. Without it a request from somebody
with no key still fails — the lib refuses too — but fails having consumed one of the 20 calls
an hour, locking a user out of a feature they never got to use. The allowance is per user AND
per feature, and low on purpose: every call is billed to somebody.

`suggest-reviewers` answers with no model call at all when there are no candidates: nothing to
summarise, and a model handed an empty list writes a paragraph about how it cannot help.

### AI3a — Frontend
Every AI control is rendered only when `GET /ai/capabilities` reports the feature, so somebody
with no key available to them sees no AI at all rather than buttons that 409. Per caller, not
per instance: the promise has to hold separately for each person now that one of them may have
a key and the next may not.

`components/AiProvenance.tsx` labels every answer with the model, an `advisory` tag, and whose
account paid — a reader is entitled to know what wrote it, and the person pressing the button
is entitled to know whose provider account just spent money, since the same button can charge
the deployment's key for one person and the engineer themselves for the next. `paidBy` is
nullable and a null omits that tag rather than guessing: naming the wrong payer would send
somebody looking for the spend in an account that never saw it.

`pages/Profile.tsx` with `components/AiKeyCard.tsx` is where a person adds, replaces or
removes their own key, and where the save-time check reports its three-valued answer (rule
AI5). The stored key is never rendered, only its last four characters. `pages/UsersAdmin.tsx`
carries the ADMIN revoke control, worded to say plainly that it cannot be read and cannot be
undone.

- `components/ecn/ChangeBriefCard.tsx` — the brief, which loads on its own and needs no key,
  with "Explain this change" as a button because each press is billed. The narrative renders
  ABOVE the figures it was written from and says so, and the table stays on screen: a summary
  the reader cannot check is a claim, next to the data it is a reading aid. It sits above the
  existing line-level "Change impact" card, since "what does this reach" is asked first.
- `pages/EcnDetail.tsx` reviewers card — "Suggest" shows the proposals with the recorded counts
  each was made from, and assigns nobody. The reader adds whoever they agree with.
- `pages/EcnList.tsx` new-change modal — describe the change in a sentence and the draft fills
  the form, which the engineer then edits; nothing is saved by the draft call. Anything the
  model could not resolve, and any part number it named that does not exist, is shown rather
  than quietly dropped.

### AI4 — No SDK, and nothing of the upstream response is echoed
The Messages API is one POST, so it uses plain `fetch` — a provider SDK would be a dependency
earning nothing, and the Google OAuth callback next door already speaks to its provider the
same way, which is what makes it testable (the suite stubs `fetch` and drives the real route).
Upstream error bodies are logged and never returned: they can quote the request back, and the
request carries this instance's product data. 429 and everything else is a 503, because the
request was fine and the service was not. Input is capped at 60k characters and truncation is
reported in `inputTruncated`, so a narrative written from a partial brief never reads as though
it saw everything.

A rejected key is blamed on whoever owns it. 401/403 on the DEPLOYMENT key is a 502 naming
`ANTHROPIC_API_KEY`, because only an operator can fix it; on a USER's key it is a 400 saying
the provider rejected your API key and to check it in your profile. Naming an environment
variable the caller cannot see would send them looking for an administrator instead of fixing
their own key, and naming their key for an operator's mistake would do the reverse.

One adapter per provider in `lib/ai.ts` (`ANTHROPIC`, `OPENAI`), each fixing its own endpoint,
auth header, request shape and response shape. **The endpoint is never taken from input.** A
bring-your-own-key feature that also accepted a base URL would let a user point this product's
server at a host of their choosing with a credential attached, which is server-side request
forgery that the victim pays for.

### AI5 — A key belongs to the person, and this product's job is custody
Rule AI3's gating was about an operator's budget. Bring-your-own-key makes the credential
somebody's personal property, billed to their account, and the rules change accordingly.

- **Encrypted, bound to its row.** `lib/secretBox.ts`: AES-256-GCM, a key derived per purpose
  by HKDF from `AI_KEY_ENCRYPTION_KEY`, and the AAD binds every ciphertext to
  `purpose|column|rowId`. The invariant is NOT "nobody can read it" — a credential does not
  have to be read to be stolen, it has to be USED — so a value copied into another user's row
  fails its authentication tag rather than spending that key. Ciphertexts carry a FINGERPRINT
  of the secret, not a position in a list, so rotation re-encrypts on next write instead of
  invalidating everything.
- **No key, no custody.** With `AI_KEY_ENCRYPTION_KEY` unset, `PUT /ai/key` is a 409. Storing a
  third party's paid credential under something weaker — the session secret, say — is worse
  than declining, and `lib/config.ts` already made this call once by refusing to start on a
  missing, too-short or still-default `JWT_SECRET` rather than signing cookies with it anyway.
- **It never comes back out.** No endpoint returns a stored key, not the owner's and not
  anybody's. `aiKeyHint` keeps the last four characters for recognition and that is all that is
  ever displayed, which is also why `validateKeyFormat` runs BEFORE storage: without it the
  tail of a mistyped password, or of a pasted `ANTHROPIC_API_KEY=sk-ant-…` line, ends up
  displayed and stored.
- **An ADMIN may revoke, never read.** `DELETE /ai/key/:userId` exists because a `User` row
  survives offboarding by design — the foreign keys pointing at it restrict deletion, so a
  departed engineer is moved to VIEWER instead of being removed and can no longer clear the
  key themselves. Without this the credential sits in the database for ever with nobody able
  to remove it. It does not report whether there was one: "who has a key" is not published to
  the instance, because `GET /users` is read by the reviewer pickers too.
- **Validation on save REPORTS; it does not gate.** `verifyCredential` makes one 1-token call
  and answers three ways: accepted, rejected, or could-not-tell (429, 5xx, DNS, timeout). The
  key is stored in ALL THREE cases and the person is told which they got. Gating on it would
  let a provider outage, or a 429 on a busy account, stop somebody saving a key that is
  perfectly good — this product second-guessing the owner of a credential on evidence it admits
  it could not gather. It uses its own short timeout, not the sixty seconds a model gets to
  write prose: somebody is waiting at a form.
- **A read-scoped API key can neither store nor spend one.** `middleware/rbac.ts` exempts
  `/ai/key` and the three feature POSTs from the write guard only when `!req.apiKeyAuth` — the
  same condition `/notifications/read` already carries. `middleware/apikey.ts` maps a read key
  to role VIEWER acting as its creating user, so without that condition a key issued for
  reading could write its owner's credential and then spend it.
- **Never in the audit trail.** `middleware/audit.ts` must redact by substring and suffix
  across nested bodies, not by the exact-match set of four names it sanitizes today
  (`password`, `passwordHash`, `token`, `secret`). That set does not contain `apiKey`, so as it
  stands the body of `PUT /ai/key` would be written to `AuditLog` verbatim — fixing the
  sanitizer is part of this feature, not a follow-up.

## CB — The change brief (`GET /ecns/:id/change-brief`)

What a change actually reaches, computed from this instance's own data. The question an
engineer asks before releasing a change is "what does this break?", and answering it meant
opening five screens and holding the result in your head: where-used for the products, build
units for what has already shipped, traceability for the requirements, and quality for whatever
is open against the part. This joins them once.

**Added alongside `GET /ecns/:id/impact`, not replacing it.** They answer different questions
and both are useful. `/impact` is about LINES — which BOM lines call this part out, with the
find number and quantity — which is what you need while editing a structure, and one level is
correct for that. The brief is about CONSEQUENCES, and one level is badly wrong for it: an
impact entry's `usedIn` is the part's one-level where-used list, so a screen whose whole job is
"what does this change break?" shows the sub-assemblies and never the products those
sub-assemblies go into. The product is the thing a change breaks.

The upward walk belongs in `lib/whereUsed.ts`, shared with the where-used reads, rather than
growing a second and shallower answer beside them.

### CB1 — Every figure is retrieved, never inferred
This is the contract of `lib/changeBrief.ts` and the reason the AI narrative (rule AI1) is
allowed to exist at all: the model is handed this brief and asked to EXPLAIN it, never to
supply a fact. Where the brief cannot answer completely it says so — a note, a null, an empty
list — in the same spirit as the cost roll-up returning a null total rather than a plausible
smaller one (rule T8).

Per item: `part`, `fromRevision`/`toRevision`, `products` with `redactedProducts`,
`releasedAssemblies` (the committed structures the part appears in — see CB2 for why this is
not "the assemblies holding the old revision"), `builtUnits` with `shippedCount`,
`requirements` traced to the part (which a change may invalidate), `openNcrs`, and `truncated`
when the upward walk hit its depth cap so `products` may be short. Then `totals` across every
item.

Both capped collections disclose their cap in `notes` rather than silently sampling:
`builtUnits` and `releasedAssemblies` each stop at 25 and push a note saying the list is
partial. `shippedCount` is counted separately from the truncated list, because the number that
decides whether a change needs a field action must never be a sample (CB3).

### CB2 — `products` is the broad question, and it is not narrowed to the revision
`products` is the upward walk from the changed PART, not from the revision being changed, and
each entry carries its `level` and the `path` back down to the change so the chain can be read
back. Narrowing the first hop to the exact revision answers "who demonstrably holds the thing
we are replacing", which is a different question and the wrong one here: an in-work assembly
holds nothing yet and picks the change up the moment it is released, so a narrowed brief
silently omits every draft product — which, on a change being assessed BEFORE release, is most
of them.

A BOM child resolves to its latest effective released revision at read time (rule 5, and RM2
for the phase-in part), and this walk deliberately asks about the PART rather than narrowing
its first hop to the lines pinned to the exact revision (`BomLine.childRevisionId`), so there
is no "assemblies holding the old revision" figure in the brief and it must not imply one. It
answers the broad question only.

### CB3 — Numbers that stop a release are never samples
`builtUnits` is capped at 25 per item and says so in `notes` when it truncates, but
`shippedCount` is its own `count()` query. A change with 40 shipped units must not report the
25 that happen to be newest: the figure deciding whether a field action is needed cannot be a
sample. `SCRAPPED` units are excluded — built and thrown away is not something a change must be
reconciled against, and counting them would inflate exactly that figure.

### CB4 — Totals are deduplicated; restricted products are counted, not dropped
Two parts on one ECN usually share products, and "12 products affected" when it is the same
three counted four times is either discounted or panicked at. Totals dedupe by id.

Rule X4 applies with its direction mattering more than usual: a brief that silently DROPPED a
restricted product would report a change as **safe when it is not**, which is the one error
this screen must not make. So they are counted in `redactedProducts` and never named, and the
bulk check is `visibleIds` from `lib/acl.ts` (rule X2) rather than a query per product.

## Release management

Four facts a release never recorded: who performed it, when it takes effect if that is not
today, what replaces the part once the release is retired, and what to do when the release was
a mistake. Each gap was filled from somewhere else — the audit log for the releaser, a
`changeNote` for a phase-in date, nothing at all for the other two — and every one of those
substitutes is a copy that drifts from the revision it describes.

New columns, all in `backend/prisma/schema.prisma`: `PartRevision.releasedById` (relation
`PartRevisionReleasedBy`), `PartRevision.effectiveFrom`, `Part.supersededByPartId`
(self-relation `PartSupersession`, back-relation `supersedes`) and `Part.supersessionNote`.
`PartRevision.createdBy` is now the named relation `PartRevisionCreatedBy` — Prisma requires
both sides of two relations between the same pair of models to be named; nothing about how it
is queried changes. This edition applies the schema with `prisma db push` and keeps no
migrations directory, so the four columns arrive as a schema edit and a push.

| Method/Path | Body → Response |
|---|---|
| POST /revisions/:id/transition | `{action:'recall', reason}` → RevisionDetail (rule RM4) |
| PATCH /revisions/:id/effective-from | `{effectiveFrom}` → RevisionDetail (rule RM2) |
| PATCH /parts/:id/supersession | `{supersededByPartId, supersessionNote?}` → the part (rule RM3) |
| GET /revisions/:id/release-record | → ReleaseRecord (rule RM5) |
| GET /revisions/:id/release-record.csv | → `text/csv` (rule RM5) |

### RM1 — Who released it
`releasedAt` has always recorded the moment and never the person, so "who put this into
production" was answerable only from the audit trail — a table pruned on a different schedule
from the revisions it describes, and one that answers with a request rather than with the
revision. A release record that cannot name a releaser is not a record.

`releasedById` is written in the **same write** as `lifecycle: RELEASED` and `releasedAt`, by
**all three** release paths:

- `routes/parts.ts` — the direct transition, `{action:'approve'}`.
- `routes/ecns.ts` — the ECN release, which moves every item's `toRevision` in one
  `updateMany`. One releaser for the whole set is correct: one person pressed release on the
  change order.
- `routes/releaseCascade.ts` — one conditional update per step of the dependency-order
  release. That route never submits a revision and never signs one, because both are decisions
  with a person's name on them — but it does release, and the person who ran it is who
  released every revision in it.

All three, for the same reason `pinChildRevisions` (`lib/plm.ts`) is called from all three: a
field one path writes and another leaves null produces a record whose meaning depends on which
button somebody pressed, and nobody discovers that until they are comparing two revisions that
should match. A null would then mean two different things — not recorded, or released through
the other route.

**Nullable**, with one meaning only: the revision was released before the column existed.
Those revisions genuinely have no answer, and backfilling the audit trail's actor into them
would be inventing one with a database column's authority behind it. The release record (RM5)
prints the absence rather than a name.

This is not the author and not the approver. `createdById` is who raised the revision; the
`ElectronicSignature` rows say who approved it and what their signature meant (S2);
`releasedById` says who performed the transition. A signed-off revision released by somebody
else is normal and the three fields must stay able to disagree.

### RM2 — Phase-in: a release that takes effect later
`PartRevision.effectiveFrom`, nullable. Null means "in force as soon as it is released", which
is the behaviour every revision had before the column. A date means the revision is released —
approved, signed, frozen, final — and the shop floor keeps building the previous one until that
date arrives. That is what phasing a change in *is*, and it is why this is a column rather than
a sentence in `changeNote`: a note cannot be asked "which revision do I build today".

`lib/plm.ts`:

```ts
resolveDisplayRevision<T extends Pick<PartRevision, 'id' | 'lifecycle' | 'effectiveFrom'>>(
  revisions: T[], pinnedRevisionId?: number | null, now: Date = new Date()): T | null
```

Still the single chokepoint every call site goes through — the BOM tree and its exports, the
compare, the cost and material roll-ups, compliance, baselines, variants and analytics all
resolve a child through this one function. The rule, in order:

1. Empty list → `null`.
2. A pin → the revision with that id, else `null`. **Unchanged, including for a pinned
   revision that is not yet effective.** A pin is `BomLine.childRevisionId`, written at release
   to name one specific revision deliberately, and a date cannot overrule a decision that was
   already made about this line.
3. Otherwise, among `lifecycle === RELEASED`, those that are **effective** — `effectiveFrom`
   is null, or `effectiveFrom <= now` — greatest id.
4. If there are released revisions but none effective yet → the released ones, greatest id.
5. Otherwise → all revisions, greatest id.

Rules 3 and 4 are the whole feature, and they are deliberately asymmetric:

- A future-dated release **with an earlier effective release behind it is not shown.** The
  previous revision stays the answer until the date arrives — the shop floor keeps building
  what it is meant to be building, and the drawing on the bench does not change the day
  somebody approves next quarter's change.
- A future-dated release with **nothing behind it is shown anyway.** The alternative is step 5
  with a RELEASED revision sitting in the list — a part that reads as having no revision at
  all, or worse, as having only a draft. "Not in force yet" is a state this product can
  describe; "this part has no revision" is a lie.

`now` is a parameter with a default so the boundary is testable at a fixed instant. Note what
it does NOT currently do: no caller threads one clock through a whole response, so each call
defaults to its own `new Date()`. A BOM tree resolving hundreds of lines could in principle
place a child on one side of a cut-in and off it on another within a single response, if the
cut-in instant fell between two of those calls. The window is sub-millisecond and the dates are
day-grained, so this is theoretical rather than reachable — but the parameter is the hook that
would fix it, and the fix is to capture `const now = new Date()` once per request and pass it
down, not to compare dates differently.

**`effectiveFrom` is REQUIRED in the `Pick`.** Not a convenience: a caller that forgets to
select it would hand in an object whose `effectiveFrom` is `undefined`, which compares as
"effective" and silently shows a revision that is not in force. Requiring it turns that into a
compile error at the call site. Any new caller that cannot select it has to say so explicitly,
which is a decision somebody makes rather than one a `select` omits.

**Where the value comes from.** Three writes, and no others:

- `POST /revisions/:id/transition {action:'approve', effectiveFrom?}` — set it at the moment of
  release. Absent or null means in force immediately. A date in the **past** is accepted and
  simply means "in force now": backdating a release is a legitimate record-keeping act, and
  refusing it would only push people into recording the wrong date or none.
- `POST /ecns/:id/transition {action:'release'}` — carries the change order's own
  `effectivityDate` onto every revision it releases (rule U6). The ECN is the authority on that
  path: the date was written on the change order and reviewed with it, so asking again at release
  would be asking the same question twice. Only the explicit date is carried, never the ECN's own
  fallback to the release instant, and a unit cut-in carries no date at all. Stored normalised to
  UTC midnight, because a cut-in is a day — an un-truncated instant would leave the change out of
  force for part of the day it names while every screen reported the cut-in as reached.
- `PATCH /revisions/:id/effective-from {effectiveFrom}` — move it or clear it afterwards,
  **only while the revision is RELEASED** (409 quoting the lifecycle otherwise). This is a route
  of its own because `PATCH /revisions/:id` is gated to IN_WORK by the edit gate (rule 1),
  which is right for a released revision's *content* and wrong for this: an effective date is a
  plan, and plans slip. Without it a date set at release could never be moved, and the only
  ways out would be a recall — refused the moment anything pins or was built to the revision
  (RM4) — or a whole new revision for a change nobody made to the design. The move is a
  mutating call, so `middleware/audit.ts` records it against the revision with the actor, the
  path and the new date: "who moved this cut-in date, and when" is exactly the question a
  mis-typed one gets opened for. What the trail here cannot answer is what the date was
  *before* — this edition logs the request body and keeps no previous-value column — so the
  history reads as a sequence of values rather than as before-and-after pairs.

Moving the date does not touch pins already written: a pin records what an assembly contained
and that did not change. Resolutions computed from then on follow the new date, which is the
point.

Recall clears `effectiveFrom` (RM4): a withdrawn release has no cut-in date.

### RM3 — Supersession: an obsolete part as a signpost, not a dead end
`Part.supersededByPartId` and `Part.supersessionNote`. An obsolete part answered "do not use
this" and nothing else; the question actually being asked is "what do I buy instead", and the
answer lived in somebody's head, in a spreadsheet, or in a `changeNote` on a revision nobody
reading the part screen was looking at.

**On `Part`, not on `PartRevision`, and that is the substantive decision.** Obsoleting revision
A while revision B is released replaces nothing — B is the replacement, and the revision list
already says so. Superseding is what happens when the *part number* stops being the thing to
buy, which is a property of the part. A revision-level column would be filled in on every
routine retirement, where it means nothing, and the one case it exists for would be lost among
them.

Written from two places:

- The obsolete transition, `POST /revisions/:id/transition {action:'obsolete'}`, may carry
  `supersededByPartId` and `supersessionNote`, so the signpost is written in the same
  transaction as the retirement. An obsolete part with no forward pointer is the dead end this
  rule exists to remove, and a second call that somebody might make later is how it stays one.
- `PATCH /parts/:id/supersession {supersededByPartId, supersessionNote?}` — because the
  replacement is often chosen after the part was retired, and because a wrong pointer has to be
  correctable. `supersededByPartId: null` clears it.

**Chains are allowed**, A → B → C, because that is how a lineage really evolves and rewriting
A's pointer to C every time C appears would destroy the record of what replaced what.
Following the chain to its end is the reader's job.

**Cycles are refused.** Self-reference first — a part superseded by itself is refused naming
the part, before any walk. Then the chain is walked forward from the proposed replacement: if
it reaches the part being changed, the write is refused naming the hop that closes the loop. A
cycle makes "what do I buy instead" non-terminating, and the screens that follow the pointer
would loop rather than refuse.

**A visited set catches every loop, and a 50-hop cap backstops it.** Two guards, and which one
does what matters. Comparing each hop against the part being changed — the paragraph above —
only sees a loop that passes THROUGH that part. A cycle already sitting in the column need not:
`B -> C -> B`, left by a restore, a hand-run SQL fix, a catalog import or a future bulk edit,
closes without ever touching the part someone is now re-pointing. So the walk carries a visited
set, and a hop it has already stood on **refuses** the write naming the part that repeats — the
same reason the where-used walk in `lib/whereUsed.ts` bounds itself with `MAX_TREE_DEPTH`
rather than trusting that no stored cycle exists. The cap is what remains for the other case: a
chain that is genuinely acyclic and absurdly long, where fifty generations of one part number
is not a lineage anybody is maintaining deliberately and every hop is one serial query. Hitting
either guard **refuses**, rather than accepting on a check that did not finish: an accept on an
unfinished walk would persist exactly the cycle being guarded against.

Access control: the part being changed goes through the writable check, and the replacement is
looked up acl-filtered — a replacement the caller cannot read answers exactly like one that
does not exist (404), as a BOM child part does in `routes/bom.ts`. Being unable to point at a
hidden part is the cheap half of that rule; the expensive half would be confirming its
existence by accepting it. Reads of the pointer follow X4: a replacement the reader cannot see
keeps its row and loses its name, because "this part was superseded, by something you cannot
see" is true and useful, while an empty pointer reads as "nothing replaces it".

### RM4 — Recall: undoing a release that should not have happened
`POST /revisions/:id/transition {action:'recall', reason}`, RELEASED → IN_WORK.

The lifecycle had no way back. A release pressed on the wrong row, or with the wrong BOM, could
only be followed by a *revision*: the mistake stays the released revision of record forever,
the correction is one letter further along the alphabet, and the part's history claims two
deliberate releases where there was one and an accident. Recall is for the mistake. OBSOLETE is
for the end of a life that really happened. They are not alternatives, and recall is not a
shortcut to either `reject` (IN_REVIEW → IN_WORK, a review decision) or retirement.

**The reason is required and has no column.** `middleware/audit.ts` logs every successful
mutating call with the acting user, the path, a derived entity reference and the sanitized
request body, and `/revisions/(\d+)` already maps to entity `REVISION` — so the reason lands
against the revision it describes, with the actor and the timestamp the trail gives everything
else, and it appears in `GET /audit` and on the Activity page like any other recorded change —
which since X5a means to the actor and to an `ADMIN`, not to every colleague. A reason written
"for the person who asks in a year" is still readable by the person who will be asked. (It is
not a redacted name: the sanitizer hides values whose names look like credentials, and `reason`
is not one.) A column would be a strictly worse second copy — one row deep, no actor,
nothing to compare against, and another field to keep in step.

Two preconditions, then **five blockers that are all evaluated and reported together**.

The preconditions refuse on their own, because neither is about the world outside the revision:

1. **It must be RELEASED.** The `TRANSITIONS` entry is `from: RELEASED, to: IN_WORK`, so the
   generic refusal quotes the state the revision is actually in (X3). What it protects: recall
   from becoming a second, unreviewed route into IN_WORK from anywhere in the lifecycle.
2. **A reason must be given**, non-blank, at most 2000 characters — 400 naming the field. A
   recall with no reason is indistinguishable in the trail from the mis-click it is recording,
   which makes the one record of the event worthless at exactly the moment somebody goes
   looking for it.

The five blockers are queried in one `Promise.all` and refused in a **single 409 that names
every one of them**. This is not a detail: a revision frozen into a released assembly has
usually been built and baselined as well, so refusing one reason at a time turns clearing a
recall into a guessing game played one request at a time against production data, with the bad
release left standing in the meantime. What all five have in common is that something OUTSIDE
this revision has already taken the release as settled fact. A recall rewrites the revision; it
cannot rewrite the assembly that contains it or the unit somebody shipped.

1. **Nothing released may still pin it.** Any `BomLine` whose `childRevisionId` is this revision
   and whose parent revision is `RELEASED` or `OBSOLETE`, named as `PART rev R`. The pair of
   states is exact rather than convenient: pins are written only at release —
   `pinChildRevisions` in `lib/plm.ts` is called from the three release paths in RM1 and
   nowhere else — so a parent that is IN_WORK or IN_REVIEW cannot be holding one, and there is
   no third case to handle. An OBSOLETE parent still blocks, because a pinned child that was
   retired is a coherent historical record and a pinned child that is back IN_WORK is a record
   of nothing: the structure a released parent froze would be edited underneath it. X4 applies:
   the refusal fires for a parent the caller cannot read, and that parent is named `Restricted`.
2. **Nothing may have been built to it.** `BuildUnit.partRevisionId`, as a **count and never a
   list** — `BUILD_UNIT` is an `AclType`, so naming units would leak them through an error
   message to someone who cannot read them (X4), and the count still has to be honest. A serial
   or lot built to the revision is physical evidence that the release was acted on, which
   settles the question this feature turns on: it was not a mistaken release. As-built records
   are compared against the revision they were built to, so editing it moves the baseline out
   from under every unit already measured against it. The route out of a bad release that
   shipped is a new revision, an ECN and where necessary a nonconformance.
3. **No baseline may capture it.** `Baseline.partRevisionId`, named. A baseline is somebody's
   "this is what we agreed", taken against a revision that was released; un-releasing it
   underneath makes the baseline cite a draft. Baseline names are **not** redacted, and that is
   correct rather than an oversight: `Baseline` is not an `AclType` — it appears in the audit
   trail's entity map and nowhere in `lib/acl.ts` — so there is no grant to respect.
4. **It must not be the outcome of an actioned change order.** Any `EcnItem` with
   `toRevisionId` on an ECN that is `APPROVED` or `RELEASED`, named, ECN visibility redacted.
   `APPROVED` is listed even though rule E7 normally refuses any transition on a revision an
   approved ECN governs: this guard must not depend on that gate's status list staying as it is,
   because the failure mode would be a silently recalled ECN outcome rather than an error.
5. **It must be the part's latest revision.** Any revision of the same part with a greater id
   that is `RELEASED` or `OBSOLETE`, named with its state. `POST /parts/:id/revisions` refuses
   to revise unless the latest revision is RELEASED or OBSOLETE (rule 3), so a part has at most
   one editable revision at a time; recalling behind a newer one would produce two, with the
   *older* one editable and the newer one descended from the version being edited. Which of
   them the shop floor is meant to build has no answer, and the BOM compare between them stops
   describing a change.

The route's existing gates apply unchanged and are deliberately not counted among the five:
`writableRevisionOrThrow` runs ahead of the action parse (X3), and rule E7 means a revision
managed by an active ECN is recalled through the ECN like every other move it governs.

**What the recall clears**, in the same transaction as the conditional lifecycle write:

- `releasedAt` and `releasedById` → null. They describe a release that is being withdrawn; left
  behind, they make an IN_WORK revision that claims a release date and a releaser, which is the
  state RM1 exists to make readable.
- `effectiveFrom` → null (RM2). A cut-in date for a withdrawn release is a date on which
  nothing happens.
- **The revision's own BomLine pins** — `childRevisionId` on the lines whose
  `parentRevisionId` is this revision.

That last one is a **deliberate exception to the one rule pinning has**: `pinChildRevisions`
only ever fills a null, because re-pointing a pinned line rewrites what a released assembly
contained. The exception is sound precisely because the premise is gone — once the revision is
not released there is no released assembly, and the pins are the record of nothing. Leaving
them would freeze a draft BOM against its children, so the engineer fixing the mistake would be
editing a structure that had silently stopped following the parts in it: the opposite of why an
unreleased parent's lines are left null in the first place, which is that a draft should follow
its children. A revision back in IN_WORK has to behave like every other IN_WORK revision.
Re-releasing re-pins, rebuilding the record from what the children are then rather than
preserving what they were before the mistake.

Pins on *other* revisions that point **at** this revision are not touched. Those belong to
blocker 1, which refused the recall if any released or obsolete parent held one.

### RM5 — The release record
`GET /revisions/:id/release-record` → `ReleaseRecord`, and
`GET /revisions/:id/release-record.csv` for the download. The CSV is quoted and
formula-neutralised exactly as the BOM exports in `routes/bom.ts` are — a record carries
user-written part numbers and signature comments straight into cells, so neutralisation is not
optional here either. The CSV goes through the shared writer in `lib/csv.ts`
(`csvRow`/`sendCsv`), which is where the neutralisation lives precisely so that it is not
re-derived per route — a copy that forgot it would turn an export into the attack.

What it answers is "what was this revision when it was released", and every field is a fact of
that moment: the part and revision, `releasedAt`, the releaser (RM1, absent where the revision
predates the column), `effectiveFrom` (RM2), the pinned BOM, the signature records (S2, with
the meaning, printed name, method and timestamp each one captured standalone), and the
documents linked to the revision.

**It reads the pins, never today's resolution — that is the entire point.** Each line's child
revision comes from `BomLine.childRevisionId`. `resolveDisplayRevision` is not called here at
all, and there is nothing for it to decide: a record that re-resolved would answer with today's
children, so releasing rev C of a child in June would change what an assembly released in March
says it contained. That is the exact defect pinning was added to fix, and a document headed
"release record" is the last place it may reappear. A line whose pin is null is reported as
unpinned, not resolved — the honest answer is that the structure was not recorded, and guessing
it is how a fabricated historical claim gets printed and filed.

**409 when the revision is not RELEASED.** A draft has no release to describe, and the refusal
names the lifecycle it found (X3). This is also why the endpoint goes back to refusing after a
recall (RM4): the release it described was withdrawn, and continuing to serve it would leave a
printable record of a release the system no longer claims.

**`unpinnedLineCount`** is in the response, and in the CSV, because a record with no rows has
two completely different meanings:

- the revision was released **before pinning existed**, so its lines were never frozen, or
- the assembly genuinely **had nothing in it**.

Both print as an empty table. Only the count separates "this is the structure that was
released" from "the structure was never recorded", and a reader who cannot tell them apart
reads the second as the first — which is a stronger claim than this product is entitled to
make about a revision released before it could freeze anything.

Reads go through the existing revision read helper, so a revision the caller cannot read is a
404, and part numbers inside the record follow X4: a restricted child keeps its row and loses
its name. A printable export is not a side channel around item-level access.

## PN — Pinning a BOM line to a child revision at release (`BomLine.childRevisionId`)

A released assembly's structure used to change retroactively. `BomLine` stored only
`childPartId`, and every read resolved the child to "latest RELEASED, else latest" at READ
time — so releasing rev C of a child in June silently changed what an assembly released in
March said it contained. The record of what was released was rewritten by later work, with
nothing logged, in a product whose whole pitch is change control.

### PN1 — The column
- `BomLine.childRevisionId`, **nullable**. Null while the parent is unreleased, which is
  correct: a draft BOM should follow its children so an engineer can see the effect of a
  child's change before committing to it. Set at release.
- `onDelete: Restrict` — a pinned revision is a historical fact, and deleting it would erase
  what a released assembly contained.

### PN2 — The resolution rule
`resolveDisplayRevision(revisions, pinnedRevisionId?, now?)` is the single chokepoint all
fifteen call sites go through. Twelve of them pass the line's pin. Where a pin is
set it **wins outright** — over a newer released revision of the child, and over the pinned
revision having since been made OBSOLETE. A released assembly contains what it contained; a
later revision of a child is a different assembly, not a correction to this one. An obsoleted
pin is returned as-is rather than re-resolved: the BOM shows the pinned revision carrying its
OBSOLETE lifecycle, and it is the release record (RM5) — not the BOM — that says a line is
pinned at all. A pin naming a revision not
present in the loaded list returns **null**, not a fallback: quietly showing a different
revision than was released is the exact defect being fixed, and a null is visible where a
wrong revision is not.

Three call sites deliberately resolve WITHOUT a pin, for two different reasons, and the
difference matters to anyone adding a sixteenth. `pinChildRevisions` has a line in hand but
nothing to pass: its query filters to `childRevisionId: null`, so every row it loads is by
construction unpinned — it is deciding what to pin. The other two have no line at all: the
by-part root in `routes/compliance.ts`, and `routes/analytics.ts`, which resolves a revision
for a PART in the abstract — there is no single answer to "which revision is this part pinned
to" across every assembly that uses it. So the test for a new call site is not "do I have a
line", it is "do I have a line whose pin could be set".

### PN3 — Writing the pins
`pinChildRevisions(tx, parentRevisionId)` runs inside the same transaction as the lifecycle
write, from **every** release path — the direct transition (`routes/parts.ts`), the ECN one
(`routes/ecns.ts`) and the cascade (`routes/releaseCascade.ts`). If only one pinned, whether
an assembly stayed put would depend on which button somebody pressed. It only ever fills a
null: re-pointing an already-pinned line would be the same silent rewrite arriving by another
route. Revising a released parent produces an **unpinned** new revision, so the draft follows
its children again.

**One exception that matters:** recalling a release (RM4) CLEARS that revision's own pins.
(`routes/replace.ts` also writes a null, but only for lines on an IN_WORK parent, which cannot
carry a pin — so it clears nothing reachable through the API.)
That is not a re-point — it restores the null a draft is supposed to have, and it is sound
because the premise of the rule is gone: once the revision is not released, there is no
released assembly for the pins to be the record of. Leaving them would freeze a draft BOM
against its children, so the engineer fixing the mistake would edit a structure that had
silently stopped following the parts in it. Re-releasing re-pins from scratch.

### PN4 — Revisions released before pinning existed
**There is no backfill, and that is deliberate.** A revision released before this column
existed has null pins on every line, so it keeps the pre-pinning behaviour: its children
resolve to latest-RELEASED-and-in-force, by RM2's rules, and its structure can still drift.
Guessing the pins instead — writing today's answer, or the latest release as of the parent's
`releasedAt` — would put a fabricated historical claim in the database with a column's
authority behind it, and an assembly released in March whose child was revised in June did
not contain June's revision.
An unpinned line keeps behaviour it has always had; a wrongly pinned one is a lie. Pins
appear from the first release after upgrading, and the release record (RM5) flags every
unpinned line individually and counts them in a note rather than hiding them.

## WU — Where-used, and the upward walk (`src/lib/whereUsed.ts`)

### WU1 — One level does not answer the question
`GET /parts/:id/where-used` (`routes/bom.ts`) lists the lines that call a part out, which is a
fact about lines: it carries the find number and quantity, which only exist on a line. It does
**not** answer the question where-used exists for — "is it safe to change or retire this?" —
because a rail used by every track section shows the sections one level up and never the
products the sections go into, and the product is the thing a change breaks.

`walkWhereUsed` in `src/lib/whereUsed.ts` is that second answer, and it is one walk rather than
one per caller: the ECN change brief, waiver eligibility (`routes/waivers.ts`) and the
obsolescence impact report (`routes/obsolescence.ts`) all ask it. Before it existed,
`GET /ecns/:id/impact` did `bomLine.findMany({ where: { childPartId } })` — one level — so the
screen whose whole job is "what does this change break?" showed the sub-assemblies and never
the products. This edition exposes the walk only through those consumers; there is no
`/where-used/tree` endpoint and the where-used tab is the one-level view.

- **Breadth-first, nearest level wins.** An assembly reachable by a short route and a long one
  is reported at the short one. The results map is keyed by parent revision so it deduplicates
  on its own; it does **not** order by distance, so the `expanded` guard is what makes the
  reported level the nearest rather than the last one found. A product sitting directly on the
  part, also reachable through a sub-assembly, must not read as two levels away — that is the
  difference between an immediate consequence and a distant one.
- **`expanded` also bounds the walk.** A stored cycle should not exist (the BOM writer refuses
  to create one) but a restore or an older import could carry one, and the read must not be
  what discovers it by hanging.
- **Depth cap `MAX_TREE_DEPTH` = 15, and it says so.** Truncation pushes a sentence into
  `notes`. A truncated answer that looks complete is the failure that matters: the engineer
  reads "these are the products affected" off a list that stopped short of them, so the note is
  part of the contract, not a nicety, and the change brief carries it through rather than
  dropping it at the boundary.
- **`isTopLevel`** is "nothing consumes the PART this assembly belongs to", asked once over all
  the parts found rather than inferred from the walk. An assembly can be at level 1 and
  top-level at the same time.
- **`revisionId` narrows the FIRST hop only**, to lines pinned (PN1) to that revision — the
  assemblies retiring it would definitely affect, as against those that merely use the part.
  Above the first hop the question is "what contains this assembly", which no pin narrows.
  Unpinned lines are excluded when `revisionId` is given: an unpinned line is a draft that will
  re-resolve, so retiring the revision costs it nothing.
- **Rule X4, twice over.** A consumer the caller cannot read keeps its row and loses its name —
  an empty list would invite breaking a programme the caller cannot see, which is the opposite
  of the walk's purpose. And **each path segment is judged on its own part**, not on the row's
  terminal part: a visible product reached THROUGH a restricted sub-assembly would otherwise
  print that sub-assembly's part number in its path, leaking through the route exactly what the
  redacted row above it refuses to leak directly. Visibility is therefore asked about every part
  named anywhere, including parts that appear only as somebody else's intermediate step.

**The sentinel is a cross-package agreement with nothing checking it.** `WhereUsedTab`
recognises a restricted row by comparing `partNumber` to a literal, and renders it as a
`Restricted` tag rather than a link (X4b: a redacted row carries no id to link to).
`backend/tests/where-used.test.ts` therefore reads `WhereUsedTab.tsx`, extracts that literal and
asserts it is `REDACTED.partNumber`. Change the sentinel in `lib/acl.ts` alone and the view
silently goes back to rendering restricted rows as links to parts the caller cannot open.

**There is no obsolete-in-use guard in this edition.** `POST /revisions/:id/transition
{action:'obsolete'}` does not ask whether any released assembly still pins the revision, so
retiring one that twelve products contain succeeds silently. The hosted edition answers 409 and
requires `acknowledgeInUse: true` (its rule WU2). Said here because the walk this section
describes is what such a guard would be built on, and because the absence is a gap rather than
a decision.

## CL — Comment threads, @mentions and follows (`src/routes/collab.ts`)

Comments on the five things people talk about — parts, ECNs, ECRs, projects and requirements —
with @mentions and follow/unfollow. ONE router taking the subject as a parameter, rather than a
comment feature grown separately into five detail pages: the five answers differ only in which
access check applies, and five routers would be five places for that check to be forgotten,
which on this surface is the whole of the security.

Notifications are IN-APP ONLY. `lib/notify.ts` is the entire delivery mechanism and nothing in
this file goes near `lib/mailer.ts` — a notification that is not in the bell does not exist, so
anything that says "we'll email them" is a promise this router cannot keep. The two types are
`comment.mention` and `comment.new`, lower-case dotted, which differs from the SCREAMING_SNAKE
types the older events use (`MARKUP_COMMENTED`). The strings are a wire contract with the
frontend and are not quietly renamed to match.

| Method/Path | Body → Response |
|---|---|
| GET /comments?subject=&id=&limit=&after=&parentId= | → CommentPage {comments, nextAfter, limit, notes}. One page of roots, or of one root's replies (rule CL7) |
| POST /comments | {subject, id, body, parentId?} → 201 CommentWriteResult (rule CL4). Also follows the subject, in the same transaction |
| PATCH /comments/:id | {body} → CommentWriteResult. Author only, 403 — see rule CL6 for why that is not an X3 breach |
| DELETE /comments/:id | → 204. Author or ADMIN. A TOMBSTONE, never a row removal (rule CL3) |
| GET /watches | → WatchList {parts, ecns, ecrs, projects, requirements}, each of WatchedItem {id, label, link, redacted} |
| POST /watches | {subject, id} → {subject, id, watching: true}. Idempotent, in the answer and in the table (rule CL8) |
| DELETE /watches | {subject, id} → 204. Idempotent, and deliberately NOT read-gated (rule CL6) |

`subject` is one of `part`, `ecn`, `ecr`, `project`, `requirement`; anything else is a 400
naming the five. `body` is trimmed BEFORE its length is checked and stored trimmed
(1..`BODY_MAX` = 10000 characters), so `"   "` is an empty comment rather than a
three-character one, and the string that is mentioned, notified and rendered is one string
rather than three that nearly agree.

`CommentDetail`, `CommentPage`, `CommentWriteResult`, `WatchList`, `WatchedItem` and
`WatchState` are the DTO names this surface pins in `frontend/src/api/types.ts`.

Writing here follows the ordinary role rule: commenting and following are mutations, so they
require ENGINEER or ADMIN and a VIEWER is read-only. (The hosted edition widens both to a
VIEWER as its rule CL6a. This edition has not, so do not read that behaviour into it.)

### CL1 — The subject is a set of nullable foreign keys, not an (entityType, entityId) pair
`Comment` and `Watch` each name their subject with five nullable foreign keys where the obvious
design is a polymorphic pair. The reason is referential integrity: every one of the five is a
real foreign key with `onDelete: Cascade`, so deleting a part takes its comments and follows
with it. Under a type string beside a bare integer, nothing connects the two — deleting a part
would leave its comments behind to be inherited by whatever row next took that id, and the
cascade would have to be hand-written in every delete path that could ever remove a subject.

The cost of that choice is that "exactly one is set" is not expressible in Prisma, and this
edition applies its schema with `prisma db push`, which carries no CHECK constraint — so the
ROUTE is the only guard. `requireSubjectKind` + `subjectRef` are therefore not a friendlier
error in front of a database that would refuse the row anyway: they are the whole of the rule,
and a writer that bypasses them (a fixture, an import, a route added later) can store a row
with all five null or with two set, which nothing will notice until something reads it.
`subjectOf` ends in a 500 rather than a default branch for the same reason: a guess at which
column was meant would attach a comment's access check to the wrong object, which is the one
failure this file exists to prevent.

ECR and REQUIREMENT are deliberately not `AclType`s and get no item filter here: they are
installation-wide, so being signed in IS the grant. `null` in that position means
"installation-wide", never "unchecked".

### CL2 — Threads are ONE level deep, and a reply shares its parent's subject
Refused in the route: 409 "Threads are one level deep — reply to the top-level comment
instead". A chain is a shape the UI has no rendering for. The column permits one — `parentId`
points at a `Comment` whichever level it sits on — so the route is what stops the data from
taking a shape nothing can draw, and the schema says so where the field is declared.

The route scopes its parent lookup to the SUBJECT, so a reply cannot be hung under a comment
on a different object: cross-subject threading would file an answer under an object the
question was never about, where no reader can tell that is what happened.

A WITHDRAWN comment takes no further replies: 409, not 404, because the comment is plainly
there in the thread the caller is looking at, while the subject's existence — the thing X3
protects — was settled before the body was even validated. The tombstone keeps the replies it
already had, so an answer accepted under it would render beneath an empty box: an argument with
a question nobody can read.

### CL3 — A deleted comment is a TOMBSTONE, not a row removal
`DELETE /comments/:id` blanks the body and stamps `deletedAt`. It never deletes the row, because
`Comment.parentId` cascades: a hard delete takes the replies with it and leaves a thread
answering nothing, with the replies gone for a reason no reader can reconstruct. The mapper
turns the stamp into `body: null, withdrawn: true`, and `canEdit` and `canDelete` both go false
— there is nothing left to change, and offering the buttons invites a resurrection.

Deleting an already-withdrawn comment is 204 and writes nothing. Re-stamping `deletedAt` would
move the record of WHEN it was withdrawn, which is the only dated fact a tombstone has left.

### CL4 — @mentions are resolved at WRITE time and stored
A mention is a `CommentMention` row written in the same transaction as the comment, never a
re-parse of the body on read. The failure this prevents is specific: a body re-parsed on every
read resolves against whatever `User.name` says today, so renaming somebody silently re-points
every notification that quoted them at a different person, and nobody is told.

The resolution rule, because the response shape depends on it:
- A mention starts at an `@` that begins the body or follows whitespace or an opening bracket
  or quote, so `ana@example.com` names nobody.
- The text after it is matched against `User.name`, case-insensitively, with internal
  whitespace collapsed, over spans of up to `MENTION_MAX_WORDS` = 6 words. The LONGEST match
  wins: with both "Ana" and "Ana Maria" on the books, `@Ana Maria` is Ana Maria.
- The longest match DECIDES. If it names two people it resolves to NOBODY, and does not fall
  back to a shorter unambiguous match — the fallback would notify a different person from the
  one the author typed, which is worse than notifying no one, because it looks like it worked.
- A span matching no name is plain text and is not an error. People type `@` for other reasons.

Both failures are returned to the author in `unresolvedMentions` (`{text, reason}`, reason
`UNKNOWN` or `AMBIGUOUS`) on the POST and on the PATCH. That response is the only moment the
author can learn that a notification they believe they sent does not exist; logged instead, the
belief stands until somebody is not at the meeting they were never told about.

A PATCH notifies only the names it ADDED. Someone already mentioned is not told again: fixing a
typo in a sentence that mentions six people must not ping all six a second time, which is the
behaviour that teaches people to mute a thread. A name taken out of the text loses its row,
because the mention is a claim about what the body says and the body no longer says it.

Mention rows are written for everyone resolved, INCLUDING a self-mention and including somebody
who cannot read the subject. The author did mention them and the thread renders it; what rule
CL5 withholds is the notification, not the record.

The user table is read under a filter built from the body's own `@`s rather than whole, and a
body with no `@` in it reads no `User` rows at all. The probe is a `contains` and not a
`startsWith`, because a stored name with leading or doubled whitespace would otherwise become
unmentionable — a narrowing must not change who can be named. Past `MENTION_PROBE_MAX` = 32
distinct leading words the filter reverts to the whole table: an `OR` of thousands of `ILIKE`
terms is its own denial of service, so the pathological body is bounded by the behaviour every
write used to have instead of by a filter composed from untrusted input.

### CL5 — A follower who has LOST access stops being notified, and can still unfollow
This is the one notification rule on this surface that is a security property rather than a
courtesy. `routes/notifications.ts` composes nothing at delivery: it returns the stored `title`
and `body` verbatim and only nulls a link the recipient can no longer follow (X5), precisely
because they were composed when the recipient could still read the item. So a comment quoted
into a notification would reach its recipient whatever has happened to their grants since —
which turns a follow into a standing feed of an object somebody may no longer open, with no 404
anywhere to stop it. Every recipient of `comment.new` and `comment.mention` is therefore
re-checked against the subject's grants at write time, and a mentioned user is checked on
exactly the same footing as a follower: a mention notification quotes the comment, so it
discloses the discussion just as surely.

The check is ONE query for the whole audience, and the shape is part of the rule. Asking
`visibleIds` per candidate is a round trip per person, so a part followed by 300 people opens
300 of them for one comment. The question is inverted instead: the subject's grants are read
once and each granted group's memberships are narrowed to the candidates. A candidate whose
role the request does not already hold is dropped: fail closed.

That inversion restates `aclFilter`'s predicate in a second place, because `lib/acl.ts` has no
set-of-users shape — `visibleIds` answers for a set of ITEMS and one user, which is the other
axis. **Nothing in this edition checks that the two agree.** `tests/collab.test.ts` covers
following (rule CL8) and not this, so a clause added to one and not the other drifts silently,
and the drift is a notification reaching somebody who can no longer read the subject. A test
asserting agreement over the whole matrix — unrestricted, direct grant, active group, inactive
group, no grant, admin — is the guard this rule is missing.

`GET /watches` still LISTS a follow whose subject the caller can no longer read, with
`redacted: true` and the label replaced by the shared `Restricted` sentinel (X4a's YES case).
Dropping it would leave a follow nobody can see and nobody can cancel; naming it would disclose
an object they have lost access to. They already know the id — they followed it — so the id
stays and the label goes, which is exactly enough to press Unfollow and no more.

### CL6 — Reading or following is 404; unfollowing is not gated at all
Every handler resolves its subject through `assertCanRead` FIRST — before the body is
validated, before `parentId` or `after` is looked up, before authorship is considered — because
a 400 or a 403 raised ahead of that check has already confirmed the item exists (X3). The
comment is not the secret; the existence of the part, ECN or project is. The 404 message is
copied from whatever the owning router already says, so hidden is indistinguishable from gone.

Two deliberate exceptions, both narrower than they look:

- **PATCH and DELETE answer 403 to somebody who is not the author (or, for DELETE, not an
  ADMIN).** That is not an X3 breach: the caller reached the comment from a thread they were
  allowed to read, so its existence is already known to them. What X3 still governs is the
  SUBJECT, which is why the read check above the author check stays.
- **`DELETE /watches` is not read-gated.** Following something requires being able to read it;
  unfollowing it does not. The response is 204 whether a row was removed or none existed, so it
  discloses nothing — and gating it would strand the one person who most needs it: the follower
  in rule CL5, looking at the redacted row `GET /watches` hands them, under an Unfollow button
  that 404s. A control that cannot be used is worse than an absent one, because it reads as a
  bug in the product rather than a decision about them.

### CL7 — The thread is PAGED, and a cut always says so
A thread is user-grown and nothing else bounds it: any ENGINEER may post 10,000 comments of
10,000 characters on one part, and an unpaged handler then assembles ~100 MB of JSON per
request, for every viewer of that part, author and mention rows included. Business rule 12
already puts paging in the database, and `lib/activity.ts` pages the same table; this is that
shape applied to the thread, with its vocabulary (`limit`, `notes`) kept so the two read alike.

Two levels, one endpoint. Without `parentId` the answer is a page of ROOTS, each carrying its
first `REPLY_PAGE` = 20 replies; with `parentId` it is a page of that root's replies, which is
how a client follows `moreReplies` to the rest. Roots default to `ROOT_PAGE_DEFAULT` = 50 and
are capped at `ROOT_PAGE_MAX` = 200, and an over-large `limit` is CLAMPED rather than refused —
the cap is the point, and refusing only makes a caller guess the number, which is what
`parseLimit` and the parts list already do.

The cut is stated three times because it is three different facts: `nextAfter` says there are
more roots, `moreReplies` says THIS comment has more replies than it is carrying, and `notes`
says what both mean in words. `moreReplies` is per comment and not merely a note because the UI
has to decide, for one comment, whether to offer "show more" — a reply list that is silently
short reads as a conversation nobody answered. A reader who cannot see that an answer was
withheld will act as though nobody gave one.

`after` is resolved to its `(createdAt, id)` pair and compared as a pair, because the page is
ordered by `createdAt` and two comments written in the same instant can carry ids in the other
order, which `id > after` alone would skip. Reading the cursor row also scopes it: an `after`
from another object's thread, or one that no longer exists, is a 404 rather than a silently
empty page that reads as the end of the conversation.

### CL8 — Watch is indexed per subject, and unique per (person, object)
"Who follows this object" is the query every comment write makes to build its recipient list,
and it runs with `userId` unknown — so the `(userId)` index serves it no better than a scan of
the whole follow set. `Watch` therefore carries one plain index per subject column, matching
`Comment`, which was indexed per subject from the start.

It also carries five uniques — `@@unique([userId, partId])` and one for each of `ecnId`,
`ecrId`, `projectId`, `requirementId` — so one person follows one object at most once. Both
writers were written against that constraint and neither worked without it:

- `POST /watches` is a bare `create` whose catch swallows a unique violation. It is safe as a
  bare create precisely because it is one statement outside a transaction, which a P2002 would
  otherwise abort.
- The auto-follow inside `POST /comments` uses `createMany` + `skipDuplicates`, which compiles
  to `ON CONFLICT DO NOTHING` — chosen over catching P2002 because it runs inside the comment's
  transaction, which a P2002 would abort. Prisma emits the clause with NO conflict target, so
  it suppresses any unique violation on that insert, not only the five intended ones: correct
  while those five are the only uniques on `Watch`, and a reason to weigh a sixth carefully.

Until those uniques existed there was nothing to conflict with, and every comment an author
posted inserted another follow row for the same subject, without limit. `GET /watches` returns
one entry per row, so the list a client reads grew with the discussion — and `WatchToggle`
fetches the caller's whole list on every page that carries it.

**Why five plain uniques and not one, and not partial ones.** A follow sets exactly one subject
column (rule CL1), so a part follow is non-null in (`userId`, `partId`) and NULL in the other
four. Postgres treats NULLs as DISTINCT in a unique index, so each constraint bites only on the
rows that name its own subject and a user's thirty ECN follows never collide on
(`userId`, `partId`). The hosted edition writes the same guarantee as five PARTIAL unique
indexes (`WHERE "partId" IS NOT NULL`) in a migration, which indexes only the rows each one
governs. Prisma's schema language cannot express a partial index, and this edition has no
migrations, so one here could only be created by hand — on whichever instances somebody ran the
SQL on, while a fresh `db push` install carried no constraint at all. (It would not then be
swept away: measured on Prisma 5.22, a push leaves a hand-written partial index alone while
dropping a hand-written plain one. Surviving on some installations is still not a guarantee the
writers can rely on.) The plain form is declared where the schema lives, so every install has
it, and is equivalent in what it forbids; the cost is an index entry per row in all five.

Note the asymmetry, because it is the one way to get a de-duplication wrong here: `GROUP BY`
and `PARTITION BY` treat NULLs as EQUAL, the opposite of a unique index. So
`scripts/dedupe-watches.js` makes one pass per constraint, partitioning by
(`userId`, <subject>) with `WHERE <subject> IS NOT NULL` — exactly the set that constraint
governs — rather than grouping by the whole six-column tuple, which would both merge rows no
constraint merges and leave a row naming two subjects at once to fail the push.

**The upgrade is a manual step, once.** `prisma db push` refuses this change twice over — with
``Error: P2002 Unique constraint failed on the fields: (`userId`,`partId`)`` while duplicates
remain, and with `Error: Use the --accept-data-loss flag …` even on a clean table, because it
counts an added unique as a data-loss risk. The second refusal applies nothing at all. The
first is only PARTLY applied, and that is worth knowing before an upgrade: the indexes are
built one at a time in declaration order, so duplicates on a later subject let the earlier ones
through — duplicates on `projectId` alone left `partId`, `ecnId` and `ecrId` constrained and
stopped there, measured. The surviving constraints are ones that held, so the database is
consistent, just half-upgraded; re-running the de-duplication and the push finishes it, and
both are idempotent. The API container's boot push deliberately carries no flag, so it is the
data-loss refusal an upgrading instance meets, not P2002 — and the de-duplication plus one
flagged push are run by hand, with the commands in the README's Deployment Notes. A fresh
database needs neither, and once the constraints exist the boot push is a no-op again.

`tests/collab.test.ts` pins the behaviour from the outside: following twice leaves one row,
commenting twice leaves one follow, and `GET /watches` lists the object once. The idempotency
`POST /watches` promises is now in the table as well as in its answer.

## CM — Substance compliance and the assembly roll-up (`src/routes/compliance.ts`)

The reference list of substances, a part's declarations per regulation, the substances declared
present on a part, and the roll-up that answers the only question the feature exists for: can
this assembly, as it is built, be claimed compliant.

`Regulation` is `ROHS` | `REACH_SVHC` | `PFAS` | `PROP65` | `CONFLICT_MINERALS` | `TSCA`.
`ComplianceStatus` is `COMPLIANT` | `NON_COMPLIANT` | `EXEMPT` | `UNKNOWN`.

| Method/Path | Body → Response |
|---|---|
| GET /substances?regulation= | → Substance[], by `regulation` then `name`. An unknown `regulation` is 400, never an ignored filter |
| POST /substances | {name, regulation, casNumber?, thresholdPpm?, notes?} → 201 Substance; 409 on a duplicate name within one regulation |
| POST /substances/seed-defaults | → SeedResult. ADMIN only, idempotent (rule CM4) |
| PATCH /substances/:id | {name?, casNumber?, thresholdPpm?, notes?, regulation?} → Substance; 409 if `regulation` differs from the stored one (rule CM5) |
| DELETE /substances/:id | → 204; 409 naming the count while declarations reference it (rule CM5) |
| GET /parts/:id/compliance | → PartComplianceView: one entry per regulation, declared or not |
| PUT /parts/:id/compliance/:regulation | {status, declaredAt?, expiresAt?, evidenceDocumentId?, notes?} → PartComplianceView. A PUT, so it REPLACES — see below |
| POST /parts/:id/substances | {substanceId, ppm?, exemptionCode?, notes?} → 201 PartComplianceView; 409 on a repeat |
| DELETE /part-substances/:id | → 204 |
| GET /parts/:id/compliance-rollup | → ComplianceRollup (rules CM1–CM3, CM6–CM7) |

**`PUT /parts/:id/compliance/:regulation` REPLACES the declaration; it does not merge.** Every
optional field clears when it is omitted — `declaredAt`, `expiresAt`, `notes` and
`evidenceDocumentId` alike — so a client that sends only `status` detaches the evidence document
and drops both dates. That is correct PUT semantics and it is applied uniformly, but the `?`
marks above mean "may be omitted", NOT "omit to leave alone": a client editing one field must
send the whole declaration back. Read the current values from `GET /parts/:id/compliance` and
echo them.

The one case that cannot be echoed is a redacted `evidenceDocument`, whose `id` is null — so
there is no id to send back, and any save by that caller detaches a document they are not
allowed to see. A client must say so rather than discard somebody's evidence silently; the edit
belongs to somebody with access to it.

Reads require READ on the part and writes require WRITE, resolved before any body or enum
validation (X3) — a 400 about a malformed status raised ahead of the access check already tells
the caller the part exists. `evidenceDocumentId` is resolved through the DOCUMENT filter and
answers 404 like a missing one, because without that check a caller could attach a document
they may not read and then read its number and title back out of `GET /parts/:id/compliance`.

`Substance`, `PartComplianceDto`, `PartSubstanceDto`, `PartComplianceView`, `RegulationRollup`,
`ComplianceRollup`, `ExpiredDeclaration` and `SeedResult` are the DTO names this surface pins in
`types.ts`.

### CM1 — One UNKNOWN contributor makes the assembly UNKNOWN
An assembly is `COMPLIANT` only if every contributor is `COMPLIANT` or `EXEMPT`. One `UNKNOWN`
makes the whole assembly `UNKNOWN` — not compliant, and not non-compliant. `NON_COMPLIANT`
outranks `UNKNOWN`, because a known failure is more actionable than an absence. The empty
contributor set is `UNKNOWN`, not `COMPLIANT`: an assembly nobody has said anything about is not
compliant by default, which is the vacuous-truth version of the same lie.

"Nobody has told us" is the most common real state in any part master that has not been through
a full declaration campaign, and it is the state every other tool rounds up to green, because
green is what the screen is for. The number downstream of this one is a legal statement rather
than a figure somebody sanity-checks, so this is the one roll-up in the product where the honest
answer is worth an unpopular screen. It is the same answer the rest of the codebase gives
wherever it comes up: the cost roll-up nulls a total rather than reporting a smaller one, and
`lib/whereUsed.ts` keeps a restricted row and strips it rather than dropping it.

A stored `UNKNOWN` and an absent row are reported separately (`declared`). They roll up
identically and they are not the same fact: one is "we asked and nobody could tell us", the
other is nobody having asked.

### CM2 — A declaration covers its own internals, except at the root
A declaration on a part answers for what is inside that part. A purchased module declared RoHS
compliant answers for its own internals; asking its undeclared children again would make every
bought-in assembly `UNKNOWN` for ever, and a screen that is always `UNKNOWN` is a screen nobody
reads — which is how CM1 gets quietly switched off in practice. So an undeclared LEAF
contributes `UNKNOWN` only when nothing above it has declared for that regulation, and an
undeclared ASSEMBLY never contributes itself — its children answer.

**The root part is excluded from that coverage**, and this is the rule that makes the endpoint
worth calling. The declaration on the part being asked about is the claim under test, not
evidence for it. Letting it cover its own descendants makes the answer circular: declare the top
assembly `COMPLIANT` and the roll-up confirms it, whatever is or is not known beneath — reached
by the most ordinary sequence there is, which is to record the conformity claim and then open
the roll-up to check it. The root's declaration is still a contributor, still reported, and when
it disagrees with the rolled-up answer the response says so in `notes`. Nothing is overwritten:
this endpoint reports.

Coverage cannot erase a declaration beneath it. The walk continues through a declared part, so a
child declared `NON_COMPLIANT` under a parent declared `COMPLIANT` is still a contributor and
still wins. A covering declaration answers for what nobody has said anything about; it cannot
un-say something that was said.

### CM3 — A hidden contributor is UNKNOWN, counted, and never covered
A part the caller may not read is always a contributor, always `UNKNOWN`, never descended into
and never covered by an ancestor's declaration. If a `COMPLIANT` ancestor could cover it, an
assembly whose unreadable child is the non-compliant one would read clean — the one outcome this
endpoint exists to prevent.

The row stays and the identity goes (X4): `counts.redacted` is a subset of `counts.unknown`,
reported separately so a shorter `unknownParts` list than the `unknown` count is explained rather
than looking like a bug, `redactedCount` carries the total, `truncated` is true, and `notes` says
in words that the roll-up cannot be read as a complete account of the assembly. The depth cap
(15, the same cap every other traversal in this product uses) and a stored cycle set `truncated`
the same way, for the same reason.

`ComplianceRollup` has no per-part structure, so those counts are the whole of its redaction
surface: a hidden contributor is counted but never serialized as a node. Anything that starts
returning one must give it the shape X4b specifies — `id` null, `redacted` set — rather than the
real part id the walk carries internally while counting it.

An expired declaration is REPORTED, never silently reclassified. `expired[]` carries the part,
the status and the date, and `status` still says what was declared — flipping somebody else's
declaration to `NON_COMPLIANT` invents a fact instead of hiding one, which is a second and
quieter lie than rounding `UNKNOWN` up to green. A past `expiresAt` is accepted on write for the
same reason: recording a lapsed declaration is recording the truth, and refusing it pushes the
real state out of the database and into somebody's spreadsheet.

`oldestEvidenceAt` is paired with `undatedEvidenceCount`. Without the count it reads as "the
oldest evidence here" when it is only the oldest DATED evidence.

### CM4 — The canonical starting list is installed by an explicit ADMIN call
`Substance` is reference data ("lead is lead") held in an ordinary table. Entries typed
independently invent different CAS numbers for one substance and produce declarations that
cannot be compared, so there is a canonical list — installed by `POST /substances/seed-defaults`,
which is ADMIN-only, idempotent (it leans on `@@unique([regulation, name])` and reports
`created: 0` with a 200 on a second call), audited and refusable. ADMIN rather than ENGINEER for
the same reason attribute definitions are (T9): every declaration in the database is compared
against it.

Not seeded on the first read of `/substances`: a GET that writes is not a read, every
authenticated VIEWER can issue GETs, `auditMiddleware` does not record GETs so nothing would say
who did it, concurrent first reads race on the unique, and an installation that deliberately
deletes an entry would get it back on the next page load.

**The list is not a reproduction of any regulation.** RoHS Annex II is complete because it is ten
entries fixed in law. The REACH SVHC candidate list is ~250 entries revised twice a year, and
shipping a snapshot of it as if it were complete would make an incomplete declaration look
complete — the exact failure this module exists to prevent — so those entries are a labelled
starting point and the response says so. A threshold is recorded only where the regulation states
a single ppm figure; **a null threshold is not zero**, and zero would be a stricter claim than
the regulation makes. A CAS number is recorded only where one exists: a substance GROUP has none,
and inventing one is the error a shared list exists to stop.

### CM5 — A reference row is never edited out from under the declarations that name it
`DELETE /substances/:id` is refused with a 409 naming the count while any `PartSubstance`
references it. `PartSubstance.substanceId` is `onDelete: Cascade`, so deleting the row would take
every declaration naming it with no trace — the supplier declarations behind a compliance claim,
erased as a side effect of tidying a list. The count is in the message because "it is in use"
with no number is not actionable.

`PATCH /substances/:id` refuses a `regulation` that differs from the stored one, because
re-pointing a substance would move every declaration already made against it, retroactively and
silently. Echoing the current value back is allowed, so a client can PATCH the whole object. One
`PartSubstance` per (part, substance): a second measurement is an edit of the first, not a second
presence, and two rows would double the substance in any report that sums them.

### CM6 — Each child is read at the revision its parent was released with
The walk resolves every child through `resolveDisplayRevision` with the BOM line's pin, so a
released assembly keeps reporting the structure it was released with. A child revised and
re-released afterwards does not move the parent's answer, and the pin still wins once the
revision it names has been made OBSOLETE (rule PN2). A conformity statement that changed because
somebody released an unrelated revision would be a statement about a product nobody shipped, and
it would change silently — nothing on the screen names the revision each child was read at.

**The root is the deliberate exception.** `GET /parts/:id/compliance-rollup` is addressed by PART,
so there is no BOM line in hand and no single pin to honour: a part used in four assemblies is
pinned four ways. The root resolves with no pin, to the latest revision that is RELEASED and in
force, else the latest — the rule the BOM tab shows. `revision` reports which one was walked, and
is null when the part has no revisions, in which case nothing is walked and `notes` says so. This
is one of the three deliberately unpinned resolutions in the codebase (rule PN2).

Revisions released before pinning existed carry null pins and still drift (rule PN4). There is no
backfill, so the roll-up of such a release is a statement about today's children rather than that
release's. Asking about a part directly and asking about it through its released parent can
therefore return different answers for the same part, and both are right: the first is about the
part as it stands, the second about the assembly as it was released.

### CM7 — The roll-up adds up declarations, not substances
`ComplianceRollup` carries no substance figures. `PartSubstance` rows — the substances declared
present on one part, each with an optional `ppm` — are evidence held against that part and
reported by `GET /parts/:id/compliance`. They do not reach an assembly's roll-up, and **nothing in
this codebase compares a declared `ppm` with its substance's `thresholdPpm`.** A part may declare
lead at 5000 ppm against the 1000 ppm RoHS threshold and the assembly above it still rolls up
COMPLIANT, because what rolls up is the `PartCompliance` status somebody recorded.

Read that as out of scope rather than as an assertion that the part passes. The code records no
decision either way, and the comparison it looks like it should be making is one this edition
cannot make honestly: a RoHS threshold is a mass fraction of a homogeneous material, so evaluating
it needs a mass per BOM line, and no line carries one — the only density in the schema is
`Material.density`, for turning a modelled volume into a purchasable mass in the material roll-up.
The figures that could be computed instead, concentration by part count or by quantity, are not
the quantity any regulation is written against, and a threshold comparison that looked regulatory
without being it would be read as one. So the two numbers are printed side by side on the part's
Compliance tab for a person to compare, and the status that person then records is what CM1 adds
up.

## OB — Component obsolescence (`src/routes/obsolescence.ts`)

The manufacturer's notice as received, the facts it carries onto the AML row, and the report of
what the installation is exposed to.

`NoticeKind` is `PCN` | `EOL` | `NRND` | `DISCONTINUED`. `PartLifecycle` is `ACTIVE` | `NRND` |
`EOL_ANNOUNCED` | `OBSOLETE` | `UNKNOWN`, defaulting to `UNKNOWN` — a default of `ACTIVE` would
mean every part in the database claiming a lifecycle nobody asserted.

| Method/Path | Body → Response |
|---|---|
| GET /manufacturer-notices?kind=&manufacturerId=&page=&pageSize= | → {items: NoticeSummary[], total, page, pageSize}, newest issue first. `pageSize` capped at 100, default 20 |
| POST /manufacturer-notices | {kind, manufacturerId, title, reference?, summary?, issuedAt?, effectiveAt?, lastTimeBuyAt?, replacementMpn?, documentId?} → 201 NoticeSummary |
| GET /manufacturer-notices/:id | → NoticeDetail, with its items and what they reach |
| PATCH /manufacturer-notices/:id | the same fields → NoticeSummary. `manufacturerId` and `noticeNumber` are not editable |
| DELETE /manufacturer-notices/:id | → 204. The carried facts stay on the parts (rule OB1) |
| POST /manufacturer-notices/:id/items | {manufacturerPartId, disposition?} → 201 NoticeItem — the created item, NOT the whole notice (rules OB1, OB2) |
| PATCH /notice-items/:id | {disposition?, ecnId?} → NoticeItem |
| DELETE /notice-items/:id | → 204 |
| PATCH /manufacturer-parts/:id/lifecycle | {lifecycle, eolAnnouncedAt?, lastTimeBuyAt?, lastShipAt?, replacementMpn?} → ManufacturerPartRef (rule OB3) |
| GET /manufacturer-parts/:id/impact | → Impact: what this one MPN reaches |
| GET /obsolescence/risk | → ObsolescenceRisk (rules OB4, OB5) |

The register is PAGED and `total` counts the matching notices rather than the returned ones, so
a short page is distinguishable from a short register. A client must drive its pagination from
`total`, not from `items.length`.

Notices are numbered `MN-10001` upward, scanned out of the table the way every other numbered
record here is generated, in ONE run across all four kinds: a notice number is a filing
reference people quote back and `kind` is editable, so numbering by kind would mean either
renumbering a filed record or two notices sharing a number.

Writes are gated on the internal part the MPN hangs off — attaching an item writes that part's
lifecycle, which is part of its sourcing record. A restricted part's AML row answers exactly
like a missing one (X2–X3), and the access check precedes every other validation so a 400 or a
409 cannot confirm it exists. Notifications are IN-APP ONLY and every recipient list is narrowed
by `visibleIds` first: "TI has put P-10042's only approved source end-of-life" in somebody's
inbox tells them everything the ACL on that part refuses to tell them directly.

**`lastTimeBuyAt >= issuedAt` is enforced in the ROUTE and nowhere else.** This edition applies
its schema with `prisma db push`, which carries no CHECK constraint, so the comparison on the
create path and the one on the PATCH path are the whole of the rule rather than a friendlier
error in front of a database that would refuse the row anyway. The PATCH check compares the
EFFECTIVE pair, not the submitted one, because a partial update can break the rule by moving
either date. (The hosted edition adds a CHECK as well, and keeps both checks because a CHECK
violation arrives as Postgres 23514 inside a `PrismaClientUnknownRequestError` with no `code`,
which `errorMiddleware` can only report as a 500 — a transcription error in the one field every
obsolescence decision is made from, coming back as "Internal server error".)

`NoticeSummary`, `NoticeDetail`, `NoticeItem`, `ManufacturerPartRef`, `ProductRef`, `UnitCounts`,
`LastTimeBuy`, `RiskRow`, `UnknownLifecycleRow`, `ObsolescenceRisk` and `ObsolescenceImpact`
(`ImpactDto` on the backend side) are the DTO names this surface pins in `types.ts`.

### OB1 — The fact is carried onto the part, and a notice never walks it backwards
A notice's assertion is copied onto `ManufacturerPart` (`lifecycle`, `eolAnnouncedAt`,
`lastTimeBuyAt`, `replacementMpn`) so it survives the notice being superseded, corrected or
deleted. If the lifecycle lived only on the notice, a tidy-up would quietly make an end-of-life
part look live again — and carrying it across is what makes `GET /obsolescence/risk` answerable
from one table.

**ADVANCE ONLY.** `UNKNOWN` < `ACTIVE` < `NRND` < `EOL_ANNOUNCED` < `OBSOLETE`, and a notice only
ever moves the part forward. Notices arrive out of order — a distributor forwards an old NRND
bulletin months after the EOL letter — and an announcement that the part is merely
not-recommended must not un-announce the end-of-life. `PCN` asserts no lifecycle at all.

**THE EARLIEST LAST-TIME-BUY BINDS.** Two notices with two dates means the window shuts on the
first of them. Taking the later date would tell purchasing they have more time than they do,
which is the single most expensive error this feature can make.

**`effectiveAt` IS NOT `lastShipAt`.** The notice says when the change takes effect; the part
column says when the factory last ships. Nothing here writes `lastShipAt` — only the explicit
lifecycle route does, where a person typed it. `eolAnnouncedAt` is written only by the kinds that
announce an ending, because a PCN's issue date is not an end-of-life announcement.
`replacementMpn` is adopted only when the part has none: overwriting an engineer's chosen
alternate with a supplier's default suggestion is the same category of mistake as editing
`status`.

Editing a notice's dates does NOT retroactively re-carry anything onto the parts already
attached. That is the point of carrying the facts across: a correction to a notice is a prompt
for a human to look at the part, not a licence for an edit to reach into it.

### OB2 — An item's MPN must be made by the manufacturer that sent the notice
A 409, and not cosmetic. The two tables are related only through `Manufacturer`, so this is not a
database constraint. An item attached across manufacturers means somebody picked the wrong row
out of a long list, and the next thing the route does is write an end-of-life date onto whatever
they picked. A 409 costs one re-click; the alternative is a live part reported obsolete, or an
obsolete one nobody looks at again. One item per (notice, MPN).

### OB3 — `lifecycle` is the manufacturer's fact; `status` is this organisation's decision
`ManufacturerPart.status` (`AmlStatus`) is NEVER written by this file and the lifecycle route
accepts no such field. It is this organisation's sourcing decision — preferred, approved,
alternate, one we have stopped using — and a supplier's email does not get to edit it. A
manufacturer announcing EOL does not decide that we have dropped the part, and a part we still
call `PREFERRED` while we burn down stock is a legitimate state. They disagree constantly and
both answers are legitimate; conflating them would let a procurement decision silently rewrite
an engineering fact, or the reverse. Changing `status` stays in `routes/sourcing.ts`.

Responses name it `sourcingStatus`, never `status`, so no screen can render one as the other.

`PATCH /manufacturer-parts/:id/lifecycle` is the deliberate human override and MAY walk the
lifecycle backwards: manufacturers do reinstate parts and the record has to be able to say so. An
inbox is not an override. Each date is written only when the caller names it, so setting a
lifecycle does not silently clear dates the notices carried across; `null` clears one explicitly.

### OB4 — There is no recommended last-time-buy quantity, and the report says so
It is the first thing everybody asks for and the honest answer is that nobody knows. A
last-time-buy quantity is a function of demand over the remaining life of the product, and that
demand is not in this database — nobody has committed to it. Every number the code could produce
would rest on an assumption it invented: that next year looks like last year, that the shipped
history is the forecast, that the open build is the whole pipeline.

So the report states what is RETRIEVED and stops: units shipped and the period those shipments
actually span (`shippedOverDays`), how many shipments carry no date and are therefore not in that
period at all (`shippedUndated`), units in build now, the products reached and how many were
reached but not readable, and the days remaining until last-time-buy — negative once it has
passed. A human multiplies; they know which programmes are being quoted and which are winding
down, and this process does not.

`notes` states the refusal in words, because a missing field somebody expected reads as an
oversight. **Do not add the field.** If somebody needs a forecast it belongs where the demand is
committed, under a name that says whose assumption it is. Nothing in this edition enforces that:
there is no `tests/obsolescence.test.ts` here, so the refusal rests on this rule being read. A
test that walks every response this module produces and fails on a field of that kind is the
missing guard, and the one worth adding first.

The report publishes its sort INPUTS (`sortKey`, and `ordering` naming them in precedence order)
rather than a composite score, so a reader can see which input put a row where it is.

### OB5 — UNKNOWN is its own bucket, and a restricted at-risk MPN is counted
`unknownLifecycle` is separate from `atRisk` and is never folded in with `ACTIVE`. Nobody has
asked the manufacturer, which is a different and much more common state than "we asked and they
still ship it" — the same refusal CM1 makes with its own `UNKNOWN`. Its rows are deliberately
lighter than `RiskRow`: `UNKNOWN` is the schema default, so in a populated database this bucket
is most of the AML, and a full upward walk per row would make the report unloadable precisely for
the installations that most need it. The action an `UNKNOWN` row implies is "go ask the
manufacturer", which needs the MPN and `hasNotice` and nothing else; anything here can be run
through `GET /manufacturer-parts/:id/impact` one row at a time.

`LastTimeBuyBucket` carries `NO_DATE` as its own value for the reason `ComplianceStatus` has
`UNKNOWN`: an absent last-time-buy is not a distant one, and `passed` is true only when a date
exists AND has gone by.

`counts` are complete, from count queries, NOT the length of the lists, which are capped.
At-risk MPNs on parts the caller cannot read are counted in `restrictedAtRisk` and
`restrictedUnknownLifecycle` with the identity stripped: an obsolescence report that silently
omitted them would report a dangerous situation as safe, which is the one error this screen must
not make (X4a's YES case). Every unit count is computed under `aclFilter` with a `redacted`
companion, because a total computed over invisible rows leaks their existence.

## WV — Waivers (`src/routes/waivers.ts`)

Bounded permission, granted in advance by a named person, to ship something that does not match
its released design.

**NOT THE SAME THING AS A DEVIATION.** `GET /build-units/:id/deviations` (rule U5) REPORTS where
a unit's as-built structure differs from the design it was meant to be built to: an observation,
after the fact, carrying no approval and no authority. A waiver is the opposite — a decision
taken IN ADVANCE that PERMITS a departure, for a measured amount of production. The two must
never be read for each other.

`WaiverStatus` is `DRAFT` | `PENDING` | `APPROVED` | `REJECTED` | `EXPIRED` | `CLOSED`.

| Method/Path | Body → Response |
|---|---|
| GET /waivers?status=&partId=&page=&pageSize= | → {items: WaiverSummary[], total, page, pageSize}. `pageSize` is capped at 100, default 20 (rule WV5) |
| POST /waivers | {title, justification, partId, ecnId?, quantityLimit?, expiresAt?, notes?} → 201 WaiverDetail. 400 unless bounded (rule WV2) |
| GET /waivers/:id | → WaiverDetail, with its usages and the remaining allowance |
| PATCH /waivers/:id | the same fields → WaiverDetail. DRAFT and PENDING only |
| DELETE /waivers/:id | → 204 |
| POST /waivers/:id/submit | → WaiverDetail (DRAFT → PENDING) |
| POST /waivers/:id/approve | → WaiverDetail (PENDING → APPROVED, rule WV4) |
| POST /waivers/:id/reject | {reason} → WaiverDetail (PENDING → REJECTED) |
| POST /waivers/:id/close | → WaiverDetail |
| POST /waivers/:id/usages | {buildUnitId, notes?} → 201 WaiverDetail (rules WV1–WV3) |
| DELETE /waiver-usages/:id | → 204 |

`Waiver` is not one of the five ACL-bearing types; the PART it waives is. Writes are gated with
`assertCanWrite('PART', …)` — 404 for a part the caller may not read (X3, never 403, which would
confirm it exists) and 403 for one they may read but not change — because granting, consuming or
withdrawing permission to depart from a design is writing that design's engineering record. A
`buildUnitId` the caller cannot read answers 400, like a missing one, because the id is one field
of a larger write; that is the shape `routes/quality.ts` already uses. READ on the unit, not
WRITE: the usage row is a fact about the waiver's allowance, not a change to the unit's own
record.

A rejection's `reason` is APPENDED to `notes` with its author and date. There is no
`rejectionReason` column, so the alternative was to keep it only in the requester's notification
— one click from deletion and invisible to everybody else reading the register. Why a bounded
exception was refused is the one fact a rejected waiver has to keep.

**Every invariant on this surface is enforced in the ROUTE and nowhere else.** This edition
applies its schema with `prisma db push`, so there is no CHECK behind "a waiver is bounded", "a
quantity limit is positive" or "an APPROVED row carries both `approvedById` and `approvedAt`".
Deleting one of those checks does not downgrade a 400 into a 500 — it PERMITS THE ROW, which
makes the checks more important than they would be with a constraint underneath, not less. Where
a comment in that file names something like `Waiver_must_be_bounded`, it is naming the rule, not
a constraint that exists here.

`WaiverSummary`, `WaiverDetail`, `WaiverUsage` and `WaiverStatus` are the DTO names this surface
pins in `types.ts`.

### WV1 — Remaining is computed from the usage rows, never stored
`remaining = quantityLimit - count(usages)`, evaluated on every read. There is deliberately no
counter column, because one drifts the first time a usage is deleted or two requests race — and
the question asked when a unit comes back from the field, "which units went out under this
waiver", is one a counter cannot answer at all.

Null `quantityLimit` means no quantity bound, and `remaining` is then null rather than zero,
which would read as fully consumed. A fully-consumed waiver reports `effectiveStatus: EXPIRED`,
matching `enum WaiverStatus`'s own wording; that reading is only safe because it is computed —
delete a usage recorded in error and the waiver is `APPROVED` again with one unit left, which a
stored terminal status would have made unrecoverable.

One usage per (waiver, build unit): one unit cannot spend the allowance twice, and two rows
would double it in anything that counts them. A unit may only be a unit of the waived part or of
an assembly that uses it, resolved through `walkWhereUsed` (WU1); the refusal names the unit's
part only if the caller may see it, and says so when the walk hit its depth cap rather than
stating a structural conclusion it cannot support.

### WV2 — A waiver must be bounded, and consumption is refused past the bound
`quantityLimit` and `expiresAt` are both optional and at least one is required. A waiver with
neither is permanent, unmeasured permission to ship something that does not match its drawing,
which is not a waiver at all. `quantityLimit` must be a positive whole number.

**One function produces the refusal sentence**, and both the read (`blockedReason`) and the
write path use it — so what the register says and what the refusal says cannot disagree. Each
branch names the specific bound that stopped it, the date or the quantity, because "cannot be
used" tells a planner nothing they can act on. `DRAFT` and `PENDING` are refused as permitting
nothing until approved, rather than as a state-machine complaint, because the caller's next
action is to get it approved.

The write path takes its count inside the transaction that will do the insert, under
`pg_advisory_xact_lock(hashtext('turboplm-waiver-usage'))`. Recording a usage is
check-then-write on a COUNT: two requests for the last remaining unit can each count 4 of 5
against their own snapshot and both insert, and the waiver has then authorised six units while
reading as bounded at five. The unique index does not help, because the two requests name
DIFFERENT units, which is the legitimate case. Three things make the lock hold: the lock is
taken BEFORE the count, the waiver is re-read inside it so every decision comes from the state
the insert will land on, and the transaction runs at Postgres' default READ COMMITTED where each
statement takes a fresh snapshot — under REPEATABLE READ the count would miss the row that had
just landed and the lock would serialise two decisions made on identical stale data. No
`isolationLevel` is passed, deliberately.

### WV3 — Expiry is reached without anybody acting
There is no cron in this product. Every read computes `effectiveStatus` from `expiresAt` against
the clock, and the consumption refusal is computed the same way inside the transaction that would
have written the usage. No refusal anywhere in this file depends on a column having been updated
by a background job, because no background job exists to update it.

Expiry overrides `APPROVED` only. `APPROVED` is the only state that permits anything, so it is
the only one where a passed date changes what the record MEANS. Collapsing a `DRAFT` or `PENDING`
waiver whose date has slipped would be actively harmful: PATCH is DRAFT/PENDING only, so a draft
reported as `EXPIRED` could never have its date corrected — the one repair it needs would be the
one thing refused. `REJECTED`, `CLOSED` and `EXPIRED` are terminal and pass through untouched.

`?status=` on the register translates the computed expiry back into SQL, so the filter and the
rows agree: `EXPIRED` matches the stored state OR an `APPROVED` row whose date has passed, and
`APPROVED` matches only one whose date has not. **The quantity dimension is deliberately not in
that filter** — a fully consumed waiver is still `APPROVED` to it, because deciding otherwise
needs a count per row, which this query cannot express and a post-filter would make `total` a
lie. Every row carries `remaining`, `consumable` and `blockedReason`, which answer it exactly.

Approving a waiver whose window has already closed is a 409 naming the date, because `APPROVED`
on a permission that permits nothing would sit in the register reading as live until somebody
tried to use it. A PAST `expiresAt` is accepted on CREATE with no warning: a retrospective waiver
is a real document recording that a departure which already happened was reviewed and accepted.
What it cannot do is permit a future shipment, and it does not — the detail reports `EXPIRED` the
moment it is approved.

### WV4 — Approval is attributed, and the requester cannot approve their own
`approvedById` and `approvedAt` are stamped in the SAME statement as the status, so no `APPROVED`
row exists for even an instant without the person who approved it — the single write is what
makes a half-stamped row unreachable here, since no constraint forbids one. The route also holds
the part no constraint could ever see: a 403 — about WHO is asking, not about state — when the
requester is the approver. A bounded exception somebody granted themselves is not a control, it
is a note to file, and this record's entire value is that a second person looked at the
departure.

**ADMIN is exempt**, and that is acceptable rather than a hole. It is the same exemption
`lib/acl.ts` invariant 2 makes for every item-level grant: an installation must always have
somebody who can reach everything. A two-person shop — a great many are — would otherwise have no
way to approve any waiver, and the alternative is not better separation of duties, it is somebody
editing the row in SQL where nothing records who did it. The control the exemption keeps is
ATTRIBUTION: `approvedById` is the admin's own id, the request is audited by
`middleware/audit.ts`, and the register shows plainly that the same person asked and granted.

### WV5 — The register redacts rather than omits
Reads list and serve every waiver row, with the identity of a restricted part, ECN or build unit
stripped in place. A register that silently DROPPED the rows a caller has no grant for would
answer "no outstanding exceptions" when there are three — reporting a dangerous situation as
safe, which is exactly what X4a's YES case forbids.

`usedCount` and `remaining` are likewise computed over ALL usages, visible or not: a unit nobody
here may name still spent the allowance. This is the same shape `routes/quality.ts` uses for
nonconformances.

The register is PAGED, and `total` counts the matching rows rather than the returned ones — so a
caller can tell a short page from a short register. Redaction and paging answer different
questions and must not be confused: a redacted row still occupies its place in `total`, which is
what keeps "no outstanding exceptions" from being inferred from a page that simply ended.

## RR — Release readiness (`src/routes/release.ts`)

One endpoint that answers "what is stopping this release", computed from the same sources as the
gates it mirrors.

| Method/Path | Body → Response |
|---|---|
| GET /revisions/:id/release-readiness | → ReleaseReadiness (rules RR1–RR3) |

A revision carries no grants of its own and is exactly as visible as its part, so an unreadable
one answers 404 in the revision's own wording (X2–X3).

`ReleaseReadiness`, `Blocker`, `BlockerKind`, `Advisory` and `AdvisoryKind` are the DTO names
this surface pins in `types.ts`.

### RR1 — `ready: true` must mean the release will actually succeed
This is the whole value of the endpoint and the only thing that can really break it. A readiness
screen that says ready and then 409s is worse than no screen, because people stop reading it
after the first time it lies.

So every blocker is computed from the SAME source as the gate it mirrors — `buildManifest` for
signatures, the same `EcnItem` query for ECN management, the same child-revision test — never
from a second implementation that can drift. That shared source is the only thing holding the
two answers together in this edition: there is no release-readiness test here, so nothing fails
when a gate changes and this report does not. A test that asserts the agreement by **attempting
the release** in every case, and comparing the two answers, is the guard this rule wants.

Two consequences that are easy to get wrong, and were:

- **Write access is two gates, not one.** `requireWriteRole` (middleware) refuses a VIEWER
  before the handler runs; `assertCanWrite` then applies the part's own grants, and it treats a
  part with NO grants as writable by anyone who can read it. So checking item access alone
  reports a viewer's release as ready right up to the 403. The role gate is mirrored here in the
  middleware's own precedence.
- **This GET writes, deliberately.** `buildManifest` voids any signature whose content has
  changed since it was given — that is what stops a stale signature satisfying a gate. A cheaper
  non-voiding copy would let this endpoint report "signatures complete" on a manifest the release
  is about to void and refuse. `GET /:entityType/:id/signatures` already accepts the same trade
  for the same reason.

The six blocker kinds are `NO_WRITE_ACCESS`, `WRONG_LIFECYCLE`, `STAGE_FORBIDS_RELEASE` (PS6),
`MANAGED_BY_ECN`, `SIGNATURES_OUTSTANDING` and `UNRELEASED_CHILDREN`. Each carries the gate's own sentence in
`summary` plus a `remedy`, so the screen and the 409 cannot describe one condition two ways.

### RR2 — Blockers and advisories are different fields, and advisories never block
A blocker WILL refuse the release today. An advisory will not. Inflating an advisory into a
blocker teaches people that blockers are negotiable, and the one thing this screen has to keep is
that its blockers are exactly the things that stop you.

So an end-of-life component (OB1), a `NON_COMPLIANT` declaration, a part nobody has declared
anything about and a live waiver are all reported and none of them touch `ready`. Whether any of
them *should* stop a release is a decision this product does not make for anybody.

The advisory signals cover **this part and its direct children only**, and `notes` says so. The
authoritative compliance answer is the assembly roll-up (CM1), which walks the whole structure;
repeating that walk here would be a second implementation of the rule and the two would
eventually disagree. A cheap signal that states its scope is honest; the same signal presented as
the whole answer is not.

### RR3 — A restricted blocker still blocks, and is still counted
The release gate blocks on a child the caller cannot read — it must, or the release would depend
on who is looking — so the report does too, with the identity stripped and the count in `notes`
(X4). The ECN lookup is likewise NOT acl-filtered: an ECN the caller cannot see still governs the
revision, and filtering it away would report a release as ready that is about to be refused. Only
the name is redacted.

Reading the report changes nothing about the revision.

## RP — Replacing a part across BOMs (`src/routes/replace.ts`)

The action `GET /obsolescence/risk` implies: it names an end-of-life component and its
replacement, and where-used names the assemblies — this is how to act on that without opening
each one by hand.

| Method/Path | Body → Response |
|---|---|
| POST /parts/:id/replace | {withPartId, dryRun?} → ReplaceResult (rules RP1–RP3) |

400 for a missing `withPartId` or a part replaced with itself; 404 for either part if the caller
cannot read it, resolved before any body validation (X3).

`ReplaceResult`, `ReplaceUsage`, `BlockedUsage` and `SkipReason` are the DTO names this surface
pins in `types.ts`.

### RP1 — Most usages cannot be changed, and the response leads with that
Rule 1 — the edit gate — allows BOM mutations only while the owning revision is `IN_WORK`. A
released BOM is the record of what was released; editing it would rewrite what shipped. So on an
established part the honest answer is usually "three of these forty can be changed, and here are
the thirty-seven that cannot, and why".

An endpoint that quietly did the three and reported success would be the worst possible shape for
this feature: the caller would believe the part was gone from their product. `blocked` is
therefore a first-class field with a per-usage `reason` and a sentence explaining it, never a
footnote, and `counts` carries `totalUsages` alongside `changed`.

**The dry run is the DEFAULT.** The caller must send `dryRun: false` to write. A bulk structural
edit across assemblies somebody else owns is not something to do because a request arrived
without a flag, and the safe reading of an ambiguous request is the preview.

### RP2 — Refusals are per usage, not global
A swap across forty assemblies will hit a reason to skip somewhere, and failing the whole
operation on the first one would make the feature useless exactly when it matters. Each usage
carries its own verdict:

- `REVISION_NOT_IN_WORK` — rule 1. By far the most common; the remedy is to revise the parent.
- `NO_WRITE_ACCESS` — the caller may not write that parent (X2). Where the parent itself is
  unreadable it is counted in `restricted` and shown as `Restricted`, never dropped: a swap
  reporting "done" while leaving unreadable assemblies untouched reads as complete.
- `ALREADY_PRESENT` — the parent already carries the replacement, and rule 8 allows a child part
  only once per parent revision. **The two lines are NOT merged by summing quantities**: whether
  they are two uses of one part or one use and a spare is a judgement about the design, and
  inventing an answer would silently change a quantity.
- `WOULD_CYCLE` — rule 4. The replacement is reachable from the parent.

The cycle test builds its adjacency map ONCE for the whole operation rather than calling
`assertNoCycle` per candidate, which reads every `BomLine` each time.

### RP3 — Only the child changes, and the write is atomic and conditional
Find number, quantity, unit of measure, reference designators and effectivity are untouched: they
record the POSITION in the assembly, not which part sits in it. The one exception is
`childRevisionId` — a pin names a revision OF THE OLD PART and cannot survive the swap, so the
update writes null and `counts.clearedRevisionPins` reports how many were cleared. In practice
that count is always 0 and `hadPinnedRevision` always false: pins are only written at release
(PN3) and only lines on an `IN_WORK` parent are eligible here, so no line this endpoint can touch
carries one. The field is the correct behaviour for a state the API cannot currently reach, not a
report of something that happens.

The whole swap runs in one transaction, because a half-finished swap is the state this feature
exists to prevent. The verdicts come from a read taken before the transaction opened, so each
update is CONDITIONAL on the facts that justified it — the line still points at the old part, and
its revision is still `IN_WORK`. If fewer rows match than were planned, the caller gets a 409
naming both numbers rather than a success message: they were shown a plan and part of it did not
happen.

## BB — Bulk BOM editing (`src/routes/bomBulk.ts`)

Many line edits as one change of mind about the structure.

| Method/Path | Body → Response |
|---|---|
| POST /revisions/:id/bom/bulk | {operations: Operation[]} → BulkResult (rules BB1–BB3) |

`Operation` is `{op:'add', childPartId, quantity, findNumber?, uom?, refDesignators?, notes?,
effectiveFrom?, effectiveTo?}`, `{op:'update', bomLineId, …the same fields}` or
`{op:'remove', bomLineId}`. At most `MAX_OPERATIONS` = 500 per request, and the cap is stated
rather than silently applied: a request bigger than that is a whole-BOM load, which belongs in
the CSV import (`POST /erp/import/bom/:revisionId`) with its own dry run and its own reporting.

Gate order is the single-line path's (X3): 404 unreadable revision, 403 read-only, 409 not
`IN_WORK`. A child part the caller cannot read answers exactly like one that does not exist.
`childPartId` is NOT updatable — swapping the part on a line is a different act with its own
rules, and the refusal names `POST /parts/:id/replace` (RP1).

`BulkResult` and `BulkOperation` are the DTO names this surface pins in `types.ts`.

### BB1 — Every rule is checked against the PROJECTED BOM, not the stored one
This is the whole correctness argument, and checking operation by operation is wrong in both
directions:

- **False pass** — two `add`s naming find number 30 each check against a table that does not yet
  contain the other, both pass, and the batch writes a duplicate the one-at-a-time path would
  have refused.
- **False fail** — `remove` the line at find number 20 and `add` a different part at 20, and the
  add is tested against a row the same batch is about to delete. A legal rework is refused, which
  is exactly why swapping two find numbers used to need a detour through a third value.

So the operations are folded into the BOM they would produce and the rules are applied to that:
find numbers unique within it, each child part present at most once (rule 8), and no cycle
created by the adds **considered together** — a batch adding A under this part and this part
under A has two innocent edges and one loop (rule 4). Auto find numbers are assigned from the
projected maximum, so a batch that frees 30 and adds two lines gets 40 and 50.

### BB2 — Final find numbers are written in two passes
Validating the projection proves the END STATE is legal. It says nothing about the order the rows
reach it in, and `@@unique([parentRevisionId, findNumber])` is enforced per statement: writing
the final numbers directly fails on any PERMUTATION, because setting line A to 20 collides with
line B, which still holds 20 until its own update runs.

So every line whose find number changes is first parked above the highest number in play — a
range nothing in the revision can be using — and then written to its real value. Without this the
swap case still needs the caller to invent a temporary number, which is the thing the endpoint
exists to remove. Removals run before updates, and inserts last, for the same reason.

### BB3 — All or nothing, and the refusal names the operation
One bad operation fails the whole request and nothing is written: a partially applied rework is a
structure nobody designed, and the caller cannot tell which half landed without re-reading the
BOM and diffing it against what they meant.

Every refusal is prefixed `operations[i]:` so a client with fifty rows can point at the one that
caused it. Contradictory operations on one line are refused rather than resolved by order —
removing then updating, or updating twice, means the caller does not agree with themselves, and
picking a winner would hide that.

## BW — BOM line warnings (`frontend/src/components/part/BomTab.tsx`)

Two quiet disagreements a BOM line can carry, and the words for them. Both are **advisory** — a
tooltip in the table and a `warningOnly` rule in the form, never a refused save. Both have
legitimate forms, and a warning that fires on correct input trains the reader to dismiss the one
that matters. The hosted edition carries the same two as its rules W1 and W2; here they are BW1
and BW2, because `W1`-`W8` are already the workflow rules in this document.

### BW1 — Reference designators against quantity
- `countRefDesignators` expands ranges (`R1-R4`, `R1..R4`, `R1 - R4`, en dash, `R1-4`) to the
  designators they stand for, because EDA tools print them and a count of 1 for `R1-R4` would
  fire the warning on the commonest correct input there is.
- A dash that is not a range counts as one designator: `J1-A` (a connector pin), `TP-1`, a
  backwards or empty range, two different series (`R1-C4`).
- Silent on a blank list (most mechanical lines have none) and on a fractional quantity
  (0.5 m of wire has no half-designator).
- A shortfall names the places unaccounted for; a surplus does not borrow that wording, because
  it is a different mistake — the quantity was lowered and the list was not.

### BW2 — Line UoM against the part's own
- Compared case- and space-insensitively (`EA` and `ea ` are one unit typed by two people).
- Shown in the table as well as the form: a released BOM is read-only, and the whole point of
  the warning is that the disagreement is already saved.
- It says the two units disagree and stops there. **This edition does not convert between
  them** — `lib/uom.ts` is hosted-only, so the cost roll-up, the consolidated BOM and the
  material-requirements sheet all add the numbers as the lines state them. The warning is
  therefore the whole of what this build does about a unit mismatch, which is why it is worth
  having.
- Covered by `frontend/src/components/part/bom.logic.test.ts` (26 cases across both rules and
  the renumber arithmetic).

## RC — Releasing an assembly in dependency order (`src/routes/releaseCascade.ts`)

Rule 2 refuses a release while any BOM child part lacks a released revision, so an assembly can
only be released bottom-up — otherwise by hand-walking the tree and getting a 409 when the order
is wrong.

| Method/Path | Body → Response |
|---|---|
| GET /revisions/:id/release-plan | → ReleasePlan (rules RC1–RC3) |
| POST /revisions/:id/release-cascade | → CascadeResult: the plan, plus what was released |

The plan is rebuilt inside the POST rather than taken from the request: a client holding one from
five minutes ago must not decide what gets released now.

`ReleasePlan`, `PlanStep`, `StepBlockReason` and `CascadeResult` are the DTO names this surface
pins in `types.ts`.

### RC1 — The order is the feature
`steps` is a topological order of the parts in the structure, deepest first, children before
parents. A part reached by two routes keeps its DEEPEST level, because the order has to satisfy
every path. This is not a convenience: releasing a parent before its children is what rule 2
forbids, so a plan in the wrong order is not slower, it is one that cannot run.

Parts that already have a RELEASED revision are not steps; they are counted in `alreadyReleased`.
The root is always a step even when an older revision of it is released, because the caller asked
to release THIS revision.

### RC2 — It never submits and never signs
A revision reaches `IN_REVIEW` because somebody decided it was ready, and it is released because
the people named in the signature manifest said so. Both are human acts with a name attached, and
a cascade that quietly performed either would be forging the one output of this product that must
not be forgeable (the reasoning rule S2 gives for mandatory re-authentication).

So a step whose revision is `IN_WORK` is reported `NOT_IN_REVIEW` and left alone, and one with an
incomplete manifest is reported `SIGNATURES_OUTSTANDING` — read through the same voiding
manifest build the real gate uses, for the reason RR1 gives. The other block reasons are
`STAGE_FORBIDS_RELEASE` (PS6), `NO_WRITE_ACCESS`, `MANAGED_BY_ECN` and `RESTRICTED`. `notes` states the refusal in words.

A restricted part is a step with its identity stripped and `blockedBy: 'RESTRICTED'`, and it
makes the plan un-runnable: assuming a part nobody here can read needs nothing would produce a
plan that stops partway with a 409 nobody predicted (X4).

### RC3 — All or nothing, in one transaction
Every planned release happens in a single transaction. A cascade that fails halfway leaves a
part-released assembly and a caller holding a success message — precisely the state hand-walking
the tree produces when somebody is interrupted.

Rule 2 is re-checked per step INSIDE the transaction rather than assumed from the plan: the plan
was computed before the transaction opened, and a child reached only through a restricted subtree
was never in it. Each lifecycle write is conditional on the revision still being `IN_REVIEW`, so
a revision that moved since the plan was built stops the cascade instead of being released from a
stale decision. `pinChildRevisions` runs in the same transaction as each release, so a released
assembly can never exist without its pins (PN3), the releaser is recorded on every step (RM1),
and `revision.released` / `part.released` are emitted per step inside it (rule I2).

## RK — The risk register (design and process FMEA) (`src/routes/risk.ts`)

`models Risk` + `RiskMitigation`. One failure mode per row: what goes wrong, what it does, why,
and the three judgements an FMEA scores it with.

`RiskKind` is `DESIGN` | `PROCESS` | `USE`. `RiskStatus` is `OPEN` | `MITIGATING` | `ACCEPTED` |
`CLOSED`. `MitigationState` is `PLANNED` | `IN_PROGRESS` | `DONE` | `ABANDONED`.

| Method/Path | Body → Response |
|---|---|
| GET /risks?kind=&status=&partId=&projectId=&page=&pageSize= | → RiskRegister. `pageSize` capped at 100, default 20 |
| POST /risks | {kind, title, failureMode, effect, cause?, severity, occurrence, detection, partId?, requirementId?, projectId?, ownerId?, notes?} → 201 RiskDetail |
| GET /risks/:id | → RiskDetail, with its mitigations and what they were worth |
| PATCH /risks/:id | the same fields plus {status} → RiskDetail |
| DELETE /risks/:id | → 204. 409 while it has mitigations (rule RK5) |
| POST /risks/:id/mitigations | {description, requirementId?, ecnId?, documentId?, residualSeverity?, residualOccurrence?, residualDetection?} → 201 RiskDetail |
| PATCH /mitigations/:id | the same fields plus {state} → RiskDetail |
| DELETE /mitigations/:id | → 204 |

Both mitigation writes answer the whole **RiskDetail**, not the one row: the numbers that matter
are what the set adds up to, and a client handed a single mitigation would have to re-read anyway
to show them.

Risks are numbered `RSK-10001` upward by scanning for the highest already stored, the same
scan-max shape `generatePartNumber` uses.

`Risk` is not one of the five ACL-bearing types; the PART it is raised against is, and so is the
PROJECT. Writes are gated with `assertCanWrite` on the anchor — WRITE on the part, or on the
project when no part is named, and READ on a project named alongside a part, because filing a
risk under a programme is not a change to that programme. Reads serve every row with restricted
refs stripped in place and counted (X4a's YES case), carrying `redacted: true` and `id: null` so
no client can link to the hidden item (X4b).

**`?partId=` and `?projectId=` are read-checked, and the enums are parsed after them.** The
register discloses that a risk exists on an item the caller cannot read — that is the point of
redacting rather than dropping — but never the item's id. A filter that accepted `?partId=5` and
answered with rows would confirm the id the redaction withholds, so an unreadable part answers
404 exactly as a missing one does, before `kind` and `status` are parsed (X3).

`RiskSummary`, `RiskDetail`, `RiskRegister`, `Mitigation`, `RiskScore`, `ResidualScore`,
`RiskResidual`, `LowestResidual`, `ResidualState`, `RiskKind`, `RiskStatus` and `MitigationState`
are the DTO names this surface pins in `types.ts`.

### RK1 — RPN is computed, never stored, and never the only thing reported
Severity, occurrence and detection are three judgements about three different things; their
product is a lossy summary of all three. **10x2x2 and 2x10x2 are both 40, and one of them kills
somebody.** So there is no RPN column, `rpn` is multiplied on every read by the single function
`rpnOf`, and every response carries all four numbers.

The register is ordered by **severity first**, then RPN, then occurrence, then id. `ordering`
publishes that precedence on the response and `sortKey` prints the values it used on the row it
decided, so a reader can see WHICH input put a row where it is — which a single score hides by
construction. Same shape and the same reasoning as `GET /obsolescence/risk` (OB4).

The ordering is applied **in SQL, before paging**, with `count(*) OVER ()` for the total: a sort
applied to an already-paged slice would order twenty rows that were themselves chosen by id, and
page 1 of a risk register has to hold the worst risks or it is worse than no register. The SQL is
the ordering and `ordering` is the claim made about it; the two disagreeing would be a register
that lies about its own precedence, so they are read together. `RPN_CAVEAT` is on `notes` for
every register response, not only the ones where it bites.

### RK2 — A mitigation may lower occurrence or detection; it may not lower severity
Severity is a property of the EFFECT — how bad it is when it happens — and no amount of
inspection or process control makes a consequence less bad. A residual severity below the risk's
own severity is refused 409, naming both numbers. 409 and not 400: the value is a well-formed
score in range, and what is refused is the business rule.

**Enforced from both sides.** Raising a RISK's severity above an already-recorded residual
severity is refused too, because without that the same forbidden state is reachable by moving the
other number. `assertResidualNotBelowSeverity` is the only place the rule lives — it compares a
child row against its parent, which no CHECK could see even where CHECKs exist — so this route is
its sole enforcement point in the entire system. That makes it more important than a rule a
database also guards, not less, and it is the one rule on this surface that a test is the only
thing holding.

Both writes take `pg_advisory_xact_lock(hashtext('turboplm-risk-scoring'))` and re-read the
risk's severity inside it, so the comparison is against the value the write will actually sit
beside rather than one read before the lock was granted.

### RK3 — A blank residual is "not re-scored", never "unchanged"
Each residual number is independently nullable, exactly as the column is, and `rpn` is null unless
all three are present — a product of two numbers and a blank is not a score. Nothing is ever
filled in from the risk's own score: that would turn "nobody has re-scored this" into "it is
unchanged", which is a judgement nobody made.

`residualState` says it in a word — `RE_SCORED` | `PARTIALLY_RE_SCORED` | `NOT_RE_SCORED` — so no
client has to derive it from three nulls and get it wrong.

`residual.lowest` is non-null **only** when nothing is outstanding, at least one mitigation is
DONE, and every DONE mitigation has been re-scored; anything less and it is null with the reason
in `notes`. A residual computed over a partly-finished, partly-scored set would be a lower number
presented as an achieved one. It never replaces the risk's own score; it sits beside it, and it
names the mitigation that reached it. `residual.doneNotReScored` is the gap that makes a register
read better than it is, so it is counted separately.

### RK4 — Scores are bounded 1-10 in the route, and in this edition nowhere else
`parseScore` refuses an out-of-range value with a 400 naming the field, and that check is the
whole of the bound: this edition applies its schema with `prisma db push`, so there is no
`Risk_severity_range` or `RiskMitigation_residual_range` CHECK behind it. Removing the check does
not downgrade a 400 into a 500 — it stores a severity of 40, which every ordering and every RPN
on the register then reports as fact.

### RK5 — Closing with work outstanding, and deleting with a record, are both refused
`status: CLOSED` is refused 409 while any mitigation is PLANNED or IN_PROGRESS. CLOSED means the
risk is dealt with; a closed risk with work still owed on it reads as dealt with to everybody
except the person who owes the work.

`DELETE /risks/:id` is refused 409 while the risk has any mitigation, and the refusal counts them.
The mitigation's foreign key is `ON DELETE CASCADE`, so deleting the risk would delete the record
of everything done about it — the requirement raised, the change order, the evidence document,
the residual score and who completed it — without a word. That is the half of the register an
auditor asks for. The count is taken under the same advisory lock the insert path takes, so a
mitigation landing between the count and the DELETE cannot be cascaded away by a refusal that had
already decided there was nothing to lose.

### RK6 — `Risk.notes` is served as `remarks`
The column is free text a person typed about the risk. `notes: string[]` on every response in this
surface is the machine's account of what the ANSWER is missing. Two different things called
`notes` on one object are read for each other by the first client that renders either, and the
failure mode is the bad one: free text displayed as a caveat banner, or a caveat banner shown for
every risk somebody left a comment on. So the response field is `remarks`. **The request body
keeps `notes`**, which is the column's name.

## DP — Duplicate part candidates (`src/routes/duplicates.ts`)

A part master grows duplicates the way a shared drive grows copies of a spreadsheet: an engineer
cannot find the resistor that is already there, enters it again under a different number, and
from then on two part numbers mean one physical thing.

| Method/Path | Body → Response |
|---|---|
| GET /parts/duplicates?minScore=&page=&pageSize= | → DuplicateReport. `minScore` 1-4, `pageSize` capped at 100, default 20 |

**Mounted AHEAD of `partsRouter` in `src/index.ts`, and that is load-bearing.** `GET /parts/:id`
is a matching route for `/parts/duplicates` and Express takes the first match: mounted after it,
every request to the shortlist is answered by `idParam('duplicates')` with `400 Invalid id`.
`backend/tests/duplicates.test.ts` asserts the resolved path for exactly this reason.

Nothing here is written. There is no duplicate-candidate table, no score column and no job that
populates one — there is no cron in this product, and a stored candidate list would be wrong from
the moment the next part was created. The grouping is four hash aggregates in SQL on every
request, so the answer is about the part master as it is now. The statements carry no WHERE
clause for access or scope: there is no tenant column on anything they read, so there is no
predicate to write and nothing is being omitted — the per-caller redaction in DP6 happens after
the grouping, on purpose.

`DuplicateReport`, `DuplicateGroup`, `DuplicateSignal` and `Signal` are the DTO names this
surface pins in `types.ts`.

### DP1 — It proposes; it never merges
There is no merge action in this file and there will not be one, and that is a decision rather
than an omission. Merging two parts would rewrite BOM lines, released structures, as-built
genealogy, baselines and the change history that says what shipped — the evidence that the
product was built the way the drawings said. A button that rewrote them in one unreviewed POST
would be the most destructive operation in the product, and the destruction would be invisible
afterwards, because the old rows would not be there to compare against.

The supported way to retire a duplicate already exists: replace it where it is used (RP1, which
refuses every usage on a released revision and says so) and carry the retirement through the
change process, so somebody approved it and the record says who. The first `notes` entry says all
of this on every response, because the response is what a client renders and a client that never
read the file header will put a button next to it.

The report also does not say which part in a group is the one to keep — that depends on what is
released, what is used where and what has shipped. Parts are listed oldest first only so the
order is predictable.

### DP2 — Four signals, reported separately, never collapsed into one number
`SAME_MPN` (strength 4) · `SAME_MPN_OTHER_MANUFACTURER` (3) · `SAME_NAME` (2) ·
`SAME_CATEGORY_AND_ATTRIBUTES` (1). Each is a separate SELECT and a separate entry on every group
it fired on, carrying its own strength, its own match count, up to three examples of what
matched, and a sentence from `SIGNAL_MEANING` saying what it means **and what it does not**.

`score` is `SIGNAL_STRENGTH[strongestSignal]` and nothing else — a selection, never a sum. Two
weak signals must not add up to a strong one: a part sharing a category and one attribute value
with another is not evidence of anything, and arithmetic that made it look like evidence would
put it above a genuine same-MPN duplicate. `signalStrength` publishes the whole scale on the
response and `minScore` filters on exactly this number.

The meanings are on the response rather than in a client string table because each one has to
state the signal's LIMIT, and a client that invented its own wording would drop the limit first.
"Same MPN, different manufacturer" reading as a confirmed duplicate is the specific
misunderstanding that text exists to prevent.

`ordering` is `['score', 'signalCount', 'partCount', 'lowestVisiblePartId']` — published, because
with no composite score to sort by the precedence has to be visible or nobody can tell why a row
is where it is.

### DP3 — No fuzzy name distance
Names are compared after normalisation — lower case, every run of punctuation and whitespace
reduced to one space, only `a-z` and digits surviving — and then **exactly**. Two names that
differ by a character do not match.

An edit-distance threshold would be a number nobody in the organisation could explain, it would
differ between two installations of the same product, and the list it produced would be argued
with once and then ignored. An exact normalised match is a claim a reader can check by looking at
the two names. A name with no surviving characters is not compared at all, and `notes` says so.

### DP4 — Every cap is stated, never silent
`MAX_MATCH_PARTS` 25 — a match shared by more parts than this is a naming convention or a common
attribute value, not a duplicate; it is excluded from the grouping and counted in
`counts.overBroadMatches`. Including it would chain unrelated parts into one group and bury the
real candidates.
`MAX_GROUP_PARTS` 40 — signals chain (A shares a name with B, B shares attributes with C), and
past this size the chain is no longer a claim that these are all the same thing.
`counts.overLargeGroups`.
`MAX_MATCHES_SCANNED` 2000 — scanned in signal-strength order, so the cap can only ever cost the
weakest signals; the same-MPN matches are read first and are never the ones left behind.
`truncated` and a note say it was hit, and `counts.matchesBySignal` stays complete because it
comes from a count over all matches rather than the length of the scanned list.
`counts.belowMinScore` counts what the filter excluded, so the filter cannot hide its own effect.

Both statements run in ONE transaction at REPEATABLE READ. They have to agree about which parts
exist: the rows say "these two parts share an MPN" and the counts say "of 60 matches". At READ
COMMITTED each takes its own snapshot, so a part created between them would make the counts
describe a different part master from the groups — a "showing 20 of 60" that does not add up is
the kind of quietly wrong number this report exists to replace. Read-only, so the isolation level
costs nothing.

### DP5 — What it cannot see is on the response
`notes` states, on every response, that the report looks at manufacturer part numbers, part names
and custom attribute values and **nothing else**: it cannot know that two differently-named parts
are interchangeable, and a part with no AML rows and a name nothing else shares will never appear
here however many times it has been duplicated. **An empty list is not evidence that the part
master is clean**, and the response says so rather than leaving a reader to assume the opposite.

### DP6 — Restricted parts keep their place; a fully restricted group is still counted
The grouping SQL is deliberately not access-filtered (X4). A part the caller may not read keeps
its position in the group as `REDACTED` with `id: null`, and `partCount` / `redactedParts` keep
the group's size honest. A group in which the caller may read nothing is not listed — four
`Restricted` rows are not an actionable candidate — but it is counted in
`counts.fullyRestrictedGroups` with a note, because otherwise the answer "no duplicates" depends
on who is asking. A signal's `examples` come only from matches holding at least one readable part,
so a label is never a fact about a part the caller may not see; the rest are counted in
`redactedMatches` and named nowhere.

`sortKey.lowestVisiblePartId` is the lowest part id in the group **that this caller may read**: a
tie-breaker is still an identity, and a redacted part's identity stays out of the payload
entirely. Narrowing in a client is on `'redacted' in part`, never on the truthiness of `part.id`
(X4b).

## SQ — Supplier qualification (`src/routes/qualification.ts`)

`model SupplierQualification`. Whether a supplier is approved to supply, against what evidence,
and until when.

`QualificationStatus` is `QUALIFIED` | `PROVISIONAL` | `SUSPENDED` | `WITHDRAWN`. **There is no
EXPIRED member, on purpose** — see SQ1.

| Method/Path | Body → Response |
|---|---|
| GET /qualifications?status=&expiring=&page=&pageSize= | → QualificationList — the register across all suppliers |
| GET /suppliers/:id/qualifications?status=&expiring=&page=&pageSize= | → SupplierQualifications (the list plus its supplier) |
| POST /suppliers/:id/qualifications | {status, qualifiedAt, expiresAt?, scope?, evidenceDocumentId?, notes?} → 201 QualificationItem |
| PATCH /qualifications/:id | {supplierId?, status?, qualifiedAt?, expiresAt?, scope?, evidenceDocumentId?, notes?} → QualificationItem |
| DELETE /qualifications/:id | → 204 |

`pageSize` is capped at 100, default 20. The item endpoints answer `{ qualification, notes }`
rather than the bare DTO, because the row already has a `notes` column — a person's free text —
and the person's note was there first (the same collision RK6 resolves the other way round, by
renaming the column's side).

**There is no number column**, so there is no scan-max generator here of the kind `routes/risk.ts`
and `routes/waivers.ts` each hold. A qualification is identified by its supplier and its scope,
not by a document number of its own, and a generated `SQ-10001` nobody asked for would be a
second identifier for the same row. Refusals say `qualification #<id>`. Stated so a reader does
not take the absence for an omission.

`Supplier` is not one of the five ACL-bearing types and neither is a qualification, so writes are
governed by the role rules alone — `requireWriteRole` is mounted app-wide and holds every mutation
here to ENGINEER or ADMIN. A missing supplier or qualification answers 404 and nothing else is
gated. Said explicitly because the alternative reading, that an `assertCanWrite` was forgotten, is
the one a reader will reach for.

`Qualification`, `QualificationItem`, `QualificationList`, `SupplierQualifications`,
`QualificationStatus`, `EffectiveQualificationStatus` and `ExpiryBucket` are the DTO names this
surface pins in `types.ts`.

### SQ1 — Expiry is computed on read, never stored and never written by a job
The stored `status` is what a person DECIDED, and a qualification does not become something else
at midnight by itself. Every response carries `effectiveStatus`: the stored status, unless
`expiresAt` has passed, in which case `'EXPIRED'`. There is no cron in this product, so no status
may depend on a background job having run — the same discipline WV3 applies to waivers.

`'EXPIRED'` cannot collide with a stored value precisely because it is not one; the type is a
widened union, `QualificationStatus | 'EXPIRED'`.

Unlike waivers, **this file writes no status of its own.** A waiver's expiry can be materialised
on write because `WaiverStatus.EXPIRED` exists and the column can hold it. Here no such value
exists, and inventing the nearest one would be worse than a stale column — SQ2.

### SQ2 — An expired qualification is reported, never downgraded to SUSPENDED
SUSPENDED is somebody's decision to stop buying from a supplier; a lapsed certificate is nobody's
decision at all. Writing one over the other invents a fact rather than hiding one, which is the
second and quieter lie — the same reasoning CM3 gives for not reclassifying an expired declaration
as NON_COMPLIANT.

Expiry overrides only the two statuses that PERMIT supply, QUALIFIED and PROVISIONAL. Reporting a
WITHDRAWN qualification as expired would overwrite WHY it stopped being usable.

### SQ3 — "No expiry recorded" is not "expires far away"
`ExpiryBucket` is `EXPIRED` | `WITHIN_30_DAYS` | `WITHIN_90_DAYS` | `WITHIN_365_DAYS` | `LATER` |
`NO_EXPIRY`. An open-ended qualification has its own bucket, is never ordered against a dated one,
and is counted and named on the responses that filter it out: `openEndedExcluded`, over the whole
filter rather than the page, and a `notes` entry.

`expiring=<days>` is a comparison against a date and a null date does not match a comparison. A
register that dropped those rows silently would answer "nothing lapsing" for a supplier nobody
ever set a review date for. `daysRemaining` is whole days, **negative** once the date is behind
us, and null when there is no expiry — null rather than 0 or Infinity, both of which would read as
a measurement nobody made.

`ordering` is `['expiresAt', 'id']` with `expiring=` (soonest first, so the already-lapsed come
first, which is the order somebody chasing certificates works in) and `['qualifiedAt', 'id']`
without it — newest decision first, which makes no claim about expiry at all. That matters because
the unfiltered register CONTAINS the open-ended rows, and ordering them by a date they do not have
would put a position on them the data does not support.

### SQ4 — An expiry before the grant is refused with a 400, and that refusal is the only guard
`assertExpiryAfterGrant` refuses `expiresAt < qualifiedAt` with a 400 naming the field. This
edition applies its schema with `prisma db push`, so there is no CHECK underneath: deleting the
check does not downgrade a 400 into a 500, it stores a certificate that expired before it was
granted. Equality is legal — granted and expiring on the same instant — because the rule is about
a date BEFORE the grant, not about a window having length.

On PATCH the check compares the **effective** pair (a new `expiresAt` against the stored
`qualifiedAt`, or either against the other's new value), not only the fields the body happened to
name. The update is then guarded on the `updatedAt` it was read with and answers 409 if it moved:
the date pair is merged from that read, so a concurrent edit to `qualifiedAt` while this request
was checking `expiresAt` against the old one would otherwise land a pair this route approved on
facts that had already changed.

### SQ5 — Evidence is read-checked on write and redacted in place on read
The evidence document is ACL-bearing, and it is the one leak this file has to close. On write it is
resolved through `aclFilter('DOCUMENT', …)` and answers 404 exactly like a missing one, so
attaching a document cannot be used to discover that it exists (X3) — without that a caller could
attach a document they may not read and then read its number and title back out of the register, a
leak by way of a write.

On read a nested `include` is a separate query with its own `where`, which is the bypass
`lib/acl.ts` warns about by name. So the ids go through `visibleIds` and a restricted document
keeps its row and loses its identity (X4): `redacted: true`, `id: null` so no client can link to
it (X4b), and `redactedEvidenceCount` on the envelope. A qualification whose evidence was dropped
instead would read as a qualification with no evidence at all — a different and much more
comfortable fact than the truth.

### SQ6 — Delete is for a row recorded in error, and is not refused on any state
Ending a qualification that has run its course is `WITHDRAWN` or `SUSPENDED` through PATCH, which
keeps the decision and who made it; deleting it instead would leave a supplier with no
qualification history at all, which reads as "never qualified" rather than "no longer qualified".
DELETE is for the wrong supplier, or a duplicate.

It is refused on no state, which is the judgement `DELETE /waiver-usages/:id` makes: a mistake is
usually noticed later, no column distinguishes the mistake from the record, and a refusal would
leave the register permanently wrong about a supplier it names. The audit trail carries who
deleted what.

PATCH re-stamps `approvedBy` when the status, the grant date or the expiry CHANGES, compared
against the stored values — so re-sending an unchanged `status` is not a new decision, and
`scope`, `notes` or swapping in a better scan of the same certificate do not re-stamp it, because
they do not change what was decided. The row therefore always names the person behind the state it
is now in. A lapsed qualification is still patchable, deliberately: re-dating it is the one repair
it needs, so a state check that refused an expired row would make the repair the single thing
nobody could do. A body naming no editable field is a 400 rather than a 200 on the unchanged row.

## Part stages

A revision's lifecycle says what state one version of a design is in. A part's STAGE says where
the part itself is in its life, and spans revisions. An administrator defines **tracks**, each an
ordered list of stages; every rule lives in `lib/partStages.ts`, and `routes/partStages.ts` is the
surface. Vocabulary: a *track* is the configuration, a *stage* is where a part is. The words
lifecycle, process, gate and publish already mean other things here and are not used for this.

Models: PartTrack, PartTrackCategory, PartStage, PartStageCheck, PartStageApproval,
PartStageApprover, PartStageMove (history and the waiting request in one table), PartStageTask;
`Part.stageId` and `Part.stageEnteredAt`, null together. This edition has no migrations, so neither
that pairing nor "one PENDING move per part" is a database constraint: both hold because every write
goes through `lib/partStages.ts`, under the lock on the Part row (PS7).

Endpoints:
- GET /part-tracks → PartTrack[] (any user). POST, PUT /part-tracks/:id, DELETE: ADMIN. PUT takes
  the whole definition; stages carrying an `id` are kept, the others are new, missing ones go.
- POST /part-tracks/:id/parts {stageId, partIds?, reason?} → {added, skipped} (ADMIN). Without
  `partIds`: every part in the track's categories that is on no track.
- GET /parts/:id/stage → PartStageView. POST …/start {trackId?}, …/advance {toStageId?, reason?},
  …/return {toStageId, reason}, …/withdraw (WRITE on the part). PUT /parts/:id/stage
  {stageId|null, reason} (ADMIN). All answer with the new PartStageView.
- POST /part-stage-tasks/:id/decision {decision, comment?} (the assigned person).
- GET /parts takes `stageId=<id>|none`; PartSummary carries `stage`.

### PS1 — Opt-in
With no track, or a part on none, every endpoint behaves as it did before. `stageId: null` never
blocks anything.

### PS2 — One stage at a time
Advance goes to the next stage, or to any later one marked `fromAnyStage`. Return goes to an
earlier stage, needs a reason and runs no checks. Returning from a stage that forbids releases to
one that allows them is ADMIN only: otherwise going back is a two-click way round PS6.

### PS3 — Checks run when asked AND when completed
A blocking check must pass at both moments; a non-blocking one is only reported. All checks that
read revision data read ONE revision, the newest that is not OBSOLETE, so a part cannot pass on
rev A's drawing and rev B's BOM. HAS_RELEASED_REVISION alone asks about any revision.
COMPLIANCE_DECLARED needs COMPLIANT, or EXEMPT with an unexpired exemption: a row is not a
declaration.

### PS4 — An approval that has been given stays given
If the last approval lands and a check has since failed, the move stays PENDING with `approvedAt`
set, the requester is told, and advancing again completes it. Refusing the decision would hand the
approver an error that is not theirs to fix.

### PS5 — Approvers are resolved when the move is requested
Named people plus holders of the role, never a VIEWER, and only people who can READ the part: an
ALL step waits for each of them, so each must be able to decide. The requester is left out while
anybody else remains. A step that resolves to nobody, or names somebody who cannot approve, is a
409. Editing the track does not change who a waiting request is waiting for; its checks are always
the stage's current ones (PS3). Only the requester or an ADMIN may withdraw, and so only they may
move the part back while it waits, which withdraws it. **An API key may not decide**, whatever its scope.

### PS6 — `releasesAllowed: false` refuses a release on every path
`assertStagesAllowRelease`, one function, called inside the transaction by all three: the
transition, the cascade and the ECN release. It is also asked when an ECN is approved, flat or by
workflow, because an APPROVED order can neither drop a part nor be rejected. Readiness (RR1) and
the cascade plan report it as STAGE_FORBIDS_RELEASE. A fourth release path must call it too.

### PS7 — Locks
A move locks the Part row (`FOR NO KEY UPDATE`), then its track (`FOR SHARE`); saving a track takes
`FOR UPDATE`. Releases lock every part they touch `FOR SHARE`, on a track or not, in one statement, in
id order. **Anything that updates several parts in one transaction calls `lockPartsInOrder` first**
(the item and catalog imports, bulk adds), or it can deadlock with a release. With no stage that
forbids releases a release locks nothing (PS1). A move or a release that cannot have its lock within
a few seconds answers 409: an import can hold parts for longer than a transaction may wait. A move
never takes the BOM-structure lock, so neither can wait for the other in a cycle. The track lock
matters because `Part.stageId` is ON DELETE SET NULL: without it a part could enter a stage as it
is deleted and silently leave its track.

### PS8 — New parts start by themselves
On the active track claiming their category, on every path that creates a part (form, CAD,
BOM import, catalog, ERP items), and when a category CHANGES: a form or file that repeats the
category a part has must not start it, or undo an administrator taking it off. Parts with a RELEASED or OBSOLETE
revision are left alone: they have a history the first stage would contradict. Sample data is not
started. **A new path that creates parts must call `startOnDefaultTrack`.**

### PS9 — The administrator's way out
ADMIN may set any stage, take a part off, or add parts in bulk. No checks; a reason is required
except in bulk; a waiting move is withdrawn. Bulk adds and automatic starts emit no webhook: a few
thousand deliveries would hold up every later event in the queue, recalls included.

### PS10 — Nothing but a move changes a stage
Recalling or obsoleting a revision does not. The view reports `unmet`, the current stage's own
entry checks that are not met now, whether or not they ever were.

### PS11 — A stage in use cannot be removed
409 for a stage holding parts or awaited by a PENDING move, and for a track holding parts. History
keeps names beside ids, so it outlives both.

### PS12 — Restricted parts
A part the caller cannot read is 404 on every route here, a waiting approval on it included. A
hidden child failing a check is counted and called Restricted, never named. The totals on GET
/part-tracks count only parts the caller can read. Notifications ask who can read the part when they
are sent, not when the move was requested.
