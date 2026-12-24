# Waivers

Bounded permission, granted in advance by a named person, to ship something that does not match its released design — and how that differs from a deviation report.

*In the app: `/waivers`*

---

**waiver** — bounded permission, granted in advance by a named person, to ship something that does not match its released design. It names the part, says why the departure is acceptable, and — this is the part that makes it a waiver rather than a note — says over how much production: a quantity, a date, or both.

It is *not* a deviation report. The `As-built vs as-designed` card on a build unit compares what was actually consumed against the eBOM it was meant to be built to. That is an observation, after the fact, and it carries no approval and no authority — nobody signed it, and it permits nothing. A waiver is the opposite kind of document: a decision taken **before** the units ship, by somebody other than the person asking, for a measured amount of production.

> [!WARNING]
> The two must never be read for each other. A deviation on a unit tells you something happened; it does not tell you anybody agreed to it. A pile of deviations with no waiver behind them is not a set of approved departures, it is a set of unapproved ones that nobody has decided about yet.

The register is at `Manufacturing &rsaquo; Waivers`. Waivers are numbered `WVR-10001` upward from your organisation&rsquo;s own sequence.

## Who can do what

A waiver is not one of the access-controlled item types; the *part* it waives is. Requesting, approving, rejecting, closing and recording usage are all treated as writing that part&rsquo;s engineering record, because granting or consuming permission to depart from a design is exactly that. So the gate is the part&rsquo;s own write access: a part you cannot read answers 404 as though the waiver were not there, and one you can read but not change answers 403.

A **VIEWER** can read the register and open any waiver, but sees none of the action buttons — no **Request a waiver**, no **Approve**, no **Record a usage**.

## Requesting one

1. **Press Request a waiver**
   Top right of the register.
2. **Say what departure is being permitted**
   Title is the one-line version. Justification is why this departure is acceptable and over what production — it is the field an auditor reads first, and it survives a rejection.
3. **Pick the part**
   Search by part number or name. This cannot be changed afterwards, so get it right now.
4. **Link an ECN if there is one**
   Optional. Use it when the waiver covers production while a change is in flight.
5. **Set the bound — a quantity, a date, or both**
   Quantity limit is a positive whole number of units. Expires at is a date and time. At least one is required.
6. **Press Create**
   The waiver is created as a Draft and its detail opens. A draft permits nothing yet.

### Why it has to be bounded

Both bounds are optional and at least one is required. Submit neither and the server refuses with `A waiver must be bounded: set a quantityLimit, an expiresAt, or both`.

That is not form validation being fussy. A waiver with no quantity and no date is permanent, unmeasured permission to ship something that does not match its drawing — which is not a waiver at all, it is a quiet amendment to the design that never went through a change order. The bound is the whole difference between &ldquo;we accepted forty of these&rdquo; and &ldquo;we stopped building to the drawing&rdquo;.

A quantity that is not a positive whole number is refused with `quantityLimit must be a positive whole number of units`. Both bounds are also enforced by the database; the route checks them first so that a plain bad request comes back as one rather than as a server fault.

> [!NOTE]
> On an edit, the bound is re-checked against the *merged* result, not just the fields you sent. Clearing `Quantity limit` on a waiver that has no date is therefore refused with the same sentence — the edit would have left it unbounded.

### A past expiry date is accepted on purpose

Nothing stops you setting `Expires at` to a date that has already gone, and there is no warning. A retrospective waiver is a real document: it records that a departure which already happened was reviewed and accepted. Refusing to let anyone write that down would not make the departure go away, it would just leave it undocumented.

What a retrospective waiver cannot do is permit a future shipment, and it does not — it reports as `Expired` the moment it is approved, and recording a usage against it is refused.

## The lifecycle

Draft &rarr; Pending &rarr; Approved, with Rejected and Closed as the two ends, and Expired computed rather than chosen.

- **Draft** — yours to edit or delete. **Submit for approval** moves it on. A draft permits nothing: recording a usage against it is refused with `Waiver WVR-10001 is DRAFT and permits nothing until it is approved`.
- **Pending** — somebody has been asked to decide. Still editable, and **Approve** and **Reject** both appear.
- **Approved** — the only state that permits anything. Usage can be recorded against it, and **Close** ends it early.
- **Rejected** and **Closed** — terminal. Neither permits anything, and the refusal names which it is: `Waiver WVR-10001 was rejected` or `Waiver WVR-10001 was closed on 14 Oct 2026`.

Every action checks the state it expects and says what it found: `Cannot approve: waiver WVR-10001 is DRAFT (requires PENDING)`. Only a Draft can be deleted — once submitted, the waiver is a record, and an approved one has units recorded against it whose rows would go with it, deleting the answer to &ldquo;what shipped under this exception&rdquo; along with the exception.

> [!WARNING]
> The part cannot be re-pointed after creation. `Part` is disabled on an edit, and sending it anyway is refused with `A waiver&rsquo;s part cannot be changed — raise a waiver against the other part instead`. Re-pointing would carry this waiver&rsquo;s number, its justification and its place in somebody&rsquo;s approval queue onto a different design.

### You cannot approve your own

If you requested it, **Approve** is refused with `You requested waiver WVR-10001, so you cannot approve it — a waiver must be approved by somebody other than the requester`. A bounded exception somebody granted themselves is not a control, it is a note to file; this record&rsquo;s entire value is that a second person looked at the departure and accepted it.

An **ADMIN** is exempt, and that is deliberate rather than an oversight. A great many installations are one or two people, and they would otherwise have no way to approve any waiver at all — the practical alternative is not better separation of duties, it is somebody editing the row in the database, where nothing records who did it. The control the exemption keeps is **attribution**: the approver is stamped with the admin&rsquo;s own identity, the request is audited, and the register shows plainly in `Requested by` and `Approved by` that the same person asked and granted.

Approving a waiver whose window has already closed is refused, naming the date: `Cannot approve waiver WVR-10001: it expired on 14 Oct 2026. Re-date it before approving.` Writing Approved onto a permission that permits nothing would leave a row in the register reading as live until somebody tried to use it.

### A rejection keeps its reason

**Reject** asks for a `Reason` and will not proceed without one. The reason is **appended to the waiver&rsquo;s notes** with its author and date — `Rejected by Dana Ruiz on 14 Oct 2026: the clearance is load-bearing on this bracket` — and the notes are shown on the detail drawer.

There is no separate rejection-reason field, and that is the point: why a bounded exception was refused is the one fact a rejected waiver has to keep. It is what stops the same request coming back next week, and it is what an auditor asks for. Appended rather than overwritten, so the justification the requester wrote survives beside the answer.

## Recording what shipped under it

An approved waiver permits a measured amount of production, and the measurement is the list of units. **Record a usage** on the detail drawer adds one, under `Units shipped under this waiver`.

1. **Press Record a usage**
   Beside the Units shipped under this waiver heading.
2. **Find the build unit**
   Search by serial or lot identifier. The list shows each unit with its part number and status.
3. **Add a note if it helps**
   Optional, and the place to say which batch or work order this was.
4. **Press Record**
   Used goes up by one and Remaining comes down by one.

One unit per waiver, and the unit has to be the right kind of unit. The refusals are:

- `SN-0042 is already recorded against waiver WVR-10001` — one unit cannot spend the allowance twice, and two rows would double it in anything that counts them.
- `SN-0042 is a unit of BRK-220, which neither is nor uses BRK-114 — waiver WVR-10001 can only be consumed by a unit of that part or of an assembly that uses it`. The check walks upward through the structure; the unit&rsquo;s part is named only if you may see it, and if the walk hit its depth cap the message says so rather than claiming a structural conclusion it cannot support.
- `Waiver WVR-10001 expired on 14 Oct 2026` or `Waiver WVR-10001 is fully consumed: all 50 units of its allowance have already been recorded` — each branch names the specific bound that stopped it, because &ldquo;cannot be used&rdquo; tells a planner nothing they can act on.

### Remaining is computed, never stored

`Remaining` is the quantity limit minus the number of usage rows, worked out on every read. There is no counter column anywhere — one drifts the first time a row is deleted or two requests race, and the question actually asked when a unit comes back from the field, *which units went out under this waiver*, is one a counter cannot answer at all.

> [!NOTE]
> Because it is computed, a usage recorded in error can be undone. **Delete** on a usage row gives the allowance back: a fully consumed waiver that was reporting Expired goes back to Approved with one unit left. A stored terminal status would have made that unrecoverable, which is why it is not stored.

A waiver with no quantity bound shows `&mdash;` under Limit and Remaining, never `0` — zero reads as fully consumed, and no bound is not the same thing.

`Used` and `Remaining` count *every* usage row, including ones whose build unit you may not read. A unit nobody here can name still spent a unit of the allowance.

## Expiry bites with nobody acting

There is no background job in this product, and no refusal depends on one having run. Every read works out what the waiver *is* from its expiry date against the clock, and the consumption check does the same inside the transaction that would have written the row. The register is truthful the moment you open it, not the moment some overnight task last succeeded.

Expiry overrides **Approved only**. Approved is the only state that permits anything, so it is the only one where a passed date changes what the record means. A Draft whose date has slipped stays a Draft — collapsing it to Expired would be actively harmful, because only a Draft or a Pending waiver can be edited, so the one repair it needs (re-date it) would be the one thing refused.

## Reading the register

### Status is what the waiver is, not what the column says

The `Status` column shows the effective status — what the waiver is right now. An approved waiver whose date has passed, or whose allowance is spent, reads `Expired`. Where that differs from the value stored on the row, the stored one is shown quietly beside it as `recorded: Approved`, so the screen is not hiding a fact either. When a waiver cannot take one more unit, the reason appears under its status — the same sentence the refusal would give you.

### The status filter applies expiry but not the quantity

Filtering by `Approved` can still return a fully consumed waiver, and the text beside the filter says so: *Expiry is applied by this filter; a spent quantity is not.* Deciding otherwise would need a count for every row, which the query cannot express, and filtering afterwards would make the total a lie. `Remaining` and the note under each status answer it exactly, per row.

### A restricted row stays, and still counts

> [!WARNING]
> A waiver against a part you have no access to is redacted in place — shown as `Restricted` — and still counted. It is never dropped. A register that silently dropped the rows you hold no grant for would answer &ldquo;no outstanding exceptions&rdquo; when there are three, which is a dangerous situation reported as a safe one. The same applies to a restricted ECN on a waiver, and to a usage row whose build unit you cannot read.

The count under the table is the number of waivers *matching the filter*, not the number of rows on the page, so a short page is never mistaken for a short register. Paging and redaction answer different questions: a redacted row still occupies its place in the total, which is what stops &ldquo;no outstanding exceptions&rdquo; being inferred from a page that simply ended.

Open the [waiver register](https://saas.turboplm.com/waivers) to see where your organisation stands. A live waiver also surfaces as an advisory when somebody checks whether a revision of that part is ready to release — the person about to release it is the right person to be reminded that a departure is permitted and to check it still describes what they are releasing.

## See also

- [Build units, as-built records and recall](../manufacturing/build-units-genealogy-and-recall.md)
- [Nonconformances and corrective actions](../manufacturing/quality-ncrs-and-capas.md)
- [Releasing an assembly](../product/releasing-an-assembly.md)
- [Access groups and restricting individual items](../admin/access-groups-and-item-access.md)
