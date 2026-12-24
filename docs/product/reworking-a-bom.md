# Reworking a BOM

Putting the find numbers back in order in one pass, and swapping a part for another everywhere it is used — including why most usages cannot be changed.

*In the app: `/parts/:id`*

---

The **eBOM** tab edits one line at a time, which is the right shape for one change of mind. This article is about the two jobs that are not: putting the find numbers back into order after a few rounds of insertions and deletions, and swapping one part for another everywhere it is used.

Both are single requests rather than a loop of edits, and in both cases that is the feature rather than an optimisation — the reasons are below.

## Renumbering the find numbers

**Renumber in tens** is on the eBOM toolbar, between **Import from CAD** and **Add component**. It reassigns the first-level find numbers as 10, 20, 30 and so on, following the order the table is already showing them in, and it does the whole thing in one request.

The button is only there while the revision is In Work — the edit gate applies to this exactly as it does to a single line — and only when there is more than one first-level line, because below that there is nothing to resequence.

Tens rather than ones for the same reason new lines are issued in tens: it leaves room. After renumbering, a line that belongs between 20 and 30 can be given 25 without touching anything else. Renumbering is the thing to do when you have run out of that room, or when the numbers no longer match the balloons on the drawing.

A line already sitting on its target number is left out of the request altogether. An update that changes nothing is still an audit entry saying somebody edited the line, and a trail full of those makes the real edits harder to find later. When every line is already in place nothing is sent at all and the page says `The find numbers are already 10, 20, 30…`.

### Why this is one request and not twenty

Done a line at a time, a resequence collides with itself. A find number is unique within a parent revision, so the instant you set line A to 20 while line B still holds 20, the save is refused — and the two lines you most often want to swap are exactly the case that hits it. The fix by hand is a detour: move B to a number nobody is using, move A to 20, then move B to 30. Three edits, and a temporary value you have to remember to clear up, to exchange two lines.

A batch has neither problem, and both halves of that are deliberate. Every rule is checked against the BOM the batch *would produce* rather than the one currently stored, so freeing a number and filling it in the same breath is legal where one-at-a-time editing refused it. And the lines whose numbers change are first written to a parking range above everything in play, then written to their real values, so no moment in the middle ever has two lines holding one number. Removing that detour is the whole reason the button exists instead of a hint telling you to work around it.

> [!WARNING]
> It is all or nothing. One refused line fails the whole request and nothing at all is written, because a half-applied resequence is a structure nobody designed and you cannot tell which half landed without diffing the BOM against what you meant. Refusals name the operation that caused them, so the message reads like `operations[3]: find number 30 would be used twice on this BOM once the whole batch is applied` .

> [!NOTE]
> There is no need to clear the `As of` date first. **Renumber in tens** always covers the whole first level of the revision, even when the filter is hiding part of it — renumbering only the visible lines would ask for a number a hidden line already holds, which is what the refusal above describes. With a filter on, the confirmation says so: it reports the count as every line of the revision, including the ones the `As of` filter is hiding.

> [!NOTE]
> A batch is capped at 500 operations. A first level longer than that answers `operations has 640 entries, more than the 500 this endpoint accepts. Split it, or use the spreadsheet import for a whole-BOM load.`  — which is the honest answer, since a BOM of that size is a load rather than an edit. That import is not on this toolbar: it is on [ERP Exchange](https://saas.turboplm.com/erp), in the `Import` card with **BOM lines** selected.

Only the first level moves, and only the find numbers. Deeper rows in the tree belong to the child revisions and are renumbered by opening the child part; quantities, units, reference designators, notes and effectivity are left exactly as they were.

## Replacing a part across BOMs

**Replace across BOMs** is on the revision row above the tabs, with the other revision actions, rather than on any one revision&rsquo;s eBOM tab. That placement is the point: the action rewrites *other* assemblies&rsquo; BOMs, not this part&rsquo;s own structure. A **VIEWER** does not see it.

This is the action the obsolescence report implies. When a component is going end-of-life and you have settled on what replaces it, **Where Used** names the assemblies that carry it; this makes the swap without opening each of them by hand.

> [!WARNING]
> **Most usages normally cannot be changed, and that is not a fault.** A BOM may only be edited while its revision is In Work, and a released BOM is the record of what was released — editing it would rewrite what shipped. So on a part that has been in production for a while, &ldquo;three of these forty can be changed&rdquo; is the normal answer, and the other thirty-seven are listed with a reason each rather than left out. The screen is built this way because the alternative is worse than useless: quietly changing the three and reporting success would leave you believing the part was gone from your product.

1. **Press Replace across BOMs**
   The dialog is titled "Replace \<part number\> across BOMs" and opens with nothing selected.
2. **Choose the replacement**
   The box reads "Replace with… (search by part number or name)" and searches as you type. The part you are standing on is not in the list — a part cannot replace itself.
3. **Read the preview**
   It runs as soon as you choose, and writes nothing. Four counts appear, then up to two tables: what would change, and what cannot. A note above them says so in words: "Nothing has been changed yet — this is a preview of what the swap would do."
4. **Press the Replace button**
   It names the number it is about to change — "Replace 3 usages" — and stays disabled while that number is zero. Close leaves without writing anything. Nothing is written until you press it.

The preview being the default is not caution for its own sake. A structural edit across assemblies other people own is not something to do because a request arrived without a flag, so the safe reading of the instruction is always the preview.

### The four counts

- `Usages in total` — every BOM line anywhere in the workspace that carries this part, at any lifecycle state.
- `Would change` — the lines the swap can actually write. After you apply it, the same figure is relabelled `Changed`.
- `Cannot change` — the lines left exactly as they are, each with its own reason.
- `Restricted` — usages in assemblies you are not allowed to read.

All four sit in one row at the same size, and the table of blocked usages is never collapsed behind a &ldquo;show more&rdquo;. The count that cannot be changed is not a footnote to the count that can — on an established part it is usually the larger of the two, and it is the number that tells you how much work is left.

### Why a usage cannot be changed

Each blocked row carries its own verdict in the `Why not` column, with a sentence under it. The whole operation is never failed on the first obstacle, because a swap across forty assemblies will always hit one somewhere, and failing everything at that point would make the feature useless exactly when it matters.

- `Revision is not In Work` — by far the commonest, and the one the whole screen is shaped around: `Revision B is RELEASED and cannot be modified. A released BOM records what was released — revise the part and make the change on the new revision.` The remedy is to revise that parent and make the change on the new revision, usually under a change order.
- `No write access` — `You do not have write access to this assembly, so this usage was left as it is.` Somebody who can write that assembly has to make the same swap.
- `Replacement already on this BOM` — the parent already carries the replacement, and a part may appear only once per revision. See below.
- `Would create a cycle` — the parent is reachable from the replacement, so the swap would make the structure contain itself. The message names both parts.

### Two lines are not merged

Where the replacement is already on the assembly, the obvious-looking move would be to add the quantities together and delete the old line. The swap refuses instead:

`BRK-200 is already on this BOM, and a part may appear only once per revision. Decide whether the two uses should be merged, and by what quantity — this endpoint will not guess.`

Whether those are two uses of one part or one use and a spare is a judgement about the design, and it is often recorded nowhere but the reference designators. Summing them would silently change a quantity that somebody chose. Open that assembly and decide.

### Restricted assemblies are counted, never dropped

Where you cannot read the parent, the row still appears — as a plain `Restricted` tag instead of a link to the part — and it is still counted:

`2 usages are in an assembly you may not read, shown as &ldquo;Restricted&rdquo;. They are counted here and were not changed — somebody with access to them has to make the same swap.`

Dropping those rows would be the more comfortable screen and the wrong one. A total that silently omitted them would tell you the part had been dealt with everywhere while two assemblies still carried it, and nothing on the page would ever say otherwise.

### What the swap changes, and what it leaves alone

Only the child part on the line changes. The find number, quantity, unit of measure, reference designators and effectivity are all untouched, because they record the *position* in the assembly rather than which part sits in it — position 40 is still position 40 when a different connector goes into it.

There is one exception, and it is reported rather than left for you to find. Where a line pinned a specific revision of the part being replaced, the pin cannot carry across — it names a revision of a part that is no longer on the line — so it is cleared and the number of lines affected is stated:

`2 lines pinned a specific revision of CON-118. A pin names a revision of the part being replaced and cannot carry across, so it was cleared and those lines now resolve to the released revision of CON-119.`

> [!WARNING]
> If the facts change while the swap runs — somebody releases one of those revisions, or makes the same swap from another window — fewer lines match than were planned, and you get the numbers rather than a success message: `28 of 30 usages were replaced — the rest changed while this ran (a release, or the same swap from elsewhere). Re-run the preview to see the current state.`  Choose the replacement again to re-run the preview and see where things actually stand.

> [!NOTE]
> The swap is a BOM edit and nothing more. It does not mark the old part obsolete, revise anything, raise a change order or submit anything for review. Retiring the old part and revising the released assemblies that still carry it are separate jobs, and the blocked table is the list of assemblies they apply to.

## See also

- [Building the eBOM](../product/building-the-ebom.md)
- [Component obsolescence](../sourcing/component-obsolescence.md)
- [Lifecycle, and why a revision stops being editable](../concepts/lifecycle-and-the-edit-gate.md)
- [Find numbers, effectivity and alternates](../concepts/effectivity-alternates-and-find-numbers.md)
