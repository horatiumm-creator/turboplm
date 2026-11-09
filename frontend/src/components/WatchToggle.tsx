import { useCallback, useEffect, useRef, useState } from 'react';
import { App as AntdApp, Button, Tooltip } from 'antd';
import { BellFilled, BellOutlined, ReloadOutlined } from '@ant-design/icons';
import * as api from '../api/client';
import { ApiError } from '../api/client';
import type { CollabSubject, WatchList } from '../api/types';
import { announceWatchChange, onWatchChange } from './watchBus';

/**
 * Follow / unfollow one object.
 *
 * Self-contained: it reads its own state, owns its own errors and takes no layout props, because
 * it sits beside page titles on five different pages.
 *
 * Labelled in words rather than left as a bell icon. "Following" is a state the reader has to be
 * able to check at a glance — a lit icon only tells them something is on if they already know
 * what the unlit one looks like, which nobody does on their first visit to the page.
 */

/** Which group of `GET /watches` carries this subject. Every group is present and may be empty. */
const LIST_KEY: Record<CollabSubject, keyof WatchList> = {
  part: 'parts',
  ecn: 'ecns',
  ecr: 'ecrs',
  project: 'projects',
  requirement: 'requirements',
};

export interface WatchToggleProps {
  subject: CollabSubject;
  id: number;
  /** Optional, defaults to 'small': the control sits inside cards and beside page titles. */
  size?: 'small' | 'middle' | 'large';
}

export default function WatchToggle({ subject, id, size = 'small' }: WatchToggleProps) {
  const { message } = AntdApp.useApp();
  /** Null while unknown. Not false — "not asked yet" is not "not following". */
  const [watching, setWatching] = useState<boolean | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /**
   * Every click is honoured and the last one wins. Following is idempotent server-side (200, not
   * 409), so clicking twice is two successes rather than an error and there is nothing to guard
   * against — but two responses can still land out of order, and a stale one must not be allowed
   * to overwrite the state the user's most recent click asked for.
   */
  const clickSeq = useRef(0);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      // There is no per-subject read of a follow: the only one is the caller's whole list.
      const list = await api.listWatches();
      setWatching(list[LIST_KEY[subject]].some((item) => item.id === id));
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Could not read your follows');
    }
  }, [subject, id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    // Posting a comment follows the subject server-side and atomically, which would otherwise
    // leave this button offering to follow something the user already follows.
    return onWatchChange((change) => {
      if (change.subject !== subject || change.id !== id) return;
      setWatching(change.watching);
    });
  }, [subject, id]);

  const toggle = async () => {
    const next = !watching;
    const mine = (clickSeq.current += 1);
    setWatching(next);
    try {
      if (next) await api.followSubject(subject, id);
      else await api.unfollowSubject(subject, id);
      if (mine !== clickSeq.current) return;
      announceWatchChange({ subject, id, watching: next });
    } catch (err) {
      // A later click already owns the state; reverting to what this one started from would undo
      // the user's newer intent.
      if (mine !== clickSeq.current) return;
      setWatching(!next);
      message.error(
        err instanceof ApiError
          ? err.message
          : next
            ? 'Could not follow this — nothing changed'
            : 'Could not unfollow this — you are still following it'
      );
    }
  };

  if (loadError) {
    // Not drawn as "Follow": that would state a fact about the user's follows that this component
    // does not have. The button says what it can do instead, which is ask again.
    return (
      <Tooltip title={loadError}>
        <Button size={size} icon={<ReloadOutlined />} onClick={() => void load()}>
          Follow state unavailable
        </Button>
      </Tooltip>
    );
  }

  if (watching === null) {
    return (
      <Button size={size} loading icon={<BellOutlined />}>
        Checking…
      </Button>
    );
  }

  return (
    <Tooltip
      title={
        watching
          ? 'You are notified about comments and changes here. Click to stop.'
          : 'Get notified about comments and changes here'
      }
    >
      <Button
        size={size}
        icon={watching ? <BellFilled /> : <BellOutlined />}
        onClick={() => void toggle()}
      >
        {watching ? 'Following' : 'Follow'}
      </Button>
    </Tooltip>
  );
}
