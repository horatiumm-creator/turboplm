/**
 * Reading a bill of materials out of a spreadsheet.
 *
 * This file is the part that has to be right: everything in it is pure, and everything the
 * importer DECIDES happens here. The routes around it add parts and BOM lines; they do not
 * get to re-interpret the file. A BOM import that quietly mis-reads one row does not fail —
 * it produces a product structure that is wrong in a way nobody notices until something is
 * built from it, so the whole design is "refuse, and say which line".
 *
 * TWO SHAPES, because real exports come in two and the difference is not cosmetic:
 *
 *   INDENTED      a level column, each row a child of the nearest row one level above it.
 *                 This is what CAD and other PLM systems export, and it is the only shape
 *                 that carries a multi-level structure in a flat file. Levels may be plain
 *                 depths (1, 2, 2, 3) or outline codes (1, 1.1, 1.2, 1.2.1); the outline
 *                 form is just a depth written with dots, so it reduces to the same thing.
 *   PARENT_CHILD  an explicit parent column. Unambiguous, order-independent, and what you
 *                 get out of a database rather than a drawing.
 *
 * The shape is DETECTED rather than asked for, because the person holding the file knows
 * what their BOM is, not what shape their exporter chose. When both a parent column and a
 * level column are present, parent wins: it states the structure instead of implying it.
 *
 * WHY THE FIRST ROW IS SPECIAL. A CAD export of an assembly's BOM usually includes the
 * assembly itself as row 1, at level 1, with the components at level 2. Import that naively
 * and the assembly becomes a component of itself — which the cycle check then refuses, so
 * the user sees "cyclic structure" for a file that is perfectly ordinary. `targetPartNumber`
 * exists so that row can be recognised and consumed as the root. It is matched on the part
 * number and nothing else: a single shallowest row that does NOT match is a component with
 * children, which is also perfectly ordinary, and guessing between the two would be worse
 * than either.
 *
 * WHAT IS NOT DECIDED HERE: whether a part number exists in this organisation, whether a
 * part may be read or written by this user, and whether an edge would close a cycle through
 * structure that is already in the database. All three need the database, and all three are
 * the caller's job. `planBomImport` reports the file's own problems and hands back the edges
 * it wants; it never claims they are legal.
 */
import { PartCategory } from '@prisma/client';
import { canonicalCategory, canonicalUom, normalizeColumnKey } from './catalogParse';

// ---------------------------------------------------------------------------
// Fields and mapping
// ---------------------------------------------------------------------------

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

export const BOM_IMPORT_FIELDS: BomImportField[] = [
  'level',
  'parentPartNumber',
  'childPartNumber',
  'quantity',
  'uom',
  'findNumber',
  'refDesignators',
  'notes',
  'name',
  'description',
  'category',
];

export type BomImportFieldMap = Partial<Record<BomImportField, string>>;

/**
 * Header spellings, most specific first within each field.
 *
 * The keys are already normalised — lower-case, punctuation and whitespace removed, the same
 * way `normalizeColumnKey` normalises a file's own headers — so "Mfr. Part No" and
 * "mfr part no" are one spelling.
 *
 * THE INVARIANT THAT KEEPS A FILE FROM BEING READ INSIDE OUT is that no spelling appears
 * under two fields. "Parent Part Number" normalises to `parentpartnumber`, which only
 * `parentPartNumber` claims, so it cannot be taken by `childPartNumber` no matter what order
 * the fields are resolved in — and a parent column read as the child inverts the entire BOM
 * with no error anywhere. The disjointness is asserted directly in the tests rather than
 * argued here, because it is a property of this table that a later addition could break by
 * accident; the resolution order below is then only a deterministic tiebreak, and would
 * become load-bearing the moment the lists did overlap.
 */
export const BOM_HEADER_ALIASES: Record<BomImportField, string[]> = {
  // "item" and "pos" are outline/position columns in European exports, and both carry the
  // level when written as 1.1.2. Listed after the explicit level words.
  level: ['level', 'lvl', 'bomlevel', 'indentlevel', 'indent', 'depth', 'stufe', 'niveau'],
  parentPartNumber: [
    'parentpartnumber',
    'parentpart',
    'parentnumber',
    'parentpn',
    'parent',
    'assembly',
    'assemblypartnumber',
    'parentitem',
    'usedin',
  ],
  childPartNumber: [
    'childpartnumber',
    'childpart',
    'componentpartnumber',
    'component',
    'componentnumber',
    'childpn',
    'partnumber',
    'partno',
    'partnum',
    'pn',
    'itemnumber',
    'number',
    'part',
    /*
     * MPN BEFORE SKU, and both of them here, because the refusal this field raises tells the
     * user to add "the part number (or the manufacturer part number you buy against)" — and
     * until these spellings existed, a user who did exactly that was refused a second time
     * while a Digi-Key order code in the same export was silently promoted to the part number.
     * Aliases are tried in order, so listing the manufacturer's spellings first is what decides
     * an export carrying both. `catalogParse.ts` already knew these; only this table did not.
     */
    'mpn',
    'manufacturerpartnumber',
    'manufacturerpartnumber1',
    'mfrpartnumber',
    'manufacturerpart',
    'sku',
    'artikelnummer',
    'teilenummer',
  ],
  // 'qnty' is bom_csv_grouped_by_value_with_fp.py, which spells it differently from the other
  // scripts in the same KiCad directory.
  quantity: [
    'quantity',
    'qty',
    'qnty',
    'qtyper',
    'qtyperassembly',
    'quantityper',
    'menge',
    'anzahl',
    'qte',
  ],
  uom: ['uom', 'um', 'unit', 'units', 'unitofmeasure', 'measure', 'einheit'],
  findNumber: ['findnumber', 'findno', 'find', 'itemno', 'item', 'position', 'pos', 'seq', 'line'],
  refDesignators: [
    'refdesignators',
    'referencedesignators',
    'referencedesignator',
    'refdes',
    'designators',
    'designator',
    'reference',
    // Schematic capture spells this four ways, and one tool accounts for all four: KiCad's CLI
    // labels the column "Refs", its GUI presets "Reference", and the python scripts it still
    // ships write "Reference(s)" or "Ref". Altium's "Designator" is already above.
    'references',
    'refs',
    'ref',
  ],
  notes: ['notes', 'note', 'comment', 'comments', 'remark', 'remarks', 'bemerkung'],
  name: ['name', 'partname', 'title', 'bezeichnung'],
  description: ['description', 'desc', 'descr', 'partdescription', 'beschreibung'],
  category: ['category', 'type', 'parttype', 'class', 'classification'],
};

/**
 * Spellings a chosen profile reads differently from everybody else.
 *
 * These are NOT in `BOM_HEADER_ALIASES`, and that is the point. The alias table carries one
 * meaning per spelling — a test asserts no spelling appears under two fields, because a column
 * read as two different things is how a file gets imported inside out — so a spelling whose
 * meaning depends on which tool wrote the file cannot live there at all. It lives here, is
 * applied only when the user has named the tool, and wins over the generic table for that run.
 *
 * ALTIUM'S "Comment" IS THE COMPONENT VALUE, NOT A REMARK. It holds "10k", "100nF", "STM32F407".
 * Read generically it lands in `notes`, which is where `comment` points for every spreadsheet
 * that ever used the word in its ordinary sense — so every Altium import silently filed the one
 * column that says what the component IS as a free-text note, and the created part was left
 * named after its part number with nothing describing it. Mapped to `name` it is what the part
 * is called, which for a passive is exactly its value.
 *
 * KICAD'S "Value" is the same field under a different label, and is likewise not a price.
 *
 * `Description`, where a file has one, still wins for `description` through the generic table:
 * an Altium export carries both, and "Resistor 10k 1% 0603" is the better description while
 * "10k" is the better name.
 */
export const PROFILE_HEADER_OVERRIDES: Record<
  BomImportProfile,
  Partial<Record<BomImportField, string[]>>
> = {
  GENERIC: {},
  KICAD: { name: ['value'] },
  ALTIUM: { name: ['comment'] },
};

/**
 * Guess which column is which.
 *
 * A field is only claimed by a column no earlier field has taken, so the specific-before-
 * general ordering inside `HEADER_ALIASES` is what keeps "Parent Part Number" out of
 * `childPartNumber` — and `parentPartNumber` is therefore resolved BEFORE it in the field
 * order below. The caller can override any of it; this only has to be right often enough
 * that the mapping screen is a confirmation rather than a form.
 */
export function detectBomFieldMap(
  columns: string[],
  rows?: BomImportSourceRow[],
  profile: BomImportProfile = 'GENERIC'
): BomImportFieldMap {
  const byKey = new Map<string, string>();
  for (const column of columns) {
    const key = normalizeColumnKey(column);
    if (key !== '' && !byKey.has(key)) byKey.set(key, column);
  }

  const map: BomImportFieldMap = {};
  const taken = new Set<string>();
  /*
   * The profile's spellings are claimed first, and are then WITHHELD from the generic pass.
   *
   * Claiming first is not enough on its own. `comment` mapped to `name` still leaves the same
   * column sitting in `notes`'s alias list, and `notes` is resolved before `name` — so without
   * the withholding set, `notes` takes the column, `taken` blocks `name` from it, and the
   * override silently does nothing at all. Both halves are load-bearing.
   */
  const withheld = new Set<string>();
  for (const [field, spellings] of Object.entries(PROFILE_HEADER_OVERRIDES[profile])) {
    for (const alias of spellings) {
      withheld.add(alias);
      const column = byKey.get(alias);
      if (column === undefined || taken.has(column)) continue;
      if (map[field as BomImportField] !== undefined) continue;
      map[field as BomImportField] = column;
      taken.add(column);
    }
  }
  // A fixed order so the result is deterministic, specific fields first. It is a tiebreak,
  // not a guard: see the disjointness invariant on BOM_HEADER_ALIASES.
  const order: BomImportField[] = [
    'level',
    'parentPartNumber',
    'childPartNumber',
    'quantity',
    'uom',
    'findNumber',
    'refDesignators',
    'notes',
    'description',
    'name',
    'category',
  ];
  for (const field of order) {
    if (map[field] !== undefined) continue;
    for (const alias of BOM_HEADER_ALIASES[field]) {
      if (withheld.has(alias)) continue;
      const column = byKey.get(alias);
      if (column !== undefined && !taken.has(column)) {
        map[field] = column;
        taken.add(column);
        break;
      }
    }
  }

  /*
   * "Item" and "Pos" are a find number in one export and the outline level in another, and
   * the header alone cannot tell you which — so when no level column was found, the COLUMN'S
   * OWN VALUES decide. An outline code is the only unambiguous evidence there is, and it is
   * required: a column of plain 1, 2, 3 is equally a find number and a flat one-level BOM,
   * and reclassifying on that would turn every parts list with an Item column into a BOM
   * whose every row hangs off the target. Left alone, shape detection finds no structure and
   * the user maps the column themselves, which is the recoverable half of the ambiguity.
   */
  if (map.level === undefined && map.findNumber !== undefined && rows && rows.length > 0) {
    const column = map.findNumber;
    /*
     * TWO outline-shaped cells, not one.
     *
     * A find-number column legitimately holds a hyphenated position — "3-1" for the first
     * sub-position of item 3 — and a single one of those used to be enough to promote the
     * whole column to `level`, at which point `detectLevelConvention` read every bare integer
     * as depth 1 and the flat parts list silently acquired a parent/child structure that
     * nobody asked for and nothing reported. A genuine outline column has at least two
     * multi-segment codes, because any assembly with two children at depth two produces them.
     * A real outline column with exactly one such code stays a find number here and is
     * recovered by mapping the column by hand, which is the direction that fails loudly.
     */
    const outlineCells = rows.filter((row) =>
      /^\d+(?:[.\-]\d+)+[.\-]?$/.test((cell(row, { level: column }, 'level') ?? '').trim())
    ).length;
    if (outlineCells >= 2) {
      map.level = column;
      delete map.findNumber;
    }
  }

  return map;
}

/**
 * Which tool wrote the file.
 *
 * `GENERIC` is every mechanical BOM and the only value the detector may reach on its own. The
 * ECAD profiles are CHOSEN by the user in the import dialog, and that is the whole reason they
 * are allowed to do things the detector refuses to guess — see `detectBomShape` for the one
 * that matters. A profile changes two things and nothing else: which column spellings mean
 * what, and that a file with no structure column is read as one flat level under the target.
 */
export type BomImportProfile = 'GENERIC' | 'KICAD' | 'ALTIUM';

export type BomImportShape = 'INDENTED' | 'PARENT_CHILD' | 'FLAT';

/**
 * Which shape the mapping describes.
 *
 * Parent beats level when both are mapped: a stated parent cannot be misread, while a level
 * has to be interpreted against the rows around it. A file with neither is not a structure
 * at all, which the caller reports rather than guessing a flat one-level BOM — a list of
 * parts with no parent is what the CATALOG importer is for.
 */
export function detectBomShape(
  map: BomImportFieldMap,
  profile: BomImportProfile = 'GENERIC'
): BomImportShape | null {
  if (map.parentPartNumber) return 'PARENT_CHILD';
  if (map.level) return 'INDENTED';
  /*
   * FLAT IS ASKED FOR, NEVER INFERRED, and that distinction is the whole reason the profile is
   * a parameter here rather than another thing read off the columns.
   *
   * The refusal above is deliberate and argued at length: a parts list with no parent could be
   * a flat one-level BOM or a catalog, the file cannot say which, and guessing wrong gives
   * every row a parent nobody asked for. None of that changes. What changes is who is asking.
   * A schematic capture tool exports exactly one level by construction — there is no deeper
   * structure in a netlist to lose — and the parent is not being guessed at all: it is the
   * revision in the URL. So the ambiguity the refusal protects against does not exist once the
   * user has said "this came out of KiCad", and the cost of the refusal is that the commonest
   * BOM in electronics cannot be imported at all.
   *
   * A parent or level column still wins, on the chance that someone has added one by hand.
   */
  if (profile !== 'GENERIC') return 'FLAT';
  return null;
}

/**
 * How many placements a reference designator cell describes.
 *
 * `"R1, R2, R3"` is three resistors, and in an export with no quantity column it is the only
 * statement of quantity the row makes. Separators are comma, semicolon and whitespace, because
 * all three occur: KiCad's grouped CSV writes `"R1,R2,R3"`, its XSL variants write `"R1, R2"`,
 * and Altium's default is comma-space. Returns 0 for a cell that names nothing, so the caller
 * can tell "no designators" from "one designator" rather than defaulting a blank to 1.
 */
/**
 * The column that says a placement is not to be populated, and which way round it reads.
 *
 * Two polarities, because the two tools chose opposite ones. KiCad writes a `DNP` column whose
 * cell is the literal string "DNP" when set and empty otherwise, so a value means do-not-place.
 * Altium's term is "Not Fitted" and its default export simply OMITS those rows — the column only
 * appears when the user turns on "Show Not Fitted", and then it is called `Fitted` and a value
 * means the opposite. Reading one with the other's polarity inverts the whole file: every part
 * that should be placed is dropped and every part that should not is kept.
 */
const FITMENT_COLUMNS: { alias: string; skipWhenTruthy: boolean }[] = [
  { alias: 'dnp', skipWhenTruthy: true },
  { alias: 'donotplace', skipWhenTruthy: true },
  { alias: 'donotpopulate', skipWhenTruthy: true },
  { alias: 'dnf', skipWhenTruthy: true },
  { alias: 'notfitted', skipWhenTruthy: true },
  { alias: 'excludefrombom', skipWhenTruthy: true },
  { alias: 'fitted', skipWhenTruthy: false },
];

/**
 * The find number a line will actually be given, and the ONE place that decides it.
 *
 * Shared by the preview and the write because they disagreed: the preview reported the file's
 * own value while the write silently replaced a value already taken on that revision, so an
 * import of a row whose `Item` is 10 into a revision that already has a 10 was previewed as 10
 * and written as 20. The find number is the importer's least important column — it orders a
 * printed BOM and nothing structural depends on it, which is why a collision is absorbed rather
 * than refused (and why it must not refuse here either) — but a preview the user approves has to
 * state what will be written, and a number quietly changed after approval is exactly the kind of
 * difference that makes the preview worth less than no preview at all.
 *
 * MUTATES `taken`, so successive calls for the same revision do not hand out the same number
 * twice. Callers pass the set for the revision being written, which for a REPLACE of the target
 * is empty — those lines are deleted before any of this runs.
 */
export function allocateFindNumber(taken: Set<number>, requested: number | null): number {
  if (requested !== null && !taken.has(requested)) {
    taken.add(requested);
    return requested;
  }
  let next = 10;
  for (const used of taken) if (used >= next) next = Math.floor(used / 10) * 10 + 10;
  while (taken.has(next)) next += 10;
  /*
   * Never hand back something the column cannot hold. `parseFindNumber` caps what a FILE can
   * ask for, but rows already in the database were written before that cap existed, and one
   * sitting near the int4 ceiling would push the next multiple of ten past it — a 500 on an
   * import that merely had the bad luck to follow it. Falling back to the lowest free number
   * gives up the tidy multiples of ten, which is the right thing to give up.
   */
  if (next > FIND_NUMBER_MAX) {
    next = 1;
    while (taken.has(next) && next < FIND_NUMBER_MAX) next += 1;
  }
  taken.add(next);
  return next;
}

/**
 * EVERY fitment column the file has, not just the first.
 *
 * KiCad emits `${EXCLUDE_FROM_BOM}` alongside `${DNP}` — two columns, two different reasons a
 * position is not stuffed — and taking only the first left the second ignored without a word.
 * Which one won was decided by the order of the table above rather than by anything in the
 * file, so a row the user had marked excluded from the BOM was imported as a component the
 * assembly needs. Reading all of them costs nothing: a row is not fitted if ANY of its fitment
 * cells says so, and an empty cell says nothing in either polarity (`isNotFittedCell` returns
 * false for it), so a column an export leaves blank cannot drop a row by itself.
 */
export function findFitmentColumns(
  columns: string[]
): { column: string; skipWhenTruthy: boolean }[] {
  const byKey = new Map<string, string>();
  for (const column of columns) {
    const key = normalizeColumnKey(column);
    if (key !== '' && !byKey.has(key)) byKey.set(key, column);
  }
  const found: { column: string; skipWhenTruthy: boolean }[] = [];
  for (const { alias, skipWhenTruthy } of FITMENT_COLUMNS) {
    const column = byKey.get(alias);
    if (column !== undefined) found.push({ column, skipWhenTruthy });
  }
  return found;
}

/** Cells that state fitment outright, whatever the column is called. */
const SAYS_NOT_FITTED = new Set([
  'dnp',
  'dnf',
  'notfitted',
  'donotplace',
  'donotpopulate',
  // KiCad writes this into `${EXCLUDE_FROM_BOM}`, which it emits beside `${DNP}`.
  'excluded',
  'exclude',
  'excludefrombom',
]);
const SAYS_YES = new Set(['yes', 'y', 'true', '1', 'x']);
const SAYS_NO = new Set(['no', 'n', 'false', '0']);

/**
 * Does this cell say the placement is not populated?
 *
 * A cell that states its own meaning — "DNP", "Not Fitted", "Fitted" — is read as what it says
 * and the column's polarity is not consulted, because a value that names itself cannot be
 * inverted by a header. Only a bare yes/no falls back to polarity.
 *
 * An empty or unrecognised cell reads as FITTED. That is the conservative direction: keeping a
 * row the file did not clearly exclude leaves a visible line the user can delete, while
 * dropping one leaves nothing to notice. KiCad's fitted rows are blank in this column, so blank
 * is also the common case rather than an edge.
 */
export function isNotFittedCell(value: string, skipWhenTruthy: boolean): boolean {
  const key = normalizeColumnKey(value);
  if (key === '') return false;
  if (SAYS_NOT_FITTED.has(key)) return true;
  if (key === 'fitted') return false;
  if (SAYS_YES.has(key)) return skipWhenTruthy;
  if (SAYS_NO.has(key)) return !skipWhenTruthy;
  /*
   * AN UNRECOGNISED CELL LEAVES THE ROW IN. Do not change this to `skipWhenTruthy`.
   *
   * It was, briefly, on the argument that any text in a do-not-place column is a flag. The
   * argument was wrong twice over. It is unnecessary: the case that motivated it — KiCad's
   * `Exclude from BOM`, whose cells read "Excluded" — is handled by `SAYS_NOT_FITTED` above,
   * which returns before this line. And it is harmful: eighteen ordinary cell values that had
   * always imported began silently dropping their row, 'n/a' and 'na' and 'none' and 'tbd' and
   * a bare date among them, as did any number but 0 and 1 — so '2' dropped while '0' kept, and
   * '0.0' dropped while '0' kept, because `normalizeColumnKey` strips the point. A row lost
   * this way is lost quietly: the count says a position went, never which.
   *
   * Dropping a row is not the cautious direction here. An unrecognised value means the file is
   * saying something this vocabulary does not know, and the honest answer to that is to import
   * the row and let a human see it, not to decide it meant "do not place".
   */
  return false;
}

/**
 * A designator range, as EDA tools print it: `R1-R4`, `C13..C15`, `C29–C31`.
 *
 * MUST STAY IN STEP WITH `countRefDesignators` in frontend/src/components/part/BomTab.tsx, which
 * is the same algorithm for the BOM table's quantity-versus-designators warning. If this counter
 * read `C13-C15` as one component and that one read it as three, the importer would write a line
 * whose own quantity the UI then warns about — a complaint about a line the importer just made,
 * which is not a disagreement the user can act on. The KiCad CLI collapses runs with a `-` by
 * default, so range cells are the common input here, not an exotic one.
 */
const DESIGNATOR_RANGE = /^([A-Za-z]+)(\d+)(?:-|\.\.|–)([A-Za-z]+)?(\d+)$/;

/**
 * The designators in a cell, as written.
 *
 * Dash forms are normalised BEFORE splitting so `R1 - R4` stays one token instead of becoming
 * three. Comma, semicolon and whitespace all separate, because all three occur: the KiCad CLI
 * writes `"C3,C5,C7"`, its python scripts `", ".join(...)`, and Altium comma-space.
 */
function splitDesignators(value: string): string[] {
  return value
    .replace(/\s*(-|\.\.|–)\s*/g, '$1')
    .split(/[,;\s]+/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

/**
 * Merge the designators of two rows that turned out to be the same part.
 *
 * Order is the file's, because the file's order is the schematic's and sorting "R1, R2, R10"
 * into "R1, R10, R2" helps nobody. Repeats are dropped case-insensitively: a designator names
 * one placement on one board, so the same one twice is a fault in the export rather than two
 * components, and silently doubling it would make the designator list disagree with the
 * quantity beside it. Comparison is case-insensitive but the FIRST spelling is what is kept.
 */
export function joinDesignators(a: string | null, b: string | null): string | null {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of [a, b]) {
    if (value === null) continue;
    for (const trimmed of splitDesignators(value)) {
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(trimmed);
    }
  }
  return out.length === 0 ? null : out.join(', ');
}

export function countDesignators(value: string | null): number {
  if (value === null) return 0;
  let total = 0;
  for (const token of splitDesignators(value)) {
    const match = DESIGNATOR_RANGE.exec(token);
    if (match) {
      const [, prefix, startText, endPrefix, endText] = match;
      const start = Number(startText);
      const end = Number(endText);
      // Both ends must name the same series and run forwards, or it is not a range.
      if ((!endPrefix || endPrefix.toUpperCase() === prefix.toUpperCase()) && end > start) {
        total += end - start + 1;
        continue;
      }
    }
    total += 1;
  }
  return total;
}

// ---------------------------------------------------------------------------
// Cell readers
// ---------------------------------------------------------------------------

/**
 * How a level column spells its depths.
 *
 * A PROPERTY OF THE COLUMN, not of the cell, and that distinction is the whole reason this
 * type exists. In an outline column the second top-level item is written `2` — one segment,
 * depth 1 — while in a plain column `2` is depth 2. Read cell by cell, `2` is unanswerable;
 * read column by column it is never in doubt, because a file does not mix the two.
 *
 * Getting it wrong is silent and total: a top-level sub-assembly read as depth 2 becomes a
 * child of the assembly above it, the import succeeds, and the BOM is wrong by one whole
 * level with nothing logged.
 */
export type LevelConvention = 'PLAIN' | 'OUTLINE';

const OUTLINE_CELL = /^\d+(?:[.\-]\d+)+[.\-]?$/;

/** OUTLINE as soon as any cell carries a separator; a file does not mix the two. */
export function detectLevelConvention(values: string[]): LevelConvention {
  return values.some((value) => OUTLINE_CELL.test(value.trim())) ? 'OUTLINE' : 'PLAIN';
}

/**
 * A depth from a level cell, read in the column's own convention.
 *
 * `1.1.2` is depth 3 because it is three segments, not because of its value — reading it as
 * the number 1.12 would order the whole BOM wrongly and raise nothing. A trailing separator
 * ("1.1.") is tolerated; exporters emit it.
 */
export function parseLevel(raw: string, convention: LevelConvention): number | null {
  const text = raw.trim();
  if (text === '') return null;
  if (convention === 'OUTLINE') {
    if (!/^\d+(?:[.\-]\d+)*[.\-]?$/.test(text)) return null;
    return text.replace(/[.\-]$/, '').split(/[.\-]/).length;
  }
  if (/^\d+$/.test(text)) {
    const value = Number(text);
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  // A separator in a column detected as PLAIN cannot happen via `detectLevelConvention`,
  // but a caller-supplied convention can be wrong; an outline code still reads as one.
  if (OUTLINE_CELL.test(text)) return text.replace(/[.\-]$/, '').split(/[.\-]/).length;
  return null;
}

/**
 * A quantity from a human-written cell.
 *
 * Thousands separators are stripped and a comma decimal is accepted, because a European
 * export writes 1.234,5 for what a US one writes as 1,234.5 — but only when the two cannot
 * both be read as the same number. A cell this cannot resolve is a problem on its row, never
 * a silent 1: a BOM whose quantities default to 1 is worse than one that fails to import.
 */
export type NumberConvention = 'DOT_DECIMAL' | 'COMMA_DECIMAL' | 'UNKNOWN';

/** A lone separator with exactly three digits after it. 1.500 is 1500 or 1.5 and nothing else. */
const AMBIGUOUS_GROUP = /^-?\d{1,3}[.,]\d{3}$/;

/**
 * Which separator this column uses for the decimal point.
 *
 * A PROPERTY OF THE COLUMN, for the same reason the level convention is: `1.500` alone is
 * genuinely two numbers, and no rule applied to it in isolation can be right. Read across the
 * column it is almost always settled, because a real file contains at least one quantity that
 * can only be read one way — `2,5` or `0.75` or `1.234,5`.
 *
 * Only unambiguous cells vote. A lone separator followed by exactly three digits is the
 * ambiguous shape itself and is evidence of nothing.
 */
export function detectNumberConvention(values: string[]): NumberConvention {
  let dot = 0;
  let comma = 0;
  for (const raw of values) {
    const text = raw.trim().replace(/\s|\u00a0/g, '');
    if (text === '') continue;
    const hasComma = text.includes(',');
    const hasDot = text.includes('.');
    if (hasComma && hasDot) {
      // Both present: the last one is the decimal point, and that settles the file.
      if (text.lastIndexOf(',') > text.lastIndexOf('.')) comma += 1;
      else dot += 1;
      continue;
    }
    if (AMBIGUOUS_GROUP.test(text)) continue;
    if (hasComma) comma += 1;
    else if (hasDot) dot += 1;
  }
  if (dot > comma) return 'DOT_DECIMAL';
  if (comma > dot) return 'COMMA_DECIMAL';
  return 'UNKNOWN';
}

/**
 * True when this cell cannot be read without knowing the column's convention.
 *
 * The caller reports these rather than guessing, which is what the contract below promises:
 * an unresolvable cell is a problem on its row, never a silent number. Silently reading a
 * German `1.500` as 1.5 understates a purchased-part rollup by a factor of a thousand and
 * nothing anywhere says so.
 */
export function isAmbiguousQuantity(raw: string, convention: NumberConvention): boolean {
  if (convention !== 'UNKNOWN') return false;
  return AMBIGUOUS_GROUP.test(raw.trim().replace(/\s|\u00a0/g, ''));
}

/**
 * A quantity from a human-written cell, read in the column's convention.
 *
 * Thousands separators are stripped and a decimal comma accepted. With both separators
 * present the LAST is the decimal one, which needs no convention. With one separator and
 * exactly three digits after it, the convention decides — and when the column never settled
 * on one, `isAmbiguousQuantity` tells the caller to refuse the row instead of picking.
 */
export function parseQuantity(
  raw: string,
  convention: NumberConvention = 'UNKNOWN'
): number | null {
  let text = raw.trim();
  if (text === '') return null;
  text = text.replace(/\s|\u00a0/g, '');
  const hasComma = text.includes(',');
  const hasDot = text.includes('.');
  if (hasComma && hasDot) {
    // The LAST separator is the decimal one; the other is grouping.
    text =
      text.lastIndexOf(',') > text.lastIndexOf('.')
        ? text.replace(/\./g, '').replace(',', '.')
        : text.replace(/,/g, '');
  } else if (hasComma) {
    // Grouping if the column reads commas as thousands, or — with no convention — if it has
    // exactly three digits after it, which is what an exporter writing "1,000" meant.
    const grouping =
      convention === 'DOT_DECIMAL' || (convention === 'UNKNOWN' && AMBIGUOUS_GROUP.test(text));
    text = grouping ? text.replace(/,/g, '') : text.replace(',', '.');
  } else if (hasDot && convention === 'COMMA_DECIMAL') {
    // A European column: the dot is grouping, so 1.500 is fifteen hundred.
    text = text.replace(/\./g, '');
  }
  // A leading minus is READ rather than rejected, so a negative cell is reported as the
  // number it is ("-2 is not a usage") instead of as unparseable text.
  if (!/^-?\d*\.?\d+$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/**
 * `BomLine.findNumber` is a Postgres `int4`, and the allocator adds ten to the highest it finds,
 * so the largest value that can be STORED is not the largest that can be stored SAFELY.
 *
 * Ten short of the int4 ceiling leaves exactly the room `allocateFindNumber` needs for the next
 * one up.
 */
const FIND_NUMBER_MAX = 2_147_483_647 - 10;

function parseFindNumber(raw: string): number | null {
  const text = raw.trim();
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  /*
   * Out of range is UNREADABLE, like a cell of "abc", and the caller refuses the file over it.
   *
   * `Number.isSafeInteger` alone let a column of 3000000000 through to a column that cannot
   * hold it: the apply came back as a 500 from a Prisma conversion error after a preview that
   * said ok. It poisoned the next row as well, because the seeding loop in `allocateFindNumber`
   * starts from the highest number it has seen — so an unrelated row with an EMPTY find-number
   * cell was handed 3000000010.
   *
   * Returning null puts it through the same path as any other unreadable find number, which
   * names the row and the reason. Silently treating it as absent was the alternative, and is
   * worse: the file states a number, and quietly substituting a different one is the thing the
   * preview exists to prevent.
   */
  if (!Number.isSafeInteger(value) || value <= 0 || value > FIND_NUMBER_MAX) return null;
  return value;
}

// ---------------------------------------------------------------------------
// Normalising a row
// ---------------------------------------------------------------------------

export interface BomImportSourceRow {
  /** The row's line number in the file, 1-based and counting the header. For messages. */
  line: number;
  values: Record<string, string>;
}

export interface BomImportProblem {
  line: number | null;
  message: string;
}

export interface BomImportEdge {
  line: number;
  parentPartNumber: string | null;
  childPartNumber: string;
  quantity: number;
  uom: string | null;
  findNumber: number | null;
  /**
   * False when the file marked this position as not populated.
   *
   * These rows used to be dropped, because a BOM line could not say that its position was
   * empty and importing one as ordinary asserted the assembly needed the part. Now that
   * `BomLine.fitted` exists the row is kept, so the designators that say WHICH footprint is
   * empty survive the import, and nothing is bought or costed against it.
   */
  fitted: boolean;
  refDesignators: string | null;
  notes: string | null;
}

/** What a part number referenced by the file should become if it has to be created. */
export interface BomImportNewPart {
  partNumber: string;
  name: string;
  description: string | null;
  category: PartCategory | null;
  uom: string | null;
  /** The first line that referenced it, for the message when creating it is refused. */
  line: number;
}

export interface BomImportPlan {
  shape: BomImportShape;
  /**
   * How many not-populated POSITIONS this plan leaves out of the import entirely.
   *
   * Now only the ones with NO PART NUMBER to attach an empty position to — a DNP test point,
   * fiducial or mounting hole. A not-fitted row that names a part is imported as a line with
   * `fitted: false`; see `notFittedImported` below, and `BomLine.fitted` for why both cases
   * used to be dropped together.
   *
   * Zero for every shape but FLAT. Reported in the preview so the count is the user's to accept.
   */
  notFittedSkipped: number;
  /**
   * How many positions this plan imports as deliberately empty.
   *
   * Separate from `notFittedSkipped` because the two ask the user for different things. A
   * skipped position is data the import is throwing away, and the user is being asked to accept
   * the loss. An imported one is a line that will appear on the BOM carrying its designators,
   * excluded from cost and purchasing — nothing is lost, and the count is there so the number of
   * lines written is not a surprise.
   */
  notFittedImported: number;
  /** How the level column was read. Surfaced so the preview can state the assumption. */
  levelConvention: LevelConvention;
  /** How the quantity column's decimal separator was read. */
  numberConvention: NumberConvention;
  /** Every edge the file asks for, in file order. `parentPartNumber: null` means the target. */
  edges: BomImportEdge[];
  /** Every part number the file references, deduplicated, in first-seen order. */
  partNumbers: string[];
  /** Per part number, what to create it as — only consulted for numbers that do not exist. */
  newParts: Map<string, BomImportNewPart>;
  /** The row consumed as the file's own root, when one was recognised. */
  rootLine: number | null;
  problems: BomImportProblem[];
}

function cell(row: BomImportSourceRow, map: BomImportFieldMap, field: BomImportField): string {
  const column = map[field];
  if (column === undefined) return '';
  const direct = row.values[column];
  if (direct !== undefined) return direct;
  // The mapping may name a column by a different spelling of the same header.
  const key = normalizeColumnKey(column);
  for (const [name, value] of Object.entries(row.values)) {
    if (normalizeColumnKey(name) === key) return value;
  }
  return '';
}

const trimmedOrNull = (value: string): string | null => {
  const text = value.trim();
  return text === '' ? null : text;
};

/** Part numbers compare case-insensitively, and an outline prefix is not part of one. */
function partKey(partNumber: string): string {
  return partNumber.trim().toUpperCase();
}

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

export interface PlanBomImportOptions {
  /**
   * The part whose BOM is being imported into. Used for one thing only: recognising a file
   * whose first row IS that assembly, so it becomes the root instead of a child of itself.
   */
  targetPartNumber: string;
  /** Cap on data rows, so a mis-selected 200k-row export fails fast and says why. */
  maxRows?: number;
  /**
   * Which tool wrote the file, as chosen by the user. Defaults to `GENERIC`, so every existing
   * caller keeps the behaviour it had.
   */
  profile?: BomImportProfile;
}

const DEFAULT_MAX_ROWS = 5_000;

/**
 * Read the file into the edges it asks for, and the problems that stop it being applied.
 *
 * Problems are collected rather than thrown, all of them, because a user fixing a
 * spreadsheet wants every bad row in one pass — reporting the first and stopping turns one
 * upload into fifteen.
 */
export function planBomImport(
  rows: BomImportSourceRow[],
  map: BomImportFieldMap,
  options: PlanBomImportOptions
):
  | BomImportPlan
  /*
   * `notFittedSkipped` on the refusal too, so the one case where every row was dropped as not
   * placed can say how many that was — the early return used to discard it, leaving the caller
   * unable to tell the user anything about rows that had silently vanished.
   */
  | { problems: BomImportProblem[]; notFittedSkipped?: number } {
  const profile = options.profile ?? 'GENERIC';
  const shape = detectBomShape(map, profile);
  if (shape === null) {
    return {
      problems: [
        {
          line: null,
          message:
            'No structure column: a bill of materials needs either a level column or a parent ' +
            'part number column. A list of parts with no parent is a catalog import, not a ' +
            'BOM — unless it came out of a schematic tool, which exports one flat level. ' +
            'If this is a KiCad or Altium export, choose that tool above and every row ' +
            'will be read as a component of this assembly.',
        },
      ],
    };
  }
  if (!map.childPartNumber) {
    return {
      problems: [
        {
          line: null,
          message:
            profile === 'GENERIC'
              ? 'No part number column is mapped.'
              : /*
                 * The one thing a schematic export does not come with.
                 *
                 * KiCad's and Altium's default columns identify a component to a BOARD, not to a
                 * part master: a designator says where it goes, Value or Comment says "10k", and
                 * LibRef names a library symbol. None of those is a part number, and guessing one
                 * from a value would merge every 10k resistor in the catalogue into one part. So
                 * the schematic has to carry the number, and this says where to put it rather
                 * than only that it is missing.
                 */
                'No part number column. A schematic export identifies components by designator ' +
                'and value, which say where a part goes and what it is — not which part it is. ' +
                'Add a field to your schematic symbols holding the part number (or the ' +
                'manufacturer part number you buy against), export it as a column, and map it ' +
                'here.',
        },
      ],
    };
  }

  const problems: BomImportProblem[] = [];
  const maxRows = options.maxRows ?? DEFAULT_MAX_ROWS;
  if (rows.length > maxRows) {
    return {
      problems: [
        {
          line: null,
          message: `The file has ${rows.length} rows and the limit is ${maxRows}. Split it, or import the sub-assemblies separately.`,
        },
      ],
    };
  }

  const numberConvention = detectNumberConvention(rows.map((row) => cell(row, map, 'quantity')));

  const levelConvention: LevelConvention =
    shape === 'INDENTED'
      ? detectLevelConvention(rows.map((row) => cell(row, map, 'level')))
      : 'PLAIN';

  const targetKey = partKey(options.targetPartNumber);
  const edges: BomImportEdge[] = [];
  const partNumbers: string[] = [];
  const seenPart = new Set<string>();
  const newParts = new Map<string, BomImportNewPart>();
  let rootLine: number | null = null;

  /** Part numbers whose spec came from their OWN row rather than from a mention as a parent. */
  const describedByOwnRow = new Set<string>();

  /*
   * `ownRow` is the whole point of this parameter.
   *
   * In a parent/child file the parent is named on the CHILD's row, where every other column —
   * Name, Description, UoM, Category — describes the child. Taking the spec from there made
   * the first mention win, so a sub-assembly first seen as somebody's parent was created with
   * the bolt's name and the bolt's category, and its own row later in the file could not
   * correct it. A part is described by its own row or by nothing.
   */
  const noteReference = (
    partNumber: string,
    row: BomImportSourceRow,
    ownRow: boolean
  ): void => {
    const key = partKey(partNumber);
    if (!seenPart.has(key)) {
      seenPart.add(key);
      partNumbers.push(partNumber.trim());
    }
    if (!ownRow) {
      // Remember it exists, with a usable fallback, but let its own row replace this.
      if (!newParts.has(key)) {
        newParts.set(key, {
          partNumber: partNumber.trim(),
          name: partNumber.trim(),
          description: null,
          category: null,
          uom: null,
          line: row.line,
        });
      }
      return;
    }
    if (describedByOwnRow.has(key)) return;
    describedByOwnRow.add(key);
    const category = trimmedOrNull(cell(row, map, 'category'));
    const canonical = category === null ? null : canonicalCategory(category);
    if (category !== null && canonical === null) {
      problems.push({
        line: row.line,
        message: `"${category}" is not a part category. Use one of ASSEMBLY, MECHANICAL, ELECTRICAL, PURCHASED, RAW_MATERIAL, SOFTWARE.`,
      });
    }
    const description = trimmedOrNull(cell(row, map, 'description'));
    const uomCell = trimmedOrNull(cell(row, map, 'uom'));
    newParts.set(key, {
      partNumber: partNumber.trim(),
      // A BOM export names a part in whichever of the two columns it has; the description is
      // the usual one, and a part created with an empty name is unusable in every list.
      name: trimmedOrNull(cell(row, map, 'name')) ?? description ?? partNumber.trim(),
      description,
      category: canonical as PartCategory | null,
      uom: uomCell === null ? null : canonicalUom(uomCell),
      line: row.line,
    });
  };

  /** Rows that carry a part number at all; blank lines in a spreadsheet are not errors. */
  /*
   * Rows the file marks as not populated are left out, and counted so the preview can say so.
   *
   * There is nowhere to put them. A BomLine has no fitment column, so importing a do-not-place
   * part would assert that the assembly needs one — the cost roll-up would price it, the
   * shortage report would chase it, and nothing on the line would say it is never placed.
   * Leaving it out understates the BOM in a way the user can see and correct; importing it
   * overstates the BOM in a way nothing surfaces. Until a line can carry its own fitment, out
   * is the honest direction, and the count is reported rather than quietly applied.
   *
   * FLAT only. A mechanical BOM with a column called "Fitted" means something else by it, and
   * generic imports keep the behaviour they had.
   */
  const fitment = shape === 'FLAT' ? findFitmentColumns(Object.keys(rows[0]?.values ?? {})) : [];
  let notFittedSkipped = 0;
  /** Dropped positions that NAME themselves, merged so an overlap counts once. */
  let notFittedDesignators: string | null = null;
  const dataRows: {
    row: BomImportSourceRow;
    childPartNumber: string;
    depth: number | null;
    /** What the file's fitment columns said about this row, read in the loop below. */
    fitted: boolean;
  }[] = [];
  for (const row of rows) {
    /*
     * Fitment is read BEFORE the part number, because a not-fitted row is left out whether or
     * not it names a part. Checked the other way round, a stock KiCad export refused outright:
     * its CLI emits a row per DNP component, and a test point, fiducial or mounting hole marked
     * DNP has no part number to give — so the row the importer was about to discard raised "No
     * part number on this row.", and one problem refuses the whole import. The user's only
     * recourse was to hand-edit the export. Altium hides this by omitting not-fitted rows
     * altogether, so it showed up on KiCad alone.
     */
    const rowNotFitted = fitment.some((f) =>
      isNotFittedCell(row.values[f.column] ?? '', f.skipWhenTruthy)
    );
    const childPartNumber = trimmedOrNull(cell(row, map, 'childPartNumber'));

    /*
     * A not-fitted row IS IMPORTED now, as long as it names a part — see `BomLine.fitted`.
     * Only the ones with no part number are still dropped, and this branch is what keeps the
     * two apart.
     *
     * The order matters as much as it did when fitment was read first for every row. KiCad's
     * CLI emits a row per DNP component, and a test point, fiducial or mounting hole marked
     * DNP has no part number to give; reaching the ordinary refusal below would raise "No part
     * number on this row." and one problem refuses the whole import (rule B2), so a stock KiCad
     * export could not be imported without hand-editing it. That row is dropped in silence here
     * for the same reason it always was: there is no part to attach the empty position to.
     *
     * PLACEMENTS, not rows. The dialog renders this as a component count — its tooltip speaks
     * of "these positions" — and the default KiCad export is grouped, so one row can be twenty
     * of them. Counting rows understated what the user was asked to accept, and disagreed with
     * how every other line in this shape reads the same designator cell. A row naming no
     * designators is one position.
     */
    if (rowNotFitted && childPartNumber === null) {
      const dropped = trimmedOrNull(cell(row, map, 'refDesignators'));
      if (dropped !== null) {
        // Merged, not added: two dropped rows sharing a designator are one position, the
        // same way `joinDesignators` treats two KEPT rows that share one. Counting each row
        // on its own made "R1,R2" and "R2,R3" four positions when the board has three — the
        // very arithmetic the merge rule was introduced to stop.
        notFittedDesignators = joinDesignators(notFittedDesignators, dropped);
      } else {
        // No designator cell to count, so the row's own quantity is what was dropped. Reading
        // designators alone undercounted exactly the grouped export this count exists for: a
        // row of quantity 20 in a file with no Reference column reported one.
        const qty = parseQuantity(cell(row, map, 'quantity'), numberConvention);
        notFittedSkipped += qty !== null && qty > 0 ? Math.round(qty) : 1;
      }
      continue;
    }

    if (childPartNumber === null) {
      // Entirely empty rows are skipped in silence; a row with data but no part number is a
      // row the user meant to be something.
      const hasAnything = Object.values(row.values).some((value) => value.trim() !== '');
      if (hasAnything) {
        problems.push({ line: row.line, message: 'No part number on this row.' });
      }
      continue;
    }
    let depth: number | null = null;
    if (shape === 'INDENTED') {
      const raw = cell(row, map, 'level');
      depth = parseLevel(raw, levelConvention);
      if (depth === null) {
        problems.push({
          line: row.line,
          message: `"${raw.trim()}" is not a level. Use a depth (1, 2, 3) or an outline code (1, 1.1, 1.1.2).`,
        });
        continue;
      }
    }
    dataRows.push({ row, childPartNumber, depth, fitted: !rowNotFitted });
  }

  /*
   * Positions dropped for fitment: the merged named ones plus the unnamed ones. Computed here
   * because both the refusal below and the plan at the end report it, and they must agree.
   */
  const notFittedTotal =
    notFittedSkipped +
    (notFittedDesignators === null ? 0 : countDesignators(notFittedDesignators));

  if (dataRows.length === 0) {
    /*
     * Three different things can empty the file, and the message has to name the right one.
     *
     * A depopulated variant — every row marked DNP, which KiCad exports happily — was refused
     * with "The file has no rows with a part number on them.", which was simply untrue: the
     * rows had part numbers and were dropped as not placed. The early return also threw the
     * count away, so nothing on screen could show that rows had been left out at all.
     *
     * The guard is on whether anything was dropped for fitment, NOT on `problems` being empty:
     * requiring that made the old false message come back the moment one unrelated row also
     * had something wrong with it, which is when the user most needs to be told what happened
     * to the others.
     */
    problems.push({
      line: null,
      message:
        notFittedTotal === 0
          ? 'The file has no rows with a part number on them.'
          : problems.length === 0
            ? `Every row in this file is marked as not fitted and names no part, so there is ` +
              `nothing to import. A not-fitted row that names a part is imported as an empty ` +
              `position.`
            : `Nothing is left to import: ${notFittedTotal} ${
                notFittedTotal === 1 ? 'position is' : 'positions are'
              } marked as not fitted with no part number, and the rows above could not be read.`,
    });
    return { problems, notFittedSkipped: notFittedTotal };
  }

  const readLine = (
    row: BomImportSourceRow,
    childPartNumber: string,
    fitted: boolean
  ): BomImportEdge | null => {
    const refDesignators = trimmedOrNull(cell(row, map, 'refDesignators'));
    /*
     * A row that states no quantity, but names its placements.
     *
     * An ungrouped schematic export has one row per reference designator and no quantity
     * column at all, because in a netlist the designator IS the quantity — R1, R2 and R3 are
     * three resistors and there is nothing else to count. Read through the generic path every
     * such row fails with "No quantity on this row", which is every row in the file.
     *
     * So under a chosen ECAD profile, and ONLY when the file maps no quantity column, the
     * designators are counted. The `|| 1` covers a row that names no designator either: a
     * mechanical item on the assembly BOM, a bag of screws, the bare board itself. One is what
     * a row with nothing to count has always meant.
     *
     * Guarded on `map.quantity === undefined` rather than on a blank cell, because a file that
     * HAS the column and left it empty is a file with a hole in it, and inventing a quantity
     * for that row would hide the hole instead of reporting it.
     */
    const derivedQuantity =
      shape === 'FLAT' && map.quantity === undefined
        ? countDesignators(refDesignators) || 1
        : null;
    const rawQuantity = cell(row, map, 'quantity');
    if (derivedQuantity === null && isAmbiguousQuantity(rawQuantity, numberConvention)) {
      problems.push({
        line: row.line,
        message: `"${rawQuantity.trim()}" could be ${rawQuantity.trim().replace(/[.,]/, '')} or ${rawQuantity
          .trim()
          .replace(/[.,]/, '.')}, and no other quantity in this file says which. Write it without a thousands separator.`,
      });
      return null;
    }
    const quantity = derivedQuantity ?? parseQuantity(rawQuantity, numberConvention);
    if (quantity === null) {
      problems.push({
        line: row.line,
        message:
          rawQuantity.trim() === ''
            ? 'No quantity on this row.'
            : `"${rawQuantity.trim()}" is not a quantity.`,
      });
      return null;
    }
    if (quantity <= 0) {
      problems.push({ line: row.line, message: `A quantity of ${quantity} is not a usage.` });
      return null;
    }
    const rawFind = cell(row, map, 'findNumber');
    const findNumber = rawFind.trim() === '' ? null : parseFindNumber(rawFind);
    if (rawFind.trim() !== '' && findNumber === null) {
      problems.push({
        line: row.line,
        /*
         * Two reasons, two sentences: "3000000000 must be a whole number above zero" is a
         * baffling thing to read about a number that plainly is one. The range is not a
         * house rule either — `findNumber` is an int4, and the allocator needs ten more than
         * whatever it finds, so a value this high cannot be stored at all.
         */
        message: /^\d+$/.test(rawFind.trim())
          ? `"${rawFind.trim()}" is too large for a find number — the largest is ${FIND_NUMBER_MAX.toLocaleString('en-US')}.`
          : `"${rawFind.trim()}" is not a find number — it must be a whole number above zero.`,
      });
    }
    const rawUom = cell(row, map, 'uom');
    const uom = rawUom.trim() === '' ? null : canonicalUom(rawUom);
    if (rawUom.trim() !== '' && uom === null) {
      problems.push({ line: row.line, message: `"${rawUom.trim()}" is not a unit this PLM knows.` });
    }
    return {
      line: row.line,
      parentPartNumber: null,
      childPartNumber,
      quantity,
      uom,
      findNumber,
      fitted,
      refDesignators,
      notes: trimmedOrNull(cell(row, map, 'notes')),
    };
  };

  if (shape === 'PARENT_CHILD') {
    for (const { row, childPartNumber, fitted } of dataRows) {
      const parentPartNumber = trimmedOrNull(cell(row, map, 'parentPartNumber'));
      if (parentPartNumber === null) {
        problems.push({ line: row.line, message: 'No parent part number on this row.' });
        continue;
      }
      if (partKey(parentPartNumber) === partKey(childPartNumber)) {
        problems.push({
          line: row.line,
          message: `${childPartNumber} is listed as its own parent.`,
        });
        continue;
      }
      if (partKey(childPartNumber) === targetKey) {
        problems.push({
          line: row.line,
          message: `${childPartNumber} is the assembly this bill of materials belongs to, so it cannot also be a component of it.`,
        });
        continue;
      }
      const edge = readLine(row, childPartNumber, fitted);
      if (edge === null) continue;
      // The target's own rows carry no parent in the plan, so the caller does not have to
      // know the target's number to recognise them.
      edge.parentPartNumber = partKey(parentPartNumber) === targetKey ? null : parentPartNumber;
      if (edge.parentPartNumber !== null) noteReference(parentPartNumber, row, false);
      noteReference(childPartNumber, row, true);
      edges.push(edge);
    }
  } else {
    const depths = dataRows.map((entry) => entry.depth as number);
    const baseDepth = Math.min(...depths);

    /*
     * The assembly-as-first-row case: consumed when the FIRST data row sits at the shallowest
     * depth and names the target.
     *
     * The name match is the whole test, and it is sufficient on its own — a part cannot be a
     * component of itself, so there is no second reading of that row to weigh. It is not
     * conditioned on it being the only row at that depth, because a real outline export
     * numbers the assembly `1` and anything genuinely outside it `2`, and declining to
     * consume the root over that sibling left the assembly as a child of itself, reported
     * downstream as a generic "loop" — true, useless, and about the wrong row.
     *
     * A row naming the target that is NOT the first is handled below instead, by name.
     */
    const shallowest = dataRows.filter((entry) => entry.depth === baseDepth);
    let startIndex = 0;
    if (
      shallowest.length > 0 &&
      dataRows.length > 1 &&
      dataRows[0] === shallowest[0] &&
      partKey(dataRows[0].childPartNumber) === targetKey
    ) {
      rootLine = dataRows[0].row.line;
      startIndex = 1;
    }

    /** The open path from the target down to the row before this one. */
    const stack: { depth: number; partNumber: string }[] = [];
    for (let i = startIndex; i < dataRows.length; i += 1) {
      const { row, childPartNumber, depth, fitted } = dataRows[i];
      const level = depth as number;

      if (partKey(childPartNumber) === targetKey) {
        /*
         * Named by name rather than left to the cycle check. "This would create a loop" is
         * true and tells the reader nothing: the actual mistake is that the assembly's own
         * row is somewhere it cannot be, and only this sentence says so.
         */
        problems.push({
          line: row.line,
          /*
           * The advice has to match the shape, because in FLAT the other one cannot be followed.
           *
           * `rootLine` is always null here: every depth is null, so `baseDepth` is 0, `shallowest`
           * is empty and the assembly-as-first-row branch above can never fire. "Move it to the
           * top of the file" was therefore printed on every FLAT import — including for a row
           * ALREADY at the top, which is where the audit found it — and one problem refuses the
           * whole file, so the user was refused and told to do the thing they had already done. A
           * schematic export has no hierarchy to put a root row at the top of; the board's own row
           * simply does not belong in a list of its components.
           */
          message: `${childPartNumber} is the assembly this bill of materials belongs to, so it cannot also be a component of it.${
            shape === 'FLAT'
              ? ' A schematic export lists the components only, so take this row out.'
              : rootLine === null
                ? ' If this row is the assembly, move it to the top of the file.'
                : ''
          }`,
        });
        continue;
      }

      if (rootLine !== null && level <= baseDepth) {
        problems.push({
          line: row.line,
          message: `${childPartNumber} is at the same level as the assembly itself, so it has no parent.`,
        });
        continue;
      }

      while (stack.length > 0 && stack[stack.length - 1].depth >= level) stack.pop();

      const parentDepth = stack.length > 0 ? stack[stack.length - 1].depth : null;
      const expected = parentDepth === null ? (rootLine !== null ? baseDepth + 1 : baseDepth) : parentDepth + 1;
      if (level > expected) {
        problems.push({
          line: row.line,
          message: `${childPartNumber} is at level ${level} but the row above it is at level ${
            parentDepth ?? baseDepth
          }, so nothing at level ${level - 1} can be its parent.`,
        });
        continue;
      }

      const edge = readLine(row, childPartNumber, fitted);
      if (edge === null) {
        // The row is still a structural position even though its quantity is unusable;
        // pushing it keeps every row BELOW it attached to the right parent instead of
        // reporting a second, invented problem for each of them.
        stack.push({ depth: level, partNumber: childPartNumber });
        continue;
      }
      const parent = stack.length > 0 ? stack[stack.length - 1].partNumber : null;
      if (parent !== null && partKey(parent) === partKey(childPartNumber)) {
        problems.push({
          line: row.line,
          message: `${childPartNumber} is listed inside itself.`,
        });
        continue;
      }
      edge.parentPartNumber = parent;
      noteReference(childPartNumber, row, true);
      edges.push(edge);
      stack.push({ depth: level, partNumber: childPartNumber });
    }
  }

  /*
   * The same child twice under the same parent — which is two different things.
   *
   * An indented export expands a sub-assembly's full contents at EVERY place it is used,
   * because that is what the format is: a tree printed depth-first, not a set of edges. A
   * sub-assembly used in two places therefore states its own children twice, identically.
   * Treating that as a duplicate refused the single commonest multi-level file there is, and
   * told the user to "add the quantities together", which would have doubled the BOM.
   *
   * So a RESTATEMENT — same parent, same child, same quantity — is dropped silently as the
   * repeat it is. A CONTRADICTION — same parent and child, different quantity — is still a
   * problem, and now says what the disagreement actually is instead of assuming addition.
   */
  const seenEdge = new Map<string, { line: number; quantity: number; at: number }>();
  const deduped: BomImportEdge[] = [];
  for (const edge of edges) {
    const key = `${edge.parentPartNumber === null ? '' : partKey(edge.parentPartNumber)}>${partKey(
      edge.childPartNumber
    )}`;
    const first = seenEdge.get(key);
    if (first === undefined) {
      seenEdge.set(key, { line: edge.line, quantity: edge.quantity, at: deduped.length });
      deduped.push(edge);
      continue;
    }
    /*
     * IN A FLAT FILE THE SAME PART AGAIN IS ANOTHER PLACEMENT, which is the exact opposite of
     * what it means above, so the shape has to decide and not the row.
     *
     * An ungrouped schematic export writes one row per designator: three rows saying R1, R2,
     * R3, each a quantity of one. Read by the restatement rule those are two repeats of the
     * first row with an identical quantity, so both are dropped SILENTLY and the assembly comes
     * out needing one resistor instead of three. A quantity that is wrong by two thirds, with
     * nothing reported, on the commonest file in electronics — of every way this import could
     * fail that is the worst, because the number looks plausible and nothing says it was
     * changed.
     *
     * There is no contradiction to report here either: two rows naming the same part is what
     * the format is, not a disagreement about how many are needed.
     */
    if (shape === 'FLAT') {
      const kept = deduped[first.at];
      const merged = joinDesignators(kept.refDesignators, edge.refDesignators);
      /*
       * WHERE THERE ARE DESIGNATORS THEY ARE THE PLACEMENTS, so the merged quantity is counted
       * off the merged list rather than added up.
       *
       * Adding was wrong in both directions and the designator merge proved it, because that
       * merge already de-duplicates: the same row twice — "C13,C14,C15" at a quantity of three,
       * printed again — came out as a quantity of SIX against three designators, and two
       * overlapping groups, "R1,R2" and "R2,R3", as four against three. Both are boards needing
       * fewer parts than the BOM would have ordered, and both wrote a line the part page then
       * complains about on sight ("3 designators listed for a quantity of 6"), which is the one
       * thing `countDesignators` exists to make impossible.
       *
       * Counting the union gets every case right that adding got right — one row per designator
       * still totals the number of rows, because each contributes a designator nothing else has
       * — and the cases adding got wrong as well.
       *
       * With no designators to count there is nothing better than the sum: a file that does not
       * say where its parts go cannot distinguish another placement from the same one restated,
       * and the understated BOM is the worse of the two readings.
       */
      const counted = merged === null ? null : countDesignators(merged);
      kept.quantity = counted !== null && counted > 0 ? counted : kept.quantity + edge.quantity;
      kept.refDesignators = merged;
      first.quantity = kept.quantity;
      continue;
    }
    if (first.quantity !== edge.quantity) {
      problems.push({
        line: edge.line,
        message: `${edge.childPartNumber} appears under the same parent on line ${first.line} with a quantity of ${first.quantity} and here with ${edge.quantity}. One of them is wrong — the file has to say which.`,
      });
    }
    // Same quantity: the export simply printed the sub-tree again. Nothing to report, and
    // nothing to add — the edge is already in `deduped`.
  }
  edges.length = 0;
  edges.push(...deduped);

  /*
   * A part the file gives children to is an ASSEMBLY, whatever the row said.
   *
   * Only applied where the file stated no category, so it never overrides the user. Without
   * it a three-level import creates every new sub-assembly as PURCHASED — the default for a
   * part nothing is known about — and the part master comes out of its first import saying
   * the input shaft assembly is something the company buys in. Being somebody's parent is not
   * a guess about a part; it is the definition of the word.
   */
  for (const edge of edges) {
    if (edge.parentPartNumber === null) continue;
    const spec = newParts.get(partKey(edge.parentPartNumber));
    if (spec && spec.category === null) spec.category = PartCategory.ASSEMBLY;
  }

  // ---- cycles inside the file itself ----
  for (const problem of fileCycles(edges)) problems.push(problem);

  return {
    shape,
    notFittedSkipped: notFittedTotal,
    // Counted off the edges rather than tallied in the loop, so it cannot drift from what is
    // actually written: every edge here becomes a line.
    notFittedImported: edges.filter((edge) => !edge.fitted).length,
    levelConvention,
    numberConvention,
    edges,
    partNumbers,
    newParts,
    rootLine,
    problems,
  };
}

/**
 * Cycles the file would create on its own.
 *
 * Checked here as well as against the database because a file can be cyclic without the
 * database being involved at all (A contains B, B contains A, neither relationship existing
 * yet) — and the database check runs edge by edge inside the commit, where the first refusal
 * aborts the whole import and the user learns about one of the two edges instead of both.
 */
function fileCycles(edges: BomImportEdge[]): BomImportProblem[] {
  const children = new Map<string, { child: string; line: number }[]>();
  for (const edge of edges) {
    if (edge.parentPartNumber === null) continue;
    const key = partKey(edge.parentPartNumber);
    const list = children.get(key);
    const entry = { child: partKey(edge.childPartNumber), line: edge.line };
    if (list) list.push(entry);
    else children.set(key, [entry]);
  }

  const problems: BomImportProblem[] = [];
  const state = new Map<string, 'open' | 'done'>();
  const reported = new Set<number>();

  const walk = (node: string, path: string[]): void => {
    state.set(node, 'open');
    for (const { child, line } of children.get(node) ?? []) {
      if (state.get(child) === 'open') {
        if (!reported.has(line)) {
          reported.add(line);
          const cycle = [...path.slice(path.indexOf(child)), child].join(' → ');
          problems.push({
            line,
            message: `This line closes a loop: ${cycle || `${node} → ${child}`}.`,
          });
        }
        continue;
      }
      if (state.get(child) === 'done') continue;
      walk(child, [...path, child]);
    }
    state.set(node, 'done');
  };

  for (const parent of children.keys()) {
    if (!state.has(parent)) walk(parent, [parent]);
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Cycles against structure that already exists
// ---------------------------------------------------------------------------

/**
 * Would this edge make `parentPartId` reachable from itself?
 *
 * A pure reachability check over an adjacency map the caller builds once, which is the whole
 * point of it existing here. `routes/bom.ts` has `assertNoCycle`, which re-reads every
 * BomLine row in the organisation on every call — correct for adding one line by hand, and
 * quadratic for an import adding four hundred. Worse, it would not SEE the edges the same
 * import had already added in the same transaction unless it re-queried after each one.
 *
 * So the caller reads the edges once, and this both answers the question and is told about
 * the edge afterwards via `addEdge`, so edge 400 is checked against the 399 before it.
 */
export function wouldCycle(
  adjacency: Map<number, Set<number>>,
  parentPartId: number,
  childPartId: number
): boolean {
  if (parentPartId === childPartId) return true;
  const seen = new Set<number>([childPartId]);
  const queue = [childPartId];
  for (const current of queue) {
    if (current === parentPartId) return true;
    for (const next of adjacency.get(current) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}

/** Record an edge so later checks see it. Mirrors what the insert will make true. */
export function addEdge(
  adjacency: Map<number, Set<number>>,
  parentPartId: number,
  childPartId: number
): void {
  const existing = adjacency.get(parentPartId);
  if (existing) existing.add(childPartId);
  else adjacency.set(parentPartId, new Set([childPartId]));
}
