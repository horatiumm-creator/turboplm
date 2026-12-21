import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Modal,
  Select,
  Space,
  Statistic,
  Table,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import * as api from '../../api/client';
import { ApiError } from '../../api/client';
import type {
  Qualification,
  QualificationItem,
  QualificationList,
  QualificationStatus,
  QualificationSupplierRef,
} from '../../api/types';
import { formatBusinessDay, formatDate } from '../meta';
import { Hint } from '../Hint';
import QualificationFormModal from './QualificationFormModal';
import {
  ALL_STATUSES,
  COMPUTED_ON_READ,
  EXPIRING_OPTIONS,
  NO_EXPIRY_RECORDED,
  NO_HORIZON,
  QUALIFICATION_STATUS_META,
  RESTRICTED_EVIDENCE,
  STATUS_FILTER_OPTIONS,
  evidenceCell,
  expiryCell,
  scopeCell,
  statusPair,
} from './qualificationMeta';

const { Text, Paragraph } = Typography;

/**
 * The qualification register — one table, two callers: the page at `/qualifications`, which
 * reads across every supplier, and the per-supplier modal on the suppliers list. The only
 * differences are which endpoint is called and whether the Supplier column is there, so both
 * views are this one component: the facts below are rules rather than presentation, and a
 * second copy of the table is a second place for one of them to go missing.
 *
 * WHAT THIS SCREEN REFUSES TO IMPLY:
 *
 * 1. THAT ONE STATUS IS THE WHOLE TRUTH. `status` and `effectiveStatus` are different fields
 *    and the difference is the feature (rules SQ1/SQ2), so `statusPair` prints both on every
 *    row — "Is now" over "Decided". Showing the effective one alone would lose that somebody
 *    DID approve this supplier; showing the stored one alone would report a lapsed certificate
 *    as live. Neither is written anywhere by this screen: 'EXPIRED' is not a storable status,
 *    so no control here offers it.
 *
 * 2. THAT A LAPSED ROW IS WAITING FOR SOMEBODY TO PROCESS IT. Expiry is recomputed on every
 *    read — there is no cron in this product — and the lapsed rows below needed no action to
 *    report as lapsed. Said in the header note and in the tooltip on every Expired tag,
 *    because "Expired" in most systems means a job ran.
 *
 * 3. THAT "NOTHING LAPSING" MEANS EVERYBODY IS COVERED. `expiring=` is a comparison against a
 *    date, so the rows with no expiry recorded cannot match it (rule SQ3). `openEndedExcluded`
 *    is therefore rendered in the SAME ROW and the SAME SIZE as `total` whenever a horizon is
 *    set, with its own warning above the table when it is not zero. A register that printed
 *    only the matching count would answer "nothing lapsing" for every supplier nobody ever set
 *    a review date for.
 *
 * 4. THAT A SHORT PAGE IS A SHORT REGISTER. The count under the table is `total` over the
 *    whole filter, and the envelope's `notes` are printed verbatim above it, never collapsed:
 *    they are what the answer is MISSING, not debug output.
 *
 * 5. THAT AN EMPTY TABLE AND A FAILED CALL LOOK ALIKE. On a failure the server's own sentence
 *    is shown and the table is not rendered at all — stale rows under a fresh filter would
 *    read as the current answer. On a genuinely empty result the empty text says what being
 *    empty means here.
 *
 * 6. THAT DELETING IS HOW A QUALIFICATION ENDS. It is not (rule SQ6), so the removal dialog
 *    offers the PATCH to Withdrawn beside the delete and says what each one leaves behind.
 */

export interface QualificationRegisterProps {
  /**
   * One supplier's register, or null for the register across all of them. Null also turns the
   * Supplier column on and makes the create form ask which supplier it is for.
   */
  supplier?: QualificationSupplierRef | null;
  canEdit: boolean;
}

export default function QualificationRegister({
  supplier = null,
  canEdit,
}: QualificationRegisterProps) {
  const { message } = AntdApp.useApp();

  // ---- the register --------------------------------------------------------
  // The whole envelope is kept, not just `items`: `total`, `openEndedExcluded`,
  // `redactedEvidenceCount`, `ordering` and `notes` are each part of the answer.
  const [data, setData] = useState<QualificationList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [status, setStatus] = useState<QualificationStatus | typeof ALL_STATUSES>(ALL_STATUSES);
  const [horizon, setHorizon] = useState<string>(NO_HORIZON);
  const listReq = useRef(0);

  // ---- write dialogs ------------------------------------------------------
  const [formOpen, setFormOpen] = useState(false);
  const [formTarget, setFormTarget] = useState<Qualification | null>(null);
  /**
   * The `notes` from the last POST/PATCH envelope. Rendered like the register's own: a write
   * answers with the same advisory array, and dropping it would report an incomplete write as
   * a clean one.
   */
  const [writeNotes, setWriteNotes] = useState<string[]>([]);
  const [removeTarget, setRemoveTarget] = useState<Qualification | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);

  const supplierId = supplier?.id ?? null;
  const horizonActive = horizon !== NO_HORIZON;

  const load = useCallback(async () => {
    const seq = ++listReq.current;
    setLoading(true);
    try {
      const params = {
        status: status === ALL_STATUSES ? undefined : status,
        // `0` is a real horizon — "what has already lapsed" — so the sentinel is a string,
        // never a falsy number.
        expiring: horizon === NO_HORIZON ? undefined : Number(horizon),
        page,
        pageSize,
      };
      const res =
        supplierId === null
          ? await api.listQualifications(params)
          : await api.getSupplierQualifications(supplierId, params);
      if (listReq.current !== seq) return; // a newer request has superseded this one
      setData(res);
      setLoadError(null);
    } catch (err) {
      if (listReq.current !== seq) return;
      // Rule: a failure and an empty register must not look alike. The rows are dropped so
      // that what is on screen is never a stale answer under a fresh filter, and the server's
      // own sentence is what the reader is given.
      setData(null);
      setLoadError(
        err instanceof ApiError ? err.message : 'Could not load the qualification register'
      );
    } finally {
      if (listReq.current === seq) setLoading(false);
    }
  }, [supplierId, status, horizon, page, pageSize]);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setFormTarget(null);
    setFormOpen(true);
  };

  const openAmend = (row: Qualification) => {
    setFormTarget(row);
    setFormOpen(true);
  };

  const onSaved = (item: QualificationItem, created: boolean) => {
    setWriteNotes(item.notes);
    message.success(
      created
        ? `Qualification #${item.qualification.id} recorded for ${item.qualification.supplier.code}`
        : `Qualification #${item.qualification.id} amended`
    );
    void load();
  };

  const openRemove = (row: Qualification) => {
    setRemoveTarget(row);
    setRemoveError(null);
  };

  /** The PATCH that ENDS a qualification: the decision and its author are kept (rule SQ6). */
  const withdraw = async () => {
    if (!removeTarget) return;
    setRemoveBusy(true);
    setRemoveError(null);
    try {
      const item = await api.updateQualification(removeTarget.id, { status: 'WITHDRAWN' });
      setWriteNotes(item.notes);
      setRemoveTarget(null);
      message.success(
        `Qualification #${item.qualification.id} withdrawn — the history is kept and names you`
      );
      await load();
    } catch (err) {
      setRemoveError(err instanceof ApiError ? err.message : 'Could not withdraw this row');
    } finally {
      setRemoveBusy(false);
    }
  };

  /** The DELETE, which is for a row recorded in error and nothing else. */
  const destroy = async () => {
    if (!removeTarget) return;
    setRemoveBusy(true);
    setRemoveError(null);
    try {
      await api.deleteQualification(removeTarget.id);
      setRemoveTarget(null);
      message.success('Qualification deleted — no qualification history remains for this row');
      await load();
    } catch (err) {
      setRemoveError(err instanceof ApiError ? err.message : 'Could not delete this row');
    } finally {
      setRemoveBusy(false);
    }
  };

  const rows = data?.items ?? [];

  const columns: ColumnsType<Qualification> = [
    // A qualification has no number column (stated in the contract so the absence does not
    // read as an omission): it is identified by its supplier and its scope.
    ...(supplierId === null
      ? [
          {
            title: 'Supplier',
            key: 'supplier',
            width: 220,
            fixed: 'left' as const,
            // NOT redactable: `Supplier` is not one of the five ACL-bearing types, so there is
            // no 'redacted' in this ref to check for and no Restricted case to render.
            render: (_: unknown, r: Qualification) => (
              <Space direction="vertical" size={0}>
                <Text strong>{r.supplier.code}</Text>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {r.supplier.name}
                </Text>
              </Space>
            ),
          } satisfies ColumnsType<Qualification>[number],
        ]
      : []),
    {
      title: 'Scope',
      key: 'scope',
      width: 220,
      render: (_, r) => scopeCell(r.scope),
    },
    {
      title: 'Status',
      key: 'status',
      width: 190,
      render: (_, r) => statusPair(r),
    },
    {
      title: 'Granted on',
      key: 'qualifiedAt',
      width: 120,
      // A DAY, not an instant — `formatDate` would show a different calendar date to two
      // colleagues in different timezones.
      render: (_, r) => formatBusinessDay(r.qualifiedAt),
    },
    {
      title: 'Expiry',
      key: 'expiresAt',
      width: 210,
      render: (_, r) => expiryCell(r),
    },
    {
      title: 'Evidence',
      key: 'evidence',
      width: 150,
      render: (_, r) => evidenceCell(r.evidenceDocument),
    },
    {
      title: 'Decided by',
      key: 'approvedBy',
      width: 150,
      // Re-stamped by the server when the status, the grant date or the expiry CHANGES, so
      // this always names the person behind the state the row is in now.
      render: (_, r) => r.approvedBy.name,
    },
    {
      title: 'Notes',
      key: 'notes',
      width: 220,
      ellipsis: true,
      // The ROW's own free text — a person's note, not the envelope's advisory array.
      render: (_, r) =>
        r.notes === null ? (
          <Text type="secondary">—</Text>
        ) : (
          <Tooltip title={<span style={{ whiteSpace: 'pre-wrap' }}>{r.notes}</span>}>
            <span>{r.notes}</span>
          </Tooltip>
        ),
    },
    {
      title: 'Last updated',
      key: 'updatedAt',
      width: 160,
      // A timestamp, so `formatDate` is right here and `formatBusinessDay` would not be.
      render: (_, r) => formatDate(r.updatedAt),
    },
    ...(canEdit
      ? [
          {
            title: '',
            key: 'actions',
            width: 90,
            fixed: 'right' as const,
            render: (_: unknown, r: Qualification) => (
              <Space size={4}>
                <Button
                  type="text"
                  size="small"
                  icon={<EditOutlined />}
                  title="Amend this qualification"
                  onClick={() => openAmend(r)}
                />
                <Button
                  type="text"
                  size="small"
                  danger
                  icon={<DeleteOutlined />}
                  title="Remove this row"
                  onClick={() => openRemove(r)}
                />
              </Space>
            ),
          } satisfies ColumnsType<Qualification>[number],
        ]
      : []),
  ];

  const openEndedExcluded = data?.openEndedExcluded ?? 0;
  const redactedEvidence = data?.redactedEvidenceCount ?? 0;

  return (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <Space wrap>
          {/*
            On the control rather than under it. This is a real trap — Qualified returns rows
            that read Expired — but it is a fact about this one filter, and a reader who has
            understood it once does not need it printed under the toolbar for the rest of their
            working life. Same treatment as the count below, which has carried its caveat in a
            tooltip all along.
          */}
          <Tooltip title="Matches the recorded decision, not what a row is now. Filtering by Qualified still returns rows that read as Expired, because expiry is computed from the date on every read and is not a status anybody wrote.">
            <Select
              style={{ width: 210 }}
              options={STATUS_FILTER_OPTIONS}
              value={status}
              onChange={(v) => {
                setStatus(v);
                setPage(1);
              }}
            />
          </Tooltip>
          <Select
            style={{ width: 230 }}
            options={EXPIRING_OPTIONS}
            value={horizon}
            onChange={(v) => {
              setHorizon(v);
              setPage(1);
            }}
          />
          <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
            Reload
          </Button>
        </Space>
        {canEdit && (
          <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
            Record a qualification
          </Button>
        )}
      </div>

      {/* ---- the counts, together and at the same size ----------------------- */}
      <Space size={32} wrap>
        <Statistic
          title={
            <Tooltip title="Every row matching the filters above, not the rows on this page. A short page is not a short register.">
              <span>Matching qualifications</span>
            </Tooltip>
          }
          value={data?.total ?? 0}
        />
        {/*
          Shown whenever a horizon is set — including when it is zero, so "none were left out"
          is stated rather than left to be assumed — and unconditionally whenever it is not
          zero, which is what rule SQ3 actually requires of the screen.
        */}
        {(horizonActive || openEndedExcluded > 0) && (
          <Statistic
            title={
              <Tooltip title={NO_EXPIRY_RECORDED}>
                <span>Open-ended, so unmatched</span>
              </Tooltip>
            }
            value={openEndedExcluded}
            valueStyle={{ color: openEndedExcluded > 0 ? '#faad14' : undefined }}
          />
        )}
        <Statistic
          title={
            <Tooltip title={RESTRICTED_EVIDENCE}>
              <span>Evidence you cannot read</span>
            </Tooltip>
          }
          value={redactedEvidence}
          valueStyle={{ color: redactedEvidence > 0 ? '#faad14' : undefined }}
        />
      </Space>

      {/*
        Rule SQ3's whole point. `expiring=` is a date comparison and a null date matches no
        comparison, so these rows are outside the filter's answer entirely — and they are the
        rows nobody is being reminded about.
      */}
      {openEndedExcluded > 0 && (
        <Alert
          type="warning"
          showIcon
          /*
            The COUNT is the warning, so the count and the escape hatch stay on screen; the four
            sentences of reasoning that used to sit under them do not. They said what the
            Statistic's own tooltip above already says, at four lines of height, on every single
            visit — and a reader who has learnt to skip this strip skips the envelope notes
            printed in it too, which are the ones that change from call to call.
          */
          message={
            <>
              {openEndedExcluded} qualification{openEndedExcluded === 1 ? '' : 's'} with no expiry
              recorded could not be matched by this filter
              <Hint align="middle" tone="warning" title="Neither lapsing nor safe">
                A &ldquo;lapsing within N days&rdquo; filter compares against a date, and{' '}
                {openEndedExcluded === 1 ? 'this row has' : 'these rows have'} none — so{' '}
                {openEndedExcluded === 1 ? 'it is' : 'they are'} neither lapsing nor safe:{' '}
                <Text strong>nobody ever set a review date</Text>. The count is over the whole
                filter, not this page.
              </Hint>{' '}
              <Button
                type="link"
                size="small"
                style={{ padding: 0 }}
                onClick={() => {
                  setHorizon(NO_HORIZON);
                  setPage(1);
                }}
              >
                Show every row, lapsing or not
              </Button>
            </>
          }
        />
      )}

      {/*
        Rule: the envelope's notes are rendered from every response, always, and never behind a
        "show more". They carry what the answer is missing and which cap was hit.
      */}
      {data?.notes.map((note) => (
        <Alert key={note} type="info" showIcon message={note} />
      ))}

      {writeNotes.map((note) => (
        <Alert
          key={`write-${note}`}
          type="info"
          showIcon
          message={note}
          closable
          onClose={() => setWriteNotes((prev) => prev.filter((n) => n !== note))}
        />
      ))}

      {/*
        The five bullets that stood here are in the `supplier-qualification` help article,
        which the header's help button offers on this route. The two it did not already carry —
        the Decided and Is now column names, and the fact that the filter matches Decided — were
        written into it before this came out, so nothing was dropped on the way.

        The alerts above are deliberately NOT the same thing: each appears only when it has
        something to report about the rows actually returned.
      */}
      {/* Rule: "could not load" and "nothing recorded" must not look alike. */}
      {loadError !== null ? (
        <Alert
          type="error"
          showIcon
          message="The register could not be loaded"
          description={
            <Space direction="vertical" size={8}>
              <Text>{loadError}</Text>
              <Text type="secondary">
                Nothing below is being shown, because an empty table here would read as
                &ldquo;this supplier has never been qualified&rdquo; — which is not what
                happened.
              </Text>
              <Button size="small" icon={<ReloadOutlined />} onClick={() => void load()}>
                Try again
              </Button>
            </Space>
          }
        />
      ) : (
        <>
          <Table<Qualification>
            size="middle"
            rowKey="id"
            columns={columns}
            dataSource={rows}
            loading={loading}
            scroll={{ x: supplierId === null ? 1700 : 1500 }}
            pagination={{
              current: data?.page ?? page,
              pageSize: data?.pageSize ?? pageSize,
              total: data?.total ?? 0,
              showSizeChanger: true,
              pageSizeOptions: [20, 50, 100],
              showTotal: (t) => `${t} matching qualifications`,
              onChange: (p, size) => {
                setPage(size !== pageSize ? 1 : p);
                setPageSize(size);
              },
            }}
            locale={{
              emptyText: horizonActive
                ? 'No dated qualification matches this filter. That is not "everybody is ' +
                  'covered": rows with no expiry recorded cannot match a date filter at all, ' +
                  'and the count above says how many were left out.'
                : supplierId === null
                  ? 'No qualification has been recorded against any supplier for this filter. ' +
                    'Rows whose evidence you cannot read are kept and redacted rather than ' +
                    'dropped, so this is a genuinely empty register.'
                  : 'Nothing has been recorded for this supplier under this filter. A supplier ' +
                    'with no qualification row has never been qualified — it does not mean a ' +
                    'qualification lapsed.',
            }}
          />
          {data !== null && (
            <Paragraph type="secondary" style={{ marginBottom: 0 }}>
              {/*
                The ordering itself is live — it changes with the horizon filter and it is what
                the server actually applied, so it is worth stating. WHY it is this way and not
                the other is in the help article; it was three lines of reasoning under a table
                that most readers scroll straight past.
              */}
              Ordered by <Text code>{data.ordering.join(', ')}</Text> —{' '}
              {horizonActive
                ? 'soonest expiry first, so the already-lapsed rows come first.'
                : 'newest decision first, which makes no claim about expiry.'}
            </Paragraph>
          )}
        </>
      )}

      <QualificationFormModal
        open={formOpen}
        target={formTarget}
        supplier={formTarget === null ? supplier : null}
        onClose={() => setFormOpen(false)}
        onSaved={onSaved}
      />

      {/* ---- remove: two different things, said as two different things ------ */}
      <Modal
        title="Remove this qualification?"
        open={removeTarget !== null}
        onCancel={() => setRemoveTarget(null)}
        width={620}
        footer={[
          <Button key="cancel" onClick={() => setRemoveTarget(null)} disabled={removeBusy}>
            Cancel
          </Button>,
          <Button
            key="withdraw"
            type="primary"
            loading={removeBusy}
            disabled={removeTarget?.status === 'WITHDRAWN'}
            onClick={() => void withdraw()}
          >
            Withdraw it instead
          </Button>,
          <Button key="delete" danger loading={removeBusy} onClick={() => void destroy()}>
            Delete permanently
          </Button>,
        ]}
      >
        {removeError && (
          <Alert type="error" showIcon message={removeError} style={{ marginBottom: 16 }} />
        )}
        {removeTarget && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Text>
              {removeTarget.supplier.code} — {removeTarget.supplier.name}
              {removeTarget.scope ? `, ${removeTarget.scope}` : ''}, recorded as{' '}
              <Text strong>{QUALIFICATION_STATUS_META[removeTarget.status].label}</Text> on{' '}
              {formatBusinessDay(removeTarget.qualifiedAt)}.
            </Text>
            {/*
              This one is a PRE-ACTION warning and does not go behind an icon: whoever is about
              to click Delete permanently has to read what it leaves behind without hovering
              anything. What is left standing is the consequence of each button in one line —
              history kept, history gone, cannot be undone. The paragraph of reasoning about
              WHICH of the two a situation calls for (a lapsed certificate versus a row entered
              twice) is the part that was being re-read on every removal, and that part moved.
            */}
            <Alert
              type="warning"
              showIcon
              message={
                <>
                  <Text strong>Withdraw</Text> keeps the row and its history;{' '}
                  <Text strong>Delete</Text> leaves no qualification history at all and cannot be
                  undone.
                  <Hint align="middle" title="Which one this situation calls for">
                    <Text strong>Withdraw</Text> is how a qualification that has run its course
                    ends. The row stays, the decision stays, and it is re-attributed to you — the
                    supplier reads as <Text strong>no longer qualified</Text>.
                    <br />
                    <Text strong>Delete</Text> is for a row recorded in error: the wrong supplier,
                    or the same certificate entered twice. The supplier then reads as{' '}
                    <Text strong>never qualified</Text>, which is a different and more comfortable
                    fact than the truth. The audit trail keeps who deleted what.
                  </Hint>
                </>
              }
            />
            {removeTarget.status === 'WITHDRAWN' && (
              <Text type="secondary">
                This row is already Withdrawn, so there is nothing left to withdraw — delete
                only if it should never have existed.
              </Text>
            )}
          </Space>
        )}
      </Modal>
    </Space>
  );
}
