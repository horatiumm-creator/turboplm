import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Alert,
  App as AntdApp,
  Button,
  Collapse,
  Empty,
  Skeleton,
  Space,
  Timeline,
  Tooltip,
  Typography,
  theme,
} from 'antd';
import type { ReactNode } from 'react';
import type { TimelineItemProps } from 'antd';
import {
  AuditOutlined,
  BranchesOutlined,
  CheckCircleOutlined,
  CheckSquareOutlined,
  DeleteOutlined,
  FileSearchOutlined,
  FlagOutlined,
  HistoryOutlined,
  MessageOutlined,
  NodeIndexOutlined,
  PlusCircleOutlined,
  ReloadOutlined,
  RocketOutlined,
  RollbackOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons';
import * as api from '../api/client';
import { ApiError } from '../api/client';
import type { ActivityEntry, ActivityKind, CollabSubject } from '../api/types';
import { formatDate } from './meta';

/**
 * Named tones rather than literal colours so light and dark both come out of antd's token
 * system. The palette entries (`cyan6`, `purple6`) are derived per algorithm, unlike the bare
 * seed colours, so they stay legible when the theme flips under us.
 */
type Tone = 'info' | 'success' | 'warning' | 'muted' | 'purple' | 'cyan' | 'geekblue';

interface KindMeta {
  /** What happened, in the fewest words that still distinguish it from its neighbours. */
  label: string;
  icon: ReactNode;
  tone: Tone;
}

/**
 * Every kind gets its own icon, so a comment, a release and a gate pass are told apart at a
 * glance without reading the summary. Tone groups them — creations blue-ish, things that
 * completed green, a decision amber, the quiet bookkeeping grey — and the icon carries the
 * distinction within a group, because colour alone cannot separate thirteen kinds and is the
 * first thing lost to colour blindness and to a greyscale print.
 */
const KIND_META: Record<ActivityKind, KindMeta> = {
  SUBJECT_CREATED: { label: 'Created', icon: <PlusCircleOutlined />, tone: 'geekblue' },
  AUDIT: { label: 'Change recorded', icon: <FileSearchOutlined />, tone: 'muted' },
  COMMENT: { label: 'Comment', icon: <MessageOutlined />, tone: 'info' },
  COMMENT_REPLY: { label: 'Reply', icon: <RollbackOutlined />, tone: 'info' },
  COMMENT_WITHDRAWN: { label: 'Comment withdrawn', icon: <DeleteOutlined />, tone: 'muted' },
  REVISION_CREATED: { label: 'Revision created', icon: <BranchesOutlined />, tone: 'geekblue' },
  REVISION_RELEASED: { label: 'Revision released', icon: <CheckCircleOutlined />, tone: 'success' },
  STAGE_CHANGED: { label: 'Stage changed', icon: <NodeIndexOutlined />, tone: 'cyan' },
  ECN_APPROVED: { label: 'Change approved', icon: <SafetyCertificateOutlined />, tone: 'success' },
  ECN_RELEASED: { label: 'Change released', icon: <RocketOutlined />, tone: 'success' },
  ECN_REVIEW: { label: 'Review decision', icon: <AuditOutlined />, tone: 'warning' },
  ECR_RESOLVED: { label: 'Request resolved', icon: <CheckSquareOutlined />, tone: 'purple' },
  PHASE_PASSED: { label: 'Gate passed', icon: <FlagOutlined />, tone: 'cyan' },
};

/**
 * For a `kind` this build has never heard of. The wire enum can grow ahead of the bundle a
 * browser is still running, and an unknown kind must render as an entry of unknown type — the
 * summary is the part that matters — rather than throw the whole timeline away.
 */
const UNKNOWN_KIND: KindMeta = {
  label: 'Activity',
  icon: <HistoryOutlined />,
  tone: 'muted',
};

const DEFAULT_LIMIT = 25;

/** Union, order-preserving: page two's note is as true as page one's and must not evict it. */
function mergeNotes(previous: string[], incoming: string[]): string[] {
  const seen = new Set(previous);
  return [...previous, ...incoming.filter((note) => !seen.has(note))];
}

/** Only in-app paths go through the router; an absolute URL would be swallowed by it. */
function EntryLink({ to, children }: { to: string; children: ReactNode }) {
  if (/^https?:\/\//i.test(to)) {
    return (
      <a href={to} target="_blank" rel="noreferrer noopener">
        {children}
      </a>
    );
  }
  return <Link to={to}>{children}</Link>;
}

/**
 * What has happened to one object, newest first, merged from the audit trail, the thread, the
 * revisions, the ECN transitions, the review decisions and the phase passes.
 *
 * Mounted on five different pages inside five different containers, so it brings no Card and
 * no width of its own, fetches for itself and reports its own failures.
 *
 * The one rule it holds to: an incomplete answer must never look like a complete one. The feed
 * states its gaps in `notes` and its cut in `nextBefore`; both are rendered, because a
 * timeline that quietly drops a source reads as "nothing happened", which is the single thing
 * it must never say falsely.
 */
export default function ActivityTimeline({
  subject,
  id,
  /**
   * Optional, added with a default: bump it to refetch. A comment posted by the thread on the
   * same page becomes an entry here, and without this the parent has no way to say so.
   */
  refreshKey = 0,
  /** Optional, added with a default: a narrow side column can ask for a shorter first page. */
  limit = DEFAULT_LIMIT,
}: {
  subject: CollabSubject;
  id: number;
  refreshKey?: number;
  limit?: number;
}) {
  const { message } = AntdApp.useApp();
  const { token } = theme.useToken();

  const [entries, setEntries] = useState<ActivityEntry[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  /**
   * A cursor that came back pointing at itself. Paging on it again would fetch the same page
   * for ever, so the button goes away — but the list must then say it stopped at a limit, not
   * that it reached the beginning.
   */
  const [cursorStalled, setCursorStalled] = useState(false);

  const tones: Record<Tone, string> = useMemo(
    () => ({
      info: token.colorInfo,
      success: token.colorSuccess,
      warning: token.colorWarning,
      muted: token.colorTextTertiary,
      purple: token.purple6,
      cyan: token.cyan6,
      geekblue: token.geekblue6,
    }),
    [token]
  );

  /**
   * Drop the previous object's rows the instant the identity changes. A route change swaps
   * `id` underneath a mounted timeline, and holding the old list until the new answer lands
   * would attribute one item's history to another.
   */
  useEffect(() => {
    setEntries([]);
    setNotes([]);
    setNextBefore(null);
    setError(null);
    setMoreError(null);
    setCursorStalled(false);
  }, [subject, id]);

  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setError(null);
    setMoreError(null);
    try {
      const feed = await api.getActivity(subject, id, { limit });
      // Drop stale responses: an older request must not overwrite a newer one.
      if (requestRef.current !== requestId) return;
      setEntries(feed.entries);
      setNotes(feed.notes);
      setNextBefore(feed.nextBefore);
      setCursorStalled(false);
    } catch (err) {
      if (requestRef.current !== requestId) return;
      const text = err instanceof ApiError ? err.message : 'Could not load the history';
      // Both: the toast is how the rest of the app announces a failure, and the inline alert
      // is what keeps the empty list from being read as an empty history after it fades.
      setError(text);
      setEntries([]);
      setNotes([]);
      setNextBefore(null);
      message.error(text);
    } finally {
      if (requestRef.current === requestId) setLoading(false);
    }
  }, [subject, id, limit, message]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const loadMore = async () => {
    if (nextBefore === null) return;
    const cursor = nextBefore;
    const requestId = ++requestRef.current;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const feed = await api.getActivity(subject, id, { limit, before: cursor });
      if (requestRef.current !== requestId) return;
      setEntries((prev) => [...prev, ...feed.entries]);
      setNotes((prev) => mergeNotes(prev, feed.notes));
      if (feed.nextBefore !== null && feed.nextBefore === cursor) {
        setCursorStalled(true);
      } else {
        setNextBefore(feed.nextBefore);
      }
    } catch (err) {
      if (requestRef.current !== requestId) return;
      const text = err instanceof ApiError ? err.message : 'Could not load earlier activity';
      // Kept inline and the rows kept on screen: what failed is the next page, not the page
      // already read, and clearing it would lose history the user can see is there.
      setMoreError(text);
      message.error(text);
    } finally {
      if (requestRef.current === requestId) setLoadingMore(false);
    }
  };

  const items: TimelineItemProps[] = entries.map((entry, index) => {
    const meta = KIND_META[entry.kind] ?? UNKNOWN_KIND;
    const colour = tones[meta.tone];
    return {
      // Entries carry no id of their own, and appending never reorders what is already shown.
      key: `${entry.at}|${entry.kind}|${index}`,
      color: colour,
      dot: <span style={{ color: colour, fontSize: 16 }}>{meta.icon}</span>,
      children: (
        <Space direction="vertical" size={2} style={{ display: 'flex', paddingBottom: 4 }}>
          <Space size={8} wrap>
            <Typography.Text strong style={{ fontSize: 13 }}>
              {meta.label}
            </Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {formatDate(entry.at)}
            </Typography.Text>
            {entry.actor ? (
              <Typography.Text style={{ fontSize: 12 }}>{entry.actor.name}</Typography.Text>
            ) : (
              /*
                No person is recorded for this entry — a released revision carries a date and
                nothing else. Said plainly rather than filled in with "system" or the viewer,
                either of which would name somebody who did not do it.
              */
              <Tooltip title="The source of this entry records no user">
                <Typography.Text type="secondary" italic style={{ fontSize: 12 }}>
                  no recorded user
                </Typography.Text>
              </Tooltip>
            )}
          </Space>
          {entry.link ? (
            <EntryLink to={entry.link}>{entry.summary}</EntryLink>
          ) : (
            <Typography.Text>{entry.summary}</Typography.Text>
          )}
          {/*
            `detail` is OPTIONAL — absent on most entries and withheld from everyone but an
            ADMIN on an audit row — so it is narrowed, never assumed. It is a plain string that
            may be cut off with a literal '…[truncated]' and may not be valid JSON, so it is
            printed verbatim behind a disclosure: parsing it would throw on exactly the rows an
            administrator opened it to read.
          */}
          {entry.detail !== undefined && (
            <Collapse
              ghost
              size="small"
              style={{ marginLeft: -16 }}
              items={[
                {
                  key: 'detail',
                  label: (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {entry.kind === 'AUDIT' ? 'Recorded request' : 'Full text'}
                    </Typography.Text>
                  ),
                  children: (
                    <pre
                      style={{
                        margin: 0,
                        fontSize: 12,
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word',
                      }}
                    >
                      {entry.detail}
                    </pre>
                  ),
                },
              ]}
            />
          )}
        </Space>
      ),
    };
  });

  const canLoadMore = nextBefore !== null && !cursorStalled;

  // The initial read failed outright. This is the one state that must not look like an empty
  // history: we do not know what is here, and saying nothing happened would be a guess.
  if (error !== null && entries.length === 0) {
    return (
      <Alert
        type="error"
        showIcon
        message="Could not read this item's history"
        description={
          <Space direction="vertical" size={8} style={{ display: 'flex' }}>
            <Typography.Text>{error}</Typography.Text>
            <Typography.Text type="secondary">
              This is a failure to read the history, not an empty history.
            </Typography.Text>
            <Button size="small" icon={<ReloadOutlined />} onClick={() => void load()}>
              Try again
            </Button>
          </Space>
        }
      />
    );
  }

  if (loading && entries.length === 0) {
    return <Skeleton active paragraph={{ rows: 4 }} />;
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 4 }}>
        <Button
          type="text"
          size="small"
          icon={<ReloadOutlined />}
          loading={loading}
          onClick={() => void load()}
        >
          Refresh
        </Button>
      </div>

      {/*
        `notes` is the feed telling us in words what it could not do — a source that threw, a
        cap it hit, edits no query can reach from here. Shown above the entries, because the
        entries are what the gap applies to.
      */}
      {notes.length > 0 && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="Some of this history could not be read"
          description={
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          }
        />
      )}

      {entries.length === 0 ? (
        /*
          Nothing came back and nothing was reported missing, which is the only circumstance
          in which "nothing has happened" is a true statement. The `notes` branch above has
          already said otherwise when it is not.
        */
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={
            notes.length > 0
              ? 'No entries could be read for this item'
              : 'Nothing has happened to this item yet'
          }
        />
      ) : (
        <Timeline items={items} />
      )}

      {moreError !== null && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="Could not load earlier activity"
          description={moreError}
        />
      )}

      {entries.length > 0 &&
        (canLoadMore ? (
          <Button
            size="small"
            icon={<HistoryOutlined />}
            loading={loadingMore}
            onClick={() => void loadMore()}
          >
            Load earlier activity
          </Button>
        ) : nextBefore === null ? (
          /*
            The end of the list says which end it is, rather than just stopping. Two separate
            claims, kept separate: the feed said there is nothing earlier, while `notes` may
            still report a source missing from every page — a gap in what was merged, not in
            how far back we got.
          */
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {notes.length > 0
              ? 'This is the beginning of the history that could be read.'
              : 'This is the beginning of the recorded history.'}
          </Typography.Text>
        ) : (
          // Still a cursor, but following it would loop. Not the beginning, and not called it.
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            Earlier entries exist but could not be loaded.
          </Typography.Text>
        ))}
    </div>
  );
}
