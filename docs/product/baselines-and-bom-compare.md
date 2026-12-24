# Comparing structures: BOM Compare and Baselines

Two ways to answer "what changed": compare any two live revisions, or freeze a structure now and compare against that snapshot later.

*In the app: `/compare`, `/baselines`*

---

Two tools answer &ldquo;what changed?&rdquo;, and which one you want depends on whether the thing you are comparing against still exists as a live revision.

- [BOM Compare](https://saas.turboplm.com/compare) — put any two revisions side by side, right now. Nothing is stored.
- [Baselines](https://saas.turboplm.com/baselines) — freeze a structure today, exactly as it stands, and compare against that snapshot in six months when every part in it has moved on.

## BOM Compare

1. **Pick the left side**
   Search a part by number or name, then choose one of its revisions. The revision list shows each one with its state, e.g. "Rev B — In Work".
2. **Pick the right side**
   The same again. The two sides need not be the same part — comparing two different products is a normal thing to want.
3. **Press Compare**
   The result appears below, and the two revisions go into the address bar, so the link you paste into a ticket reopens exactly this comparison.

### Reading the result

Four tiles across the top count `Added`, `Removed`, `Changed` and `Unchanged`. They count every level of the structure, not just the top — a quantity changed four levels down is in the `Changed` tile.

Below them is the indented tree, expanded, with the left side&rsquo;s find number, quantity and revision beside the right side&rsquo;s, and each row tagged and tinted:

- `Added` — on the right only. Its whole subtree comes with it.
- `Removed` — on the left only, likewise.
- `Changed` — on both sides but not identical. The `Changed` column at the far right names exactly which fields differ, out of quantity, uom, findNumber, refDesignators, notes and revision. The differing values themselves are shown in bold.
- `Unchanged` — the same on both sides.

Children are matched by part, not by find number or by position, so renumbering a line does not read as a removal and an addition. Each side expands through the child&rsquo;s resolved revision, so `revision` appearing in the Changed column means the two sides resolve that child to different revisions — which is often the change you were looking for and did not know about.

> [!NOTE]
> The comparison goes fifteen levels deep, and a part that reappears on its own ancestor branch is tagged `cycle` and stops expanding, exactly as in the BOM tree.

You do not have to arrive here through the pickers. A change order&rsquo;s affected-item rows carry a **Compare** action that opens this view with the from and to revisions already filled in, which is the fastest way to see what a change actually did.

## Baselines

**A baseline** — a stored snapshot of one revision&rsquo;s whole resolved structure, including the revision letter of every child as it stood at the moment it was taken. That last part is the point. A revision keeps changing what it resolves to as its children are revised and released; a baseline does not. It keeps saying what it said.

Take one at the moments you will later want to reason about: a pilot build, a customer shipment, a design freeze, a released configuration.

1. **Press New baseline**
   Top right of the baselines page. A VIEWER does not get the button.
2. **Choose the part and revision**
   Search by part number or name, then pick the revision to snapshot.
3. **Name it**
   Required, up to 120 characters, and worth doing properly — "Pilot build 1" or "Rev B release snapshot" reads better in a year than "baseline 3". The description is where you say why the snapshot was taken.

The list shows the name and description, the root part with its revision, how many lines were captured, who took it and when. **View** opens the stored tree: part, revision letter, find number, quantity and unit of measure at every level.

### Comparing two baselines

Tick exactly two rows in the list and press **Compare selected**. The text beside the button tells you how many you have selected and whether it is ready. The result uses the same view as BOM Compare — the same four tiles, the same statuses, the same indented tree — except that the revision column compares the stored revision letters rather than live revisions, because that is what a snapshot holds.

### Deleting a baseline, and what it protects

A baseline can be deleted by the person who created it or by an **ADMIN**. Anyone else is refused with `Only the creator or an administrator can delete this baseline`.

> [!WARNING]
> A part that appears in any baseline cannot be deleted — the attempt is refused with `Part is referenced by a baseline and cannot be deleted`. That is the snapshot doing its job: a baseline whose parts could be deleted out from under it would no longer be a record of anything. If the part genuinely has to go, delete the baselines that hold it first, deliberately.

## See also

- [Building the eBOM](../product/building-the-ebom.md)
- [Working with parts](../product/working-with-parts.md)
- [Change orders: affected items, effectivity and release](../changes/change-orders.md)
- [Lifecycle, and why a revision stops being editable](../concepts/lifecycle-and-the-edit-gate.md)
