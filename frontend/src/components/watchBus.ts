import type { CollabSubject } from '../api/types';

/**
 * Who follows what, shared between the two components that can both change it.
 *
 * WHY THIS EXISTS AT ALL. Posting a comment follows its subject, server-side and atomically
 * (rule CL5's auto-follow). So `CommentThread` changes a fact that `WatchToggle` is displaying
 * three inches away, and without something joining them the toggle goes on offering to follow
 * something you already follow until the page is reloaded.
 *
 * WHY IT IS A MODULE AND NOT A DOM EVENT. It was a `document.dispatchEvent` of a
 * `'turboplm:watch-changed'` CustomEvent, agreed between the two files by a string literal and
 * a hand-written cast of `detail`. That worked, and it was the wrong shape: a typo in either
 * literal fails silently and forever, `detail` was `any` at the only point where its shape
 * mattered, and the contract lived in a comment in two places rather than anywhere a compiler
 * could see it. The components were written in parallel and neither was allowed to add a file,
 * which is the only reason it was ever a DOM event.
 *
 * Deliberately not a context or a store. Nothing here needs to survive a reload, nothing
 * renders from it, and a provider would have to be mounted by every page that hosts either
 * component — five of them — which is a worse failure mode than this: forget the provider and
 * the page breaks, where forgetting nothing at all is impossible.
 */
export interface WatchChange {
  subject: CollabSubject;
  id: number;
  watching: boolean;
}

type Listener = (change: WatchChange) => void;

const listeners = new Set<Listener>();

/** Tell every mounted `WatchToggle` that a follow changed under it. */
export function announceWatchChange(change: WatchChange): void {
  // A copy, because a listener that unsubscribes while being notified would otherwise mutate
  // the set mid-iteration — which is exactly what an unmounting component does.
  for (const listener of [...listeners]) listener(change);
}

/** Subscribe. Returns the unsubscribe, shaped for a `useEffect` cleanup. */
export function onWatchChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
