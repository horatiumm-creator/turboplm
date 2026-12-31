import { useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Checkbox,
  Modal,
  Radio,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  Upload,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { InboxOutlined, WarningOutlined } from '@ant-design/icons';
import { Hint } from '../Hint';
import * as api from '../../api/client';
import { ApiError } from '../../api/client';
import type {
  BomImportField,
  BomImportFieldMap,
  BomImportProfile,
  BomImportPreviewLine,
  BomImportResult,
} from '../../api/types';

/**
 * Importing a bill of materials from a spreadsheet.
 *
 * The screen is built around one claim: NOTHING is written until the preview below is the
 * structure the reader wanted. The same request produces the preview and performs the import
 * — `dryRun` is the only difference — so the table on screen is not a rehearsal of what the
 * server will do, it is the server's own answer about the file that is about to be applied.
 *
 * Which is why Import is disabled while anything is wrong. "Import the rows that are fine"
 * sounds generous and is the worst option available: the result is neither the file nor what
 * was there before, and nothing afterwards says which rows stopped.
 */

/** Mappable fields, in the order a person reads a BOM. */
const FIELD_LABELS: { field: BomImportField; label: string; hint?: string }[] = [
  { field: 'level', label: 'Level', hint: 'A depth (1, 2, 3) or an outline code (1, 1.1, 1.1.2)' },
  { field: 'parentPartNumber', label: 'Parent part number', hint: 'Use instead of Level' },
  { field: 'childPartNumber', label: 'Part number' },
  { field: 'quantity', label: 'Quantity' },
  { field: 'uom', label: 'Unit' },
  { field: 'findNumber', label: 'Find number' },
  { field: 'refDesignators', label: 'Reference designators' },
  { field: 'notes', label: 'Notes' },
  { field: 'name', label: 'Name', hint: 'Only used for parts being created' },
  { field: 'description', label: 'Description', hint: 'Only used for parts being created' },
  { field: 'category', label: 'Category', hint: 'Only used for parts being created' },
];

export default function BomImportModal({
  revisionId,
  open,
  onClose,
  onImported,
}: {
  revisionId: number;
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}): JSX.Element {
  const { message } = AntdApp.useApp();
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<BomImportResult | null>(null);
  const [overrides, setOverrides] = useState<BomImportFieldMap>({});
  const [createMissing, setCreateMissing] = useState(false);
  const [mode, setMode] = useState<'ADD' | 'REPLACE'>('ADD');
  const [profile, setProfile] = useState<BomImportProfile>('GENERIC');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setFile(null);
    setResult(null);
    setOverrides({});
    setCreateMissing(false);
    setMode('ADD');
    setProfile('GENERIC');
    setError(null);
  };

  const preview = async (
    nextFile: File,
    nextOverrides: BomImportFieldMap,
    nextCreateMissing: boolean,
    nextMode: 'ADD' | 'REPLACE',
    nextProfile: BomImportProfile
  ) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.importBomSpreadsheet(revisionId, nextFile, {
        dryRun: true,
        createMissing: nextCreateMissing,
        mode: nextMode,
        profile: nextProfile,
        fieldMap: Object.keys(nextOverrides).length > 0 ? nextOverrides : undefined,
      });
      setResult(res);
    } catch (err) {
      setResult(null);
      setError(err instanceof ApiError ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.importBomSpreadsheet(revisionId, file, {
        dryRun: false,
        createMissing,
        mode,
        profile,
        fieldMap: Object.keys(overrides).length > 0 ? overrides : undefined,
      });
      if (!res.ok) {
        // The server refused — its account of why replaces the preview rather than sitting
        // beside a stale one.
        setResult(res);
        setError('The import was refused. The problems below are what stopped it.');
        return;
      }
      const made = res.applied?.partsCreated ?? 0;
      message.success(
        made > 0
          ? `Imported ${res.applied?.linesCreated} BOM lines and created ${made} ${
              made === 1 ? 'part' : 'parts'
            }.`
          : `Imported ${res.applied?.linesCreated} BOM lines.`
      );
      onImported();
      reset();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  const setField = (field: BomImportField, column: string | null) => {
    const next = { ...overrides, [field]: column };
    setOverrides(next);
    if (file) void preview(file, next, createMissing, mode, profile);
  };

  const columns: ColumnsType<BomImportPreviewLine> = [
    { title: 'Row', dataIndex: 'line', width: 64 },
    { title: 'Parent', dataIndex: 'parentPartNumber', ellipsis: true },
    {
      title: 'Part',
      key: 'child',
      ellipsis: true,
      render: (_, row) => (
        <Space size={4}>
          <span>{row.childPartNumber}</span>
          {!row.childExists && <Tag color="blue">new</Tag>}
        </Space>
      ),
    },
    { title: 'Qty', dataIndex: 'quantity', width: 72, align: 'right' },
    { title: 'Unit', dataIndex: 'uom', width: 70, render: (value) => value ?? '—' },
    { title: 'Find #', dataIndex: 'findNumber', width: 80, render: (value) => value ?? 'auto' },
    {
      title: 'RefDes',
      dataIndex: 'refDesignators',
      ellipsis: true,
      render: (value) => value ?? '—',
    },
  ];

  const problems = result?.problems ?? [];
  /*
   * Only the lines REPLACE would actually lose. A line the file lists again is rebuilt, and
   * warning about it would bury the ones that are genuinely about to disappear.
   */
  const lost = (result?.removing ?? []).filter((line) => !line.inFile);
  const canApply = result !== null && result.ok && problems.length === 0 && !busy;

  return (
    <Modal
      open={open}
      title="Import a bill of materials"
      width={980}
      onCancel={() => {
        reset();
        onClose();
      }}
      footer={[
        <Button
          key="cancel"
          onClick={() => {
            reset();
            onClose();
          }}
        >
          Cancel
        </Button>,
        <Tooltip
          key="import"
          title={
            canApply
              ? undefined
              : problems.length > 0
                ? 'Fix the problems below, or correct the column mapping, and the preview will update.'
                : 'Choose a file first.'
          }
        >
          <Button type="primary" disabled={!canApply} loading={busy} onClick={() => void apply()}>
            Import {result?.lines.length ?? 0} {result?.lines.length === 1 ? 'line' : 'lines'}
          </Button>
        </Tooltip>,
      ]}
    >
      {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} />}

      <Upload.Dragger
        accept=".csv,.tsv"
        maxCount={1}
        showUploadList={file ? { showRemoveIcon: false } : false}
        beforeUpload={(chosen) => {
          setFile(chosen);
          setOverrides({});
          void preview(chosen, {}, createMissing, mode, profile);
          // Returning false keeps antd from uploading it itself; the request is ours.
          return false;
        }}
      >
        <p className="ant-upload-drag-icon">
          <InboxOutlined />
        </p>
        <p className="ant-upload-text">Drop a CSV or TSV export of the bill of materials here</p>
        <p className="ant-upload-hint">
          A level column (1, 2, 3 or 1, 1.1, 1.1.2) or a parent part number column, plus a part
          number and a quantity — or a KiCad or Altium export, which needs neither. Save an
            .xlsx workbook as CSV first.
        </p>
      </Upload.Dragger>

      {result && (
        <>
          <Space wrap style={{ marginTop: 16, width: '100%' }} align="start">
            {result.shape && (
              <Tag
                color={
                  result.shape === 'INDENTED'
                    ? 'geekblue'
                    : result.shape === 'FLAT'
                      ? 'cyan'
                      : 'purple'
                }
              >
                {result.shape === 'INDENTED'
                  ? `Indented${result.levelConvention === 'OUTLINE' ? ' (outline codes)' : ''}`
                  : result.shape === 'FLAT'
                    ? 'One level, under this assembly'
                    : 'Parent / child'}
              </Tag>
            )}
            {result.notFittedImported !== undefined && result.notFittedImported > 0 && (
              <Tooltip title="The file marks these positions as not populated — a KiCad DNP cell or an Altium Not Fitted. They are imported as empty positions: the line keeps its reference designators so you can see which footprint is unstuffed, and nothing is costed, purchased or declared against it.">
                <Tag color="blue">{result.notFittedImported} not fitted</Tag>
              </Tooltip>
            )}
            {result.notFittedSkipped !== undefined && result.notFittedSkipped > 0 && (
              <Tooltip title="These positions are marked not populated AND name no part — a DNP test point, fiducial or mounting hole. There is nothing to attach an empty position to, so they are left out.">
                <Tag color="orange">{result.notFittedSkipped} not fitted, no part, left out</Tag>
              </Tooltip>
            )}
            <Tag>{result.rowCount} rows read</Tag>
            {result.rootLine !== null && result.rootLine !== undefined && (
              <Tooltip title="A CAD export usually lists the assembly itself as its first row. It has been read as the top of the structure rather than as a component of itself.">
                <Tag color="gold">row {result.rootLine} is the assembly itself</Tag>
              </Tooltip>
            )}
          </Space>

          <Space direction="vertical" size={4} style={{ marginTop: 12, width: '100%' }}>
            <Typography.Text strong>Columns</Typography.Text>
            <Space wrap size={[12, 8]}>
              {FIELD_LABELS.map(({ field, label, hint }) => (
                <Tooltip key={field} title={hint}>
                  <Space size={4}>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {label}
                    </Typography.Text>
                    <Select
                      size="small"
                      style={{ minWidth: 150 }}
                      allowClear
                      placeholder="—"
                      value={result.fieldMap[field] ?? undefined}
                      onChange={(value?: string) => setField(field, value ?? null)}
                      options={result.columns.map((column) => ({ value: column, label: column }))}
                    />
                  </Space>
                </Tooltip>
              ))}
            </Space>
          </Space>

          <Space wrap style={{ marginTop: 16 }} size={24}>
            <Space size={4}>
              <Radio.Group
                size="small"
                value={profile}
                onChange={(e) => {
                  setProfile(e.target.value as BomImportProfile);
                  /*
                   * Clear the hand-made column corrections, the same as choosing a new file does. The
                   * preview below re-runs with an EMPTY map, but `apply` posts `overrides` — so leaving
                   * them set meant the table on screen was read one way and the import written another,
                   * and a correction made against the previous tool's columns was applied to a reading
                   * of the file it was never made for. They correct a particular detection; changing the
                   * tool replaces the detection.
                   */
                  setOverrides({});
                  if (file) void preview(file, {}, createMissing, mode, e.target.value);
                }}
                options={[
                  { value: 'GENERIC', label: 'Spreadsheet' },
                  { value: 'KICAD', label: 'KiCad' },
                  { value: 'ALTIUM', label: 'Altium' },
                ]}
              />
              <Hint title="Which tool wrote this file">
                A schematic export is one flat level, and names its columns its own way — a KiCad{' '}
                <Typography.Text code>Value</Typography.Text> or an Altium <Typography.Text code>Comment</Typography.Text> is what the component
                is, not a remark about it. Choosing the tool reads those columns correctly and
                treats every row as a component of this assembly.
              </Hint>
            </Space>
            <Checkbox
              checked={createMissing}
              onChange={(e) => {
                setCreateMissing(e.target.checked);
                if (file) void preview(file, overrides, e.target.checked, mode, profile);
              }}
            >
              Create the parts this file mentions that do not exist yet
              {result.missingParts.length > 0 && ` (${result.missingParts.length})`}
            </Checkbox>
            <Radio.Group
              size="small"
              value={mode}
              onChange={(e) => {
                setMode(e.target.value as 'ADD' | 'REPLACE');
                if (file) void preview(file, overrides, createMissing, e.target.value, profile);
              }}
              options={[
                { value: 'ADD', label: 'Add to this BOM' },
                { value: 'REPLACE', label: 'Replace this BOM' },
              ]}
            />
          </Space>

          {lost.length > 0 && (
            <Alert
              type="warning"
              showIcon
              style={{ marginTop: 16 }}
              message={`Replacing removes ${lost.length} ${
                lost.length === 1 ? 'line' : 'lines'
              } this file does not mention`}
              description={
                <span>
                  {lost.map((line) => `${line.partNumber} ×${line.quantity}`).join(', ')}. The
                  rest of the bill of materials is rebuilt from the file.
                </span>
              }
            />
          )}

          {problems.length > 0 && (
            <Alert
              type="warning"
              showIcon
              icon={<WarningOutlined />}
              style={{ marginTop: 16 }}
              message={`${problems.length} ${
                problems.length === 1 ? 'problem' : 'problems'
              } — nothing will be imported until they are resolved`}
              description={
                <ul style={{ margin: 0, paddingLeft: 18, maxHeight: 180, overflow: 'auto' }}>
                  {problems.slice(0, 50).map((problem, i) => (
                    <li key={`${problem.line}-${i}`}>
                      {problem.line !== null && <strong>Row {problem.line}: </strong>}
                      {problem.message}
                    </li>
                  ))}
                  {problems.length > 50 && <li>…and {problems.length - 50} more.</li>}
                </ul>
              }
            />
          )}

          {result.lines.length > 0 && (
            <Table<BomImportPreviewLine>
              style={{ marginTop: 16 }}
              rowKey="line"
              size="small"
              columns={columns}
              dataSource={result.lines}
              pagination={result.lines.length > 20 ? { pageSize: 20, size: 'small' } : false}
              scroll={{ y: 320 }}
            />
          )}
        </>
      )}
    </Modal>
  );
}
