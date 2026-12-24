# Build units, as-built records and recall

Record what was actually built — serials and lots — what went into each one, how it differs from the design, and which shipped units contain a suspect lot.

*In the app: `/build-units`, `/build-units/:id`, `/traceability`*

---

The eBOM says what should be built. A build unit says what was. Everything under `Manufacturing &rsaquo; Build Units` is a record of real hardware: the serial or lot code on it, the revision it was built to, and the units that went inside it.

There are two kinds, and they are the same sort of record:

- **Serial** — one physical object. Its quantity is exactly 1 and the field is locked to it .
- **Lot** — a batch, with a quantity greater than zero. A lot can be split across several parents until it is used up .

Because both are one kind of record, a trace does not care which it walks through: a lot of cells inside a pack inside a vehicle is one chain.

## Creating a build unit

**New build unit** on [the build units list](https://saas.turboplm.com/build-units) opens the form.

1. **Pick the kind, and the quantity if it is a lot**
   A serial is fixed at quantity 1. A lot needs a quantity — that is the size of the batch, and it is the ceiling on how much of it can be consumed later.
2. **Leave Identifier blank unless you have one to type**
   Blank generates the next number: SN-10001 upwards for serials, LOT-10001 upwards for lots. Serials and lots draw from separate runs. A typed identifier must be unique — a clash is refused with "Identifier SN-10042 is already in use".
3. **Choose the part, then the revision it is built to**
   Only released revisions are offered. If the picker says the part has no released revision yet, that part cannot be built to yet — release a revision first.
4. **Add notes if they are worth keeping**
   Work order, cell, operator. Free text.

> [!NOTE]
> The revision you choose is not decoration. It is the baseline the deviation report compares the finished unit against, so building to the wrong revision makes every later comparison wrong. Building to an unreleased revision is refused outright, with &ldquo;Cannot build to C: it is IN\_WORK&rdquo;.

## The status of a unit

A unit moves through these states, using the buttons on its own page:

- **In Progress** — the unit is being built. This is the only state in which its as-built record can be changed .
- **Completed** — **Complete** stamps the built date and freezes the as-built record .
- **Shipped** — **Ship** stamps the shipped date. A shipped unit can no longer be edited at all .
- **Scrapped** — **Scrap**, available from In Progress or Completed .

**Reopen** takes a Completed unit back to In Progress and clears its built date, which is how you correct an as-built record you have already closed.

> [!WARNING]
> Two refusals to know about. Reopening is refused once a parent has consumed the unit — &ldquo;Cannot reopen: SN-10005 is already built into SN-10011&rdquo; — because changing what is inside it would invalidate that parent&rsquo;s record. And scrapping cannot be undone through the app: there is no transition out of Scrapped, so a mistake there is permanent data.

Editing the identifier, quantity or notes stops once the unit is Shipped or Scrapped; the **Edit** button disappears and the server answers &ldquo;SN-10005 is SHIPPED and cannot be modified&rdquo;. Reducing a lot&rsquo;s quantity below what parents have already drawn from it is refused too, and the message says how much is already consumed.

## Recording what went into it

The `As-built record` card is the list of units consumed by this one. **Add consumed unit** appears only while the parent is In Progress.

- `Unit consumed` — search by serial or lot code. Only Completed and Shipped units are offered: you cannot build something into a product before it is itself finished. Forced through anyway, the server answers &ldquo;LOT-10004 is IN\_PROGRESS and cannot be consumed&rdquo;.
- `Quantity consumed` — how much of it went in. For a lot this draws down its remaining balance.
- `eBOM line satisfied` — which line of the design this consumption covers. Leave it blank to record an unplanned consumption.

These are the refusals you will meet, and what each one means:

- &ldquo;SN-10011 is COMPLETED — reopen it to change the as-built record&rdquo;. The parent is finished. Reopen it, add the line, complete it again.
- &ldquo;SN-10004 is already built into SN-10009&rdquo;. One physical object is in one place. If it really came back out, remove it from the other parent first — or record the removal as a service part swap.
- &ldquo;Cannot consume 5 of LOT-10002: only 3 of 10 remains&rdquo;. A lot can be split across many parents, but not beyond its own quantity.
- &ldquo;LOT-10002 is already recorded on SN-10011 — remove that line first&rdquo;. One line per child on a parent; change the existing line rather than adding a second.
- &ldquo;Recording this consumption would create a genealogy cycle&rdquo;. The unit you are consuming already contains this one, somewhere further down.

> [!NOTE]
> Leaving `eBOM line satisfied` blank is allowed on purpose. What is being recorded is reality, and reality sometimes includes a part nobody planned. It shows in the table as an unplanned line, and in the deviation report as Unplanned.

### Substitutions are worked out for you

If the unit you picked is of a different part from the one on the eBOM line you pointed at, the line is flagged as a substitution automatically — you never set that flag yourself. The modal warns before you save (&ldquo;Recorded as a substitution: P-10044 in place of P-10012&rdquo;) so the tag is not a surprise afterwards.

## Genealogy

The `Genealogy` card shows what went into this unit, several levels down, as an expandable tree. Each row is a consumed unit with its part, the quantity consumed and its current status. The walk stops at fifteen levels; a row that has more underneath it than the walk reached is tagged &ldquo;depth limit — not expanded&rdquo;.

The reverse view is on the unit&rsquo;s header, under `Consumed by`: the parents this unit went into.

## As-built versus as-designed

The `As-built vs as-designed` card compares the as-built record against the eBOM of the revision the unit was built to. One row per part, worst first:

> [!NOTE]
> The `Planned` figure is the eBOM quantity multiplied by the unit&rsquo;s own quantity. For a serial that multiplier is 1, so nothing changes; for a lot of 10 assemblies a line of 4 per assembly is expected to have drawn 40. Record what the whole lot consumed, not what one of them did, or every row reads Qty mismatch.

- **Qty mismatch** — planned and built quantities differ. A shortfall counts here even when an alternate was involved, so a short build cannot hide behind a substitution .
- **Missing** — on the eBOM, never consumed.
- **Unplanned** — consumed, not on the eBOM.
- **Substituted** — an approved alternate of the planned part was used. Reported distinctly, not as a defect — the plan was met, just not with the first-choice part .
- **Match** — planned and built agree.

Only an approved alternate of the planned part reads as Substituted. A swap to anything else reads as two rows — the planned part Missing, the fitted part Unplanned — with the `Stood in for` column naming the link between them, so the pair reads as one event rather than two unrelated defects.

The `Nonconformances` card at the foot of the page lists quality records raised against this unit, so its build history and its quality history sit on one screen.

## Tracing forward: the recall question

Genealogy answers &ldquo;what is in this unit&rdquo;. [Traceability](https://saas.turboplm.com/traceability) answers the opposite question, which is the one that matters when a lot turns out to be bad: what did this end up inside, and how much of it has left the building.

1. **Pick the suspect serial or lot**
   One search box at the top of the page, by identifier.
2. **Read the shipped count first**
   Shipped units containing this one is the large figure. Red means those units are out of your hands and someone has to act on them; green means nothing has left. The three tiles beside it — Units affected, Still in-house, Already scrapped — break the same set down into what you can still stop and what is already written off.
3. **Work from the Shipped units to act on table**
   Copy identifiers puts the whole list on your clipboard, ready to paste into a recall or customer notice.
4. **Use the full forward trace for the rest**
   Every unit the suspect one ended up in, nearest first. Levels up is how many consumptions away it is; How it got in spells out the chain, and top level marks the units nothing else contains.

Two answers that are not tables, and are easy to misread:

- A unit that was shipped without ever being built into anything gets a warning rather than a trace — it went out on its own, so the recall set is that unit itself.
- A unit that has not been consumed anywhere and has not shipped gets an empty state, which means exactly what it says: nothing to chase.

## Who can do this

A **VIEWER** can read every screen here but cannot create a unit, record a consumption or change a status. On a unit&rsquo;s own page the reason is written out (&ldquo;An engineer account is needed to build or change this unit&rdquo;); on the list the **New build unit** button is not shown at all. Where item-level access has been applied to a unit, someone without write access to that unit is refused with &ldquo;You do not have write access to this build unit&rdquo; even though they can see it.

## See also

- [Service records and the as-maintained configuration](../manufacturing/service-and-as-maintained.md)
- [Nonconformances and corrective actions](../manufacturing/quality-ncrs-and-capas.md)
- [Process plans and the mBOM](../manufacturing/process-plans-and-the-mbom.md)
