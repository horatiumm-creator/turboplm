# Nonconformances and corrective actions

Record what went wrong, contain it, and run the corrective action through to verified and closed — including the two ways a quality record turns into a change.

*In the app: `/quality`, `/ncrs/:id`, `/capas/:id`*

---

`Manufacturing &rsaquo; Quality` holds two kinds of record, on two tabs, and they do different jobs.

- **Nonconformance** — one thing that went wrong, on one part, at one moment. Numbered NCR-10001 upwards. It answers what was found, how bad it is, how many are affected, and what was decided about the material .
- **Corrective action** — the investigation that stops it happening again. Numbered CAPA-10001 upwards. One corrective action usually gathers several nonconformances underneath it .

A nonconformance can be closed on its own — plenty of them are a one-off with an obvious disposition. Open a corrective action when the same failure keeps coming back, or when somebody has asked for a root cause.

## Raising a nonconformance

**Raise NCR** on the `Nonconformances` tab opens the form. Only `Title` and `Description` are required; everything else can be filled in later from the record itself.

- `Title` — what was found, in one line. This is what people read in the list, so &ldquo;Bore undersize on 12 housings&rdquo; beats &ldquo;NCR&rdquo;.
- `Description` — what is wrong and where it was detected. This text is also what fills in the reason on a change order if you escalate later, so it is worth writing properly the first time.
- `Severity` — Minor, Major or Critical. It sets the priority of any change order raised from this record, so it is not only a colour.
- `Quantity affected` — how many pieces, if you know.
- `Lot / serial` — free text. The lot code or serial the material came with.
- `Affected part` — the part the nonconformance is against. Optional here, but the form says why it matters: without a part you cannot raise a change order from the record later.

Saving takes you straight to the record. The detail page also shows a `Revision`  row, which names the specific revision the nonconformance is against when the record carries one.

> [!NOTE]
> Where a nonconformance is tied to a tracked build unit, it appears on that unit&rsquo;s own page under `Nonconformances`, so its build history and its quality history sit on one screen. The **Raise NCR** form has no picker for that link — what you type in `Lot / serial` is plain text and is not matched against build units.

## Working a nonconformance

The action bar on the record carries the whole lifecycle:

1. **Open**
   Where every nonconformance starts. Use Edit to fill in severity, quantity, lot or serial, and the disposition.
2. **Contain**
   Moves it to Contained: the suspect material is quarantined, the bleeding has stopped, but the record is not finished. Only available while it is Open.
3. **Close**
   Available from Open or Contained. Stamps who closed it and when. A disposition has to be recorded first.
4. **Reopen**
   Takes a closed record back to Open and clears the closed stamp, for when the disposition turns out to be wrong.

The `Disposition` is set in the **Edit** modal, and it is the decision about the material itself: `Use as is`, `Rework`, `Scrap`  or `Return to vendor`.

> [!WARNING]
> Closing without a disposition is refused with &ldquo;Set a disposition before closing&rdquo;. That is deliberate: a closed nonconformance with no decision recorded against the material is the record an auditor asks about and nobody can answer. Set the disposition in **Edit**, then close.

A closed record is read-only. **Edit** disappears and the server answers &ldquo;NCR NCR-10007 is closed&rdquo; — reopen it, change it, close it again. Taking an action from the wrong state is refused in the same words the record uses, for example &ldquo;Cannot contain: NCR NCR-10007 is CONTAINED (requires OPEN)&rdquo;.

## Linking to a corrective action

The `Corrective action` card at the foot of a nonconformance links it to a CAPA. The picker offers corrective actions that are not closed; pick one and the link is made immediately, with **Unlink** to undo it. The same link is what the corrective action lists under `Linked nonconformances`, and what its closing rule checks.

## Raising a change from a nonconformance

When the fix is a design change rather than a rework, **Raise ECN from this NCR**  turns the record into a draft change order without retyping it. The button only appears when the record has a part, has no change order yet, and is not closed.

What it creates:

- A change order in Draft, titled "NCR NCR-10007: \<the nonconformance title\>".
- The reason on the change order is the description from the nonconformance.
- The priority comes from the severity: Critical raises a Critical change, Major raises a High one, Minor raises a Medium one.
- One item on the change, for the affected part, starting from that part’s latest released revision where it has one, and described as "Raised from NCR-10007".
- A notification to whoever raised the nonconformance, so the person who found the problem hears that a change came out of it.

Three refusals, and what each one means:

- &ldquo;This NCR already has an ECN&rdquo;. One change order per nonconformance. The existing one is linked in the `Engineering change` row.
- &ldquo;Set the affected part before raising an ECN&rdquo;. A change order changes a part, so the record has to name one. Add it with **Edit**.
- &ldquo;Part P-10004 is already on active ECN ECN-10012&rdquo;. A part can only be on one active change order at a time. Fold this problem into that change instead of opening a second one.

## Corrective actions

**New CAPA** on the `Corrective actions` tab needs a `Title`, a `Problem statement` and an `Owner`, with an optional `Due date`. The owner is the person accountable for the investigation, not necessarily the person who raises it.

The record is laid out as an **8D-style** investigation. The `Investigation` card has five sections, all edited through the single **Edit** modal, and each shows a prompt while it is empty:

- `Problem` — what is happening, stated so somebody outside the team understands it.
- `Containment` — what was done immediately to limit the impact.
- `Root cause` — why it happened. Required before verification.
- `Corrective action` — what fixes this occurrence. Required before verification.
- `Preventive action` — what stops it happening again.

### The status of a corrective action

1. **Start**
   Open → In Progress. Work has begun.
2. **Verify**
   In Progress → Verified, and stamps the verified date. This is the point at which somebody has checked the corrective action actually worked.
3. **Close**
   Verified → Closed, and stamps the closed date.
4. **Reopen**
   From Verified or Closed back to In Progress, clearing the verified and closed dates. Use it when the problem comes back.

> [!WARNING]
> Two gates, both of which name what is missing. Verifying is refused until a root cause and a corrective action are both recorded: &ldquo;Record a root cause and a corrective action before verifying&rdquo;. Closing is refused while any linked nonconformance is not Closed — Contained counts as still open here — and the message lists them: &ldquo;Cannot close: these NCRs are still open: NCR-10007, NCR-10009&rdquo;. Close those first: the point of the rule is that a corrective action cannot be finished while the material it came from is still undecided.

Both gates are also shown on the page before you press anything: an amber banner appears while the record is In Progress and missing a root cause or corrective action, and another while it is Verified with nonconformances still open, naming them. A closed corrective action is read-only in the same way a closed nonconformance is (&ldquo;CAPA CAPA-10003 is closed&rdquo;) — reopen it to change anything.

## Who can do this

A **VIEWER** can read every quality record but cannot raise one, edit one or move its status; both detail pages say so where the action bar would be. Everyone else can work both kinds of record.

## See also

- [Build units, as-built records and recall](../manufacturing/build-units-genealogy-and-recall.md)
- [Service records and the as-maintained configuration](../manufacturing/service-and-as-maintained.md)
- [Change orders: affected items, effectivity and release](../changes/change-orders.md)
