/**
 * The BOM decisions that are arithmetic rather than rendering.
 *
 * Nothing here mounts a component. What these cover are the pure functions `BomTab` exports,
 * each of which decides something that is nearly invisible from the screen: which line of an
 * indented BOM may be edited, which lines a renumber has to be handed, and the two quiet
 * disagreements a line can carry — a designator list that does not match its quantity, and a
 * unit that is not the one the part is stocked in. The first two were got wrong once by one
 * step, and in both cases the wrong answer looked plausible — an Edit button that answers 409,
 * a renumber that collides with a line nobody can see. The last two are warnings, so the way
 * they fail is by crying wolf: a range like `R1-R4` counted as one designator would fire on
 * the most common correct input there is, and a warning that is usually wrong is not read.
 */
import { describe, expect, it } from 'vitest';
import type { BomTreeNode } from '../../api/types';
import {
  countRefDesignators,
  refDesignatorWarning,
  renumberOperations,
  toRows,
  uomWarning,
  type TreeRow,
} from './BomTab';

/**
 * Which line of an indented BOM may be edited — the off-by-one-level, pinned.
 *
 * A row's line does not belong to the row; it belongs to the assembly ABOVE it. So a row asks
 * its PARENT whether it may be edited, and the first level asks the revision on screen. Get
 * that wrong by one and the mistake is almost invisible on a two-level BOM, where the
 * parent's state and the child's usually agree — and then a reader on a deep assembly is
 * offered an Edit button that answers 409, or refused one that would have worked.
 *
 * The fixture is built so a single-level mistake produces a visibly different answer on every
 * row: the released sub-assembly holds an In Work child, and the In Work sub-assembly holds a
 * released one. Anything that reads the node's own revision instead of its parent's gets both
 * of them backwards.
 */
const node = (
  partNumber: string,
  lineId: number,
  bomEditable: boolean,
  children: BomTreeNode[] = []
): BomTreeNode => ({
  line: {
    id: lineId,
    findNumber: 10,
    quantity: 1,
    uom: 'ea',
    fitted: true,
    refDesignators: null,
    notes: null,
    effectiveFrom: null,
    effectiveTo: null,
    alternates: [],
  },
  part: { id: lineId * 100, partNumber, name: partNumber, category: 'MECHANICAL', uom: 'ea' },
  revision: { id: lineId * 10, revision: 'A', lifecycle: bomEditable ? 'IN_WORK' : 'RELEASED' },
  unreleased: bomEditable,
  cycle: false,
  bomEditable,
  children,
});

/** SUB-WORK is editable and holds SCREW; SUB-DONE is not and holds BRACKET. */
const fixture: BomTreeNode[] = [
  node('SUB-WORK', 1, true, [node('SCREW', 3, false)]),
  node('SUB-DONE', 2, false, [node('BRACKET', 4, true)]),
];

const flatten = (rows: TreeRow[]): Array<{ part: string; editable: boolean; owner: string }> =>
  rows.flatMap((row) => [
    {
      part: row.node.part.partNumber,
      editable: row.lineEditable,
      owner: row.owner ? row.owner.part.partNumber : '(viewed revision)',
    },
    ...flatten(row.children ?? []),
  ]);

describe('toRows', () => {
  it('takes a line’s editability from the assembly above it, not from the line’s own part', () => {
    expect(flatten(toRows(fixture, '', 0, true, true, null))).toEqual([
      // First level: owned by the revision on screen, which is editable.
      { part: 'SUB-WORK', editable: true, owner: '(viewed revision)' },
      // Under an editable assembly — even though the SCREW's own revision is Released.
      { part: 'SCREW', editable: true, owner: 'SUB-WORK' },
      { part: 'SUB-DONE', editable: true, owner: '(viewed revision)' },
      // Under a released assembly — even though the BRACKET's own revision is In Work.
      { part: 'BRACKET', editable: false, owner: 'SUB-DONE' },
    ]);
  });

  it('turns everything off when the revision on screen is not editable', () => {
    // The tab-level gate is constant all the way down, so a released product's BOM reads as
    // read-only even where a sub-assembly underneath it is In Work and writable.
    expect(flatten(toRows(fixture, '', 0, false, true, null)).every((r) => !r.editable)).toBe(
      true
    );
  });

  it('gives every occurrence of a shared sub-assembly its own key', () => {
    // A sub-assembly used twice appears twice, and the two copies must not collide: the key is
    // the PATH, not the line id, or expanding one branch would expand the other.
    const shared = node('SUB-WORK', 1, true, [node('SCREW', 3, false)]);
    const keys = toRows([shared, { ...shared }], '', 0, true, true, null).map((r) => r.key);
    expect(new Set(keys).size).toBe(2);
    expect(keys[0]).not.toBe(keys[1]);
  });
});

/**
 * Renumbering in tens — the arithmetic, and the set it has to be given.
 *
 * The multiplication was never the risky part. What went wrong in practice was WHICH lines
 * were handed in: the button used to read them off the rendered table, and the As-of picker
 * filters that table, so with an effectivity date set it renumbered a subset while the server
 * validated against the whole revision. These tests state the contract the caller has to
 * meet — every direct child, in the order the numbers should follow — and then pin what a
 * subset would have produced, which is the collision that made the bug so hard to read.
 */
describe('renumberOperations', () => {
  it('puts the lines on 10, 20, 30 in the order given', () => {
    expect(
      renumberOperations([
        { id: 7, findNumber: 3 },
        { id: 8, findNumber: 11 },
        { id: 9, findNumber: 94 },
      ])
    ).toEqual([
      { op: 'update', bomLineId: 7, findNumber: 10 },
      { op: 'update', bomLineId: 8, findNumber: 20 },
      { op: 'update', bomLineId: 9, findNumber: 30 },
    ]);
  });

  it('leaves out a line already on its target number', () => {
    // An update that changes nothing is still a row in the change history saying somebody
    // edited this line.
    expect(
      renumberOperations([
        { id: 1, findNumber: 10 },
        { id: 2, findNumber: 25 },
        { id: 3, findNumber: 30 },
      ])
    ).toEqual([{ op: 'update', bomLineId: 2, findNumber: 20 }]);
  });

  it('asks for nothing when the numbers are already in tens', () => {
    expect(
      renumberOperations([
        { id: 1, findNumber: 10 },
        { id: 2, findNumber: 20 },
      ])
    ).toEqual([]);
    expect(renumberOperations([])).toEqual([]);
  });

  it('shows why a filtered subset is the wrong input', () => {
    /*
     * The BOM is 10, 20, 30, 40 and an effectivity filter leaves 10 and 40 on screen. Fed the
     * subset, renumbering wants to move line 4 onto 20 — a number line 2 is still holding, so
     * the server answers "Find number already used" about a line the reader cannot see. Fed
     * the whole revision, there is nothing to do at all.
     */
    const whole = [
      { id: 1, findNumber: 10 },
      { id: 2, findNumber: 20 },
      { id: 3, findNumber: 30 },
      { id: 4, findNumber: 40 },
    ];
    expect(renumberOperations([whole[0], whole[3]])).toEqual([
      { op: 'update', bomLineId: 4, findNumber: 20 },
    ]);
    expect(renumberOperations(whole)).toEqual([]);
  });
});


describe('countRefDesignators', () => {
  it('counts a comma-separated list', () => {
    expect(countRefDesignators('R1, R2, C4')).toBe(3);
  });

  it('counts a space-separated list', () => {
    expect(countRefDesignators('R1 R2 C4')).toBe(3);
  });

  it('survives the separators people actually type', () => {
    expect(countRefDesignators('R1,,R2;  C4,')).toBe(3);
    expect(countRefDesignators('   ')).toBe(0);
    expect(countRefDesignators('')).toBe(0);
  });

  it('expands a range to the designators it stands for', () => {
    expect(countRefDesignators('R1-R4')).toBe(4);
    expect(countRefDesignators('R1-4')).toBe(4);
    expect(countRefDesignators('R1..R4')).toBe(4);
    expect(countRefDesignators('R1 - R4')).toBe(4);
    expect(countRefDesignators('R1–R4')).toBe(4);
  });

  it('mixes ranges and singletons', () => {
    expect(countRefDesignators('R1-R4, C7, J2-J3')).toBe(7);
  });

  /*
   * The cases where a dash is NOT a range. Each counts as the one designator it is, which is
   * the conservative direction: a false 1 can make the warning fire on a correct line, but a
   * false expansion would silence it on a wrong one.
   */
  it('does not treat a hyphenated name as a range', () => {
    expect(countRefDesignators('J1-A')).toBe(1); // connector pin
    expect(countRefDesignators('TP-1')).toBe(1); // hyphenated designator
    expect(countRefDesignators('R4-R1')).toBe(1); // backwards
    expect(countRefDesignators('R2-R2')).toBe(1); // empty
    expect(countRefDesignators('R1-C4')).toBe(1); // two different series
  });

  it('ignores case when matching the two ends of a range', () => {
    expect(countRefDesignators('r1-R4')).toBe(4);
  });
});

describe('refDesignatorWarning', () => {
  it('says nothing when the count matches the quantity', () => {
    expect(refDesignatorWarning('R1, R2, C4', 3)).toBeNull();
  });

  /* The load-bearing silence: a range is the most common correct input. */
  it('says nothing when an expanded range matches the quantity', () => {
    expect(refDesignatorWarning('R1-R4', 4)).toBeNull();
    expect(refDesignatorWarning('R1-R4, C7', 5)).toBeNull();
  });

  it('says nothing when there are no designators at all', () => {
    expect(refDesignatorWarning(null, 4)).toBeNull();
    expect(refDesignatorWarning(undefined, 4)).toBeNull();
    expect(refDesignatorWarning('   ', 4)).toBeNull();
  });

  /* 0.5 m of wire has no half-designator, so there is no count to disagree with. */
  it('says nothing when the quantity is not a whole number', () => {
    expect(refDesignatorWarning('W1', 0.5)).toBeNull();
    expect(refDesignatorWarning('W1', 2.5)).toBeNull();
  });

  it('says nothing when the quantity is missing', () => {
    expect(refDesignatorWarning('R1', undefined)).toBeNull();
    expect(refDesignatorWarning('R1', null)).toBeNull();
    expect(refDesignatorWarning('R1', Number.NaN)).toBeNull();
  });

  it('names the shortfall when places are unaccounted for', () => {
    const warning = refDesignatorWarning('R1, R2', 3);
    expect(warning).toContain('2 designators');
    expect(warning).toContain('quantity of 3');
    expect(warning).toContain('1 place unaccounted for');
  });

  it('pluralises the shortfall', () => {
    expect(refDesignatorWarning('R1', 3)).toContain('2 places unaccounted for');
    expect(refDesignatorWarning('R1', 3)).toContain('1 designator ');
  });

  /*
   * The opposite direction is a different mistake — the quantity was lowered and the list was
   * not — so it must not borrow the shortfall wording.
   */
  it('reports a surplus without claiming anything is unaccounted for', () => {
    const warning = refDesignatorWarning('R1, R2, R3', 2);
    expect(warning).toContain('3 designators');
    expect(warning).toContain('quantity of 2');
    expect(warning).not.toContain('unaccounted');
  });
});

describe('uomWarning', () => {
  it('says nothing when the units agree', () => {
    expect(uomWarning('ea', 'ea')).toBeNull();
  });

  /* `EA` and `ea ` are one unit typed by two people, not a disagreement. */
  it('ignores case and surrounding space', () => {
    expect(uomWarning('EA', 'ea')).toBeNull();
    expect(uomWarning(' ea ', 'EA')).toBeNull();
  });

  it('names both units when they really differ', () => {
    const warning = uomWarning('mm', 'm');
    expect(warning).toContain('mm');
    expect(warning).toContain('m');
  });

  it('says nothing when either side is unknown', () => {
    expect(uomWarning(null, 'ea')).toBeNull();
    expect(uomWarning('ea', undefined)).toBeNull();
    expect(uomWarning('', 'ea')).toBeNull();
    expect(uomWarning('ea', '  ')).toBeNull();
  });
});
