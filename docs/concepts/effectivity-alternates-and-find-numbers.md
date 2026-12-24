# Find numbers, effectivity and alternates

The three things on a BOM line that are not the quantity — what each one controls, and what it does not.

*In the app: `/parts/:id`*

---

A line on the `eBOM` tab says which part is used and how many. Three other fields on it are easy to skip past and change what the structure means: the find number, the effectivity dates and the alternates. This article is what each of them actually does.

## Find numbers

**Find number** — the position of a component on its parent's list, in the `Find #` column.  It is the number a drawing balloon points at and the number a shop floor packet is picked against, so it needs to stay put when the list is re-sorted.

Leave `Find #` empty when you add a component and it is assigned automatically: the next multiple of ten above the highest one already on this revision, so a new BOM numbers itself 10, 20, 30 and there is room to insert a line at 15 later. The eBOM always displays in find-number order.

- A find number must be unique within one parent revision. Reusing one is refused with "Find number already used".
- A part may appear only once on a given BOM. Adding it twice is refused with "Part is already on this BOM" — if you need four in two places, that is one line with a quantity of four and reference designators telling them apart.

> [!NOTE]
> Find numbers travel with the structure. They are the `Find` column of the CSV export, and in the STEP structure export the find number is written as the identifier of the assembly usage, which is where a receiving PDM system looks for an item number.

## Reference designators

`Reference designators` is free text — "R1, R2, C4" — shown in the `RefDes` column. Nothing parses it, counts it or checks it against the quantity. It is there to say which instances the line covers, and it travels through both exports: as the `RefDes` column in the CSV, and in the STEP structure export as the name of the assembly usage.

> [!NOTE]
> The STEP export deliberately leaves the format's own single-designator slot empty and carries the text as the usage name instead. A slot the schema says holds one designator would misrepresent a list like "R1, R2, R5" to any system that splits assemblies by designator.

## Effectivity

A line can carry a date range in the `Effective` field of the add or edit dialog. Either end can be left empty, and an empty end is open — a line with only a start date is effective from then onwards, and a line with neither is effective always. The `Effectivity` column reads "from 2026-03-03", "until 2026-06-01" or "2026-03-03 &rarr; 2026-06-01".

The `As of` date picker above the table is what those dates are for. Pick a date and the structure is filtered to the lines that were effective at that instant, at every level of the tree, and an `effectivity filter active` tag appears so you cannot mistake a filtered structure for the whole one. A line's start date is inclusive and its end date is exclusive: a line ending on 1 June is out of the structure from the first moment of 1 June.

> [!WARNING]
> Effectivity is a filter you apply, not a rule the tool enforces. It does not gate a release, it is not applied to the cost roll-up, and the CSV and STEP exports contain every line regardless — the CSV carries the two dates in its own columns so the receiving system can apply them. A line that has gone out of effect is still on the revision.

Effective dates are also refused if they are the wrong way round: "effectiveFrom must be before effectiveTo".

## Alternates

**Alternate** — an approved substitute recorded against one BOM line. It is the answer to "the specified capacitor is on eight weeks' lead, may we fit the other one" — recorded once, against the line, rather than in an email.

1. **Open the line for editing on the eBOM tab**
   In the tree view, the edit action is on any line whose owning assembly is itself In Work — the revision on this page for a first-level line, the sub-assembly above it for a deeper one — and only while the revision on this page is In Work and your role allows writing. A released revision on screen locks every row, however In Work a sub-assembly below it is; open that sub-assembly on its own page to edit its lines.
2. **Scroll to the Alternates section of the dialog**
   Search for the part, add an optional note, and add it.
3. **Check the eBOM row**
   The line now carries a "+1 alt" tag beside the part name; hovering it lists the alternate part numbers.

Two refusals worth knowing:

- "Alternate cannot be the same as the BOM line part" — a part cannot be its own substitute.
- "Part is already an alternate on this BOM line" — it is already recorded.

Alternates belong to the revision, like the rest of the eBOM, so they can only be added or removed while it is In Work — and they are copied forward when you create the next revision, along with the line itself.

> [!NOTE]
> The reason to record an alternate before the swap happens is what it does to the as-built record. When a build unit is recorded as consuming a part against a BOM line, the deviation report asks whether that part is an approved alternate of the line. If it is, the row reads `Substituted` and the quantity counts against the planned line. If it is not, the same swap becomes two defects: the planned part reads `Missing` and the fitted one `Unplanned`. A short build is still a `Qty mismatch` either way — an approved alternate does not hide a shortfall.

## A change order's effectivity is a different thing

A change order carries one `Effectivity date` for the whole change. It is editable only while the change order is a draft, and the release confirmation shows what will be recorded as "Effectivity date: …" — reading "today" when the field is empty, because releasing stamps the day it was released. It is a recorded statement of when the change takes effect — it does not filter any structure, and the `As of`  picker does not read it.

> [!NOTE]
> The change-order record can hold a serial-number cut-in ("from S/N 0042") instead of a date, and the two are mutually exclusive — setting both is refused with "Set either effectivityDate or effectiveFromSerial, not both", because a cut-in that is both a date and a unit is ambiguous. A change order carrying a serial cut-in is not date-stamped at release, so the two never collide. The change order screen offers only the date field; the serial cut-in is reachable through the API, and it stays editable through review rather than only in draft, because the serial a change starts at is often pinned down late.

## See also

- [Parts and revisions](../concepts/parts-and-revisions.md)
- [Lifecycle, and why a revision stops being editable](../concepts/lifecycle-and-the-edit-gate.md)
- [eBOM, mBOM and cBOM: three structures, one product](../concepts/ebom-mbom-and-cbom.md)
- [Build units, as-built records and recall](../manufacturing/build-units-genealogy-and-recall.md)
- [Change orders: affected items, effectivity and release](../changes/change-orders.md)
