# Comments, mentions and follows

Discussion and Activity on an item: posting and replying, pulling somebody in with @, following something, and what the history can and cannot tell you.

*In the app: `/parts/:id`, `/ecns/:id`, `/ecrs/:id`, `/projects/:id`, `/requirements/:id`*

---

Five things in TurboPLM carry a discussion and a history of their own: parts, change orders, change requests, projects and requirements. It is the same thread and the same timeline on all five, so what you learn on a part works unchanged on an ECN.

Where they sit differs a little by page, because the pages are built differently. On a part they are two tabs, **Discussion** and **Activity**, at the end of the tab row. On a project they are two cards headed `Discussion` and `Activity` below the plan. On an ECN, an ECR or a requirement they are stacked at the foot of the page with no heading of their own. All three are the same two components.

## Posting a comment

The composer is at the bottom of the thread and reads `Add a comment — type @ to mention somebody`. **Comment** posts it and **Clear** throws the draft away; **Comment** stays disabled until there is something other than whitespace to send. A body is trimmed before its length is checked, so three spaces is an empty comment rather than a three-character one, and it is stored the way it is shown.

An item nobody has said anything about yet says so plainly — `Nobody has commented on this yet — say the first thing.` A comment is capped at 10,000 characters.

> [!NOTE]
> Posting also follows the item, in the same write. You will hear about what happens next without having to remember to press anything, and the **Following** button in the header updates itself the moment the comment lands.

### Replies go one level deep, and no further

**Reply** under a top-level comment opens a box reading `Reply to Ana Maria — type @ to mention somebody`. Replies to replies do not exist: the server refuses one with `Threads are one level deep — reply to the top-level comment instead`, and the database refuses it again underneath, so no import, restore or future route can create a shape the thread has no way to draw.

A reply belongs to the same item as the comment it answers and cannot be moved to another. Threading an answer under an object the question was never about would leave a reader with no way of telling that is what happened.

A withdrawn comment takes no further replies — `That comment was withdrawn — reply to the thread instead`. There is no body left to answer, and an answer accepted under it would render beneath an empty box.

### Editing and withdrawing

**Edit** and **Delete** appear only on comments you are allowed to change, and whether they appear is the server&rsquo;s answer rather than a guess made on the page. Only the author can edit — `Only the author can edit this comment` — and only the author or an **ADMIN** can delete: `Only the author or an administrator can delete this comment`.

Deleting asks `Withdraw this comment?` and warns what it does: the text goes, and the comment keeps its place. What is left reads *This comment was withdrawn.* with the author and the timestamp still on it.

> [!NOTE]
> That tombstone is deliberate, not a tidying failure. Replies hang off the comment they answer, so removing the row outright would take them with it and leave a thread arguing with a question nobody can read. Keeping the frame — who wrote something here, and when — is what lets the answers underneath still make sense.

### A long thread is paged, and says where it was cut

Nothing bounds a thread but the people writing in it, so the page carries 50 top-level comments and the first 20 replies under each. **Load more comments** at the foot fetches the next page of comments; **Show all replies** under a comment opens its own reply list and **More replies** continues it. The count above the thread says `12 comments shown, more to load` while there are more.

A cut is always stated, never left to be inferred. A reply list that is silently short reads as a conversation nobody answered, and a reader who cannot see that an answer was withheld will act as though none was given.

## @mentions

Typing `@` in the composer offers the people in your organisation, each shown with their email beside their name so two colleagues with the same name can be told apart. The picker inserts the *name*, because the name is what the server reads back out of the text you posted.

Mentions are resolved when you post and stored as part of the comment — they are never re-read out of the body afterwards. That matters more than it sounds: a body re-parsed on every read would resolve against whatever the directory says today, so renaming somebody next year would silently re-point every notification that ever quoted them at a different person, and nobody would be told. The names a comment reached are a fact about the moment it was written, and they stay that way. The comment shows them underneath as `Notified: Ana Maria, Tom Reilly`.

How the text is matched, since it decides who hears about it:

- An `@` only starts a mention at the beginning of the body or after a space, a bracket or a quote. So `ana@example.com` names nobody.
- The words after it are matched against people&rsquo;s names, ignoring case, over spans of up to six words, and the **longest match wins**: with both Ana and Ana Maria on the books, `@Ana Maria` is Ana Maria.
- An `@` followed by something that matches nobody is just text. People type `@` for other reasons and it is not an error.

> [!WARNING]
> An ambiguous name reaches *nobody*. If the longest match names two people it resolves to neither, and it does not quietly fall back to a shorter match — notifying a different person from the one you typed is worse than notifying no one, because it looks like it worked. Both failures are reported back to you the moment you post, under `Some @mentions in your comment reached nobody`, naming each one and whether it matched nobody or more than one person. The notice stays on screen until you close it: the answer to your own write is the only moment anything can tell you that a notification you believe you sent does not exist.

Editing a comment re-resolves the names and notifies only the ones you *added*. Fixing a typo in a sentence that mentions six people does not ping all six again — that is the behaviour that teaches a team to mute a thread. A name taken out of the text loses its mention, because the mention is a claim about what the comment says and it no longer says it.

## Following an item

The **Follow** button sits in the page header beside the other actions, not inside the Discussion tab — the point of following something is not having to open it to keep up. Once you follow it the same button reads **Following**, and pressing it again stops. It is written in words rather than left as a bell icon, because a lit icon only tells you something is on if you already know what the unlit one looks like.

Following gets you two things in the notification bell in the header: a new comment on the item, and a comment that mentions you. Posting a comment follows the item for you, so in practice you end up following the things you have taken part in.

> [!WARNING]
> Notifications are **in-app only**. They appear in the bell and nowhere else — there is no email, no digest and no integration behind them, and nothing in the product will claim otherwise. If you need somebody to know today, the bell is not a substitute for telling them.

Two button states are worth recognising. **Checking…** means your follows are still being read, and **Follow state unavailable** means that read failed — pressing it tries again. It deliberately does not fall back to drawing **Follow**, which would state something about your follows that the page does not actually know.

### If you lose access to something you follow

A follow is a standing feed of an object, and access can be taken away after it was granted. So every recipient is re-checked against the item&rsquo;s access at the moment a comment is written: somebody who can no longer read the item stops being notified about it, and that applies to a mention exactly as it does to a follow, because a mention notification quotes the comment and so discloses the discussion just as surely.

The follow itself is not deleted, and it is not hidden either. When your follows are read back, that one is still there and still counted, named only as `Restricted`. Dropping it would leave a follow nobody can see and nobody can cancel; naming it would disclose an item you have lost access to. Unfollowing it still works — that is the one action on this surface that is not access-checked at all, because a control that cannot be used reads as a bug in the product rather than as a decision about you.

## Why a VIEWER can comment

A **VIEWER** is read-only everywhere else in the product: they cannot change a part, a BOM, a revision or a phase gate, and the answer they get if they try is `Viewers have read-only access`. Commenting and following are the two deliberate exceptions, and the reasoning is the same for both — neither touches the product record.

Following writes a row about your own inbox and says nothing about the part. Commenting writes discussion *about* the record rather than the record: it carries its author, it lands in the audit trail, and nothing in the lifecycle reads it. The people most likely to have the observation worth having are often exactly the ones held at viewer — quality, procurement, a customer-facing engineer invited to look at one assembly. A collaboration tool that mutes them is not one.

What did not widen, and will not:

- A viewer still cannot change a part, a BOM, a revision or a gate.
- The author rule still applies, so nobody edits somebody else’s comment.
- Deleting still needs the author or an administrator, and a viewer is neither.
- Access to the item is still required, so a viewer can only comment where they could already read.

> [!NOTE]
> A read-scoped API key is excluded from both exemptions. It acts as the person who created it, so letting it comment would post under their name and letting it follow would fill their bell with things they never asked about.

Where you may not add to a discussion at all, the composer is replaced by `You cannot add to this discussion` and the server&rsquo;s own sentence underneath — rather than being offered a box whose button then refuses.

## The Activity tab

Activity is the question &ldquo;what has happened to this thing&rdquo;, newest first. Nothing on it is recorded for its benefit: every entry is read out of a source that was already being written — the audit trail, this thread, the revision history, an ECN&rsquo;s own transitions and its review decisions, a project&rsquo;s gate passes. What the tab adds is the merge and the order, which is the part that used to cost five screens.

Each entry carries its own label and icon: `Created`, `Change recorded`, `Comment`, `Reply`, `Comment withdrawn`, `Revision created`, `Revision released`, `Change approved`, `Change released`, `Review decision`, `Request resolved` and `Gate passed`.

Some entries say `no recorded user` where a name would be. A released revision carries a date and nothing else — no column records who did it. That is said plainly rather than filled in with &ldquo;system&rdquo; or with whoever is reading the page, either of which would name somebody who did not do it.

It is paged, 25 entries at a time, with **Load earlier activity** at the foot. When there is nothing earlier it says so — `This is the beginning of the recorded history.` — so the end of the list tells you which end it is.

> [!WARNING]
> An incomplete answer always says it is incomplete, under `Some of this history could not be read`. A timeline that quietly dropped a source would read as &ldquo;nothing happened&rdquo;, and on this screen that is a lie somebody acts on — they conclude a part has never been touched. For the same reason, a failed read is never drawn as an empty history: it says `This is a failure to read the history, not an empty history.` and offers **Try again**.

Two gaps are permanent and are stated rather than left to be discovered. Edits recorded against a BOM line, an alternate, a process plan or an operation are held against that row rather than against the part, and cannot be reached from here without walking every line of every revision — so they are absent and the note says so. And a project deliverable records no timestamp for a status change at all, so the timeline can tell you a deliverable changed without being able to tell you what it changed to.

### Why an audit entry will not show you its detail

A `Change recorded` entry has a `Recorded request` disclosure under it for an **ADMIN** and for nobody else. That is not caution; it is a known leak being closed. The stored detail is the request body that made the change, so it can name part numbers, prices and people belonging to items you hold no access to — adding a child to an assembly you may read records the id of a part you may not. No filter can reach inside that payload, so the payload does not travel. An administrator keeps it because an administrator can read those items directly anyway.

> [!NOTE]
> The other audit view is `Insights &rsaquo; Activity`, not something under `Admin`, and it is open to every role &mdash; but it shows an **ADMIN** the whole workspace and everyone else only their own actions. This history is the opposite trade: every entry is pinned to one item you are already allowed to read, so it shows you what colleagues did, which is the whole question a per-item history exists to answer. The two differ in both scope and who may look.

## See also

- [Finding your way around](../getting-started/finding-your-way-around.md)
- [Access groups and restricting individual items](../admin/access-groups-and-item-access.md)
- [Analytics and the activity log](../insights/analytics-and-activity.md)
