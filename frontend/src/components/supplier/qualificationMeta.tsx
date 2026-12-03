import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Space, Tag, Tooltip, Typography } from 'antd';
import type {
  EffectiveQualificationStatus,
  ExpiryBucket,
  MaybeDocumentRef,
  Qualification,
  QualificationStatus,
} from '../../api/types';
import { formatBusinessDay } from '../meta';

const { Text } = Typography;

/**
 * The shared vocabulary of the supplier-qualification screens.
 *
 * TWO THINGS IN HERE ARE RULES, NOT STYLING.
 *
 * 1. `STORED_STATUS_OPTIONS` is the ONLY list a form control may be built from, and it has
 *    four members. `EXPIRED` is not a stored status (rule SQ1) — it is what a stored
 *    QUALIFIED or PROVISIONAL row MEANS once its date is behind us, recomputed on every read.
 *    Offering it in a Select would ask somebody to choose a value the column cannot hold, and
 *    whatever got written instead would be a decision nobody made (rule SQ2: a lapsed
 *    certificate is not a suspension). `EFFECTIVE_STATUS_META` therefore carries five entries
 *    and is for DISPLAY ONLY; the two maps are deliberately separate rather than one map with
 *    a filter, so a form cannot reach the fifth by accident.
 *
 * 2. `NO_EXPIRY` is its own bucket and renders as a sentence, never as a dash and never as a
 *    number (rule SQ3). "—" reads as "nothing to say here" and a big number reads as "expires
 *    a long time from now"; the truth is that nobody ever recorded a review date, which is a
 *    different and worse fact than a distant one. `daysRemaining` is null for those rows, and
 *    NEGATIVE once the date has passed — "-42" is a measurement, "42 days overdue" is the
 *    thing the reader has to act on.
 *
 * The supplier ref on a qualification is NOT redactable: `Supplier` is not one of the five
 * ACL-bearing types. The evidence document is the one redactable ref on this surface, and
 * `evidenceCell` is the only place allowed to decide what a redacted one looks like.
 */

export const QUALIFICATION_STATUS_META: Record<
  QualificationStatus,
  { label: string; color: string; hint: string }
> = {
  QUALIFIED: {
    label: 'Qualified',
    color: 'green',
    hint: 'Approved to supply, within the scope recorded on the row.',
  },
  PROVISIONAL: {
    label: 'Provisional',
    color: 'gold',
    hint: 'Approved to supply, conditionally — somebody decided this was good enough for now.',
  },
  SUSPENDED: {
    label: 'Suspended',
    color: 'volcano',
    hint: "Somebody's decision to stop buying, which is not the same thing as a lapsed certificate.",
  },
  WITHDRAWN: {
    label: 'Withdrawn',
    color: 'red',
    hint: 'The qualification was taken away. The row keeps who did it and when.',
  },
};

/** DISPLAY ONLY. The fifth entry is computed on read and can never be written. */
export const EFFECTIVE_STATUS_META: Record<
  EffectiveQualificationStatus,
  { label: string; color: string }
> = {
  QUALIFIED: { label: 'Qualified', color: 'green' },
  PROVISIONAL: { label: 'Provisional', color: 'gold' },
  SUSPENDED: { label: 'Suspended', color: 'volcano' },
  WITHDRAWN: { label: 'Withdrawn', color: 'red' },
  EXPIRED: { label: 'Expired', color: 'magenta' },
};

export const STORED_STATUS_VALUES = Object.keys(QUALIFICATION_STATUS_META) as QualificationStatus[];

/**
 * The four options a form may offer. Built from `QUALIFICATION_STATUS_META`, which has no
 * EXPIRED member, so there is nothing to filter out and nothing to forget to filter out.
 */
export const STORED_STATUS_OPTIONS = STORED_STATUS_VALUES.map((value) => ({
  value,
  label: QUALIFICATION_STATUS_META[value].label,
}));

/** The sentinel for "no `?status=`" — a Select cannot hold `undefined` as a chosen value. */
export const ALL_STATUSES = 'ALL';

/**
 * The filter is over the STORED decision, which is the only thing stored. `EXPIRED` is absent
 * here too: the server refuses `status=EXPIRED` with a sentence saying where expiry lives, and
 * an option that is guaranteed to produce a 400 is not an option.
 */
export const STATUS_FILTER_OPTIONS = [
  { value: ALL_STATUSES, label: 'Any recorded status' },
  ...STORED_STATUS_OPTIONS,
];

export const BUCKET_META: Record<ExpiryBucket, { label: string; color: string }> = {
  EXPIRED: { label: 'Lapsed', color: 'magenta' },
  WITHIN_30_DAYS: { label: 'Within 30 days', color: 'red' },
  WITHIN_90_DAYS: { label: 'Within 90 days', color: 'orange' },
  WITHIN_365_DAYS: { label: 'Within a year', color: 'gold' },
  LATER: { label: 'Later than a year', color: 'blue' },
  NO_EXPIRY: { label: 'No expiry recorded', color: 'default' },
};

/** The sentinel for "no `?expiring=`". `0` is a real, useful horizon — "what has lapsed". */
export const NO_HORIZON = 'NONE';

export const EXPIRING_OPTIONS = [
  { value: NO_HORIZON, label: 'Every row, lapsing or not' },
  { value: '0', label: 'Already lapsed (0 days)' },
  { value: '30', label: 'Lapsing within 30 days' },
  { value: '90', label: 'Lapsing within 90 days' },
  { value: '365', label: 'Lapsing within a year' },
];

export const NO_EXPIRY_RECORDED =
  'No expiry recorded — nobody has said when this qualification runs out. That is not the ' +
  'same as an expiry far in the future: there is no date here to compare against, so this ' +
  'row can never be returned by a "lapsing within N days" filter and is never reviewed by it.';

export const COMPUTED_ON_READ =
  'Expiry is worked out when the page is read, not written by a nightly job — there is no cron ' +
  'in this product. A lapsed row needs nobody to act on it to report as lapsed, and nothing ' +
  'has been rewritten: the recorded status is still the decision somebody made.';

export const RESTRICTED_EVIDENCE =
  'The evidence document is on file and you do not have access to it. The row is kept and the ' +
  'document is marked Restricted rather than dropped: a qualification whose evidence was ' +
  'omitted would read as a qualification with no evidence at all. Ask whoever controls access ' +
  'to that document if you need to see it.';

/**
 * Rule SQ5 / X4 / PM1a — a redacted evidence document is a plain tag, NEVER a link. Its `id`
 * arrives as null and its `docNumber` and `title` as the literal string "Restricted", so a
 * `<Link to={`/documents/${ref.id}`}>` would render a live link to `/documents/null` labelled
 * "Restricted": a dead click, and the exact failure PM1a names.
 *
 * Narrowed with `'redacted' in ref` rather than on the truthiness of `id`, because `id: null`
 * is falsy, `id: 0` would be too, and the discriminant that is actually on the wire is the
 * `redacted` flag.
 */
export function evidenceCell(ref: MaybeDocumentRef | null): ReactNode {
  if (ref === null) {
    return (
      <Tooltip title="No document was attached to this qualification. Nothing is being withheld — there is nothing on file.">
        <Text type="secondary">None attached</Text>
      </Tooltip>
    );
  }
  if ('redacted' in ref) {
    return (
      <Tooltip title={RESTRICTED_EVIDENCE}>
        <Tag>Restricted</Tag>
      </Tooltip>
    );
  }
  return (
    <Tooltip title={ref.title}>
      <Link to={`/documents/${ref.id}`}>{ref.docNumber}</Link>
    </Tooltip>
  );
}

/**
 * `status` and `effectiveStatus` are different fields and the difference is the whole feature,
 * so BOTH are rendered, always — not only when they disagree.
 *
 * Showing the effective one alone loses the decision (somebody did approve this supplier);
 * showing the stored one alone reports a lapsed certificate as live. Printed only on
 * disagreement, the distinction reads as an exception rather than as how the data works, and
 * the reader has no way to tell a row where the two agree from a screen that collapsed them.
 */
export function statusPair(row: Qualification): ReactNode {
  const effective = EFFECTIVE_STATUS_META[row.effectiveStatus];
  const stored = QUALIFICATION_STATUS_META[row.status];
  const lapsed = row.effectiveStatus === 'EXPIRED';
  return (
    <Space direction="vertical" size={2} style={{ width: '100%' }}>
      <Space size={6}>
        <Text type="secondary" style={{ fontSize: 12, display: 'inline-block', width: 56 }}>
          Is now
        </Text>
        <Tooltip title={lapsed ? COMPUTED_ON_READ : undefined}>
          <Tag color={effective.color} style={{ marginInlineEnd: 0 }}>
            {effective.label}
          </Tag>
        </Tooltip>
      </Space>
      <Space size={6}>
        <Text type="secondary" style={{ fontSize: 12, display: 'inline-block', width: 56 }}>
          Decided
        </Text>
        <Tooltip title={stored.hint}>
          <Tag color={stored.color} style={{ marginInlineEnd: 0, opacity: lapsed ? 0.7 : 1 }}>
            {stored.label}
          </Tag>
        </Tooltip>
      </Space>
    </Space>
  );
}

/**
 * `daysRemaining` in words.
 *
 * Null is a sentence, not a dash. Negative is "overdue", not a minus sign — a purchasing clerk
 * chasing certificates reads "42 days overdue", and "-42" makes them do the arithmetic and the
 * sign in their head.
 */
export function daysRemainingText(days: number | null): string {
  if (days === null) return 'No expiry recorded';
  if (days < 0) {
    const overdue = Math.abs(days);
    return `${overdue} day${overdue === 1 ? '' : 's'} overdue`;
  }
  if (days === 0) return 'Expires today';
  return `${days} day${days === 1 ? '' : 's'} left`;
}

/**
 * The expiry column: the day, what it means in days, and which bucket the row is in.
 *
 * The open-ended row gets its own wording and its own bucket tag, and is given no position at
 * all on the days line — there is no number to put there, and 0 or a large one would both be a
 * measurement nobody made.
 */
export function expiryCell(row: Qualification): ReactNode {
  if (row.expiresAt === null) {
    return (
      <Space direction="vertical" size={2}>
        <Tooltip title={NO_EXPIRY_RECORDED}>
          <Text type="secondary">No expiry recorded</Text>
        </Tooltip>
        <Tag color={BUCKET_META.NO_EXPIRY.color} style={{ marginInlineEnd: 0 }}>
          {BUCKET_META.NO_EXPIRY.label}
        </Tag>
      </Space>
    );
  }
  const overdue = row.daysRemaining !== null && row.daysRemaining < 0;
  return (
    <Space direction="vertical" size={2}>
      <Text>{formatBusinessDay(row.expiresAt)}</Text>
      <Space size={6} wrap>
        <Text type={overdue ? 'danger' : 'secondary'} style={{ fontSize: 12 }}>
          {daysRemainingText(row.daysRemaining)}
        </Text>
        <Tag color={BUCKET_META[row.bucket].color} style={{ marginInlineEnd: 0 }}>
          {BUCKET_META[row.bucket].label}
        </Tag>
      </Space>
    </Space>
  );
}

export function scopeCell(scope: string | null): ReactNode {
  if (scope === null) {
    return (
      <Tooltip title="No scope recorded. A qualification is identified by its supplier and its scope, so an unscoped row reads as covering everything that supplier makes — which may be more than anybody intended.">
        <Text type="secondary">Not stated</Text>
      </Tooltip>
    );
  }
  return <Text>{scope}</Text>;
}
