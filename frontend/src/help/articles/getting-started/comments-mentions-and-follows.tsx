import type { HelpArticle } from '../../types';
import {
  Btn,
  Em,
  Field,
  H2,
  H3,
  Msg,
  Note,
  P,
  Path,
  Role,
  SeeAlso,
  Strong,
  UL,
  Warn,
} from '../../prose';

/**
 * Sources: CONTRACTS "## CL" (rules CL1–CL8, comment threads, @mentions and follows) and
 * "## TL" (rules TL1–TL5, the per-item activity timeline); components/CommentThread.tsx for
 * the composer, the reply and paging controls and the unresolved-mention notice;
 * components/WatchToggle.tsx for the Follow / Following labels and its two unusual states;
 * components/ActivityTimeline.tsx for the entry labels, the notes banner and the disclosure on
 * an audit entry; backend/src/routes/collab.ts and backend/src/middleware/rbac.ts for the
 * refusals and the VIEWER exemptions; components/AppLayout.tsx for the notification bell.
 */
export const article: HelpArticle = {
  slug: 'comments-mentions-and-follows',
  title: 'Comments, mentions and follows',
  group: 'getting-started',
  summary:
    'Discussion and Activity on an item: posting and replying, pulling somebody in with @, following something, and what the history can and cannot tell you.',
  keywords: [
    'comment',
    'discussion',
    'thread',
    'reply',
    'mention',
    'at mention',
    'notify',
    'notification',
    'bell',
    'inbox',
    'follow',
    'following',
    'unfollow',
    'watch',
    'watcher',
    'subscribe',
    'activity',
    'history',
    'timeline',
    'audit',
    'withdrawn',
    'delete comment',
    'collaboration',
  ],
  appRoutes: ['/parts/:id', '/ecns/:id', '/ecrs/:id', '/projects/:id', '/requirements/:id'],
  body: () => (
    <>
      <P>
        Five things in TurboPLM carry a discussion and a history of their own: parts, change
        orders, change requests, projects and requirements. It is the same thread and the same
        timeline on all five, so what you learn on a part works unchanged on an ECN.
      </P>
      <P>
        Where they sit differs a little by page, because the pages are built differently. On a
        part they are two tabs, <Btn>Discussion</Btn> and <Btn>Activity</Btn>, at the end of the
        tab row. On a project they are two cards headed <Path>Discussion</Path> and{' '}
        <Path>Activity</Path> below the plan. On an ECN, an ECR or a requirement they are stacked
        at the foot of the page with no heading of their own. All three are the same two
        components.
      </P>

      <H2>Posting a comment</H2>
      <P>
        The composer is at the bottom of the thread and reads{' '}
        <Field>Add a comment — type @ to mention somebody</Field>. <Btn>Comment</Btn> posts it
        and <Btn>Clear</Btn> throws the draft away; <Btn>Comment</Btn> stays disabled until there
        is something other than whitespace to send. A body is trimmed before its length is
        checked, so three spaces is an empty comment rather than a three-character one, and it is
        stored the way it is shown.
      </P>
      <P>
        An item nobody has said anything about yet says so plainly —{' '}
        <Msg>Nobody has commented on this yet — say the first thing.</Msg> A comment is capped at
        10,000 characters.
      </P>
      <Note>
        Posting also follows the item, in the same write. You will hear about what happens next
        without having to remember to press anything, and the <Btn>Following</Btn> button in the
        header updates itself the moment the comment lands.
      </Note>

      <H3>Replies go one level deep, and no further</H3>
      <P>
        <Btn>Reply</Btn> under a top-level comment opens a box reading{' '}
        <Field>Reply to Ana Maria — type @ to mention somebody</Field>. Replies to replies do not
        exist: the server refuses one with{' '}
        <Msg>Threads are one level deep — reply to the top-level comment instead</Msg>, and the
        database refuses it again underneath, so no import, restore or future route can create a
        shape the thread has no way to draw.
      </P>
      <P>
        A reply belongs to the same item as the comment it answers and cannot be moved to
        another. Threading an answer under an object the question was never about would leave a
        reader with no way of telling that is what happened.
      </P>
      <P>
        A withdrawn comment takes no further replies —{' '}
        <Msg>That comment was withdrawn — reply to the thread instead</Msg>. There is no body
        left to answer, and an answer accepted under it would render beneath an empty box.
      </P>

      <H3>Editing and withdrawing</H3>
      <P>
        <Btn>Edit</Btn> and <Btn>Delete</Btn> appear only on comments you are allowed to change,
        and whether they appear is the server&rsquo;s answer rather than a guess made on the
        page. Only the author can edit —{' '}
        <Msg>Only the author can edit this comment</Msg> — and only the author or an{' '}
        <Role>ADMIN</Role> can delete:{' '}
        <Msg>Only the author or an administrator can delete this comment</Msg>.
      </P>
      <P>
        Deleting asks <Field>Withdraw this comment?</Field> and warns what it does: the text
        goes, and the comment keeps its place. What is left reads{' '}
        <Em>This comment was withdrawn.</Em> with the author and the timestamp still on it.
      </P>
      <Note>
        That tombstone is deliberate, not a tidying failure. Replies hang off the comment they
        answer, so removing the row outright would take them with it and leave a thread arguing
        with a question nobody can read. Keeping the frame — who wrote something here, and when
        — is what lets the answers underneath still make sense.
      </Note>

      <H3>A long thread is paged, and says where it was cut</H3>
      <P>
        Nothing bounds a thread but the people writing in it, so the page carries 50 top-level
        comments and the first 20 replies under each. <Btn>Load more comments</Btn> at the foot
        fetches the next page of comments; <Btn>Show all replies</Btn> under a comment opens its
        own reply list and <Btn>More replies</Btn> continues it. The count above the thread says{' '}
        <Field>12 comments shown, more to load</Field> while there are more.
      </P>
      <P>
        A cut is always stated, never left to be inferred. A reply list that is silently short
        reads as a conversation nobody answered, and a reader who cannot see that an answer was
        withheld will act as though none was given.
      </P>

      <H2>@mentions</H2>
      <P>
        Typing <Field>@</Field> in the composer offers the people in your organisation, each
        shown with their email beside their name so two colleagues with the same name can be told
        apart. The picker inserts the <Em>name</Em>, because the name is what the server reads
        back out of the text you posted.
      </P>
      <P>
        Mentions are resolved when you post and stored as part of the comment — they are never
        re-read out of the body afterwards. That matters more than it sounds: a body re-parsed on
        every read would resolve against whatever the directory says today, so renaming somebody
        next year would silently re-point every notification that ever quoted them at a different
        person, and nobody would be told. The names a comment reached are a fact about the moment
        it was written, and they stay that way. The comment shows them underneath as{' '}
        <Field>Notified: Ana Maria, Tom Reilly</Field>.
      </P>
      <P>How the text is matched, since it decides who hears about it:</P>
      <UL
        items={[
          <>
            An <Field>@</Field> only starts a mention at the beginning of the body or after a
            space, a bracket or a quote. So <Field>ana@example.com</Field> names nobody.
          </>,
          <>
            The words after it are matched against people&rsquo;s names, ignoring case, over
            spans of up to six words, and the <Strong>longest match wins</Strong>: with both Ana
            and Ana Maria on the books, <Field>@Ana Maria</Field> is Ana Maria.
          </>,
          <>
            An <Field>@</Field> followed by something that matches nobody is just text. People
            type <Field>@</Field> for other reasons and it is not an error.
          </>,
        ]}
      />
      <Warn>
        An ambiguous name reaches <Em>nobody</Em>. If the longest match names two people it
        resolves to neither, and it does not quietly fall back to a shorter match — notifying a
        different person from the one you typed is worse than notifying no one, because it looks
        like it worked. Both failures are reported back to you the moment you post, under{' '}
        <Field>Some @mentions in your comment reached nobody</Field>, naming each one and whether
        it matched nobody or more than one person. The notice stays on screen until you close it:
        the answer to your own write is the only moment anything can tell you that a notification
        you believe you sent does not exist.
      </Warn>
      <P>
        Editing a comment re-resolves the names and notifies only the ones you <Em>added</Em>.
        Fixing a typo in a sentence that mentions six people does not ping all six again — that
        is the behaviour that teaches a team to mute a thread. A name taken out of the text loses
        its mention, because the mention is a claim about what the comment says and it no longer
        says it.
      </P>

      <H2>Following an item</H2>
      <P>
        The <Btn>Follow</Btn> button sits in the page header beside the other actions, not inside
        the Discussion tab — the point of following something is not having to open it to keep
        up. Once you follow it the same button reads <Btn>Following</Btn>, and pressing it again
        stops. It is written in words rather than left as a bell icon, because a lit icon only
        tells you something is on if you already know what the unlit one looks like.
      </P>
      <P>
        Following gets you two things in the notification bell in the header: a new comment on
        the item, and a comment that mentions you. Posting a comment follows the item for you, so
        in practice you end up following the things you have taken part in.
      </P>
      <Warn>
        Notifications are <Strong>in-app only</Strong>. They appear in the bell and nowhere else
        — there is no email, no digest and no integration behind them, and nothing in the product
        will claim otherwise. If you need somebody to know today, the bell is not a substitute for
        telling them.
      </Warn>
      <P>
        Two button states are worth recognising. <Btn>Checking…</Btn> means your follows are
        still being read, and <Btn>Follow state unavailable</Btn> means that read failed —
        pressing it tries again. It deliberately does not fall back to drawing{' '}
        <Btn>Follow</Btn>, which would state something about your follows that the page does not
        actually know.
      </P>

      <H3>If you lose access to something you follow</H3>
      <P>
        A follow is a standing feed of an object, and access can be taken away after it was
        granted. So every recipient is re-checked against the item&rsquo;s access at the moment a
        comment is written: somebody who can no longer read the item stops being notified about
        it, and that applies to a mention exactly as it does to a follow, because a mention
        notification quotes the comment and so discloses the discussion just as surely.
      </P>
      <P>
        The follow itself is not deleted, and it is not hidden either. When your follows are
        read back, that one is still there and still counted, named only as{' '}
        <Field>Restricted</Field>. Dropping it would leave a follow nobody can see and nobody can
        cancel; naming it would disclose an item you have lost access to. Unfollowing it still
        works — that is the one action on this surface that is not access-checked at all, because
        a control that cannot be used reads as a bug in the product rather than as a decision
        about you.
      </P>

      <H2>Why a VIEWER can comment</H2>
      <P>
        A <Role>VIEWER</Role> is read-only everywhere else in the product: they cannot change a
        part, a BOM, a revision or a phase gate, and the answer they get if they try is{' '}
        <Msg>Viewers have read-only access</Msg>. Commenting and following are the two deliberate
        exceptions, and the reasoning is the same for both — neither touches the product record.
      </P>
      <P>
        Following writes a row about your own inbox and says nothing about the part. Commenting
        writes discussion <Em>about</Em> the record rather than the record: it carries its author,
        it lands in the audit trail, and nothing in the lifecycle reads it. The people most likely
        to have the observation worth having are often exactly the ones held at viewer — quality,
        procurement, a customer-facing engineer invited to look at one assembly. A collaboration
        tool that mutes them is not one.
      </P>
      <P>What did not widen, and will not:</P>
      <UL
        items={[
          'A viewer still cannot change a part, a BOM, a revision or a gate.',
          'The author rule still applies, so nobody edits somebody else’s comment.',
          'Deleting still needs the author or an administrator, and a viewer is neither.',
          'Access to the item is still required, so a viewer can only comment where they could already read.',
        ]}
      />
      <Note>
        A read-scoped API key is excluded from both exemptions. It acts as the person who created
        it, so letting it comment would post under their name and letting it follow would fill
        their bell with things they never asked about.
      </Note>
      <P>
        Where you may not add to a discussion at all, the composer is replaced by{' '}
        <Field>You cannot add to this discussion</Field> and the server&rsquo;s own sentence
        underneath — rather than being offered a box whose button then refuses.
      </P>

      <H2>The Activity tab</H2>
      <P>
        Activity is the question &ldquo;what has happened to this thing&rdquo;, newest first.
        Nothing on it is recorded for its benefit: every entry is read out of a source that was
        already being written — the audit trail, this thread, the revision history, an ECN&rsquo;s
        own transitions and its review decisions, a project&rsquo;s gate passes. What the tab adds
        is the merge and the order, which is the part that used to cost five screens.
      </P>
      <P>
        Each entry carries its own label and icon: <Field>Created</Field>,{' '}
        <Field>Change recorded</Field>, <Field>Comment</Field>, <Field>Reply</Field>,{' '}
        <Field>Comment withdrawn</Field>, <Field>Revision created</Field>,{' '}
        <Field>Revision released</Field>, <Field>Change approved</Field>,{' '}
        <Field>Change released</Field>, <Field>Review decision</Field>,{' '}
        <Field>Request resolved</Field> and <Field>Gate passed</Field>.
      </P>
      <P>
        Some entries say <Field>no recorded user</Field> where a name would be. A released
        revision carries a date and nothing else — no column records who did it. That is said
        plainly rather than filled in with &ldquo;system&rdquo; or with whoever is reading the
        page, either of which would name somebody who did not do it.
      </P>
      <P>
        It is paged, 25 entries at a time, with <Btn>Load earlier activity</Btn> at the foot.
        When there is nothing earlier it says so —{' '}
        <Msg>This is the beginning of the recorded history.</Msg> — so the end of the list tells
        you which end it is.
      </P>
      <Warn>
        An incomplete answer always says it is incomplete, under{' '}
        <Field>Some of this history could not be read</Field>. A timeline that quietly dropped a
        source would read as &ldquo;nothing happened&rdquo;, and on this screen that is a lie
        somebody acts on — they conclude a part has never been touched. For the same reason, a
        failed read is never drawn as an empty history: it says{' '}
        <Msg>This is a failure to read the history, not an empty history.</Msg> and offers{' '}
        <Btn>Try again</Btn>.
      </Warn>
      <P>
        Two gaps are permanent and are stated rather than left to be discovered. Edits recorded
        against a BOM line, an alternate, a process plan or an operation are held against that
        row rather than against the part, and cannot be reached from here without walking every
        line of every revision — so they are absent and the note says so. And a project
        deliverable records no timestamp for a status change at all, so the timeline can tell you
        a deliverable changed without being able to tell you what it changed to.
      </P>

      <H3>Why an audit entry will not show you its detail</H3>
      <P>
        A <Field>Change recorded</Field> entry has a <Field>Recorded request</Field> disclosure
        under it for an <Role>ADMIN</Role> and for nobody else. That is not caution; it is a known
        leak being closed. The stored detail is the request body that made the change, so it can
        name part numbers, prices and people belonging to items you hold no access to — adding a
        child to an assembly you may read records the id of a part you may not. No filter can
        reach inside that payload, so the payload does not travel. An administrator keeps it
        because an administrator can read those items directly anyway.
      </P>
      <Note>
        The other audit view is <Path>Insights &rsaquo; Activity</Path>, not something under{' '}
        <Path>Admin</Path>, and it is open to every role &mdash; but it shows an{' '}
        <Role>ADMIN</Role> the whole workspace and everyone else only their own actions. This
        history is the opposite trade: every entry is pinned to one item you are already allowed
        to read, so it shows you what colleagues did, which is the whole question a per-item
        history exists to answer. The two differ in both scope and who may look.
      </Note>

      <SeeAlso
        slugs={[
          'finding-your-way-around',
          'access-groups-and-item-access',
          'analytics-and-activity',
        ]}
      />
    </>
  ),
};
