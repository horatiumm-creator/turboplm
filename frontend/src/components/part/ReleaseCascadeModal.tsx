import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Modal,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { CheckCircleOutlined, RocketOutlined } from '@ant-design/icons';
import { Link } from 'react-router-dom';
import * as api from '../../api/client';
import { ApiError } from '../../api/client';
import type { CascadeResult, MaybePartRef, PlanStep, ReleasePlan, StepBlockReason } from '../../api/types';

const { Text, Paragraph } = Typography;

/**
 * Release this assembly and everything under it, children first.
 *
 * THE ORDER IS SHOWN, NOT HIDDEN. It is tempting to present this as one button and a spinner,
 * but the order is the substance of what is about to happen: a reader needs to see that six
 * other parts are about to be released and in what sequence, because that is a bigger act
 * than the button implies. The plan is the screen; the button is a footnote to it.
 *
 * THE REFUSALS ARE NOT APOLOGISED FOR. A step blocked because its revision is still in work,
 * or because its signatures are outstanding, is not a shortcoming of this feature — those are
 * decisions with somebody's name on them, and performing them quietly is the one thing a
 * release tool must never do. The explanation says so in the server's own words.
 */

const REASON_LABEL: Record<StepBlockReason, string> = {
  NOT_IN_REVIEW: 'Not in review',
  STAGE_FORBIDS_RELEASE: 'Stage does not allow releases',
  NO_WRITE_ACCESS: 'No write access',
  MANAGED_BY_ECN: 'Managed by a change order',
  SIGNATURES_OUTSTANDING: 'Signatures outstanding',
  RESTRICTED: 'Restricted',
};

/** Rule X4b — a redacted part is a plain tag with no link; its `id` is null. */
function partCell(ref: MaybePartRef) {
  if ('redacted' in ref) {
    return (
      <Tooltip title="You do not have access to this part. The release gate will still require it to have a released revision.">
        <Tag>Restricted</Tag>
      </Tooltip>
    );
  }
  return <Link to={`/parts/${ref.id}`}>{ref.partNumber}</Link>;
}

export interface ReleaseCascadeModalProps {
  revisionId: number;
  partNumber: string;
  open: boolean;
  onClose: () => void;
  onReleased: () => void;
}

export default function ReleaseCascadeModal({
  revisionId,
  partNumber,
  open,
  onClose,
  onReleased,
}: ReleaseCascadeModalProps) {
  const { message } = AntdApp.useApp();
  const [plan, setPlan] = useState<ReleasePlan | CascadeResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setPlan(await api.getReleasePlan(revisionId));
    } catch (err) {
      // "Could not work out the plan" and "nothing needs doing" must not look alike.
      setError(err instanceof ApiError ? err.message : 'Could not work out the release order');
      setPlan(null);
    } finally {
      setLoading(false);
    }
  }, [revisionId]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const run = async () => {
    setRunning(true);
    setError(null);
    try {
      const result = await api.releaseCascade(revisionId);
      setPlan(result);
      message.success(
        `${result.released.length} revision${result.released.length === 1 ? '' : 's'} released`
      );
      onReleased();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'The cascade could not run');
      // Re-read: the refusal may have been caused by something that moved under the plan.
      void load();
    } finally {
      setRunning(false);
    }
  };

  const columns: ColumnsType<PlanStep> = [
    { title: '#', dataIndex: 'order', width: 50, render: (value: number) => value + 1 },
    {
      title: 'Part',
      key: 'part',
      render: (_, step) => (
        <Space size={4}>
          {/* Indented by depth so the shape of the structure is visible in the order. */}
          <span style={{ paddingLeft: step.level * 12 }}>{partCell(step.part)}</span>
        </Space>
      ),
    },
    {
      title: 'Revision',
      key: 'rev',
      width: 150,
      render: (_, step) =>
        step.revision ? (
          <Space size={4}>
            <Text>{step.revision.revision}</Text>
            <Tag>{step.revision.lifecycle}</Tag>
          </Space>
        ) : (
          <Text type="secondary">—</Text>
        ),
    },
    {
      title: 'Status',
      key: 'status',
      render: (_, step) =>
        step.blockedBy === null ? (
          <Tag color="green">Ready</Tag>
        ) : (
          <Space direction="vertical" size={0}>
            <Tag color="red">{REASON_LABEL[step.blockedBy]}</Tag>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {step.explanation}
            </Text>
          </Space>
        ),
    },
  ];

  const released = plan && 'released' in plan ? plan.released : [];

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title={`Release ${partNumber} and everything under it`}
      width={880}
      footer={[
        <Button key="close" onClick={onClose}>
          Close
        </Button>,
        <Button
          key="run"
          type="primary"
          icon={<RocketOutlined />}
          disabled={!plan?.runnable || running}
          loading={running}
          onClick={() => void run()}
        >
          {plan ? `Release ${plan.steps.length} revision${plan.steps.length === 1 ? '' : 's'}` : 'Release'}
        </Button>,
      ]}
    >
      {loading && (
        <div style={{ textAlign: 'center', padding: 32 }}>
          <Spin />
        </div>
      )}

      {!loading && error && <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} />}

      {!loading && plan && (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Paragraph type="secondary" style={{ marginBottom: 0 }}>
            A revision cannot be released while any part on its BOM is unreleased, so this runs
            from the bottom of the structure upwards. It is all or nothing — if any step is
            blocked, nothing is released.
          </Paragraph>

          {released.length > 0 && (
            <Alert
              type="success"
              showIcon
              icon={<CheckCircleOutlined />}
              message={`Released ${released.length} revision${released.length === 1 ? '' : 's'}`}
              description={released.map((r) => `${r.partNumber} rev ${r.revision}`).join(', ')}
            />
          )}

          {plan.steps.length === 0 && released.length === 0 && (
            <Alert
              type="info"
              showIcon
              message="Nothing to release"
              description="Every part in this structure already has a released revision."
            />
          )}

          {plan.steps.length > 0 && (
            <Table<PlanStep>
              size="small"
              rowKey="order"
              columns={columns}
              dataSource={plan.steps}
              pagination={false}
            />
          )}

          {plan.alreadyReleased > 0 && (
            <Text type="secondary">
              {plan.alreadyReleased} part{plan.alreadyReleased === 1 ? '' : 's'} in this
              structure already{plan.alreadyReleased === 1 ? ' has' : ' have'} a released
              revision and {plan.alreadyReleased === 1 ? 'is' : 'are'} not listed.
            </Text>
          )}

          {/* Always rendered: these carry the restricted count, the truncation warning and
              the statement that nothing is submitted or signed on the caller's behalf. */}
          {plan.notes.map((note) => (
            <Alert key={note} type="info" showIcon message={note} />
          ))}
        </Space>
      )}
    </Modal>
  );
}
