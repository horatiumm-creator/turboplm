import { describe, it, expect } from 'vitest';
import dayjs from 'dayjs';
import {
  formatDate,
  formatBusinessDay,
  businessDayToIso,
  businessDayToPicker,
  isFutureBusinessDay,
} from './businessDay.logic';

/**
 * These exist because the distinction they encode was being lost in production.
 *
 * An ECN's effectivity date went in through `.toISOString()` and came out through
 * `formatDate`, so the printed change notice read "2027-01-31 19:00" for a date entered as
 * 1 February — the wrong day, to anyone west of UTC, on the field a contract manufacturer
 * schedules against. Four functions, two of them inverses; the round trip is the test.
 */
describe('business days are days, not instants', () => {
  it('renders the stored UTC day with no time at all', () => {
    expect(formatBusinessDay('2027-02-01T00:00:00.000Z')).toBe('2027-02-01');
  });

  it('is unmoved by the reader being west of UTC, which formatDate is not', () => {
    const stored = '2027-02-01T00:00:00.000Z';
    // The bug, pinned: the same stored value through the timestamp formatter is a different
    // calendar day for anybody behind UTC. This assertion is about the DIFFERENCE between the
    // two functions, so it holds wherever the suite runs — including CI, which runs in UTC.
    const asTimestamp = formatDate(stored);
    const asDay = formatBusinessDay(stored);
    expect(asDay).toBe('2027-02-01');
    expect(asTimestamp).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    if (dayjs(stored).utcOffset() < 0) {
      expect(asTimestamp.slice(0, 10)).not.toBe(asDay);
    }
  });

  it('round-trips a picked day back to the same day', () => {
    // Open a form, touch nothing, save: the day must not move. This is the whole bug.
    const stored = '2027-02-01T00:00:00.000Z';
    expect(businessDayToIso(businessDayToPicker(stored))).toBe(stored);
  });

  it('round-trips every day of a month, including the ones next to a boundary', () => {
    for (let day = 1; day <= 31; day++) {
      const stored = `2027-01-${String(day).padStart(2, '0')}T00:00:00.000Z`;
      expect(businessDayToIso(businessDayToPicker(stored))).toBe(stored);
    }
  });

  it('stores the day the user picked, not the instant their clock was at', () => {
    // dayjs() here is LOCAL midnight on 1 Feb — what a DatePicker hands back.
    expect(businessDayToIso(dayjs('2027-02-01'))).toBe('2027-02-01T00:00:00.000Z');
  });

  it('carries an absent date through as absent rather than as today', () => {
    expect(formatBusinessDay(null)).toBe('—');
    expect(formatBusinessDay(undefined)).toBe('—');
    expect(businessDayToIso(null)).toBeNull();
    expect(businessDayToPicker(null)).toBeNull();
    expect(businessDayToPicker('')).toBeNull();
  });
});

describe('isFutureBusinessDay', () => {
  const now = new Date('2026-12-30T18:00:00.000Z');

  it('is false for today, which is already in force', () => {
    expect(isFutureBusinessDay('2026-12-30T00:00:00.000Z', now)).toBe(false);
  });

  it('is true for tomorrow', () => {
    expect(isFutureBusinessDay('2026-12-31T00:00:00.000Z', now)).toBe(true);
  });

  it('is false for a past date', () => {
    expect(isFutureBusinessDay('2026-01-05T00:00:00.000Z', now)).toBe(false);
  });

  it('is false when there is no date', () => {
    expect(isFutureBusinessDay(null, now)).toBe(false);
    expect(isFutureBusinessDay(undefined, now)).toBe(false);
  });

  it('answers by UTC day, not by the reader s clock', () => {
    // 18:00 UTC is already the 31st in Sydney. Today is still today.
    expect(isFutureBusinessDay('2026-12-30T00:00:00.000Z', new Date('2026-12-30T23:59:00.000Z'))).toBe(
      false
    );
  });
});
