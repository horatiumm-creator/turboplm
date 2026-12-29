import { describe, expect, it } from 'vitest';

import { parseDelimitedTable } from '../src/lib/catalogParse';

/*
 * The row numbers `parseDelimitedTable` reports, which all three importers that read a
 * delimited file now use to tell a user which row to go and look at — the BOM importer, the
 * catalog importer and the ERP exchange. None of them had a unit test on this before; each
 * reported the position in the array instead, which is not the row, because blank rows are
 * dropped during parsing.
 */
const lines = (text: string): number[] =>
  parseDelimitedTable(Buffer.from(text, 'utf8'), 'f.csv').lines;

describe('the row number a delimited file reports', () => {
  it('is the row the spreadsheet shows when there are no blanks', () => {
    expect(lines('PN,Qty\nA,1\nB,2\n')).toEqual([2, 3]);
  });

  it('counts a blank row rather than skipping it', () => {
    // The reported rows must straddle the gap: 2, then 4 — not 2, 3.
    expect(lines('PN,Qty\nA,1\n\nB,2\n')).toEqual([2, 4]);
  });

  it('counts several blank rows, anywhere', () => {
    expect(lines('PN,Qty\n\n\nA,1\n\nB,2\n')).toEqual([4, 6]);
  });

  it('counts blank rows that come BEFORE the header', () => {
    // `headerIndex` is not 0 here, so a count that started from the slice would be wrong.
    expect(lines('\n\nPN,Qty\nA,1\n\nB,2\n')).toEqual([4, 6]);
  });

  it('stays in step with the rows it returns', () => {
    const table = parseDelimitedTable(
      Buffer.from('\nPN,Qty\n\nA,1\n\n\nB,2\n\nC,3', 'utf8'),
      'f.csv'
    );
    expect(table.lines).toHaveLength(table.rows.length);
    expect(table.rows.map((r) => r.PN)).toEqual(['A', 'B', 'C']);
    expect(table.lines).toEqual([4, 7, 9]);
  });

  it('gives a row that spans lines the row number, not its first line', () => {
    /*
     * A quoted field may hold newlines, so one record can cover several lines of the file. The
     * spreadsheet still shows it as one row, and that is the number a user can act on — so the
     * row AFTER a multi-line one is the next row, not several further down.
     */
    const table = parseDelimitedTable(
      Buffer.from('PN,Name\nA,"two\nlines"\nB,plain\n', 'utf8'),
      'f.csv'
    );
    expect(table.rows.map((r) => r.PN)).toEqual(['A', 'B']);
    expect(table.lines).toEqual([2, 3]);
  });
});
