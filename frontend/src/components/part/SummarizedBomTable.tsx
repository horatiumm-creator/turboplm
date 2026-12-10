import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Button, InputNumber, Space, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DownloadOutlined, WarningOutlined } from '@ant-design/icons';
import * as api from '../../api/client';
import { ApiError } from '../../api/client';
import type { RevisionDetail, SummarizedBom, SummarizedBomRow } from '../../api/types';
import { CategoryTag } from '../meta';
import { Hint } from '../Hint';

/**
 * The summarized (consolidated, "flattened") BOM — one row per distinct part, with how many
 * the whole product takes.
 *
 * ---------------------------------------------------------------------------------
 * WHY THIS IS NOT JUST THE TREE WITH THE INDENTS REMOVED
 * ---------------------------------------------------------------------------------
 * The indented BOM answers "what is this product made of, and how is it arranged". This
 * answers a different question, the one a buyer and a contract manufacturer actually ask:
 * "how many of this screw do I need for one unit — counting every assembly it appears in —
 * and how many for the fifty units I am quoting". Deriving that by hand from a tree is the
 * step where people make arithmetic mistakes, and the mistakes land in purchase orders.
 *
 * Two deliberate choices here, both about not being wrong in the direction nobody checks:
 *
 * 1. The build quantity is sent to the SERVER and the totals come back multiplied. Doing the
 *    multiplication in the browser would be two lines of code and would introduce the one
 *    defect this view cannot have — a screen that disagrees with the CSV exported from it,
 *    because the two rounded at different points.
 *
 * 2. A part whose quantity could not be worked out shows a labelled warning, NOT a number
 *    and not an empty cell. Zero would read as "order none"; blank reads as a rendering bug
 *    and gets ignored. The CSV leaves the cell empty, which is the right answer for a
 *    spreadsheet, and says why in the notes.
 */

/** Matches the server's cap (`MAX_BUILD_QUANTITY`), so a typo is refused here, not by a 400. */
const MAX_BUILD_QUANTITY = 1_000_000;

/**
 * How long to wait after the last keystroke before re-asking the server.
 *
 * Typing "250" is three values, and each one explodes the whole structure. Long enough that
 * a three-digit figure is one request, short enough that it still feels like typing.
 */
const BUILD_QUANTITY_DEBOUNCE_MS = 400;

const RESTRICTED_PART =
  'You have no access to this part. The row is KEPT and its quantity still counted, with the ' +
  'identity stripped: a roll-up that dropped it would under-state what the product needs, ' +
  'and a short purchase order is a mistake nobody notices until the line stops. Ask an ' +
  'administrator for access if you need to know what it is.';

const partCell = (row: SummarizedBomRow) => {
  // Narrowed on the discriminator, never on the id: a real id behind a "Restricted" label is
  // exactly the leak rule X4 exists to prevent.
  if ('redacted' in row.part) {
    return (
      <Tooltip title={RESTRICTED_PART}>
        <Tag>Restricted</Tag>
      </Tooltip>
    );
  }
  return (
    <Link to={`/parts/${row.part.id}`} className="bom-pn">
      <Typography.Text strong style={{ color: 'inherit' }}>
        {row.part.partNumber}
      </Typography.Text>
    </Link>
  );
};

/** A quantity, or the reason there isn't one. Never 0 standing in for "unknown". */
const quantityCell = (value: number | null, row: SummarizedBomRow) => {
  if (value !== null) return value;
  const clash = row.unreconciled;
  const title = clash
    ? `Called out in ${clash.lineUom} but stocked in ${clash.partUom}, which cannot be ` +
      `converted. Fix the unit on the BOM line, or on the part, and this total will appear.`
    : 'No quantity could be worked out for this part.';
  return (
    <Tooltip title={title}>
      <Typography.Text type="warning">
        <WarningOutlined /> unit clash
      </Typography.Text>
    </Tooltip>
  );
};

/**
 * A row with a React key attached.
 *
 * A redacted row has no id to key on — that is the point of the redaction — and antd has
 * deprecated the index argument to `rowKey` precisely because it is not stable under sorting.
 * So the key is baked into the row ONCE, when the response arrives, and travels with it.
 */
type KeyedRow = SummarizedBomRow & { key: string };

const byNullableNumber = (a: number | null, b: number | null) =>
  (a ?? Number.POSITIVE_INFINITY) - (b ?? Number.POSITIVE_INFINITY);

export default function SummarizedBomTable({
  revision,
  effectivityFilterActive,
}: {
  revision: RevisionDetail;
  /**
   * Whether the tree view's "as of" filter is set. The roll-up does not apply it, and saying
   * so is cheaper than letting someone quote from a figure they believe is date-filtered.
   */
  effectivityFilterActive: boolean;
}): JSX.Element {
  const [quantityDraft, setQuantityDraft] = useState(1);
  const [buildQuantity, setBuildQuantity] = useState(1);
  const [data, setData] = useState<SummarizedBom | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The draft settles into the applied value, and everything else — the fetch below and the
  // CSV link — reads the applied one. That is what keeps the download and the screen in step.
  useEffect(() => {
    if (quantityDraft === buildQuantity) return;
    const timer = window.setTimeout(() => setBuildQuantity(quantityDraft), BUILD_QUANTITY_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [quantityDraft, buildQuantity]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const summary = await api.getSummarizedBom(revision.id, buildQuantity);
      setData(summary);
      setError(null);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'The consolidated BOM could not be loaded.'
      );
    } finally {
      setLoading(false);
    }
  }, [revision.id, buildQuantity]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows: KeyedRow[] = useMemo(
    () =>
      (data?.rows ?? []).map((row, index) => ({
        ...row,
        key: 'redacted' in row.part ? `restricted-${index}` : `part-${row.part.id}`,
      })),
    [data]
  );
  const unreconciledCount = rows.filter((row) => row.quantityPerAssembly === null).length;

  const columns: ColumnsType<KeyedRow> = [
    {
      title: 'Part',
      key: 'part',
      width: 160,
      render: (_, row) => partCell(row),
    },
    {
      title: 'Name',
      key: 'name',
      ellipsis: true,
      render: (_, row) =>
        'redacted' in row.part ? (
          <Typography.Text type="secondary">Restricted</Typography.Text>
        ) : (
          row.part.name
        ),
    },
    {
      title: 'Category',
      key: 'category',
      width: 130,
      render: (_, row) =>
        'redacted' in row.part ? (
          <Typography.Text type="secondary">—</Typography.Text>
        ) : (
          <CategoryTag category={row.part.category} />
        ),
    },
    {
      title: 'Stock UoM',
      key: 'stockUom',
      width: 110,
      render: (_, row) => row.stockUom ?? <Typography.Text type="secondary">—</Typography.Text>,
    },
    {
      title: 'Qty / assembly',
      key: 'quantityPerAssembly',
      className: 'bom-num',
      align: 'right',
      width: 140,
      sorter: (a, b) => byNullableNumber(a.quantityPerAssembly, b.quantityPerAssembly),
      render: (_, row) => quantityCell(row.quantityPerAssembly, row),
    },
    {
      // The column the whole view exists for, so it is the one in bold.
      title: 'Total qty',
      key: 'totalQuantity',
      className: 'bom-num',
      align: 'right',
      width: 140,
      sorter: (a, b) => byNullableNumber(a.totalQuantity, b.totalQuantity),
      render: (_, row) =>
        row.totalQuantity === null ? (
          quantityCell(null, row)
        ) : (
          <Typography.Text strong>{row.totalQuantity}</Typography.Text>
        ),
    },
    {
      title: 'Occurrences',
      key: 'occurrences',
      className: 'bom-num',
      align: 'right',
      width: 130,
      sorter: (a, b) => a.occurrences - b.occurrences,
      render: (_, row) => row.occurrences,
    },
    {
      title: 'Lowest level',
      key: 'firstLevel',
      className: 'bom-num',
      align: 'right',
      width: 130,
      sorter: (a, b) => a.firstLevel - b.firstLevel,
      render: (_, row) => row.firstLevel,
    },
    {
      title: 'Used under',
      key: 'parents',
      ellipsis: true,
      render: (_, row) =>
        row.parents.length === 0 ? (
          <Typography.Text type="secondary">—</Typography.Text>
        ) : (
          <Tooltip title={row.parents.join(', ')}>
            <span>{row.parents.join(', ')}</span>
          </Tooltip>
        ),
    },
  ];

  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 12,
          marginBottom: 16,
        }}
      >
        <Typography.Text type="secondary">
          Every distinct part under {revision.part.partNumber} rev {revision.revision}, with how
          many the product takes in total. Read-only — edit the structure on the indented view.
        </Typography.Text>
        <Space size={8} wrap>
          <Space size={4}>
            <Typography.Text>Build quantity</Typography.Text>
            <InputNumber
              min={1}
              max={MAX_BUILD_QUANTITY}
              precision={0}
              value={quantityDraft}
              style={{ width: 110 }}
              /*
                A cleared field keeps the last applied quantity rather than falling back to 1.
                Clearing is what someone does on the way to typing a different number, and a
                table that flashed back to single-unit totals mid-keystroke would be read as
                the answer by whoever happened to glance at it.
              */
              onChange={(value) => {
                if (typeof value === 'number' && Number.isFinite(value)) {
                  setQuantityDraft(Math.round(value));
                }
              }}
            />
            <Hint title="What the build quantity does">
              Multiplies every total by how many finished units you are building, so the list
              becomes something you can order against. It does not change the structure, and it
              is not saved — it is yours for this screen only.
            </Hint>
          </Space>
          <Button
            icon={<DownloadOutlined />}
            href={api.summarizedBomExportUrl(revision.id, buildQuantity)}
          >
            Export CSV
          </Button>
        </Space>
      </div>

      {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} />}

      {effectivityFilterActive && (
        <Alert
          type="info"
          showIcon
          message="The effectivity filter is not applied here"
          description={
            'The date filter on the indented view narrows what that tree shows. This roll-up ' +
            'counts every line in the structure, so the totals below are for the complete ' +
            'product as it currently stands.'
          }
          style={{ marginBottom: 16 }}
        />
      )}

      {/*
        Visible, not behind a hint. These notes are the reasons a total is missing or a branch
        was not expanded — exactly the things someone must see BEFORE they order from this.
      */}
      {data && data.notes.length > 0 && (
        <Alert
          type="warning"
          showIcon
          message="Read before ordering from this list"
          description={
            <ul style={{ margin: 0, paddingInlineStart: 20 }}>
              {data.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          }
          style={{ marginBottom: 16 }}
        />
      )}

      <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
        {rows.length} distinct {rows.length === 1 ? 'part' : 'parts'}
        {data ? ` for ${data.buildQuantity} ${data.buildQuantity === 1 ? 'unit' : 'units'}` : ''}
        {unreconciledCount > 0 ? ` · ${unreconciledCount} with no total` : ''}
        {/*
          Deliberately NOT a sum of the quantities. Adding metres to kilograms to pieces gives
          a figure that means nothing, and a meaningless figure in a totals line gets quoted.
        */}
      </Typography.Paragraph>

      <Table<KeyedRow>
        size="middle"
        rowKey="key"
        columns={columns}
        dataSource={rows}
        loading={loading}
        pagination={false}
        scroll={{ x: 1200 }}
      />
    </div>
  );
}
