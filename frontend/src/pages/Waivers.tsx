import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  Alert,
  App as AntdApp,
  Button,
  DatePicker,
  Descriptions,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { DescriptionsProps } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import * as api from '../api/client';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import type {
  BuildUnitSummary,
  EcnSummary,
  PartRef,
  WaiverDetail,
  WaiverStatus,
  WaiverSummary,
  WaiverUsage,
} from '../api/types';
import {
  BuildKindTag,
  BuildStatusTag,
  businessDayToIso,
  formatBusinessDay,
  formatDate,
} from '../components/meta';
import { Hint } from '../components/Hint';

const { Text, Paragraph } = Typography;

const WAIVER_STATUS_META: Record<WaiverStatus, { label: string; color: string }> = {
  DRAFT: { label: 'Draft', color: 'default' },
  PENDING: { label: 'Pending', color: 'gold' },
  APPROVED: { label: 'Approved', color: 'green' },
  REJECTED: { label: 'Rejected', color: 'red' },
  EXPIRED: { label: 'Expired', color: 'volcano' },
  CLOSED: { label: 'Closed', color: 'blue' },
};

const WAIVER_STATUS_VALUES = Object.keys(WAIVER_STATUS_META) as WaiverStatus[];

/** The sentinel for "no `?status=`" — a Select cannot hold `undefined` as a chosen value. */
const ALL = 'ALL';

const STATUS_OPTIONS = [
  { value: ALL, label: 'All statuses' },
  ...WAIVER_STATUS_VALUES.map((value) => ({ value, label: WAIVER_STATUS_META[value].label })),
];

const NO_QUANTITY_BOUND =
  'No quantity bound on this waiver — there is no number here, and it is not zero.';

const RESTRICTED_ROW_KEPT =
  'You do not have access to this item. The row is kept and still counted: a register that ' +
  'dropped it would report an outstanding exception as no exception at all.';

/**
 * A linked item the caller may not read (rule WV5). Its id is null and its name is already the
 * string "Restricted", so there is nothing to navigate to — a plain tag, never a link, never a
 * dash, and the row it sits in is never dropped.
 *
 * Narrowed with `'redacted' in ref` rather than an optional property, because a
 * `{ redacted?: true }` parameter is a weak type with no overlap against the real ref.
 */
function restrictedTag(): ReactNode {
  return (
    <Tooltip title={RESTRICTED_ROW_KEPT}>
      <Tag>Restricted</Tag>
    </Tooltip>
  );
}

function partCell(part: WaiverSummary['part']): ReactNode {
  if ('redacted' in part) return restrictedTag();
  return <Link to={`/parts/${part.id}`}>{part.partNumber}</Link>;
}

function ecnCell(ecn: WaiverDetail['ecn']): ReactNode {
  if (ecn === null) return <Text type="secondary">Not linked to an ECN</Text>;
  if ('redacted' in ecn) return restrictedTag();
  return <Link to={`/ecns/${ecn.id}`}>{ecn.ecnNumber}</Link>;
}

function buildUnitCell(unit: WaiverUsage['buildUnit']): ReactNode {
  if ('redacted' in unit) return restrictedTag();
  return <Link to={`/build-units/${unit.id}`}>{unit.identifier}</Link>;
}

/** Null is "no bound", which must never render as 0 — that reads as fully consumed. */
function boundCell(value: number | null): ReactNode {
  if (value === null) {
    return (
      <Tooltip title={NO_QUANTITY_BOUND}>
        <Text type="secondary">—</Text>
      </Tooltip>
    );
  }
  return value;
}

/**
 * `effectiveStatus` is what the waiver IS now; `status` is only what the column says. Nothing
 * updates the column on a schedule, so showing the stored value would report an expired
 * permission as live (rule WV3). Where the two differ the stored one is shown quietly beside
 * it, so the screen is not hiding a fact either.
 */
function statusCell(row: WaiverSummary): ReactNode {
  const effective = WAIVER_STATUS_META[row.effectiveStatus];
  return (
    <Space direction="vertical" size={2} style={{ width: '100%' }}>
      <Space size={6} wrap>
        <Tag color={effective.color} style={{ marginInlineEnd: 0 }}>
          {effective.label}
        </Tag>
        {row.status !== row.effectiveStatus && (
          <Text type="secondary" style={{ fontSize: 12 }}>
            recorded: {WAIVER_STATUS_META[row.status].label}
          </Text>
        )}
      </Space>
      {!row.consumable && row.blockedReason && (
        <Text type="warning" style={{ fontSize: 12, whiteSpace: 'normal' }}>
          {row.blockedReason}
        </Text>
      )}
    </Space>
  );
}

interface WaiverFormValues {
  title: string;
  justification: string;
  partId: number;
  ecnId?: number | null;
  quantityLimit?: number | null;
  expiresAt?: Dayjs | null;
  notes?: string;
}

interface UsageFormValues {
  buildUnitId: number;
  notes?: string;
}

/**
 * The waiver register.
 *
 * A WAIVER is bounded permission, granted IN ADVANCE by a named person, to ship something that
 * does not match its released design. A DEVIATION REPORT on a build unit is the opposite kind
 * of document: an after-the-fact observation that the as-built structure differs from the
 * design it was meant to be built to, carrying no approval and no authority. The two must never
 * be read for each other — only one of them permits anything.
 */
export default function Waivers() {
  const { message } = AntdApp.useApp();
  const { user } = useAuth();
  const canEdit = user?.role !== 'VIEWER';

  // ---- register ------------------------------------------------------------
  const [rows, setRows] = useState<WaiverSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [status, setStatus] = useState<WaiverStatus | typeof ALL>(ALL);
  const listReq = useRef(0);

  const load = useCallback(async () => {
    const id = ++listReq.current;
    setLoading(true);
    try {
      const res = await api.listWaivers({
        status: status === ALL ? undefined : status,
        page,
        pageSize,
      });
      if (listReq.current !== id) return; // a newer request has superseded this one
      setRows(res.items);
      // `total` counts the MATCHING rows, not the returned ones — never items.length.
      setTotal(res.total);
    } catch (err) {
      if (listReq.current === id) {
        message.error(err instanceof ApiError ? err.message : 'Failed to load waivers');
      }
    } finally {
      if (listReq.current === id) setLoading(false);
    }
  }, [status, page, pageSize, message]);

  useEffect(() => {
    void load();
  }, [load]);

  // ---- detail drawer -------------------------------------------------------
  const [openId, setOpenId] = useState<number | null>(null);
  const [detail, setDetail] = useState<WaiverDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadDetail = useCallback(
    async (id: number) => {
      setDetailLoading(true);
      setDetailError(null);
      try {
        setDetail(await api.getWaiver(id));
      } catch (err) {
        setDetail(null);
        setDetailError(err instanceof ApiError ? err.message : 'Failed to load this waiver');
      } finally {
        setDetailLoading(false);
      }
    },
    []
  );

  const openDetail = (id: number) => {
    setOpenId(id);
    setDetail(null);
    setActionError(null);
    void loadDetail(id);
  };

  const closeDetail = () => {
    setOpenId(null);
    setDetail(null);
    setActionError(null);
    setDetailError(null);
  };

  /** Every lifecycle action goes through here, so every one surfaces the server's sentence. */
  const runAction = async (
    label: string,
    fn: () => Promise<WaiverDetail | void>,
    options: { closeDrawerAfter?: boolean } = {}
  ) => {
    setBusy(true);
    setActionError(null);
    try {
      const result = await fn();
      if (result && !options.closeDrawerAfter) setDetail(result);
      if (options.closeDrawerAfter) closeDetail();
      message.success(label);
      await load();
      return true;
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : `Could not ${label.toLowerCase()}`);
      return false;
    } finally {
      setBusy(false);
    }
  };

  // ---- create / edit -------------------------------------------------------
  const [formTarget, setFormTarget] = useState<WaiverDetail | 'new' | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<WaiverFormValues>();

  const [partOptions, setPartOptions] = useState<PartRef[]>([]);
  const [partLoading, setPartLoading] = useState(false);
  const partTimer = useRef<number | undefined>(undefined);
  const [ecnOptions, setEcnOptions] = useState<EcnSummary[]>([]);

  const fetchParts = useCallback(async (search: string) => {
    setPartLoading(true);
    try {
      const res = await api.listParts({ search: search || undefined, pageSize: 20 });
      setPartOptions(res.items);
    } catch {
      setPartOptions([]);
    } finally {
      setPartLoading(false);
    }
  }, []);

  const handlePartSearch = (value: string) => {
    window.clearTimeout(partTimer.current);
    partTimer.current = window.setTimeout(() => void fetchParts(value), 300);
  };

  useEffect(() => () => window.clearTimeout(partTimer.current), []);

  const openForm = (target: WaiverDetail | 'new') => {
    setFormTarget(target);
    setFormError(null);
    form.resetFields();
    if (target !== 'new') {
      form.setFieldsValue({
        title: target.title,
        justification: target.justification,
        partId: 'redacted' in target.part ? undefined : target.part.id,
        ecnId: target.ecn && !('redacted' in target.ecn) ? target.ecn.id : undefined,
        quantityLimit: target.quantityLimit,
        expiresAt: target.expiresAt ? dayjs(target.expiresAt) : null,
        notes: target.notes ?? undefined,
      } as WaiverFormValues);
    }
    void fetchParts('');
    void (async () => {
      try {
        const res = await api.listEcns({ pageSize: 50 });
        setEcnOptions(res.items);
      } catch {
        setEcnOptions([]);
      }
    })();
  };

  const submitForm = async (values: WaiverFormValues) => {
    setSaving(true);
    setFormError(null);
    // Both bounds are sent as given, including neither: WV2's 400 is the server's to state, and
    // its sentence is the one the register and the refusal both use.
    const input = {
      title: values.title.trim(),
      justification: values.justification.trim(),
      ecnId: values.ecnId ?? null,
      quantityLimit: values.quantityLimit ?? null,
      expiresAt: businessDayToIso(values.expiresAt),
      notes: values.notes?.trim() ? values.notes.trim() : null,
    };
    try {
      if (formTarget === 'new') {
        const created = await api.createWaiver({ ...input, partId: values.partId });
        message.success(`${created.waiverNumber} created`);
        setFormTarget(null);
        await load();
        openDetail(created.id);
      } else if (formTarget) {
        // `partId` is deliberately NOT sent on an edit: the server refuses the field outright
        // rather than ignoring it, because re-pointing a waiver would carry its number, its
        // justification and its place in an approval queue onto a different design.
        const updated = await api.updateWaiver(formTarget.id, input);
        setDetail(updated);
        setFormTarget(null);
        message.success(`${updated.waiverNumber} updated`);
        await load();
      }
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Could not save this waiver');
    } finally {
      setSaving(false);
    }
  };

  // ---- reject --------------------------------------------------------------
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectForm] = Form.useForm<{ reason: string }>();

  const submitReject = async (values: { reason: string }) => {
    if (!detail) return;
    const ok = await runAction('Waiver rejected', () =>
      api.rejectWaiver(detail.id, values.reason.trim())
    );
    if (ok) {
      setRejectOpen(false);
      rejectForm.resetFields();
    }
  };

  // ---- record a usage ------------------------------------------------------
  const [usageOpen, setUsageOpen] = useState(false);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [usageSaving, setUsageSaving] = useState(false);
  const [usageForm] = Form.useForm<UsageFormValues>();
  const [unitOptions, setUnitOptions] = useState<BuildUnitSummary[]>([]);
  const [unitLoading, setUnitLoading] = useState(false);
  const unitTimer = useRef<number | undefined>(undefined);

  const fetchUnits = useCallback(async (search: string) => {
    setUnitLoading(true);
    try {
      const res = await api.listBuildUnits({ search: search || undefined, pageSize: 20 });
      setUnitOptions(res.items);
    } catch {
      setUnitOptions([]);
    } finally {
      setUnitLoading(false);
    }
  }, []);

  const handleUnitSearch = (value: string) => {
    window.clearTimeout(unitTimer.current);
    unitTimer.current = window.setTimeout(() => void fetchUnits(value), 300);
  };

  useEffect(() => () => window.clearTimeout(unitTimer.current), []);

  const openUsage = () => {
    setUsageOpen(true);
    setUsageError(null);
    usageForm.resetFields();
    void fetchUnits('');
  };

  const submitUsage = async (values: UsageFormValues) => {
    if (!detail) return;
    setUsageSaving(true);
    setUsageError(null);
    try {
      const updated = await api.addWaiverUsage(detail.id, {
        buildUnitId: values.buildUnitId,
        notes: values.notes?.trim() ? values.notes.trim() : null,
      });
      setDetail(updated);
      setUsageOpen(false);
      message.success('Usage recorded');
      await load();
    } catch (err) {
      // Past the quantity, expired, the same unit twice, a unit that is neither of the waived
      // part nor of an assembly that uses it — each 409 names the bound, verbatim.
      setUsageError(err instanceof ApiError ? err.message : 'Could not record this usage');
    } finally {
      setUsageSaving(false);
    }
  };

  const removeUsage = async (usage: WaiverUsage) => {
    if (!detail) return;
    setBusy(true);
    setActionError(null);
    try {
      await api.deleteWaiverUsage(usage.id);
      await loadDetail(detail.id);
      await load();
      message.success('Usage deleted — the remaining allowance has been recomputed');
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not delete this usage');
    } finally {
      setBusy(false);
    }
  };

  // ---- register columns ----------------------------------------------------
  const columns: ColumnsType<WaiverSummary> = [
    {
      title: 'Waiver #',
      key: 'waiverNumber',
      width: 130,
      fixed: 'left',
      render: (_, r) => (
        <Button type="link" size="small" style={{ padding: 0 }} onClick={() => openDetail(r.id)}>
          {r.waiverNumber}
        </Button>
      ),
    },
    { title: 'Title', dataIndex: 'title', key: 'title', ellipsis: true, width: 220 },
    { title: 'Part', key: 'part', width: 150, render: (_, r) => partCell(r.part) },
    {
      title: 'Status',
      key: 'status',
      width: 260,
      render: (_, r) => statusCell(r),
    },
    {
      title: 'Limit',
      key: 'quantityLimit',
      width: 90,
      align: 'right',
      render: (_, r) =>
        r.quantityLimit === null ? (
          <Tooltip title="No quantity bound — this waiver is bounded by its date instead.">
            <Text type="secondary">—</Text>
          </Tooltip>
        ) : (
          r.quantityLimit
        ),
    },
    { title: 'Used', dataIndex: 'usedCount', key: 'usedCount', width: 80, align: 'right' },
    {
      title: 'Remaining',
      key: 'remaining',
      width: 110,
      align: 'right',
      render: (_, r) => boundCell(r.remaining),
    },
    {
      title: 'Expires',
      key: 'expiresAt',
      width: 160,
      render: (_, r) =>
        r.expiresAt ? (
          formatBusinessDay(r.expiresAt)
        ) : (
          <Tooltip title="No date bound — this waiver is bounded by its quantity instead.">
            <Text type="secondary">—</Text>
          </Tooltip>
        ),
    },
    {
      title: 'Requested by',
      key: 'requestedBy',
      width: 150,
      render: (_, r) => r.requestedBy.name,
    },
    {
      title: 'Approved by',
      key: 'approvedBy',
      width: 150,
      render: (_, r) =>
        r.approvedBy ? r.approvedBy.name : <Text type="secondary">Not approved</Text>,
    },
  ];

  const redactedOnPage = rows.filter((r) => 'redacted' in r.part).length;

  // ---- usages columns ------------------------------------------------------
  const usageColumns: ColumnsType<WaiverUsage> = [
    {
      title: 'Build unit',
      key: 'buildUnit',
      width: 160,
      render: (_, u) => buildUnitCell(u.buildUnit),
    },
    {
      title: 'Kind',
      key: 'kind',
      width: 90,
      // `kind` and `status` are ABSENT on a redacted ref, not null — narrow before reading them.
      render: (_, u) =>
        'redacted' in u.buildUnit ? (
          <Text type="secondary">—</Text>
        ) : (
          <BuildKindTag kind={u.buildUnit.kind} />
        ),
    },
    {
      title: 'Status',
      key: 'status',
      width: 120,
      render: (_, u) =>
        'redacted' in u.buildUnit ? (
          <Text type="secondary">—</Text>
        ) : (
          <BuildStatusTag status={u.buildUnit.status} />
        ),
    },
    { title: 'Recorded by', key: 'recordedBy', width: 140, render: (_, u) => u.recordedBy.name },
    {
      title: 'Recorded at',
      key: 'recordedAt',
      width: 160,
      render: (_, u) => formatDate(u.recordedAt),
    },
    {
      title: 'Notes',
      key: 'notes',
      render: (_, u) => u.notes ?? <Text type="secondary">—</Text>,
    },
    ...(canEdit
      ? [
          {
            title: '',
            key: 'actions',
            width: 90,
            render: (_: unknown, u: WaiverUsage) => (
              <Popconfirm
                title="Delete this usage?"
                description={
                  <div style={{ maxWidth: 320 }}>
                    The remaining allowance is recomputed from these rows on every read and is
                    never stored, so deleting this row RAISES the remaining allowance by one unit
                    again.
                  </div>
                }
                okText="Delete"
                okButtonProps={{ danger: true }}
                onConfirm={() => void removeUsage(u)}
              >
                <Button size="small" danger type="text">
                  Delete
                </Button>
              </Popconfirm>
            ),
          } satisfies ColumnsType<WaiverUsage>[number],
        ]
      : []),
  ];

  const redactedUsages = detail ? detail.usages.filter((u) => 'redacted' in u.buildUnit).length : 0;

  // ---- detail descriptions -------------------------------------------------
  const detailItems: DescriptionsProps['items'] = detail
    ? [
        { key: 'number', label: 'Waiver', children: detail.waiverNumber },
        { key: 'status', label: 'Status', children: statusCell(detail) },
        { key: 'title', label: 'Title', span: 2, children: detail.title },
        { key: 'part', label: 'Part', children: partCell(detail.part) },
        { key: 'ecn', label: 'ECN', children: ecnCell(detail.ecn) },
        {
          key: 'limit',
          label: 'Quantity limit',
          children:
            detail.quantityLimit === null ? (
              <Text type="secondary">No quantity bound</Text>
            ) : (
              detail.quantityLimit
            ),
        },
        { key: 'used', label: 'Used', children: detail.usedCount },
        { key: 'remaining', label: 'Remaining', children: boundCell(detail.remaining) },
        {
          key: 'expires',
          label: 'Expires',
          children: detail.expiresAt ? (
            formatBusinessDay(detail.expiresAt)
          ) : (
            <Text type="secondary">No date bound</Text>
          ),
        },
        { key: 'requestedBy', label: 'Requested by', children: detail.requestedBy.name },
        {
          key: 'approvedBy',
          label: 'Approved by',
          children: detail.approvedBy ? (
            `${detail.approvedBy.name}${detail.approvedAt ? ` · ${formatDate(detail.approvedAt)}` : ''}`
          ) : (
            <Text type="secondary">Not approved</Text>
          ),
        },
        { key: 'created', label: 'Created', children: formatDate(detail.createdAt) },
        {
          key: 'closed',
          label: 'Closed',
          children: detail.closedAt ? formatDate(detail.closedAt) : <Text type="secondary">—</Text>,
        },
        {
          key: 'justification',
          label: 'Justification',
          span: 2,
          children: <span style={{ whiteSpace: 'pre-wrap' }}>{detail.justification}</span>,
        },
      ]
    : [];

  const stored = detail?.status;

  // The search results need not contain the waiver's own part or ECN — on an edit they are
  // prepended so the fields show a name rather than a bare id.
  const partSelectOptions = partOptions.map((p) => ({
    value: p.id,
    label: `${p.partNumber} — ${p.name}`,
  }));
  if (formTarget && formTarget !== 'new' && !('redacted' in formTarget.part)) {
    const own = formTarget.part;
    if (!partSelectOptions.some((o) => o.value === own.id)) {
      partSelectOptions.unshift({ value: own.id, label: `${own.partNumber} — ${own.name}` });
    }
  }

  const ecnSelectOptions = ecnOptions.map((e) => ({
    value: e.id,
    label: `${e.ecnNumber} — ${e.title}`,
  }));
  if (formTarget && formTarget !== 'new' && formTarget.ecn && !('redacted' in formTarget.ecn)) {
    const own = formTarget.ecn;
    if (!ecnSelectOptions.some((o) => o.value === own.id)) {
      ecnSelectOptions.unshift({ value: own.id, label: own.ecnNumber });
    }
  }

  return (
    <div>
      <Typography.Title level={3} style={{ marginTop: 0 }}>
        Waivers
      </Typography.Title>

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
          marginBottom: 12,
        }}
      >
        <Space wrap>
          <Select
            style={{ width: 200 }}
            options={STATUS_OPTIONS}
            value={status}
            onChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
          />
          <Text type="secondary">
            Expiry is applied by this filter; a spent quantity is not.
          </Text>
        </Space>
        {canEdit && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openForm('new')}>
            Request a waiver
          </Button>
        )}
      </div>

      {/*
        The four things this panel used to explain are in the `waivers` help article, under
        "Reading the register", and the header's help button offers that article on this route.
        What stays here is the one line that article CANNOT carry: a count of what is hidden
        from this reader, on this page, right now.

        It stays because it is not an explanation, it is a fact about the result in front of
        them — and it is the fact that stops a short page being read as "no outstanding
        exceptions". It appears only when there is something to say.
      */}
      {redactedOnPage > 0 && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message={
            <>
              {redactedOnPage} of the {rows.length} rows on this page{' '}
              {redactedOnPage === 1 ? 'is' : 'are'} redacted — shown as{' '}
              <Tag style={{ marginInlineEnd: 0 }}>Restricted</Tag> because you have no access to
              the part. They are still counted in the total below.
            </>
          }
        />
      )}

      <Table<WaiverSummary>
        size="middle"
        rowKey="id"
        columns={columns}
        dataSource={rows}
        loading={loading}
        scroll={{ x: 1620 }}
        pagination={{
          current: page,
          pageSize,
          total,
          showSizeChanger: true,
          pageSizeOptions: [20, 50, 100],
          showTotal: (t) => `${t} matching waivers`,
          onChange: (p, size) => {
            setPage(size !== pageSize ? 1 : p);
            setPageSize(size);
          },
        }}
        locale={{
          emptyText:
            'No waivers match this filter. Rows you may not read are redacted rather than ' +
            'dropped, so this is a genuinely empty result for the filter above.',
        }}
      />

      {/* ---- detail drawer ------------------------------------------------- */}
      <Drawer
        title={detail ? `${detail.waiverNumber} — ${detail.title}` : 'Waiver'}
        width={900}
        open={openId !== null}
        onClose={closeDetail}
      >
        {detailLoading && (
          <div style={{ textAlign: 'center', padding: 40 }}>
            <Spin />
          </div>
        )}
        {detailError && <Alert type="error" showIcon message={detailError} />}
        {detail && (
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            {actionError && (
              <Alert type="error" showIcon message={actionError} closable onClose={() => setActionError(null)} />
            )}

            {!detail.consumable && detail.blockedReason && (
              <Alert
                type="warning"
                showIcon
                message="One more unit cannot be recorded against this waiver"
                description={detail.blockedReason}
              />
            )}

            <Descriptions bordered size="small" column={2} items={detailItems} />

            {/* Rule: notes are always rendered when the response carries them. A rejection's
                reason is APPENDED here with its author and date — there is no separate column,
                and why a bounded exception was refused is the one fact a rejected waiver has to
                keep. */}
            {detail.notes && (
              <Alert
                type="info"
                showIcon
                message="Notes"
                description={<span style={{ whiteSpace: 'pre-wrap' }}>{detail.notes}</span>}
              />
            )}

            {canEdit && (
              <Space wrap>
                {stored === 'DRAFT' && (
                  <Button
                    type="primary"
                    loading={busy}
                    onClick={() =>
                      void runAction('Waiver submitted', () => api.submitWaiver(detail.id))
                    }
                  >
                    Submit for approval
                  </Button>
                )}
                {stored === 'PENDING' && (
                  <Button
                    type="primary"
                    loading={busy}
                    onClick={() =>
                      void runAction('Waiver approved', () => api.approveWaiver(detail.id))
                    }
                  >
                    Approve
                  </Button>
                )}
                {stored === 'PENDING' && (
                  <Button danger loading={busy} onClick={() => setRejectOpen(true)}>
                    Reject
                  </Button>
                )}
                {stored === 'APPROVED' && (
                  <Button
                    loading={busy}
                    onClick={() => void runAction('Waiver closed', () => api.closeWaiver(detail.id))}
                  >
                    Close
                  </Button>
                )}
                {(stored === 'DRAFT' || stored === 'PENDING') && (
                  <Button onClick={() => openForm(detail)}>Edit</Button>
                )}
                {stored === 'DRAFT' && (
                  <Popconfirm
                    title="Delete this waiver?"
                    description="A draft nobody else has seen yet. Once submitted it becomes a record and cannot be deleted."
                    okText="Delete"
                    okButtonProps={{ danger: true }}
                    onConfirm={() =>
                      void runAction('Waiver deleted', () => api.deleteWaiver(detail.id), {
                        closeDrawerAfter: true,
                      })
                    }
                  >
                    <Button danger type="text">
                      Delete
                    </Button>
                  </Popconfirm>
                )}
              </Space>
            )}

            {/*
              The rule itself is one line and stays beside the Approve button it governs; the two
              sentences that said WHY a second pair of eyes is the point, and what happens to a
              waiver whose window has closed, were being re-read under every pending waiver.
            */}
            {stored === 'PENDING' && (
              <Text type="secondary">
                Approval must come from somebody other than the requester.
                <Hint title="Why somebody else has to approve it">
                  That a second person looked at the departure is the whole value of this record.
                  Approving a waiver whose window has already closed is refused, naming the date.
                </Hint>
              </Text>
            )}

            <div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 12,
                  flexWrap: 'wrap',
                  marginBottom: 8,
                }}
              >
                <Typography.Title level={5} style={{ margin: 0 }}>
                  Units shipped under this waiver
                </Typography.Title>
                {canEdit && (
                  <Button size="small" icon={<PlusOutlined />} onClick={openUsage}>
                    Record a usage
                  </Button>
                )}
              </div>
              <Table<WaiverUsage>
                size="small"
                rowKey="id"
                columns={usageColumns}
                dataSource={detail.usages}
                pagination={false}
                locale={{ emptyText: 'No units have been recorded against this waiver.' }}
                footer={() => (
                  <Space direction="vertical" size={2}>
                    <Text type="secondary">
                      Used ({detail.usedCount}) and Remaining are computed over every row here on
                      every read and are never stored.
                    </Text>
                    {redactedUsages > 0 && (
                      <Text type="warning">
                        {redactedUsages} of these {detail.usages.length} rows{' '}
                        {redactedUsages === 1 ? 'has a build unit' : 'have build units'} you may not
                        read. {redactedUsages === 1 ? 'It is' : 'They are'} kept and counted:{' '}
                        {redactedUsages === 1 ? 'that unit' : 'those units'} still spent{' '}
                        {redactedUsages === 1 ? 'a unit' : 'units'} of the allowance.
                      </Text>
                    )}
                  </Space>
                )}
              />
            </div>
          </Space>
        )}
      </Drawer>

      {/* ---- create / edit ------------------------------------------------- */}
      <Modal
        title={formTarget === 'new' ? 'Request a waiver' : 'Edit waiver'}
        open={formTarget !== null}
        onOk={() => form.submit()}
        okText={formTarget === 'new' ? 'Create' : 'Save'}
        confirmLoading={saving}
        onCancel={() => setFormTarget(null)}
        width={680}
        forceRender
      >
        {formError && (
          <Alert type="error" showIcon message={formError} style={{ marginBottom: 16 }} />
        )}
        <Form form={form} layout="vertical" onFinish={(values) => void submitForm(values)}>
          <Form.Item
            name="title"
            label="Title"
            rules={[{ required: true, message: 'Title is required' }, { max: 200 }]}
          >
            <Input placeholder="What departure from the released design is being permitted?" />
          </Form.Item>
          <Form.Item
            name="justification"
            label="Justification"
            rules={[{ required: true, message: 'A waiver needs a justification' }]}
          >
            <Input.TextArea
              rows={4}
              placeholder="Why is this departure acceptable, and over what production?"
            />
          </Form.Item>
          <Form.Item
            name="partId"
            label="Part"
            rules={
              formTarget === 'new' ? [{ required: true, message: 'Pick the part being waived' }] : []
            }
            tooltip={
              formTarget === 'new'
                ? undefined
                : "A waiver's part cannot be changed — raise a waiver against the other part instead."
            }
          >
            <Select
              showSearch
              disabled={formTarget !== 'new'}
              placeholder={
                formTarget === 'new'
                  ? 'Search by part number or name'
                  : formTarget && 'redacted' in formTarget.part
                    ? 'Restricted'
                    : undefined
              }
              filterOption={false}
              onSearch={handlePartSearch}
              loading={partLoading}
              options={partSelectOptions}
              notFoundContent={partLoading ? 'Searching…' : 'No parts found'}
            />
          </Form.Item>
          <Form.Item
            name="ecnId"
            label="ECN"
            tooltip="Optional — the change this waiver covers while it is in flight."
          >
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="Optional"
              options={ecnSelectOptions}
            />
          </Form.Item>
          {/*
            The bound used to be announced in a four-line info Alert at the top of the modal, far
            from the two fields that satisfy it and re-read on every single open. The REQUIREMENT
            is still stated in full before anybody can submit — it is a form rule, so it does not
            go behind an icon — but it now sits directly above the pair it is about, in one line.
            Why a bounded exception is the whole point, and why a past date is allowed, is the
            reasoning, and that is what moved into the hint.
          */}
          <Text style={{ display: 'block', marginBottom: 8 }}>
            Give this waiver a quantity, a date, or both — one with neither is refused.
            <Hint align="middle" title="A waiver must be bounded">
              A waiver with no quantity and no date is permanent, unmeasured permission to ship
              something that does not match its drawing, which is not a waiver at all — the server
              refuses it and says so.
              <br />
              <br />A <Text strong>past</Text> expiry date is accepted on purpose: a retrospective
              waiver records that a departure which already happened was reviewed and accepted.
              What it cannot do is permit a future shipment, and it does not — it reports as
              Expired the moment it is approved.
            </Hint>
          </Text>
          <Space size={16} style={{ display: 'flex' }} align="start">
            <Form.Item
              name="quantityLimit"
              label="Quantity limit"
              tooltip="A positive whole number of units this waiver permits."
              style={{ width: 200 }}
            >
              <InputNumber
                min={1}
                step={1}
                precision={0}
                style={{ width: '100%' }}
                placeholder="units"
              />
            </Form.Item>
            <Form.Item name="expiresAt" label="Expires at" style={{ width: 240 }}>
              <DatePicker showTime style={{ width: '100%' }} />
            </Form.Item>
          </Space>
          <Form.Item name="notes" label="Notes">
            <Input.TextArea rows={2} maxLength={2000} />
          </Form.Item>
        </Form>
      </Modal>

      {/* ---- reject -------------------------------------------------------- */}
      <Modal
        title="Reject this waiver"
        open={rejectOpen}
        onOk={() => rejectForm.submit()}
        okText="Reject"
        okButtonProps={{ danger: true }}
        confirmLoading={busy}
        onCancel={() => setRejectOpen(false)}
        forceRender
      >
        {/*
          What the reason DOES is a consequence of the click, so it stays visible: whoever types
          here has to know it is published on the record under their name, not filed privately.
          The explanation of why there is no separate rejection-reason field is the part that was
          costing four lines on every rejection, and that is the part that moved.
        */}
        <Paragraph style={{ marginBottom: 16 }}>
          The reason is appended to the waiver&rsquo;s notes with your name and the date, where
          everybody reading the register can see it.
          <Hint align="middle" title="The reason is kept on the waiver">
            There is no separate rejection-reason field: why a bounded exception was refused is the
            one fact a rejected waiver has to keep, so it goes into the notes that every reader of
            the waiver sees rather than into a field only this dialog writes.
          </Hint>
        </Paragraph>
        <Form form={rejectForm} layout="vertical" onFinish={(values) => void submitReject(values)}>
          <Form.Item
            name="reason"
            label="Reason"
            rules={[{ required: true, message: 'A rejection needs a reason' }, { max: 2000 }]}
          >
            <Input.TextArea rows={4} placeholder="Why is this departure not acceptable?" />
          </Form.Item>
        </Form>
      </Modal>

      {/* ---- record a usage ------------------------------------------------ */}
      <Modal
        title="Record a usage"
        open={usageOpen}
        onOk={() => usageForm.submit()}
        okText="Record"
        confirmLoading={usageSaving}
        onCancel={() => setUsageOpen(false)}
        forceRender
      >
        {usageError && (
          <Alert type="error" showIcon message={usageError} style={{ marginBottom: 16 }} />
        )}
        {/*
          The three lines that stood here explained which units the picker will accept and that a
          spent or lapsed waiver is refused. The picker itself is the statement of the first, and
          a refusal names its own bound, so nothing was being added except height above the one
          field in this dialog. The explanation is on the field it is about.
        */}
        <Form form={usageForm} layout="vertical" onFinish={(values) => void submitUsage(values)}>
          <Form.Item
            name="buildUnitId"
            label={
              <>
                Build unit
                <Hint align="middle" title="One unit per build unit">
                  The unit must be a unit of the waived part or of an assembly that uses it, and
                  recording is refused once the quantity is spent or the date has passed — the
                  refusal names the bound that stopped it.
                </Hint>
              </>
            }
            rules={[{ required: true, message: 'Pick the build unit' }]}
          >
            <Select
              showSearch
              placeholder="Search by serial or lot identifier"
              filterOption={false}
              onSearch={handleUnitSearch}
              loading={unitLoading}
              options={unitOptions.map((u) => ({
                value: u.id,
                label: `${u.identifier} — ${u.part.partNumber} (${u.status})`,
              }))}
              notFoundContent={unitLoading ? 'Searching…' : 'No build units found'}
            />
          </Form.Item>
          <Form.Item name="notes" label="Notes">
            <Input.TextArea rows={2} maxLength={1000} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
