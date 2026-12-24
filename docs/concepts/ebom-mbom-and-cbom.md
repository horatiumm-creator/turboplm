# eBOM, mBOM and cBOM: three structures, one product

This tool keeps the CAD structure, the engineering structure and the manufacturing structure as three separate lists, and gives you two views that compare them.

*In the app: `/parts/:id`*

---

Most disagreements about a product structure are not disagreements at all: they are two people reading two different lists. This tool keeps three, names them separately, and never quietly merges them. The tabs on a part page run in the order the information is produced — `cBOM`, then `eBOM`, then `mBOM / Manufacturing`.

- **cBOM** — the assembly structure read out of a CAD file. Design drew it; nobody typed it.
- **eBOM** — what engineering designed. These are the BOM lines on the revision you have selected — the structure that gets released.
- **mBOM** — what manufacturing consumes, and where. The process plan's operations, and the materials each operation uses.

They are separate because they genuinely differ. The mBOM knows that four fasteners go on at operation 30 and that two per hundred are lost to stripped threads; the eBOM only knows there are four. The mBOM carries thread-lock, which no engineer would put on a drawing parts list. The cBOM contains whatever the modeller called the product in the CAD file, which may not yet be a part at all.

## The cBOM: what the CAD file says

The `cBOM` tab reads the assembly out of a CAD file attached to this part or revision on the `Documents` tab. It reads STEP, IGES and BREP files — the extensions .step, .stp, .iges, .igs, .brep and .brp. With nothing readable attached, the tab says "No readable CAD model is linked to this part".

The structure is extracted once and stored against that document version, not re-read on every page view. A document version never changes, so its cBOM cannot drift away from the file it came from. The selector in the `CAD structure` card picks which version you are looking at, and **Re-read** runs the extraction again for that version.

Two things the card may say instead of a tree:

- "The CAD kernel could not read this file" — the extraction failed, and the reason is printed underneath.
- "This file carries no readable product structure" — the file was read but holds no assembly, which is the normal answer for a single solid part or a drawing.

Where a CAD assembly places the same component several times, the rows collapse into one line with the number of instances as its quantity — a STEP file repeats an instanced part once per placement, and a BOM wants four, not four rows.

> [!NOTE]
> Matching a CAD product name to a part happens every time you look at the tab, and is never stored. The name is matched against part numbers first, then against part names, both ignoring case. A name that matches more than one part stays unmatched rather than guessing, and shows the `No part` tag. Because nothing is stored, a part you create after the upload starts matching immediately.

## The eBOM

The `eBOM` tab is the structure of the revision you have selected. **Add component** adds a line; the first level is editable and deeper levels come from each child's own resolved revision, so to change them you open the child part.

**Import from CAD** opens `Import eBOM from CAD`. The proposal table tags every row `Add`, `Quantity`, `Remove`, `No part` or `Unchanged`, and nothing is written until you press the button in the corner, which counts what it is about to do — **Apply 6 changes**. Three checkboxes decide what that count includes:

- "Import every level — each sub-assembly into its own part's In Work revision". Left off, only the immediate children of the CAD root are imported, and the count of deeper nodes is reported as a note rather than an error.
- "Create parts for the N unmatched product(s) and add them", which creates a part per unmatched CAD name and then adds it.
- "Remove the N eBOM line(s) absent from the CAD assembly". Off by default, and deliberately so: a partial CAD export must not be able to strip your eBOM.

## The mBOM

The `mBOM / Manufacturing` tab holds one process plan per revision: **Add operation** for a step, and **Add material** inside an operation for what that step consumes. Two fields on a material are what make the mBOM more than a copy of the eBOM:

- `Scrap %` — expected process loss on that material at that operation.
- `Consumable` — a manufacturing-only material such as adhesive, solder or thread-lock. It is tagged `Consumable` in the materials table instead of `Component`.

**Generate from eBOM** creates the plan if there is not one, then appends a single operation named "Assembly" consuming every eBOM line that no operation already consumes. It is safe to press twice: with nothing left to add it refuses with "Every eBOM line is already consumed by an operation" rather than creating an empty operation. With an empty eBOM it refuses with "Add eBOM lines before generating a manufacturing plan".

## The two reconciliation views

Comparing the three structures is the point of keeping them apart. Each comparison lives next to the structure it is checking.

### cBOM against eBOM

The `cBOM &harr; eBOM` card sits under the CAD tree. It compares the top level of the CAD assembly — the immediate children of the root product — against this revision's eBOM lines, one row per part or per unmatched CAD name:

- `Aligned` — the model and the eBOM agree.
- `Quantity differs` — both have it, with different quantities.
- `Not on eBOM` — modelled in CAD, never released to the eBOM.
- `Not in model` — on the eBOM but absent from the CAD assembly.
- `No part` — a CAD product with no part behind it, so there is nothing to compare.

Below it, `Compare CAD versions` diffs this CAD version against another one of the same document, tagging each occurrence `Added`, `Removed`, `Quantity` or `Unchanged`. Rows are keyed by the full path through the tree, so a part used in two places is two rows. Both versions need a readable structure for the comparison to run.

### eBOM against mBOM

The `eBOM &harr; mBOM` card sits above the operations list. One row per part appearing in either structure, worst first, with the eBOM quantity, the mBOM quantity, a separate `With scrap` figure, and the operations that consume it:

- `Aligned` — the quantities agree.
- `Quantity differs` — the eBOM and the mBOM disagree on how many are used.
- `Not consumed` — on the eBOM, but no operation consumes it. The plan is incomplete, and this is the one to fix first.
- `Not on eBOM` — consumed by an operation, absent from the eBOM, and not flagged as a consumable.
- `Consumable` — manufacturing-only material, expected to be absent from the eBOM.

## Two things that look like defects and are not

The status of a row is decided on the nominal quantity, before any scrap is applied. A material set to 2 % scrap reads as `Aligned` against an eBOM quantity of 100, and the scrapped-up 102 appears in the `With scrap` column for planning. Scrap is expected process loss, not a disagreement about the design.

A material flagged `Consumable` gets its own status rather than reading as an mBOM-only defect. The count of consumables is reported separately, so a plan whose only mBOM-only entries are adhesive and solder still reports "The manufacturing plan covers the eBOM".

> [!WARNING]
> The eBOM and the process plan belong to the revision, so both are editable only while it is In Work. Once it is In Review or Released, **Add component**, **Add operation**, **Import from CAD** and **Generate from eBOM** disappear and the server refuses the write with "Revision B is RELEASED and cannot be modified". The cBOM is unaffected — it belongs to the CAD file, not the revision.

## See also

- [Parts and revisions](../concepts/parts-and-revisions.md)
- [Lifecycle, and why a revision stops being editable](../concepts/lifecycle-and-the-edit-gate.md)
- [Find numbers, effectivity and alternates](../concepts/effectivity-alternates-and-find-numbers.md)
- [Process plans and the mBOM](../manufacturing/process-plans-and-the-mbom.md)
