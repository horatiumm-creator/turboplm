import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';

/**
 * Dates, and the difference between an INSTANT and a BUSINESS DAY.
 *
 * Lifted out of meta.tsx so these can be tested without pulling antd in to check arithmetic:
 * meta.tsx renders tags and tooltips, this file is four pure functions, and the repo's test
 * harness runs in `node` with no DOM.
 *
 * The distinction is not academic — it produced a real bug. A change notice's effectivity
 * date is a DAY, the day the change cuts in on the floor. Stored as a UTC midnight and put
 * through `formatDate`, it printed "2027-01-31 19:00" to a reader in New York for a date
 * entered as 1 February: the wrong calendar day, carrying a time nobody typed, on the field a
 * contract manufacturer schedules against.
 */
export const formatDate = (iso: string | null | undefined) =>
  iso ? dayjs(iso).format('YYYY-MM-DD HH:mm') : '—';

/**
 * A BUSINESS DATE — a last-time-buy, an expiry, the day a notice was issued — as opposed to a
 * timestamp like `createdAt`.
 *
 * Rendered as the UTC calendar date, with no time, because these are days rather than
 * instants. `formatDate` puts them through the reader's own timezone, which makes 1 August
 * read as "2026-07-31 20:00" in New York: the same stored value shows a DIFFERENT CALENDAR DAY
 * to two colleagues, and on a date that gates a purchasing deadline that is not a cosmetic
 * problem. Pair it with `businessDayToIso` on the way in so the value round-trips.
 */
export const formatBusinessDay = (iso: string | null | undefined) =>
  iso ? iso.slice(0, 10) : '—';

/**
 * The inverse: a day the user picked, normalised to UTC midnight.
 *
 * A DatePicker hands back local midnight, so `.toISOString()` stores 1 August as
 * `2026-08-01T04:00:00Z` in New York and `2026-07-31T14:00:00Z` in Sydney — the second of
 * which is the wrong day for everybody including its author. Taking the picked year, month and
 * day and rebuilding them at UTC midnight stores the day that was actually chosen.
 */
export const businessDayToIso = (d: Dayjs | null | undefined): string | null =>
  d ? new Date(Date.UTC(d.year(), d.month(), d.date())).toISOString() : null;

/**
 * The other inverse: the stored UTC day, as a Dayjs at LOCAL midnight, for a DatePicker.
 *
 * `dayjs(iso)` would shift it back through the reader's timezone and hand the picker the
 * previous day west of UTC — so a form opened and saved without being touched would move the
 * date by one. Slicing to the calendar day first is what stops that round trip losing a day.
 *
 * Lived as a private copy in two pages before it lived here, and a third was about to be
 * written for change notices — which is the point at which a duplicated date helper stops
 * being a convenience and becomes a way for two screens to disagree about what day it is.
 */
export const businessDayToPicker = (iso: string | null | undefined): Dayjs | null =>
  iso ? dayjs(iso.slice(0, 10)) : null;

/**
 * Whether a business day is still ahead — the question "will this phase in later?".
 *
 * Compared as CALENDAR DAYS in UTC, not as instants, for the same reason the rest of this file
 * exists. The stored value is a UTC midnight, and the server decides effectivity with
 * `effectiveFrom <= now`: a date of today is already in force, tomorrow is not. Slicing both
 * sides to `YYYY-MM-DD` and comparing them as text gives exactly that answer and gives the same
 * one to a reader in Sydney as to a reader in New York, where `dayjs(iso).isAfter(now)` would
 * call today's date "future" for anybody east of UTC and so warn about a phase-in that has
 * already happened.
 *
 * `now` is a parameter so tests do not have to move the system clock.
 */
export const isFutureBusinessDay = (iso: string | null | undefined, now: Date = new Date()) =>
  iso ? iso.slice(0, 10) > now.toISOString().slice(0, 10) : false;
