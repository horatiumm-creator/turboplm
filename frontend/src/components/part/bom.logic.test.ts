/**
 * The BOM decisions that are arithmetic rather than rendering.
 *
 * Nothing here mounts a component. What these cover is the two pure functions `BomTab`
 * exports, both of which decide something that is nearly invisible from the screen: which
 * line of an indented BOM may be edited, and which lines a renumber has to be handed. Both
 * were got wrong once by one step, and in both cases the wrong answer looked plausible — an
 * Edit button that answers 409, a renumber that collides with a line nobody can see.
 */
import { describe, expect, it } from 'vitest';
import type { BomTreeNode } from '../../api/types';
import { renumberOperations, toRows, type TreeRow } from './BomTab';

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
