/**
 * Reading a BOM out of a spreadsheet — the decisions, not the writes.
 *
 * Nothing here touches the database. Everything here is the part of the importer that can be
 * wrong without anything failing: a mis-read level column produces a product structure that
 * is plausible, saved, and incorrect, and the first symptom is something built from it. So
 * each case below is a file somebody will actually upload, and the assertion is the structure
 * it must become — or the line number it must refuse.
 *
 * The two assertions that justify the whole file:
 *
 *   - `R1`-style ordering in the header detector. "Parent Part Number" must be claimed by
 *     `parentPartNumber` and not by `childPartNumber`, or every row of a parent/child export
 *     is read inside out and the BOM comes back inverted with no error at all.
 *   - The assembly-as-first-row case. A CAD export lists the assembly at level 1 and its
 *     components at level 2. Imported naively the assembly becomes a component of itself,
 *     the cycle check refuses it, and the user is told their perfectly ordinary file is
 *     cyclic. Both sides are asserted: the row IS consumed when it names the target, and is
 *     NOT consumed when it names something else.
 */
import { describe, expect, it } from 'vitest';
import {
  BOM_HEADER_ALIASES,
  BomImportPlan,
  countDesignators,
  findFitmentColumns,
  isNotFittedCell,
  joinDesignators,
  BomImportSourceRow,
  detectBomFieldMap,
  detectBomShape,
  PROFILE_HEADER_OVERRIDES,
  detectLevelConvention,
  detectNumberConvention,
  isAmbiguousQuantity,
  parseLevel,
  parseQuantity,
  planBomImport,
} from '../src/lib/bomImport';

/** A file, written the way it reads in a spreadsheet. Row 1 is the header. */
function file(header: string[], ...data: string[][]): {
  columns: string[];
  rows: BomImportSourceRow[];
} {
  return {
    columns: header,
    rows: data.map((cells, i) => ({
      line: i + 2,
      values: Object.fromEntries(header.map((name, c) => [name, cells[c] ?? ''])),
    })),
  };
}

/** The same, for a file the user has told us which tool wrote. */
function ecadPlan(
  header: string[],
  data: string[][],
  profile: 'KICAD' | 'ALTIUM',
  targetPartNumber = 'ASM-100'
): BomImportPlan {
  const { columns, rows } = file(header, ...data);
  const result = planBomImport(rows, detectBomFieldMap(columns, rows, profile), {
    targetPartNumber,
    profile,
  });
  if (!('edges' in result)) {
    throw new Error(`expected a plan, got problems: ${JSON.stringify(result.problems)}`);
  }
  return result;
}

function plan(
  header: string[],
  data: string[][],
  targetPartNumber = 'ASM-100'
): BomImportPlan {
  const { columns, rows } = file(header, ...data);
  const result = planBomImport(rows, detectBomFieldMap(columns, rows), { targetPartNumber });
  if (!('edges' in result)) {
    throw new Error(`expected a plan, got problems: ${JSON.stringify(result.problems)}`);
  }
  return result;
}

/** The structure a plan describes, as "parent>child xQty" strings — target parent is "". */
function structure(p: BomImportPlan): string[] {
  return p.edges.map(
    (e) => `${e.parentPartNumber ?? ''}>${e.childPartNumber} x${e.quantity}`
  );
}

const messages = (p: BomImportPlan | { problems: { line: number | null; message: string }[] }) =>
  p.problems.map((x) => `${x.line ?? '-'}: ${x.message}`);

// ---------------------------------------------------------------------------
// Header detection
// ---------------------------------------------------------------------------

describe('detectBomFieldMap', () => {
  it('claims the parent column for the parent, not the child', () => {
    const map = detectBomFieldMap(['Parent Part Number', 'Part Number', 'Qty']);
    expect(map.parentPartNumber).toBe('Parent Part Number');
    expect(map.childPartNumber).toBe('Part Number');
    expect(map.quantity).toBe('Qty');
  });

  /*
   * The invariant that actually protects the parent column, asserted directly.
   *
   * The test above passes whatever order the fields are resolved in, because no spelling is
   * shared between two fields — so the order is NOT what keeps "Parent Part Number" out of
   * `childPartNumber`; disjointness is. This asserts the property itself, so adding
   * "partnumber" to the parent list (or "parent" to the child list) fails here, loudly, at
   * the moment it is written. Without it the failure mode is an entire BOM imported inverted
   * with nothing logged.
   */
  it('shares no spelling between two fields', () => {
    const owner = new Map<string, string>();
    const clashes: string[] = [];
    for (const [field, aliases] of Object.entries(BOM_HEADER_ALIASES)) {
      for (const alias of aliases) {
        const already = owner.get(alias);
        if (already !== undefined) clashes.push(`"${alias}" is claimed by both ${already} and ${field}`);
        else owner.set(alias, field);
      }
    }
    expect(clashes).toEqual([]);
  });

  it('matches across punctuation, case and spacing', () => {
    const map = detectBomFieldMap(['BOM Level', 'Part No.', 'QTY PER ASSEMBLY', 'U/M']);
    expect(map.level).toBe('BOM Level');
    expect(map.childPartNumber).toBe('Part No.');
    expect(map.quantity).toBe('QTY PER ASSEMBLY');
    expect(map.uom).toBe('U/M');
  });

  /* "Item" is a find number in one export and the outline level in another; `level` is
   * resolved first, so an explicit Level column keeps Item for the find number. */
  it('gives Level the level and leaves Item as the find number', () => {
    const map = detectBomFieldMap(['Level', 'Item', 'Part Number', 'Qty']);
    expect(map.level).toBe('Level');
    expect(map.findNumber).toBe('Item');
  });

  it('never maps one column to two fields', () => {
    const map = detectBomFieldMap(['Part Number', 'Qty']);
    const used = Object.values(map);
    expect(new Set(used).size).toBe(used.length);
  });

  /*
   * The ambiguity that needs the data: "Item" is a find number in one export and the outline
   * level in another. Both directions are pinned, because getting this wrong in the
   * permissive direction turns every parts list with an Item column into a BOM whose every
   * row hangs off the target — saved, plausible and wrong.
   */
  it('reclassifies a lone Item column as the level when it holds outline codes', () => {
    const { columns, rows } = file(
      ['Item', 'Part Number', 'Qty'],
      ['1', 'SUB-200', '1'],
      ['1.1', 'PUR-300', '2'],
      ['1.2', 'PUR-301', '2']
    );
    const map = detectBomFieldMap(columns, rows);
    expect(map.level).toBe('Item');
    expect(map.findNumber).toBeUndefined();
  });

  /*
   * ONE hyphenated position is not an outline column. "3-1" is an ordinary find number for
   * the first sub-position of item 3, and promoting the column on it made every bare integer
   * read as depth 1 — a flat parts list silently acquiring a parent/child structure nobody
   * asked for, with no problem reported. Two multi-segment codes are required, which any real
   * outline column has.
   */
  it('does not promote a find-number column on a single hyphenated position', () => {
    const { columns, rows } = file(
      ['Item', 'Part Number', 'Qty'],
      ['1', 'A-1', '1'],
      ['2', 'B-1', '1'],
      ['3-1', 'C-1', '1']
    );
    const map = detectBomFieldMap(columns, rows);
    expect(map.findNumber).toBe('Item');
    expect(map.level).toBeUndefined();
    expect(detectBomShape(map)).toBeNull();
  });

  it('leaves a plain-numbered Item column as the find number', () => {
    const { columns, rows } = file(
      ['Item', 'Part Number', 'Qty'],
      ['1', 'SUB-200', '1'],
      ['2', 'PUR-300', '2']
    );
    const map = detectBomFieldMap(columns, rows);
    expect(map.findNumber).toBe('Item');
    expect(map.level).toBeUndefined();
    // And so the file has no structure, which the user resolves by mapping it themselves.
    expect(detectBomShape(map)).toBeNull();
  });

  it('does not reclassify on headers alone, with no rows to look at', () => {
    const map = detectBomFieldMap(['Item', 'Part Number', 'Qty']);
    expect(map.findNumber).toBe('Item');
    expect(map.level).toBeUndefined();
  });

  it('reads German headers', () => {
    const map = detectBomFieldMap(['Stufe', 'Teilenummer', 'Menge', 'Einheit', 'Bezeichnung']);
    expect(map.level).toBe('Stufe');
    expect(map.childPartNumber).toBe('Teilenummer');
    expect(map.quantity).toBe('Menge');
    expect(map.uom).toBe('Einheit');
    expect(map.name).toBe('Bezeichnung');
  });
});

describe('detectBomShape', () => {
  it('prefers a stated parent over an implied one', () => {
    expect(detectBomShape({ parentPartNumber: 'Parent', level: 'Level' })).toBe('PARENT_CHILD');
  });

  it('falls back to the level column', () => {
    expect(detectBomShape({ level: 'Level' })).toBe('INDENTED');
  });

  it('refuses a file with no structure at all', () => {
    expect(detectBomShape({ childPartNumber: 'Part Number' })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Cells
// ---------------------------------------------------------------------------

describe('detectLevelConvention', () => {
  it('is OUTLINE as soon as one cell carries a separator', () => {
    expect(detectLevelConvention(['1', '1.1', '2'])).toBe('OUTLINE');
    expect(detectLevelConvention(['1', '2', '3'])).toBe('PLAIN');
    expect(detectLevelConvention([])).toBe('PLAIN');
  });
});

describe('parseLevel', () => {
  it('reads a plain depth', () => {
    expect(parseLevel('0', 'PLAIN')).toBe(0);
    expect(parseLevel('3', 'PLAIN')).toBe(3);
    expect(parseLevel(' 2 ', 'PLAIN')).toBe(2);
  });

  it('reads an outline code as its segment count', () => {
    expect(parseLevel('1.1', 'OUTLINE')).toBe(2);
    expect(parseLevel('1.1.2', 'OUTLINE')).toBe(3);
    expect(parseLevel('2.10.4.1', 'OUTLINE')).toBe(4);
    expect(parseLevel('1.1.', 'OUTLINE')).toBe(2);
    expect(parseLevel('1-2-3', 'OUTLINE')).toBe(3);
  });

  /*
   * The case the column convention exists for. A bare "2" is the SECOND TOP-LEVEL ITEM in an
   * outline column (depth 1) and DEPTH 2 in a plain one. Read cell-by-cell it is
   * unanswerable; this is the assertion that fails if the convention is ever dropped back to
   * a per-cell guess, and the symptom in production is a BOM wrong by one whole level with
   * nothing logged.
   */
  it('reads a bare number differently in each convention', () => {
    expect(parseLevel('2', 'OUTLINE')).toBe(1);
    expect(parseLevel('2', 'PLAIN')).toBe(2);
    expect(parseLevel('10', 'OUTLINE')).toBe(1);
  });

  it('refuses what is not a level', () => {
    expect(parseLevel('', 'PLAIN')).toBeNull();
    expect(parseLevel('top', 'PLAIN')).toBeNull();
    expect(parseLevel('1.a', 'OUTLINE')).toBeNull();
    expect(parseLevel('-1', 'PLAIN')).toBeNull();
  });
});

describe('parseQuantity', () => {
  it('reads whole numbers and decimals', () => {
    expect(parseQuantity('4')).toBe(4);
    expect(parseQuantity('0.5')).toBe(0.5);
    expect(parseQuantity('.66')).toBe(0.66);
  });

  it('reads a decimal comma', () => {
    expect(parseQuantity('1,5')).toBe(1.5);
    expect(parseQuantity('0,25')).toBe(0.25);
  });

  /* The ambiguous one, decided and documented: a single comma with exactly three digits
   * after it is grouping, because that is what an exporter writing "1,000" meant. */
  it('reads a lone three-digit group as grouping', () => {
    expect(parseQuantity('1,000')).toBe(1000);
    expect(parseQuantity('12,500')).toBe(12500);
  });

  it('reads both separators, in either convention', () => {
    expect(parseQuantity('1,234.5')).toBe(1234.5);
    expect(parseQuantity('1.234,5')).toBe(1234.5);
  });

  it('ignores spacing, including a non-breaking space', () => {
    expect(parseQuantity('1 234')).toBe(1234);
    expect(parseQuantity('2 000')).toBe(2000);
  });

  it('reads a negative so the caller can name it', () => {
    expect(parseQuantity('-2')).toBe(-2);
  });

  it('refuses text', () => {
    expect(parseQuantity('')).toBeNull();
    expect(parseQuantity('as required')).toBeNull();
    expect(parseQuantity('2 ea')).toBeNull();
    expect(parseQuantity('2 for 5')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// PARENT_CHILD
// ---------------------------------------------------------------------------

describe('the decimal separator, decided per column', () => {
  /*
   * `1.500` is fifteen hundred or one and a half and nothing in the cell says which. Decided
   * per COLUMN for the same reason the level convention is: a real file contains at least one
   * quantity that can only be read one way, and that settles the rest.
   *
   * Reading it wrong is silent and costs a factor of a thousand on every rollup that touches
   * the line, which is why the undecidable case is REFUSED rather than guessed.
   */
  it('settles on the convention from an unambiguous cell elsewhere in the column', () => {
    expect(detectNumberConvention(['1.500', '0,75'])).toBe('COMMA_DECIMAL');
    expect(detectNumberConvention(['1.500', '0.75'])).toBe('DOT_DECIMAL');
    expect(detectNumberConvention(['1.234,5'])).toBe('COMMA_DECIMAL');
    expect(detectNumberConvention(['1,234.5'])).toBe('DOT_DECIMAL');
  });

  it('is UNKNOWN when every cell is ambiguous or absent', () => {
    expect(detectNumberConvention(['1.500'])).toBe('UNKNOWN');
    expect(detectNumberConvention(['1,000', '2.000'])).toBe('UNKNOWN');
    expect(detectNumberConvention(['', '  '])).toBe('UNKNOWN');
    expect(detectNumberConvention(['4', '12'])).toBe('UNKNOWN');
  });

  it('reads the same cell both ways, as the column dictates', () => {
    expect(parseQuantity('1.500', 'COMMA_DECIMAL')).toBe(1500);
    expect(parseQuantity('1.500', 'DOT_DECIMAL')).toBe(1.5);
    expect(parseQuantity('1,500', 'COMMA_DECIMAL')).toBe(1.5);
    expect(parseQuantity('1,500', 'DOT_DECIMAL')).toBe(1500);
  });

  it('needs no convention when both separators are present', () => {
    expect(parseQuantity('1.234,5', 'UNKNOWN')).toBe(1234.5);
    expect(parseQuantity('1,234.5', 'UNKNOWN')).toBe(1234.5);
  });

  it('flags only the genuinely undecidable cell', () => {
    expect(isAmbiguousQuantity('1.500', 'UNKNOWN')).toBe(true);
    expect(isAmbiguousQuantity('1,000', 'UNKNOWN')).toBe(true);
    expect(isAmbiguousQuantity('1.500', 'COMMA_DECIMAL')).toBe(false);
    expect(isAmbiguousQuantity('0.75', 'UNKNOWN')).toBe(false);
    expect(isAmbiguousQuantity('1.2345', 'UNKNOWN')).toBe(false);
    expect(isAmbiguousQuantity('4', 'UNKNOWN')).toBe(false);
  });

  /* A German export: the decimal comma elsewhere in the column settles the dot. */
  it('reads a German column as thousands, not as a decimal', () => {
    const p = plan(
      ['Stufe', 'Teilenummer', 'Menge'],
      [
        ['1', 'PUR-4001', '1.500'],
        ['1', 'TRK-2400', '2,5'],
      ]
    );
    expect(p.numberConvention).toBe('COMMA_DECIMAL');
    expect(p.problems).toEqual([]);
    expect(structure(p)).toEqual(['>PUR-4001 x1500', '>TRK-2400 x2.5']);
  });

  it('reads a US column as a decimal', () => {
    const p = plan(
      ['Level', 'Part Number', 'Qty'],
      [
        ['1', 'PUR-300', '1.500'],
        ['1', 'PUR-301', '0.75'],
      ]
    );
    expect(p.numberConvention).toBe('DOT_DECIMAL');
    expect(structure(p)).toEqual(['>PUR-300 x1.5', '>PUR-301 x0.75']);
  });

  /* Nothing to go on: refuse the row and say what the two readings are. */
  it('refuses an undecidable quantity instead of picking one', () => {
    const p = plan(['Level', 'Part Number', 'Qty'], [['1', 'PUR-300', '1.500']]);
    expect(p.numberConvention).toBe('UNKNOWN');
    expect(messages(p)).toEqual([
      '2: "1.500" could be 1500 or 1.500, and no other quantity in this file says which. Write it without a thousands separator.',
    ]);
    expect(structure(p)).toEqual([]);
  });
});

describe('a parent/child file', () => {
  it('builds the structure it states, in any row order', () => {
    const p = plan(
      ['Parent Part Number', 'Part Number', 'Qty'],
      [
        ['SUB-200', 'PUR-300', '8'],
        ['ASM-100', 'SUB-200', '2'],
      ]
    );
    expect(p.shape).toBe('PARENT_CHILD');
    expect(p.problems).toEqual([]);
    // The target's own rows carry no parent, so the caller need not know its number.
    expect(structure(p)).toEqual(['SUB-200>PUR-300 x8', '>SUB-200 x2']);
  });

  it('reports a row that is its own parent', () => {
    const { columns, rows } = file(
      ['Parent', 'Part Number', 'Qty'],
      ['SUB-200', 'SUB-200', '1'],
      ['ASM-100', 'SUB-200', '1']
    );
    const p = planBomImport(rows, detectBomFieldMap(columns), { targetPartNumber: 'ASM-100' });
    expect(messages(p).some((m) => m.startsWith('2:') && m.includes('its own parent'))).toBe(true);
    expect('edges' in p && p.edges).toHaveLength(1);
  });

  it('reports a row with no parent', () => {
    const p = plan(['Parent', 'Part Number', 'Qty'], [['', 'SUB-200', '1']]);
    expect(messages(p)).toEqual(['2: No parent part number on this row.']);
    expect(p.edges).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// INDENTED
// ---------------------------------------------------------------------------

describe('an indented file', () => {
  it('attaches each row to the nearest row one level above it', () => {
    const p = plan(
      ['Level', 'Part Number', 'Qty'],
      [
        ['1', 'SUB-200', '2'],
        ['2', 'PUR-300', '8'],
        ['2', 'PUR-301', '4'],
        ['1', 'SUB-210', '1'],
        ['2', 'PUR-302', '2'],
        ['3', 'RAW-400', '0.5'],
      ]
    );
    expect(p.shape).toBe('INDENTED');
    expect(p.problems).toEqual([]);
    expect(structure(p)).toEqual([
      '>SUB-200 x2',
      'SUB-200>PUR-300 x8',
      'SUB-200>PUR-301 x4',
      '>SUB-210 x1',
      'SUB-210>PUR-302 x2',
      'PUR-302>RAW-400 x0.5',
    ]);
  });

  /*
   * The second top-level item is written "2" — one segment, depth 1 — and must come back to
   * the target, not hang off SUB-200. This file is the regression: an earlier version read
   * the bare "2" as depth 2 and produced "SUB-200>SUB-210", which is a saved, plausible,
   * wrong BOM.
   */
  it('reads outline codes as the same structure, including a second top-level item', () => {
    const p = plan(
      ['Item', 'Part Number', 'Qty'],
      [
        ['1', 'SUB-200', '2'],
        ['1.1', 'PUR-300', '8'],
        ['1.1.1', 'RAW-400', '1'],
        ['2', 'SUB-210', '1'],
        ['2.1', 'PUR-301', '3'],
      ]
    );
    expect(p.levelConvention).toBe('OUTLINE');
    expect(p.problems).toEqual([]);
    expect(structure(p)).toEqual([
      '>SUB-200 x2',
      'SUB-200>PUR-300 x8',
      'PUR-300>RAW-400 x1',
      '>SUB-210 x1',
      'SUB-210>PUR-301 x3',
    ]);
  });

  it('starts from level 0 just as happily as from level 1', () => {
    const p = plan(
      ['Level', 'Part Number', 'Qty'],
      [
        ['0', 'SUB-200', '1'],
        ['1', 'PUR-300', '2'],
      ]
    );
    expect(p.problems).toEqual([]);
    expect(structure(p)).toEqual(['>SUB-200 x1', 'SUB-200>PUR-300 x2']);
  });

  /* The CAD export. The assembly is row 1; its components are level 2. */
  it('consumes a first row that names the assembly itself', () => {
    const p = plan(
      ['Level', 'Part Number', 'Qty'],
      [
        ['1', 'ASM-100', '1'],
        ['2', 'SUB-200', '2'],
        ['3', 'PUR-300', '8'],
      ],
      'ASM-100'
    );
    expect(p.problems).toEqual([]);
    expect(p.rootLine).toBe(2);
    expect(structure(p)).toEqual(['>SUB-200 x2', 'SUB-200>PUR-300 x8']);
    // The assembly is NOT a part the import has to create or place.
    expect(p.partNumbers).not.toContain('ASM-100');
  });

  it('matches that first row case-insensitively', () => {
    const p = plan(
      ['Level', 'Part Number', 'Qty'],
      [
        ['1', 'asm-100', '1'],
        ['2', 'SUB-200', '2'],
      ],
      'ASM-100'
    );
    expect(p.rootLine).toBe(2);
    expect(structure(p)).toEqual(['>SUB-200 x2']);
  });

  /*
   * The other side, and the one that would silently drop a level if it were wrong: a single
   * shallowest row that does NOT name the target is an ordinary sub-assembly with children.
   */
  it('keeps a lone first row that names something else', () => {
    const p = plan(
      ['Level', 'Part Number', 'Qty'],
      [
        ['1', 'SUB-200', '2'],
        ['2', 'PUR-300', '8'],
      ],
      'ASM-100'
    );
    expect(p.rootLine).toBeNull();
    expect(structure(p)).toEqual(['>SUB-200 x2', 'SUB-200>PUR-300 x8']);
  });

  /*
   * A row naming the target that is NOT first is refused BY NAME, not left to the cycle
   * check. "This would create a loop" is true and tells the reader nothing — the actual
   * mistake is that the assembly's own row is somewhere it cannot be, and the message has to
   * say which row and why.
   */
  it('refuses a row naming the target that is not first, by name', () => {
    const p = plan(
      ['Level', 'Part Number', 'Qty'],
      [
        ['1', 'SUB-200', '2'],
        ['1', 'ASM-100', '1'],
      ],
      'ASM-100'
    );
    expect(p.rootLine).toBeNull();
    expect(structure(p)).toEqual(['>SUB-200 x2']);
    expect(messages(p)).toEqual([
      '3: ASM-100 is the assembly this bill of materials belongs to, so it cannot also be a component of it. If this row is the assembly, move it to the top of the file.',
    ]);
  });

  /*
   * The real outline export, and the reason the "only row at this depth" condition was
   * dropped: an exporter numbers the assembly `1` and anything genuinely outside it `2`, so
   * there are two rows at the shallowest depth and the assembly is still the assembly. The
   * sibling is then refused with the sentence that actually describes it.
   */
  it('consumes the assembly row even when a sibling shares its depth', () => {
    const p = plan(
      ['Item', 'Part Number', 'Qty'],
      [
        ['1', 'ASM-100', '1'],
        ['1.1', 'SUB-200', '2'],
        ['1.1.1', 'PUR-300', '4'],
        ['2', 'PUR-400', '12'],
      ],
      'ASM-100'
    );
    expect(p.rootLine).toBe(2);
    expect(structure(p)).toEqual(['>SUB-200 x2', 'SUB-200>PUR-300 x4']);
    expect(messages(p)).toEqual([
      '5: PUR-400 is at the same level as the assembly itself, so it has no parent.',
    ]);
  });

  it('refuses the target as a child in a parent/child file too', () => {
    const p = plan(
      ['Parent', 'Part Number', 'Qty'],
      [['SUB-200', 'ASM-100', '1']],
      'ASM-100'
    );
    expect(structure(p)).toEqual([]);
    expect(messages(p)[0]).toContain('is the assembly this bill of materials belongs to');
  });


  it('reports a level that skips a generation', () => {
    const p = plan(
      ['Level', 'Part Number', 'Qty'],
      [
        ['1', 'SUB-200', '2'],
        ['3', 'PUR-300', '8'],
      ]
    );
    expect(messages(p)).toEqual([
      '3: PUR-300 is at level 3 but the row above it is at level 1, so nothing at level 2 can be its parent.',
    ]);
    expect(structure(p)).toEqual(['>SUB-200 x2']);
  });

  it('reports a level cell that is not a level', () => {
    const p = plan(
      ['Level', 'Part Number', 'Qty'],
      [
        ['1', 'SUB-200', '2'],
        ['top', 'PUR-300', '8'],
      ]
    );
    expect(messages(p)).toEqual([
      '3: "top" is not a level. Use a depth (1, 2, 3) or an outline code (1, 1.1, 1.1.2).',
    ]);
  });

  /*
   * A row whose quantity is unusable is still a structural position. Dropping it from the
   * stack would re-parent everything below it and report an invented second problem for
   * each — one bad cell becoming five error messages is how a user stops reading them.
   */
  it('keeps a bad-quantity row as a parent for the rows under it', () => {
    const p = plan(
      ['Level', 'Part Number', 'Qty'],
      [
        ['1', 'SUB-200', 'as required'],
        ['2', 'PUR-300', '8'],
        ['2', 'PUR-301', '4'],
      ]
    );
    expect(messages(p)).toEqual(['2: "as required" is not a quantity.']);
    expect(structure(p)).toEqual(['SUB-200>PUR-300 x8', 'SUB-200>PUR-301 x4']);
  });
});

// ---------------------------------------------------------------------------
// Problems that are not about one cell
// ---------------------------------------------------------------------------

describe('what the plan refuses', () => {
  /*
   * The same child twice under one parent is TWO different things, and the importer has to
   * tell them apart.
   */
  it('reports a contradiction, naming both quantities', () => {
    const p = plan(
      ['Level', 'Part Number', 'Qty'],
      [
        ['1', 'PUR-300', '2'],
        ['1', 'PUR-300', '3'],
      ]
    );
    expect(messages(p)).toEqual([
      '3: PUR-300 appears under the same parent on line 2 with a quantity of 2 and here with 3. One of them is wrong — the file has to say which.',
    ]);
    // The first statement still stands; only the conflicting repeat is refused.
    expect(structure(p)).toEqual(['>PUR-300 x2']);
  });

  /*
   * The file shape this cost us: an indented export prints the tree depth-first and expands a
   * sub-assembly's full contents at EVERY place it is used. A sub-assembly used twice states
   * its children twice, identically. That is a restatement, not a second usage — refusing it
   * rejected the commonest multi-level export there is, and the old advice ("add the
   * quantities together") would have doubled the BOM.
   */
  it('accepts an indented export that restates a sub-assembly it uses twice', () => {
    const p = plan(
      ['Level', 'Part Number', 'Qty'],
      [
        ['1', 'SUB-A', '2'],
        ['2', 'BOLT', '4'],
        ['1', 'SUB-B', '1'],
        ['2', 'SUB-A', '1'],
        ['3', 'BOLT', '4'],
      ]
    );
    expect(p.problems).toEqual([]);
    // BOLT under SUB-A appears once, at the quantity both statements agree on.
    expect(structure(p)).toEqual([
      '>SUB-A x2',
      'SUB-A>BOLT x4',
      '>SUB-B x1',
      'SUB-B>SUB-A x1',
    ]);
  });

  it('allows the same child under two different parents', () => {
    const p = plan(
      ['Level', 'Part Number', 'Qty'],
      [
        ['1', 'SUB-200', '1'],
        ['2', 'PUR-300', '2'],
        ['1', 'SUB-210', '1'],
        ['2', 'PUR-300', '3'],
      ]
    );
    expect(p.problems).toEqual([]);
    expect(structure(p)).toEqual([
      '>SUB-200 x1',
      'SUB-200>PUR-300 x2',
      '>SUB-210 x1',
      'SUB-210>PUR-300 x3',
    ]);
  });

  it('reports a loop the file closes on its own', () => {
    const p = plan(
      ['Parent', 'Part Number', 'Qty'],
      [
        ['SUB-200', 'SUB-210', '1'],
        ['SUB-210', 'SUB-200', '1'],
      ]
    );
    const loops = p.problems.filter((x) => x.message.includes('closes a loop'));
    expect(loops).toHaveLength(1);
    expect(loops[0].line).toBe(3);
    expect(loops[0].message).toContain('SUB-200');
    expect(loops[0].message).toContain('SUB-210');
  });

  it('reports a row with no part number, and ignores a blank one', () => {
    const p = plan(
      ['Level', 'Part Number', 'Qty'],
      [
        ['1', 'PUR-300', '2'],
        ['', '', ''],
        ['1', '', '5'],
      ]
    );
    expect(messages(p)).toEqual(['4: No part number on this row.']);
    expect(structure(p)).toEqual(['>PUR-300 x2']);
  });

  it('refuses a file with no structure column before looking at any row', () => {
    const { columns, rows } = file(['Part Number', 'Qty'], ['PUR-300', '2']);
    const result = planBomImport(rows, detectBomFieldMap(columns), {
      targetPartNumber: 'ASM-100',
    });
    expect('edges' in result).toBe(false);
    expect(messages(result)[0]).toContain('catalog import, not a BOM');
  });

  it('refuses a file larger than the cap, rather than working through it', () => {
    const header = ['Level', 'Part Number', 'Qty'];
    const rows: BomImportSourceRow[] = Array.from({ length: 11 }, (_, i) => ({
      line: i + 2,
      values: { Level: '1', 'Part Number': `PUR-${i}`, Qty: '1' },
    }));
    const result = planBomImport(rows, detectBomFieldMap(header), {
      targetPartNumber: 'ASM-100',
      maxRows: 10,
    });
    expect('edges' in result).toBe(false);
    expect(messages(result)[0]).toContain('has 11 rows and the limit is 10');
  });

  it('names a quantity of zero as the usage it is not', () => {
    const p = plan(['Level', 'Part Number', 'Qty'], [['1', 'PUR-300', '0']]);
    expect(messages(p)).toEqual(['2: A quantity of 0 is not a usage.']);
  });

  it('names a negative quantity', () => {
    const p = plan(['Level', 'Part Number', 'Qty'], [['1', 'PUR-300', '-2']]);
    expect(messages(p)).toEqual(['2: A quantity of -2 is not a usage.']);
  });
});

// ---------------------------------------------------------------------------
// What a referenced part should become if it has to be created
// ---------------------------------------------------------------------------

describe('the parts a file references', () => {
  it('lists every part number once, in first-seen order', () => {
    const p = plan(
      ['Level', 'Part Number', 'Qty'],
      [
        ['1', 'SUB-200', '1'],
        ['2', 'PUR-300', '2'],
        ['1', 'SUB-210', '1'],
        ['2', 'PUR-300', '3'],
      ]
    );
    expect(p.partNumbers).toEqual(['SUB-200', 'PUR-300', 'SUB-210']);
  });

  it('names a new part from Description when there is no Name column', () => {
    const p = plan(
      ['Level', 'Part Number', 'Qty', 'Description'],
      [['1', 'PUR-300', '2', 'Screw, M3x8, A2']]
    );
    const made = p.newParts.get('PUR-300');
    expect(made?.name).toBe('Screw, M3x8, A2');
    expect(made?.description).toBe('Screw, M3x8, A2');
  });

  it('prefers Name over Description', () => {
    const p = plan(
      ['Level', 'Part Number', 'Qty', 'Name', 'Description'],
      [['1', 'PUR-300', '2', 'M3 screw', 'Screw, M3x8, A2']]
    );
    expect(p.newParts.get('PUR-300')?.name).toBe('M3 screw');
  });

  /* A part created with an empty name is unusable in every list that renders it. */
  it('falls back to the part number rather than an empty name', () => {
    const p = plan(['Level', 'Part Number', 'Qty'], [['1', 'PUR-300', '2']]);
    expect(p.newParts.get('PUR-300')?.name).toBe('PUR-300');
  });

  /*
   * Without this, a three-level import creates every new sub-assembly as PURCHASED — the
   * default for a part nothing is known about — and the part master comes out of its first
   * import claiming the input shaft assembly is something the company buys in.
   */
  it('categorises a part the file gives children to as an assembly', () => {
    const p = plan(
      ['Level', 'Part Number', 'Qty'],
      [
        ['1', 'SUB-200', '1'],
        ['2', 'PUR-300', '4'],
      ]
    );
    expect(p.newParts.get('SUB-200')?.category).toBe('ASSEMBLY');
    // A leaf is left unknown, so the caller's own default applies to it.
    expect(p.newParts.get('PUR-300')?.category).toBeNull();
  });

  it('never overrides a category the file states', () => {
    const p = plan(
      ['Level', 'Part Number', 'Qty', 'Category'],
      [
        ['1', 'SUB-210', '1', 'mechanical'],
        ['2', 'PUR-310', '4', ''],
      ]
    );
    expect(p.newParts.get('SUB-210')?.category).toBe('MECHANICAL');
  });

  /*
   * In a parent/child file the parent is named on the CHILD's row, where Name, Description,
   * UoM and Category all describe the child. Taking the spec from there created the
   * sub-assembly with the bolt's name and the bolt's category, and its own row later in the
   * file could not correct it.
   */
  it('describes a part from its own row, not from one that only names it as a parent', () => {
    const p = plan(
      ['Parent', 'Part Number', 'Qty', 'Name', 'Category'],
      [
        ['SUB-1', 'BOLT-1', '4', 'Hex Bolt M6', 'purchased'],
        ['ASM-100', 'SUB-1', '1', 'Input Shaft Assembly', 'assembly'],
      ],
      'ASM-100'
    );
    expect(p.newParts.get('SUB-1')?.name).toBe('Input Shaft Assembly');
    expect(p.newParts.get('SUB-1')?.category).toBe('ASSEMBLY');
    expect(p.newParts.get('BOLT-1')?.name).toBe('Hex Bolt M6');
    expect(p.newParts.get('BOLT-1')?.category).toBe('PURCHASED');
  });

  /* A parent that never gets its own row still needs a usable name. */
  it('falls back to the part number for a parent the file never describes', () => {
    const p = plan(
      ['Parent', 'Part Number', 'Qty', 'Name'],
      [['SUB-2', 'BOLT-2', '4', 'Hex Bolt M6']],
      'ASM-100'
    );
    expect(p.newParts.get('SUB-2')?.name).toBe('SUB-2');
    expect(p.newParts.get('SUB-2')?.name).not.toBe('Hex Bolt M6');
    // It has a child, so the assembly inference still applies.
    expect(p.newParts.get('SUB-2')?.category).toBe('ASSEMBLY');
  });

  it('canonicalises the unit and the category', () => {
    const p = plan(
      ['Level', 'Part Number', 'Qty', 'UoM', 'Category'],
      [['1', 'PUR-300', '2', 'pcs', 'raw material']]
    );
    expect(p.newParts.get('PUR-300')?.uom).toBe('ea');
    expect(p.newParts.get('PUR-300')?.category).toBe('RAW_MATERIAL');
  });

  it('reports a category it does not recognise instead of inventing one', () => {
    const p = plan(
      ['Level', 'Part Number', 'Qty', 'Category'],
      [['1', 'PUR-300', '2', 'widget']]
    );
    expect(messages(p)[0]).toContain('"widget" is not a part category');
    expect(p.newParts.get('PUR-300')?.category).toBeNull();
  });

  it('reports a unit it does not recognise', () => {
    const p = plan(['Level', 'Part Number', 'Qty', 'UoM'], [['1', 'PUR-300', '2', 'furlongs']]);
    expect(messages(p).some((m) => m.includes('"furlongs" is not a unit'))).toBe(true);
  });
});

/*
 * Importing a schematic tool's bill of materials.
 *
 * Every header spelling asserted below was read from the tool's own exporter — KiCad's CLI
 * field labels and the python scripts it still ships, Altium's Report Manager default column
 * set — rather than recalled. A spelling guessed wrong here does not fail: it quietly maps a
 * column to the wrong field, and the import succeeds with the wrong data in it.
 */
describe('ECAD profiles', () => {
  describe('designator counting', () => {
    it('counts a range as the parts it stands for', () => {
      // The KiCad CLI collapses runs with "-" by default, so this is its ordinary output.
      expect(countDesignators('C3,C5,C7,C13-C15,C20,C29-C31')).toBe(10);
    });

    it('agrees with the BOM table, which expands ranges the same way', () => {
      // Mirrors countRefDesignators in frontend/src/components/part/BomTab.tsx case for case.
      expect(countDesignators('R1-R4')).toBe(4);
      expect(countDesignators('R1 - R4')).toBe(4);
      expect(countDesignators('C13..C15')).toBe(3);
      expect(countDesignators('C29–C31')).toBe(3);
      expect(countDesignators('R1,R2,R3')).toBe(3);
      expect(countDesignators('R1, R2, R3')).toBe(3);
    });

    it('does not read a hyphenated name as a range', () => {
      expect(countDesignators('J1-A')).toBe(1);
      expect(countDesignators('TP-1')).toBe(1);
      expect(countDesignators('R4-R1')).toBe(1);
      expect(countDesignators('R1-C4')).toBe(1);
    });

    it('is zero for nothing, so a blank is not a placement', () => {
      expect(countDesignators(null)).toBe(0);
      expect(countDesignators('')).toBe(0);
      expect(countDesignators('   ')).toBe(0);
    });
  });

  describe('merging the designators of grouped rows', () => {
    it('keeps file order and drops a repeat', () => {
      expect(joinDesignators('R1, R2', 'R3')).toBe('R1, R2, R3');
      expect(joinDesignators('R1', 'r1')).toBe('R1');
      expect(joinDesignators(null, 'R1')).toBe('R1');
      expect(joinDesignators(null, null)).toBeNull();
    });
  });

  describe('fitment', () => {
    it('reads KiCad DNP and Altium Fitted with opposite polarity', () => {
      // KiCad: a value means do-not-place. Its fitted rows leave the cell empty.
      expect(isNotFittedCell('DNP', true)).toBe(true);
      expect(isNotFittedCell('', true)).toBe(false);
      // Altium: the column is called Fitted, so a value means the opposite.
      expect(isNotFittedCell('Not Fitted', false)).toBe(true);
      expect(isNotFittedCell('Fitted', false)).toBe(false);
      // A cell that names itself is read as what it says, whatever the column is called.
      expect(isNotFittedCell('DNP', false)).toBe(true);
      expect(isNotFittedCell('Fitted', true)).toBe(false);
      // Bare yes/no follows the column.
      expect(isNotFittedCell('Yes', true)).toBe(true);
      expect(isNotFittedCell('Yes', false)).toBe(false);
      expect(isNotFittedCell('No', false)).toBe(true);
    });

    it('finds the column whatever it is called', () => {
      expect(findFitmentColumns(['Refs', 'Qty', 'DNP'])[0]?.column).toBe('DNP');
      expect(findFitmentColumns(['Refs', 'Qty', 'DNP'])[0]?.skipWhenTruthy).toBe(true);
      expect(findFitmentColumns(['Designator', 'Fitted'])[0]?.skipWhenTruthy).toBe(false);
      expect(findFitmentColumns(['Value', 'Do Not Place'])[0]?.skipWhenTruthy).toBe(true);
      expect(findFitmentColumns(['Refs', 'Qty', 'Value'])).toEqual([]);
      // Both of KiCad's, in table order, so neither is silently ignored.
      expect(findFitmentColumns(['Refs', 'DNP', 'Exclude from BOM']).map((f) => f.column)).toEqual([
        'DNP',
        'Exclude from BOM',
      ]);
    });
  });

  describe('column mapping', () => {
    it('maps the KiCad CLI default columns', () => {
      // kicad-cli sch export bom: Refs, Value, Footprint, Qty, DNP.
      const map = detectBomFieldMap(['Refs', 'Value', 'Footprint', 'Qty', 'DNP'], undefined, 'KICAD');
      expect(map.refDesignators).toBe('Refs');
      expect(map.quantity).toBe('Qty');
      expect(map.name).toBe('Value');
    });

    it('maps the KiCad GUI preset columns', () => {
      const map = detectBomFieldMap(
        ['Reference', 'Qty', 'Value', 'DNP', 'Footprint', 'Datasheet'],
        undefined,
        'KICAD'
      );
      expect(map.refDesignators).toBe('Reference');
      expect(map.quantity).toBe('Qty');
    });

    it('maps the legacy KiCad script columns, which spell quantity differently', () => {
      const map = detectBomFieldMap(['Reference(s)', 'Qnty', 'Value', 'Footprint'], undefined, 'KICAD');
      expect(map.refDesignators).toBe('Reference(s)');
      expect(map.quantity).toBe('Qnty');
    });

    it('reads Altium Comment as the part name, not as a note', () => {
      // Altium Report Manager defaults: Comment is the component value, "10k", not a remark.
      const map = detectBomFieldMap(
        ['Comment', 'Description', 'Designator', 'Footprint', 'LibRef', 'Quantity'],
        undefined,
        'ALTIUM'
      );
      expect(map.name).toBe('Comment');
      expect(map.notes).toBeUndefined();
      expect(map.description).toBe('Description');
      expect(map.refDesignators).toBe('Designator');
      expect(map.quantity).toBe('Quantity');
    });

    it('leaves Comment as a note for every other file, which is what the word means', () => {
      const map = detectBomFieldMap(['Part Number', 'Level', 'Qty', 'Comment']);
      expect(map.notes).toBe('Comment');
      expect(map.name).toBeUndefined();
    });

    it('declares an override for both profiles and none for generic', () => {
      expect(PROFILE_HEADER_OVERRIDES.GENERIC).toEqual({});
      expect(PROFILE_HEADER_OVERRIDES.KICAD.name).toContain('value');
      expect(PROFILE_HEADER_OVERRIDES.ALTIUM.name).toContain('comment');
    });
  });

  describe('shape', () => {
    it('is FLAT for a chosen profile and refused for a generic file', () => {
      const map = { childPartNumber: 'Part Number' };
      expect(detectBomShape(map)).toBeNull();
      expect(detectBomShape(map, 'GENERIC')).toBeNull();
      expect(detectBomShape(map, 'KICAD')).toBe('FLAT');
      expect(detectBomShape(map, 'ALTIUM')).toBe('FLAT');
    });

    it('still prefers a structure column when the file has one', () => {
      expect(detectBomShape({ childPartNumber: 'c', level: 'Level' }, 'KICAD')).toBe('INDENTED');
      expect(detectBomShape({ childPartNumber: 'c', parentPartNumber: 'p' }, 'KICAD')).toBe(
        'PARENT_CHILD'
      );
    });

    it('tells a generic file with no structure how to be read', () => {
      const { columns, rows } = file(['Part Number', 'Qty'], ['R-1001', '3']);
      const result = planBomImport(rows, detectBomFieldMap(columns, rows), {
        targetPartNumber: 'ASM-100',
      });
      expect('problems' in result && result.problems[0].message).toContain('KiCad or Altium');
    });
  });

  describe('a flat file', () => {
    it('hangs every row off the target', () => {
      /*
       * A real Altium export, plus the one column it does not ship with: a part number. The
       * schematic has to carry it as a symbol parameter, because nothing else in the file
       * identifies a part to a part master — Comment is "10k" and LibRef names a library symbol.
       */
      const p = ecadPlan(
        ['Designator', 'Comment', 'Description', 'Quantity', 'Part Number'],
        [
          ['R1, R2', '10k', 'Res 10k 1% 0603', '2', 'R-1001'],
          ['C1', '100nF', 'Cap 100nF X7R', '1', 'C-2002'],
        ],
        'ALTIUM'
      );
      expect(p.shape).toBe('FLAT');
      expect(p.edges.every((e) => e.parentPartNumber === null)).toBe(true);
      expect(p.edges.map((e) => e.childPartNumber)).toEqual(['R-1001', 'C-2002']);
      // Comment named the part; Description described it; neither became a note.
      expect(p.newParts.get('R-1001')?.name).toBe('10k');
      expect(p.newParts.get('R-1001')?.description).toBe('Res 10k 1% 0603');
      expect(p.edges[0].notes).toBeNull();
    });

    it('adds up an ungrouped export instead of silently dropping the repeats', () => {
      /*
       * The regression this whole shape exists for. One row per designator, quantity 1 each.
       * Under the restatement rule the second and third rows are repeats with an identical
       * quantity and are dropped without a word, leaving an assembly that needs one resistor
       * instead of three.
       */
      const p = ecadPlan(
        ['Reference', 'Part Number'],
        [
          ['R1', 'R-1001'],
          ['R2', 'R-1001'],
          ['R3', 'R-1001'],
        ],
        'KICAD'
      );
      expect(p.edges).toHaveLength(1);
      expect(p.edges[0].quantity).toBe(3);
      expect(p.edges[0].refDesignators).toBe('R1, R2, R3');
    });

    it('takes the quantity from the designators when the file states none', () => {
      const p = ecadPlan(
        ['Reference(s)', 'Part Number'],
        [
          ['R1,R2,R3', 'R-1001'],
          ['C13-C15', 'C-2002'],
          ['', 'PCB-1'],
        ],
        'KICAD'
      );
      expect(p.edges.map((e) => e.quantity)).toEqual([3, 3, 1]);
    });

    it('believes the quantity column over the designators when the file has one', () => {
      // A file that HAS the column and left a cell empty has a hole in it; do not paper over it.
      const { columns, rows } = file(
        ['Refs', 'Qty', 'Part Number'],
        ['R1,R2,R3', '', 'R-1001']
      );
      const result = planBomImport(rows, detectBomFieldMap(columns, rows, 'KICAD'), {
        targetPartNumber: 'ASM-100',
        profile: 'KICAD',
      });
      expect('problems' in result && result.problems.some((pr) => /no quantity/i.test(pr.message))).toBe(
        true
      );
    });

    it('imports a not-populated position as an empty one rather than dropping it', () => {
      /*
       * The row used to be discarded. It is kept now that `BomLine.fitted` can say the position
       * is empty, so the designator that says WHICH footprint is unstuffed survives the import
       * and nothing is costed or purchased against it.
       */
      const p = ecadPlan(
        ['Refs', 'Qty', 'Part Number', 'DNP'],
        [
          ['R1', '1', 'R-1001', ''],
          ['R2', '1', 'R-9999', 'DNP'],
          ['C1', '1', 'C-2002', ''],
        ],
        'KICAD'
      );
      expect(p.edges.map((e) => [e.childPartNumber, e.fitted])).toEqual([
        ['R-1001', true],
        ['R-9999', false],
        ['C-2002', true],
      ]);
      // Nothing was thrown away, so nothing is reported as skipped.
      expect(p.notFittedSkipped).toBe(0);
      expect(p.notFittedImported).toBe(1);
    });

    it('reads an Altium Fitted column the other way round', () => {
      const p = ecadPlan(
        ['Designator', 'Quantity', 'Part Number', 'Fitted'],
        [
          ['R1', '1', 'R-1001', 'Fitted'],
          ['R2', '1', 'R-9999', 'Not Fitted'],
        ],
        'ALTIUM'
      );
      // The polarity is the point: `Fitted` means the opposite of KiCad's `DNP`.
      expect(p.edges.map((e) => [e.childPartNumber, e.fitted])).toEqual([
        ['R-1001', true],
        ['R-9999', false],
      ]);
    });

    it('counts not-fitted PLACEMENTS, not not-fitted rows', () => {
      /*
       * The dialog renders this as a component count, and a grouped export puts many
       * designators on one row, so counting rows understated what was dropped.
       *
       * The dropped row names NO PART, which is now what it takes to be dropped at all — and is
       * the real case this count was written for: KiCad emits a row per DNP test point, and a
       * test point has no part number to give.
       */
      const p = ecadPlan(
        ['Refs', 'Value', 'Qty', 'DNP', 'Part Number'],
        [
          ['R1,R2', '10k', '2', '', 'R-1001'],
          ['TP1,TP2,TP3', 'TestPoint', '3', 'DNP', ''],
        ],
        'KICAD'
      );
      expect(p.notFittedSkipped).toBe(3);
      // Dropped, so it is not among the positions imported as empty.
      expect(p.notFittedImported).toBe(0);
    });

    it('honours a second fitment column instead of ignoring it', () => {
      /*
       * KiCad emits `Exclude from BOM` alongside `DNP`. Taking only the first match imported
       * the excluded row as a component the assembly needs, with nothing reported.
       */
      const p = ecadPlan(
        ['Refs', 'Value', 'Qty', 'Part Number', 'DNP', 'Exclude from BOM'],
        [
          ['R1', '10k', '1', 'R-1001', '', ''],
          ['R2', '10k', '1', 'R-1002', '', 'Excluded'],
          ['R3', '10k', '1', 'R-1003', 'DNP', ''],
        ],
        'KICAD'
      );
      expect(p.problems).toEqual([]);
      expect(p.edges.map((e) => [e.childPartNumber, e.fitted])).toEqual([
        ['R-1001', true],
        ['R-1002', false],
        ['R-1003', false],
      ]);
      expect(p.notFittedImported).toBe(2);
    });

    it('imports a wholly depopulated variant instead of refusing it', () => {
      /*
       * A depopulated variant — every row marked DNP — used to be refused outright, because
       * every row was dropped and nothing was left. It imports now: the variant genuinely IS
       * that board with nothing stuffed, and that is exactly what a BOM of empty positions
       * says.
       */
      const p = ecadPlan(
        ['Refs', 'Value', 'Qty', 'DNP', 'Part Number'],
        [['R1,R2,R3', '10k', '3', 'DNP', 'R-1001']],
        'KICAD'
      );
      expect(p.problems).toEqual([]);
      expect(p.edges.map((e) => [e.childPartNumber, e.fitted])).toEqual([['R-1001', false]]);
      expect(p.notFittedImported).toBe(1);
    });

    it('refuses a file whose not-fitted rows name no part, and keeps the count', () => {
      /*
       * What is left of the refusal above. A file of DNP rows with no part numbers has nothing
       * to attach an empty position to, so there is still nothing to import — and the count
       * must survive the early return, or the dialog cannot even show that rows were left out.
       * Planned directly rather than through `ecadPlan`, which asserts a plan came back.
       */
      const header = ['Refs', 'Value', 'Qty', 'DNP', 'Part Number'];
      const { columns, rows } = file(header, ['R1,R2,R3', '10k', '3', 'DNP', '']);
      const result = planBomImport(rows, detectBomFieldMap(columns, rows, 'KICAD'), {
        targetPartNumber: 'ASM-100',
        profile: 'KICAD',
      });
      expect(result.problems).toEqual([
        {
          line: null,
          message:
            'Every row in this file is marked as not fitted and names no part, so there is ' +
            'nothing to import. A not-fitted row that names a part is imported as an empty ' +
            'position.',
        },
      ]);
      expect(result.notFittedSkipped).toBe(3);
    });

    it("reads KiCad's own word for it, from the vocabulary and not from a guess", () => {
      const p = ecadPlan(
        ['Refs', 'Value', 'Qty', 'Part Number', 'Exclude from BOM'],
        [
          ['R1', '10k', '1', 'R-1001', ''],
          ['R2', '10k', '1', 'R-1002', 'Excluded'],
        ],
        'KICAD'
      );
      expect(p.edges.map((e) => [e.childPartNumber, e.fitted])).toEqual([
        ['R-1001', true],
        ['R-1002', false],
      ]);
    });

    it('keeps a row whose do-not-place cell holds something it does not recognise', () => {
      /*
       * The guard on a reverted change. Treating any text in a do-not-place column as a flag
       * dropped all of these, every one of which had always imported — and quietly, since the
       * count says a position went but never which. '2' and '0.0' are the sharp end: '0' and
       * '1' were kept, so numbers dropped or survived according to nothing a user could see.
       */
      for (const cell of ['n/a', 'na', 'none', 'tbd', '2026-01-05', 'see note 3', '2', '0.0']) {
        const p = ecadPlan(
          ['Refs', 'Value', 'Qty', 'Part Number', 'DNP'],
          [['R1', '10k', '1', 'R-1001', cell]],
          'KICAD'
        );
        expect({ cell, kept: p.edges.map((e) => e.childPartNumber) }).toEqual({
          cell,
          kept: ['R-1001'],
        });
        expect({ cell, skipped: p.notFittedSkipped }).toEqual({ cell, skipped: 0 });
      }
    });

    it('merges the designators of DROPPED rows before counting them', () => {
      // Two dropped rows sharing R2 are three positions, not four — the same arithmetic the
      // merge rule applies to kept rows. Part-less, since that is what is dropped now.
      const p = ecadPlan(
        ['Refs', 'Value', 'Qty', 'Part Number', 'DNP'],
        [
          ['C1', '1u', '1', 'C-1', ''],
          ['R1,R2', '10k', '2', '', 'DNP'],
          ['R2,R3', '10k', '2', '', 'DNP'],
        ],
        'KICAD'
      );
      expect(p.notFittedSkipped).toBe(3);
    });

    it('counts a dropped row by its quantity when the file names no designators', () => {
      // The grouped case the count exists for: reading designators alone reported one. The
      // dropped row names no part, which is what it now takes to be dropped.
      const p = ecadPlan(
        ['Part Number', 'Value', 'Qty', 'DNP'],
        [
          ['', '10k', '20', 'DNP'],
          ['R-1002', '1k', '3', ''],
        ],
        'KICAD'
      );
      expect(p.notFittedSkipped).toBe(20);
    });

    it('still names the fitment count when another row is also wrong', () => {
      /*
       * Guarding the message on `problems` being empty brought the false "no rows with a part
       * number" back the moment one unrelated row had something wrong with it — which is when
       * the user most needs to know what became of the others.
       */
      // The dropped rows name no part — what it now takes to be dropped — while the row that
      // IS fitted and names none is the unrelated problem.
      const header = ['Refs', 'Part Number', 'DNP'];
      const { columns, rows } = file(
        header,
        ['R1', '', 'DNP'],
        ['R2', '', 'DNP'],
        ['TP1', '', 'no']
      );
      const result = planBomImport(rows, detectBomFieldMap(columns, rows, 'KICAD'), {
        targetPartNumber: 'ASM-100',
        profile: 'KICAD',
      });
      expect(result.problems).toEqual([
        { line: 4, message: 'No part number on this row.' },
        {
          line: null,
          message:
            'Nothing is left to import: 2 positions are marked as not fitted with no part ' +
            'number, and the rows above could not be read.',
        },
      ]);
      expect(result.notFittedSkipped).toBe(2);
    });

    it('counts the merged designators rather than adding the quantities up', () => {
      /*
       * The same row printed twice is three capacitors, not six. Adding read the de-duplicated
       * designator list and the summed quantity out of one merge disagreeing with each other,
       * and wrote a line the part page complains about on sight.
       */
      const p = ecadPlan(
        ['Reference', 'Value', 'Part Number', 'Qty'],
        [
          ['C13,C14,C15', '100nF', 'CAP-100N', '3'],
          ['C13,C14,C15', '100nF', 'CAP-100N', '3'],
        ],
        'KICAD'
      );
      expect(p.edges).toHaveLength(1);
      expect(p.edges[0].quantity).toBe(3);
      expect(p.edges[0].refDesignators).toBe('C13, C14, C15');
    });

    it('counts the union where two groups overlap', () => {
      const p = ecadPlan(
        ['Reference', 'Part Number', 'Qty'],
        [
          ['R1,R2', 'RES-10K', '2'],
          ['R2,R3', 'RES-10K', '2'],
        ],
        'KICAD'
      );
      expect(p.edges[0].quantity).toBe(3);
      expect(p.edges[0].refDesignators).toBe('R1, R2, R3');
    });

    it('still totals an ungrouped export, one row per designator', () => {
      // The case the summing was put there for, and the one it got right: each row contributes
      // a designator no other row has, so counting the union and adding up agree.
      const p = ecadPlan(
        ['Reference', 'Part Number', 'Qty'],
        [
          ['R1', 'RES-10K', '1'],
          ['R2', 'RES-10K', '1'],
          ['R3', 'RES-10K', '1'],
        ],
        'KICAD'
      );
      expect(p.edges[0].quantity).toBe(3);
    });

    it('falls back to adding up where the file has no designators to count', () => {
      const p = ecadPlan(
        ['Value', 'Part Number', 'Qty'],
        [
          ['100nF', 'CAP-100N', '2'],
          ['100nF', 'CAP-100N', '3'],
        ],
        'KICAD'
      );
      expect(p.edges[0].quantity).toBe(5);
    });

    it('takes the manufacturer part number over a distributor order code', () => {
      /*
       * The refusal for a file with no part number tells the user to export "the manufacturer
       * part number you buy against". Before these spellings existed that instruction could not
       * be followed — an MPN column was invisible, and a Digi-Key code in the same file was
       * quietly made the part number instead.
       */
      const p = ecadPlan(
        ['Reference', 'Value', 'Qty', 'Manufacturer', 'MPN', 'Supplier', 'SKU'],
        [['R1,R2', '10k', '2', 'Yageo', 'RC0402FR-0710KL', 'Digi-Key', '311-10.0KHRCT-ND']],
        'KICAD'
      );
      expect(p.edges[0].childPartNumber).toBe('RC0402FR-0710KL');
    });

    it("reads Altium's Manufacturer Part Number 1 as the part number", () => {
      const p = ecadPlan(
        ['Designator', 'Comment', 'Quantity', 'Manufacturer Part Number 1'],
        [['R1, R2', '10k', '2', 'RC0402FR-0710KL']],
        'ALTIUM'
      );
      expect(p.edges[0].childPartNumber).toBe('RC0402FR-0710KL');
    });

    it('leaves out a not-fitted row that names no part, rather than refusing the file', () => {
      /*
       * A stock KiCad export's DNP rows are often test points, fiducials and mounting holes,
       * which have no part number to give. Read in the other order the row raised "No part
       * number on this row.", and one problem refuses the whole import — so a plain KiCad
       * export could not be imported at all without hand-editing it.
       */
      const p = ecadPlan(
        ['Refs', 'Value', 'Qty', 'Part Number', 'DNP'],
        [
          ['R1', '10k', '1', 'R-1001', ''],
          ['TP1', 'TestPoint', '1', '', 'DNP'],
          ['H1', 'MountingHole', '1', '', 'DNP'],
          ['C1', '100nF', '1', 'C-2002', ''],
        ],
        'KICAD'
      );
      expect(p.problems).toEqual([]);
      expect(p.notFittedSkipped).toBe(2);
      expect(p.edges.map((e) => e.childPartNumber)).toEqual(['R-1001', 'C-2002']);
    });

    it('still reports a FITTED row that names no part', () => {
      // The fix must not swallow the real case: a row meant to be a component, with the part
      // number left out, is still the user's mistake to see.
      const p = ecadPlan(
        ['Refs', 'Value', 'Qty', 'Part Number', 'DNP'],
        [
          ['R1', '10k', '1', '', ''],
          ['C1', '100nF', '1', 'C-2002', ''],
        ],
        'KICAD'
      );
      expect(p.problems).toEqual([{ line: 2, message: 'No part number on this row.' }]);
      expect(p.notFittedSkipped).toBe(0);
    });

    it('does not take fitment off a generic file, which means something else by it', () => {
      const p = plan(
        ['Level', 'Part Number', 'Qty', 'Fitted'],
        [['1', 'BRK-1', '1', 'Not Fitted']]
      );
      expect(p.notFittedSkipped).toBe(0);
      expect(p.edges).toHaveLength(1);
    });
  });
});
