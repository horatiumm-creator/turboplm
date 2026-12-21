import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Col,
  Empty,
  Pagination,
  Row,
  Select,
  Space,
  Spin,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ReloadOutlined, SwapOutlined } from '@ant-design/icons';
import * as api from '../api/client';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import ReplacePartModal from '../components/part/ReplacePartModal';
import { Hint } from '../components/Hint';
import type {
  DuplicateGroup,
  DuplicatePartRef,
  DuplicateReport,
  DuplicateSignal,
  RedactedRef,
  Signal,
} from '../api/types';
import { CategoryTag, formatDate } from '../components/meta';

const { Text, Paragraph } = Typography;

/**
 * The duplicate-candidate shortlist.
 *
 * WHAT THIS SCREEN REFUSES TO IMPLY, and the reason it looks the way it does:
 *
 * 1. That anything here can be MERGED (rule DP1). There is no merge call to pair with the
 *    report and there will not be one: merging two parts would rewrite BOM lines, released
 *    structures, as-built genealogy, baselines and the change history that says what shipped —
 *    and the destruction would be invisible afterwards, because the old rows would not be
 *    there to compare against. So there is no Merge button, no "keep this one" control, no
 *    row selection and no bulk action bar. Not even a disabled one: a greyed-out Merge would
 *    read as a permission problem rather than a decision. What the screen offers per part is
 *    what the product actually supports — open it, and start a Replace-across-BOMs, which
 *    previews first, refuses every usage on a released revision and says so.
 *
 * 2. That the first part in a group is "the original". The report deliberately does not say
 *    which part to keep — that depends on what is released, what is used where and what has
 *    shipped. The order is creation order and is labelled "oldest first" and nothing else,
 *    because "Original" in a column header is a recommendation the server never made.
 *
 * 3. That `score` is a measurement. It is a SELECTION — the strength of the strongest signal
 *    that fired, never a sum — so it is never shown alone: the whole published scale
 *    (`signalStrength`) sits beside it, and two weak signals are never allowed to look like
 *    one strong one.
 *
 * 4. That a short list means a clean part master. The report compares manufacturer part
 *    numbers, part names and custom attribute values and nothing else, so `notes` is rendered
 *    at the TOP of the page and also — the easy thing to forget — when the list is EMPTY,
 *    where it is the only thing on screen that says what was compared and what cannot be seen.
 *
 * 5. That a `Restricted` row is a part the reader can open. A redacted part arrives with
 *    `id: null`, keeps its place in the group and is counted in `partCount` / `redactedParts`;
 *    it renders as a plain tag, never a link (rules DP6 / X4b).
 *
 * Signal wording is the server's, verbatim. Each `meaning` sentence states what its signal
 * means AND what it does not, and a shorter label of our own would drop the limit first —
 * "same MPN, different manufacturer" read as a confirmed duplicate is the specific
 * misunderstanding that text exists to prevent. The signal's own name is printed as the
 * server's token for the same reason.
 *
 * Dates: `asOf` and `createdAt` are instants, not business days, so both go through
 * `formatDate`. There is no date-only field on this surface.
 */

const SCORE_IS_A_SELECTION =
  'The score is the strength of the strongest signal that fired, and nothing else — never a ' +
  'sum. Two weak signals do not add up to a strong one: two parts sharing a category and one ' +
  'attribute value are not evidence of anything, and arithmetic that made that look like ' +
  'evidence would put it above a genuine same-manufacturer-part-number duplicate. The whole ' +
  'scale is published on the response and shown beside the score. The minimum-score filter ' +
  'filters on exactly this number.';

const RESTRICTED_PART =
  'You do not have access to this part. It keeps its place in the group and is counted in the ' +
  "group's size — a group that quietly looked smaller than it is would read as a weaker " +
  'candidate than it is — but there is no id here to open. Somebody with access has to look ' +
  'at it.';

const NO_MERGE_HERE =
  'There is no merge action in this product, and that is a decision rather than something ' +
  'missing. Retiring a duplicate goes through Replace across BOMs and the change process, so ' +
  'somebody approved it and the record says who.';

const REPLACE_EXPLANATION =
  'Swaps this part for another on every BOM that uses it. It previews first and writes nothing ' +
  'until you confirm, and usages on released revisions are refused and listed one by one, ' +
  'because a released BOM is the record of what was released. It does NOT delete this part ' +
  'and it will not remove this group from the report: what retires a duplicate is carrying ' +
  'the retirement through the change process.';

const NOT_THE_ORIGINAL =
  'Oldest first, so the order is predictable — and for no other reason. This report does not ' +
  'say which part in a group is the one to keep: that depends on what is released, what is ' +
  'used where and what has shipped, which is a judgement for the people making the change.';

/** Strength 4 is very nearly proof; strength 1 is barely a hint. Keyed by the published number. */
const STRENGTH_COLOUR: Record<number, string> = {
  4: 'volcano',
  3: 'orange',
  2: 'gold',
  1: 'default',
};

const strengthColour = (strength: number) => STRENGTH_COLOUR[strength] ?? 'default';

/** Non-zero caps and restricted counts are worth an eye, never a different size (rule DP4). */
const warnIfAny = (n: number) => (n > 0 ? { color: '#faad14' } : undefined);

type GroupPart = DuplicatePartRef | RedactedRef;

/**
 * One row of a group's parts table.
 *
 * The row is a wrapper rather than the bare union so that every column has to narrow
 * `row.part` explicitly before it reads `name`, `category`, `uom` or `createdAt` — none of
 * which EXIST on a redacted ref (they are absent, not null).
 */
interface PartRow {
  key: string;
  part: GroupPart;
}

/**
 * Rule DP6 / X4b — narrowed with `'redacted' in part`, never on the truthiness of `part.id`.
 * A real id behind a 'Restricted' label is exactly the failure those rules name, and `id: null`
 * means a `<Link to={`/parts/null`}>` is what truthiness-checking produces.
 */
function partNumberCell(part: GroupPart): ReactNode {
  if ('redacted' in part) {
    return (
      <Tooltip title={RESTRICTED_PART}>
        <Tag>Restricted</Tag>
      </Tooltip>
    );
  }
  return <Link to={`/parts/${part.id}`}>{part.partNumber}</Link>;
}

/** The published scale, strongest first. Taken from the response — never a local table. */
function signalsByStrength(scale: Record<DuplicateSignal, number>): DuplicateSignal[] {
  return (Object.keys(scale) as DuplicateSignal[]).sort((a, b) => scale[b] - scale[a]);
}

/**
 * One signal that fired on a group: its own strength, its own match count, its own examples
 * and its own `meaning` sentence, rendered verbatim and never collapsed into the score
 * (rule DP2).
 */
function SignalCard({ entry }: { entry: Signal }) {
  return (
    <Card size="small" type="inner">
      <Space direction="vertical" size={6} style={{ width: '100%' }}>
        <Space size={8} wrap>
          {/* The server's own token for the signal. A friendlier label of ours would be a
              second, shorter claim competing with the sentence below it. */}
          <Tag color={strengthColour(entry.strength)} style={{ marginInlineEnd: 0 }}>
            <Text code style={{ fontSize: 12 }}>
              {entry.signal}
            </Text>
          </Tag>
          <Text type="secondary">
            strength {entry.strength} · {entry.matches}{' '}
            {entry.matches === 1 ? 'match' : 'matches'}
          </Text>
        </Space>

        {/* Verbatim. It states the signal's LIMIT, which is the half a shorter label drops. */}
        <Paragraph style={{ marginBottom: 0 }}>{entry.meaning}</Paragraph>

        {entry.examples.length > 0 ? (
          <Space size={6} wrap>
            <Text type="secondary">What matched:</Text>
            {entry.examples.map((example) => (
              <Tag key={example} style={{ marginInlineEnd: 0 }}>
                <Text code style={{ fontSize: 12 }}>
                  {example}
                </Text>
              </Tag>
            ))}
            {entry.matches > entry.examples.length && (
              <Text type="secondary">
                and {entry.matches - entry.examples.length} more — up to three are shown
              </Text>
            )}
          </Space>
        ) : (
          <Text type="secondary">
            No example can be shown for this signal: an example is only taken from a match
            holding a part you may read, so a label here is never a fact about a part you may
            not see.
          </Text>
        )}

        {entry.redactedMatches > 0 && (
          <Text type="warning">
            {entry.redactedMatches} further{' '}
            {entry.redactedMatches === 1 ? 'match holds' : 'matches hold'} only parts you may not
            read. {entry.redactedMatches === 1 ? 'It is' : 'They are'} counted here and named
            nowhere.
          </Text>
        )}
      </Space>
    </Card>
  );
}

/**
 * One candidate group. A card rather than an expandable table row, because every signal's
 * sentence has to be visible without a click: a group whose evidence is behind "show more"
 * invites the reader to act on the score alone, which is the one number that cannot carry
 * this report on its own.
 */
function GroupCard({
  group,
  scale,
  ordering,
  canEdit,
  onReplace,
}: {
  group: DuplicateGroup;
  scale: Record<DuplicateSignal, number>;
  ordering: string[];
  canEdit: boolean;
  onReplace: (part: DuplicatePartRef) => void;
}) {
  const rows: PartRow[] = group.parts.map((part, index) => ({
    key: 'redacted' in part ? `restricted-${index}` : String(part.id),
    part,
  }));

  // `ordering` is published so the precedence is visible — with no composite score to sort by,
  // a reader who cannot see why a group sits where it does cannot argue with the order either.
  const sortKeyValues: Record<string, number> = { ...group.sortKey };
  const orderingLine = ordering
    .map((key) => `${key} ${sortKeyValues[key] ?? '—'}`)
    .join(' · ');

  const columns: ColumnsType<PartRow> = [
    {
      title: 'Part number',
      key: 'partNumber',
      width: 160,
      render: (_, row) => partNumberCell(row.part),
    },
    {
      title: 'Name',
      key: 'name',
      width: 220,
      render: (_, row) =>
        'redacted' in row.part ? (
          <Text type="secondary">Restricted</Text>
        ) : (
          row.part.name
        ),
    },
    {
      title: 'Description',
      key: 'description',
      ellipsis: true,
      render: (_, row) =>
        'redacted' in row.part ? (
          <Text type="secondary">—</Text>
        ) : (
          row.part.description ?? <Text type="secondary">—</Text>
        ),
    },
    {
      title: 'Category',
      key: 'category',
      width: 130,
      render: (_, row) =>
        'redacted' in row.part ? (
          <Text type="secondary">—</Text>
        ) : (
          <CategoryTag category={row.part.category} />
        ),
    },
    {
      title: 'UoM',
      key: 'uom',
      width: 80,
      render: (_, row) =>
        'redacted' in row.part ? <Text type="secondary">—</Text> : row.part.uom,
    },
    {
      title: 'Created',
      key: 'createdAt',
      width: 160,
      // An instant, not a business day — `formatDate`, and the order it establishes is
      // "oldest first" and nothing more.
      render: (_, row) =>
        'redacted' in row.part ? (
          <Text type="secondary">—</Text>
        ) : (
          formatDate(row.part.createdAt)
        ),
    },
    {
      title: '',
      key: 'actions',
      width: 190,
      render: (_, row) => {
        if ('redacted' in row.part) {
          return (
            <Tooltip title={RESTRICTED_PART}>
              <Text type="secondary">No action available</Text>
            </Tooltip>
          );
        }
        if (!canEdit) return null;
        const part = row.part;
        return (
          <Tooltip title={REPLACE_EXPLANATION}>
            <Button size="small" icon={<SwapOutlined />} onClick={() => onReplace(part)}>
              Replace across BOMs
            </Button>
          </Tooltip>
        );
      },
    },
  ];

  return (
    <Card
      size="small"
      title={
        <Space size={10} wrap>
          <Tooltip
            title={
              <>
                {SCORE_IS_A_SELECTION}
                <br />
                <br />
                {signalsByStrength(scale).map((signal) => (
                  <div key={signal}>
                    {signal} = {scale[signal]}
                  </div>
                ))}
              </>
            }
          >
            <Text strong>Score {group.score}</Text>
          </Tooltip>
          <Text type="secondary">
            strongest signal that fired, on the {signalsByStrength(scale).length}-point scale
            below
          </Text>
          <Tag color={strengthColour(group.score)} style={{ marginInlineEnd: 0 }}>
            <Text code style={{ fontSize: 12 }}>
              {group.strongestSignal}
            </Text>
          </Tag>
        </Space>
      }
      extra={
        <Space size={12} wrap>
          <Text type="secondary">
            {group.partCount} {group.partCount === 1 ? 'part' : 'parts'}
          </Text>
          <Text type={group.redactedParts > 0 ? 'warning' : 'secondary'}>
            {group.redactedParts} restricted
          </Text>
          <Text type="secondary">
            {group.signals.length} {group.signals.length === 1 ? 'signal' : 'signals'}
          </Text>
        </Space>
      }
    >
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        <Table<PartRow>
          size="small"
          rowKey="key"
          columns={columns}
          dataSource={rows}
          pagination={false}
          scroll={{ x: 1060 }}
          title={() => (
            <Space direction="vertical" size={0}>
              <Text strong>Parts in this group — oldest first</Text>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {NOT_THE_ORIGINAL} {NO_MERGE_HERE}
              </Text>
            </Space>
          )}
        />

        <div>
          <Text strong>Every signal that fired</Text>
          <Space direction="vertical" size={8} style={{ width: '100%', marginTop: 8 }}>
            {group.signals.map((entry) => (
              <SignalCard key={entry.signal} entry={entry} />
            ))}
          </Space>
        </div>

        <Text type="secondary" style={{ fontSize: 12 }}>
          Sorted by {orderingLine}
        </Text>
      </Space>
    </Card>
  );
}

export default function DuplicateParts() {
  // ---- hooks, all of them, before anything that can return (house rule 5) ----------------
  const { message } = AntdApp.useApp();
  const { user } = useAuth();
  const canEdit = user?.role !== 'VIEWER';

  const [report, setReport] = useState<DuplicateReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [minScore, setMinScore] = useState(1);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [replaceTarget, setReplaceTarget] = useState<{ id: number; partNumber: string } | null>(
    null
  );
  const reqId = useRef(0);

  const load = useCallback(async () => {
    const id = ++reqId.current;
    setLoading(true);
    try {
      const res = await api.getDuplicateParts({ minScore, page, pageSize });
      if (reqId.current !== id) return; // a newer request has superseded this one
      setReport(res);
      setError(null);
    } catch (err) {
      if (reqId.current !== id) return;
      /*
       * "Could not load" and "nothing recorded" must not look alike (house rule 3). The report
       * is CLEARED on a failure rather than left on screen: a stale shortlist under a fresh
       * error reads as the current answer, and the server's own sentence is what gets shown.
       */
      setReport(null);
      setError(
        err instanceof ApiError
          ? err.message
          : 'The duplicate-candidate report could not be loaded.'
      );
    } finally {
      if (reqId.current === id) setLoading(false);
    }
  }, [minScore, page, pageSize]);

  useEffect(() => {
    void load();
  }, [load]);

  // ---- derived, after the hooks ----------------------------------------------------------
  const counts = report?.counts;
  const scale = report?.signalStrength;

  /*
   * `meaning` travels with each signal on each group, so the page-level per-signal summary
   * borrows the first sentence it has actually been sent rather than keeping a string table of
   * its own. When no group on this page fired a signal, that signal's card carries no sentence
   * and claims nothing.
   */
  const meaningBySignal = new Map<DuplicateSignal, string>();
  report?.items.forEach((group) =>
    group.signals.forEach((entry) => {
      if (!meaningBySignal.has(entry.signal)) meaningBySignal.set(entry.signal, entry.meaning);
    })
  );

  const filtering = minScore > 1;
  const emptyButPaged = report !== null && report.items.length === 0 && report.total > 0;

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Space
        style={{ width: '100%', justifyContent: 'space-between', alignItems: 'center' }}
        wrap
      >
        <Typography.Title level={3} style={{ margin: 0 }}>
          Duplicate part candidates
        </Typography.Title>
        <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
          Refresh
        </Button>
      </Space>

      {/*
        That this page proposes rather than merges, and that nothing on it is stored.
        It is in the `finding-duplicate-parts` help article — which says it at more length,
        under "There is no merge button, and there will not be one" — and the header's help
        button offers that article on this route.
      */}

      {/*
        `notes` at the TOP, every entry, each as its own alert and never behind a "show more"
        (house rule 2). The first entry is the no-merge statement; the rest say what the
        detection cannot see and which caps were hit. A screen that moved these to the bottom
        would report an incomplete answer as a complete one.
      */}
      {report?.notes.map((note) => (
        <Alert
          key={note}
          type="info"
          showIcon
          message={<span style={{ whiteSpace: 'pre-wrap' }}>{note}</span>}
        />
      ))}

      <Card size="small">
        <Space size={16} wrap>
          <Space size={8}>
            <Text>Minimum score</Text>
            <Select<number>
              style={{ width: 90 }}
              value={minScore}
              onChange={(value) => {
                setMinScore(value);
                setPage(1);
              }}
              options={[1, 2, 3, 4].map((value) => ({ value, label: String(value) }))}
            />
          </Space>
          {filtering ? (
            <Text type="warning">
              Filtering: only groups whose strongest signal is {minScore} or more are listed.{' '}
              {counts ? counts.belowMinScore : 0} further{' '}
              {counts && counts.belowMinScore === 1 ? 'group was' : 'groups were'} found and
              excluded by it — set this back to 1 to see them.
            </Text>
          ) : (
            <Text type="secondary">
              Every group is listed, down to the weakest signal. Raise this to see only the
              stronger evidence.
            </Text>
          )}
          {report && (
            <Text type="secondary">Computed on this request at {formatDate(report.asOf)}</Text>
          )}
        </Space>
      </Card>

      {/* Loading, error and empty are three different screens, not one (house rule 3). */}
      {loading && !report && !error && (
        <div style={{ textAlign: 'center', padding: 48 }}>
          <Spin />
        </div>
      )}

      {error && (
        <Alert
          type="error"
          showIcon
          message="The duplicate-candidate report could not be loaded"
          description={
            <Space direction="vertical" size={8}>
              <Text>{error}</Text>
              <Text type="secondary">
                This is a failure to ask, not an answer. It says nothing either way about
                whether there are duplicate candidates.
              </Text>
              <Button size="small" onClick={() => void load()}>
                Try again
              </Button>
            </Space>
          }
        />
      )}

      {report && counts && scale && (
        <>
          {/*
            Equal weight, same row, same size (house rule 4 / rule DP4). Every cap is a count
            on the response and each one changes what the list means; a cap shown smaller than
            the headline is a cap the reader skips.
          */}
          <Row gutter={[16, 16]}>
            <Col xs={12} sm={8} lg={6}>
              <Card size="small">
                <Statistic title="Candidate groups" value={counts.groups} />
                <Text type="secondary" style={{ fontSize: 12 }}>
                  Matching this minimum score, not the number on this page
                </Text>
              </Card>
            </Col>
            {filtering && (
              <Col xs={12} sm={8} lg={6}>
                <Card size="small">
                  <Statistic
                    title="Excluded by minimum score"
                    value={counts.belowMinScore}
                    valueStyle={warnIfAny(counts.belowMinScore)}
                  />
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    Strongest signal below {minScore} — the filter cannot hide its own effect
                  </Text>
                </Card>
              </Col>
            )}
            <Col xs={12} sm={8} lg={6}>
              <Card size="small">
                <Statistic
                  title="Groups of restricted parts only"
                  value={counts.fullyRestrictedGroups}
                  valueStyle={warnIfAny(counts.fullyRestrictedGroups)}
                />
                <Text type="secondary" style={{ fontSize: 12 }}>
                  Counted, not listed — there is nothing in them you could act on, and leaving
                  them out in silence would make &ldquo;no duplicates&rdquo; depend on who is
                  asking
                </Text>
              </Card>
            </Col>
            <Col xs={12} sm={8} lg={6}>
              <Card size="small">
                <Statistic
                  title="Over-broad matches excluded"
                  value={counts.overBroadMatches}
                  valueStyle={warnIfAny(counts.overBroadMatches)}
                />
                <Text type="secondary" style={{ fontSize: 12 }}>
                  Shared by too many parts to be a duplicate — a naming convention or a common
                  attribute value
                </Text>
              </Card>
            </Col>
            <Col xs={12} sm={8} lg={6}>
              <Card size="small">
                <Statistic
                  title="Over-large groups excluded"
                  value={counts.overLargeGroups}
                  valueStyle={warnIfAny(counts.overLargeGroups)}
                />
                <Text type="secondary" style={{ fontSize: 12 }}>
                  Signals chain, and past a size the chain stops being a claim that these are
                  all one thing
                </Text>
              </Card>
            </Col>
            <Col xs={12} sm={8} lg={6}>
              <Card size="small">
                <Statistic
                  title="Matches scanned"
                  value={counts.matchesScanned}
                  valueStyle={report.truncated ? { color: '#faad14' } : undefined}
                  suffix={
                    <Text type="secondary" style={{ fontSize: 16 }}>
                      of {counts.matchesWithinCap}
                    </Text>
                  }
                />
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {report.truncated
                    ? 'The scan cap was reached. Matches are read strongest signal first, so ' +
                      'the same-manufacturer-part-number matches are all in and what was left ' +
                      'behind is the weakest end — there may be further groups not shown.'
                    : 'Every match within the caps was read, so no group was missed for want ' +
                      'of scanning.'}
                </Text>
              </Card>
            </Col>
          </Row>

          {/*
            The four signals, reported separately and never collapsed into one number
            (rule DP2). `matchesBySignal` is a count over ALL matches, so it stays complete
            even when the scan cap above was reached.
          */}
          <Card size="small" title="Signals, counted separately">
            <Row gutter={[16, 16]}>
              {signalsByStrength(scale).map((signal) => {
                const meaning = meaningBySignal.get(signal);
                const value = (
                  <Card size="small" type="inner">
                    <Statistic
                      title={
                        <Text code style={{ fontSize: 12 }}>
                          {signal}
                        </Text>
                      }
                      value={counts.matchesBySignal[signal]}
                    />
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      matches · {counts.groupsBySignal[signal]}{' '}
                      {counts.groupsBySignal[signal] === 1 ? 'group' : 'groups'} · strength{' '}
                      {scale[signal]}
                    </Text>
                  </Card>
                );
                return (
                  <Col key={signal} xs={24} sm={12} lg={6}>
                    {meaning ? <Tooltip title={meaning}>{value}</Tooltip> : value}
                  </Col>
                );
              })}
            </Row>
            {/*
              Two of these three sentences stay. The first is the correction that stops two
              weak signals reading as one strong one — rule DP3 says the score is never shown
              alone, and a reader who takes it for a sum merges parts that should not be
              merged, so it does not go behind a hover. The ordering is live: the server
              decides it and it changes with the report. What moved is the middle sentence,
              which only told the reader where to look next — true on every visit, needed on
              the first.
            */}
            <Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>
              <Tooltip title={SCORE_IS_A_SELECTION}>
                <Text underline>A group&rsquo;s score</Text>
              </Tooltip>{' '}
              is the strength of the strongest of these that fired — a selection, never a sum.
              Groups are ordered by {report.ordering.join(', then ')}.
              <Hint title="Where each signal is explained">
                Each signal&rsquo;s own sentence, saying what it means and what it does not, is
                on every group it fired on.
              </Hint>
            </Paragraph>
          </Card>

          {report.items.length > 0 ? (
            <Space direction="vertical" size="middle" style={{ width: '100%' }}>
              {report.items.map((group) => (
                <GroupCard
                  // Groups are disjoint sets of parts, so the lowest part id this caller may
                  // read belongs to exactly one of them.
                  key={group.sortKey.lowestVisiblePartId}
                  group={group}
                  scale={scale}
                  ordering={report.ordering}
                  canEdit={canEdit}
                  onReplace={(part) =>
                    setReplaceTarget({ id: part.id, partNumber: part.partNumber })
                  }
                />
              ))}
            </Space>
          ) : (
            /*
              The empty state. "No duplicate candidates found" on its own is the misleading
              version of this answer — the notes above say what was compared and what cannot be
              seen, and this repeats the part a reader standing in front of an empty page needs
              to hear.
            */
            <Card>
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  <Space direction="vertical" size={8} style={{ maxWidth: 720 }}>
                    <Text strong>
                      {emptyButPaged
                        ? `No groups on page ${report.page} — there are ${report.total} in total.`
                        : 'No duplicate candidates were found, which is not evidence that the part master is clean.'}
                    </Text>
                    {emptyButPaged ? (
                      <Text type="secondary">
                        The page is past the end of the list. Go back to the first page.
                      </Text>
                    ) : (
                      <Text type="secondary">
                        What was compared: manufacturer part numbers, part names and custom
                        attribute values, and nothing else. Names match only after
                        normalisation and then exactly, with no fuzzy distance — two names
                        differing by one character do not match. A part with no AML rows and a
                        name nothing else shares will never appear here however many times it
                        has been entered.
                      </Text>
                    )}
                    {!emptyButPaged && filtering && (
                      <Text type="warning">
                        The minimum score is {minScore}, and {counts.belowMinScore}{' '}
                        {counts.belowMinScore === 1 ? 'group was' : 'groups were'} excluded by
                        it. Set it back to 1 before reading this as empty.
                      </Text>
                    )}
                    {!emptyButPaged && counts.fullyRestrictedGroups > 0 && (
                      <Text type="warning">
                        {counts.fullyRestrictedGroups}{' '}
                        {counts.fullyRestrictedGroups === 1 ? 'group holds' : 'groups hold'} only
                        parts you do not have access to.{' '}
                        {counts.fullyRestrictedGroups === 1 ? 'It is' : 'They are'} counted and
                        not listed, so this page is empty for you and not for everybody.
                      </Text>
                    )}
                    {!emptyButPaged &&
                      (report.truncated ||
                        counts.overBroadMatches > 0 ||
                        counts.overLargeGroups > 0) && (
                        <Text type="warning">
                          Caps were reached on this request — see the notes above. Matches
                          scanned {counts.matchesScanned} of {counts.matchesWithinCap};{' '}
                          {counts.overBroadMatches} over-broad{' '}
                          {counts.overBroadMatches === 1 ? 'match' : 'matches'} and{' '}
                          {counts.overLargeGroups} over-large{' '}
                          {counts.overLargeGroups === 1 ? 'group' : 'groups'} were excluded from
                          the grouping.
                        </Text>
                      )}
                  </Space>
                }
              />
            </Card>
          )}

          <Pagination
            align="end"
            current={report.page}
            pageSize={report.pageSize}
            total={report.total}
            showSizeChanger
            pageSizeOptions={[20, 50, 100]}
            showTotal={(total, range) =>
              `${range[0]}-${range[1]} of ${total} candidate groups` +
              (report.truncated ? ' found before the match cap was reached' : '')
            }
            onChange={(nextPage, nextSize) => {
              setPage(nextSize !== pageSize ? 1 : nextPage);
              setPageSize(nextSize);
            }}
          />
        </>
      )}

      {/*
        The one action this page starts, and it is not a resolution: it previews, it refuses
        released revisions, and it leaves this report saying exactly what it said before.
      */}
      {replaceTarget && (
        <ReplacePartModal
          partId={replaceTarget.id}
          partNumber={replaceTarget.partNumber}
          open
          onClose={() => setReplaceTarget(null)}
          onReplaced={() => {
            void load();
            message.info(
              'Replaced where it was allowed. The part still exists, so its group is still ' +
                'listed here — retiring a duplicate is carried through the change process.'
            );
          }}
        />
      )}
    </Space>
  );
}
