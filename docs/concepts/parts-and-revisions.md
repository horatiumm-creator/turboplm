# Parts and revisions

A part is a permanent identity; a revision is one version of its design, and almost every rule in this tool applies to the revision rather than the part.

*In the app: `/parts`, `/parts/:id`*

---

A part page shows two different objects stacked on top of each other, and telling them apart explains most of what the tool will and will not let you do.

- **Part** — the permanent identity of the thing. It owns the part number, name, description, category, unit of measure and unit cost. It is created once and it never becomes a different part.
- **Revision** — one version of that part's design. It owns the eBOM, the process plan, the change note and the lifecycle state. Revisions are lettered A, B, C and so on.

The header card at the top of the page is the part. Below the `Revision`  selector the tabs are a mix of the two, and knowing which is which saves a lot of confusion:

- **Follow the selected revision** — eBOM, cBOM, Manufacturing and Cost. Switch revision and these change with it, because a bill of materials and a process plan describe one version of the design.
- **Belong to the part** — Where Used, Materials, Options, Sourcing and Requirements. These do not change when you switch revision. Which suppliers can make this part, and which requirements it satisfies, are facts about the part itself rather than about any one version of it — so do not expect a different supplier list on rev B.

## Creating a part

**New part** on [the parts list](https://saas.turboplm.com/parts) opens the `New part` dialog. Only `Name`, `Category` and `Unit of measure` are required.

1. **Leave Part number empty unless you have one**
   Left blank, the number is generated in P-10001 style, counting up from the highest P- number already in use and starting at P-10001. Numbers are allocated once and never reused, so a create that fails leaves a gap — that gap is auditable and a reused number would not be.
2. **Or type your own**
   A supplied number may use letters, digits, full stop, underscore and hyphen only, up to 40 characters. A duplicate is refused with "Part number \<number\> already exists".
3. **The part opens with revision A already there**
   Creating a part also creates revision A in In Work. There is no separate step to start the first design.

## Editing the part itself

**Edit** in the header changes `Name`, `Description`, `Category` and `Unit of measure`. Unit cost is edited on the `Sourcing` tab, beside `Unit cost:`, because that is where the rest of the buy-side information lives.

None of these are gated by the lifecycle. They describe the part, not a version of its design, so they stay editable after every revision has been released. The same is true of attributes, documents and the approved manufacturer list.

## Creating the next revision

**New revision** only appears once the newest revision of the part is Released or Obsolete. A part therefore has at most one open revision at a time: two people cannot each start a B and then argue about which one is the real B.

The new revision is not empty. It is a deep copy of the one before it — every eBOM line with its find number, quantity, unit of measure, effectivity dates, alternates and variant option conditions, plus the whole process plan with its operations and their materials. You start from what was released and change what needs changing.

Labels run A to Z and then AA, AB and onwards, so a long-lived part does not run out.

> [!NOTE]
> Asking for a new revision while the latest one is still open is refused with "Cannot revise: latest revision B is IN\_WORK (must be RELEASED or OBSOLETE)". Finish or abandon the open revision first. If the revision is being driven by a change order, the change order is where it gets finished.

## Which revision a BOM shows you

When a part appears as a component on someone else's eBOM, the tool has to decide which of its revisions to display. The rule is the same everywhere — the BOM tree, the exports, the cost roll-up, baselines:

- The latest Released revision of that child part, if it has one.
- Otherwise its latest revision, marked with an amber warning triangle reading "This part has no released revision; showing its latest revision."

That triangle is worth acting on. A child with no released revision is exactly what will block the parent from being released.

## Deleting a part

**Delete** removes the part and everything under it — every revision, BOM line and process plan. It is refused outright while anything else still points at the part, with one of four messages:

- "Part is used in a BOM / process plan and cannot be deleted" — it is a component on some revision, or a material on some operation.
- "Part is referenced as a BOM alternate and cannot be deleted" — it is listed as an approved substitute on a line.
- "Part is referenced by an ECN and cannot be deleted" — it is an affected item on a change order.
- "Part is referenced by a baseline and cannot be deleted" — it appears in a saved snapshot of a structure.

The `Where Used` tab finds the BOM half of the first case — every line where this part is a component. It does not list process plans, so a part refused with that first message and nothing in `Where Used` is being consumed by an operation somewhere. For the other three, the reference has to be removed from the BOM line, change order or baseline before the part will go.

> [!NOTE]
> A part that is genuinely no longer used, but is referenced by history you want to keep, is better marked obsolete than deleted: obsolete the revisions and the part stops being offered as a sensible choice while the record survives.

## Who can do what

**ADMIN** and **ENGINEER** may create, edit and delete parts. **VIEWER** accounts see the same pages without the buttons; the server refuses the write regardless with "Viewers have read-only access".

## See also

- [Lifecycle, and why a revision stops being editable](../concepts/lifecycle-and-the-edit-gate.md)
- [eBOM, mBOM and cBOM: three structures, one product](../concepts/ebom-mbom-and-cbom.md)
- [Find numbers, effectivity and alternates](../concepts/effectivity-alternates-and-find-numbers.md)
