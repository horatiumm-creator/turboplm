# Analytics and the activity log

Two read-only screens: one says how change is flowing and where the data is thin, the other says who did what.

*In the app: `/analytics`, `/activity`*

---

Both screens live under `Insights` in the navigation rail: [Analytics](https://saas.turboplm.com/analytics) and [Activity](https://saas.turboplm.com/activity). Neither changes anything, and both are open to every role, **VIEWER** included.

What they SHOW depends on your role, most visibly on Activity. An **ADMIN** sees the whole workspace&rsquo;s trail; everyone else sees their own actions. (Analytics is role-dependent too, but less starkly &mdash; every figure is counted over the items you may read, which is why your numbers can differ from a colleague&rsquo;s. See &ldquo;Why your figures may differ from a colleague&rsquo;s&rdquo; below.) That is not a permission tier so much as a consequence of what the trail records: each entry keeps the request that made the change, so a workspace-wide feed would have described parts and documents whose access was deliberately restricted &mdash; including ones you are not meant to know exist. Your own entries cannot tell you anything you did not already know, which is why they stay. If you need to know who else changed something, ask an administrator, or open the part itself &mdash; a part carries its own history tab, which shows every change to it whoever made them.

Either way you can expand an entry to the values that were sent with the change. Values stored under a sensitive field name &mdash; a password, a token, a secret &mdash; are kept as "\[redacted\]"; nothing else is held back.

They answer different questions. Analytics is about the programme: how long changes take, how many are stuck, where the part data is incomplete. The activity log is about a single event: who edited that part, and when. Reach for the first when someone asks how the month went, and for the second when someone asks who moved the quantity to four.

## Analytics

The whole screen loads once when you open it. There is no date picker, no filter and no export — every figure is fixed by the definitions below, and every figure covers the whole workspace. To refresh it, reload the page. If the figures cannot be loaded, an error message appears at the top of the app and the screen reads "No analytics available" rather than showing a half-drawn set of numbers.

### The four figures across the top

- `Released last 90 days` — change orders released in the last ninety days. It is a rolling ninety days counted back from now, not the last three calendar months, so it moves every day.
- `Avg draft &rarr; release` — the average time from a change order being created to it being released, over every released change order in the workspace, to one decimal place. This is total elapsed time, so a change that was raised in January and left in Draft until June counts all five idle months.
- `Avg review time` — the average time from a change order being created to it being approved, over every change order that has ever been approved. Note the starting point: it is creation, not submission. A change order that sat in Draft before anyone was asked to look at it inflates this number, which is usually the first thing worth checking when review time looks worse than the review actually felt.
- `Open changes` — change orders that are still live: Draft, In Review and Approved added together. Released and Cancelled are not open and are not counted here.

Either average shows a dash when there is nothing to average — no change order has been released yet, or none has been approved yet. A dash means no data, not zero days.

> [!NOTE]
> The two averages cover all of history, not the last ninety days. They will move slowly once you have a year of changes behind you, which is what makes them useful as a baseline and useless as a weekly signal. Use `Throughput (last 6 months)` for the weekly signal.

### Change pipeline

A count against each of the five change-order statuses — Draft, In Review, Approved, Released, Cancelled — in lifecycle order. It counts every change order in the workspace, not only the open ones: the Released and Cancelled columns are lifetime totals, so they grow and never fall. The note in the card's top right repeats how many are open.

A tall Draft column and a short In Review one usually means changes are being raised and not submitted. A tall Approved column means changes are being approved and not released, which is the more expensive of the two: an approved change order still counts as active, so its parts cannot be put on a second change order — attempting it is refused with "Part &lt;number&gt; is already on active ECN &lt;number&gt;" — and the revisions it manages can only be released through it.

### BOM health

Four counts of data that is not finished yet, out of the total number of parts shown in the card's top right. Any count above zero is coloured amber and gains a line of explanation underneath it.

- `Parts never released` — parts with no released revision at all. An assembly cannot be released cleanly while it still uses one of these.
- `Parts missing cost` — parts with no unit cost recorded. Every cost roll-up that passes through one of them is incomplete, which is why this count and the `Top cost drivers` table below tend to move together.
- `Revisions in work` — revisions still in the In Work state, across every part. Work in progress, not an error.
- `Released assemblies with unreleased children` — released revisions whose bill of materials contains at least one part that has no released revision anywhere. This is the one to act on: the structure has been signed off, but something inside it has not been.

### Requirement coverage

How much of the requirement set has been connected to a part. The circle is `Covered by a part` as a percentage of `Requirements`, rounded to a whole number.

- `Requirements` — every requirement in the workspace, whatever its status.
- `Covered by a part` — requirements with at least one link to a part. Counted once each, however many parts are linked. A requirement linked only to a document does not count as covered.
- `Approved` — requirements whose own status is Approved. This is independent of coverage: a requirement can be approved and uncovered, or covered and still in draft.
- `Uncovered` — the remainder, coloured amber when it is above zero.

### Throughput (last 6 months)

Six rows, one per calendar month, oldest first, ending with the current month — which is still in progress and will always look short until it closes. Months are counted in UTC, not in your local time, so work done within a few hours of midnight at the turn of a month can land in the neighbouring row.

- `Created` — change orders created that month, whatever became of them. Cancelled ones still count as created.
- `Released` — change orders released that month, whenever they were created. A change created in March and released in June appears in both rows, once in each column.

The `Volume` column draws the same two numbers as bars, scaled to the largest value in the table. The legend in the card's top right says which bar is which. If there is no change history at all the table reads "No change history yet".

### Top cost drivers

The five parts with the highest rolled-up cost, most expensive first, with ties broken by part number. Each row links to the part and shows its category. Costs are shown in US dollars. Five is the whole table — there is no way to see the sixth.

The roll-up follows the same rule as the cost roll-up on a revision. A part's rolled cost is its own unit cost when one is set; only when it has none does the calculation descend into its bill of materials and add up its children. That order matters: if you record a unit cost on an assembly, that figure is used and the children below it are never priced. Each child is priced through its **resolved revision** — the latest released revision, or the latest revision of any kind when nothing is released yet. The walk stops at fifteen levels deep and stops again if a structure loops back on itself.

> [!WARNING]
> A part whose cost cannot be fully worked out is left out of this table entirely — it is not shown with a partial figure. One child with no unit cost anywhere beneath it is enough to remove the whole assembly above it from the ranking. So an empty or short table is a statement about missing unit costs, not about cheap parts. The table says "No rolled-up costs yet — add unit costs to your parts" when nothing can be priced at all, and `Parts missing cost` in the BOM health card tells you how much work that is.

### Why your figures may differ from a colleague's

Every total on this screen is calculated over the items you are allowed to see. If some parts or change orders in the workspace are restricted to an access group you are not in, they are not in your counts, your averages or your ranking. Two people can therefore open Analytics at the same moment and read different numbers, and neither is wrong.

Restricted parts are not quietly dropped out of a total, which would understate it. A part you cannot see makes the cost of every assembly above it unknown, and an unknown cost keeps that assembly out of `Top cost drivers` — the same treatment a part with no unit cost gets. Requirement coverage behaves the same way: a requirement covered only by a part you cannot see is counted as uncovered for you, because saying otherwise would confirm that a hidden part exists and what it is for.

## The activity log

[Activity](https://saas.turboplm.com/activity) is the audit trail, headed "Activity log". It is written automatically — nobody types an entry, and nobody can edit or delete one. Every successful change made through the application is RECORDED as one row, newest first; which of those rows you are shown is the role question above.

### What a row tells you

- `When` — the date and time the change completed.
- `User` — who made it. A row with no user attached shows as "system".
- `Method` — the kind of change: POST created something, PATCH or PUT edited something, DELETE removed something.
- `Path` — the address of what was changed, which is the most precise thing in the row. `/parts/42` is part 42 itself; `/bom-lines/91` is a single line on a bill of materials.
- `Entity` — the record the path was recognised as, with its id, for example "PART #42". A dash means the path did not match any of the known patterns; the path column still tells you what happened.

Most rows expand: use the control at the start of the row to see the values that were sent with the change. A delete usually expands to an empty set, because there was nothing to send. Passwords, tokens and secrets are stored as "\[redacted\]", so the trail never becomes somewhere to read a credential.

A row identifies what was touched by number, not by name: it says "PART #42", never the part number or the title, and nothing in the row is a link. That number is the one in the address bar when the item is open, so a row reading `/parts/42` is the part you reach at /parts/42 from [the parts list](https://saas.turboplm.com/parts).

### Narrowing it down

Two filters sit above the table. `Entity type` restricts to one kind of record, and `Search path` matches anywhere inside the path, ignoring case. The search runs when you press Enter or click the search button — typing alone does not filter. Empty the box and press Enter to go back to everything. Changing either filter returns you to page one. The pager reports the total as a count of entries and lets you change how many appear on a page.

> [!NOTE]
> The `Entity type` list is shorter than the set of things actually recorded. Process plans, operations, alternates, review decisions, document links and manufacturer parts all produce entries, but have no option in the dropdown. Use `Search path` for those — searching for "process-plans" or "operations" finds them. Records that have no entity pattern at all, such as projects, RFQs and quality records, are also only reachable by path search.

To follow one item, search for its path. Searching `/parts/42` finds changes to part 42 itself and to the things addressed underneath it, such as its revisions and its attributes. It is a plain text match, not a path match, so it also finds `/parts/420` — read the Path column rather than trusting the count.

### What is not in the log

This is the part that surprises people, and it is worth knowing before you go looking for something that was never recorded.

- Reading is not recorded. Only changes are. The log cannot tell you who looked at a drawing.
- Failed attempts are not recorded. A change refused because a revision was released, because a number was already taken, or because your role does not allow it, leaves no row. If something you tried is missing from the log, the most likely explanation is that it did not happen.
- Sign-ins and sign-outs are not recorded. The log covers work done on the data, not sessions.
- Work a supplier does in the supplier portal is not recorded here. A quote arriving against one of your RFQs leaves no row; the quote itself, on the RFQ, is the record of it.

Work done by an integration through an API key is attributed to the person who created that key: a key acts as its creator and never has more authority than they do. Nothing in the row marks it as machine-made, so if a colleague's name appears against a run of changes made at three in the morning, look for an integration before you ask them about it.

> [!WARNING]
> The log records the request that made a change, not a before-and-after picture of the record. It answers "who changed this part, and when", not "what did the description say last week". For the shape of a design at a point in time, take a baseline; to compare two revisions, use BOM Compare.

## See also

- [Change orders: affected items, effectivity and release](../changes/change-orders.md)
- [Lifecycle, and why a revision stops being editable](../concepts/lifecycle-and-the-edit-gate.md)
- [Working with parts](../product/working-with-parts.md)
- [Requirements and the traceability matrix](../product/requirements-and-traceability.md)
- [Comparing structures: BOM Compare and Baselines](../product/baselines-and-bom-compare.md)
- [Access groups and restricting individual items](../admin/access-groups-and-item-access.md)
