import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Checkbox,
  Drawer,
  Empty,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
  theme,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import * as api from '../api/client';
import { ApiError } from '../api/client';
import type {
  PartCategory,
  PartStageCheckKind,
  PartTrack,
  Regulation,
  Role,
  UserSummary,
  WorkflowRule,
} from '../api/types';
import { Hint } from './Hint';
import {
  CATEGORY_OPTIONS,
  CategoryTag,
  DOC_CATEGORY_OPTIONS,
  REGULATION_LABEL,
  ROLE_OPTIONS,
  WORKFLOW_RULE_META,
} from './meta';
import {
  ApprovalDraft,
  CHECK_LABEL,
  CheckDraft,
  draftOf,
  draftProblem,
  emptyApproval,
  emptyStage,
  inputOf,
  StageDraft,
  standardTrack,
  TrackDraft,
} from './part/partStages.logic';

const CHECK_OPTIONS = (Object.keys(CHECK_LABEL) as PartStageCheckKind[]).map((value) => ({
  value,
  label: CHECK_LABEL[value],
}));
const RULE_OPTIONS = (Object.keys(WORKFLOW_RULE_META) as WorkflowRule[]).map((value) => ({
  value,
  label: WORKFLOW_RULE_META[value].label,
}));
const REGULATION_OPTIONS = (Object.keys(REGULATION_LABEL) as Regulation[]).map((value) => ({
  value,
  label: REGULATION_LABEL[value],
}));
/** The server refuses a viewer as an approver, so the list does not offer one. */
const APPROVER_ROLES = ROLE_OPTIONS.filter((option) => option.value !== 'VIEWER');

const errorText = (err: unknown) =>
  err instanceof ApiError ? err.message : 'Something went wrong';

/** Where an administrator defines the stages parts go through. */
export default function PartTracksAdmin() {
  const { message, modal } = AntdApp.useApp();
  const { token } = theme.useToken();
  const [tracks, setTracks] = useState<PartTrack[]>([]);
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<{ id: number | null; draft: TrackDraft } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState<{ track: PartTrack; stageId: number } | null>(null);
  const counter = useRef(0);
  const key = useCallback(() => (counter.current += 1), []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [trackList, userList] = await Promise.all([api.listPartTracks(), api.listUsers()]);
      setTracks(trackList);
      setUsers(userList);
    } catch (err) {
      message.error(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    void load();
  }, [load]);

  const edit = (id: number | null, draft: TrackDraft) => {
    setError(null);
    setEditing({ id, draft });
  };
  const patch = (change: Partial<TrackDraft>) =>
    setEditing((prev) => prev && { ...prev, draft: { ...prev.draft, ...change } });
  const patchStage = (stageKey: number, change: Partial<StageDraft>) =>
    setEditing(
      (prev) =>
        prev && {
          ...prev,
          draft: {
            ...prev.draft,
            stages: prev.draft.stages.map((s) => (s.key === stageKey ? { ...s, ...change } : s)),
          },
        }
    );
  const move = (index: number, by: number) => {
    if (!editing) return;
    const stages = [...editing.draft.stages];
    const [stage] = stages.splice(index, 1);
    stages.splice(index + by, 0, stage);
    patch({ stages });
  };

  const save = async () => {
    if (!editing) return;
    const problem = draftProblem(editing.draft);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const input = inputOf(editing.draft);
      if (editing.id === null) await api.createPartTrack(input);
      else await api.updatePartTrack(editing.id, input);
      message.success('Saved');
      setEditing(null);
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = (track: PartTrack) =>
    modal.confirm({
      title: `Delete "${track.name}"?`,
      okText: 'Delete',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await api.deletePartTrack(track.id);
          await load();
        } catch (err) {
          message.error(errorText(err));
        }
      },
    });

  const addParts = async () => {
    if (!adding) return;
    setSaving(true);
    try {
      const { added } = await api.addPartsToTrack(adding.track.id, adding.stageId);
      message.success(`${added} part${added === 1 ? '' : 's'} added`);
      setAdding(null);
      await load();
    } catch (err) {
      message.error(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnsType<PartTrack> = [
    {
      title: 'Track',
      key: 'name',
      render: (_, track) => (
        <Space>
          {track.name}
          {!track.active && <Tag>Off</Tag>}
        </Space>
      ),
    },
    {
      title: 'Parts that start on it',
      key: 'categories',
      render: (_, track) =>
        track.categories.length > 0
          ? track.categories.map((category) => <CategoryTag key={category} category={category} />)
          : '—',
    },
    {
      title: 'Stages',
      key: 'stages',
      render: (_, track) =>
        track.stages
          .map((stage) => (stage.partCount > 0 ? `${stage.name} (${stage.partCount})` : stage.name))
          .join(' → '),
    },
    {
      title: '',
      key: 'actions',
      width: 300,
      align: 'right',
      render: (_, track) => (
        <Space size={4}>
          {track.unplacedCount > 0 && (
            <Button
              type="link"
              size="small"
              onClick={() => setAdding({ track, stageId: track.stages[0].id })}
            >
              Add {track.unplacedCount} existing part{track.unplacedCount === 1 ? '' : 's'}
            </Button>
          )}
          <Button
            type="text"
            size="small"
            aria-label={`Edit ${track.name}`}
            icon={<EditOutlined />}
            onClick={() => edit(track.id, draftOf(track, key))}
          />
          <Button
            type="text"
            size="small"
            danger
            aria-label={`Delete ${track.name}`}
            icon={<DeleteOutlined />}
            onClick={() => remove(track)}
          />
        </Space>
      ),
    },
  ];

  const standard = () => edit(null, standardTrack(key, tracks));
  const blank = () =>
    edit(null, {
      name: '',
      description: '',
      active: true,
      categories: [],
      stages: [emptyStage(key), emptyStage(key)],
    });
  const draft = editing?.draft;
  const claimed = new Map(
    tracks
      .filter((track) => track.id !== editing?.id)
      .flatMap((track) => track.categories.map((category) => [category, track.name] as const))
  );

  const checkRow = (stage: StageDraft, check: CheckDraft) => {
    const update = (change: Partial<CheckDraft>) =>
      patchStage(stage.key, {
        checks: stage.checks.map((c) => (c.key === check.key ? { ...c, ...change } : c)),
      });
    return (
      <div key={check.key} style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
        <Select
          style={{ flex: 1, minWidth: 0 }}
          value={check.kind}
          options={CHECK_OPTIONS}
          onChange={(kind) => update({ kind, documentCategory: null, regulation: null })}
        />
        {check.kind === 'DOCUMENT_PRESENT' && (
          <Select
            style={{ width: 160 }}
            placeholder="Kind"
            value={check.documentCategory ?? undefined}
            options={DOC_CATEGORY_OPTIONS}
            onChange={(documentCategory) => update({ documentCategory })}
          />
        )}
        {check.kind === 'COMPLIANCE_DECLARED' && (
          <Select
            style={{ width: 160 }}
            placeholder="Regulation"
            value={check.regulation ?? undefined}
            options={REGULATION_OPTIONS}
            onChange={(regulation) => update({ regulation })}
          />
        )}
        <Select
          style={{ width: 120 }}
          value={check.blocking}
          options={[
            { value: true, label: 'Must pass' },
            { value: false, label: 'Warn only' },
          ]}
          onChange={(blocking) => update({ blocking })}
        />
        <Button
          type="text"
          danger
          aria-label="Remove check"
          icon={<DeleteOutlined />}
          onClick={() =>
            patchStage(stage.key, { checks: stage.checks.filter((c) => c.key !== check.key) })
          }
        />
      </div>
    );
  };

  const approvalRow = (stage: StageDraft, step: ApprovalDraft) => {
    const update = (change: Partial<ApprovalDraft>) =>
      patchStage(stage.key, {
        approvals: stage.approvals.map((a) => (a.key === step.key ? { ...a, ...change } : a)),
      });
    return (
      <div key={step.key} style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
        <Input
          style={{ width: 170 }}
          placeholder="Approval name"
          maxLength={60}
          value={step.name}
          onChange={(e) => update({ name: e.target.value })}
        />
        <Select
          style={{ width: 150 }}
          value={step.rule}
          options={RULE_OPTIONS}
          onChange={(rule) => update({ rule })}
        />
        <Select<Role>
          style={{ width: 130 }}
          allowClear
          placeholder="Role"
          value={step.role ?? undefined}
          options={APPROVER_ROLES}
          onChange={(role) => update({ role: role ?? null })}
        />
        <Select<number[]>
          mode="multiple"
          style={{ flex: 1, minWidth: 180 }}
          optionFilterProp="label"
          placeholder="People"
          value={step.userIds}
          options={users
            .filter((user) => user.role !== 'VIEWER' || step.userIds.includes(user.id))
            .map((user) => ({ value: user.id, label: user.name }))}
          onChange={(userIds) => update({ userIds })}
        />
        <Button
          type="text"
          danger
          aria-label="Remove approval"
          icon={<DeleteOutlined />}
          onClick={() =>
            patchStage(stage.key, { approvals: stage.approvals.filter((a) => a.key !== step.key) })
          }
        />
      </div>
    );
  };

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 16 }}>
        <Space>
          {tracks.length > 0 && <Button onClick={standard}>Use the standard track</Button>}
          <Button type="primary" icon={<PlusOutlined />} onClick={blank}>
            New track
          </Button>
        </Space>
      </div>
      <Table<PartTrack>
        rowKey="id"
        size="middle"
        columns={columns}
        dataSource={tracks}
        loading={loading}
        pagination={false}
        locale={{
          emptyText: (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No tracks yet">
              <Button type="primary" onClick={standard}>
                Use the standard track
              </Button>
            </Empty>
          ),
        }}
      />

      <Drawer
        title={editing?.id === null ? 'New track' : 'Edit track'}
        open={editing !== null}
        onClose={() => setEditing(null)}
        width={820}
        maskClosable={false}
        extra={
          <Button type="primary" loading={saving} onClick={() => void save()}>
            Save
          </Button>
        }
      >
        {draft && (
          <Form layout="vertical">
            {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} />}
            <div style={{ display: 'flex', gap: 16 }}>
              <Form.Item label="Name" required style={{ flex: 1 }}>
                <Input
                  maxLength={60}
                  value={draft.name}
                  onChange={(e) => patch({ name: e.target.value })}
                />
              </Form.Item>
              <Form.Item label="On">
                <Switch checked={draft.active} onChange={(active) => patch({ active })} />
              </Form.Item>
            </div>
            <Form.Item
              label={
                <>
                  Parts that start on it
                  <Hint>
                    New parts in these categories begin at the first stage. Parts you already have
                    are added from the list afterwards.
                  </Hint>
                </>
              }
            >
              <Select<PartCategory[]>
                mode="multiple"
                value={draft.categories}
                onChange={(categories) => patch({ categories })}
                options={CATEGORY_OPTIONS.map((option) => {
                  const owner = claimed.get(option.value);
                  return owner
                    ? { ...option, label: `${option.label} (on ${owner})`, disabled: true }
                    : option;
                })}
              />
            </Form.Item>
            <Form.Item label="Description">
              <Input.TextArea
                rows={2}
                maxLength={1000}
                value={draft.description}
                onChange={(e) => patch({ description: e.target.value })}
              />
            </Form.Item>

            {draft.stages.map((stage, index) => (
              <div
                key={stage.key}
                style={{
                  border: `1px solid ${token.colorBorderSecondary}`,
                  borderRadius: token.borderRadius,
                  padding: 12,
                  marginBottom: 12,
                }}
              >
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <Typography.Text strong style={{ width: 20 }}>
                    {index + 1}.
                  </Typography.Text>
                  <Input
                    style={{ flex: 1 }}
                    placeholder="Stage name"
                    maxLength={60}
                    value={stage.name}
                    onChange={(e) => patchStage(stage.key, { name: e.target.value })}
                  />
                  {stage.partCount > 0 && (
                    <Typography.Text type="secondary">
                      {stage.partCount} part{stage.partCount === 1 ? '' : 's'}
                    </Typography.Text>
                  )}
                  <Button
                    type="text"
                    aria-label="Move up"
                    icon={<ArrowUpOutlined />}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  />
                  <Button
                    type="text"
                    aria-label="Move down"
                    icon={<ArrowDownOutlined />}
                    disabled={index === draft.stages.length - 1}
                    onClick={() => move(index, 1)}
                  />
                  <Button
                    type="text"
                    danger
                    aria-label="Remove stage"
                    icon={<DeleteOutlined />}
                    onClick={() =>
                      patch({ stages: draft.stages.filter((s) => s.key !== stage.key) })
                    }
                  />
                </div>
                <Space size={24} style={{ margin: '8px 0 0 28px' }} wrap>
                  <Checkbox
                    checked={stage.releasesAllowed}
                    onChange={(e) => patchStage(stage.key, { releasesAllowed: e.target.checked })}
                  >
                    Revisions can be released
                  </Checkbox>
                  {index > 0 && (
                    <Checkbox
                      checked={stage.fromAnyStage}
                      onChange={(e) => patchStage(stage.key, { fromAnyStage: e.target.checked })}
                    >
                      Reachable from any earlier stage
                    </Checkbox>
                  )}
                </Space>
                {index > 0 && (
                  <div style={{ margin: '12px 0 0 28px' }}>
                    {stage.checks.map((check) => checkRow(stage, check))}
                    {stage.approvals.map((step) => approvalRow(stage, step))}
                    <Space>
                      <Button
                        size="small"
                        type="dashed"
                        icon={<PlusOutlined />}
                        onClick={() =>
                          patchStage(stage.key, {
                            checks: [
                              ...stage.checks,
                              {
                                key: key(),
                                kind: 'HAS_RELEASED_REVISION',
                                blocking: true,
                                documentCategory: null,
                                regulation: null,
                              },
                            ],
                          })
                        }
                      >
                        Check
                      </Button>
                      <Button
                        size="small"
                        type="dashed"
                        icon={<PlusOutlined />}
                        onClick={() =>
                          patchStage(stage.key, {
                            approvals: [...stage.approvals, emptyApproval(key)],
                          })
                        }
                      >
                        Approval
                      </Button>
                    </Space>
                  </div>
                )}
              </div>
            ))}
            <Button
              block
              type="dashed"
              icon={<PlusOutlined />}
              onClick={() => patch({ stages: [...draft.stages, emptyStage(key)] })}
            >
              Add stage
            </Button>
          </Form>
        )}
      </Drawer>

      <Modal
        title={adding ? `Add existing parts to ${adding.track.name}` : ''}
        open={adding !== null}
        onCancel={() => setAdding(null)}
        onOk={() => void addParts()}
        confirmLoading={saving}
        okText="Add"
      >
        {adding && (
          <Space direction="vertical" style={{ width: '100%' }}>
            <span>
              {adding.track.unplacedCount} part{adding.track.unplacedCount === 1 ? '' : 's'} will
              be put at this stage, without running its checks.
            </span>
            <Select
              style={{ width: '100%' }}
              value={adding.stageId}
              onChange={(stageId) => setAdding({ ...adding, stageId })}
              options={adding.track.stages.map((s) => ({ value: s.id, label: s.name }))}
            />
          </Space>
        )}
      </Modal>
    </>
  );
}
