import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Alert,
  App as AntdApp,
  Avatar,
  Button,
  Empty,
  Mentions,
  Popconfirm,
  Space,
  Spin,
  Tooltip,
  Typography,
  theme,
} from 'antd';
import { DeleteOutlined, DownOutlined, EditOutlined, ReloadOutlined } from '@ant-design/icons';
import * as api from '../api/client';
import { ApiError } from '../api/client';
import type { CollabSubject, CommentDetail, UnresolvedMention, UserSummary } from '../api/types';
import { announceWatchChange } from './watchBus';
import { formatDate } from './meta';

/**
 * The discussion on one object — parts, ECNs, ECRs, projects and requirements all carry the
 * same thread, so this is one component taking the subject as a value rather than five
 * near-copies.
 *
 * Self-contained on purpose: it fetches its own page, owns its own loading and error states and
 * makes no assumption about the width it is given. It sits beside other content on five
 * different pages, so it takes no layout props and wraps rather than scrolling sideways.
 *
 * Three things here are not obvious and are worth stating once:
 *
 * 1. Permission is never recomputed. Every Edit and Delete button is driven by the `canEdit` /
 *    `canDelete` the server attached to that comment. The server has already weighed authorship
 *    against role; a second opinion computed from `user.role` would be a different rule that
 *    drifts from it the first time either side changes.
 * 2. A delete is a tombstone, not a removal. The row keeps its place with its author and its
 *    timestamp and says the comment was withdrawn — which is what makes the replies underneath
 *    it still read as answers to something.
 * 3. A cut thread says it is cut, three ways, because the server states it three ways: more
 *    roots (`nextAfter`), more replies under one root (`moreReplies`) and what the cut means in
 *    words (`notes`). None of them is hidden behind a hover.
 */

type MentionOption = { value: string; label: ReactNode; key: string };

/** One root's reply level, once the reader has asked for it with `parentId`. */
interface ReplyLevel {
  replies: CommentDetail[];
  /** Cursor to continue this level, or null when there is nothing to continue from. */
  nextAfter: number | null;
  /**
   * Whether replies exist beyond the ones held here. Tracked separately from `nextAfter` rather
   * than derived from it: a level seeded from the root page's inline replies knows from
   * `moreReplies` that there are more while holding no cursor at all, and deriving "more" from
   * a null cursor there would quietly redraw a cut reply list as a complete one.
   */
  more: boolean;
  notes: string[];
  loading: boolean;
}

/**
 * An @name the server could not turn into a person, held on screen until the author dismisses
 * it. Deliberately not a toast: see `report` below.
 */
interface MentionNotice {
  key: number;
  /** What the author just wrote, so a notice stays attached to the write that produced it. */
  what: string;
  mentions: UnresolvedMention[];
}

const EMPTY_LEVEL: ReplyLevel = {
  replies: [],
  nextAfter: null,
  more: false,
  notes: [],
  loading: false,
};

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

/** The server reports the matched text; whether it kept the sigil is not worth depending on. */
const atName = (text: string) => (text.startsWith('@') ? text : `@${text}`);

function MentionBox({
  value,
  onChange,
  options,
  placeholder,
  rows = 3,
}: {
  value: string;
  onChange: (next: string) => void;
  options: MentionOption[];
  placeholder: string;
  rows?: number;
}) {
  return (
    <Mentions
      value={value}
      onChange={onChange}
      options={options}
      placeholder={placeholder}
      rows={rows}
      prefix="@"
      // Matched on the name alone. The e-mail is in the label for the reader's eye — it is what
      // tells two same-named colleagues apart — but the server resolves the name out of the
      // body text, so the name is what the picker inserts and the name is what we filter on.
      filterOption={(input, option) =>
        String(option?.value ?? '')
          .toLowerCase()
          .includes(input.toLowerCase())
      }
      style={{ width: '100%' }}
    />
  );
}

export interface CommentThreadProps {
  subject: CollabSubject;
  id: number;
}

export default function CommentThread({ subject, id }: CommentThreadProps) {
  const { message } = AntdApp.useApp();
  const { token } = theme.useToken();

  const [roots, setRoots] = useState<CommentDetail[]>([]);
  const [nextAfter, setNextAfter] = useState<number | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [paging, setPaging] = useState(false);

  const [levels, setLevels] = useState<Record<number, ReplyLevel>>({});
  const [people, setPeople] = useState<UserSummary[]>([]);

  const [draft, setDraft] = useState('');
  const [posting, setPosting] = useState(false);
  const [replyTo, setReplyTo] = useState<number | null>(null);
  const [replyDraft, setReplyDraft] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);

  const [notices, setNotices] = useState<MentionNotice[]>([]);
  const [writeDenied, setWriteDenied] = useState<string | null>(null);
  const noticeKey = useRef(0);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const page = await api.listComments(subject, id);
      setRoots(page.comments);
      setNextAfter(page.nextAfter);
      setNotes(page.notes);
      setLevels({});
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Could not load the discussion');
    } finally {
      setLoading(false);
    }
  }, [subject, id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    // Suggestions are a convenience, not a contract. The server re-resolves the @names out of
    // the body at write time and reports the ones it could not match, so a caller who cannot
    // read the directory still gets a working composer and still gets told what failed — which
    // is why a failure here is swallowed instead of surfaced as a broken thread.
    api
      .listUsers()
      .then(setPeople)
      .catch(() => undefined);
  }, []);

  const mentionOptions: MentionOption[] = people.map((person) => ({
    value: person.name,
    key: String(person.id),
    label: (
      <span>
        {person.name}{' '}
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {person.email}
        </Typography.Text>
      </span>
    ),
  }));

  /**
   * An @name that reached nobody, shown where the author is still looking and left there until
   * they close it.
   *
   * This is not decoration and it is not a toast. Neither failure is an error on the wire: the
   * comment posted, and the author now believes they have pulled somebody into the thread. The
   * response to their own write is the only moment anything can tell them otherwise, and a
   * notice that fades after three seconds is a notice that the one person who needed it misses
   * while they are reading back what they just wrote.
   */
  const report = (mentions: UnresolvedMention[], what: string) => {
    if (mentions.length === 0) return;
    noticeKey.current += 1;
    setNotices((prev) => [...prev, { key: noticeKey.current, what, mentions }]);
  };

  /**
   * Posting follows the subject server-side, atomically — which would otherwise leave a
   * <WatchToggle> on the same page offering to follow something the user already follows. The
   * two components stay independent of each other (neither takes the other as a prop), so the
   * fact goes through `watchBus`, where the payload is a type rather than an agreement between
   * two string literals.
   */
  const announceFollow = () => {
    announceWatchChange({ subject, id, watching: true });
  };

  /**
   * `denies` marks the calls that create a comment. A 403 on one of those is the server's answer
   * about who may write here, so it replaces the composer with the server's own sentence instead
   * of being spent on one failed click — there is no flag on the wire saying whether the caller
   * may post, and a rule guessed from `user.role` would be a second opinion that drifts from the
   * one the server actually applies. A refused edit or delete says nothing about that, so it
   * stays a message and leaves the composer alone.
   */
  const onWriteError = (err: unknown, fallback: string, denies = false) => {
    if (denies && err instanceof ApiError && err.status === 403) setWriteDenied(err.message);
    message.error(err instanceof ApiError ? err.message : fallback);
  };

  const loadMoreRoots = async () => {
    if (nextAfter === null) return;
    setPaging(true);
    try {
      const page = await api.listComments(subject, id, { after: nextAfter });
      setRoots((prev) => [...prev, ...page.comments]);
      setNextAfter(page.nextAfter);
      // Merged, not replaced: each answer states only its own caveats, and a note the first page
      // raised still holds for the thread the reader is looking at.
      setNotes((prev) => Array.from(new Set([...prev, ...page.notes])));
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : 'Could not load more comments');
    } finally {
      setPaging(false);
    }
  };

  /**
   * The replies of one root. Called with no cursor it fetches that level from the start and
   * replaces the first few the root page carried inline; called with `after` it continues the
   * level. The root page hands back no cursor for replies — only `moreReplies` — so the first
   * ask has to be for the level itself.
   */
  const loadReplies = async (rootId: number, after?: number) => {
    setLevels((prev) => ({
      ...prev,
      [rootId]: { ...(prev[rootId] ?? EMPTY_LEVEL), loading: true },
    }));
    try {
      const page = await api.listComments(subject, id, { parentId: rootId, after });
      setLevels((prev) => {
        const held = after === undefined ? [] : (prev[rootId]?.replies ?? []);
        return {
          ...prev,
          [rootId]: {
            replies: [...held, ...page.comments],
            nextAfter: page.nextAfter,
            more: page.nextAfter !== null,
            notes: Array.from(new Set([...(prev[rootId]?.notes ?? []), ...page.notes])),
            loading: false,
          },
        };
      });
    } catch (err) {
      setLevels((prev) => ({
        ...prev,
        [rootId]: { ...(prev[rootId] ?? EMPTY_LEVEL), loading: false },
      }));
      message.error(err instanceof ApiError ? err.message : 'Could not load the replies');
    }
  };

  /**
   * Swap one comment for the version the server just answered with, wherever it sits.
   *
   * `replies` and `moreReplies` are carried over from the copy on screen: a write answers about
   * the comment, not about its reply level, and a root comes back from a PATCH with an empty
   * `replies` that would otherwise wipe the conversation under it off the screen.
   */
  const replaceComment = (next: CommentDetail) => {
    const swap = (comment: CommentDetail): CommentDetail =>
      comment.id === next.id
        ? { ...next, replies: comment.replies, moreReplies: comment.moreReplies }
        : { ...comment, replies: comment.replies.map(swap) };
    setRoots((prev) => prev.map(swap));
    setLevels((prev) => {
      const out: Record<number, ReplyLevel> = {};
      for (const [key, level] of Object.entries(prev)) {
        out[Number(key)] = { ...level, replies: level.replies.map(swap) };
      }
      return out;
    });
  };

  const post = async () => {
    const body = draft.trim();
    if (!body) return;
    setPosting(true);
    try {
      const created = await api.createComment({ subject, id, body });
      // Roots are oldest first, so a new one belongs at the end of what is loaded. When
      // `nextAfter` is still set that is not the end of the thread, and the paging line below
      // keeps saying so rather than letting the reader read this as the last word.
      setRoots((prev) => [...prev, created]);
      setDraft('');
      report(created.unresolvedMentions, 'your comment');
      announceFollow();
      message.success('Comment posted');
    } catch (err) {
      onWriteError(err, 'Could not post the comment', true);
    } finally {
      setPosting(false);
    }
  };

  const postReply = async (rootId: number) => {
    const body = replyDraft.trim();
    if (!body) return;
    setBusyId(rootId);
    try {
      const created = await api.createComment({ subject, id, body, parentId: rootId });
      setLevels((prev) => {
        const level = prev[rootId];
        const root = roots.find((candidate) => candidate.id === rootId);
        // With the level already open the new reply joins the end of it. Without it, opening the
        // level around this one reply would hide the replies the root page carried inline, so
        // the root's own list is seeded from them — carrying its `moreReplies` across, because
        // seeding must not turn a reply list that was cut into one that looks whole.
        const base = level ?? {
          ...EMPTY_LEVEL,
          replies: root?.replies ?? [],
          more: root?.moreReplies ?? false,
        };
        return { ...prev, [rootId]: { ...base, replies: [...base.replies, created] } };
      });
      setReplyDraft('');
      setReplyTo(null);
      report(created.unresolvedMentions, 'your reply');
      announceFollow();
      message.success('Reply posted');
    } catch (err) {
      onWriteError(err, 'Could not post the reply', true);
    } finally {
      setBusyId(null);
    }
  };

  const saveEdit = async (comment: CommentDetail) => {
    const body = editDraft.trim();
    if (!body) return;
    setBusyId(comment.id);
    try {
      const updated = await api.updateComment(comment.id, body);
      replaceComment(updated);
      setEditingId(null);
      setEditDraft('');
      // An edit re-resolves the @names, so an edit can fail to reach somebody exactly as a new
      // comment can — and the author is just as unaware of it.
      report(updated.unresolvedMentions, 'your edit');
      message.success('Comment updated');
    } catch (err) {
      onWriteError(err, 'Could not save the edit');
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (comment: CommentDetail) => {
    setBusyId(comment.id);
    try {
      await api.deleteComment(comment.id);
      // The tombstone is applied in place rather than refetched: its shape is fixed by the
      // contract (CommentDetail in api/types.ts — body gone, `withdrawn` set, neither button
      // offered) and a refetch would throw away whichever pages the reader has opened. The
      // authoritative `deletedAt` arrives with the next read; nothing on screen depends on it.
      replaceComment({
        ...comment,
        body: null,
        withdrawn: true,
        canEdit: false,
        canDelete: false,
        deletedAt: new Date().toISOString(),
        mentions: [],
      });
      if (editingId === comment.id) setEditingId(null);
      if (replyTo === comment.id) setReplyTo(null);
      message.success('Comment withdrawn');
    } catch (err) {
      onWriteError(err, 'Could not withdraw the comment');
    } finally {
      setBusyId(null);
    }
  };

  const renderComment = (comment: CommentDetail, depth: 0 | 1): ReactNode => {
    const editing = editingId === comment.id;
    const level = levels[comment.id];
    const replies = level ? level.replies : comment.replies;
    const hasMoreReplies = level ? level.more : comment.moreReplies;
    const badge = initials(comment.author.name);
    const showReplies =
      depth === 0 && (replies.length > 0 || hasMoreReplies || (level?.notes.length ?? 0) > 0);

    return (
      <div key={comment.id} style={{ display: 'flex', gap: 10, width: '100%' }}>
        <Avatar size={depth === 0 ? 32 : 24} src={comment.author.avatarUrl ?? undefined}>
          {badge}
        </Avatar>
        {/* minWidth 0 so a long unbroken word wraps instead of widening the whole thread. */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <Space size={6} wrap>
            <Typography.Text strong>{comment.author.name}</Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {formatDate(comment.createdAt)}
            </Typography.Text>
            {comment.editedAt && (
              <Tooltip title={`Edited ${formatDate(comment.editedAt)}`}>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  · edited
                </Typography.Text>
              </Tooltip>
            )}
          </Space>

          {comment.withdrawn ? (
            // Branching on `withdrawn` rather than printing `body`, which is null here and would
            // put the word "null" into the thread. The author and the timestamp stay: they are
            // what keeps a reply beneath this comprehensible.
            <Typography.Paragraph type="secondary" italic style={{ margin: '2px 0 0' }}>
              This comment was withdrawn.
            </Typography.Paragraph>
          ) : editing ? (
            <div style={{ marginTop: 6 }}>
              <MentionBox
                value={editDraft}
                onChange={setEditDraft}
                options={mentionOptions}
                placeholder="Edit your comment"
                rows={3}
              />
              <Space size={6} style={{ marginTop: 6 }}>
                <Button
                  size="small"
                  type="primary"
                  loading={busyId === comment.id}
                  disabled={!editDraft.trim()}
                  onClick={() => void saveEdit(comment)}
                >
                  Save
                </Button>
                <Button size="small" onClick={() => setEditingId(null)}>
                  Cancel
                </Button>
              </Space>
            </div>
          ) : (
            <>
              <Typography.Paragraph style={{ margin: '2px 0 0', whiteSpace: 'pre-wrap' }}>
                {comment.body}
              </Typography.Paragraph>
              {comment.mentions.length > 0 && (
                // The names the server actually resolved at write time, which is not always the
                // set the body appears to name — the unresolved ones are reported separately.
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  Notified: {comment.mentions.map((mention) => mention.name).join(', ')}
                </Typography.Text>
              )}
            </>
          )}

          {!editing && (
            <Space size={2} wrap style={{ marginTop: 2 }}>
              {/*
                Replies only hang off a root — threads are one level deep — and not off a
                withdrawn one, which `createComment` answers with a 409 because there is no body
                left to answer. Neither of those is a permission call; both are the shape of the
                thread. `writeDenied` is the one permission term here, and it is the server's own
                403 from an earlier attempt rather than a rule reconstructed on the client.
              */}
              {depth === 0 && !comment.withdrawn && !writeDenied && (
                <Button
                  type="text"
                  size="small"
                  onClick={() => {
                    setReplyTo(replyTo === comment.id ? null : comment.id);
                    setReplyDraft('');
                  }}
                >
                  Reply
                </Button>
              )}
              {comment.canEdit && (
                <Button
                  type="text"
                  size="small"
                  icon={<EditOutlined />}
                  onClick={() => {
                    setEditingId(comment.id);
                    setEditDraft(comment.body ?? '');
                  }}
                >
                  Edit
                </Button>
              )}
              {comment.canDelete && (
                <Popconfirm
                  title="Withdraw this comment?"
                  description="The text goes. The comment keeps its place, so the replies under it still make sense."
                  okText="Withdraw"
                  okButtonProps={{ danger: true }}
                  onConfirm={() => void remove(comment)}
                >
                  <Button type="text" size="small" danger icon={<DeleteOutlined />}>
                    Delete
                  </Button>
                </Popconfirm>
              )}
            </Space>
          )}

          {showReplies && (
            <div
              style={{
                marginTop: 8,
                paddingLeft: 12,
                borderLeft: `2px solid ${token.colorBorderSecondary}`,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              {replies.map((reply) => renderComment(reply, 1))}
              {level?.notes.map((note) => (
                <Alert key={note} type="warning" showIcon message={note} />
              ))}
              {hasMoreReplies && (
                // No count: `moreReplies` is a boolean on the wire, and a number invented here
                // would be a figure this screen cannot stand behind.
                <Button
                  type="link"
                  size="small"
                  icon={<DownOutlined />}
                  loading={level?.loading}
                  style={{ alignSelf: 'flex-start', paddingLeft: 0 }}
                  onClick={() => void loadReplies(comment.id, level?.nextAfter ?? undefined)}
                >
                  {level ? 'More replies' : 'Show all replies'}
                </Button>
              )}
            </div>
          )}

          {depth === 0 && replyTo === comment.id && !writeDenied && (
            <div style={{ marginTop: 10 }}>
              <MentionBox
                value={replyDraft}
                onChange={setReplyDraft}
                options={mentionOptions}
                placeholder={`Reply to ${comment.author.name} — type @ to mention somebody`}
                rows={2}
              />
              <Space size={6} style={{ marginTop: 8 }}>
                <Button
                  size="small"
                  type="primary"
                  loading={busyId === comment.id}
                  disabled={!replyDraft.trim()}
                  onClick={() => void postReply(comment.id)}
                >
                  Reply
                </Button>
                <Button size="small" onClick={() => setReplyTo(null)}>
                  Cancel
                </Button>
              </Space>
            </div>
          )}
        </div>
      </div>
    );
  };

  if (loading && roots.length === 0) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', padding: 24 }}>
        <Spin />
      </div>
    );
  }

  if (loadError) {
    return (
      <Alert
        type="error"
        showIcon
        message="Could not load the discussion"
        description={loadError}
        action={
          <Button size="small" icon={<ReloadOutlined />} onClick={() => void load()}>
            Retry
          </Button>
        }
      />
    );
  }

  return (
    <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 12 }}>
      <Space size={8} wrap>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {roots.length === 0
            ? 'No comments'
            : `${roots.length} comment${roots.length === 1 ? '' : 's'} shown${
                nextAfter === null ? '' : ', more to load'
              }`}
        </Typography.Text>
        <Button
          type="text"
          size="small"
          icon={<ReloadOutlined />}
          loading={loading}
          onClick={() => void load()}
        >
          Refresh
        </Button>
      </Space>

      {/* What the answer could not do completely, in the server's own words. */}
      {notes.map((note) => (
        <Alert key={note} type="warning" showIcon message={note} />
      ))}

      {roots.length === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="Nobody has commented on this yet — say the first thing."
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {roots.map((root) => renderComment(root, 0))}
        </div>
      )}

      {nextAfter !== null && (
        <Button
          size="small"
          icon={<DownOutlined />}
          loading={paging}
          style={{ alignSelf: 'flex-start' }}
          onClick={() => void loadMoreRoots()}
        >
          Load more comments
        </Button>
      )}

      <div>
        {notices.map((notice) => (
          <Alert
            key={notice.key}
            type="warning"
            showIcon
            closable
            onClose={() => setNotices((prev) => prev.filter((n) => n.key !== notice.key))}
            style={{ marginBottom: 8 }}
            message={`Some @mentions in ${notice.what} reached nobody`}
            description={
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {/* Indexed: the same unmatched name can legitimately appear twice in one body. */}
                {notice.mentions.map((mention, index) => (
                  <li key={index}>
                    <Typography.Text code>{atName(mention.text)}</Typography.Text>{' '}
                    {mention.reason === 'AMBIGUOUS'
                      ? '— more than one person goes by that name, so it matched neither and nobody was notified. Mention them by their full name.'
                      : '— nobody by that name, so nobody was notified. Check the spelling, or that they have an account here.'}
                  </li>
                ))}
              </ul>
            }
          />
        ))}

        {writeDenied ? (
          <Alert
            type="info"
            showIcon
            message="You cannot add to this discussion"
            description={writeDenied}
          />
        ) : (
          <>
            <MentionBox
              value={draft}
              onChange={setDraft}
              options={mentionOptions}
              placeholder="Add a comment — type @ to mention somebody"
            />
            <Space size={6} style={{ marginTop: 8 }}>
              <Button
                type="primary"
                loading={posting}
                disabled={!draft.trim()}
                onClick={() => void post()}
              >
                Comment
              </Button>
              {draft.trim().length > 0 && <Button onClick={() => setDraft('')}>Clear</Button>}
            </Space>
          </>
        )}
      </div>
    </div>
  );
}
