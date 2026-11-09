import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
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
import { PlusOutlined } from '@ant-design/icons';
import * as api from '../api/client';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import type { Regulation, SeedResult, Substance } from '../api/types';

const { Text, Paragraph } = Typography;

const EM_DASH = '—';

const REGULATION_OPTIONS: { value: Regulation; label: string }[] = [
  { value: 'ROHS', label: 'RoHS' },
  { value: 'REACH_SVHC', label: 'REACH SVHC' },
  { value: 'PFAS', label: 'PFAS' },
  { value: 'PROP65', label: 'Prop 65' },
  { value: 'CONFLICT_MINERALS', label: 'Conflict minerals' },
  { value: 'TSCA', label: 'TSCA' },
];

const REGULATION_LABEL: Record<Regulation, string> = {
  ROHS: 'RoHS',
  REACH_SVHC: 'REACH SVHC',
  PFAS: 'PFAS',
  PROP65: 'Prop 65',
  CONFLICT_MINERALS: 'Conflict minerals',
  TSCA: 'TSCA',
};

const CAS_NULL_TOOLTIP =
  'No CAS number, on purpose. A substance GROUP (for example "PFAS" or "short-chain chlorinated ' +
  'paraffins") covers many compounds and has no single CAS number. Inventing one is the error a ' +
  'shared reference list exists to stop.';

const THRESHOLD_NULL_TOOLTIP =
  'No threshold is recorded: the regulation states no single ppm figure, or we do not hold one. ' +
  'A null threshold is NOT zero — zero would be a stricter claim than the regulation makes.';

interface SubstanceFormValues {
  name: string;
  regulation: Regulation;
  casNumber?: string;
  thresholdPpm?: number | null;
  notes?: string;
}

/**
 * The shared reference list behind every substance declaration (rules CM4, CM5).
 *
 * It is reference data, not a reproduction of any regulation: RoHS Annex II is complete because
 * it is ten entries fixed in law, while the REACH SVHC candidate list is revised twice a year
 * and what is installed here is a labelled starting point. The seed response says so in words,
 * and this page renders those words — a snapshot shown as complete is exactly the failure this
 * module exists to prevent.
 */
export default function Substances() {
  const { message } = AntdApp.useApp();
  const { user } = useAuth();
  const canEdit = user?.role !== 'VIEWER';
  const isAdmin = user?.role === 'ADMIN';

  const [items, setItems] = useState<Substance[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Regulation | undefined>(undefined);

  const [editing, setEditing] = useState<Substance | 'new' | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<SubstanceFormValues>();

  const [seeding, setSeeding] = useState(false);
  const [seedResult, setSeedResult] = useState<SeedResult | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      // A cleared filter means every regulation: no argument, not an empty one.
      setItems(await api.listSubstances(filter));
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : 'Failed to load the substance list');
    } finally {
      setLoading(false);
    }
  }, [filter, message]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const openModal = (target: Substance | 'new') => {
    setEditing(target);
    setModalError(null);
    if (target === 'new') {
      form.resetFields();
      form.setFieldsValue({ regulation: filter ?? 'ROHS' });
    } else {
      form.setFieldsValue({
        name: target.name,
        regulation: target.regulation,
        casNumber: target.casNumber ?? undefined,
        thresholdPpm: target.thresholdPpm ?? undefined,
        notes: target.notes ?? undefined,
      });
    }
  };

  const submit = async (values: SubstanceFormValues) => {
    setSaving(true);
    setModalError(null);
    const input = {
      name: values.name,
      casNumber: values.casNumber || null,
      // Empty is null, never 0: the two are different claims about the regulation.
      thresholdPpm: values.thresholdPpm ?? null,
      notes: values.notes || null,
    };
    try {
      if (editing === 'new') {
        await api.createSubstance({ ...input, regulation: values.regulation });
      } else if (editing) {
        // The regulation is echoed back unchanged — the field is disabled, and the server
        // refuses a different one (rule CM5).
        await api.updateSubstance(editing.id, { ...input, regulation: editing.regulation });
      }
      setEditing(null);
      await reload();
    } catch (err) {
      // 409s here are the product speaking: a duplicate name within one regulation, or a
      // regulation that differs from the stored one. Show the server's sentence as written.
      setModalError(err instanceof ApiError ? err.message : 'Failed to save the substance');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (substance: Substance) => {
    try {
      await api.deleteSubstance(substance.id);
      message.success(`${substance.name} deleted`);
      await reload();
    } catch (err) {
      // 409 while any part declares it, naming the count. Verbatim: "it is in use" with no
      // number is not actionable, and the number is in the server's sentence.
      message.error(err instanceof ApiError ? err.message : 'Failed to delete the substance');
    }
  };

  const seed = async () => {
    setSeeding(true);
    try {
      const result = await api.seedDefaultSubstances();
      setSeedResult(result);
      await reload();
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : 'Failed to install the standard list');
    } finally {
      setSeeding(false);
    }
  };

  const columns: ColumnsType<Substance> = [
    {
      title: 'Name',
      dataIndex: 'name',
      render: (name: string, substance) =>
        canEdit ? (
          <Button type="link" style={{ padding: 0 }} onClick={() => openModal(substance)}>
            {name}
          </Button>
        ) : (
          <Text strong>{name}</Text>
        ),
    },
    {
      title: 'CAS number',
      dataIndex: 'casNumber',
      width: 150,
      render: (cas: string | null) =>
        cas ?? (
          <Tooltip title={CAS_NULL_TOOLTIP}>
            <Text type="secondary">{EM_DASH}</Text>
          </Tooltip>
        ),
    },
    {
      title: 'Regulation',
      dataIndex: 'regulation',
      width: 170,
      render: (regulation: Regulation) => <Tag>{REGULATION_LABEL[regulation]}</Tag>,
    },
    {
      title: 'Threshold (ppm)',
      dataIndex: 'thresholdPpm',
      width: 150,
      align: 'right',
      render: (threshold: number | null) =>
        threshold === null ? (
          <Tooltip title={THRESHOLD_NULL_TOOLTIP}>
            <Text type="secondary">{EM_DASH}</Text>
          </Tooltip>
        ) : (
          threshold
        ),
    },
    {
      title: 'Declared on',
      dataIndex: 'partCount',
      width: 140,
      render: (count: number) =>
        count > 0 ? (
          <Tooltip title="Deleting this entry is refused while parts declare it — the declarations would cascade away with it.">
            <Tag color="blue">
              {count} part{count === 1 ? '' : 's'}
            </Tag>
          </Tooltip>
        ) : (
          <Text type="secondary">no parts</Text>
        ),
    },
    {
      title: 'Notes',
      dataIndex: 'notes',
      render: (notes: string | null) => notes ?? <Text type="secondary">{EM_DASH}</Text>,
    },
    ...(canEdit
      ? [
          {
            title: '',
            key: 'actions',
            width: 90,
            render: (_: unknown, substance: Substance) => (
              <Popconfirm
                title={
                  substance.partCount > 0
                    ? `${substance.name} is declared on ${substance.partCount} part(s) — the server will refuse, and that is deliberate.`
                    : 'Delete this substance?'
                }
                onConfirm={() => void remove(substance)}
              >
                <Button size="small" danger type="text">
                  Delete
                </Button>
              </Popconfirm>
            ),
          } satisfies ColumnsType<Substance>[number],
        ]
      : []),
  ];

  return (
    <div>
      <Typography.Title level={3} style={{ marginTop: 0 }}>
        Substances
      </Typography.Title>
      <Paragraph type="secondary">
        The shared reference list that substance declarations point at. It exists so that two
        people recording &ldquo;lead&rdquo; on two parts record the same substance, with the same
        CAS number, under the same regulation — declarations that disagree on the entry they name
        cannot be compared. Declare a substance against a part on{' '}
        <Text code>Part → Compliance</Text>.
      </Paragraph>

      {seedResult && (
        <Alert
          type="info"
          showIcon
          closable
          style={{ marginBottom: 16 }}
          onClose={() => setSeedResult(null)}
          message={`Standard list installed: ${seedResult.created} created, ${seedResult.skipped} already present.`}
          description={
            <div>
              <Paragraph style={{ marginBottom: seedResult.notes.length > 0 ? 8 : 0 }}>
                The call is idempotent, so a second run reports{' '}
                <Text code>created: 0</Text> rather than pretending.
              </Paragraph>
              {/*
               * Rule CM4: these strings are what the list IS and IS NOT. They are the
               * difference between a labelled starting point and a false claim of
               * completeness, so they are rendered in full and never summarised away.
               */}
              {seedResult.notes.length > 0 && (
                <ul style={{ margin: 0, paddingLeft: 20 }}>
                  {seedResult.notes.map((note, index) => (
                    <li key={index}>{note}</li>
                  ))}
                </ul>
              )}
            </div>
          }
        />
      )}

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
          marginBottom: 16,
        }}
      >
        <Select
          allowClear
          placeholder="All regulations"
          style={{ width: 220 }}
          options={REGULATION_OPTIONS}
          value={filter}
          onChange={(value) => setFilter(value)}
        />
        <Space wrap>
          {isAdmin && (
            <Button
              loading={seeding}
              onClick={() => void seed()}
              title="Installs the canonical starting list. Idempotent — entries already present are skipped."
            >
              Install the standard list
            </Button>
          )}
          {canEdit && (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => openModal('new')}>
              New substance
            </Button>
          )}
        </Space>
      </div>

      <Table<Substance>
        size="small"
        rowKey="id"
        loading={loading}
        columns={columns}
        dataSource={items}
        pagination={false}
        locale={{
          emptyText: filter
            ? `No substances recorded for ${REGULATION_LABEL[filter]}.`
            : 'No substances recorded yet.',
        }}
      />

      <Modal
        title={editing === 'new' ? 'New substance' : `Edit ${editing?.name ?? ''}`}
        open={editing !== null}
        onCancel={() => setEditing(null)}
        onOk={() => form.submit()}
        confirmLoading={saving}
        destroyOnClose
      >
        {modalError && (
          <Alert type="error" showIcon style={{ marginBottom: 12 }} message={modalError} />
        )}
        <Form form={form} layout="vertical" onFinish={(values) => void submit(values)}>
          <Form.Item
            name="name"
            label="Name"
            rules={[{ required: true, message: 'Name the substance' }]}
            extra="Unique within its regulation."
          >
            <Input maxLength={200} placeholder="Lead" />
          </Form.Item>
          <Form.Item
            name="regulation"
            label="Regulation"
            rules={[{ required: true, message: 'Pick a regulation' }]}
            extra={
              editing !== 'new'
                ? 'Fixed once the entry exists. Re-pointing a substance would move every declaration already made against it, retroactively and silently, so the server refuses it.'
                : undefined
            }
          >
            <Select options={REGULATION_OPTIONS} disabled={editing !== 'new'} />
          </Form.Item>
          <Form.Item
            name="casNumber"
            label="CAS number"
            extra="Leave empty where none exists — a substance GROUP has no single CAS number, and inventing one is worse than leaving it blank."
          >
            <Input maxLength={32} placeholder="optional, e.g. 7439-92-1" />
          </Form.Item>
          <Form.Item
            name="thresholdPpm"
            label="Threshold (ppm)"
            extra="Only where the regulation states a single ppm figure. Leave empty otherwise: empty is NOT zero, and zero would be a stricter claim than the regulation makes."
          >
            <InputNumber min={0} step={1} style={{ width: '100%' }} placeholder="optional" />
          </Form.Item>
          <Form.Item name="notes" label="Notes">
            <Input.TextArea rows={3} maxLength={1000} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
