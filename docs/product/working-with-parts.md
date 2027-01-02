# Working with parts

Finding, creating and describing parts: the list filters, the categories, the tabs on a part page, custom attributes and unit cost.

*In the app: `/parts`, `/parts/:id`*

---

A part is the thing everything else in TurboPLM hangs off. It has one identity that never changes — its part number — and one or more revisions that carry the detail: the bill of materials, the process plan, the change note. [The parts list](https://saas.turboplm.com/parts) is where you find one; the part page is where you work on it.

## Finding a part

The search box, `Search part number or name`, matches either field, anywhere in it and ignoring case: typing `bracket` finds `Motor Mount Bracket`, and typing `10042` finds `P-10042`. It does not search descriptions or attribute values.

Two filters sit beside it. `Category` matches the part’s category exactly. `Lifecycle` is the one worth understanding: it filters on the state of the part’s *latest* revision, not on whether the part has ever had a revision in that state. A part on rev A Released and rev B In Work answers to In Work and not to Released, because B is the latest.

If an administrator has set up [part stages](../admin/part-stages.md), there is also a `Stage` filter, which can pick out parts that are not on a track, and a Stage column.

The list shows twenty parts a page, sorted by part number, and the page-size control at the bottom goes up to 100. The columns are Part Number, Name, Category, Rev, State, UoM, Revisions (how many the part has) and Created.

## Creating a part

1. **Press New part**
   Top right of the parts list. The button is not there for a VIEWER account — read on for what each role can do.
2. **Give it a name**
   Required, up to 200 characters. This is what people will scan for in a BOM, so make it descriptive rather than clever.
3. **Leave Part number empty unless you have one**
   Empty means TurboPLM issues the next number in its own sequence, P-10001 upwards. Your own number is allowed: letters, digits, full stop, underscore and hyphen only, up to 40 characters. A number already in use is refused.
4. **Pick a category and a unit of measure**
   Both are required. The unit of measure defaults to "ea" (each) and is what a BOM line inherits when you add this part to an assembly.
5. **Create**
   The part is created together with revision A, In Work, in your name, and you land on its page.

### What the six categories mean

The category is TurboPLM’s classification. It is not decoration: it decides which custom attributes the part has, and it is what the material-planning report uses to decide which parts ought to have a material declared.

- **Assembly** — something built from other parts. This is the category that normally carries an eBOM.
- **Mechanical** — a made part: machined, moulded, fabricated, printed. Mechanical parts are expected to declare a material.
- **Electrical** — a component with reference designators: resistors, connectors, boards.
- **Purchased** — bought complete to a supplier’s specification, with nothing of yours inside it.
- **Raw material** — stock consumed rather than assembled. Also expected to declare a material.
- **Software** — firmware or an application that ships as part of the product.

> [!NOTE]
> You can change a part’s category later from **Edit** on the part page. Attributes belong to a category, so a part that moves category answers to a different set of attributes afterwards.

## The part page

The header carries the part number, the name and the category, plus **Edit** and **Delete**. Below it is the revision bar: a `Revision` selector listing every revision as “Rev B — In Work”, the lifecycle tag, and whichever actions that revision allows — **Submit for review**, **Approve & release**, **Reject**, **Mark obsolete**, **New revision**.

Everything under the revision bar is about the *selected revision*, not about the part in general. Switching revision switches the BOM, the process plan and the cost with it. The selected revision is in the address bar, so a link you paste into a ticket reopens the same one.

### The tabs

- **Overview** — the revision at a glance: lifecycle, how many BOM lines, whether it has a process plan, who created it, when it was released, and the change note. While the revision is In Work the change note is editable in place, with **Save change note** beneath it.
- **Attributes** — the custom fields defined for this part’s category. The tab only appears when the category has any defined (an **ADMIN** always sees it, so they can tell that none are defined yet).
- **cBOM** — the assembly structure read out of a linked CAD model, and how it compares with the eBOM.
- **eBOM** — the engineering bill of materials: what this revision is made of.
- **Where Used** — every BOM that contains this part.
- **mBOM / Manufacturing** — the process plan, the operations, what each operation consumes, and the material requirements for a build.
- **Materials** — what this part is made from: stock, net quantity, scrap.
- **Compliance** — the substance declarations behind this part and what they add up to. See [Substance compliance and the assembly roll-up](../product/substance-compliance.md) .
- **Options** — option groups and values, if this is a configurable product.
- **Documents** — two lists: documents attached to the part, and documents attached to this specific revision.
- **Sourcing** — the approved manufacturer list, and the part’s unit cost.
- **Cost** — the rolled-up cost of this revision’s whole structure.
- **Requirements** — the requirements this part satisfies.
- **History** — every revision of the part, with its change note, who created it and when it was released. Clicking a revision here selects it.

## Custom attributes

Attributes are extra fields defined per category — a thickness and a finish on Mechanical parts, an IP rating on Electrical ones. Only an **ADMIN** can define them, at `Admin › Attributes`; everyone with a write role fills them in, from **Edit attributes** on the **Attributes** tab.

An attribute has a type — text, number, date, yes/no, or a list of allowed values — and the editor gives you the right control for it. A definition marked required shows a red `required` tag while the value is empty. That tag is a prompt, not a gate: nothing in the part lifecycle refuses to move because an attribute is blank.

## Unit cost, and how it rolls up

A part’s unit cost lives on the **Sourcing** tab, beside the approved manufacturer list, under `Unit cost`. Press the small **Edit** beside the figure, type it, and confirm.

The **Cost** tab walks the selected revision’s whole structure and totals it. For each part in the tree it uses the part’s own unit cost where one is set; otherwise it adds up its children, which is why a subassembly with no cost of its own still shows a figure, marked `roll-up`. Extended cost is that figure times the quantity on the line.

> [!NOTE]
> Where a part has no unit cost *and* no children to add up, it has nothing to contribute and the total cannot be completed. The tab says so — a warning naming every part with no cost, so a total is never presented as complete when it is not. Fill those in on each part’s **Sourcing** tab and the total resolves.

## Where Used — what breaks if I change this

**Where Used** answers the question you ask before touching anything: who depends on this part? It lists every BOM line anywhere in the workspace that has this part as a child — the parent part, the parent revision and its state, the find number and the quantity — newest parent revision first. Released parents are the ones that matter: changing this part means a change order against each of them.

A part used nowhere says “This part is not used in any BOM”, which is also the condition for being able to delete it.

## Deleting a part

> [!WARNING]
> Deleting a part removes all of its revisions, BOM lines and process plans, and it is not reversible. TurboPLM refuses the delete while anything else refers to the part, naming what is in the way: it is used in a BOM or process plan, it is named as a BOM alternate, it is on a change order, or it appears in a baseline. Remove those references first, or leave the part and mark its latest revision obsolete instead.

## Who can do what

- **VIEWER** — reads everything they have access to. No **New part**, no **Edit**, no BOM changes. The buttons are simply absent.
- **ENGINEER** — creates and edits parts, revisions, BOMs and process plans.
- **ADMIN** — the same, plus defining attributes and everything else under `Admin`.

Every part page carries an `Access` card. While it is tagged `Open`, everyone your role rules already allow can see the part. Adding the first grant restricts it: from then on only the listed people and groups — and administrators — can find it at all, in search, in a BOM or in a where-used. Remove every grant to open it again.

## See also

- [Building the eBOM](../product/building-the-ebom.md)
- [Materials and what a build needs](../product/materials-and-what-to-buy.md)
- [Documents, versions and the vault](../product/documents-and-the-vault.md)
- [Requirements and the traceability matrix](../product/requirements-and-traceability.md)
- [Parts and revisions](../concepts/parts-and-revisions.md)
- [Lifecycle, and why a revision stops being editable](../concepts/lifecycle-and-the-edit-gate.md)
