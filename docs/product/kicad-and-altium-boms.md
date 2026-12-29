# Electronics: importing a KiCad or Altium BOM

A schematic export is a flat list keyed by reference designator, not an indented BOM keyed by part number. Choose the tool that wrote the file and TurboPLM reads its columns the way that tool means them.

*In the app: `/parts/:id`*

---

Export the bill of materials from your schematic as CSV, attach it to the assembly&#39;s part in TurboPLM, and import it into the eBOM. There is nothing to install, and nothing is ever written back into your design.

## Choose the tool that wrote the file

On the import dialog, the first choice is **Spreadsheet**, **KiCad** or **Altium**. It matters more than it looks, because the two families of file disagree about what their columns mean.

- A mechanical BOM is a **tree**, keyed by part number, with a level or parent column saying where each row sits. TurboPLM refuses a file with neither, because a list of parts with no parent could equally be a catalog.
- A schematic BOM is **one flat level**, keyed by reference designator. There is no deeper structure in a netlist to lose. Choosing the tool says so, and every row is read as a component of the assembly you are importing into.
- KiCad&#39;s `Value` and Altium&#39;s `Comment` hold what the component *is* — `10k`, `100nF` — not a remark about it. Read as an ordinary spreadsheet, `Comment` would be filed as a note and the one column that says what the part is would be lost. Under the KiCad and Altium profiles it becomes the part&#39;s name instead, and a `Description` column, where the file has one, is still the description.

## Your schematic has to carry the part number

This is the one column a stock export does not come with, and the only one TurboPLM cannot do without. A designator says *where* a part goes and a value says *what* it is; neither says *which* part it is. Guessing a part number from a value would merge every 10k resistor you own into one part.

1. **In KiCad, add a field to every symbol**
   Call it `Part Number`, or use the manufacturer part number you buy against. Set it in the symbol properties, or in bulk through the Symbol Fields Table.
2. **In Altium, add it as a component parameter**
   Then include that parameter as a column in Report Manager or ActiveBOM.
3. **Export the BOM with that column, and map it on the import screen**

> [!NOTE]
> The column can hold your own part numbers or the manufacturer&#39;s. Manufacturer part numbers make a usable part number as long as they are letters, digits, dots, dashes and underscores — a number containing a space or a slash will be refused later when you try to edit the part.

## What the import does with each column

- `Refs`, `Reference`, `Reference(s)`, `Ref` and Altium&#39;s `Designator` all become the line&#39;s reference designators. A collapsed run like `C13-C15` counts as the three components it stands for.
- `Qty`, `Qnty` and `Quantity` become the quantity. If the file has no quantity column at all — some of KiCad&#39;s older scripts export one row per designator and no count — the designators are counted instead.
- The same part appearing on several rows is **merged onto one line**, and the quantity is counted off the designators those rows name between them. An ungrouped export listing R1, R2 and R3 on three rows becomes one line with a quantity of three. A row printed twice stays at the quantity it states, and two groups that share a designator count it once. Where a file names no designators at all there is nothing to count, so the quantities are added instead.
- `Footprint`, `Datasheet` and `LibRef` are not imported. They describe the symbol and the land pattern, which belong to the design, not to the part master.

## Parts that are not placed

A row the file marks as not populated is left out, and the preview says how many positions that was. KiCad writes a `DNP` column and can write `Exclude from BOM` beside it — both are read, and a row flagged in either is left out. Altium calls it `Not Fitted` and by default simply omits those rows from the export altogether.

We read the usual words for this — `DNP`, `Excluded`, `Not Fitted`, yes/no, 1/0 — and a cell we do not recognise leaves the row in, so nothing disappears because of a note or a date written in that column. The count is of positions, not rows, so a grouped row covering twenty parts counts as twenty.

> [!WARNING]
> A BOM line has nowhere to record that a position exists on the board but is never stuffed. Importing one would say the assembly needs the part: it would be costed, and it would be chased when it went short. Leaving it out understates the BOM in a way you can see on the preview and correct; importing it overstates the BOM in a way nothing surfaces.

Assembly variants are not imported either. If you build a fitted and an unfitted version of the same board, import the fully fitted BOM and express the difference with [options](../product/options-and-the-configurator.md), which is the mechanism TurboPLM already has for a line that is only present in some builds.

## Other tools

Any tool that exports CSV can be imported as a **Spreadsheet**, provided the file has a part number column and either a level or a parent column. EasyEDA, Fusion Electronics, DipTrace and the BOM formats the assembly houses ask for all export CSV. Choose **KiCad** for any flat export whose columns follow those conventions — it is the closest profile, not a check on where the file came from.

> [!NOTE]
> Electrical schematic and wiring tools — EPLAN, AutoCAD Electrical, SOLIDWORKS Electrical — are a different shape again: they are keyed by device tag rather than designator, carry wires and terminals as well as components, and default to Excel rather than CSV. Save the sheet as CSV and import it as a spreadsheet.

## See also

- [Building the eBOM](../product/building-the-ebom.md)
- [FreeCAD: from model to BOM](../product/freecad.md)
- [Product options and the configurator](../product/options-and-the-configurator.md)
- [Working with parts](../product/working-with-parts.md)
