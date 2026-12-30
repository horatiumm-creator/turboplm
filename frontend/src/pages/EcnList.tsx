import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Alert,
  App as AntdApp,
  Button,
  DatePicker,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, BulbOutlined } from '@ant-design/icons';
import type { Dayjs } from 'dayjs';
import * as api from '../api/client';
import { useAuth } from '../auth/AuthContext';
import AiProvenance from '../components/AiProvenance';
import { ApiError } from '../api/client';
import type { AiCapabilities, AiPaidBy, EcnPriority, EcnStatus, EcnSummary } from '../api/types';
import {
  ECN_PRIORITY_OPTIONS,
  ECN_STATUS_OPTIONS,
  EcnPriorityTag,
  EcnStatusTag,
  businessDayToIso,
  formatBusinessDay,
  formatDate,
} from '../components/meta';

interface NewEcnValues {
  title: string;
  priority: EcnPriority;
  reason?: string;
  description?: string;
  effectivityDate?: Dayjs | null;
}

export default function EcnList() {
  const { message } = AntdApp.useApp();
  const { user } = useAuth();
  const canEdit = user?.role !== 'VIEWER';
  const navigate = useNavigate();

  const [items, setItems] = useState<EcnSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<EcnStatus | undefined>(undefined);

  const [aiCaps, setAiCaps] = useState<AiCapabilities | null>(null);
  const [aiDescription, setAiDescription] = useState('');
  const [aiNotes, setAiNotes] = useState<string[]>([]);
  /* What wrote the draft and whose account paid for it — shown once a draft comes back. */
  const [aiDrafted, setAiDrafted] = useState<{ model: string; paidBy: AiPaidBy } | null>(null);
  const [drafting, setDrafting] = useState(false);

  useEffect(() => {
    // Absent key is the normal case; a failure hides the field rather than raising an error.
    void api
      .getAiCapabilities()
      .then(setAiCaps)
      .catch(() => setAiCaps(null));
  }, []);

  /*
   * Fills the form; saves nothing. Whatever the model could not resolve — and any part number
   * it named that does not exist — is shown rather than quietly dropped, because the thing a
   * reader must not do is accept a drafted change order without reading it.
   */
  const draft = async () => {
    setDrafting(true);
    setAiNotes([]);
    setAiDrafted(null);
    try {
      const result = await api.aiDraftChangeOrder(aiDescription.trim());
      form.setFieldsValue({
        title: result.draft.title,
        description: result.draft.description,
        priority: result.draft.priority,
      });
      const notes = [...result.draft.uncertain];
      if (result.draft.partNumbers.length > 0) {
        notes.push(
          `Suggested affected parts: ${result.draft.partNumbers.join(', ')} — add them on the ` +
            'change order after creating it.'
        );
      }
      if (result.discardedPartNumbers.length > 0) {
        notes.push(
          /*
           * NOT "do not exist". The backend discards anything outside the candidate set it
           * retrieved, and that set is filtered by the caller's access and matched on words
           * from the description — so a discard is also what happens to a part that exists
           * but is restricted from this person, or exists but was not named closely enough
           * to be retrieved. Telling somebody a part of their own is not in their PLM, when
           * it is merely hidden from them, would be the product lying about their data.
           */
          `It also named ${result.discardedPartNumbers.join(', ')}, which did not match any ` +
            'part you can see. Ignored — check the number if you expected it.'
        );
      }
      if (result.candidatesConsidered === 0) {
        notes.push('No parts in your data matched the description, so none were suggested.');
      }
      setAiNotes(notes);
      setAiDrafted({ model: result.model, paidBy: result.paidBy });
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : 'Something went wrong');
    } finally {
      setDrafting(false);
    }
  };

  const [modalOpen, setModalOpen] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [form] = Form.useForm<NewEcnValues>();

  const requestRef = useRef(0);
  const load = useCallback(async () => {
    const requestId = ++requestRef.current;
    setLoading(true);
    try {
      const res = await api.listEcns({
        search: search || undefined,
        status,
        page,
        pageSize,
      });
      // Drop stale responses: an older request must not overwrite a newer one.
      if (requestRef.current !== requestId) return;
      setItems(res.items);
      setTotal(res.total);
    } catch (err) {
      if (requestRef.current === requestId) {
        message.error(err instanceof ApiError ? err.message : 'Something went wrong');
      }
    } finally {
      if (requestRef.current === requestId) setLoading(false);
    }
  }, [search, status, page, pageSize, message]);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setModalError(null);
    form.resetFields();
    form.setFieldsValue({ priority: 'MEDIUM' });
    setModalOpen(true);
  };

  const handleCreate = async () => {
    let values: NewEcnValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    setSubmitting(true);
    setModalError(null);
    try {
      const created = await api.createEcn({
        title: values.title.trim(),
        priority: values.priority,
        reason: values.reason?.trim() || undefined,
        description: values.description?.trim() || undefined,
        effectivityDate: businessDayToIso(values.effectivityDate) ?? undefined,
      });
      message.success(`${created.ecnNumber} created`);
      setModalOpen(false);
      navigate(`/ecns/${created.id}`);
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : 'Something went wrong');
    } finally {
      setSubmitting(false);
    }
  };

  const columns: ColumnsType<EcnSummary> = [
    {
      title: 'ECN #',
      key: 'ecnNumber',
      width: 130,
      render: (_, ecn) => <Link to={`/ecns/${ecn.id}`}>{ecn.ecnNumber}</Link>,
    },
    { title: 'Title', dataIndex: 'title', key: 'title', ellipsis: true },
    {
      title: 'Priority',
      key: 'priority',
      width: 110,
      render: (_, ecn) => <EcnPriorityTag priority={ecn.priority} />,
    },
    {
      title: 'Status',
      key: 'status',
      width: 120,
      render: (_, ecn) => <EcnStatusTag status={ecn.status} />,
    },
    {
      title: 'Affected parts',
      dataIndex: 'itemCount',
      key: 'itemCount',
      width: 120,
      align: 'right',
    },
    {
      title: 'Effectivity',
      key: 'effectivity',
      width: 150,
      render: (_, ecn) => formatBusinessDay(ecn.effectivityDate),
    },
    {
      title: 'Created by',
      key: 'createdBy',
      width: 140,
      render: (_, ecn) => ecn.createdBy.name,
    },
    {
      title: 'Created',
      key: 'createdAt',
      width: 150,
      render: (_, ecn) => formatDate(ecn.createdAt),
    },
  ];

  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 16,
        }}
      >
        <Typography.Title level={3} style={{ margin: 0 }}>
          Engineering Changes
        </Typography.Title>
        {canEdit && (
          <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
            New ECN
          </Button>
        )}
      </div>

      <Space style={{ marginBottom: 16 }} wrap>
        <Input.Search
          placeholder="Search number or title"
          allowClear
          style={{ width: 280 }}
          onSearch={(value) => {
            setSearch(value.trim());
            setPage(1);
          }}
        />
        <Select
          placeholder="Status"
          allowClear
          style={{ width: 160 }}
          options={ECN_STATUS_OPTIONS}
          value={status}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
        />
      </Space>

      <Table<EcnSummary>
        size="middle"
        rowKey="id"
        columns={columns}
        dataSource={items}
        loading={loading}
        pagination={{
          current: page,
          pageSize,
          total,
          showSizeChanger: true,
          showTotal: (t) => `${t} changes`,
          onChange: (nextPage, nextSize) => {
            setPage(nextSize !== pageSize ? 1 : nextPage);
            setPageSize(nextSize);
          },
        }}
      />

      <Modal
        title="New engineering change"
        open={modalOpen}
        onOk={() => void handleCreate()}
        okText="Create"
        confirmLoading={submitting}
        onCancel={() => setModalOpen(false)}
        forceRender
      >
        {modalError && (
          <Alert type="error" showIcon message={modalError} style={{ marginBottom: 16 }} />
        )}

        {/*
          Describe it in a sentence and let the model fill the form in, for the engineer to
          edit. Hidden entirely when the deployment has no API key. Nothing is saved by this —
          it writes into the fields below and the Create button still does the creating.
        */}
        {aiCaps?.features.draftChangeOrder && (
          <div style={{ marginBottom: 16 }}>
            <Space.Compact style={{ width: '100%' }}>
              <Input
                placeholder="Describe the change in a sentence, e.g. “thicken BRK-5501, it cracks under load”"
                value={aiDescription}
                onChange={(e) => setAiDescription(e.target.value)}
                onPressEnter={() => void draft()}
              />
              <Button
                icon={<BulbOutlined />}
                loading={drafting}
                onClick={() => void draft()}
                disabled={aiDescription.trim().length < 10}
              >
                Draft
              </Button>
            </Space.Compact>
            {aiDrafted && (
              <div style={{ marginTop: 8 }}>
                <AiProvenance model={aiDrafted.model} paidBy={aiDrafted.paidBy} />
              </div>
            )}
            {aiNotes.length > 0 && (
              <Alert
                type="warning"
                showIcon
                style={{ marginTop: 8 }}
                message="Check these before creating"
                description={
                  <ul style={{ margin: 0, paddingLeft: 18 }}>
                    {aiNotes.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                }
              />
            )}
          </div>
        )}

        <Form form={form} layout="vertical">
          <Form.Item
            name="title"
            label="Title"
            rules={[
              { required: true, message: 'Title is required' },
              { max: 200, message: 'At most 200 characters' },
            ]}
          >
            <Input placeholder="What is changing?" />
          </Form.Item>
          <Space size={16} style={{ display: 'flex' }} align="start">
            <Form.Item name="priority" label="Priority" style={{ width: 180 }}>
              <Select options={ECN_PRIORITY_OPTIONS} />
            </Form.Item>
            <Form.Item
              name="effectivityDate"
              label="Effectivity date"
              tooltip="When the change takes effect in manufacturing; defaults to the release date."
              style={{ flex: 1 }}
            >
              <DatePicker style={{ width: '100%' }} />
            </Form.Item>
          </Space>
          <Form.Item name="reason" label="Reason for change">
            <Input.TextArea rows={2} placeholder="Root cause, customer request, cost down…" />
          </Form.Item>
          <Form.Item name="description" label="Description">
            <Input.TextArea rows={3} placeholder="Summary of the change" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
