import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Modal,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { SwapOutlined } from '@ant-design/icons';
import { Link } from 'react-router-dom';
import * as api from '../../api/client';
import { ApiError } from '../../api/client';
import type {
  BlockedUsage,
  MaybePartRef,
  PartSummary,
  ReplaceResult,
  ReplaceUsage,
  SkipReason,
} from '../../api/types';

const { Text, Paragraph } = Typography;

/**
 * Replace this part with another, everywhere it is used.
 *
 * THE SHAPE OF THIS SCREEN IS DECIDED BY ONE FACT: most usages usually cannot be changed. A
 * BOM may only be edited while its revision is IN_WORK, because a released BOM records what
 * was released — so on an established part the honest answer is "three of these forty", and
 * the thirty-seven are not an error.
 *
 * So the counts are shown together and with equal weight, the blocked table is never
 * collapsed behind a "show more", and the preview runs first with nothing written. A caller
 * who reads "replaced" and believes the part is gone from their product is worse off than
 * before they asked, and that is the only outcome this component is really guarding against.
 */

const REASON_LABEL: Record<SkipReason, string> = {
  REVISION_NOT_IN_WORK: 'Revision is not In Work',
  NO_WRITE_ACCESS: 'No write access',
  ALREADY_PRESENT: 'Replacement already on this BOM',
  WOULD_CYCLE: 'Would create a cycle',
};

const REASON_COLOUR: Record<SkipReason, string> = {
  REVISION_NOT_IN_WORK: 'default',
  NO_WRITE_ACCESS: 'purple',
  ALREADY_PRESENT: 'gold',
  WOULD_CYCLE: 'red',
};

/** Rule X4 / PM1a — a redacted parent is a plain tag, never a link: its `id` is null. */
function parentCell(ref: MaybePartRef) {
  if ('redacted' in ref) {
    return (
      <Tooltip title="This assembly is restricted. The usage is counted here and was not changed — somebody with access has to make the same swap.">
        <Tag>Restricted</Tag>
      </Tooltip>
    );
  }
  return <Link to={`/parts/${ref.id}`}>{ref.partNumber}</Link>;
}

export interface ReplacePartModalProps {
  partId: number;
  partNumber: string;
  open: boolean;
  onClose: () => void;
  /** Called after a swap actually wrote something, so the page behind can reload. */
  onReplaced: () => void;
}

export default function ReplacePartModal({
  partId,
  partNumber,
  open,
  onClose,
  onReplaced,
}: ReplacePartModalProps) {
  const { message } = AntdApp.useApp();
  const [withPartId, setWithPartId] = useState<number | null>(null);
  const [options, setOptions] = useState<PartSummary[]>([]);
  const [searching, setSearching] = useState(false);
  const [preview, setPreview] = useState<ReplaceResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setWithPartId(null);
      setPreview(null);
      setError(null);
    }
  }, [open]);

  const search = useCallback(async (text: string) => {
    setSearching(true);
    try {
      const res = await api.listParts({ search: text, pageSize: 20 });
      setOptions(res.items);
    } catch {
      setOptions([]);
    } finally {
      setSearching(false);
    }
  }, []);

  useEffect(() => {
    if (open) void search('');
  }, [open, search]);

  const runPreview = async (id: number) => {
    setLoading(true);
    setError(null);
    try {
      // Dry run is the server's default; passed explicitly so this call reads as what it is.
      setPreview(await api.replacePart(partId, { withPartId: id, dryRun: true }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not work out what this would do');
      setPreview(null);
    } finally {
      setLoading(false);
    }
  };

  const apply = async () => {
    if (withPartId === null) return;
    setApplying(true);
    setError(null);
    try {
      const result = await api.replacePart(partId, { withPartId, dryRun: false });
      setPreview(result);
      // The count, never a bare "done": the whole point is that it is usually partial.
      message.success(
        `${result.counts.changed} of ${result.counts.totalUsages} usages replaced` +
          (result.counts.blocked > 0 ? `; ${result.counts.blocked} left unchanged` : '')
      );
      onReplaced();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'The replacement could not be applied');
    } finally {
      setApplying(false);
    }
  };

  /**
   * Shared between both tables, and generic so the blocked table can append to it. Column
   * types are invariant in their row type, so a plain `ColumnsType<ReplaceUsage>` cannot be
   * spread into a `ColumnsType<BlockedUsage>` even though every blocked row IS a usage.
   */
  const usageColumnsFor = <T extends ReplaceUsage>(): ColumnsType<T> => [
    { title: 'Assembly', key: 'parent', render: (_, u) => parentCell(u.parentPart) },
    {
      title: 'Revision',
      key: 'rev',
      width: 130,
      render: (_, u) => (
        <Space size={4}>
          <Text>{u.parentRevision.revision}</Text>
          <Tag>{u.parentRevision.lifecycle}</Tag>
        </Space>
      ),
    },
    { title: 'Find', dataIndex: 'findNumber', width: 70 },
    {
      title: 'Qty',
      key: 'qty',
      width: 100,
      render: (_, u) => `${u.quantity} ${u.uom}`,
    },
  ];

  const usageColumns = usageColumnsFor<ReplaceUsage>();

  const blockedColumns: ColumnsType<BlockedUsage> = [
    ...usageColumnsFor<BlockedUsage>(),
    {
      title: 'Why not',
      key: 'reason',
      render: (_, u) => (
        <Space direction="vertical" size={0}>
          <Tag color={REASON_COLOUR[u.reason]}>{REASON_LABEL[u.reason]}</Tag>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {u.explanation}
          </Text>
        </Space>
      ),
    },
  ];

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title={`Replace ${partNumber} across BOMs`}
      width={900}
      footer={[
        <Button key="close" onClick={onClose}>
          Close
        </Button>,
        <Button
          key="apply"
          type="primary"
          danger
          icon={<SwapOutlined />}
          disabled={!preview || preview.counts.changed === 0 || applying}
          loading={applying}
          onClick={() => void apply()}
        >
          {preview && preview.counts.changed > 0
            ? `Replace ${preview.counts.changed} usage${preview.counts.changed === 1 ? '' : 's'}`
            : 'Replace'}
        </Button>,
      ]}
    >
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        <Paragraph type="secondary" style={{ marginBottom: 0 }}>
          Swaps this part for another on every BOM that uses it. A BOM can only be edited while
          its revision is In Work — a released BOM is the record of what was released — so
          usages on released revisions are left exactly as they are and listed below. Nothing
          is written until you press the button.
        </Paragraph>

        <Space wrap>
          <Select
            showSearch
            allowClear
            style={{ minWidth: 380 }}
            placeholder="Replace with… (search by part number or name)"
            filterOption={false}
            loading={searching}
            onSearch={(text) => void search(text)}
            value={withPartId ?? undefined}
            onChange={(value: number | undefined) => {
              setWithPartId(value ?? null);
              setPreview(null);
              if (value !== undefined) void runPreview(value);
            }}
            options={options
              .filter((p) => p.id !== partId)
              .map((p) => ({ value: p.id, label: `${p.partNumber} — ${p.name}` }))}
          />
        </Space>

        {error && <Alert type="error" showIcon message={error} />}

        {preview && (
          <>
            <Space size={24} wrap>
              <Statistic title="Usages in total" value={preview.counts.totalUsages} />
              <Statistic
                title={preview.dryRun ? 'Would change' : 'Changed'}
                value={preview.counts.changed}
                valueStyle={{ color: preview.counts.changed > 0 ? '#52c41a' : undefined }}
              />
              {/* Same size, same row: this is not a footnote. */}
              <Statistic
                title="Cannot change"
                value={preview.counts.blocked}
                valueStyle={{ color: preview.counts.blocked > 0 ? '#faad14' : undefined }}
              />
              <Statistic
                title="Restricted"
                value={preview.counts.restricted}
                valueStyle={{ color: preview.counts.restricted > 0 ? '#faad14' : undefined }}
              />
            </Space>

            {preview.notes.map((note) => (
              <Alert key={note} type="info" showIcon message={note} />
            ))}

            {preview.changed.length > 0 && (
              <div>
                <Text strong>
                  {preview.dryRun ? 'These would be changed' : 'These were changed'}
                </Text>
                <Table<ReplaceUsage>
                  size="small"
                  rowKey="bomLineId"
                  columns={usageColumns}
                  dataSource={preview.changed}
                  pagination={false}
                  style={{ marginTop: 8 }}
                />
              </div>
            )}

            {preview.blocked.length > 0 && (
              <div>
                <Text strong>These cannot be changed, and were left as they are</Text>
                <Table<BlockedUsage>
                  size="small"
                  rowKey="bomLineId"
                  columns={blockedColumns}
                  dataSource={preview.blocked}
                  pagination={false}
                  style={{ marginTop: 8 }}
                />
              </div>
            )}
          </>
        )}

        {loading && <Text type="secondary">Working out what this would do…</Text>}
      </Space>
    </Modal>
  );
}
