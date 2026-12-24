# Materials and what a build needs

Recording what a part is made from — the stock, the spec, the net quantity and the scrap — and turning that into a buy list for a given build quantity.

*In the app: `/materials`, `/parts/:id`*

---

[Materials](https://saas.turboplm.com/materials) is the raw-stock catalogue: the alloys, polymers and composites your parts are made from, each with its controlling specification and what it costs. The **Materials** tab on a part says what that particular part is made from and how much of it. Put the two together and the `Material requirements` report on the **mBOM / Manufacturing** tab can answer the buyer&rsquo;s question: what do we need to order to build this?

## Three different things that all look like &ldquo;material&rdquo;

TurboPLM keeps them separate on purpose, and mixing them up is the usual source of a confusing report.

- **A BOM line** — composes parts — this assembly contains four of that part. It lives on the **eBOM** tab.
- **A part material** — says what a part is made from — this bracket is cut from 6061-T6 bar. It lives on the **Materials** tab of the part.
- **An operation material** — is what an operation consumes — this assembly step uses two of that part, plus a consumable. It lives on the **mBOM / Manufacturing** tab.

## The materials catalogue

A material is the stock itself, not a part. Press **New material** and fill in:

- `Code` — the short handle, 2 to 32 characters of letters, digits, dot, dash or underscore. It must be unique; a duplicate is refused with `Material AL6061-T6 already exists`.
- `Name` — what people call it, e.g. Aluminium 6061-T6.
- `Class` — Metal, Polymer, Composite, Ceramic, Elastomer or Other.
- `Specification` — the controlling spec a supplier certifies against: AL 6061-T6, ASTM A36, PA66-GF30, AMS 4027. This is the field that makes the record purchasable rather than descriptive.
- `Stock UoM` — the unit stock is bought in: kg, m, sheet. Required, and every quantity below is in this unit.
- `Density (g/cm³)` — optional, and it is what lets a volume become a mass.
- `Cost / stock UoM` — optional, and what the estimated cost in the report is built from.

The list searches code, name and specification, and filters by class. The `Used by` column shows how many parts declare each material, and the `Active` switch takes one out of circulation without touching anything that already refers to it.

> [!WARNING]
> A material that is in use cannot be deleted. The refusal names the count — `AL6061-T6 is used by 7 parts — deactivate it instead` — because deleting it would silently strip the material from parts whose requirements somebody is ordering against. Turn `Active` off instead: existing declarations keep working and the material stops being offered for new ones.

## Saying what a part is made from

1. **Open the Materials tab on the part and press Add material**
   It is between mBOM / Manufacturing and Compliance.
2. **Pick the material**
   Only active materials are offered. The unit shown in brackets after the name is the stock unit every quantity below is measured in.
3. **Choose the Form**
   How the stock arrives. The list reads SHEET, PLATE, BAR, ROD, TUBE, PROFILE, CASTING, FORGING, POWDER, LIQUID and OTHER, and the form is shown as a tag on the row afterwards.
4. **Enter Net qty / part**
   What ends up in the finished part, in the stock unit. Greater than zero, and required.
5. **Enter Scrap %**
   What is lost to machining, trim or sprue. Entered as a percentage from 0 to 99; gross is net times one plus scrap, and the tab shows it computed in the Gross / part column.
6. **Add the Stock size**
   Free text the buyer orders against — "50 × 50 × 6 mm bar". Nothing calculates from it; it is there so a purchase order can be written without ringing the designer.

The same material can be declared twice on one part in two different forms — bar and sheet — but not twice in the same form; that is refused with `AL6061-T6 is already recorded on this part in that form`.

> [!NOTE]
> A Mechanical or Raw material part with nothing declared shows an informational panel saying so. It is a prompt, never a block: nothing in the lifecycle refuses to move because a material is missing. What it does mean is that the part will appear as a planning gap in every material-requirements report that includes it.

## Material requirements for a build

The `Material requirements` card sits on the **mBOM / Manufacturing** tab of a part. Set `Build qty` to the number of units you intend to build and the report recalculates.

It walks the whole product structure from the selected revision — every child at its resolved revision, the same rule the BOM tree uses — adds up how many of each part a build needs, and turns that into one row per material:

- `Net` — what ends up in the product, summed across every part that declares this material.
- `Gross (incl. scrap)` — the same figure with each part&rsquo;s scrap factor applied. This is the number to order against.
- `Est. cost` — gross times the material&rsquo;s unit cost, or a `no cost` tag where the material has no cost recorded. The summary row at the foot totals the estimated material cost for the whole build.

Under each material&rsquo;s name is the list of parts that contributed and how many of each the build needs, so a total that looks wrong can be traced back to the part that caused it. **CSV** downloads the whole report for the buyer.

### The gaps are reported as loudly as the totals

> [!WARNING]
> Above the table, an amber panel lists every part in the structure that plausibly needs a material and has none — the Mechanical and Raw material parts with nothing on their Materials tab — with how many of each the build needs. Those are the holes in the plan. A report that quietly left them out would read as complete when it is not, and somebody would order against it.

### Notes

Blue notes under the panel carry two things worth knowing. An assembly that carries material directly is reported by name — that is allowed, not blocked, because adhesives and potting compound are real, and an assembly&rsquo;s material normally coming from its children does not make the exception impossible. And if the structure is deeper than fifteen levels the report says it was not expanded fully, so you know the totals stop somewhere.

## See also

- [Working with parts](../product/working-with-parts.md)
- [Process plans and the mBOM](../manufacturing/process-plans-and-the-mbom.md)
- [Building the eBOM](../product/building-the-ebom.md)
- [eBOM, mBOM and cBOM: three structures, one product](../concepts/ebom-mbom-and-cbom.md)
