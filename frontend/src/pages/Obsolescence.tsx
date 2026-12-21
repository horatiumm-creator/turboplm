import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Divider,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Spin,
  Statistic,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, WarningOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import * as api from '../api/client';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import type {
  LastTimeBuyBucket,
  ManufacturerPartRef,
  ObsolescenceImpact,
  ManufacturerSummary,
  NoticeDetail,
  NoticeItem,
  NoticeKind,
  NoticeRef,
  ObsolescenceProductRef,
  ObsolescenceRisk,
  NoticeSummary,
  PartLifecycle,
  RedactedObsolescenceRef,
  RiskRow,
  UnitCounts,
  UnknownLifecycleRow,
  PartSummary,
  ManufacturerPartDetail,
} from '../api/types';
import { AML_STATUS_META, businessDayToIso, formatBusinessDay, formatDate } from '../components/meta';
import { Hint } from '../components/Hint';

const { Text, Paragraph } = Typography;

/**
 * Component obsolescence — the manufacturer's notices as received, and the report of what this
 * organisation is exposed to (CONTRACTS "## OB").
 *
 * THREE THINGS THIS SCREEN MUST NOT DO.
 *
 * 1. It must not show a recommended last-time-buy quantity, and must not compute one from the
 *    numbers on screen either (rule OB4). The demand over the remaining life of the product is
 *    not in this database, so every quantity the client could produce would rest on an
 *    assumption it invented. The inputs are displayed — shipped units, the period they span,
 *    the undated ones, units in build, days remaining — and the arithmetic is left to a person
 *    who knows which programmes are being quoted. `notes` carries that refusal in the server's
 *    own words and is rendered at the top of the tab, because a field somebody expected and
 *    cannot find reads as an oversight rather than as a decision.
 *
 * 2. It must not hide the restricted counts (rule OB5 / X4). At-risk MPNs on parts this caller
 *    may not read arrive as numbers with the identity stripped. An obsolescence report that
 *    quietly omitted them would report a dangerous situation as safe, which is the one error
 *    this screen must not make — so `restrictedAtRisk`, `restrictedUnknownLifecycle`, every
 *    `UnitCounts.redacted` and every `redactedProducts` / `redactedItems` are on screen, at
 *    zero as well as above it.
 *
 * 3. It must never render the manufacturer's `lifecycle` as this organisation's
 *    `sourcingStatus`, or the reverse (rule OB3). They disagree constantly and both answers are
 *    legitimate: a manufacturer announcing end-of-life does not decide that we have dropped the
 *    part, and a part we still call PREFERRED while we burn down stock is a real state. They
 *    get separate columns, separate headings and deliberately different chip styling so no
 *    glance can read one as the other.
 */

// ---------------------------------------------------------------------------
// Local presentation metadata. These enums belong to this surface only, so they live here
// rather than in components/meta.tsx.
// ---------------------------------------------------------------------------

/** THE MANUFACTURER'S FACT. `UNKNOWN` is the schema default and means nobody has asked. */
const LIFECYCLE_META: Record<PartLifecycle, { label: string; color: string }> = {
  ACTIVE: { label: 'Active', color: 'green' },
  NRND: { label: 'Not recommended', color: 'gold' },
  EOL_ANNOUNCED: { label: 'EOL announced', color: 'orange' },
  OBSOLETE: { label: 'Obsolete', color: 'red' },
  UNKNOWN: { label: 'Unknown', color: 'default' },
};

const LIFECYCLE_ORDER: PartLifecycle[] = [
  'OBSOLETE',
  'EOL_ANNOUNCED',
  'NRND',
  'ACTIVE',
  'UNKNOWN',
];

const NOTICE_KIND_META: Record<NoticeKind, { label: string; color: string }> = {
  PCN: { label: 'PCN', color: 'blue' },
  EOL: { label: 'EOL', color: 'orange' },
  NRND: { label: 'NRND', color: 'gold' },
  DISCONTINUED: { label: 'Discontinued', color: 'red' },
};

const NOTICE_KIND_OPTIONS = (Object.keys(NOTICE_KIND_META) as NoticeKind[]).map((value) => ({
  value,
  label: NOTICE_KIND_META[value].label,
}));

/**
 * `NO_DATE` is its own bucket and its words are its own words. An absent last-time-buy is not a
 * distant one and is certainly not a passed one, so it is never rendered as either.
 */
const BUCKET_META: Record<LastTimeBuyBucket, { label: string; color: string }> = {
  PASSED: { label: 'Passed', color: 'red' },
  WITHIN_30_DAYS: { label: 'Within 30 days', color: 'volcano' },
  WITHIN_90_DAYS: { label: 'Within 90 days', color: 'orange' },
  WITHIN_365_DAYS: { label: 'Within a year', color: 'gold' },
  LATER: { label: 'Later', color: 'blue' },
  NO_DATE: { label: 'No date given', color: 'default' },
};

/** `ordering` names the sort inputs; these are their human labels. Unknown keys pass through. */
const ORDERING_LABELS: Record<string, string> = {
  lastTimeBuyBucket: 'Last-time-buy bucket',
  shippedUnits: 'Units shipped',
  lifecycle: 'Lifecycle',
};

const orderingLabel = (key: string) => ORDERING_LABELS[key] ?? key;

const errText = (err: unknown, fallback: string) =>
  err instanceof ApiError ? err.message : fallback;

// ---------------------------------------------------------------------------
// Redaction-safe cells (rule 1 / OB5).
//
// A linked item the caller may not read arrives with `redacted: true` and `id: null`. It gets a
// plain tag: never a Link (which would navigate to `/parts/null`), never an onClick, never a
// dash — a dash says "there is nothing here", and there is something here. Narrowing is on
// `'redacted' in ref` rather than an optional property, because `{ redacted?: true }` has no
// overlap with the readable shapes and TypeScript rejects the comparison outright.
// ---------------------------------------------------------------------------

function RestrictedTag({ why }: { why: string }) {
  return (
    <Tooltip title={why}>
      <Tag>Restricted</Tag>
    </Tooltip>
  );
}

function partCell(
  part: { id: number; partNumber: string; name: string } | RedactedObsolescenceRef
): JSX.Element {
  if ('redacted' in part) {
    return <RestrictedTag why="This row hangs off an internal part you do not have access to." />;
  }
  return (
    <Tooltip title={part.name}>
      <Link to={`/parts/${part.id}`}>{part.partNumber}</Link>
    </Tooltip>
  );
}

function mpnCell(
  mp: ManufacturerPartRef | (RedactedObsolescenceRef & { mpn: 'Restricted' })
): JSX.Element {
  if ('redacted' in mp) {
    return (
      <RestrictedTag why="This notice names a manufacturer part whose internal part you do not have access to." />
    );
  }
  return <Text strong>{mp.mpn}</Text>;
}

/** THE MANUFACTURER'S FACT — a bordered, coloured chip. Never the sourcing chip below. */
function LifecycleChip({ lifecycle }: { lifecycle: PartLifecycle }) {
  const meta = LIFECYCLE_META[lifecycle];
  return <Tag color={meta.color}>{meta.label}</Tag>;
}

/**
 * THIS ORGANISATION'S DECISION — deliberately a different shape (borderless, prefixed "ours")
 * from the lifecycle chip, so the two cannot be confused at a glance even side by side.
 */
function SourcingChip({ status }: { status: ManufacturerPartRef['sourcingStatus'] }) {
  const meta = AML_STATUS_META[status];
  return (
    <Space size={4}>
      <Text type="secondary" style={{ fontSize: 10, letterSpacing: 0.5 }}>
        OURS
      </Text>
      <Tag bordered={false} color={meta.color}>
        {meta.label}
      </Tag>
    </Space>
  );
}

function NoticeKindTag({ kind }: { kind: NoticeKind }) {
  const meta = NOTICE_KIND_META[kind];
  return <Tag color={meta.color}>{meta.label}</Tag>;
}

/** Days remaining is negative once the date has gone by; a missing date has no days at all. */
function LastTimeBuyCell({ ltb }: { ltb: RiskRow['lastTimeBuy'] }) {
  const bucket = BUCKET_META[ltb.bucket];
  // The bucket is read FIRST: NO_DATE must never surface as "passed" or as a far-future date.
  if (ltb.bucket === 'NO_DATE' || ltb.at === null) {
    return (
      <Space direction="vertical" size={0}>
        <Tag color={bucket.color}>No date given</Tag>
        <Text type="secondary" style={{ fontSize: 12 }}>
          No last-time-buy date has been given — that is not the same as a distant one.
        </Text>
      </Space>
    );
  }
  const days = ltb.daysRemaining;
  return (
    <Space direction="vertical" size={0}>
      <Space size={6}>
        <Text strong>{formatBusinessDay(ltb.at)}</Text>
        <Tag color={bucket.color}>{bucket.label}</Tag>
      </Space>
      {days !== null && (
        <Text type={ltb.passed ? 'danger' : undefined} style={{ fontSize: 12 }}>
          {ltb.passed
            ? `${Math.abs(days)} days ago — the window has shut`
            : `${days} days remaining`}
        </Text>
      )}
    </Space>
  );
}

/**
 * Shipped / in-build units, the period the DATED shipments span, and the undated ones beside it.
 * No multiplication happens here and none may be added (rule OB4).
 */
function UnitsCell({ units }: { units: UnitCounts }) {
  return (
    <Space direction="vertical" size={0}>
      <Text>
        <Text strong>{units.shipped}</Text> shipped · <Text strong>{units.inBuild}</Text> in build
      </Text>
      <Text type="secondary" style={{ fontSize: 12 }}>
        {units.shippedOverDays !== null
          ? `Dated shipments span ${units.shippedOverDays} days (${formatBusinessDay(
              units.shippedFirstAt
            )} → ${formatBusinessDay(units.shippedLastAt)})`
          : 'No shipment carries a date, so there is no period to report.'}
      </Text>
      <Text type={units.shippedUndated > 0 ? 'warning' : 'secondary'} style={{ fontSize: 12 }}>
        {units.shippedUndated} shipped undated — not inside that period at all
      </Text>
      <Text type={units.redacted > 0 ? 'warning' : 'secondary'} style={{ fontSize: 12 }}>
        {units.redacted} units excluded because you may not read them
      </Text>
    </Space>
  );
}

function NoticeRefList({ notices }: { notices: NoticeRef[] }) {
  if (notices.length === 0) {
    return <Text type="secondary">No notice on file for this MPN.</Text>;
  }
  return (
    <Space direction="vertical" size={2}>
      {notices.map((n) => (
        <Space key={n.id} size={6}>
          <Text strong>{n.noticeNumber}</Text>
          <NoticeKindTag kind={n.kind} />
          <Text type="secondary">issued {formatBusinessDay(n.issuedAt)}</Text>
        </Space>
      ))}
    </Space>
  );
}

function ProductReach({
  products,
  redactedProducts,
  truncated,
}: {
  products: ObsolescenceProductRef[];
  redactedProducts: number;
  truncated: boolean;
}) {
  return (
    <Space direction="vertical" size={6} style={{ width: '100%' }}>
      <Text strong>Products reached</Text>
      {products.length === 0 ? (
        <Text type="secondary">No readable product reaches this part.</Text>
      ) : (
        <Space direction="vertical" size={2}>
          {products.map((p) => (
            <Space key={p.id} size={6} wrap>
              <Tag bordered={false}>Level {p.level}</Tag>
              <Link to={`/parts/${p.id}`}>{p.partNumber}</Link>
              <Text>{p.name}</Text>
              {p.path.length > 0 && (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {p.path.join(' → ')}
                </Text>
              )}
            </Space>
          ))}
        </Space>
      )}
      {/* Rule 3 — the count is shown at zero too, so a short list never reads as good news. */}
      <Text type={redactedProducts > 0 ? 'warning' : 'secondary'} style={{ fontSize: 12 }}>
        {redactedProducts} product(s) reached but not readable by you — counted here, not listed
        above.
      </Text>
      {truncated && (
        <Alert
          type="warning"
          showIcon
          message="This list is truncated"
          description="More products reach this part than are shown. Run the per-MPN impact report for the full walk."
        />
      )}
    </Space>
  );
}

// ---------------------------------------------------------------------------
// Tab 1 — Risk
// ---------------------------------------------------------------------------

function RiskTab({ canEdit }: { canEdit: boolean }) {
  const { message } = AntdApp.useApp();
  const [risk, setRisk] = useState<ObsolescenceRisk | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRisk(await api.getObsolescenceRisk());
    } catch (err) {
      message.error(errText(err, 'Failed to load the obsolescence risk report'));
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    void load();
  }, [load]);

  /*
   * THE DELIBERATE HUMAN OVERRIDE (rule OB3) — the only thing that may walk a lifecycle
   * BACKWARDS, because manufacturers do reinstate parts and the record has to be able to say
   * so. A notice can only ever move a part forwards; this is the counterweight, and it is a
   * form somebody fills in rather than something an inbox does.
   *
   * It accepts no sourcing status. That decision is this organisation's own and lives on the
   * part's Sourcing tab, where a person made it.
   */
  const [lifecycleTarget, setLifecycleTarget] = useState<ManufacturerPartRef | null>(null);
  const [lifecycleSaving, setLifecycleSaving] = useState(false);
  const [lifecycleError, setLifecycleError] = useState<string | null>(null);
  const [lifecycleForm] = Form.useForm<LifecycleFormValues>();

  /** The per-MPN upward walk the truncation note on a long product list points at. */
  const [impact, setImpact] = useState<ObsolescenceImpact | null>(null);
  const [impactLoading, setImpactLoading] = useState(false);
  const [impactError, setImpactError] = useState<string | null>(null);

  const openLifecycle = (mpart: ManufacturerPartRef) => {
    setLifecycleTarget(mpart);
    setLifecycleError(null);
    lifecycleForm.setFieldsValue({
      lifecycle: mpart.lifecycle,
      eolAnnouncedAt: mpart.eolAnnouncedAt ? dayjs(mpart.eolAnnouncedAt) : null,
      lastTimeBuyAt: mpart.lastTimeBuyAt ? dayjs(mpart.lastTimeBuyAt) : null,
      lastShipAt: mpart.lastShipAt ? dayjs(mpart.lastShipAt) : null,
      replacementMpn: mpart.replacementMpn ?? '',
    });
  };

  const submitLifecycle = async (values: LifecycleFormValues) => {
    if (!lifecycleTarget) return;
    setLifecycleSaving(true);
    setLifecycleError(null);
    try {
      await api.setManufacturerPartLifecycle(lifecycleTarget.id, {
        lifecycle: values.lifecycle,
        // Every date is sent, including ones left blank: this form shows the whole set, so
        // clearing one here means clearing it.
        eolAnnouncedAt: businessDayToIso(values.eolAnnouncedAt),
        lastTimeBuyAt: businessDayToIso(values.lastTimeBuyAt),
        lastShipAt: businessDayToIso(values.lastShipAt),
        replacementMpn: values.replacementMpn?.trim() || null,
      });
      message.success('Lifecycle recorded');
      setLifecycleTarget(null);
      await load();
    } catch (err) {
      setLifecycleError(errText(err, 'The lifecycle could not be recorded.'));
    } finally {
      setLifecycleSaving(false);
    }
  };

  const openImpact = async (mpartId: number) => {
    setImpactLoading(true);
    setImpactError(null);
    setImpact(null);
    try {
      setImpact(await api.getManufacturerPartImpact(mpartId));
    } catch (err) {
      setImpactError(errText(err, 'The impact report could not be read.'));
    } finally {
      setImpactLoading(false);
    }
  };

  const mpartActions = (mpart: ManufacturerPartRef) => (
    <Space size={4}>
      <Button size="small" onClick={() => void openImpact(mpart.id)}>
        Impact
      </Button>
      {canEdit && (
        <Button size="small" onClick={() => openLifecycle(mpart)}>
          Set lifecycle
        </Button>
      )}
    </Space>
  );

  const atRiskColumns: ColumnsType<RiskRow> = [
    {
      title: 'MPN',
      key: 'mpn',
      width: 170,
      fixed: 'left',
      render: (_, r) => mpnCell(r.manufacturerPart),
    },
    {
      title: 'Manufacturer',
      key: 'manufacturer',
      width: 150,
      render: (_, r) => r.manufacturerPart.manufacturer.name,
    },
    {
      title: 'Internal part',
      key: 'part',
      width: 150,
      render: (_, r) => partCell(r.part),
    },
    {
      title: (
        <span>
          Lifecycle
          <Hint title="The manufacturer's fact">
            What the manufacturer says about the part. It is theirs, not ours, and it is reported
            separately from our sourcing decision in the next column — the two disagree constantly
            and both answers are legitimate.
          </Hint>
        </span>
      ),
      key: 'lifecycle',
      width: 150,
      render: (_, r) => <LifecycleChip lifecycle={r.manufacturerPart.lifecycle} />,
    },
    {
      title: (
        <span>
          Sourcing status — ours
          <Hint title="This organisation's own decision">
            Preferred, approved, alternate, or one we have stopped using. A supplier's email does
            not edit it: a manufacturer announcing end-of-life does not decide that we have
            dropped the part, and a part we still call PREFERRED while we burn down stock is a
            legitimate state. Changed in Sourcing, never here.
          </Hint>
        </span>
      ),
      key: 'sourcingStatus',
      width: 190,
      render: (_, r) => <SourcingChip status={r.manufacturerPart.sourcingStatus} />,
    },
    {
      title: 'Last-time-buy',
      key: 'ltb',
      width: 260,
      render: (_, r) => <LastTimeBuyCell ltb={r.lastTimeBuy} />,
    },
    {
      title: (
        <span>
          Units of the products reached
          <Hint title="Inputs, not a recommendation">
            Shipped and in-build units of the products this part reaches, the period the dated
            shipments actually span, and how many shipments carry no date and are therefore not
            in that period at all. There is deliberately no recommended buy quantity here — see
            the note at the top of this tab.
          </Hint>
        </span>
      ),
      key: 'units',
      width: 320,
      render: (_, r) => <UnitsCell units={r.units.ofProducts} />,
    },
    {
      title: (
        <span>
          Sort inputs
          <Hint title="Why this row is here">
            The report publishes the values the sort used rather than a composite score, so you
            can see which input placed a row where it is.
          </Hint>
        </span>
      ),
      key: 'sortKey',
      width: 210,
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text style={{ fontSize: 12 }}>
            Bucket: {BUCKET_META[r.sortKey.lastTimeBuyBucket].label}
          </Text>
          <Text style={{ fontSize: 12 }}>Shipped units: {r.sortKey.shippedUnits}</Text>
          <Text style={{ fontSize: 12 }}>
            Lifecycle: {LIFECYCLE_META[r.sortKey.lifecycle].label}
          </Text>
        </Space>
      ),
    },
    {
      title: 'Actions',
      key: 'actions',
      width: 180,
      fixed: 'right',
      render: (_, r) => mpartActions(r.manufacturerPart),
    },
  ];

  const unknownColumns: ColumnsType<UnknownLifecycleRow> = [
    { title: 'MPN', key: 'mpn', width: 200, render: (_, r) => mpnCell(r.manufacturerPart) },
    {
      title: 'Manufacturer',
      key: 'manufacturer',
      width: 200,
      render: (_, r) => r.manufacturerPart.manufacturer.name,
    },
    { title: 'Internal part', key: 'part', width: 180, render: (_, r) => partCell(r.part) },
    {
      title: (
        <span>
          Notice on file
          <Hint title="Somebody was told something">
            A notice names this MPN, yet no lifecycle was ever recorded from it. The notice is
            evidence that a conversation happened and that its answer was not written down.
          </Hint>
        </span>
      ),
      key: 'hasNotice',
      width: 160,
      render: (_, r) =>
        r.hasNotice ? (
          <Tag color="orange">Notice on file</Tag>
        ) : (
          <Text type="secondary">None</Text>
        ),
    },
    {
      title: 'Actions',
      key: 'actions',
      width: 180,
      fixed: 'right',
      render: (_, r) => mpartActions(r.manufacturerPart),
    },
  ];

  if (loading && !risk) {
    return (
      <div style={{ padding: 48, textAlign: 'center' }}>
        <Spin />
      </div>
    );
  }

  if (!risk) {
    return (
      <Alert
        type="error"
        showIcon
        message="The risk report could not be loaded"
        description={
          <Button size="small" onClick={() => void load()}>
            Try again
          </Button>
        }
      />
    );
  }

  const { counts } = risk;

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      {/*
        Rule OB4's refusal, in the server's own words, at the top of the tab. A reader who came
        looking for a recommended last-time-buy quantity and simply did not find one would read
        the absence as an oversight; stated plainly, it reads as the decision it is.
      */}
      {risk.notes.length > 0 && (
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          {risk.notes.map((note) => (
            <Alert key={note} type="info" showIcon message={note} />
          ))}
        </Space>
      )}

      <div>
        <Space wrap style={{ justifyContent: 'space-between', width: '100%' }}>
          <Text type="secondary">As of {formatDate(risk.asOf)}</Text>
          <Button size="small" onClick={() => void load()} loading={loading}>
            Refresh
          </Button>
        </Space>
      </div>

      <Row gutter={[16, 16]}>
        <Col xs={12} sm={8} lg={4}>
          <Card size="small">
            <Statistic
              title="At risk"
              value={counts.atRisk}
              valueStyle={counts.atRisk > 0 ? { color: '#cf1322' } : undefined}
            />
            <Text type="secondary" style={{ fontSize: 12 }}>
              NRND, EOL announced or obsolete
            </Text>
          </Card>
        </Col>
        <Col xs={12} sm={8} lg={4}>
          <Card size="small">
            <Statistic title="Unknown lifecycle" value={counts.unknownLifecycle} />
            <Text type="secondary" style={{ fontSize: 12 }}>
              Nobody has asked yet
            </Text>
          </Card>
        </Col>
        <Col xs={12} sm={8} lg={4}>
          <Card size="small">
            <Statistic
              title="Last-time-buy passed"
              value={counts.lastTimeBuyPassed}
              valueStyle={counts.lastTimeBuyPassed > 0 ? { color: '#cf1322' } : undefined}
            />
            <Text type="secondary" style={{ fontSize: 12 }}>
              A date exists and has gone by
            </Text>
          </Card>
        </Col>
        <Col xs={12} sm={8} lg={4}>
          <Card size="small">
            <Statistic title="Last-time-buy with no date" value={counts.lastTimeBuyNoDate} />
            <Text type="secondary" style={{ fontSize: 12 }}>
              Absent, which is not distant
            </Text>
          </Card>
        </Col>
        {/*
          Rule 3 / OB5 / X4 — the restricted counts are shown whether or not they are zero. An
          at-risk MPN on a part you cannot read is still an at-risk MPN; omitting it would make a
          dangerous situation read as safe, which is the one error this screen must not make.
        */}
        <Col xs={12} sm={8} lg={4}>
          <Card size="small">
            <Statistic
              title="At risk, restricted"
              value={counts.restrictedAtRisk}
              prefix={counts.restrictedAtRisk > 0 ? <WarningOutlined /> : undefined}
              valueStyle={counts.restrictedAtRisk > 0 ? { color: '#d46b08' } : undefined}
            />
            <Text type="secondary" style={{ fontSize: 12 }}>
              Counted, identity withheld
            </Text>
          </Card>
        </Col>
        <Col xs={12} sm={8} lg={4}>
          <Card size="small">
            <Statistic
              title="Unknown, restricted"
              value={counts.restrictedUnknownLifecycle}
              prefix={counts.restrictedUnknownLifecycle > 0 ? <WarningOutlined /> : undefined}
              valueStyle={
                counts.restrictedUnknownLifecycle > 0 ? { color: '#d46b08' } : undefined
              }
            />
            <Text type="secondary" style={{ fontSize: 12 }}>
              Counted, identity withheld
            </Text>
          </Card>
        </Col>
      </Row>

      {/*
        A short table is not a small problem, and that caveat stays on screen — but it was a
        full-width info box whose description restated its own heading in three more lines, sat
        between the counts and the tables on every single visit, and so trained the reader to
        skip the strip the capped-list and redaction warnings also appear in. One line, with the
        detail of WHERE each number comes from one hover away.
      */}
      <Text type="secondary">
        The counts above are complete; the tables below are capped.
        <Hint title="Complete counts, capped tables">
          Every number in the row above comes from a count query over everything, including the
          restricted rows. The two tables below are capped lists — a short table is not a small
          problem.
        </Hint>
      </Text>

      <Space wrap size={6}>
        <Text type="secondary">Lifecycle mix:</Text>
        {LIFECYCLE_ORDER.map((lc) => (
          <Tag key={lc} color={LIFECYCLE_META[lc].color}>
            {LIFECYCLE_META[lc].label}: {counts.byLifecycle[lc] ?? 0}
          </Tag>
        ))}
      </Space>

      <Divider style={{ margin: 0 }} />

      <div>
        <Typography.Title level={4} style={{ marginTop: 0, marginBottom: 4 }}>
          At risk
        </Typography.Title>
        {/*
          What this register holds.
          It is in the `component-obsolescence` help article, which the header's help button offers on this
          route — read once by whoever wants it, rather than served to everybody on every visit.
        */}
        {/* The stated sort precedence, so a reader can see which input placed a row where. */}
        <Paragraph style={{ marginBottom: 12 }}>
          <Text type="secondary">Sorted by: </Text>
          {risk.ordering.length === 0 ? (
            <Text type="secondary">no ordering was stated.</Text>
          ) : (
            <Text>
              {risk.ordering.map((key, i) => `${i + 1}. ${orderingLabel(key)}`).join('  →  ')}
            </Text>
          )}
          <Hint title="Inputs, not a score">
            These are the sort inputs in precedence order. Each row shows its own values for them
            in the "Sort inputs" column. There is no composite risk score, because any single
            number would hide which input mattered.
          </Hint>
        </Paragraph>
        <Table<RiskRow>
          size="small"
          rowKey={(r) => r.manufacturerPart.id}
          columns={atRiskColumns}
          dataSource={risk.atRisk}
          loading={loading}
          pagination={false}
          scroll={{ x: 1700 }}
          locale={{ emptyText: 'No at-risk MPN is readable by you.' }}
          expandable={{
            expandedRowRender: (r) => (
              <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                <ProductReach
                  products={r.products}
                  redactedProducts={r.redactedProducts}
                  truncated={r.truncated}
                />
                <div>
                  <Text strong>Notices</Text>
                  <div style={{ marginTop: 4 }}>
                    <NoticeRefList notices={r.notices} />
                  </div>
                </div>
              </Space>
            ),
          }}
        />
      </div>

      <Divider style={{ margin: 0 }} />

      {/*
        Rule OB5 — its OWN section. UNKNOWN is never folded in with the at-risk rows and never
        with ACTIVE: "nobody has asked" is a different state from "we asked and they still ship
        it", and it is far more common.
      */}
      <div>
        <Typography.Title level={4} style={{ marginTop: 0, marginBottom: 4 }}>
          Unknown lifecycle
        </Typography.Title>
        {/*
          What UNKNOWN means, and why it is not the same as "still active".
          It is in the `component-obsolescence` help article, which the header's help button offers on this
          route — read once by whoever wants it, rather than served to everybody on every visit.
        */}
        <Table<UnknownLifecycleRow>
          size="small"
          rowKey={(r) => r.manufacturerPart.id}
          columns={unknownColumns}
          dataSource={risk.unknownLifecycle}
          loading={loading}
          pagination={{ pageSize: 20, showSizeChanger: true, showTotal: (t) => `${t} shown` }}
          locale={{ emptyText: 'No MPN with an unknown lifecycle is readable by you.' }}
        />
      </div>

      <Modal
        open={lifecycleTarget !== null}
        onCancel={() => setLifecycleTarget(null)}
        title={lifecycleTarget ? `Record the lifecycle of ${lifecycleTarget.mpn}` : 'Lifecycle'}
        okText="Record"
        confirmLoading={lifecycleSaving}
        onOk={() => lifecycleForm.submit()}
        destroyOnClose
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="This is the human override"
          description={
            'Attaching a notice can only ever move a lifecycle forwards. This form can move it ' +
            'back, because manufacturers do reinstate parts and the record has to be able to ' +
            'say so. It records the manufacturer\u2019s position only — your own sourcing ' +
            'decision stays on the part\u2019s Sourcing tab, where somebody chose it.'
          }
        />
        {lifecycleError && (
          <Alert type="error" showIcon style={{ marginBottom: 12 }} message={lifecycleError} />
        )}
        <Form
          form={lifecycleForm}
          layout="vertical"
          onFinish={(values) => void submitLifecycle(values)}
        >
          <Form.Item
            name="lifecycle"
            label="Lifecycle"
            rules={[{ required: true, message: 'Choose a lifecycle' }]}
          >
            <Select
              options={LIFECYCLE_ORDER.map((value) => ({
                value,
                label: LIFECYCLE_META[value].label,
              }))}
            />
          </Form.Item>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="eolAnnouncedAt" label="End-of-life announced">
                <DatePicker style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="lastTimeBuyAt" label="Last-time-buy">
                <DatePicker style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="lastShipAt" label="Last ship">
                <DatePicker style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item
            name="replacementMpn"
            label="Replacement MPN"
            extra="The manufacturer's suggested replacement, or the one your engineers chose."
          >
            <Input maxLength={200} />
          </Form.Item>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            A date left blank is cleared. This form shows the whole set, so what you see is what
            is recorded.
          </Typography.Text>
        </Form>
      </Modal>

      <Drawer
        open={impact !== null || impactLoading || impactError !== null}
        onClose={() => {
          setImpact(null);
          setImpactError(null);
        }}
        width={880}
        title={impact ? `What ${impact.manufacturerPart.mpn} reaches` : 'Impact'}
      >
        {impactLoading && (
          <div style={{ textAlign: 'center', padding: 32 }}>
            <Spin />
          </div>
        )}
        {impactError && <Alert type="error" showIcon message={impactError} />}
        {impact && (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="MPN">{impact.manufacturerPart.mpn}</Descriptions.Item>
              <Descriptions.Item label="Manufacturer">
                {impact.manufacturerPart.manufacturer.name}
              </Descriptions.Item>
              <Descriptions.Item label="Internal part">{partCell(impact.part)}</Descriptions.Item>
              <Descriptions.Item label="Lifecycle">
                <Tag color={LIFECYCLE_META[impact.manufacturerPart.lifecycle].color}>
                  {LIFECYCLE_META[impact.manufacturerPart.lifecycle].label}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="Last-time-buy" span={2}>
                <LastTimeBuyCell ltb={impact.lastTimeBuy} />
              </Descriptions.Item>
            </Descriptions>

            <div>
              <Typography.Text strong>Products reached</Typography.Text>
              {impact.products.length === 0 ? (
                <div>
                  <Typography.Text type="secondary">
                    This MPN is not reached from any product you can read.
                  </Typography.Text>
                </div>
              ) : (
                <Table
                  size="small"
                  rowKey="id"
                  style={{ marginTop: 8 }}
                  pagination={false}
                  dataSource={impact.products}
                  columns={[
                    { title: 'Level', dataIndex: 'level', width: 70 },
                    {
                      title: 'Product',
                      key: 'p',
                      render: (_, row) => <Link to={`/parts/${row.id}`}>{row.partNumber}</Link>,
                    },
                    { title: 'Name', dataIndex: 'name' },
                    {
                      title: 'Path',
                      key: 'path',
                      render: (_, row) => (
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          {row.path.join(' → ')}
                        </Typography.Text>
                      ),
                    },
                  ]}
                />
              )}
              {impact.redactedProducts > 0 && (
                <Alert
                  type="warning"
                  showIcon
                  style={{ marginTop: 8 }}
                  message={`${impact.redactedProducts} product${
                    impact.redactedProducts === 1 ? '' : 's'
                  } reached but not readable by you`}
                  description="Counted here and not named. They are still affected."
                />
              )}
              {impact.truncated && (
                <Alert
                  type="warning"
                  showIcon
                  style={{ marginTop: 8 }}
                  message="The walk stopped early, so there may be products above what is listed."
                />
              )}
            </div>

            <Row gutter={16}>
              <Col span={12}>
                <Typography.Text strong>Units of this part</Typography.Text>
                <UnitsCell units={impact.units.ofPart} />
              </Col>
              <Col span={12}>
                <Typography.Text strong>Units of the products</Typography.Text>
                <UnitsCell units={impact.units.ofProducts} />
              </Col>
            </Row>

            {impact.notices.length > 0 && (
              <div>
                <Typography.Text strong>Notices that said so</Typography.Text>
                <Space size={4} wrap style={{ marginTop: 6 }}>
                  {impact.notices.map((n) => (
                    <Tag key={n.id} color={NOTICE_KIND_META[n.kind].color}>
                      {n.noticeNumber} · {NOTICE_KIND_META[n.kind].label}
                      {n.issuedAt ? ` · ${formatBusinessDay(n.issuedAt)}` : ''}
                    </Tag>
                  ))}
                </Space>
              </div>
            )}

            {impact.notes.map((note) => (
              <Alert key={note} type="info" showIcon message={note} />
            ))}
          </Space>
        )}
      </Drawer>
    </Space>
  );
}

// ---------------------------------------------------------------------------
// Tab 2 — Notices
// ---------------------------------------------------------------------------

interface NoticeFormValues {
  kind: NoticeKind;
  manufacturerId: number;
  title: string;
  reference?: string;
  summary?: string;
  issuedAt?: Dayjs | null;
  effectiveAt?: Dayjs | null;
  lastTimeBuyAt?: Dayjs | null;
  replacementMpn?: string;
}

interface ItemFormValues {
  manufacturerPartId: number;
  disposition?: string;
}

/** The human override. No sourcing status: that decision lives on the part's Sourcing tab. */
interface LifecycleFormValues {
  lifecycle: PartLifecycle;
  eolAnnouncedAt: Dayjs | null;
  lastTimeBuyAt: Dayjs | null;
  lastShipAt: Dayjs | null;
  replacementMpn?: string;
}

/** Editing an item after the fact: the disposition you reached, and the ECN that carried it. */
interface ItemEditFormValues {
  disposition?: string;
  ecnId?: number | null;
}

// A picked DAY, stored at UTC midnight so it reads as the same calendar day to every
// reader — see `businessDayToIso`. These fields are days, not instants.
const iso = (d: Dayjs | null | undefined) => businessDayToIso(d);

function NoticesTab({ canEdit }: { canEdit: boolean }) {
  const { message } = AntdApp.useApp();
  const [notices, setNotices] = useState<NoticeSummary[]>([]);
  /**
   * SERVER-SIDE paging. `/manufacturer-notices` returns `{items, total, page, pageSize}`, and
   * `total` counts the MATCHING notices rather than the returned ones — so the Table's
   * pagination is driven from it rather than from `items.length`, which would cap the register
   * at one page and quietly hide the rest.
   */
  const [noticeTotal, setNoticeTotal] = useState(0);
  const [noticePage, setNoticePage] = useState(1);
  const [noticePageSize, setNoticePageSize] = useState(20);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.listManufacturerNotices({
        page: noticePage,
        pageSize: noticePageSize,
      });
      setNotices(list.items);
      setNoticeTotal(list.total);
    } catch (err) {
      message.error(errText(err, 'Failed to load manufacturer notices'));
    } finally {
      setLoading(false);
    }
    // `noticePage`/`noticePageSize` are dependencies, not just inputs: without them the
    // callback is never rebuilt, the effect below never re-runs, and clicking page 2 moves the
    // highlight without fetching anything.
  }, [message, noticePage, noticePageSize]);

  useEffect(() => {
    void load();
  }, [load]);

  // ---- create ------------------------------------------------------------
  const [createOpen, setCreateOpen] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<NoticeFormValues>();
  const [manufacturers, setManufacturers] = useState<ManufacturerSummary[]>([]);
  const [manufacturerListError, setManufacturerListError] = useState<string | null>(null);

  const openCreate = () => {
    setCreateError(null);
    form.resetFields();
    form.setFieldsValue({ kind: 'EOL' });
    setCreateOpen(true);
    void (async () => {
      try {
        setManufacturers(await api.listManufacturers());
        setManufacturerListError(null);
      } catch (err) {
        // Honest fallback: the id field below becomes a number input and says why.
        setManufacturers([]);
        setManufacturerListError(errText(err, 'The manufacturer list could not be loaded.'));
      }
    })();
  };

  const submitCreate = async (values: NoticeFormValues) => {
    setSaving(true);
    setCreateError(null);
    try {
      const created = await api.createManufacturerNotice({
        kind: values.kind,
        manufacturerId: values.manufacturerId,
        title: values.title.trim(),
        reference: values.reference?.trim() || null,
        summary: values.summary?.trim() || null,
        issuedAt: iso(values.issuedAt),
        effectiveAt: iso(values.effectiveAt),
        lastTimeBuyAt: iso(values.lastTimeBuyAt),
        replacementMpn: values.replacementMpn?.trim() || null,
      });
      message.success(`${created.noticeNumber} filed`);
      setCreateOpen(false);
      await load();
    } catch (err) {
      // A last-time-buy before the issue date comes back as a 400 naming the field. The
      // server's sentence is written to be shown, and it is the one field every obsolescence
      // decision is made from, so it is shown verbatim rather than paraphrased.
      setCreateError(errText(err, 'The notice could not be filed.'));
    } finally {
      setSaving(false);
    }
  };

  // ---- detail drawer -----------------------------------------------------
  const [detail, setDetail] = useState<NoticeDetail | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [itemError, setItemError] = useState<string | null>(null);
  const [itemSaving, setItemSaving] = useState(false);
  /*
   * The MPN is chosen in two steps — part, then its AML row — rather than typed as a raw id.
   *
   * The field used to ask for "the numeric id of the AML row, from the part's Sourcing tab",
   * and that instruction could not be followed: the Sourcing tab renders Manufacturer, MPN,
   * Status, Description and Actions, and shows no id anywhere. There is no endpoint that
   * searches AML rows across parts either, so the picker asks which part first and then lists
   * that part's rows, which is also the order somebody actually knows the answer in: a notice
   * names an MPN, and you know the part it sits on.
   */
  const [itemPartId, setItemPartId] = useState<number | null>(null);
  const [itemPartOptions, setItemPartOptions] = useState<PartSummary[]>([]);
  const [itemPartSearching, setItemPartSearching] = useState(false);
  const [itemAmlRows, setItemAmlRows] = useState<ManufacturerPartDetail[]>([]);
  const [itemAmlLoading, setItemAmlLoading] = useState(false);
  const [itemForm] = Form.useForm<ItemFormValues>();

  const openDetail = useCallback(
    async (id: number) => {
      setDetailId(id);
      setDetail(null);
      setItemError(null);
      setDetailLoading(true);
      try {
        setDetail(await api.getManufacturerNotice(id));
      } catch (err) {
        message.error(errText(err, 'Failed to load the notice'));
      } finally {
        setDetailLoading(false);
      }
    },
    [message]
  );

  const closeDetail = () => {
    setDetailId(null);
    setDetail(null);
    itemForm.resetFields();
  };

  const searchItemParts = async (text: string) => {
    setItemPartSearching(true);
    try {
      setItemPartOptions((await api.listParts({ search: text, pageSize: 20 })).items);
      setItemError(null);
    } catch (err) {
      // Reported rather than swallowed. An empty dropdown because the search FAILED looks
      // exactly like an empty dropdown because nothing matched, and the reader would conclude
      // the part is not there and go and create a duplicate.
      setItemPartOptions([]);
      setItemError(errText(err, 'Could not search parts.'));
    } finally {
      setItemPartSearching(false);
    }
  };

  const loadAmlRows = async (partId: number) => {
    setItemAmlLoading(true);
    setItemAmlRows([]);
    itemForm.setFieldValue('manufacturerPartId', undefined);
    try {
      setItemAmlRows(await api.getPartManufacturerParts(partId));
    } catch (err) {
      setItemError(errText(err, 'Could not read that part\u2019s manufacturer parts.'));
    } finally {
      setItemAmlLoading(false);
    }
  };

  const submitItem = async (values: ItemFormValues) => {
    if (detailId === null) return;
    setItemSaving(true);
    setItemError(null);
    try {
      await api.addNoticeItem(detailId, {
        manufacturerPartId: values.manufacturerPartId,
        disposition: values.disposition?.trim() || null,
      });
      itemForm.resetFields();
      message.success('MPN attached — the part lifecycle was advanced if the notice said so');
      /*
       * The POST returns the created ITEM, not the notice. The drawer shows the notice's whole
       * item list and its count, and the attachment also advances the part's lifecycle, so the
       * notice is re-read rather than patched locally from the one row that came back.
       */
      await Promise.all([openDetail(detailId), load()]);
    } catch (err) {
      // 409 when the MPN is made by a different manufacturer than the one that sent the notice
      // — somebody picked the wrong row out of a long list, and the next thing the route would
      // have done is write an end-of-life date onto whatever they picked.
      setItemError(errText(err, 'The MPN could not be attached.'));
    } finally {
      setItemSaving(false);
    }
  };

  const removeItem = async (item: NoticeItem) => {
    if (detailId === null) return;
    try {
      await api.deleteNoticeItem(item.id);
      setDetail(await api.getManufacturerNotice(detailId));
      await load();
    } catch (err) {
      message.error(errText(err, 'The item could not be removed.'));
    }
  };

  const removeNotice = async (id: number) => {
    try {
      await api.deleteManufacturerNotice(id);
      message.success('Notice deleted. The lifecycle facts it carried onto the parts remain.');
      closeDetail();
      await load();
    } catch (err) {
      message.error(errText(err, 'The notice could not be deleted.'));
    }
  };

  /*
   * EDITING A FILED NOTICE.
   *
   * `manufacturerId` and `noticeNumber` are deliberately not editable (rule OB's PATCH note):
   * the number is the filing reference people quote back, and moving a notice to another
   * manufacturer would leave its items pointing at MPNs of the manufacturer it came from.
   * A notice filed against the wrong manufacturer is deleted and re-recorded, which leaves a
   * trail; silently re-pointing it does not.
   *
   * Editing the dates does NOT re-carry anything onto the parts already attached. That is the
   * point of carrying the facts across in the first place — a correction here is a prompt for
   * somebody to look at the part, not a licence for this edit to reach into it.
   */
  const [editOpen, setEditOpen] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editForm] = Form.useForm<NoticeFormValues>();

  const openEdit = (notice: NoticeDetail) => {
    setEditError(null);
    editForm.setFieldsValue({
      kind: notice.kind,
      manufacturerId: notice.manufacturer.id,
      title: notice.title,
      reference: notice.reference ?? '',
      summary: notice.summary ?? '',
      issuedAt: notice.issuedAt ? dayjs(notice.issuedAt) : null,
      effectiveAt: notice.effectiveAt ? dayjs(notice.effectiveAt) : null,
      lastTimeBuyAt: notice.lastTimeBuyAt ? dayjs(notice.lastTimeBuyAt) : null,
      replacementMpn: notice.replacementMpn ?? '',
    });
    setEditOpen(true);
  };

  const submitEdit = async (values: NoticeFormValues) => {
    if (detailId === null) return;
    setEditSaving(true);
    setEditError(null);
    try {
      await api.updateManufacturerNotice(detailId, {
        kind: values.kind,
        title: values.title,
        reference: values.reference?.trim() || null,
        summary: values.summary?.trim() || null,
        issuedAt: iso(values.issuedAt),
        effectiveAt: iso(values.effectiveAt),
        lastTimeBuyAt: iso(values.lastTimeBuyAt),
        replacementMpn: values.replacementMpn?.trim() || null,
      });
      message.success('Notice updated. The facts already carried onto the parts are unchanged.');
      setEditOpen(false);
      await Promise.all([openDetail(detailId), load()]);
    } catch (err) {
      // A last-time-buy moved behind the issue date comes back as a 400 naming the field.
      setEditError(errText(err, 'The notice could not be updated.'));
    } finally {
      setEditSaving(false);
    }
  };

  /** Editing one item: the disposition you reached, and the ECN that carried it. */
  const [itemEdit, setItemEdit] = useState<NoticeItem | null>(null);
  const [itemEditSaving, setItemEditSaving] = useState(false);
  const [itemEditError, setItemEditError] = useState<string | null>(null);
  const [itemEditForm] = Form.useForm<ItemEditFormValues>();

  const openItemEdit = (item: NoticeItem) => {
    setItemEditError(null);
    itemEditForm.setFieldsValue({
      disposition: item.disposition ?? '',
      // A redacted ECN carries no id, so there is nothing to put in the field — and the edit
      // would detach it. The form says so rather than silently dropping somebody's link.
      ecnId: item.ecn && !('redacted' in item.ecn) ? item.ecn.id : undefined,
    });
    setItemEdit(item);
  };

  const submitItemEdit = async (values: ItemEditFormValues) => {
    if (!itemEdit || detailId === null) return;
    setItemEditSaving(true);
    setItemEditError(null);
    try {
      await api.updateNoticeItem(itemEdit.id, {
        disposition: values.disposition?.trim() || null,
        ecnId: values.ecnId ?? null,
      });
      message.success('Item updated');
      setItemEdit(null);
      await openDetail(detailId);
    } catch (err) {
      setItemEditError(errText(err, 'The item could not be updated.'));
    } finally {
      setItemEditSaving(false);
    }
  };

  const documentCell = (doc: NoticeSummary['document']): JSX.Element => {
    if (!doc) return <Text type="secondary">—</Text>;
    if ('redacted' in doc) {
      return <RestrictedTag why="A document is attached to this notice, but you may not read it." />;
    }
    return (
      <span onClick={(e) => e.stopPropagation()}>
        <Link to={`/documents/${doc.id}`}>{doc.docNumber}</Link>
      </span>
    );
  };

  const columns: ColumnsType<NoticeSummary> = [
    { title: 'Notice', key: 'noticeNumber', width: 120, render: (_, n) => <Text strong>{n.noticeNumber}</Text> },
    { title: 'Kind', key: 'kind', width: 130, render: (_, n) => <NoticeKindTag kind={n.kind} /> },
    { title: 'Manufacturer', key: 'manufacturer', width: 160, render: (_, n) => n.manufacturer.name },
    { title: 'Title', dataIndex: 'title', key: 'title', ellipsis: true, width: 240 },
    { title: 'Issued', key: 'issuedAt', width: 130, render: (_, n) => formatBusinessDay(n.issuedAt) },
    { title: 'Effective', key: 'effectiveAt', width: 130, render: (_, n) => formatBusinessDay(n.effectiveAt) },
    {
      title: (
        <span>
          Last-time-buy
          <Hint title="The earliest date binds">
            Where two notices name two last-time-buy dates on the same MPN, the window shuts on
            the earlier of them. Taking the later date would tell purchasing they have more time
            than they do.
          </Hint>
        </span>
      ),
      key: 'lastTimeBuyAt',
      width: 180,
      render: (_, n) => formatBusinessDay(n.lastTimeBuyAt),
    },
    {
      title: 'Replacement MPN',
      key: 'replacementMpn',
      width: 160,
      render: (_, n) => n.replacementMpn ?? <Text type="secondary">—</Text>,
    },
    { title: 'Items', dataIndex: 'itemCount', key: 'itemCount', width: 80, align: 'right' },
    { title: 'Document', key: 'document', width: 120, render: (_, n) => documentCell(n.document) },
    { title: 'Received by', key: 'receivedBy', width: 150, render: (_, n) => n.receivedBy.name },
  ];

  const itemColumns: ColumnsType<NoticeItem> = [
    { title: 'MPN', key: 'mpn', width: 160, render: (_, it) => mpnCell(it.manufacturerPart) },
    { title: 'Internal part', key: 'part', width: 140, render: (_, it) => partCell(it.part) },
    {
      title: 'Disposition',
      key: 'disposition',
      width: 160,
      render: (_, it) => it.disposition ?? <Text type="secondary">Not stated</Text>,
    },
    {
      title: 'ECN',
      key: 'ecn',
      width: 140,
      render: (_, it) => {
        if (!it.ecn) return <Text type="secondary">—</Text>;
        if ('redacted' in it.ecn) {
          return (
            <RestrictedTag why="A change notice is linked to this item, but you may not read it." />
          );
        }
        return <Link to={`/ecns/${it.ecn.id}`}>{it.ecn.ecnNumber}</Link>;
      },
    },
    {
      title: 'Products reached',
      key: 'products',
      render: (_, it) => (
        <ProductReach
          products={it.products}
          redactedProducts={it.redactedProducts}
          truncated={it.truncated}
        />
      ),
    },
    ...(canEdit
      ? [
          {
            title: '',
            key: 'actions',
            width: 170,
            render: (_: unknown, it: NoticeItem) => (
              <Space size={2}>
                <Button size="small" type="text" onClick={() => openItemEdit(it)}>
                  Edit
                </Button>
              <Popconfirm
                title="Detach this MPN?"
                description={
                  <div style={{ maxWidth: 320 }}>
                    The lifecycle facts this notice already carried onto the part — lifecycle,
                    end-of-life announced, last-time-buy, replacement MPN — SURVIVE this. That is
                    why they were carried across. Detaching removes the link, not the dates
                    written onto the part.
                  </div>
                }
                okText="Detach"
                onConfirm={() => void removeItem(it)}
              >
                <Button size="small" danger type="text">
                  Detach
                </Button>
              </Popconfirm>
              </Space>
            ),
          } satisfies ColumnsType<NoticeItem>[number],
        ]
      : []),
  ];

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <Text type="secondary">
          Manufacturer notices as received, newest issue first. Open one to see the MPNs it names
          and what they reach.
        </Text>
        {canEdit && (
          <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
            File a notice
          </Button>
        )}
      </div>

      <Table<NoticeSummary>
        size="small"
        rowKey="id"
        columns={columns}
        dataSource={notices}
        loading={loading}
        scroll={{ x: 1800 }}
        pagination={{
          current: noticePage,
          pageSize: noticePageSize,
          total: noticeTotal,
          showSizeChanger: true,
          pageSizeOptions: [20, 50, 100],
          showTotal: (t) => `${t} matching notices`,
          onChange: (p, size) => {
            // A page-size change restarts at page 1: keeping the old page number would skip
            // past the end of the resized result and show an empty register.
            setNoticePage(size !== noticePageSize ? 1 : p);
            setNoticePageSize(size);
          },
        }}
        locale={{ emptyText: 'No manufacturer notice has been filed.' }}
        onRow={(n) => ({
          style: { cursor: 'pointer' },
          onClick: () => void openDetail(n.id),
        })}
      />

      <Modal
        title="File a manufacturer notice"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={() => form.submit()}
        okText="File"
        confirmLoading={saving}
        width={680}
        destroyOnClose
      >
        {createError && (
          <Alert type="error" showIcon style={{ marginBottom: 12 }} message={createError} />
        )}
        <Form form={form} layout="vertical" onFinish={(values) => void submitCreate(values)}>
          <Space size={16} style={{ display: 'flex' }} align="start">
            <Form.Item
              name="kind"
              label="Kind"
              style={{ width: 200 }}
              rules={[{ required: true, message: 'Pick a kind' }]}
              tooltip="A PCN asserts no lifecycle at all; EOL, NRND and DISCONTINUED do."
            >
              <Select options={NOTICE_KIND_OPTIONS} />
            </Form.Item>
            {manufacturerListError ? (
              <Form.Item
                name="manufacturerId"
                label="Manufacturer id"
                style={{ flex: 1 }}
                rules={[{ required: true, message: 'Enter the manufacturer id' }]}
                extra={`${manufacturerListError} Enter the manufacturer's numeric id instead — there is no other endpoint to pick from.`}
              >
                <InputNumber min={1} precision={0} style={{ width: '100%' }} />
              </Form.Item>
            ) : (
              <Form.Item
                name="manufacturerId"
                label="Manufacturer"
                style={{ flex: 1 }}
                rules={[{ required: true, message: 'Pick the manufacturer that sent the notice' }]}
                extra="Every MPN attached later must be made by this manufacturer."
              >
                <Select
                  showSearch
                  optionFilterProp="label"
                  placeholder="Who sent it?"
                  options={manufacturers.map((m) => ({ value: m.id, label: m.name }))}
                />
              </Form.Item>
            )}
          </Space>
          <Form.Item
            name="title"
            label="Title"
            rules={[{ required: true, message: 'Title is required' }, { max: 200 }]}
          >
            <Input placeholder="As the notice titles itself" />
          </Form.Item>
          <Form.Item
            name="reference"
            label="Reference"
            extra="The manufacturer's own reference, if it quotes one."
          >
            <Input maxLength={200} />
          </Form.Item>
          <Form.Item name="summary" label="Summary">
            <Input.TextArea rows={3} maxLength={2000} />
          </Form.Item>
          <Space size={16} style={{ display: 'flex' }} align="start">
            <Form.Item name="issuedAt" label="Issued at" style={{ flex: 1 }}>
              <DatePicker style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item
              name="effectiveAt"
              label="Effective at"
              style={{ flex: 1 }}
              tooltip="When the change takes effect. This is not the date the factory last ships."
            >
              <DatePicker style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item
              name="lastTimeBuyAt"
              label="Last-time-buy at"
              style={{ flex: 1 }}
              tooltip="Must not precede the issue date — the server rejects that with a message naming the field."
            >
              <DatePicker style={{ width: '100%' }} />
            </Form.Item>
          </Space>
          <Form.Item
            name="replacementMpn"
            label="Replacement MPN"
            extra="Adopted onto a part only where the part has none — a supplier's default suggestion does not overwrite an engineer's chosen alternate."
          >
            <Input maxLength={200} />
          </Form.Item>
        </Form>
      </Modal>

      <Drawer
        title={detail ? `${detail.noticeNumber} — ${detail.title}` : 'Notice'}
        width={960}
        open={detailId !== null}
        onClose={closeDetail}
        destroyOnClose
        extra={
          canEdit &&
          detail && (
            <Space>
              <Button onClick={() => openEdit(detail)}>Edit notice</Button>
            <Popconfirm
              title={`Delete ${detail.noticeNumber}?`}
              description={
                <div style={{ maxWidth: 340 }}>
                  The lifecycle facts this notice already carried onto its parts — lifecycle,
                  end-of-life announced, last-time-buy, replacement MPN — SURVIVE the deletion.
                  That is exactly why they were carried across: a tidy-up must not quietly make
                  an end-of-life part look live again. This removes the filing, not the facts.
                </div>
              }
              okText="Delete"
              okButtonProps={{ danger: true }}
              onConfirm={() => void removeNotice(detail.id)}
            >
              <Button danger>Delete notice</Button>
            </Popconfirm>
            </Space>
          )
        }
      >
        {detailLoading && !detail ? (
          <div style={{ padding: 48, textAlign: 'center' }}>
            <Spin />
          </div>
        ) : !detail ? (
          <Alert type="error" showIcon message="This notice could not be loaded." />
        ) : (
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            <Descriptions size="small" column={{ xs: 1, sm: 2 }} bordered>
              <Descriptions.Item label="Kind">
                <NoticeKindTag kind={detail.kind} />
              </Descriptions.Item>
              <Descriptions.Item label="Manufacturer">{detail.manufacturer.name}</Descriptions.Item>
              <Descriptions.Item label="Reference">
                {detail.reference ?? <Text type="secondary">—</Text>}
              </Descriptions.Item>
              <Descriptions.Item label="Received by">{detail.receivedBy.name}</Descriptions.Item>
              <Descriptions.Item label="Issued">{formatBusinessDay(detail.issuedAt)}</Descriptions.Item>
              <Descriptions.Item label="Effective">
                {formatBusinessDay(detail.effectiveAt)}
              </Descriptions.Item>
              <Descriptions.Item label="Last-time-buy">
                {formatBusinessDay(detail.lastTimeBuyAt)}
              </Descriptions.Item>
              <Descriptions.Item label="Replacement MPN">
                {detail.replacementMpn ?? <Text type="secondary">—</Text>}
              </Descriptions.Item>
              <Descriptions.Item label="Document">{documentCell(detail.document)}</Descriptions.Item>
              <Descriptions.Item label="Filed">{formatDate(detail.createdAt)}</Descriptions.Item>
              <Descriptions.Item label="Summary" span={2}>
                {detail.summary ?? <Text type="secondary">No summary was recorded.</Text>}
              </Descriptions.Item>
            </Descriptions>

            <div>
              <Space wrap style={{ justifyContent: 'space-between', width: '100%' }}>
                <Typography.Title level={5} style={{ margin: 0 }}>
                  MPNs on this notice ({detail.itemCount})
                </Typography.Title>
                {/* Rule 3 — shown at zero as well, so a short list never reads as the whole list. */}
                <Text type={detail.redactedItems > 0 ? 'warning' : 'secondary'}>
                  {detail.redactedItems} item(s) hang off internal parts you may not read —
                  redacted above, counted here.
                </Text>
              </Space>
            </div>

            <Table<NoticeItem>
              size="small"
              rowKey="id"
              columns={itemColumns}
              dataSource={detail.items}
              pagination={false}
              locale={{ emptyText: 'No MPN has been attached to this notice.' }}
            />

            {canEdit && (
              <Card size="small" title="Attach an MPN">
                {/*
                  The CONSEQUENCE stays visible, because this writes to the part: a pre-action
                  warning behind a hover is a warning nobody receives. The Hint pattern is for
                  elaboration only, so what moved into it is the mechanism — which way the
                  lifecycle travels, which of two dates binds, why a foreign MPN is refused —
                  and the sentence saying what the button does is still read without hovering.
                */}
                <Alert
                  type="info"
                  showIcon
                  style={{ marginBottom: 12 }}
                  message={
                    <>
                      Attaching writes this notice&rsquo;s assertion onto the part — forwards
                      only.
                      <Hint align="middle" title="What “forwards only” means here">
                        The lifecycle only ever moves forward (UNKNOWN → ACTIVE → NRND → EOL
                        announced → OBSOLETE): a late NRND bulletin cannot un-announce an
                        end-of-life. Where two notices name two last-time-buy dates, the EARLIEST
                        binds. The MPN must be made by this notice&rsquo;s manufacturer —
                        anything else comes back as a conflict, because the next thing the server
                        would do is write an end-of-life date onto whatever was picked.
                      </Hint>
                    </>
                  }
                />
                {itemError && (
                  <Alert type="error" showIcon style={{ marginBottom: 12 }} message={itemError} />
                )}
                <Form
                  form={itemForm}
                  layout="inline"
                  onFinish={(values) => void submitItem(values)}
                >
                  <Form.Item label="Part" required>
                    <Select
                      showSearch
                      allowClear
                      style={{ width: 260 }}
                      placeholder="Search by part number or name"
                      filterOption={false}
                      loading={itemPartSearching}
                      value={itemPartId ?? undefined}
                      onSearch={(text) => void searchItemParts(text)}
                      onFocus={() => {
                        if (itemPartOptions.length === 0) void searchItemParts('');
                      }}
                      onChange={(value: number | undefined) => {
                        setItemPartId(value ?? null);
                        setItemAmlRows([]);
                        itemForm.setFieldValue('manufacturerPartId', undefined);
                        if (value !== undefined) void loadAmlRows(value);
                      }}
                      options={itemPartOptions.map((part) => ({
                        value: part.id,
                        label: `${part.partNumber} — ${part.name}`,
                      }))}
                    />
                  </Form.Item>
                  <Form.Item
                    name="manufacturerPartId"
                    label="MPN"
                    rules={[{ required: true, message: 'Choose the manufacturer part' }]}
                    extra={
                      itemPartId !== null && !itemAmlLoading && itemAmlRows.length === 0
                        ? 'That part has no manufacturer parts on its AML.'
                        : undefined
                    }
                  >
                    <Select
                      style={{ width: 280 }}
                      placeholder={itemPartId === null ? 'Choose a part first' : 'Choose an MPN'}
                      disabled={itemPartId === null}
                      loading={itemAmlLoading}
                      options={itemAmlRows.map((row) => ({
                        value: row.id,
                        // The manufacturer is on the label because the notice refuses an MPN
                        // made by anybody other than the one that sent it, and seeing that
                        // before pressing Attach is cheaper than reading the 409 after.
                        label: `${row.mpn} — ${row.manufacturer.name}`,
                      }))}
                    />
                  </Form.Item>
                  <Form.Item name="disposition" label="Disposition">
                    <Input
                      placeholder="e.g. last-time-buy, requalify"
                      maxLength={200}
                      style={{ width: 240 }}
                    />
                  </Form.Item>
                  <Form.Item>
                    <Button type="primary" htmlType="submit" loading={itemSaving}>
                      Attach
                    </Button>
                  </Form.Item>
                </Form>
              </Card>
            )}
          </Space>
        )}
      </Drawer>

      <Modal
        open={editOpen}
        onCancel={() => setEditOpen(false)}
        title={detail ? `Edit ${detail.noticeNumber}` : 'Edit notice'}
        okText="Save"
        confirmLoading={editSaving}
        onOk={() => editForm.submit()}
        destroyOnClose
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="Correcting the filing, not the parts"
          description="Editing these dates does NOT re-apply them to the MPNs already attached. The facts were copied onto each part when it was attached, and that is what the reports read — a correction here is a prompt to look at the part, not an edit that reaches into it. The notice number and manufacturer cannot be changed."
        />
        {editError && (
          <Alert type="error" showIcon style={{ marginBottom: 12 }} message={editError} />
        )}
        <Form form={editForm} layout="vertical" onFinish={(values) => void submitEdit(values)}>
          <Form.Item name="kind" label="Kind" rules={[{ required: true }]}>
            <Select options={NOTICE_KIND_OPTIONS} />
          </Form.Item>
          <Form.Item
            name="title"
            label="Title"
            rules={[{ required: true, message: 'A title is required' }]}
          >
            <Input maxLength={200} />
          </Form.Item>
          <Form.Item name="reference" label="Manufacturer's own reference">
            <Input maxLength={200} />
          </Form.Item>
          <Form.Item name="summary" label="Summary">
            <Input.TextArea rows={3} maxLength={4000} />
          </Form.Item>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="issuedAt" label="Issued at">
                <DatePicker style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="effectiveAt" label="Effective at">
                <DatePicker style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item
                name="lastTimeBuyAt"
                label="Last-time-buy at"
                extra="Cannot be before the issue date."
              >
                <DatePicker style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="replacementMpn" label="Replacement MPN">
            <Input maxLength={200} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={itemEdit !== null}
        onCancel={() => setItemEdit(null)}
        title="Edit this item"
        okText="Save"
        confirmLoading={itemEditSaving}
        onOk={() => itemEditForm.submit()}
        destroyOnClose
      >
        {itemEdit?.ecn && 'redacted' in itemEdit.ecn && (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 12 }}
            message="This item links to a change order you cannot read"
            description="Its number is withheld, so there is nothing to put in the field below — and saving would detach it. Ask somebody with access to that change order to make this edit instead."
          />
        )}
        {itemEditError && (
          <Alert type="error" showIcon style={{ marginBottom: 12 }} message={itemEditError} />
        )}
        <Form
          form={itemEditForm}
          layout="vertical"
          onFinish={(values) => void submitItemEdit(values)}
        >
          <Form.Item
            name="disposition"
            label="Disposition"
            extra="Your decision about this MPN, in a few words: last-time-buy, requalify."
          >
            <Input maxLength={200} />
          </Form.Item>
          <Form.Item
            name="ecnId"
            label="Change order id"
            extra="The ECN that carried this change, if one did. Leave blank to unlink."
          >
            <InputNumber min={1} precision={0} style={{ width: 200 }} />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}

// ---------------------------------------------------------------------------

export default function Obsolescence() {
  const { user } = useAuth();
  const canEdit = user?.role !== 'VIEWER';

  return (
    <div>
      <Typography.Title level={3} style={{ marginTop: 0 }}>
        Obsolescence
      </Typography.Title>

      <Tabs
        defaultActiveKey="risk"
        items={[
          { key: 'risk', label: 'Risk', children: <RiskTab canEdit={canEdit} /> },
          { key: 'notices', label: 'Notices', children: <NoticesTab canEdit={canEdit} /> },
        ]}
      />
    </div>
  );
}
