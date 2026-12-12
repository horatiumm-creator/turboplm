import type { Response } from 'express';

/**
 * CSV writing, shared by every route that offers a download.
 *
 * This lived privately in routes/erp.ts, and had been copied verbatim into bom.ts,
 * materials.ts and releaseRecord.ts by the time there were four of them. It was lifted here
 * because the formula neutralisation below is the part that must not be re-derived: a BOM
 * line's notes and ref designators are user-written text going straight into a cell, so a
 * copy of this logic that forgot the neutralisation would turn an export into the attack.
 */

/**
 * RFC 4180 quoting plus formula neutralization: cells starting with = + - @ or tab
 * are prefixed with a single quote so spreadsheet apps treat them as text
 * (CSV-injection mitigation; numeric columns never start with those characters).
 */
export function csvField(value: string): string {
  const neutralized = /^[=+\-@\t]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(neutralized) ? `"${neutralized.replace(/"/g, '""')}"` : neutralized;
}

export function csvRow(fields: string[]): string {
  return fields.map(csvField).join(',');
}

export function sendCsv(res: Response, fileName: string, rows: string[]): void {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.send(rows.join('\r\n') + '\r\n');
}

export function safeFileToken(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, '_');
}
