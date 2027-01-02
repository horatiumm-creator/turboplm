export type Lifecycle = 'IN_WORK' | 'IN_REVIEW' | 'RELEASED' | 'OBSOLETE';
export type PartCategory =
  | 'ASSEMBLY'
  | 'MECHANICAL'
  | 'ELECTRICAL'
  | 'PURCHASED'
  | 'RAW_MATERIAL'
  | 'SOFTWARE';
/**
 * `recall` takes a RELEASED revision back to IN_WORK, for a release that should not have
 * happened (rule RM4). It is neither `reject` (a review decision on an IN_REVIEW revision) nor
 * `obsolete` (the end of a life that really happened), and the server refuses it outright once
 * anything outside the revision has taken the release as settled fact — so anything offering it
 * must be ready to show a 409 that names SEVERAL blockers at once, deliberately reported
 * together rather than one request at a time.
 */
export type TransitionAction = 'submit' | 'approve' | 'reject' | 'obsolete' | 'recall';

export interface UserInfo {
  id: number;
  email: string;
  name: string;
  role: string;
  avatarUrl: string | null;
  provider: 'LOCAL' | 'GOOGLE';
  /**
   * Whether this account can be asked for a password at all.
   *
   * The server's own answer, read off the column POST /signatures checks, and the only safe
   * basis for choosing which credential the signing dialog collects. Do not re-derive it from
   * `provider`: that comparison is correct only while GOOGLE is the one federated provider,
   * and the next one added would make the dialog ask for a field the server refuses.
   */
  hasPassword: boolean;
}

export interface UserRef {
  id: number;
  name: string;
}

/**
 * A user ref with a contact address. Wider than `UserRef` and used for the RELEASER alone: a
 * release is read months later by somebody who needs to go and ask why it was made, and with
 * two people called Chen on the instance a bare display name reaches neither of them.
 */
export interface UserContact extends UserRef {
  email: string;
}

export interface RevisionRef {
  id: number;
  revision: string;
  lifecycle: Lifecycle;
}

export interface PartRef {
  id: number;
  partNumber: string;
  name: string;
  category: PartCategory;
  uom: string;
}

/**
 * The target of a part's replacement pointer — what a "use this instead" link needs, and
 * deliberately narrower than `PartRef`: the server sends no category and no uom for a part it
 * is only naming.
 */
export interface PartLink {
  id: number;
  partNumber: string;
  name: string;
}

export interface PartSummary extends PartRef {
  description: string | null;
  createdAt: string;
  createdBy: UserRef;
  latestRevision: RevisionRef | null;
  revisionCount: number;
  /** Where the part is on its track; null when it is not on one. */
  stage: { id: number; name: string } | null;
  /**
   * Where to go instead, once this part number stops being the thing to buy (rule RM3). On the
   * SUMMARY and not only the detail payload, because the screen that most needs it is a list: a
   * search that turns up four obsolete parts is useless unless it also says what replaced each.
   *
   * THREE cases, meaning three different things — this is the distinction to get right:
   *  - a `PartLink`: replaced by that part. Link to it.
   *  - a `RedactedRef`: replaced, BY SOMETHING THIS CALLER CANNOT SEE (rule X4). That is still
   *    the instruction to stop using this part, so render "Restricted" and render no link.
   *    Reading it as "not replaced" is the one reading that is actively wrong, which is why the
   *    server redacts the node rather than nulling the field.
   *  - `null`: not replaced at all.
   * Narrow on `redacted`, never on `id` — `id` is null on the redacted node, so an `id` test
   * collapses the first two cases into the third.
   */
  supersededByPart: PartLink | RedactedRef | null;
  /**
   * Why that part replaces this one, as free text. NOT redacted along with the pointer: the
   * note was written on THIS part by somebody who could already write it, like `description`
   * beside it — so it can be present while `supersededByPart` is a redacted node, and blanking
   * it would hide the one sentence explaining a part the reader can see.
   */
  supersessionNote: string | null;
}

export interface RevisionSummary {
  id: number;
  revision: string;
  lifecycle: Lifecycle;
  changeNote: string | null;
  createdAt: string;
  releasedAt: string | null;
  /**
   * When the release takes effect, where that is not the moment it was released (rule RM2).
   * Null means in force as soon as it was released, which is how every revision behaved before
   * the column existed.
   *
   * A FUTURE date means the revision is final — approved, signed, frozen — and the shop floor
   * keeps building the previous one until that date arrives. So a RELEASED revision carrying a
   * future date here is not necessarily the revision to build, and nothing on screen may
   * conclude that it is: the server resolves which revision is current (`resolveDisplayRevision`),
   * and the rule it applies is asymmetric enough that re-deriving it here would drift.
   */
  effectiveFrom: string | null;
  createdBy: UserRef;
  /**
   * Who performed the release (rule RM1). Null has exactly ONE meaning — the revision was
   * released before the column existed — and never "released through a route that does not
   * record it", because all three release paths write it.
   *
   * Not the author (`createdBy`) and not the approver (the signature records say who approved
   * and what their signature meant). All three may legitimately name different people.
   */
  releasedBy: UserContact | null;
}

export interface PartDetail extends PartSummary {
  revisions: RevisionSummary[];
  unitCost: number | null;
  attributes: PartAttribute[];
}

export interface RevisionDetail {
  id: number;
  partId: number;
  revision: string;
  lifecycle: Lifecycle;
  changeNote: string | null;
  createdAt: string;
  releasedAt: string | null;
  /** The phase-in date (rule RM2) — see `RevisionSummary.effectiveFrom` for what null means. */
  effectiveFrom: string | null;
  createdBy: UserRef;
  /** Who released it (rule RM1) — see `RevisionSummary.releasedBy`. Cleared by a recall. */
  releasedBy: UserContact | null;
  part: PartRef;
  bomLineCount: number;
  hasProcessPlan: boolean;
  /** ECN this revision is the working ("to") revision of, if any. */
  ecn: { id: number; ecnNumber: string; status: EcnStatus } | null;
}

// ---- ECN (engineering change notice) ----

export type EcnStatus = 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'RELEASED' | 'CANCELLED';
export type EcnPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type EcnDisposition = 'USE_AS_IS' | 'REWORK' | 'SCRAP' | 'RETURN_TO_VENDOR';
export type EcnTransitionAction = 'submit' | 'approve' | 'reject' | 'release' | 'cancel';

export interface EcnSummary {
  id: number;
  ecnNumber: string;
  title: string;
  priority: EcnPriority;
  status: EcnStatus;
  effectivityDate: string | null;
  itemCount: number;
  createdAt: string;
  createdBy: UserRef;
}

export interface EcnItemDetail {
  id: number;
  part: PartRef;
  fromRevision: RevisionRef | null;
  toRevision: RevisionRef | null;
  changeDescription: string | null;
  disposition: EcnDisposition;
}

export type EcnReviewDecision = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface EcnReviewDetail {
  id: number;
  reviewer: UserRef;
  decision: EcnReviewDecision;
  comment: string | null;
  decidedAt: string | null;
}

export interface EcnDetail extends EcnSummary {
  description: string | null;
  reason: string | null;
  /**
   * Unit-based cut-in (rule U6): free text such as "S/N 0042", not a foreign key — the
   * serial is routinely named before the unit exists. Mutually exclusive with
   * `effectivityDate`.
   */
  effectiveFromSerial: string | null;
  approvedBy: UserRef | null;
  approvedAt: string | null;
  releasedAt: string | null;
  items: EcnItemDetail[];
  reviews: EcnReviewDetail[];
}

/*
 * The change brief (rules CB1–CB4) — what a change reaches, as opposed to which lines call a
 * part out. Every figure is retrieved from this instance's own data, which is what makes the AI
 * narrative over it (rule AI1) defensible: the model explains this, it does not supply it.
 */
export interface BriefPartRef {
  id: number;
  partNumber: string;
  name: string;
}

export interface ChangeBriefItem {
  part: BriefPartRef;
  fromRevision: string | null;
  toRevision: string | null;
  /** Top-level assemblies the part reaches — what a customer actually receives. */
  products: (BriefPartRef & { level: number; path: string[] })[];
  /** Reached but not readable by this caller. Counted so the total stays honest (X4). */
  redactedProducts: number;
  /**
   * Released or in-review assembly revisions whose BOM uses this part — structure already
   * committed to something, as against a draft still being edited, so this is the rework the
   * change creates. This build keeps no per-line revision pin (rule CB2), so there is no
   * "assemblies holding the old revision" figure and the brief must not imply one.
   */
  releasedAssemblies: { part: BriefPartRef; revision: string; lifecycle: Lifecycle }[];
  builtUnits: { identifier: string; status: BuildStatus }[];
  /** Counted with its own query, never from the capped list above (rule CB3). */
  shippedCount: number;
  requirements: { id: number; reqNumber: string; title: string }[];
  openNcrs: { id: number; ncrNumber: string; title: string }[];
  truncated: boolean;
}

export interface ChangeBrief {
  ecn: { id: number; ecnNumber: string; title: string; status: string; priority: string };
  items: ChangeBriefItem[];
  totals: {
    affectedParts: number;
    products: number;
    redactedProducts: number;
    releasedAssemblies: number;
    builtUnits: number;
    shippedUnits: number;
    requirements: number;
    openNcrs: number;
  };
  notes: string[];
}

/** What the deployment can actually do. Answers without a key, so the UI can hide the rest. */
export type AiProvider = 'ANTHROPIC' | 'OPENAI';

/**
 * Answered PER CALLER, not per instance: two people on one instance get different answers now
 * that a key can be their own. `configured` means "this caller can use the AI features", which
 * is true if either they have a key or the operator set one.
 */
export interface AiCapabilities {
  configured: boolean;
  /** Whose key would pay, or null when nobody's would. */
  source: 'user' | 'deployment' | null;
  /** The caller's own key, described well enough to recognise and never to use. */
  ownKey: { provider: AiProvider; hint: string | null; setAt: string | null } | null;
  /** Whether the deployment can take custody of a key at all (it needs an encryption key). */
  canStoreKeys: boolean;
  model: string | null;
  features: { changeNarrative: boolean; draftChangeOrder: boolean; suggestReviewers: boolean };
}

/**
 * The answer to saving a key. `verified` is three-valued on purpose: the provider accepted it,
 * the provider rejected it, or nobody could tell — and the key is stored in all three cases.
 * An outage is evidence about the network, not about the key.
 */
export interface AiKeyStored {
  stored: true;
  provider: AiProvider;
  hint: string;
  verified: boolean | null;
  reason: string | null;
}

/** Whose provider account this call was billed to. */
export type AiPaidBy = 'user' | 'deployment';

export interface AiNarrative {
  narrative: string;
  model: string;
  paidBy: AiPaidBy;
  /** The brief was cut to fit, so the narrative did not see all of it. */
  inputTruncated: boolean;
  brief: ChangeBrief;
  advisory: true;
}

export interface AiDraftChangeOrder {
  draft: {
    title: string;
    description: string;
    /** Only part numbers that exist and the caller may read — the rest were discarded. */
    partNumbers: string[];
    priority: EcnPriority;
    uncertain: string[];
  };
  /** Part numbers the model named that do not exist. Shown, not hidden (rule AI1). */
  discardedPartNumbers: string[];
  candidatesConsidered: number;
  model: string;
  paidBy: AiPaidBy;
  advisory: true;
}

export interface AiReviewerSuggestions {
  suggestions: { userId: number; name: string; why: string }[];
  reasoning: string;
  /** The counts it reasoned from, so a reader can disagree on the facts. */
  evidence: {
    userId: number;
    name: string;
    role: Role;
    partsCreated: number;
    revisionsCreated: number;
  }[];
  model: string | null;
  /** Null when no model ran at all, which is the no-candidates answer. */
  paidBy: AiPaidBy | null;
  advisory: true;
}

export interface EcnImpactEntry {
  part: PartRef;
  toRevision: RevisionRef | null;
  usedIn: WhereUsedEntry[];
}

export type Role = 'ADMIN' | 'ENGINEER' | 'VIEWER';

export interface UserSummary {
  id: number;
  name: string;
  email: string;
  role: Role;
  provider: 'LOCAL' | 'GOOGLE';
  createdAt: string;
}

// ---- BOM compare ----

export type BomCompareStatus = 'ADDED' | 'REMOVED' | 'CHANGED' | 'UNCHANGED';

export interface BomCompareSide {
  findNumber: number;
  quantity: number;
  uom: string;
  refDesignators: string | null;
  notes: string | null;
  revision: RevisionRef | null;
  /** Set instead of `revision` when comparing baselines (label snapshot only). */
  revisionLabel?: string | null;
}

export interface BomCompareNode {
  part: PartRef;
  status: BomCompareStatus;
  changedFields: string[];
  left: BomCompareSide | null;
  right: BomCompareSide | null;
  cycle: boolean;
  children: BomCompareNode[];
}

export interface BomCompareEnd {
  revision: RevisionRef;
  part: PartRef;
}

export interface BomCompareResult {
  left: BomCompareEnd;
  right: BomCompareEnd;
  summary: { added: number; removed: number; changed: number; unchanged: number };
  nodes: BomCompareNode[];
}

// ---- Documents ----

export type DocumentCategory =
  | 'DRAWING'
  | 'SPECIFICATION'
  | 'DATASHEET'
  | 'CAD_MODEL'
  | 'IMAGE'
  | 'OTHER';

export type ConversionStatus = 'SKIPPED' | 'PENDING' | 'DONE' | 'FAILED';

export interface DocumentVersionDetail {
  id: number;
  version: number;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  note: string | null;
  uploadedBy: UserRef;
  createdAt: string;
  /** Server-side CAD derivative (STEP/IGES/BREP → glTF) for fast web viewing. */
  conversionStatus: ConversionStatus;
  conversionError: string | null;
  hasGlb: boolean;
  triangleCount: number | null;
  boundingBox: { min: number[]; max: number[]; size: number[] } | null;
}

export interface DocumentSummary {
  id: number;
  docNumber: string;
  title: string;
  category: DocumentCategory;
  description: string | null;
  createdBy: UserRef;
  createdAt: string;
  versionCount: number;
  latestVersion: DocumentVersionDetail | null;
  /**
   * Vault lock (rule D1). Present on the SUMMARY, not just the detail, because rule D3's
   * vault-wide lock column is rendered from the list endpoint — deriving it per row would
   * mean one detail call each.
   */
  lock: DocumentLock | null;
}

export interface DocumentLinkDetail {
  id: number;
  target: { type: 'PART' | 'REVISION' | 'ECN'; id: number; label: string };
}

/**
 * A check-out (rules D1–D2). The lock lives on the **document**, not a version: it reserves
 * the right to produce the next version.
 */
export interface DocumentLock {
  user: UserRef;
  lockedAt: string;
  expiresAt: string | null;
  note: string | null;
  /** The caller holds it. */
  isMine: boolean;
  /** Past expiresAt: anyone may take it. */
  expired: boolean;
}

export interface DocumentDetail extends DocumentSummary {
  /** Newest first. */
  versions: DocumentVersionDetail[];
  links: DocumentLinkDetail[];
  /** null when the document is free; the vault state, so the UI needs no second call. */
  lock: DocumentLock | null;
}

/** A document as listed on a part / revision / ECN. */
export interface EntityDocument {
  linkId: number;
  document: DocumentSummary;
}

// ---- ECR (engineering change requests) ----

export type EcrStatus = 'OPEN' | 'ACCEPTED' | 'REJECTED';

export interface EcrSummary {
  id: number;
  ecrNumber: string;
  title: string;
  priority: EcnPriority;
  status: EcrStatus;
  part: { id: number; partNumber: string; name: string } | null;
  ecn: { id: number; ecnNumber: string } | null;
  createdBy: UserRef;
  createdAt: string;
}

export interface EcrDetail extends EcrSummary {
  description: string | null;
  resolution: string | null;
  resolvedBy: UserRef | null;
  resolvedAt: string | null;
}

// ---- AML (manufacturer parts) ----

export type AmlStatus = 'PREFERRED' | 'APPROVED' | 'ALTERNATE' | 'OBSOLETE';

export interface ManufacturerSummary {
  id: number;
  name: string;
  website: string | null;
}

export interface ManufacturerPartDetail {
  id: number;
  manufacturer: ManufacturerSummary;
  mpn: string;
  status: AmlStatus;
  description: string | null;
}

// ---- Custom attributes ----

export type AttributeType = 'TEXT' | 'NUMBER' | 'DATE' | 'BOOLEAN' | 'LIST';

export interface AttributeDef {
  id: number;
  category: PartCategory;
  name: string;
  label: string;
  type: AttributeType;
  /** Choices for LIST attributes; empty otherwise. */
  options: string[];
  required: boolean;
  sortOrder: number;
}

export interface PartAttribute {
  def: AttributeDef;
  value: string | null;
}

// ---- Baselines ----

export interface BaselineSummary {
  id: number;
  name: string;
  description: string | null;
  part: PartRef;
  revision: RevisionRef;
  lineCount: number;
  createdBy: UserRef;
  createdAt: string;
}

export interface BaselineLineNode {
  part: PartRef;
  revisionLabel: string;
  findNumber: number;
  quantity: number;
  uom: string;
  refDesignators: string | null;
  children: BaselineLineNode[];
}

export interface BaselineDetail extends BaselineSummary {
  nodes: BaselineLineNode[];
}

export interface BaselineCompareResult {
  left: BaselineSummary;
  right: BaselineSummary;
  summary: { added: number; removed: number; changed: number; unchanged: number };
  nodes: BomCompareNode[];
}

// ---- Cost roll-up ----

export interface CostRollupNode {
  part: PartRef;
  quantity: number;
  unitCost: number | null;
  /** unitCost when set, else the sum of children's extended costs (null if unknowable). */
  effectiveUnitCost: number | null;
  extendedCost: number | null;
  missing: boolean;
  children: CostRollupNode[];
}

export interface CostRollup {
  revision: RevisionRef;
  part: PartRef;
  totalCost: number | null;
  /** Part numbers with unknown cost anywhere in the structure. */
  missingCosts: string[];
  nodes: CostRollupNode[];
}

// ---- Audit trail ----

export interface AuditEntry {
  id: number;
  user: UserRef | null;
  method: string;
  path: string;
  entityType: string | null;
  entityId: number | null;
  summary: string;
  details: unknown;
  createdAt: string;
}

export interface BomLineAlternateDetail {
  id: number;
  part: PartRef;
  note: string | null;
}

export interface BomLineDetail {
  id: number;
  findNumber: number;
  quantity: number;
  uom: string;
  /**
   * False when the position exists and nothing is installed in it.
   *
   * The structure views carry it; cost, material requirements, the substance roll-up and the
   * STEP assembly all leave such positions out. A BOM is the one place that shows the empty
   * position at all, so the table must say so rather than render an ordinary row.
   */
  fitted: boolean;
  refDesignators: string | null;
  notes: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  alternates: BomLineAlternateDetail[];
  childPart: PartRef;
  resolvedRevision: RevisionRef | null;
}

export interface BomTreeNode {
  line: {
    id: number;
    findNumber: number;
    quantity: number;
    uom: string;
    /** False when the position exists and nothing is installed in it. */
    fitted: boolean;
    refDesignators: string | null;
    notes: string | null;
    effectiveFrom: string | null;
    effectiveTo: string | null;
    alternates: BomLineAlternateDetail[];
  };
  part: PartRef;
  revision: RevisionRef | null;
  unreleased: boolean;
  cycle: boolean;
  /**
   * Whether the caller may change the lines of THIS node's own BOM — rule S6.
   *
   * It is about the node's assembly, NOT about the line that put the node here, and the
   * off-by-one-level that invites is the whole reason this comment is long. A row's own line
   * lives on the assembly ABOVE it, so a row asks its PARENT whether it may be edited; the
   * first level asks the revision being viewed. `BomTab` does this once, in `toRows`, and
   * every row carries the answer as `lineEditable` — read that, never this, to decide whether
   * to offer Edit on a row.
   *
   * True requires both halves: the node's resolved revision is In Work AND the caller holds
   * write access to the part. The second half is invisible everywhere else in this payload,
   * which is why the server answers it rather than letting the lifecycle tag stand in for it.
   */
  bomEditable: boolean;
  children: BomTreeNode[];
}

/**
 * One row of the summarized BOM — a distinct part and how many the product needs in total.
 *
 * `RedactedPartRef` is declared further down this file (rule X4's shared stand-in) and is
 * reachable here because this is one module; the union is spelled out rather than reusing
 * `MaybePartRef` because that alias drops `category` and `uom`, which this table shows.
 */
export interface SummarizedBomRow {
  part: PartRef | RedactedPartRef;
  /** The part's stock unit, or null where the part itself is redacted. */
  stockUom: string | null;
  /**
   * How many the structure needs per finished assembly, or NULL where the line unit and the
   * stock unit cannot be reconciled.
   *
   * Render null as blank, never as 0. This list is something a buyer orders against, and a
   * zero reads as "order none" rather than "we could not work it out".
   */
  quantityPerAssembly: number | null;
  /** `quantityPerAssembly` times the build quantity, null for the same reason. */
  totalQuantity: number | null;
  /** How many times the part appears in the exploded structure, counted per path. */
  occurrences: number;
  /** Shallowest level it appears at; 1 is a direct child of the top assembly. */
  firstLevel: number;
  /** Part numbers of the assemblies it sits under; `Restricted` where one is hidden. */
  parents: string[];
  /** Set when the quantity is null, naming the two units that could not be reconciled. */
  unreconciled: { lineUom: string; partUom: string } | null;
}

export interface SummarizedBom {
  revision: RevisionRef;
  part: { id: number; partNumber: string };
  buildQuantity: number;
  rows: SummarizedBomRow[];
  notes: string[];
}

export interface WhereUsedEntry {
  line: { id: number; findNumber: number; quantity: number; uom: string };
  parentRevision: RevisionRef;
  parentPart: { id: number; partNumber: string; name: string };
}

export interface OperationMaterialDetail {
  id: number;
  quantity: number;
  uom: string;
  notes: string | null;
  /** Expected process loss as a fraction: 0.02 = 2 %. */
  scrapFactor: number;
  /** Adhesive, solder, thread-lock — legitimately absent from the eBOM. */
  consumable: boolean;
  part: PartRef;
}

export interface OperationDetail {
  id: number;
  seq: number;
  name: string;
  workCenter: string | null;
  description: string | null;
  setupMinutes: number;
  runMinutes: number;
  materials: OperationMaterialDetail[];
}

export interface ProcessPlanDetail {
  id: number;
  name: string;
  description: string | null;
  operations: OperationDetail[];
}

// ---- CAD assembly → eBOM (rules C1–C3) ----

export interface CadAssemblyNode {
  name: string;
  instances: number;
  match: { part: PartRef; by: 'PART_NUMBER' | 'NAME' } | null;
  children: CadAssemblyNode[];
}

export interface CadAssembly {
  status: 'DONE' | 'SKIPPED' | 'FAILED';
  /** Why it was skipped or how it failed; null when DONE. */
  reason: string | null;
  root: CadAssemblyNode | null;
  nodeCount: number;
  maxDepth: number;
  /** When the snapshot was taken; null when there is no snapshot at all. */
  extractedAt: string | null;
  rootName: string | null;
}

export type CadBomChange = 'ADD' | 'REMOVE' | 'QTY_CHANGE' | 'UNCHANGED' | 'UNMATCHED';

// ---- BOM import (spreadsheet) ----

export type BomImportField =
  | 'level'
  | 'parentPartNumber'
  | 'childPartNumber'
  | 'quantity'
  | 'uom'
  | 'findNumber'
  | 'refDesignators'
  | 'notes'
  | 'name'
  | 'description'
  | 'category';

export type BomImportFieldMap = Partial<Record<BomImportField, string>>;

export interface BomImportProblem {
  line: number | null;
  message: string;
}

/**
 * Which design tool wrote the BOM file.
 *
 * Chosen by the user, never detected: the profiles let a file be read as one flat level under
 * the target, which is right for a schematic export and a guess for anything else.
 */
export type BomImportProfile = 'GENERIC' | 'KICAD' | 'ALTIUM';

export interface BomImportPreviewLine {
  line: number;
  parentPartNumber: string;
  childPartNumber: string;
  quantity: number;
  uom: string | null;
  findNumber: number | null;
  /** False when the file marked this position as not populated. */
  fitted: boolean;
  refDesignators: string | null;
  notes: string | null;
  /** False for a part that does not exist yet and would be created. */
  childExists: boolean;
}

export interface BomImportMissingPart {
  partNumber: string;
  name: string;
  description: string | null;
  category: PartCategory | null;
  uom: string | null;
  line: number | null;
}

/**
 * The same body for a dry run and for an applied import — `applied` is the only difference,
 * so the preview the user approved is the preview they are told about afterwards.
 */
/** A line a REPLACE would delete. `inFile` means the file lists it again, so it is rebuilt. */
export interface BomImportRemovedLine {
  partNumber: string;
  quantity: number;
  inFile: boolean;
}

export interface BomImportResult {
  ok: boolean;
  /** Empty in ADD mode. Never undefined, so the client renders one shape. */
  removing: BomImportRemovedLine[];
  shape?: 'INDENTED' | 'PARENT_CHILD' | 'FLAT';
  levelConvention?: 'PLAIN' | 'OUTLINE';
  /** Which tool the user said wrote the file. Echoed back so the preview can say it. */
  profile?: BomImportProfile;
  /**
   * Not-populated positions the import LEAVES OUT — now only those naming no part at all, such
   * as a DNP test point or fiducial, which have nothing to attach an empty position to. Shown
   * rather than dropped quietly, because this count is data the import is throwing away.
   */
  notFittedSkipped?: number;
  /**
   * Not-populated positions the import KEEPS, as lines marked not fitted.
   *
   * A KiCad `DNP` cell or an Altium `Not Fitted` on a row that names a part. These used to be
   * dropped with the rest; `BomLine.fitted` now records that the position exists and is empty,
   * so the designators survive the import and nothing is costed or purchased against them.
   */
  notFittedImported?: number;
  columns: string[];
  detectedFieldMap: BomImportFieldMap;
  fieldMap: BomImportFieldMap;
  rowCount: number;
  rootLine?: number | null;
  mode?: 'ADD' | 'REPLACE';
  problems: BomImportProblem[];
  missingParts: BomImportMissingPart[];
  lines: BomImportPreviewLine[];
  applied?: { partsCreated: number; linesCreated: number };
}

export interface CadBomProposalLine {
  change: CadBomChange;
  cadName: string | null;
  part: PartRef | null;
  cadQuantity: number | null;
  bomQuantity: number | null;
  bomLineId: number | null;
  matchedBy: 'PART_NUMBER' | 'NAME' | null;
}

export interface CadBomCounts {
  add: number;
  remove: number;
  qtyChange: number;
  unchanged: number;
  unmatched: number;
}

/** One imported level: the top assembly, plus one per sub-assembly when recursive. */
export interface CadBomLevel {
  assemblyName: string;
  /** The part whose eBOM this level writes; null for the revision's own part. */
  part: PartRef | null;
  revision: RevisionRef;
  lines: CadBomProposalLine[];
  counts: CadBomCounts;
}

export interface CadBomProposal {
  documentVersion: { id: number; version: number; fileName: string };
  revision: RevisionRef;
  assemblyName: string;
  applied: boolean;
  removedMissing: boolean;
  recursive: boolean;
  /** CAD nodes below the imported level — they belong to the child parts' own BOMs. */
  deeperNodeCount: number;
  /** The top level, kept at the root so a one-level import reads as it always did. */
  lines: CadBomProposalLine[];
  counts: CadBomCounts;
  levels: CadBomLevel[];
  /** Sub-assemblies the recursion could not write, with why — never fatal. */
  skippedAssemblies: { cadName: string; part: PartRef | null; reason: string }[];
  totals: CadBomCounts;
}

// ---- cBOM ↔ eBOM reconciliation (rule C2a) ----

export type CbomReconStatus =
  | 'MATCH'
  | 'QTY_MISMATCH'
  | 'MISSING_IN_EBOM'
  | 'EXTRA_IN_EBOM'
  | 'UNMATCHED';

export interface CbomReconciliationRow {
  part: PartRef | null;
  cadName: string | null;
  status: CbomReconStatus;
  cadQuantity: number | null;
  ebomQuantity: number | null;
}

export interface CbomReconciliation {
  revision: RevisionRef;
  documentVersion: { id: number; version: number; fileName: string };
  assemblyStatus: 'DONE' | 'SKIPPED' | 'FAILED';
  assemblyReason: string | null;
  assemblyName: string | null;
  extractedAt: string | null;
  rows: CbomReconciliationRow[];
  counts: {
    match: number;
    qtyMismatch: number;
    missingInEbom: number;
    extraInEbom: number;
    unmatched: number;
  };
}

// ---- cBOM version diff (rule C2b) ----

export type CadDiffChange = 'ADDED' | 'REMOVED' | 'QTY_CHANGED' | 'UNCHANGED';

export interface CadStructureDiffRow {
  /** Occurrence path relative to the assembly root, e.g. `BATTERY-PACK/CELL-18650`. */
  path: string;
  name: string;
  change: CadDiffChange;
  fromQuantity: number | null;
  toQuantity: number | null;
}

export interface CadStructureDiff {
  from: { id: number; version: number; fileName: string; docNumber: string; rootName: string | null };
  to: { id: number; version: number; fileName: string; docNumber: string; rootName: string | null };
  sameDocument: boolean;
  rootRenamed: boolean;
  rows: CadStructureDiffRow[];
  counts: { added: number; removed: number; qtyChanged: number; unchanged: number };
}

// ---- eBOM ↔ mBOM reconciliation (rule C5) ----

export type ReconStatus =
  | 'MATCH'
  | 'QTY_MISMATCH'
  | 'MISSING_IN_MBOM'
  | 'EXTRA_IN_MBOM'
  | 'CONSUMABLE_ONLY';

export interface BomReconciliationRow {
  part: PartRef;
  status: ReconStatus;
  ebomQuantity: number | null;
  /** Σ quantity — the figure the status compares against the eBOM. */
  mbomNominalQuantity: number | null;
  /** Σ quantity × (1 + scrap) — what the floor actually draws. */
  mbomQuantity: number | null;
  consumedBy: {
    operationId: number;
    seq: number;
    name: string;
    quantity: number;
    scrapFactor: number;
    consumable: boolean;
  }[];
  consumable: boolean;
}

export interface BomReconciliation {
  revision: RevisionRef;
  hasPlan: boolean;
  rows: BomReconciliationRow[];
  counts: {
    match: number;
    qtyMismatch: number;
    missingInMbom: number;
    extraInMbom: number;
    consumableOnly: number;
  };
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface DashboardStats {
  parts: number;
  plans: number;
  users: number;
  /** ECNs in DRAFT, IN_REVIEW or APPROVED. */
  openEcns: number;
  revisionsByLifecycle: Record<Lifecycle, number>;
  /**
   * The newest parts, as whole summaries — and that depends on something worth knowing.
   *
   * `/stats` assembles its own part rows (`backend/src/routes/stats.ts` has a `toPartSummary` of
   * its own, beside the one in `routes/parts.ts`), so there are TWO serialisers for this DTO
   * and both of them have to emit the supersession pointer. The full type here is what holds
   * them to it: an `undefined` `supersededByPart` narrows on `redacted` exactly as `null` does,
   * i.e. as "not replaced", which `PartSummary` documents as the one reading that is actively
   * wrong — a part whose number has stopped being the thing to buy would read as current here
   * instead of pointing at its replacement. Add a field to `PartSummary` and add it in BOTH
   * places.
   */
  recentParts: PartSummary[];
  /** 5 newest ECNs, any status. */
  recentEcns: EcnSummary[];
  myInWork: {
    id: number;
    revision: string;
    lifecycle: Lifecycle;
    createdAt: string;
    part: { id: number; partNumber: string; name: string };
  }[];
}

export interface AuthProviders {
  google: boolean;
}

// ---- notifications ----

export interface NotificationItem {
  id: number;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationList {
  items: NotificationItem[];
  total: number;
  unread: number;
  page: number;
  pageSize: number;
}

// ---- requirements & traceability ----

export type RequirementType =
  | 'FUNCTIONAL'
  | 'PERFORMANCE'
  | 'SAFETY'
  | 'REGULATORY'
  | 'INTERFACE';
export type RequirementStatus = 'DRAFT' | 'APPROVED' | 'OBSOLETE';

export interface RequirementSummary {
  id: number;
  reqNumber: string;
  title: string;
  type: RequirementType;
  priority: EcnPriority;
  status: RequirementStatus;
  parentId: number | null;
  linkedParts: number;
  linkedDocuments: number;
  childCount: number;
  createdAt: string;
  createdBy: UserRef;
}

export interface RequirementLinkDetail {
  id: number;
  part: PartRef | null;
  document: { id: number; docNumber: string; title: string } | null;
}

export interface RequirementDetail extends RequirementSummary {
  statement: string;
  rationale: string | null;
  acceptance: string | null;
  parent: { id: number; reqNumber: string; title: string } | null;
  children: RequirementSummary[];
  links: RequirementLinkDetail[];
}

export interface RequirementMatrixRow {
  requirement: RequirementSummary;
  parts: PartRef[];
  documents: number;
}

export interface RequirementMatrix {
  totals: { total: number; approved: number; covered: number; uncovered: number };
  rows: RequirementMatrixRow[];
}

/**
 * The outcome of a ReqIF import.
 *
 * `unknownAttributesDropped` is the one that matters and the one a caller is most likely to drop on
 * the floor. A ReqIF file from DOORS or Polarion carries whatever attributes that tool's
 * template defined — verification method, allocation, obligation, a dozen customer-specific
 * columns — and this data model has a home for only a few of them. The rest cannot be stored,
 * so they are counted and discarded. Showing `created` and `updated` while quietly swallowing
 * that count would tell someone their requirements imported cleanly when a third of each one's
 * content did not arrive, which they would discover much later and much more expensively.
 * Every caller must surface it.
 */
export interface ReqifImportResult {
  created: number;
  updated: number;
  /** Requirements in the file that the server chose not to write. */
  skipped: number;
  unknownAttributesDropped: number;
  /**
   * Links in the file that pointed at parts or documents and could not be applied.
   *
   * Surfaced for the same reason as the attribute count, and it is the easier one to forget
   * because the requirements themselves all arrived: a file whose every link was dropped would
   * otherwise report total success. A silent drop is discovered weeks later, by which time
   * nobody connects it to the import.
   */
  linksIgnored: number;
}

// ---- workflow engine ----

export type WorkflowRule = 'ANY' | 'ALL';
export type WorkflowStatus = 'RUNNING' | 'COMPLETED' | 'REJECTED' | 'CANCELLED';
export type TaskDecision = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SKIPPED';

export interface WorkflowStepDefDetail {
  id: number;
  seq: number;
  name: string;
  rule: WorkflowRule;
  role: string | null;
  assignees: UserRef[];
}

export interface WorkflowTemplateDetail {
  id: number;
  name: string;
  description: string | null;
  active: boolean;
  instanceCount: number;
  steps: WorkflowStepDefDetail[];
}

export interface WorkflowTaskDetail {
  id: number;
  seq: number;
  stepName: string;
  rule: WorkflowRule;
  user: UserRef;
  decision: TaskDecision;
  comment: string | null;
  decidedAt: string | null;
}

export interface EcnWorkflowDetail {
  id: number;
  templateName: string;
  status: WorkflowStatus;
  currentSeq: number;
  createdAt: string;
  completedAt: string | null;
  tasks: WorkflowTaskDetail[];
}

// ---- email ----

export interface EmailStatus {
  configured: boolean;
  host: string | null;
  from: string | null;
}

// ---- integration: API keys & webhooks ----

export interface ApiKeySummary {
  id: number;
  name: string;
  prefix: string;
  scopes: 'read' | 'write';
  createdBy: UserRef;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

/** Returned once, on creation only — the full key is never retrievable again. */
export interface ApiKeyCreated extends ApiKeySummary {
  key: string;
}

export type WebhookDeliveryStatus = 'PENDING' | 'SUCCESS' | 'FAILED';

export interface WebhookDeliveryItem {
  id: number;
  event: string;
  status: WebhookDeliveryStatus;
  attempts: number;
  responseCode: number | null;
  error: string | null;
  createdAt: string;
  deliveredAt: string | null;
}

export interface WebhookSummary {
  id: number;
  name: string;
  url: string;
  events: string[];
  active: boolean;
  createdBy: UserRef;
  createdAt: string;
  recentDeliveries: WebhookDeliveryItem[];
}

/** Returned once, on creation only. */
export interface WebhookCreated extends WebhookSummary {
  secret: string;
}

// ---- ERP exchange ----

export interface ImportIssue {
  row: number;
  message: string;
}

export interface ImportResult {
  dryRun: boolean;
  parsed: number;
  created: number;
  updated: number;
  skipped: number;
  issues: ImportIssue[];
}

// ---- variants & configuration ----

export interface OptionValueDetail {
  id: number;
  code: string;
  name: string;
  isDefault: boolean;
  /** BOM lines conditioned on this value, within the resolved revision. */
  lineCount: number;
}

export interface OptionGroupDetail {
  id: number;
  code: string;
  name: string;
  description: string | null;
  required: boolean;
  multiSelect: boolean;
  values: OptionValueDetail[];
}

export interface VariantBomLine {
  lineId: number;
  findNumber: number;
  part: PartRef;
  revision: RevisionRef | null;
  quantity: number;
  uom: string;
  /** Option value codes that caused this line to be included; empty = always. */
  conditions: string[];
}

export interface VariantResolution {
  part: PartRef;
  revision: RevisionRef;
  selections: { groupCode: string; valueCodes: string[] }[];
  included: VariantBomLine[];
  excluded: VariantBomLine[];
  unconditionalCount: number;
}

// ---- analytics ----

export interface AnalyticsKpis {
  changeCycle: {
    releasedLast90: number;
    avgDraftToReleaseDays: number | null;
    avgReviewDays: number | null;
    openByStatus: Record<EcnStatus, number>;
  };
  bomHealth: {
    partsTotal: number;
    partsNeverReleased: number;
    partsMissingCost: number;
    revisionsInWork: number;
    releasedWithUnreleasedChildren: number;
  };
  requirements: { total: number; covered: number; approved: number };
  throughput: { month: string; created: number; released: number }[];
  topCostDrivers: { part: PartRef; rolledCost: number }[];
}

// ---- quality: nonconformance & CAPA ----

export type NcrStatus = 'OPEN' | 'CONTAINED' | 'CLOSED';
export type NcrSeverity = 'MINOR' | 'MAJOR' | 'CRITICAL';
export type CapaStatus = 'OPEN' | 'IN_PROGRESS' | 'VERIFIED' | 'CLOSED';

export interface NcrSummary {
  id: number;
  ncrNumber: string;
  title: string;
  severity: NcrSeverity;
  status: NcrStatus;
  disposition: EcnDisposition | null;
  part: PartRef | null;
  createdBy: UserRef;
  createdAt: string;
  capa: { id: number; capaNumber: string } | null;
}

export interface NcrDetail extends NcrSummary {
  description: string;
  quantityAffected: number | null;
  lotOrSerial: string | null;
  /**
   * The tracked unit this NCR is against (rule U7). `lotOrSerial` stays populated and
   * untouched for records that predate a tracked unit — the two are independent.
   */
  buildUnit: BuildUnitRef | null;
  partRevision: RevisionRef | null;
  ecn: { id: number; ecnNumber: string; status: EcnStatus } | null;
  closedBy: UserRef | null;
  closedAt: string | null;
}

export interface CapaSummary {
  id: number;
  capaNumber: string;
  title: string;
  status: CapaStatus;
  owner: UserRef;
  dueDate: string | null;
  ncrCount: number;
  createdAt: string;
}

export interface CapaDetail extends CapaSummary {
  problem: string;
  rootCause: string | null;
  containment: string | null;
  correctiveAction: string | null;
  preventiveAction: string | null;
  verifiedAt: string | null;
  closedAt: string | null;
  createdBy: UserRef;
  nonconformances: NcrSummary[];
}

// ---- phase-gate projects ----

export type ProjectStatus = 'PLANNING' | 'ACTIVE' | 'ON_HOLD' | 'COMPLETED' | 'CANCELLED';
export type GateStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'PASSED' | 'BLOCKED';
export type DeliverableStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETE' | 'WAIVED';

export interface DeliverableDetail {
  id: number;
  name: string;
  status: DeliverableStatus;
  required: boolean;
  owner: UserRef | null;
  dueDate: string | null;
  notes: string | null;
  part: PartRef | null;
  document: { id: number; docNumber: string; title: string } | null;
  requirement: { id: number; reqNumber: string; title: string } | null;
  ecn: { id: number; ecnNumber: string; status: EcnStatus } | null;
}

export interface PhaseDetail {
  id: number;
  seq: number;
  name: string;
  gateCriteria: string | null;
  status: GateStatus;
  targetDate: string | null;
  passedAt: string | null;
  passedBy: UserRef | null;
  deliverables: DeliverableDetail[];
  /** Required deliverables that are neither COMPLETE nor WAIVED. */
  blockingCount: number;
}

export interface ProjectSummary {
  id: number;
  code: string;
  name: string;
  status: ProjectStatus;
  owner: UserRef;
  startDate: string | null;
  targetDate: string | null;
  phaseCount: number;
  passedPhases: number;
  currentPhase: { id: number; seq: number; name: string; status: GateStatus } | null;
  createdAt: string;
}

export interface ProjectDetail extends ProjectSummary {
  description: string | null;
  createdBy: UserRef;
  phases: PhaseDetail[];
}

// ---- supplier RFQ ----

export type RfqStatus = 'DRAFT' | 'SENT' | 'CLOSED' | 'AWARDED' | 'CANCELLED';

export interface SupplierSummary {
  id: number;
  code: string;
  name: string;
  contactName: string | null;
  contactEmail: string | null;
  notes: string | null;
  active: boolean;
  quoteCount: number;
}

export interface RfqQuoteDetail {
  id: number;
  supplier: { id: number; code: string; name: string };
  unitPrice: number;
  currency: string;
  leadTimeDays: number | null;
  moq: number | null;
  notes: string | null;
  extendedPrice: number;
  /** True when this is the lowest unit price quoted on its line. */
  isLowest: boolean;
  createdAt: string;
}

export interface RfqLineDetail {
  id: number;
  part: PartRef;
  quantity: number;
  targetPrice: number | null;
  notes: string | null;
  awardedSupplier: { id: number; code: string; name: string } | null;
  awardedAt: string | null;
  quotes: RfqQuoteDetail[];
}

export interface RfqSummary {
  id: number;
  rfqNumber: string;
  title: string;
  status: RfqStatus;
  dueDate: string | null;
  lineCount: number;
  quoteCount: number;
  createdBy: UserRef;
  createdAt: string;
}

export interface RfqDetail extends RfqSummary {
  description: string | null;
  sentAt: string | null;
  closedAt: string | null;
  lines: RfqLineDetail[];
}

// ---- global search ----

export interface SearchHit {
  id: number;
  label: string;
  sublabel: string | null;
  route: string;
}

export interface SearchResults {
  parts: SearchHit[];
  documents: SearchHit[];
  ecns: SearchHit[];
  ecrs: SearchHit[];
  manufacturers: SearchHit[];
  requirements: SearchHit[];
}

// ---- my work ----

export interface MyWorkReviewEntry {
  reviewId: number;
  ecn: { id: number; ecnNumber: string; title: string; status: EcnStatus };
  decision: EcnReviewDecision;
  createdAt: string;
}

/** A part waiting for this reader to approve its move to another stage. */
export interface StageApprovalEntry {
  taskId: number;
  stepName: string;
  part: { id: number; partNumber: string; name: string };
  fromStage: string | null;
  toStage: string | null;
  requestedBy: UserRef;
  createdAt: string;
}

export interface MyWork {
  pendingStageApprovals: StageApprovalEntry[];
  pendingReviews: MyWorkReviewEntry[];
  pendingTasks: {
    taskId: number;
    stepName: string;
    ecn: { id: number; ecnNumber: string; title: string };
    createdAt: string;
  }[];
  inWorkRevisions: {
    id: number;
    revision: string;
    createdAt: string;
    ecn: { id: number; ecnNumber: string } | null;
    part: { id: number; partNumber: string; name: string };
  }[];
  openEcrs: EcrSummary[];
  activeEcns: EcnSummary[];
}

// ---- Electronic signatures (rules S1–S4) ----

export type SignedEntityType = 'ECN' | 'REVISION' | 'DOCUMENT';
export type SignatureMeaning = 'AUTHORED' | 'REVIEWED' | 'APPROVED' | 'QA_APPROVED';
export type SignatureStatus = 'VALID' | 'VOIDED';
/** How the signer re-authenticated: a password, or retyping their address (SSO accounts). */
export type SignatureAuthMethod = 'PASSWORD' | 'EMAIL_CONFIRM';

export interface SignatureRequirement {
  id: number;
  entityType: SignedEntityType;
  meaning: SignatureMeaning;
  seq: number;
  /** Exactly one of role / user identifies who may sign. */
  role: Role | null;
  user: UserRef | null;
  active: boolean;
}

export interface ElectronicSignature {
  id: number;
  meaning: SignatureMeaning;
  user: UserRef;
  /** Name and role captured at signing time, so the record stands alone. */
  signedName: string;
  signedRole: string;
  signedAt: string;
  authMethod: SignatureAuthMethod;
  status: SignatureStatus;
  voidedAt: string | null;
  voidedReason: string | null;
  comment: string | null;
}

export interface SignatureManifestEntry {
  requirement: SignatureRequirement;
  signature: ElectronicSignature | null;
  /** Whether the current user may execute this requirement right now. */
  canSign: boolean;
}

export interface SignatureManifest {
  entityType: SignedEntityType;
  entityId: number;
  label: string;
  contentHash: string;
  entries: SignatureManifestEntry[];
  complete: boolean;
  outstanding: SignatureMeaning[];
  /** Every signature ever executed here, newest first, including voided ones. */
  history: ElectronicSignature[];
}

// ---- Supplier portal (rules P1–P4) ----

export interface SupplierUserAccount {
  id: number;
  email: string;
  name: string;
  active: boolean;
  /** True once the invitation has been accepted and a password set. */
  accepted: boolean;
  invitePending: boolean;
  inviteExpiresAt: string | null;
  lastLoginAt: string | null;
}

/** Only the create/reset responses carry the link; no later read exposes it. */
export interface SupplierUserWithInvite extends SupplierUserAccount {
  inviteUrl: string;
}

export interface RfqInvitation {
  id: number;
  supplier: { id: number; code: string; name: string };
  invitedBy: UserRef;
  invitedAt: string;
  respondedAt: string | null;
  activeAccounts: number;
}

export interface PortalIdentity {
  id: number;
  email: string;
  name: string;
  supplier: { id: number; name: string; code: string };
}

export interface PortalRfqSummary {
  id: number;
  rfqNumber: string;
  title: string;
  status: RfqStatus;
  dueDate: string | null;
  sentAt: string | null;
  closedAt: string | null;
  lineCount: number;
  /** Lines this supplier has quoted — never the total received. */
  myQuoteCount: number;
  respondedAt: string | null;
}

export interface PortalQuote {
  id: number;
  unitPrice: number;
  currency: string;
  leadTimeDays: number | null;
  moq: number | null;
  notes: string | null;
  extendedPrice: number;
  createdAt: string;
}

export interface PortalRfqLine {
  id: number;
  part: { partNumber: string; name: string; uom: string };
  quantity: number;
  notes: string | null;
  awarded: boolean;
  /** A line awarded to a competitor names nobody. */
  awardedToMe: boolean;
  myQuote: PortalQuote | null;
}

export interface PortalRfqDetail {
  id: number;
  rfqNumber: string;
  title: string;
  description: string | null;
  status: RfqStatus;
  dueDate: string | null;
  sentAt: string | null;
  closedAt: string | null;
  open: boolean;
  lines: PortalRfqLine[];
}

// ---- Serial / lot tracking and as-built records (rules U1–U7) ----
//
// These mirror the DTOs in backend/src/routes/units.ts and traceability.ts field for field.
// An earlier version of this block was written independently of the routers and diverged on
// almost every name; the shapes below were taken from the wire, not guessed.

/** A serialized unit is quantity 1 with a unique serial; a lot is quantity N under one code. */
export type BuildKind = 'SERIAL' | 'LOT';
export type BuildStatus = 'IN_PROGRESS' | 'COMPLETED' | 'SCRAPPED' | 'SHIPPED';
export type BuildUnitTransitionAction = 'complete' | 'ship' | 'scrap' | 'reopen';

/** Identity of a build unit as referenced from another record; its part is nested. */
export interface BuildUnitRef {
  id: number;
  kind: BuildKind;
  identifier: string;
  status: BuildStatus;
  quantity: number;
  part: PartRef;
}

export interface BuildUnitSummary {
  id: number;
  kind: BuildKind;
  identifier: string;
  part: PartRef;
  /** The revision it was built to — the baseline the deviation report compares against. */
  partRevision: RevisionRef;
  quantity: number;
  status: BuildStatus;
  builtAt: string | null;
  shippedAt: string | null;
  createdBy: UserRef;
  createdAt: string;
}

/** One consumption event: `quantity` of `child` went into the parent unit. */
export interface AsBuiltLine {
  id: number;
  parentId: number;
  child: BuildUnitRef;
  quantity: number;
  /**
   * The eBOM line this satisfies; null records an unplanned consumption. `childPart` is the
   * part that line *planned* — compare it with `child.part` to see a substitution.
   */
  bomLine: { id: number; findNumber: number; quantity: number; childPart: PartRef } | null;
  /** Computed at record time, never supplied: the child's part differs from the BOM line's. */
  substitution: boolean;
  recordedBy: UserRef;
  recordedAt: string;
}

/** The other end of an as-built line: a parent this unit was consumed by. */
export interface AsBuiltUsage {
  id: number;
  parent: BuildUnitRef;
  quantity: number;
}

/** Trimmed NCR shape the unit endpoints return, not the full `NcrSummary`. */
export interface BuildUnitNcr {
  id: number;
  ncrNumber: string;
  title: string;
  severity: NcrSeverity;
  status: NcrStatus;
  disposition: EcnDisposition | null;
  createdAt: string;
}

export interface BuildUnitDetail extends BuildUnitSummary {
  notes: string | null;
  updatedAt: string;
  asBuiltLines: AsBuiltLine[];
  /** A SERIAL unit has at most one parent; a LOT may be split across several. */
  consumedBy: AsBuiltUsage[];
  nonconformances: BuildUnitNcr[];
}

/**
 * Backward trace — what went into a unit. The response IS the root node, not a wrapper, and
 * the root describes no consumption, so its `asBuiltLineId` and `quantity` are null.
 */
export interface GenealogyNode {
  unit: BuildUnitRef;
  /** The as-built line that consumed this unit into its parent; null on the root. */
  asBuiltLineId: number | null;
  quantity: number | null;
  substitution: boolean;
  hasOpenNonconformances: boolean;
  openNonconformanceCount: number;
  /** Consumed something, but the depth cap or node budget stopped the walk. */
  truncated: boolean;
  /** Defensive: writes reject cycles, but a read must not hang if one ever exists. */
  cycle: boolean;
  children: GenealogyNode[];
}

/** One hop on the path from the queried unit up to an ancestor. */
export interface WhereConsumedStep {
  unit: BuildUnitRef;
  quantity: number;
  asBuiltLineId: number;
}

/**
 * Forward trace is returned FLAT, not as a tree: one entry per ancestor, each carrying the
 * `path` back to the queried unit. A unit reachable by two routes appears once.
 */
export interface WhereConsumedEntry {
  unit: BuildUnitRef;
  /** Hops from the queried unit; 1 is a direct parent. */
  depth: number;
  /** Nothing consumes this unit — the boundary of the recall. */
  topLevel: boolean;
  /** At the depth cap: it may itself sit inside something outside this trace. */
  truncated: boolean;
  hasOpenNonconformances: boolean;
  openNonconformanceCount: number;
  /** Queried unit → … → this unit, nearest hop first; `path.length === depth`. */
  path: WhereConsumedStep[];
}

export interface WhereConsumedResult {
  /** The unit the question was asked about — the suspect lot or serial. */
  unit: BuildUnitRef;
  units: WhereConsumedEntry[];
  /** The subset a human has to act on: these left the building. */
  shippedUnits: WhereConsumedEntry[];
  /** The subset nothing else consumes — still recallable in house. */
  topLevelUnits: WhereConsumedEntry[];
  truncated: boolean;
  counts: {
    total: number;
    shipped: number;
    completed: number;
    inProgress: number;
    scrapped: number;
    topLevel: number;
  };
}

/** `SUBSTITUTED` is an approved alternate, reported distinctly and not as a defect. */
export type DeviationStatus =
  | 'MATCH'
  | 'QTY_MISMATCH'
  | 'MISSING'
  | 'UNPLANNED'
  | 'SUBSTITUTED';

export interface DeviationConsumed {
  asBuiltLineId: number;
  unit: BuildUnitRef;
  quantity: number;
}

export interface DeviationRow {
  /** The part actually consumed; the eBOM part when `MISSING`. */
  part: PartRef;
  status: DeviationStatus;
  bomLine: { id: number; findNumber: number; quantity: number; uom: string } | null;
  /** eBOM line quantity × the unit's build quantity — what the whole build should draw. */
  plannedQuantity: number | null;
  builtQuantity: number | null;
  consumed: DeviationConsumed[];
  /** Approved alternates used in place of `part`: the evidence behind SUBSTITUTED. */
  substitutes: { part: PartRef; quantity: number }[];
  /**
   * Set when this part was recorded against a BOM line it is not an approved alternate of:
   * the part that line planned, so the two defect rows can be read together.
   */
  unapprovedSubstitutionFor: PartRef | null;
}

export interface DeviationReport {
  unit: BuildUnitRef;
  /** eBOM quantities are per assembly, so a lot of N is expected to draw N × the line. */
  buildQuantity: number;
  hasEbom: boolean;
  /** Severity first, then partNumber — the same ordering as the eBOM↔mBOM view. */
  rows: DeviationRow[];
  counts: {
    match: number;
    qtyMismatch: number;
    missing: number;
    unplanned: number;
    substituted: number;
  };
}

// ---- vendor catalog import (rules V1–V5) ----
//
// Transcribed field for field from the frozen wire contract in backend/src/routes/catalog.ts.
// Nothing here is flattened or renamed for convenience: a divergence in this block is a
// runtime crash the compiler cannot see, which is how this file has broken before.

export type CatalogFormat = 'CSV' | 'XLSX' | 'BMECAT_XML';
export type CatalogImportStatus =
  | 'DRAFT'
  | 'VALIDATED'
  /** Claimed by a commit in flight — the state that stops two commits writing the same rows. */
  | 'COMMITTING'
  | 'COMMITTED'
  | 'FAILED'
  | 'CANCELLED';
export type CatalogRowStatus =
  | 'NEW'
  | 'UPDATE'
  | 'DUPLICATE'
  | 'INVALID'
  | 'SKIPPED'
  | 'COMMITTED';

/** The mappable target fields. Exactly these keys, nothing else. */
export type CatalogTargetField =
  | 'partNumber'
  | 'name'
  | 'description'
  | 'category'
  | 'uom'
  | 'unitCost'
  | 'manufacturerName'
  | 'mpn'
  | 'distributorName'
  | 'distributorPartNumber';

export interface CatalogMapping {
  id: number;
  name: string;
  vendor: string | null;
  format: CatalogFormat;
  /** target field -> source column name. Partial: unmapped targets are absent. */
  fieldMap: Partial<Record<CatalogTargetField, string>>;
  /** Literal values for fields the file does not carry, e.g. { category: 'PURCHASED' }. */
  defaults: Partial<Record<CatalogTargetField, string>> | null;
  headerSignature: string[];
  builtIn: boolean;
  createdBy: UserRef | null;
  createdAt: string;
}

export interface CatalogImportCounts {
  rows: number;
  new: number;
  update: number;
  duplicate: number;
  invalid: number;
  skipped: number;
  committed: number;
  failed: number;
}

export interface CatalogImportSummary {
  id: number;
  fileName: string;
  format: CatalogFormat;
  status: CatalogImportStatus;
  detectedVendor: string | null;
  mapping: { id: number; name: string } | null;
  counts: CatalogImportCounts;
  error: string | null;
  createdBy: UserRef;
  createdAt: string;
  validatedAt: string | null;
  committedAt: string | null;
}

export interface CatalogImportDetail extends CatalogImportSummary {
  /** Source column names in file order — what the mapping UI offers. */
  sourceColumns: string[];
  /** Built-in preset whose headerSignature matched, if any. */
  suggestedMappingId: number | null;
  /** First 5 source rows verbatim, so the user can see what they are mapping. */
  sampleRows: Record<string, string>[];
}

export interface CatalogMappedRow {
  partNumber: string | null;
  name: string | null;
  description: string | null;
  category: string | null;
  uom: string | null;
  unitCost: number | null;
  manufacturerName: string | null;
  mpn: string | null;
  distributorName: string | null;
  distributorPartNumber: string | null;
}

export interface CatalogImportRow {
  id: number;
  lineNumber: number;
  status: CatalogRowStatus;
  message: string | null;
  raw: Record<string, string>;
  /** null until the import has been validated. */
  mapped: CatalogMappedRow | null;
  /** Set on commit. */
  part: { id: number; partNumber: string; name: string } | null;
  manufacturerPart: { id: number; mpn: string; manufacturer: string } | null;
}

// ---- design review markup (rules K1–K4) ----
//
// Transcribed field for field from the frozen wire contract. A markup anchors to a
// DocumentVersion, never to a document: a comment about geometry is about *that* geometry.

export type MarkupKind = 'PIN_3D' | 'BOX_2D' | 'POINT_2D' | 'NOTE';
export type MarkupStatus = 'OPEN' | 'RESOLVED' | 'WONT_FIX';
export type MarkupTransition = 'resolve' | 'wont-fix' | 'reopen';

export interface MarkupComment {
  id: number;
  body: string;
  createdBy: UserRef;
  createdAt: string;
}

export interface MarkupDetail {
  id: number;
  documentVersionId: number;
  kind: MarkupKind;
  /** Shape depends on kind; see rule K1. Normalized 0-1 for 2D. */
  geometry: Record<string, unknown>;
  status: MarkupStatus;
  createdBy: UserRef;
  createdAt: string;
  resolvedBy: UserRef | null;
  resolvedAt: string | null;
  ecr: { id: number; ecrNumber: string; status: EcrStatus } | null;
  comments: MarkupComment[];
}

// ---- service and as-maintained records (rules G1–G4) ----
//
// These extend the serial/lot block above rather than duplicating it: a service record hangs
// off the existing `BuildUnitRef`, and the as-maintained view reuses `GenealogyNode` verbatim.

export type ServiceKind =
  | 'REPAIR'
  | 'UPGRADE'
  | 'INSPECTION'
  | 'WARRANTY_CLAIM'
  | 'DECOMMISSION';
export type ServiceStatus = 'OPEN' | 'IN_PROGRESS' | 'CLOSED' | 'CANCELLED';
export type ServiceTransition = 'start' | 'close' | 'cancel' | 'reopen';

/** One swap event: at least one of removed / installed is always set (rule G2). */
export interface ServicePartSwap {
  id: number;
  removedUnit: BuildUnitRef | null;
  installedUnit: BuildUnitRef | null;
  position: string | null;
  reason: string;
  /**
   * Whether the removed unit was written off. Explicit on the request, never inferred from
   * `reason` — inferring it from prose scrapped working hardware on "no fault found".
   */
  scrapRemoved: boolean;
  performedBy: UserRef;
  performedAt: string;
}

export interface ServiceRecordSummary {
  id: number;
  serviceNumber: string;
  buildUnit: BuildUnitRef;
  kind: ServiceKind;
  status: ServiceStatus;
  title: string;
  reportedAt: string;
  closedAt: string | null;
  technician: UserRef | null;
  swapCount: number;
  createdBy: UserRef;
  createdAt: string;
}

export interface ServiceRecordDetail extends ServiceRecordSummary {
  description: string | null;
  ncr: { id: number; ncrNumber: string; status: NcrStatus } | null;
  ecn: { id: number; ecnNumber: string; status: EcnStatus } | null;
  swaps: ServicePartSwap[];
}

/** A swap seen from the unit's side: the same event, carrying the record it belongs to. */
export interface AsMaintainedChange {
  swapId: number;
  serviceRecord: { id: number; serviceNumber: string; kind: ServiceKind; title: string };
  removedUnit: BuildUnitRef | null;
  installedUnit: BuildUnitRef | null;
  position: string | null;
  reason: string;
  performedBy: UserRef;
  performedAt: string;
}

export interface AsMaintained {
  unit: BuildUnitRef;
  /** Current genealogy — the SAME GenealogyNode shape /genealogy already returns. */
  current: GenealogyNode;
  /** Newest first. */
  changes: AsMaintainedChange[];
}

// ---------------------------------------------------------------------------
// Item-level access control (rules X1-X7)
// ---------------------------------------------------------------------------

/**
 * The redacted stand-in the backend substitutes for any reference the caller may not read
 * (rule X4). Wherever a `PartRef`-like field can be redacted, `partNumber` and `name` arrive
 * as "Restricted" and `id` as null — render the strings and do not link.
 */
export interface RedactedRef {
  redacted: true;
  id: null;
  partNumber: 'Restricted';
  name: 'Restricted';
}

export type AclEntityType = 'PART' | 'DOCUMENT' | 'ECN' | 'PROJECT' | 'BUILD_UNIT';
export type AclPermission = 'READ' | 'WRITE';

/** URL segment for `/:entityType/:id/access`, keyed by type. */
export const ACL_SEGMENTS: Record<AclEntityType, string> = {
  PART: 'parts',
  DOCUMENT: 'documents',
  ECN: 'ecns',
  PROJECT: 'projects',
  BUILD_UNIT: 'build-units',
};

export interface ItemGrant {
  id: number;
  group: { id: number; name: string } | null;
  user: UserRef | null;
  permission: AclPermission;
  grantedBy: UserRef;
  grantedAt: string;
}

export interface ItemAccess {
  entityType: AclEntityType;
  entityId: number;
  /** False = no grants at all: the item is open to everyone the role rules allow (rule X1). */
  restricted: boolean;
  grants: ItemGrant[];
  /** WRITE on the item, or global ADMIN. */
  canManage: boolean;
}

export interface AccessGroupSummary {
  id: number;
  name: string;
  description: string | null;
  active: boolean;
  memberCount: number;
  /** Total grants this group holds across all five types — the delete guard. */
  grantCount: number;
  createdAt: string;
}

export interface AccessGroupDetail extends AccessGroupSummary {
  members: { id: number; user: UserRef; addedAt: string }[];
}

// ---------------------------------------------------------------------------
// Materials (rules N2-N3)
// ---------------------------------------------------------------------------

export type MaterialClass = 'METAL' | 'POLYMER' | 'COMPOSITE' | 'CERAMIC' | 'ELASTOMER' | 'OTHER';
export type MaterialForm =
  | 'SHEET'
  | 'PLATE'
  | 'BAR'
  | 'ROD'
  | 'TUBE'
  | 'PROFILE'
  | 'CASTING'
  | 'FORGING'
  | 'POWDER'
  | 'LIQUID'
  | 'OTHER';

export interface MaterialSummary {
  id: number;
  code: string;
  name: string;
  materialClass: MaterialClass;
  specification: string | null;
  density: number | null;
  stockUom: string;
  unitCost: number | null;
  active: boolean;
  /** How many parts declare this material — the guard against deleting one in use. */
  partCount: number;
  createdAt: string;
}

export interface MaterialDetail extends MaterialSummary {
  notes: string | null;
  updatedAt: string;
}

export interface PartMaterial {
  id: number;
  material: MaterialSummary;
  form: MaterialForm;
  netQuantity: number;
  scrapFactor: number;
  /** net x (1 + scrapFactor), rounded — what is actually drawn from stock. */
  grossQuantity: number;
  stockSize: string | null;
  notes: string | null;
}

export interface RequirementContributor {
  part: PartRef | RedactedRef;
  perAssembly: number;
  totalParts: number;
  netQuantity: number;
  grossQuantity: number;
}

export interface MaterialRequirement {
  material: MaterialSummary;
  netQuantity: number;
  grossQuantity: number;
  stockUom: string;
  estimatedCost: number | null;
  fromParts: RequirementContributor[];
}

export interface UnspecifiedPart {
  part: PartRef | RedactedRef;
  perAssembly: number;
  totalParts: number;
}

export interface MaterialRequirements {
  revision: { id: number; revision: string; lifecycle: Lifecycle };
  part: PartRef;
  buildQuantity: number;
  materials: MaterialRequirement[];
  /** Parts that plausibly need a material and declare none — the planning gaps. */
  unspecified: UnspecifiedPart[];
  notes: string[];
  totalEstimatedCost: number | null;
}

// ---------------------------------------------------------------------------
// Collaboration: comment threads, @mentions, follows, and the per-item timeline
// ---------------------------------------------------------------------------

/**
 * The five things that carry a thread, can be followed and have a timeline. One query
 * parameter rather than five endpoints, so the access check has one place to live.
 *
 * The backend spells this twice — `SubjectKind` in routes/collab.ts and `ActivitySubjectType`
 * in lib/activity.ts — and the strings are identical in both.
 */
export type CollabSubject = 'part' | 'ecn' | 'ecr' | 'project' | 'requirement';

export interface CommentAuthor {
  id: number;
  name: string;
  avatarUrl: string | null;
}

/** One resolved @mention. Stored at write time, so the name here is the name that matched. */
export interface CommentMentionRef {
  userId: number;
  name: string;
}

export interface CommentDetail {
  id: number;
  /**
   * NULL once withdrawn. A delete is a tombstone — removing the row would cascade its replies
   * away — so the id survives and the text does not. Branch on `withdrawn`; a template that
   * interpolates this field prints the word "null" into the thread.
   */
  body: string | null;
  withdrawn: boolean;
  author: CommentAuthor;
  createdAt: string;
  editedAt: string | null;
  deletedAt: string | null;
  mentions: CommentMentionRef[];
  /** Both false on a tombstone: offering the buttons would invite a resurrection. */
  canEdit: boolean;
  canDelete: boolean;
  /** Always empty on a reply — threads are one level deep. */
  replies: CommentDetail[];
  /**
   * This comment has more replies than `replies` carries; ask for the rest with `parentId`.
   * Stated per comment, not once per page, because a reply list that is silently short reads
   * as a question nobody answered.
   */
  moreReplies: boolean;
}

/** `AMBIGUOUS` means the name matched two people, so it resolved to neither. */
export type UnresolvedMentionReason = 'UNKNOWN' | 'AMBIGUOUS';

export interface UnresolvedMention {
  text: string;
  reason: UnresolvedMentionReason;
}

/**
 * What a comment write answers with: the comment, plus the @names it could NOT turn into a
 * person.
 *
 * Neither failure is an error and neither is logged away. The author believes they have just
 * notified somebody, and the response to their own write is the only moment they can be told
 * they have not. Show these.
 */
export interface CommentWriteResult extends CommentDetail {
  unresolvedMentions: UnresolvedMention[];
}

/**
 * One page of a thread, and a cut is stated three separate ways: more roots (`nextAfter`),
 * more replies under one root (`CommentDetail.moreReplies`), and what that means in words
 * (`notes`). A thread is user-grown and nothing else bounds it.
 */
export interface CommentPage {
  comments: CommentDetail[];
  /** Pass as `after` to continue. Null when this page reaches the end of the level. */
  nextAfter: number | null;
  /** The page size actually used, after clamping — ask for 5000 and this says 200. */
  limit: number;
  /** Everything this answer could not do completely, in words. Empty when it is complete. */
  notes: string[];
}

/**
 * One followed object. `redacted` means the caller may no longer read it: the row is kept and
 * stripped of its identity rather than dropped, because dropping it would leave a follow
 * nobody can cancel and naming it would disclose an item they have lost access to. The id
 * stays — they followed it — which is exactly enough to press Unfollow.
 */
export interface WatchedItem {
  id: number;
  label: string;
  link: string;
  redacted: boolean;
}

/** Every group is present and may be empty, so a client renders one shape. */
export interface WatchList {
  parts: WatchedItem[];
  ecns: WatchedItem[];
  ecrs: WatchedItem[];
  projects: WatchedItem[];
  requirements: WatchedItem[];
}

export interface WatchState {
  subject: CollabSubject;
  id: number;
  watching: boolean;
}

export type ActivityKind =
  | 'SUBJECT_CREATED'
  | 'AUDIT'
  | 'COMMENT'
  | 'COMMENT_REPLY'
  | 'COMMENT_WITHDRAWN'
  | 'REVISION_CREATED'
  | 'REVISION_RELEASED'
  | 'STAGE_CHANGED'
  | 'ECN_APPROVED'
  | 'ECN_RELEASED'
  | 'ECN_REVIEW'
  | 'ECR_RESOLVED'
  | 'PHASE_PASSED';

export interface ActivityActor {
  id: number;
  name: string;
}

export interface ActivityEntry {
  at: string;
  kind: ActivityKind;
  /**
   * Null when the source records no actor.
   *
   * `REVISION_RELEASED` used to be the standing example of that and no longer is: it names the
   * releaser from the `releasedById` column rule RM1 added. A null there now has exactly ONE
   * meaning — the revision was released before that column existed — so print the absence
   * rather than borrowing the name off the audit entry sitting beside it, which answers a
   * different question (who called the endpoint) and is pruned on a different schedule.
   *
   * A recalled revision contributes no release entry at all: recall clears `releasedAt`, so the
   * release stops being a dated fact and the audit row for the recall is what remains.
   */
  actor: ActivityActor | null;
  summary: string;
  link?: string;
  /**
   * OPTIONAL, and absent rather than null — most entries never carry one.
   *
   * An `AUDIT` entry withholds it from everyone but an ADMIN: the audit trail's payload is a
   * whole request body and can name parts the caller has no grant on, so the field does not
   * travel at all rather than being scrubbed field by field against five ACL types. The other
   * kinds supply it only where the source holds text somebody wrote — a comment, a review
   * decided with a comment — so a withdrawn comment and a bare gate pass have none. Narrow
   * it; a consumer that reads `entry.detail.length` throws on the first row without one.
   */
  detail?: string;
}

export interface ActivityFeed {
  subject: { type: CollabSubject; id: number; label: string; link: string };
  /** Newest first. */
  entries: ActivityEntry[];
  /** Pass as `before` to continue. Null when this page is the end of the timeline. */
  nextBefore: string | null;
  limit: number;
  /**
   * Everything this answer could not do completely, in words — a source that threw, a cap
   * that was hit, the BOM-line edits no query can reach from the part. Empty when it is
   * complete. A timeline that silently drops a source reads as "nothing happened".
   */
  notes: string[];
}

// ---------------------------------------------------------------------------
// CM — Substance compliance (backend/src/routes/compliance.ts)
// ---------------------------------------------------------------------------

export type Regulation =
  | 'ROHS'
  | 'REACH_SVHC'
  | 'PFAS'
  | 'PROP65'
  | 'CONFLICT_MINERALS'
  | 'TSCA';

/**
 * `UNKNOWN` is a first-class answer, not a missing one (rule CM1). A screen must not render it
 * as neutral or round it to compliant: one UNKNOWN contributor is why a whole assembly reads
 * UNKNOWN, and that is the finding.
 */
export type ComplianceStatus = 'COMPLIANT' | 'NON_COMPLIANT' | 'EXEMPT' | 'UNKNOWN';

export interface Substance {
  id: number;
  name: string;
  casNumber: string | null;
  regulation: Regulation;
  /** A null threshold is NOT zero — the regulation sets none, or we do not record one. */
  thresholdPpm: number | null;
  notes: string | null;
  /** How many parts declare it. What makes the delete refusal explicable on screen. */
  partCount: number;
  createdAt: string;
}

/**
 * The evidence document, or the fact that there is one and this caller may not read it.
 * `id` is null exactly when `redacted` is set; render the label, never a link (rule X4b).
 */
export interface ComplianceDocumentRef {
  id: number | null;
  docNumber: string;
  title: string;
  redacted?: true;
}

export interface PartComplianceDto {
  /** Null when nothing has been declared for this regulation yet. */
  id: number | null;
  regulation: Regulation;
  /**
   * `UNKNOWN` where `declared` is false. The two travel separately on purpose: a stored
   * UNKNOWN is somebody saying "we asked and nobody could tell us", an absent row is nobody
   * having asked. They roll up identically and they are not the same fact.
   */
  status: ComplianceStatus;
  declared: boolean;
  evidenceDocument: ComplianceDocumentRef | null;
  declaredAt: string | null;
  expiresAt: string | null;
  declaredBy: { id: number; name: string } | null;
  notes: string | null;
  updatedAt: string | null;
}

export interface PartSubstanceDto {
  id: number;
  substance: Substance;
  ppm: number | null;
  exemptionCode: string | null;
  notes: string | null;
  declaredAt: string;
  declaredBy: { id: number; name: string } | null;
}

export interface PartComplianceView {
  part: { id: number; partNumber: string; name: string };
  /** One entry per regulation, always all six, declared or not. */
  compliances: PartComplianceDto[];
  substances: PartSubstanceDto[];
}

export interface ExpiredDeclaration {
  part: { id: number; partNumber: string; name: string };
  /** An expired EXEMPT and an expired COMPLIANT are different problems. */
  status: ComplianceStatus;
  expiresAt: string;
}

export interface RegulationRollup {
  regulation: Regulation;
  status: ComplianceStatus;
  counts: {
    compliant: number;
    nonCompliant: number;
    exempt: number;
    unknown: number;
    /**
     * A SUBSET of `unknown`: contributors this caller may not read, counted and not named.
     * Show it, or a `unknownParts` list shorter than the `unknown` count looks like a bug.
     */
    redacted: number;
  };
  nonCompliantParts: { id: number; partNumber: string; name: string }[];
  unknownParts: { id: number; partNumber: string; name: string }[];
  /** Declarations past their expiry. Reported, never reclassified — see `status` on each. */
  expired: ExpiredDeclaration[];
  /** The oldest `declaredAt` among contributors. A 2019 declaration is a fact about 2019. */
  oldestEvidenceAt: string | null;
  /**
   * Contributors whose declaration carries no date. Without this, `oldestEvidenceAt` reads as
   * "the oldest evidence here" when it is only the oldest DATED evidence.
   */
  undatedEvidenceCount: number;
}

export interface ComplianceRollup {
  part: { id: number; partNumber: string; name: string };
  /** The revision the structure was walked from; null when the part has no revisions. */
  revision: { id: number; revision: string; lifecycle: Lifecycle } | null;
  partsExamined: number;
  redactedCount: number;
  /** True when the walk stopped early. A truncated roll-up shown as complete is the worst case. */
  truncated: boolean;
  regulations: RegulationRollup[];
  /**
   * In words: restricted subtrees, cycles, expired declarations, and a conformity claim on this
   * part that the structure beneath it does not support (rule CM2). Render them; they are the
   * difference between an answer and a complete answer.
   */
  notes: string[];
}

export interface SeedResult {
  created: number;
  skipped: number;
  items: Substance[];
  /** Says what the list is and is not — the SVHC caveat, and that a null threshold is not zero. */
  notes: string[];
}

// ---------------------------------------------------------------------------
// OB — Component obsolescence (backend/src/routes/obsolescence.ts)
// ---------------------------------------------------------------------------

export type NoticeKind = 'PCN' | 'EOL' | 'NRND' | 'DISCONTINUED';

/**
 * THE MANUFACTURER'S FACT. Never render this as, or beside, an `AmlStatus` without labelling
 * which is which: `UNKNOWN` is the default and means nobody has asked (rule OB3).
 */
export type PartLifecycle = 'ACTIVE' | 'NRND' | 'EOL_ANNOUNCED' | 'OBSOLETE' | 'UNKNOWN';

/** `NO_DATE` is its own bucket: an absent last-time-buy is not a distant one (rule OB5). */
export type LastTimeBuyBucket =
  | 'PASSED'
  | 'WITHIN_30_DAYS'
  | 'WITHIN_90_DAYS'
  | 'WITHIN_365_DAYS'
  | 'LATER'
  | 'NO_DATE';

export interface ManufacturerPartRef {
  id: number;
  mpn: string;
  manufacturer: { id: number; name: string };
  lifecycle: PartLifecycle;
  /**
   * THIS ORGANISATION'S SOURCING DECISION, reported beside the lifecycle and never merged into
   * it. Named `sourcingStatus` rather than `status` so no screen can show one as the other.
   */
  sourcingStatus: AmlStatus;
  eolAnnouncedAt: string | null;
  lastTimeBuyAt: string | null;
  lastShipAt: string | null;
  replacementMpn: string | null;
}

export interface ObsolescenceProductRef {
  id: number;
  partNumber: string;
  name: string;
  /** How far above the internal part this product sits. 1 = it uses it directly. */
  level: number;
  path: string[];
}

/** Never estimated, and never counted over rows the caller cannot read. */
export interface UnitCounts {
  /** Ever built and not thrown away: every status except SCRAPPED. */
  built: number;
  shipped: number;
  inBuild: number;
  /** SHIPPED rows carrying no date. The window below cannot describe them. */
  shippedUndated: number;
  shippedFirstAt: string | null;
  shippedLastAt: string | null;
  /** Whole days between the first and last DATED shipment. Null when none is dated. */
  shippedOverDays: number | null;
  /** Units excluded because the caller may not read them. */
  redacted: number;
}

export interface LastTimeBuy {
  at: string | null;
  /** NEGATIVE once the date is behind us; null when there is none. */
  daysRemaining: number | null;
  /** True only when a date exists AND has passed. A missing date is not a passed one. */
  passed: boolean;
  bucket: LastTimeBuyBucket;
}

export interface NoticeRef {
  id: number;
  noticeNumber: string;
  kind: NoticeKind;
  issuedAt: string | null;
}

/**
 * One MPN the manufacturer has stopped standing behind.
 *
 * THERE IS NO RECOMMENDED BUY QUANTITY AND THERE MUST NOT BE ONE (rule OB4). The inputs are
 * here; the arithmetic belongs to a person who knows which programmes are being quoted. Do not
 * compute one in the client either — the refusal is the feature, not an omission to paper over.
 */
export interface RiskRow {
  manufacturerPart: ManufacturerPartRef;
  part: { id: number; partNumber: string; name: string };
  products: ObsolescenceProductRef[];
  redactedProducts: number;
  truncated: boolean;
  units: {
    /** Units of the internal part itself — present only where the component is serialised. */
    ofPart: UnitCounts;
    /** Units of the products reached. Summed over the READABLE products only. */
    ofProducts: UnitCounts;
  };
  lastTimeBuy: LastTimeBuy;
  /** The values the sort used, in the order `ordering` names. There is no composite score. */
  sortKey: {
    lastTimeBuyBucket: LastTimeBuyBucket;
    shippedUnits: number;
    lifecycle: PartLifecycle;
  };
  /** The notices that said so, newest first. */
  notices: NoticeRef[];
}

/** Deliberately lighter than `RiskRow`: the action is "go ask", not "assess" (rule OB5). */
export interface UnknownLifecycleRow {
  manufacturerPart: ManufacturerPartRef;
  part: { id: number; partNumber: string; name: string };
  /** True when a notice names this MPN — somebody was told something and nobody recorded it. */
  hasNotice: boolean;
}

export interface ObsolescenceRisk {
  asOf: string;
  /** NRND, EOL_ANNOUNCED and OBSOLETE, most urgent first. */
  atRisk: RiskRow[];
  /** Lifecycle UNKNOWN — its OWN bucket, never folded in with ACTIVE. */
  unknownLifecycle: UnknownLifecycleRow[];
  counts: {
    /** Complete, from count queries — NOT the length of the lists, which are capped. */
    atRisk: number;
    unknownLifecycle: number;
    byLifecycle: Record<PartLifecycle, number>;
    lastTimeBuyPassed: number;
    lastTimeBuyNoDate: number;
    /** At-risk MPNs on parts the caller may not read: counted, identity stripped. Show them. */
    restrictedAtRisk: number;
    restrictedUnknownLifecycle: number;
  };
  /** The sort inputs, in precedence order. */
  ordering: string[];
  /** Includes the refusal in rule OB4's own words. Render it. */
  notes: string[];
}

export interface ObsolescenceImpact {
  asOf: string;
  manufacturerPart: ManufacturerPartRef;
  part: { id: number; partNumber: string; name: string };
  products: ObsolescenceProductRef[];
  redactedProducts: number;
  truncated: boolean;
  units: { ofPart: UnitCounts; ofProducts: UnitCounts };
  lastTimeBuy: LastTimeBuy;
  notices: NoticeRef[];
  notes: string[];
}

/** A linked item whose identity is withheld. `id` is null; never render it as a link. */
export interface RedactedObsolescenceRef {
  redacted: true;
  id: null;
  partNumber: 'Restricted';
  name: 'Restricted';
}

export interface NoticeSummary {
  id: number;
  noticeNumber: string;
  kind: NoticeKind;
  manufacturer: { id: number; name: string };
  reference: string | null;
  title: string;
  summary: string | null;
  issuedAt: string | null;
  effectiveAt: string | null;
  lastTimeBuyAt: string | null;
  replacementMpn: string | null;
  document:
    | { id: number; docNumber: string; title: string }
    | (RedactedObsolescenceRef & { docNumber: 'Restricted'; title: 'Restricted' })
    | null;
  receivedBy: { id: number; name: string };
  itemCount: number;
  createdAt: string;
}

export interface NoticeItem {
  id: number;
  disposition: string | null;
  ecn:
    | { id: number; ecnNumber: string; status: EcnStatus }
    | (RedactedObsolescenceRef & { ecnNumber: 'Restricted' })
    | null;
  manufacturerPart: ManufacturerPartRef | (RedactedObsolescenceRef & { mpn: 'Restricted' });
  part: { id: number; partNumber: string; name: string } | RedactedObsolescenceRef;
  /** Top-level assemblies the internal part reaches. Empty on a redacted row. */
  products: ObsolescenceProductRef[];
  redactedProducts: number;
  truncated: boolean;
  createdAt: string;
}

/**
 * `GET /manufacturer-notices` is PAGED and returns this, NOT a bare array. `total` counts the
 * matching notices rather than the returned ones, so a short page is distinguishable from a
 * short register.
 */
export interface NoticeList {
  items: NoticeSummary[];
  total: number;
  page: number;
  pageSize: number;
}

export interface NoticeDetail extends NoticeSummary {
  items: NoticeItem[];
  /** Items whose internal part this caller may not read — redacted above, counted here. */
  redactedItems: number;
}

// ---------------------------------------------------------------------------
// WV — Waivers (backend/src/routes/waivers.ts)
// ---------------------------------------------------------------------------

export type WaiverStatus =
  | 'DRAFT'
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'CLOSED';

export interface WaiverSummary {
  id: number;
  waiverNumber: string;
  title: string;
  /** The STORED state. */
  status: WaiverStatus;
  /**
   * What the waiver is NOW: `status`, with `APPROVED` collapsed to `EXPIRED` once its date has
   * passed or its allowance is spent (rule WV3). Nothing updates it on a schedule, because
   * nothing needs to. SHOW THIS, not `status` — a register showing the stored value reports an
   * expired permission as live.
   */
  effectiveStatus: WaiverStatus;
  part:
    | { id: number; partNumber: string; name: string; category: PartCategory; uom: string }
    | { redacted: true; id: null; partNumber: 'Restricted'; name: 'Restricted' };
  quantityLimit: number | null;
  expiresAt: string | null;
  usedCount: number;
  /**
   * Computed from the usage rows on every read, never stored (rule WV1). Null when there is no
   * quantity bound — which is NOT zero, and must not render as "fully consumed".
   */
  remaining: number | null;
  expired: boolean;
  consumable: boolean;
  /**
   * Why one more unit cannot be recorded, naming the bound that stopped it, or null when it
   * can. The same sentence the write path throws as a 409 — show it verbatim rather than
   * composing your own, or the register and the refusal disagree.
   */
  blockedReason: string | null;
  requestedBy: { id: number; name: string };
  approvedBy: { id: number; name: string } | null;
  approvedAt: string | null;
  closedAt: string | null;
  createdAt: string;
}

export interface WaiverUsage {
  id: number;
  /**
   * Identity stripped when the caller may not read the unit, and the usage still counts
   * (rule WV5). On a redacted ref `id` is null and `kind`/`status` are ABSENT — narrow on
   * `redacted` before reading them, and never render a link (rule X4b).
   */
  buildUnit:
    | { id: number; identifier: string; kind: BuildKind; status: BuildStatus }
    | { redacted: true; id: null; identifier: 'Restricted' };
  recordedBy: { id: number; name: string };
  recordedAt: string;
  notes: string | null;
}

export interface WaiverDetail extends WaiverSummary {
  justification: string;
  notes: string | null;
  ecn:
    | { id: number; ecnNumber: string }
    | { redacted: true; id: null; ecnNumber: 'Restricted' }
    | null;
  /**
   * EVERY usage, including those whose unit is redacted — there is no separate count, because
   * the rows are all here and `usedCount` is over all of them. A redacted row still occupies
   * one unit of the allowance (rule WV5).
   */
  usages: WaiverUsage[];
}

export interface WaiverList {
  items: WaiverSummary[];
  /** Matching rows, not returned ones: a short page is not an empty register (rule WV5). */
  total: number;
  page: number;
  pageSize: number;
}

// ---------------------------------------------------------------------------
// RR — Release readiness (backend/src/routes/release.ts)
// ---------------------------------------------------------------------------

/** A linked item the caller may not read: counted, never named, never linked (rule X4). */
export interface RedactedPartRef {
  redacted: true;
  id: null;
  partNumber: 'Restricted';
  name: 'Restricted';
}

export type MaybePartRef = { id: number; partNumber: string; name: string } | RedactedPartRef;

export type BlockerKind =
  | 'NO_WRITE_ACCESS'
  | 'WRONG_LIFECYCLE'
  | 'STAGE_FORBIDS_RELEASE'
  | 'MANAGED_BY_ECN'
  | 'SIGNATURES_OUTSTANDING'
  | 'UNRELEASED_CHILDREN';

/**
 * A condition that WILL refuse the release today.
 *
 * `summary` is the gate's own sentence — show it verbatim rather than composing your own, or
 * the screen and the 409 describe one condition two different ways.
 */
export interface Blocker {
  kind: BlockerKind;
  summary: string;
  remedy: string;
  /** On UNRELEASED_CHILDREN: the children, restricted ones redacted in place. */
  parts?: MaybePartRef[];
  /** On SIGNATURES_OUTSTANDING: the meanings still needed. */
  meanings?: string[];
}

export type AdvisoryKind =
  | 'COMPONENT_OBSOLESCENCE'
  | 'COMPLIANCE_NON_COMPLIANT'
  | 'COMPLIANCE_NOT_DECLARED'
  | 'OPEN_WAIVERS';

/**
 * Worth knowing, and NOT a reason the release is refused (rule RR2). Never render an advisory
 * as a blocker: doing so teaches people that the blockers are negotiable, which is the one
 * thing this screen has to keep.
 */
export interface Advisory {
  kind: AdvisoryKind;
  summary: string;
  parts?: MaybePartRef[];
  /** Where the authoritative answer lives, when this signal is a cheap approximation. */
  seeAlso?: string;
}

export interface ReleaseReadiness {
  revision: {
    id: number;
    revision: string;
    lifecycle: Lifecycle;
    part: { id: number; partNumber: string; name: string };
  };
  /** True only when `blockers` is empty — and it then means the release will succeed (RR1). */
  ready: boolean;
  blockers: Blocker[];
  advisories: Advisory[];
  /** Restricted blockers, and what the advisory signals cover. Always render it. */
  notes: string[];
}

// ---------------------------------------------------------------------------
// RP — Replacing a part across BOMs (backend/src/routes/replace.ts)
// ---------------------------------------------------------------------------

export type SkipReason =
  | 'REVISION_NOT_IN_WORK'
  | 'NO_WRITE_ACCESS'
  | 'ALREADY_PRESENT'
  | 'WOULD_CYCLE';

export interface ReplaceUsage {
  bomLineId: number;
  parentPart: MaybePartRef;
  parentRevision: { id: number; revision: string; lifecycle: Lifecycle };
  findNumber: number;
  quantity: number;
  uom: string;
  /** True when this line pinned a revision of the OLD part, which the swap clears. */
  hadPinnedRevision: boolean;
}

export interface BlockedUsage extends ReplaceUsage {
  reason: SkipReason;
  /** The sentence to show, written per reason so a reader knows what to do next. */
  explanation: string;
}

export interface ReplaceResult {
  from: MaybePartRef;
  to: MaybePartRef;
  /** True when nothing was written. This is the DEFAULT (rule RP1). */
  dryRun: boolean;
  changed: ReplaceUsage[];
  /**
   * Usages that cannot be changed. NEVER render this as a footnote: on an established part it
   * is usually most of them, and a caller who reads "replaced" and believes the part is gone
   * from their product is worse off than before they asked.
   */
  blocked: BlockedUsage[];
  counts: {
    totalUsages: number;
    changed: number;
    blocked: number;
    /** Usages in assemblies the caller cannot read — counted, stripped, never dropped. */
    restricted: number;
    clearedRevisionPins: number;
  };
  notes: string[];
}

// ---------------------------------------------------------------------------
// BB — Bulk BOM editing (backend/src/routes/bomBulk.ts)
// ---------------------------------------------------------------------------

/**
 * One edit in a batch. The whole batch is validated against the BOM it would PRODUCE, so a
 * removal and an add can share a find number in one request — which is what makes a swap or a
 * renumber possible without a detour through a temporary value (rule BB1).
 *
 * `childPartId` is not updatable: swapping the part on a line is `replacePart`.
 */
export type BulkOperation =
  | {
      op: 'add';
      childPartId: number;
      quantity: number;
      /** Omitted means the next free number AFTER the whole batch, not before it. */
      findNumber?: number;
      uom?: string;
      refDesignators?: string | null;
      notes?: string | null;
      effectiveFrom?: string | null;
      effectiveTo?: string | null;
    }
  | {
      op: 'update';
      bomLineId: number;
      findNumber?: number;
      quantity?: number;
      uom?: string;
      refDesignators?: string | null;
      notes?: string | null;
      effectiveFrom?: string | null;
      effectiveTo?: string | null;
    }
  | { op: 'remove'; bomLineId: number };

export interface BulkResult {
  revision: { id: number; revision: string; lifecycle: Lifecycle };
  applied: { added: number; updated: number; removed: number };
  /** The BOM as it now stands, so a client need not re-read to redraw. */
  lines: {
    id: number;
    findNumber: number;
    childPartId: number;
    quantity: number;
    uom: string;
    refDesignators: string | null;
    notes: string | null;
  }[];
  notes: string[];
}

// ---------------------------------------------------------------------------
// RC — Releasing an assembly in dependency order (backend/src/routes/releaseCascade.ts)
// ---------------------------------------------------------------------------

export type StepBlockReason =
  | 'NOT_IN_REVIEW'
  | 'STAGE_FORBIDS_RELEASE'
  | 'NO_WRITE_ACCESS'
  | 'MANAGED_BY_ECN'
  | 'SIGNATURES_OUTSTANDING'
  | 'RESTRICTED';

export interface PlanStep {
  /** Position in the run. Lower goes first, and the order is not negotiable (rule RC1). */
  order: number;
  part: MaybePartRef;
  revision: { id: number; revision: string; lifecycle: Lifecycle } | null;
  /** Depth below the root. 0 is the root itself. */
  level: number;
  /** Null when the step is clear. */
  blockedBy: StepBlockReason | null;
  explanation: string | null;
}

export interface ReleasePlan {
  root: MaybePartRef;
  /** True only when EVERY step is clear — the cascade is all or nothing (rule RC3). */
  runnable: boolean;
  /** Parts already holding a released revision, and therefore not steps. */
  alreadyReleased: number;
  steps: PlanStep[];
  truncated: boolean;
  /** Includes the statement that nothing is submitted or signed for you. Render it. */
  notes: string[];
}

export interface CascadeResult extends ReleasePlan {
  /** What was actually released, in the order it happened. */
  released: { partNumber: string; revision: string; revisionId: number }[];
}

// ---------------------------------------------------------------------------
// DP — Duplicate part candidates (backend/src/routes/duplicates.ts)
// ---------------------------------------------------------------------------

export type DuplicateSignal =
  | 'SAME_MPN'
  | 'SAME_MPN_OTHER_MANUFACTURER'
  | 'SAME_NAME'
  | 'SAME_CATEGORY_AND_ATTRIBUTES';

export interface DuplicatePartRef {
  id: number;
  partNumber: string;
  name: string;
  description: string | null;
  category: PartCategory;
  uom: string;
  /** Which of a group came first. NOT a recommendation about which to keep. */
  createdAt: string;
}

export interface Signal {
  signal: DuplicateSignal;
  strength: number;
  matches: number;
  /** What matched. Only from matches holding a readable part. */
  examples: string[];
  redactedMatches: number;
  /** What this signal means AND what it does not. Render it — do not write your own. */
  meaning: string;
}

export interface DuplicateGroup {
  /** In id order, which is creation order. A restricted part keeps its place as `RedactedRef`. */
  parts: (DuplicatePartRef | RedactedRef)[];
  partCount: number;
  redactedParts: number;
  signals: Signal[];
  strongestSignal: DuplicateSignal;
  /** The strength of the strongest signal that fired. Never a sum (rule DP2). */
  score: number;
  sortKey: {
    score: number;
    signalCount: number;
    partCount: number;
    lowestVisiblePartId: number;
  };
}

export interface DuplicateReport {
  asOf: string;
  items: DuplicateGroup[];
  total: number;
  page: number;
  pageSize: number;
  /** The match cap was reached, so there may be further groups not found. */
  truncated: boolean;
  counts: {
    groups: number;
    groupsBySignal: Record<DuplicateSignal, number>;
    matchesBySignal: Record<DuplicateSignal, number>;
    matchesScanned: number;
    matchesWithinCap: number;
    overBroadMatches: number;
    overLargeGroups: number;
    belowMinScore: number;
    fullyRestrictedGroups: number;
  };
  /** The whole published scale, so `score` is never an unexplained number. */
  signalStrength: Record<DuplicateSignal, number>;
  ordering: string[];
  /**
   * Carries the statement that this report proposes and NEVER merges, what the detection
   * cannot see, and every cap that was hit. Always render it: there is no merge action and a
   * screen that implied one would be the most destructive thing in the product.
   */
  notes: string[];
}

// ---------------------------------------------------------------------------
// RK — The risk register / FMEA (backend/src/routes/risk.ts)
// ---------------------------------------------------------------------------

export type RiskKind = 'DESIGN' | 'PROCESS' | 'USE';
export type RiskStatus = 'OPEN' | 'MITIGATING' | 'ACCEPTED' | 'CLOSED';
export type MitigationState = 'PLANNED' | 'IN_PROGRESS' | 'DONE' | 'ABANDONED';

/** `Requirement` is not ACL-bearing, so there is no redacted variant of this ref. */
export interface RiskRequirementRef {
  id: number;
  reqNumber: string;
  title: string;
}

/**
 * The document and ECN variants of `RedactedRef`, declared here because the risk register is
 * the first screen to need them. Both carry `RedactedRef`'s own fields as well, because the
 * server builds them by spreading the one `REDACTED` constant — so a redacted document answers
 * to `partNumber` AND `docNumber`, which looks odd and is the wire format.
 *
 * `RedactedEcnRef` has no `status`: an ECN's state is real data about a hidden item, so it is
 * dropped rather than nulled out.
 */
export type RedactedDocumentRef = RedactedRef & { docNumber: 'Restricted'; title: 'Restricted' };
export type RedactedEcnRef = RedactedRef & { ecnNumber: 'Restricted' };

export type MaybeEcnRef = { id: number; ecnNumber: string } | RedactedEcnRef;
export type MaybeDocumentRef =
  | { id: number; docNumber: string; title: string }
  | RedactedDocumentRef;
export type MaybeProjectRef =
  | { id: number; code: string; name: string }
  | (RedactedRef & { code: 'Restricted' });

/**
 * Rule RK1 on the wire: the three inputs AND their product, together, always.
 *
 * `rpn` is multiplied on every read and stored nowhere. Never render it alone — 10x2x2 and
 * 2x10x2 are both 40, and one of them kills somebody.
 */
export interface RiskScore {
  severity: number;
  occurrence: number;
  detection: number;
  rpn: number;
}

/**
 * What somebody re-scored a mitigation to, which is usually nothing yet. Each number is
 * independently nullable and `rpn` is null unless all three are present. Nothing here is ever
 * filled in from the risk's own score: a blank means nobody re-scored it, NOT "unchanged".
 */
export interface ResidualScore {
  severity: number | null;
  occurrence: number | null;
  detection: number | null;
  rpn: number | null;
}

/** Said in a word, so no component has to derive it from three nulls and get it wrong. */
export type ResidualState = 'RE_SCORED' | 'PARTIALLY_RE_SCORED' | 'NOT_RE_SCORED';

export interface Mitigation {
  id: number;
  description: string;
  state: MitigationState;
  requirement: RiskRequirementRef | null;
  ecn: MaybeEcnRef | null;
  document: MaybeDocumentRef | null;
  residual: ResidualScore;
  residualState: ResidualState;
  completedAt: string | null;
  completedBy: UserRef | null;
  createdBy: UserRef;
  createdAt: string;
}

/** The lowest residual reached, and WHICH mitigation reached it. */
export interface LowestResidual extends RiskScore {
  mitigationId: number;
}

export interface RiskResidual {
  mitigations: number;
  done: number;
  abandoned: number;
  /** PLANNED or IN_PROGRESS: work somebody still owes. */
  outstanding: number;
  reScored: number;
  partiallyReScored: number;
  notReScored: number;
  /** DONE, and nobody re-scored it. The gap that makes a register read better than it is. */
  doneNotReScored: number;
  /**
   * Non-null only when nothing is outstanding, at least one mitigation is DONE and every DONE
   * one has been re-scored. Otherwise null with the reason in `notes` — show the reason, never
   * a dash. It sits BESIDE the risk's own score and never replaces it.
   */
  lowest: LowestResidual | null;
}

export interface RiskSummary {
  id: number;
  riskNumber: string;
  kind: RiskKind;
  title: string;
  failureMode: string;
  effect: string;
  status: RiskStatus;
  score: RiskScore;
  part: PartRef | RedactedRef | null;
  requirement: RiskRequirementRef | null;
  project: MaybeProjectRef | null;
  owner: UserRef | null;
  mitigationCount: number;
  /** The values the sort used, in the order `ordering` names them. */
  sortKey: { severity: number; rpn: number; occurrence: number };
  createdAt: string;
}

export interface RiskDetail extends RiskSummary {
  cause: string | null;
  /**
   * The risk's own free-text note, served under a different name (rule RK6). `notes` on these
   * responses is the machine's account of what the ANSWER is missing; this is what a person
   * typed about the risk. **The request body calls it `notes`.**
   */
  remarks: string | null;
  createdBy: UserRef;
  updatedAt: string;
  mitigations: Mitigation[];
  residual: RiskResidual;
  notes: string[];
}

export interface RiskRegister {
  items: RiskSummary[];
  total: number;
  page: number;
  pageSize: number;
  /** The sort inputs, in precedence order: severity first. There is no composite score. */
  ordering: string[];
  counts: { redactedParts: number; redactedProjects: number };
  notes: string[];
}

export interface RiskInput {
  kind: RiskKind;
  title: string;
  failureMode: string;
  effect: string;
  cause?: string | null;
  severity: number;
  occurrence: number;
  detection: number;
  partId?: number | null;
  requirementId?: number | null;
  projectId?: number | null;
  ownerId?: number | null;
  /** The risk's own free text. Served back as `remarks` (rule RK6). */
  notes?: string | null;
}

export interface MitigationInput {
  description: string;
  requirementId?: number | null;
  ecnId?: number | null;
  documentId?: number | null;
  residualSeverity?: number | null;
  residualOccurrence?: number | null;
  residualDetection?: number | null;
}

// ---------------------------------------------------------------------------
// SQ — Supplier qualification (backend/src/routes/qualification.ts)
// ---------------------------------------------------------------------------

/** The STORED statuses — decisions a person made. There is no EXPIRED member (rule SQ1). */
export type QualificationStatus = 'QUALIFIED' | 'PROVISIONAL' | 'SUSPENDED' | 'WITHDRAWN';

/** What the stored status MEANS right now, read against the clock. */
export type EffectiveQualificationStatus = QualificationStatus | 'EXPIRED';

/** `NO_EXPIRY` is its own value: an absent expiry is not a distant one (rule SQ3). */
export type ExpiryBucket =
  | 'EXPIRED'
  | 'WITHIN_30_DAYS'
  | 'WITHIN_90_DAYS'
  | 'WITHIN_365_DAYS'
  | 'LATER'
  | 'NO_EXPIRY';

export interface QualificationSupplierRef {
  id: number;
  code: string;
  name: string;
}

export interface Qualification {
  id: number;
  supplier: QualificationSupplierRef;
  scope: string | null;
  /** What a person decided, exactly as stored. */
  status: QualificationStatus;
  /** What it IS now. Differs from `status` for a lapsed QUALIFIED or PROVISIONAL row. */
  effectiveStatus: EffectiveQualificationStatus;
  qualifiedAt: string;
  expiresAt: string | null;
  expired: boolean;
  /** Whole days, NEGATIVE once passed, null when no expiry is recorded. */
  daysRemaining: number | null;
  bucket: ExpiryBucket;
  evidenceDocument: MaybeDocumentRef | null;
  approvedBy: UserRef;
  /** The PERSON'S free text. Not the envelope's `notes` array. */
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface QualificationItem {
  qualification: Qualification;
  notes: string[];
}

export interface QualificationList {
  items: Qualification[];
  total: number;
  page: number;
  pageSize: number;
  redactedEvidenceCount: number;
  /** Open-ended rows `expiring=` left out, across the whole filter. 0 when no filter. */
  openEndedExcluded: number;
  ordering: string[];
  notes: string[];
}

export interface SupplierQualifications extends QualificationList {
  supplier: QualificationSupplierRef;
}

export interface QualificationInput {
  status: QualificationStatus;
  qualifiedAt: string;
  expiresAt?: string | null;
  scope?: string | null;
  evidenceDocumentId?: number | null;
  notes?: string | null;
}

// ---------------------------------------------------------------------------
// RM — Release management: the release record (backend/src/routes/releaseRecord.ts)
// ---------------------------------------------------------------------------

/**
 * One line of the as-released BOM.
 *
 * `pinnedRevision` is read from the line's PIN — the child revision this line was frozen to
 * when the parent was released — and never from today's resolution. That is the entire point
 * of the record (rule RM5): a line resolved live would make an assembly released in March
 * report a child revision released in June, so the document headed "release record" would
 * quietly rewrite itself as the children move on.
 */
export interface AsReleasedLine {
  findNumber: number;
  quantity: number;
  uom: string;
  refDesignators: string | null;
  notes: string | null;
  /** A restricted child keeps its row and loses its identity (rule X4) — render no link. */
  child: PartLink | RedactedRef;
  /** The revision the pin names: null on an unpinned line, and null on a restricted child. */
  pinnedRevision: string | null;
  /**
   * True when the line carries no pin at all.
   *
   * Read THIS rather than `pinnedRevision === null`, which is also null for a restricted child.
   * A withheld revision and a missing pin are different facts, and conflating them reports a
   * release somebody simply cannot fully see as a release that was never frozen.
   */
  unpinned: boolean;
}

/** A document linked to the revision, as the record names it. */
export interface ReleaseRecordDocumentRef {
  id: number;
  docNumber: string;
  title: string;
  category: DocumentCategory;
}

/**
 * GET /revisions/:id/release-record — what the revision WAS at the moment it was released
 * (rule RM5). Every field is a fact of that moment, not of today.
 *
 * 409 unless the revision is RELEASED. A draft has no release to describe, and after a recall
 * (rule RM4) the endpoint deliberately goes back to refusing: the release it described was
 * withdrawn, and a printable record of it would be read as current.
 */
export interface ReleaseRecord {
  part: PartLink & { uom: string };
  revision: {
    id: number;
    revision: string;
    lifecycle: Lifecycle;
    changeNote: string | null;
    releasedAt: string | null;
    effectiveFrom: string | null;
  };
  /**
   * Null on a revision released before the releaser was recorded (rule RM1). Print the absence
   * — the record says so in `notes` — rather than substituting the author or the approver.
   */
  releasedBy: UserContact | null;
  /** Who raised the revision. Carries an email here, unlike `RevisionSummary.createdBy`. */
  createdBy: UserContact;
  bom: AsReleasedLine[];
  /**
   * How many BOM lines carry no pin. It is in the payload — and in the CSV — because an empty
   * or sparse table has two completely different meanings: the revision was released before
   * pinning existed, or the assembly genuinely had nothing in it. Only this count separates
   * "this is the structure that was released" from "the structure was never recorded", so a
   * screen that drops it lets a reader take the second for the first.
   */
  unpinnedLineCount: number;
  signatures: {
    complete: boolean;
    /** Every signature ever executed against this revision, voided ones included. */
    executed: ElectronicSignature[];
    /** Active requirements with no valid signature. */
    outstanding: SignatureMeaning[];
  };
  documents: ReleaseRecordDocumentRef[];
  /** Documents on this revision the caller may not open: counted, never named (rule X4). */
  restrictedDocumentCount: number;
  /**
   * The change order this revision was RELEASED through. Three cases: named, redacted, or
   * `null` — and null means it was released directly, which is a fact about the release rather
   * than a gap in the record.
   *
   * The redacted node carries `ecnNumber` ONLY — no `partNumber` or `name`, unlike the shared
   * `RedactedEcnRef` — because the server builds this one as a literal instead of spreading the
   * REDACTED constant. Mirrored as the wire actually looks, so nothing reads a field that is
   * not sent. It also carries no `status`: an ECN's state is real data about a hidden item.
   */
  ecn:
    | { id: number; ecnNumber: string }
    | { redacted: true; id: null; ecnNumber: 'Restricted' }
    | null;
  /** What this record could not state completely. Always render it. */
  notes: string[];
}

// ---------------------------------------------------------------------------
// PS — Part stages (backend/src/routes/partStages.ts)
// ---------------------------------------------------------------------------

export type PartStageCheckKind =
  | 'HAS_RELEASED_REVISION'
  | 'BOM_CHILDREN_RELEASED'
  | 'REQUIRED_ATTRIBUTES'
  | 'DOCUMENT_PRESENT'
  | 'COMPLIANCE_DECLARED'
  | 'NO_OPEN_NCR';

export interface StageCheckDef {
  kind: PartStageCheckKind;
  /** False means the check is shown but does not stop the move. */
  blocking: boolean;
  documentCategory: DocumentCategory | null;
  regulation: Regulation | null;
}

/** A check run against one part. `detail` says what is wrong; null when it passes. */
export interface StageCheck extends StageCheckDef {
  ok: boolean;
  detail: string | null;
}

export interface StageApprovalDef {
  name: string;
  rule: WorkflowRule;
  role: Role | null;
  users: UserRef[];
}

export interface PartStageDef {
  id: number;
  name: string;
  releasesAllowed: boolean;
  fromAnyStage: boolean;
  partCount: number;
  checks: StageCheckDef[];
  approvals: StageApprovalDef[];
}

export interface PartTrack {
  id: number;
  name: string;
  description: string | null;
  active: boolean;
  categories: PartCategory[];
  stages: PartStageDef[];
  /** Parts in this track's categories that are not on any track. */
  unplacedCount: number;
}

export interface StageRef {
  id: number;
  name: string;
}

export type PartStageMoveKind = 'START' | 'ADVANCE' | 'RETURN' | 'SET' | 'REMOVE';
export type PartStageMoveStatus = 'PENDING' | 'COMPLETED' | 'REJECTED' | 'WITHDRAWN';

export interface PartStageMoveEntry {
  id: number;
  kind: PartStageMoveKind;
  status: PartStageMoveStatus;
  track: string;
  from: string | null;
  to: string | null;
  by: UserRef;
  reason: string | null;
  at: string;
  /** Who approved or rejected it, with what they wrote. */
  decisions: { user: UserRef; decision: 'APPROVED' | 'REJECTED'; comment: string | null }[];
}

export interface PartStageView {
  track: { id: number; name: string } | null;
  stages: (StageRef & { releasesAllowed: boolean })[];
  current: (StageRef & { enteredAt: string; releasesAllowed: boolean }) | null;
  /** Entry checks of the current stage that are not met now. */
  unmet: StageCheck[];
  next: {
    stage: StageRef;
    checks: StageCheck[];
    approvals: StageApprovalDef[];
    ready: boolean;
  } | null;
  /** Later stages reachable without going through the ones between. */
  shortcuts: StageRef[];
  pending: {
    toStage: string;
    requestedBy: UserRef;
    requestedAt: string;
    reason: string | null;
    /** Approved, and waiting only for a check that has since failed. */
    approved: boolean;
    waitingFor: UserRef[];
    myTaskId: number | null;
    canWithdraw: boolean;
    steps: {
      name: string;
      rule: WorkflowRule;
      current: boolean;
      decisions: {
        user: UserRef;
        decision: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SKIPPED';
        comment: string | null;
        decidedAt: string | null;
      }[];
    }[];
  } | null;
  history: PartStageMoveEntry[];
  startable: { id: number; name: string; suggested: boolean }[];
  canMove: boolean;
  canAdminister: boolean;
}
