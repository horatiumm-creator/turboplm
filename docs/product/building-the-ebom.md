# Building the eBOM

Adding and importing BOM lines, editing quantities straight in the table, fixing a sub-assembly in place, the consolidated buy list, and the exports a supplier or an ERP will ask for.

*In the app: `/parts/:id`*

---

The **eBOM** tab on a part page is the engineering bill of materials: what this revision of this part is made of. Each row is one BOM line — a child part, a quantity, and the small facts that tell manufacturing where it goes.

**eBOM** — the structure as engineering designed it. It is a separate thing from the mBOM on the **mBOM / Manufacturing** tab, which is what production consumes and at which operation. TurboPLM keeps both and reconciles them rather than pretending one is the other.

## Before you can edit anything

BOM lines belong to a revision, and a revision can only be edited while it is In Work. The toolbar tells you which state you are in: when the revision is not In Work, the line above the table says the structure is read-only and the **Add component** button is not shown.

> [!WARNING]
> If you get as far as the server with an edit on a revision that is not In Work, it is refused with 409 and the message names the state: `Revision B is RELEASED and cannot be modified`. That is not a bug to work around — a released structure is what suppliers and production are already building to. Create the next revision, or raise a change order, and edit that.

A **VIEWER** never sees the editing controls at all, on any revision.

## Adding a line

1. **Press Add component**
   Top right of the eBOM tab, next to the export buttons. That adds to this revision. To add under a sub-assembly instead, use the + icon on its row.
2. **Find the component part**
   The Component part box searches by part number or name as you type. The assembly you are adding to is excluded from the results — a part cannot be its own child. If the part does not exist yet, press New part at the bottom of the list and create it without leaving the form.
3. **Set the quantity**
   Required, and greater than zero. Fractional quantities are allowed for parts measured by length, area or mass.
4. **Leave UoM and Find # alone unless you mean to change them**
   UoM is filled in from the child part when you select it. Find # shows "auto": leave it and TurboPLM issues the next multiple of ten, so there is room to insert a line later without renumbering.
5. **Add the optional detail**
   Effective is a date range for when this line applies. Reference designators is free text (R1, R2, C4). Notes is anything the person building it needs to know.
6. **Press Add**
   The line appears at the top level of the tree and the count on Overview goes up.

### Creating the component part from here

If the component does not exist yet, **New part** at the bottom of the `Component part` list creates it without losing the line you were writing. It asks for a name and a category; the part number can be left blank for the next one TurboPLM allocates, and the stock unit defaults to `ea`. The new part is selected into the line and its unit is copied onto it.

> [!NOTE]
> The part is created the moment you press **Create and use**, separately from the line — that is why it is announced with its own message. If the line then fails to save, the part still exists and is yours to use or delete. It is created at revision A, In Work, so the line shows the amber &ldquo;no released revision&rdquo; flag and this assembly cannot be released until the new part has one. That is the honest state of a part invented thirty seconds ago, not a problem to hide.

## Editing without opening the form

`Find #`, `Qty`, `UoM` and `RefDes`  are editable where they are shown. Click the cell, type, and press `Enter`; clicking away saves too, and `Escape` throws the edit away. A value you did not actually change sends nothing, so clicking a cell and pressing Enter does not put a line in the change history. The cells sit on any row the Actions column lets you edit.

If a save is refused — most often `Find number already used` — the cell stays open with what you typed still in it, so you can correct it rather than start again. Swapping two find numbers cannot be done a cell at a time, because the halfway state has both lines on the same number: use **Renumber in tens**, which moves every line in one go.

> [!NOTE]
> **Renumber in tens** always covers the whole first level of the revision, even when the `As of` filter is hiding some of it. A line you cannot currently see still holds its find number, so renumbering only the visible ones would be asking for a number that is already taken.

> [!NOTE]
> `Notes` is not a cell edit. It is a paragraph shown clipped in a narrow column, and a one-line box over the top of it would hide most of what it was about to replace. Open the line with the pencil icon for Notes, effectivity, alternates and option conditions — the form remains the complete path to every field, which matters because any column can be switched off in the column picker.

## Editing a sub-assembly without leaving the page

A line three levels down belongs to the sub-assembly above it, not to the product you are looking at. When that sub-assembly is itself In Work and you have write access to it, you can fix the line here: the cells are editable and the row carries the same pencil and bin icons as the top level. A **+** icon appears on any assembly whose own BOM you may change, and adds a component underneath it.

> [!WARNING]
> An edit to a sub-assembly&rsquo;s line changes that sub-assembly everywhere it is used, not only under the product on screen. The form says whose BOM you are in before you save, and the remove confirmation names it too. If a sub-assembly is shared across several products, check **Where Used** on it before changing a quantity.

Where the sub-assembly is Released, its lines stay read-only — the dash in the Actions column tells you which part to revise. That is the same edit gate as everywhere else, applied to the assembly that actually owns the line.

### Find numbers

The find number is the position on the drawing or the balloon on the assembly print. TurboPLM assigns them in tens — 10, 20, 30 — so a line inserted afterwards can take 15 without disturbing anything. A find number already used on this parent is refused with `Find number already used`. Set your own value in `Find #` when you need to match a drawing.

### One line per child part

The same child part cannot appear twice on the same parent revision — the second attempt is refused with `Part is already on this BOM`. If a part genuinely goes in two places, raise the quantity and list both positions in `Reference designators`.

### Alternates

Open an existing line with the pencil icon and an `Alternates` section appears below the form: parts that may be fitted instead of the one on the line. Search for a part, add an optional note (&ldquo;second source, longer lead time&rdquo;), and press **Add**. The BOM row then carries a small `+1 alt` tag listing them.

An alternate cannot be the line&rsquo;s own child part, and the same part cannot be listed twice on one line. Both are refused. Alternates follow the same edit gate as everything else on the line.

## Positions that are deliberately empty

Not every position on a board or in an enclosure is filled. A footprint may be stuffed only on the export variant, a jumper fitted during test and removed before shipping, a connector cut-out carried by the housing but not by the base model. The position is real — it has a location, and somebody checking the board against the BOM needs to find it — but nothing is installed in it.

Switch `Fitted` off on the line. It stays on the bill of materials with its find number and its reference designators, and it is left out of everything that assumes the part is there: the cost roll-up, the consolidated buy list, material requirements, the substance roll-up, and the STEP export. The ERP bill of materials keeps the row and marks it, so a planner sees the position without the system ordering the part.

Nothing inside an unfitted sub-assembly is fitted either. Switching off a module leaves out everything underneath it, which is why a depopulated variant costs what an empty board costs rather than what its contents would.

> [!NOTE]
> A KiCad `DNP` or `Exclude from BOM` cell, and an Altium `Fitted` cell, are read on import and set this for you. Rows marked that way used to be dropped; they are imported as empty positions now, so the designators that say which footprint is unstuffed survive the import. A marked row that names no part at all — a test point or a fiducial — is still left out, because there is nothing to attach the position to, and the import dialog says how many.

Reference designators on an unfitted line still count towards the quantity check. The footprint is a real location whether or not it is stuffed, so a line saying `R7, R8` is still expected to have a quantity of two.

## The cycle check

> [!WARNING]
> A part cannot contain itself. TurboPLM refuses any line that would make it possible, with `Adding this part would create a BOM cycle` — whether the loop is direct (the part as its own child) or through any depth of subassembly.

The check is deliberately conservative: it looks at BOM lines across *every*  revision of every part, not only released ones. So if an old In Work revision of the child happens to contain this part somewhere below it, the line is still refused. That can look surprising when the offending structure is not the one you are looking at. The fix is to remove the line that closes the loop from wherever it actually lives, then add yours.

## Reading the tree

The table is the whole multi-level structure, not just the first level. Rows are indented by level and expanded by default.

- A row is editable when the assembly it belongs to is In Work — which is the revision on this page for the first level, and the sub-assembly above it for a deeper row. A row that is not editable shows a dash in the Actions column, and hovering it gives the reason: either the assembly holding the line is Released (&ldquo;revise SUB-204 to change its BOM&rdquo;) or you have no write access to that assembly.
- Each child is shown at its *resolved revision* — its latest Released revision; or, if it has never been released, its latest revision, flagged with an amber warning icon reading &ldquo;This part has no released revision; showing its latest revision.&rdquo; That flag is the one worth acting on before you try to release the parent.
- The tree stops at fifteen levels. Deeper structure exists but is not expanded here.
- A repeated part on its own branch is marked with a red `cycle` tag and stops expanding, so a loop that predates the cycle check cannot hang the page.

The `As of` date picker at the top filters the tree by effectivity: only lines effective at that instant are shown, at every level, and an `effectivity filter active` tag appears so you cannot mistake a filtered BOM for the whole one. Clear the date to see everything again.

> [!NOTE]
> Columns can be dragged wider and switched off with the column picker, and both are remembered in your browser. **Reset columns** appears once you have changed something and puts everything back.

## Import from CAD

If a STEP, IGES or BREP file is attached to this part or this revision, TurboPLM can read its assembly structure and propose the eBOM from it. **Import from CAD** is on the eBOM toolbar while the revision is In Work.

1. **Choose a CAD model**
   The list holds the readable CAD versions attached to this part or revision. With none, the modal says so and points you at the Documents tab.
2. **Read the proposal**
   Nothing is written yet. Each row carries a change tag: Add (in the CAD assembly, not yet on the eBOM), Quantity (on the eBOM with a different quantity), Remove (on the eBOM, absent from the CAD assembly), No part (no part matches this CAD product name) or Unchanged.
3. **Decide about the three checkboxes**
   They are described below. Removals and part creation are both off until you tick them.
4. **Press Apply**
   The button names the number of changes it is about to make. Only Add and Quantity rows are applied unless you asked for more.

Products are matched to parts by part number first, then by name, both ignoring case. A name that matches more than one part stays unmatched, because guessing would put the wrong part on a BOM. A row matched on name rather than number is tagged `matched by name` so you can check it.

### The three checkboxes

- **Import every level** — by default only the CAD assembly&rsquo;s top level is imported, because the contents of a subassembly belong to that part&rsquo;s own eBOM. Ticking this walks the whole tree, writing each subassembly&rsquo;s children into that part&rsquo;s own In Work revision. A matched part with no In Work revision is skipped and listed with the reason rather than failing the import.
- **Create parts for the unmatched products** — makes one part per CAD product with no match, with a generated part number, the CAD name, category Mechanical and revision A, then puts them on the BOM. The box is disabled when nothing is unmatched.
- **Remove the eBOM lines absent from the CAD assembly** — off by default, and it stays off unless you tick it. A partial CAD export must not be able to strip a BOM that took a week to build.

A note tells you how many deeper CAD nodes were not imported. That is information, not an error. Two failures are real errors: a file whose format cannot be read, and `The CAD file has no readable assembly structure`, which means the model came back with no product tree in it. The cycle and find-number rules apply to an import exactly as they do to a hand-typed line — a CAD node that would close a loop fails the whole import with the cycle message.

## Indented or consolidated

The toggle above the table switches between two answers to two different questions. **Indented** is the product structure: what this is made of, arranged the way it is built, and the only view you can edit from. **Consolidated** rolls the whole structure up into one row per part with the total the product takes — the list a buyer orders from, and the one to send a contract manufacturer.

A part that appears in several places is added up rather than listed several times. A bracket used twice in one sub-assembly, where that sub-assembly is itself used three times, shows as six. `Occurrences` says how many places it was found in, `Lowest level` how near the top it first appears, and `Used under` names the assemblies it sits in — so a figure you did not expect can be traced back without rebuilding the sum by hand.

`Build quantity` multiplies every total by the number of finished units you are making, which is what turns this screen into something you can order against. It changes nothing about the structure and is not saved — it is yours, for this screen, for as long as you are looking at it.

> [!NOTE]
> A BOM line states the unit a part is called out in and the part states the unit it is stocked in, and the two are allowed to differ — a part stocked in metres is routinely consumed in millimetres. The roll-up adds the line quantities exactly as they are stated and converts nothing, so check the units before ordering from a consolidated list.

> [!NOTE]
> The roll-up counts every line in the structure. The `As of` effectivity filter belongs to the indented view and does not narrow it; when you have one set, the consolidated view says so.

Parts you have no access to keep their quantities and lose their names — they appear as `Restricted`. A roll-up that dropped them would under-state what the product needs, and a short purchase order is a mistake nobody notices until the line stops.

## Exports

### Export CSV

**Export CSV** downloads the multi-level BOM as `&lt;part number&gt;_rev&lt;letter&gt;_bom.csv`, one row per line at every level. The columns are, in order:

1. Level — 1 for a direct child, 2 for its children, and so on
2. Find
3. Part Number
4. Part Name
5. Category
6. Revision
7. Lifecycle
8. Quantity
9. UoM
10. RefDes
11. Notes
12. Effective From
13. Effective To

The export always walks the full structure — the `As of` filter on screen does not apply to it.

### Export CSV from the consolidated view

The **Export CSV** button on **Consolidated** downloads that list instead: one row per part, with Qty Per Assembly, Total Qty at the build quantity on screen, Occurrences, Lowest Level and Used Under. It is the file to attach to a request for quote. The totals in it are the totals you were looking at — the build quantity in the file is the one in the box, not a default.

### Export STEP structure

> [!WARNING]
> **Export STEP structure** gives you the assembly tree, the quantities and the part identification as an AP242 STEP file. It carries *no geometry*. Opened in a CAD system it is an empty assembly, not a model. The shapes live in the CAD files attached on the **Documents** tab. Use this to hand the breakdown to a system that reads STEP.

## See also

- [Working with parts](../product/working-with-parts.md)
- [Comparing structures: BOM Compare and Baselines](../product/baselines-and-bom-compare.md)
- [Product options and the configurator](../product/options-and-the-configurator.md)
- [Documents, versions and the vault](../product/documents-and-the-vault.md)
- [Lifecycle, and why a revision stops being editable](../concepts/lifecycle-and-the-edit-gate.md)
- [Find numbers, effectivity and alternates](../concepts/effectivity-alternates-and-find-numbers.md)
- [eBOM, mBOM and cBOM: three structures, one product](../concepts/ebom-mbom-and-cbom.md)
- [Process plans and the mBOM](../manufacturing/process-plans-and-the-mbom.md)
