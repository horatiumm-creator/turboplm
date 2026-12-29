# FreeCAD: from model to BOM

FreeCAD models reach TurboPLM as STEP: export the assembly, attach it to the part, and import the structure into the eBOM. There is nothing to install on either side.

*In the app: `/parts/:id`*

---

FreeCAD and TurboPLM already work together, and neither one needs a plugin for it. FreeCAD writes STEP; TurboPLM reads STEP. Export the assembly, attach the file to the part, and the `cBOM` tab shows the structure FreeCAD drew — ready to compare against the eBOM and import.

The whole of the integration is the export settings and one naming habit. Both are below, and both matter more than they look: get them wrong and the structure arrives with no names to match on.

## Exporting the assembly

1. **Select the top-level object**
   The assembly container, the Assembly workbench object, or whichever object holds the structure you want. Exporting with nothing selected exports the whole document, including anything you were only using as scaffolding.
2. **File → Export, and choose STEP with colors (\*.step \*.stp)**
   Either AP214 or AP242 works. AP242 is the newer schema and the one to prefer if you have a choice.
3. **Check the STEP export settings once, in Edit → Preferences → Import-Export → STEP**
   These are global preferences, so this is a one-off. The three that matter are listed below.

- `Use legacy export function` must be **off**. The legacy exporter writes the shapes without the assembly structure around them, so the whole model arrives as one flat list of solids with nothing to group them. This is the single setting most likely to make a good model import badly.
- `Export invisible objects` is usually best **off**. Hidden construction geometry is not part of the product, and anything exported becomes a cBOM row asking to be matched to a part.
- `Ignore instance names` must be **off**. TurboPLM matches on the names in the file; discarding them leaves nothing to match.

## Put the part number in the Label

When FreeCAD exports, each object’s `Label` — the name you see in the model tree — becomes the product name in the STEP file. That name is what TurboPLM matches against, and it tries the part number first, then the part name.

So label the objects with their part numbers. A body labelled `BRK-0042` matches that part exactly; one labelled `Bracket v3 FINAL` matches nothing, and arrives as a row you have to resolve by hand. If you prefer a readable tree, put the number first and the description after it — the match is on the whole label, so keep the number exact.

> [!NOTE]
> A label that matches more than one part stays unmatched on purpose. TurboPLM will not guess which part you meant, because guessing is how the wrong part ends up on a released BOM.

## Importing the structure

1. Open the part, go to `Documents` and upload the `.step` file with category `CAD model`.
2. Open the `cBOM` tab. The structure appears once the file has been read, with each product shown against the part it matched.
3. Press **Import from CAD**. You get a proposal, not a result: every row is marked `Add`, `Quantity`, `Remove`, `No part` or `Unchanged`.
4. Review it, then apply. Nothing is written to the eBOM until you do.

Re-exporting after a design change works the same way: upload the new file as a new version of the same document, and the next import compares against what is on the BOM now.

## What TurboPLM reads, and what it does not

Worth knowing before you trust an import, because the limits are in the CAD kernel rather than in your model:

- **One level at a time.** A sub-assembly arrives as a single row, without its contents. That row matches a part as any other does, but its children are not read — so the sub-assembly’s own structure has to be imported from that part, using that part’s own CAD file. The `Import every level` option is switched off when the file has no deeper level to give.
- **Repeated components become a quantity.** Eight instances of the same screw arrive as one row with quantity 8, not eight rows — as long as they are separate instances in the model. A pattern that fuses its copies into one solid is one product, and arrives as quantity 1.
- **Linked documents are not followed.** If your assembly links parts from other FreeCAD documents, export the top-level object with those links resolved, so the geometry and names land in the one STEP file. A file that only references other documents has little in it to read.
- **Nothing is written back.** TurboPLM never modifies your model. Part numbers, revisions and lifecycle live here; the CAD file stays yours.

> [!WARNING]
> `.FCStd` files can be stored and versioned in `Documents` like any other file, but their structure is not read — the cBOM comes from STEP. Keep the `.FCStd` as the source of truth for the model and export a STEP alongside it for the BOM.

TurboPLM is not a file vault and does not try to be one. It will not lock a file, check it out, or stop two people editing the same model — use git or FreeCAD’s own tooling for that. What it holds is the part, the revision, the structure and the release state.

## See also

- [eBOM, mBOM and cBOM: three structures, one product](../concepts/ebom-mbom-and-cbom.md)
- [Electronics: importing a KiCad or Altium BOM](../product/kicad-and-altium-boms.md)
- [Building the eBOM](../product/building-the-ebom.md)
- [Documents, versions and the vault](../product/documents-and-the-vault.md)
- [Working with parts](../product/working-with-parts.md)
