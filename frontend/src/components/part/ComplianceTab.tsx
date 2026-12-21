import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, WarningOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import * as api from '../../api/client';
import { ApiError } from '../../api/client';
import type {
  ComplianceDocumentRef,
  ComplianceRollup,
  ComplianceStatus,
  ExpiredDeclaration,
  PartComplianceDto,
  PartComplianceView,
  PartDetail,
  PartSubstanceDto,
  RegulationRollup,
  Regulation,
  Substance,
} from '../../api/types';
// `formatBusinessDay` renders the UTC calendar day with no time: a declaration date and an
// expiry are business DATES, and putting one through the reader's timezone shows a DIFFERENT
// CALENDAR DAY to two colleagues. `formatDate` is for timestamps and is deliberately not used
// here. `businessDayToIso` is the inverse, for the values the DatePicker hands back.
import { businessDayToIso, formatBusinessDay } from '../meta';
import { Hint } from '../Hint';

const { Text, Paragraph } = Typography;

const EM_DASH = '—';

const REGULATION_LABEL: Record<Regulation, string> = {
  ROHS: 'RoHS',
  REACH_SVHC: 'REACH SVHC',
  PFAS: 'PFAS',
  PROP65: 'Prop 65',
  CONFLICT_MINERALS: 'Conflict minerals',
  TSCA: 'TSCA',
};

/**
 * `UNKNOWN` is grey with the word on it — never green, never blank, never an icon alone
 * (rule CM1). It is an answer, not a missing one.
 */
const STATUS_COLOR: Record<ComplianceStatus, string> = {
  COMPLIANT: 'green',
  NON_COMPLIANT: 'red',
  EXEMPT: 'blue',
  UNKNOWN: 'default',
};

const STATUS_OPTIONS: { value: ComplianceStatus; label: string }[] = [
  { value: 'COMPLIANT', label: 'COMPLIANT — this part conforms' },
  { value: 'NON_COMPLIANT', label: 'NON_COMPLIANT — this part does not conform' },
  { value: 'EXEMPT', label: 'EXEMPT — covered by a named exemption' },
  { value: 'UNKNOWN', label: 'UNKNOWN — we asked and nobody could tell us' },
];

const THRESHOLD_NULL_TOOLTIP =
  'No threshold is recorded: the regulation states no single ppm figure, or we do not hold one. ' +
  'A null threshold is NOT zero — zero would be a stricter claim than the regulation makes.';

const PPM_NULL_TOOLTIP =
  'No concentration was recorded for this declaration. It is not zero; nobody measured, or the ' +
  'supplier did not state a figure.';

function StatusTag(props: { status: ComplianceStatus }): JSX.Element {
  return <Tag color={STATUS_COLOR[props.status]}>{props.status}</Tag>;
}

function isExpired(iso: string | null): boolean {
  return iso !== null && dayjs(iso).isBefore(dayjs());
}

/**
 * The evidence document, or the fact that there is one and this caller may not read it
 * (rule X4b). A redacted ref carries `id: null`, so narrow on `redacted` BEFORE reading
 * anything else and render a tag — never a link, never a dash, and never drop the fact that
 * evidence exists.
 */
function evidenceCell(ref: ComplianceDocumentRef | null): JSX.Element {
  if (ref === null) {
    return <Text type="secondary">No evidence attached</Text>;
  }
  if ('redacted' in ref || ref.id === null) {
    return (
      <Tooltip title="A document is attached as evidence for this declaration, but you do not have access to it. It still exists and still counts.">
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
 * A contributor in a roll-up list. Readable rows link; a row the caller may not read keeps its
 * place and loses its name (rule CM3). Dropping it would report a dangerous assembly as safe.
 */
function partCell(ref: { id: number; partNumber: string; name: string }): JSX.Element {
  // `'redacted' in ref` rather than an optional property: the redacted stand-in is the same
  // shape with the identity stripped, and the server also sets the label to "Restricted".
  if ('redacted' in ref || ref.partNumber === 'Restricted') {
    return (
      <Tooltip title="A contributor you do not have access to. It is counted as UNKNOWN and is never covered by an ancestor's declaration.">
        <Tag>Restricted</Tag>
      </Tooltip>
    );
  }
  return (
    <Tooltip title={ref.name}>
      <Link to={`/parts/${ref.id}`}>{ref.partNumber}</Link>
    </Tooltip>
  );
}

interface DeclarationFormValues {
  status: ComplianceStatus;
  declaredAt?: Dayjs | null;
  expiresAt?: Dayjs | null;
  notes?: string;
}

interface SubstanceFormValues {
  substanceId: number;
  ppm?: number | null;
  exemptionCode?: string;
  notes?: string;
}

/**
 * Rule CM — what has been declared about this part, what is declared present in it, and the
 * roll-up that answers the only question the feature exists for: can this assembly, as it is
 * built, be claimed compliant.
 */
export default function ComplianceTab(props: { part: PartDetail; editable: boolean }) {
  const { part, editable } = props;
  const { message } = AntdApp.useApp();

  const [view, setView] = useState<PartComplianceView | null>(null);
  const [loading, setLoading] = useState(true);

  // ---- declarations --------------------------------------------------------
  const [editingRow, setEditingRow] = useState<PartComplianceDto | null>(null);
  const [declSaving, setDeclSaving] = useState(false);
  const [declError, setDeclError] = useState<string | null>(null);
  const [declForm] = Form.useForm<DeclarationFormValues>();

  // ---- declared substances -------------------------------------------------
  const [addingSubstance, setAddingSubstance] = useState(false);
  const [catalog, setCatalog] = useState<Substance[]>([]);
  const [subSaving, setSubSaving] = useState(false);
  const [subError, setSubError] = useState<string | null>(null);
  const [subForm] = Form.useForm<SubstanceFormValues>();

  // ---- roll-up -------------------------------------------------------------
  const [rollup, setRollup] = useState<ComplianceRollup | null>(null);
  const [rollupLoading, setRollupLoading] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setView(await api.getPartCompliance(part.id));
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : 'Failed to load compliance');
    } finally {
      setLoading(false);
    }
  }, [part.id, message]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const openDeclaration = (row: PartComplianceDto) => {
    setEditingRow(row);
    setDeclError(null);
    declForm.setFieldsValue({
      status: row.declared ? row.status : 'UNKNOWN',
      declaredAt: row.declaredAt ? dayjs(row.declaredAt) : null,
      expiresAt: row.expiresAt ? dayjs(row.expiresAt) : null,
      notes: row.notes ?? undefined,
    });
  };

  const submitDeclaration = async (values: DeclarationFormValues) => {
    if (!editingRow) return;
    setDeclSaving(true);
    setDeclError(null);
    try {
      // The evidence document is carried through explicitly: this form does not edit it, and
      // a PUT that omits it detaches it. A redacted ref has no id to send back, which is why
      // the modal warns about it rather than quietly dropping somebody's evidence.
      const keepEvidence =
        editingRow.evidenceDocument && !('redacted' in editingRow.evidenceDocument)
          ? editingRow.evidenceDocument.id
          : null;
      const updated = await api.putPartCompliance(part.id, editingRow.regulation, {
        status: values.status,
        declaredAt: businessDayToIso(values.declaredAt),
        expiresAt: businessDayToIso(values.expiresAt),
        evidenceDocumentId: keepEvidence,
        notes: values.notes || null,
      });
      setView(updated);
      setEditingRow(null);
      // The roll-up on screen is now about a structure that has changed underneath it.
      setRollup(null);
    } catch (err) {
      setDeclError(err instanceof ApiError ? err.message : 'Failed to save the declaration');
    } finally {
      setDeclSaving(false);
    }
  };

  const openAddSubstance = async () => {
    setAddingSubstance(true);
    setSubError(null);
    subForm.resetFields();
    try {
      setCatalog(await api.listSubstances());
    } catch (err) {
      setSubError(err instanceof ApiError ? err.message : 'Failed to load the substance list');
    }
  };

  const submitSubstance = async (values: SubstanceFormValues) => {
    setSubSaving(true);
    setSubError(null);
    try {
      const updated = await api.addPartSubstance(part.id, {
        substanceId: values.substanceId,
        ppm: values.ppm ?? null,
        exemptionCode: values.exemptionCode || null,
        notes: values.notes || null,
      });
      setView(updated);
      setAddingSubstance(false);
      setRollup(null);
    } catch (err) {
      // A repeat is a 409 naming the substance: one PartSubstance per (part, substance), so a
      // second measurement is an edit of the first, not a second presence.
      setSubError(err instanceof ApiError ? err.message : 'Failed to add the substance');
    } finally {
      setSubSaving(false);
    }
  };

  const removeSubstance = async (row: PartSubstanceDto) => {
    try {
      await api.deletePartSubstance(row.id);
      setRollup(null);
      await reload();
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : 'Failed to remove the substance');
    }
  };

  const loadRollup = async () => {
    setRollupLoading(true);
    try {
      setRollup(await api.getComplianceRollup(part.id));
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : 'Failed to run the roll-up');
    } finally {
      setRollupLoading(false);
    }
  };

  // ---- declarations table --------------------------------------------------
  const declarationColumns: ColumnsType<PartComplianceDto> = [
    {
      title: 'Regulation',
      key: 'regulation',
      width: 170,
      render: (_, row) => (
        <Space direction="vertical" size={0}>
          <Text strong>{REGULATION_LABEL[row.regulation]}</Text>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {row.regulation}
          </Text>
        </Space>
      ),
    },
    {
      title: 'Status',
      key: 'status',
      width: 170,
      render: (_, row) =>
        row.declared ? (
          <StatusTag status={row.status} />
        ) : (
          // Quieter than a stored UNKNOWN on purpose: a stored UNKNOWN is somebody saying "we
          // asked and nobody could tell us", an absent row is nobody having asked. They roll up
          // identically and they are not the same fact (rule CM1).
          <Tooltip title="Nobody has recorded an answer for this regulation. It rolls up exactly like a stored UNKNOWN — and it is a different fact: nobody has asked.">
            <Text type="secondary" italic>
              Not declared
            </Text>
          </Tooltip>
        ),
    },
    {
      title: 'Declared',
      key: 'declared',
      width: 100,
      render: (_, row) =>
        row.declared ? (
          <Text>Yes</Text>
        ) : (
          <Text type="secondary">No</Text>
        ),
    },
    {
      title: 'Evidence',
      key: 'evidence',
      width: 160,
      render: (_, row) => evidenceCell(row.evidenceDocument),
    },
    {
      title: 'Declared at',
      key: 'declaredAt',
      width: 160,
      render: (_, row) =>
        row.declaredAt ? (
          formatBusinessDay(row.declaredAt)
        ) : (
          <Tooltip title="This declaration carries no date. It is counted in the roll-up's undated-evidence count, not in its oldest-evidence date.">
            <Text type="secondary">{EM_DASH}</Text>
          </Tooltip>
        ),
    },
    {
      title: 'Expires',
      key: 'expiresAt',
      width: 210,
      render: (_, row) => {
        if (!row.expiresAt) {
          return <Text type="secondary">No expiry recorded</Text>;
        }
        if (isExpired(row.expiresAt)) {
          return (
            <Space size={4} wrap>
              <Text type="danger" strong>
                {formatBusinessDay(row.expiresAt)}
              </Text>
              <Tooltip title="This declaration has lapsed. It is reported as expired and never silently reclassified — the status column still says what was declared.">
                <Tag color="red" icon={<WarningOutlined />}>
                  Expired
                </Tag>
              </Tooltip>
            </Space>
          );
        }
        return <Text>{formatBusinessDay(row.expiresAt)}</Text>;
      },
    },
    {
      title: 'By',
      key: 'declaredBy',
      width: 150,
      render: (_, row) => row.declaredBy?.name ?? <Text type="secondary">{EM_DASH}</Text>,
    },
    ...(editable
      ? [
          {
            title: '',
            key: 'actions',
            width: 90,
            render: (_: unknown, row: PartComplianceDto) => (
              <Button size="small" type="text" onClick={() => openDeclaration(row)}>
                {row.declared ? 'Edit' : 'Declare'}
              </Button>
            ),
          } satisfies ColumnsType<PartComplianceDto>[number],
        ]
      : []),
  ];

  // ---- declared substances table -------------------------------------------
  const substanceColumns: ColumnsType<PartSubstanceDto> = [
    {
      title: 'Substance',
      key: 'name',
      render: (_, row) => <Text strong>{row.substance.name}</Text>,
    },
    {
      title: 'CAS number',
      key: 'cas',
      width: 140,
      render: (_, row) =>
        row.substance.casNumber ?? (
          <Tooltip title="No CAS number exists for this entry — a substance GROUP has no single CAS number, and inventing one is the error a shared reference list exists to stop.">
            <Text type="secondary">{EM_DASH}</Text>
          </Tooltip>
        ),
    },
    {
      title: 'Regulation',
      key: 'regulation',
      width: 160,
      render: (_, row) => <Tag>{REGULATION_LABEL[row.substance.regulation]}</Tag>,
    },
    {
      title: 'Measured (ppm)',
      key: 'ppm',
      width: 140,
      align: 'right',
      render: (_, row) =>
        row.ppm === null ? (
          <Tooltip title={PPM_NULL_TOOLTIP}>
            <Text type="secondary">{EM_DASH}</Text>
          </Tooltip>
        ) : (
          row.ppm
        ),
    },
    {
      title: 'Threshold (ppm)',
      key: 'threshold',
      width: 150,
      align: 'right',
      render: (_, row) =>
        row.substance.thresholdPpm === null ? (
          <Tooltip title={THRESHOLD_NULL_TOOLTIP}>
            <Text type="secondary">{EM_DASH}</Text>
          </Tooltip>
        ) : (
          row.substance.thresholdPpm
        ),
    },
    {
      title: 'Exemption',
      key: 'exemption',
      width: 140,
      render: (_, row) => row.exemptionCode ?? <Text type="secondary">{EM_DASH}</Text>,
    },
    {
      title: 'Declared',
      key: 'declaredAt',
      width: 190,
      render: (_, row) => (
        <Space direction="vertical" size={0}>
          <Text>{formatBusinessDay(row.declaredAt)}</Text>
          {row.declaredBy && (
            <Text type="secondary" style={{ fontSize: 12 }}>
              {row.declaredBy.name}
            </Text>
          )}
        </Space>
      ),
    },
    ...(editable
      ? [
          {
            title: '',
            key: 'actions',
            width: 90,
            render: (_: unknown, row: PartSubstanceDto) => (
              <Popconfirm
                title="Remove this declaration?"
                description="The substance stays in the reference list; only this part's declaration goes."
                onConfirm={() => void removeSubstance(row)}
              >
                <Button size="small" danger type="text">
                  Remove
                </Button>
              </Popconfirm>
            ),
          } satisfies ColumnsType<PartSubstanceDto>[number],
        ]
      : []),
  ];

  const expiredColumns: ColumnsType<ExpiredDeclaration> = [
    {
      title: 'Part',
      key: 'part',
      width: 180,
      render: (_, row) => partCell(row.part),
    },
    {
      title: 'Declared',
      key: 'status',
      width: 170,
      // An expired EXEMPT and an expired COMPLIANT are different problems: the declared status
      // is reported as it stands, never flipped to NON_COMPLIANT (rule CM3).
      render: (_, row) => <StatusTag status={row.status} />,
    },
    {
      title: 'Expired',
      key: 'expiresAt',
      render: (_, row) => <Text type="danger">{formatBusinessDay(row.expiresAt)}</Text>,
    },
  ];

  const existingEvidenceRedacted =
    editingRow?.evidenceDocument != null && 'redacted' in editingRow.evidenceDocument;

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {/* ---------------- a) declarations ---------------- */}
      <Card
        size="small"
        title={
          <>
            Declarations
            {/*
              This was a three-line Paragraph under the title, re-explaining on every visit what
              a declaration answers for. The card's own `extra` already states the only fact a
              reader needs to see ("one row per regulation, declared or not"); the rest is
              reasoning, which now sits one hover away instead of pushing the table down.
            */}
            <Hint align="middle" title="What a declaration here answers for">
              What has been recorded about this part itself. A declaration here answers for what
              is inside this part — but when you ask for the roll-up below, this part&rsquo;s own
              declaration is the claim under test, not evidence for it.
            </Hint>
          </>
        }
        extra={
          <Text type="secondary" style={{ fontSize: 12 }}>
            One row per regulation, declared or not
          </Text>
        }
      >
        <Table<PartComplianceDto>
          size="small"
          rowKey="regulation"
          loading={loading}
          columns={declarationColumns}
          dataSource={view?.compliances ?? []}
          pagination={false}
          onRow={(row) => ({
            // The expiry is flagged in the cell and the whole row is tinted, so a lapsed
            // declaration cannot be read past in a table of six.
            style: isExpired(row.expiresAt)
              ? { background: 'rgba(255, 77, 79, 0.08)' }
              : undefined,
          })}
        />
      </Card>

      {/* ---------------- b) declared substances ---------------- */}
      <Card
        size="small"
        title={
          <>
            Declared substances
            {/*
              Was a standing Paragraph above the table saying what the table holds and that an
              empty one is not proof of absence. The table's own empty text already states the
              fact in one line ("No substances declared on this part."), so only the caveat
              needed a home — and a caveat read once does not need re-reading every visit.
            */}
            <Hint align="middle" title="An empty table is not a clean result">
              Substances declared present in this part, from the shared reference list. An empty
              table means nothing has been declared — it does not mean nothing is present.
            </Hint>
          </>
        }
        extra={
          editable && (
            <Button size="small" icon={<PlusOutlined />} onClick={() => void openAddSubstance()}>
              Declare a substance
            </Button>
          )
        }
      >
        <Table<PartSubstanceDto>
          size="small"
          rowKey="id"
          loading={loading}
          columns={substanceColumns}
          dataSource={view?.substances ?? []}
          pagination={false}
          locale={{ emptyText: 'No substances declared on this part.' }}
        />
      </Card>

      {/* ---------------- c) roll-up ---------------- */}
      <Card
        size="small"
        title={
          <>
            Assembly roll-up
            {/*
              Was a full-width warning Alert — two paragraphs, ~100 words of combination rules —
              rendered above this card's contents on every visit whether or not a roll-up had
              been run. The rules it states are not a state of this part: the state is the
              per-regulation verdict below, and UNKNOWN is rendered as the word UNKNOWN on a
              grey tag (rule CM1), so a reader can never mistake it for a pass without reading
              this box. The verdict stays visible; the rules behind it are one hover away.
            */}
            <Hint align="middle" title="UNKNOWN is not a pass">
              This assembly reads COMPLIANT only if <em>every</em> contributor is COMPLIANT or
              EXEMPT. A single UNKNOWN makes the whole thing UNKNOWN — not compliant, and not
              non-compliant. UNKNOWN means &ldquo;nobody has told us&rdquo;, and an assembly
              nobody has said anything about is not compliant by default. NON_COMPLIANT outranks
              UNKNOWN, because a known failure is more actionable than an absence. A contributor
              you cannot read is always UNKNOWN and is never covered by an ancestor&rsquo;s
              declaration. This part&rsquo;s own declaration does not cover the structure beneath
              it: it is the claim being tested.
            </Hint>
          </>
        }
        extra={
          <Button
            type="primary"
            size="small"
            loading={rollupLoading}
            onClick={() => void loadRollup()}
          >
            {rollup ? 'Re-run the roll-up' : 'Run the roll-up'}
          </Button>
        }
      >
        {!rollup && !rollupLoading && (
          <Paragraph type="secondary" style={{ marginBottom: 0 }}>
            Run the roll-up to walk the released structure beneath this part and report, per
            regulation, what the assembly as built can actually be claimed to be.
          </Paragraph>
        )}

        {rollup && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            {rollup.truncated && (
              <Alert
                type="error"
                showIcon
                message="The walk stopped early — this roll-up is NOT a complete account of the assembly."
                description="Everything below is what was reached before the walk stopped. Parts that were never visited are not in any count or list on this screen. Do not read this as a clean result."
              />
            )}

            {/*
             * Rule 2 / CM3: `notes` is the server stating what its answer could NOT do
             * completely — restricted subtrees, cycles, expired declarations, and a conformity
             * claim on this part that the structure beneath it does not support. Suppressing
             * these turns an incomplete answer into one that reads as complete.
             */}
            {rollup.notes.length > 0 && (
              <Alert
                type="warning"
                showIcon
                message="What this roll-up could not do completely"
                description={
                  <ul style={{ margin: 0, paddingLeft: 20 }}>
                    {rollup.notes.map((note, index) => (
                      <li key={index}>{note}</li>
                    ))}
                  </ul>
                }
              />
            )}

            <Space size={16} wrap>
              <Text>
                Structure walked from revision:{' '}
                {rollup.revision ? (
                  <Text strong>
                    {rollup.revision.revision} ({rollup.revision.lifecycle})
                  </Text>
                ) : (
                  <Text type="secondary">this part has no revisions</Text>
                )}
              </Text>
              <Text>
                Parts examined: <Text strong>{rollup.partsExamined}</Text>
              </Text>
              <Tooltip title="Parts in this structure you do not have access to. Each one is a contributor, each one is UNKNOWN, and none of them was descended into.">
                <Text>
                  Restricted parts:{' '}
                  <Text strong type={rollup.redactedCount > 0 ? 'warning' : undefined}>
                    {rollup.redactedCount}
                  </Text>
                </Text>
              </Tooltip>
            </Space>

            {rollup.regulations.map((reg) => (
              <RegulationCard key={reg.regulation} reg={reg} expiredColumns={expiredColumns} />
            ))}
          </Space>
        )}
      </Card>

      {/* ---------------- declaration modal ---------------- */}
      <Modal
        title={
          editingRow
            ? `${editingRow.declared ? 'Edit' : 'Record'} the ${
                REGULATION_LABEL[editingRow.regulation]
              } declaration`
            : ''
        }
        open={editingRow !== null}
        onCancel={() => setEditingRow(null)}
        onOk={() => declForm.submit()}
        confirmLoading={declSaving}
        destroyOnClose
      >
        {declError && (
          <Alert type="error" showIcon style={{ marginBottom: 12 }} message={declError} />
        )}
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="A past expiry date is accepted on purpose."
          description="Recording a declaration that has already lapsed is recording the truth. It is reported as expired in the roll-up and never silently reclassified. Refusing it would only push the real state out of here and into somebody's spreadsheet."
        />
        {existingEvidenceRedacted && (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 12 }}
            message="This declaration has an evidence document you cannot read."
            description="This form cannot carry it through, so saving here will detach it. Ask somebody with access to the document to make this edit instead."
          />
        )}
        <Form form={declForm} layout="vertical" onFinish={(values) => void submitDeclaration(values)}>
          <Form.Item
            name="status"
            label="Status"
            rules={[{ required: true, message: 'Pick a status' }]}
            extra="UNKNOWN is a real answer — it records that somebody asked and nobody could tell us. It is not the same as leaving this regulation undeclared, and it rolls up the same way."
          >
            <Select options={STATUS_OPTIONS} placeholder="What does this part conform to?" />
          </Form.Item>
          <Space size={12} style={{ display: 'flex' }} align="start">
            <Form.Item name="declaredAt" label="Declared at" style={{ flex: 1 }}>
              <DatePicker allowClear style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item
              name="expiresAt"
              label="Expires at"
              style={{ flex: 1 }}
              tooltip="A date in the past is accepted and reported as expired."
            >
              <DatePicker allowClear style={{ width: '100%' }} />
            </Form.Item>
          </Space>
          <Form.Item name="notes" label="Notes">
            <Input.TextArea rows={3} maxLength={1000} placeholder="Who told us, and what did they send?" />
          </Form.Item>
        </Form>
      </Modal>

      {/* ---------------- add-substance modal ---------------- */}
      <Modal
        title="Declare a substance present in this part"
        open={addingSubstance}
        onCancel={() => setAddingSubstance(false)}
        onOk={() => subForm.submit()}
        confirmLoading={subSaving}
        okText="Declare"
        destroyOnClose
      >
        {subError && (
          <Alert type="error" showIcon style={{ marginBottom: 12 }} message={subError} />
        )}
        <Form form={subForm} layout="vertical" onFinish={(values) => void submitSubstance(values)}>
          <Form.Item
            name="substanceId"
            label="Substance"
            rules={[{ required: true, message: 'Pick a substance' }]}
            extra="From the shared reference list. One declaration per substance on this part — a second measurement is an edit of the first, not a second presence."
          >
            <Select
              showSearch
              optionFilterProp="label"
              placeholder="Search the reference list"
              options={catalog.map((substance) => ({
                value: substance.id,
                label: `${substance.name} — ${REGULATION_LABEL[substance.regulation]}`,
              }))}
            />
          </Form.Item>
          <Form.Item
            name="ppm"
            label="Measured concentration (ppm)"
            extra="Leave empty when no figure was given. Empty is not zero."
          >
            <InputNumber min={0} step={1} style={{ width: '100%' }} placeholder="optional" />
          </Form.Item>
          <Form.Item name="exemptionCode" label="Exemption code">
            <Input maxLength={64} placeholder='optional, e.g. "6(c)"' />
          </Form.Item>
          <Form.Item name="notes" label="Notes">
            <Input.TextArea rows={2} maxLength={1000} />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}

/**
 * One regulation's rolled-up answer.
 *
 * `counts.redacted` is shown next to `counts.unknown` because it is a SUBSET of it: without the
 * number, an `unknownParts` list shorter than the UNKNOWN count reads as a bug, or worse as
 * good news. `oldestEvidenceAt` is never shown without `undatedEvidenceCount` beside it,
 * because on its own it reads as "the oldest evidence here" when it is only the oldest DATED
 * evidence.
 */
function RegulationCard(props: {
  reg: RegulationRollup;
  expiredColumns: ColumnsType<ExpiredDeclaration>;
}): JSX.Element {
  const { reg, expiredColumns } = props;
  return (
    <Card
      size="small"
      type="inner"
      title={
        <Space>
          <Text strong>{REGULATION_LABEL[reg.regulation]}</Text>
          <StatusTag status={reg.status} />
          {reg.status === 'UNKNOWN' && (
            <Text type="secondary">not a pass — somebody has not told us</Text>
          )}
        </Space>
      }
    >
      <Space direction="vertical" size={10} style={{ width: '100%' }}>
        <Space size={[16, 8]} wrap>
          <Text>
            Compliant: <Text strong>{reg.counts.compliant}</Text>
          </Text>
          <Text>
            Non-compliant:{' '}
            <Text strong type={reg.counts.nonCompliant > 0 ? 'danger' : undefined}>
              {reg.counts.nonCompliant}
            </Text>
          </Text>
          <Text>
            Exempt: <Text strong>{reg.counts.exempt}</Text>
          </Text>
          <Text>
            Unknown: <Text strong>{reg.counts.unknown}</Text>
          </Text>
          <Tooltip title="A subset of the UNKNOWN count: contributors you may not read. They are counted and not named, which is why the UNKNOWN list below can be shorter than the UNKNOWN count.">
            <Text>
              of which restricted:{' '}
              <Text strong type={reg.counts.redacted > 0 ? 'warning' : undefined}>
                {reg.counts.redacted}
              </Text>
            </Text>
          </Tooltip>
        </Space>

        <div>
          <Text strong>Non-compliant contributors</Text>
          <div style={{ marginTop: 4 }}>
            {reg.nonCompliantParts.length === 0 ? (
              <Text type="secondary">None reported.</Text>
            ) : (
              <Space size={[8, 8]} wrap>
                {reg.nonCompliantParts.map((ref, index) => (
                  <span key={ref.id ?? `nc-${index}`}>{partCell(ref)}</span>
                ))}
              </Space>
            )}
          </div>
        </div>

        <div>
          <Text strong>UNKNOWN contributors</Text>
          <div style={{ marginTop: 4 }}>
            {reg.unknownParts.length === 0 && reg.counts.redacted === 0 ? (
              <Text type="secondary">None reported.</Text>
            ) : (
              <Space size={[8, 8]} wrap>
                {reg.unknownParts.map((ref, index) => (
                  <span key={ref.id ?? `uk-${index}`}>{partCell(ref)}</span>
                ))}
              </Space>
            )}
          </div>
          {reg.counts.redacted > 0 && (
            <Text type="secondary" style={{ fontSize: 12 }}>
              Restricted contributors are counted above and cannot be named here.
            </Text>
          )}
        </div>

        <div>
          <Text strong>Expired declarations</Text>
          <div style={{ marginTop: 4 }}>
            {reg.expired.length === 0 ? (
              <Text type="secondary">None reported.</Text>
            ) : (
              <Table<ExpiredDeclaration>
                size="small"
                rowKey={(row, index) => `${row.part.id}-${row.expiresAt}-${index ?? 0}`}
                columns={expiredColumns}
                dataSource={reg.expired}
                pagination={false}
              />
            )}
          </div>
        </div>

        <Space size={16} wrap>
          <Text>
            Oldest dated evidence:{' '}
            {reg.oldestEvidenceAt ? (
              <Text strong>{formatBusinessDay(reg.oldestEvidenceAt)}</Text>
            ) : (
              <Text type="secondary">no dated evidence</Text>
            )}
          </Text>
          <Tooltip title="Contributors whose declaration carries no date at all. The oldest-evidence date above describes only the DATED declarations, so these two belong together.">
            <Text>
              Undated declarations:{' '}
              <Text strong type={reg.undatedEvidenceCount > 0 ? 'warning' : undefined}>
                {reg.undatedEvidenceCount}
              </Text>
            </Text>
          </Tooltip>
        </Space>
      </Space>
    </Card>
  );
}
