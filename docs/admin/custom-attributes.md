# Custom attributes per part category

Adding the fields your parts actually need — thickness, finish, voltage — to one category at a time, and what each field type accepts.

*In the app: `/admin/attributes`, `/parts/:id`*

---

A part in TurboPLM carries a fixed set of fields out of the box: part number, name, description, category, unit of measure and unit cost. Everything else your trade needs to record about a part — sheet thickness, plating, operating voltage, RoHS status — is a **custom attribute** — a field you define, attached to one part category.

Attributes belong to a category, not to the whole workspace. A thickness defined on Mechanical never appears on a Software part, and never has to be left blank there. That is the whole reason the definitions are filed by category rather than kept in one long list.

## Who does what

Only an **ADMIN** creates, changes or deletes a definition, at [Admin &rsaquo; Attributes](https://saas.turboplm.com/admin/attributes). The Admin menu is not shown to anyone else, and typing the address directly sends a non-admin back to the dashboard.

Filling the values in needs an **ENGINEER** or **ADMIN** role. A **VIEWER** sees the values but gets no **Edit attributes** button.

## Defining an attribute

1. **Pick the category first**
   The `Part category` selector at the top of `Admin &rsaquo; Attributes` decides which definitions you are looking at and which category a new one lands on. The choices are Assembly, Mechanical, Electrical, Purchased, Raw material and Software.
2. **Click New attribute**
   The dialog is titled "New attribute" and has five fields.
3. **Name — the internal identifier**
   Lower case letters, digits and underscores, starting with a letter, at most 40 characters: finish\_colour, wall\_thickness\_mm. It must be unique within its category. This is the only field you cannot change later, so pick it deliberately.
4. **Label — what people read**
   The text shown on the part page. This one can be reworded whenever you like: "Wall thickness (mm)".
5. **Type, and Choices if the type is a list**
   Text, Number, Date, Yes/No or List of choices. Choosing List of choices reveals a Choices field — type each allowed value and press Enter. A list with no choices is refused.
6. **Required and Sort order, then Create**
   Sort order is a plain integer; definitions appear on the part in sort order, then alphabetically by label, so leaving everything at 0 gives you alphabetical order. Required is explained below.

> [!NOTE]
> The `Name` field is greyed out when you reopen a definition with **Edit**. Label, type, choices, required and sort order can all be changed; the internal name is fixed once the definition exists. If you need a different name, create a new definition and delete the old one — and read the warning about deleting first.

### What each type accepts

Values are checked against the definition&apos;s type when the part is saved, and a value that does not fit is refused with a message naming the label.

- `Text` — anything. No validation at all.
- `Number` — must parse as a finite number, otherwise *&ldquo;Wall thickness&rdquo; must be a number*. The part page gives you a numeric field.
- `Date` — a date picker on the part page; a value that is not a readable date is refused with *must be a valid date*.
- `Yes/No` — a switch. It reads back as Yes or No on the part.
- `List of choices` — a dropdown limited to the choices you supplied. Anything else is refused with *must be one of:* followed by the list, which is also the quickest way to see what the choices currently are.

### What &ldquo;Required&rdquo; actually does

It marks the attribute. In the definitions table the row gets a red `required` tag, and on a part where the value is still empty the value column shows a red `required` tag instead of a dash — so the gap is visible to whoever opens the part.

> [!WARNING]
> Nothing refuses a save because a required attribute is blank. There is no gate on releasing a revision, on a change order, or anywhere else. Treat it as a prompt to the person filling the part in, not as a rule the system enforces.

## Filling values in on a part

1. **Open the part and go to the Attributes tab**
   The tab appears when the part’s category has at least one definition. An administrator sees the tab on every part, empty when the category has none — which is a quick way to check whether you defined the attribute on the category you meant.
2. **Click Edit attributes**
   The dialog lists every definition for the category, in sort order, with the field type it was defined as.
3. **Fill in what you know and click Save**
   Leaving a field empty is fine — it is stored as no value, and the part page shows a dash. Clearing a field that had a value removes the value.

> [!NOTE]
> Attribute values are part data, not revision data. They are not versioned, they are not frozen when a revision is released, and changing one does not create a revision. If a value has to be controlled — a tested breakdown voltage, say — it belongs in a released document or on the drawing, not only here.

## Changing a part&apos;s category

A part&apos;s category is editable from **Edit** on the part page. Move a part to a different category and it immediately shows that category&apos;s attributes instead. The values recorded under the old category are not shown any more, but they are not thrown away either: move the part back and they reappear.

## Changing or deleting a definition

**Edit** reopens the dialog. Two changes are worth thinking about before you make them, because neither goes back and re-checks the values already stored:

- Changing the type. A Text attribute holding "approx 3" that you switch to Number keeps that value. It is only re-validated the next time someone saves that part, and then it is refused until they fix it.
- Removing a choice from a list. Parts already carrying the removed value keep it, and it stays visible on the part page — but the dropdown no longer offers it, so nobody can set it again.
- Switching a List of choices to any other type discards the choices. Switching back means typing them in again.

> [!WARNING]
> **Delete** removes the definition and every value stored against it on every part, in one step. The confirmation says so — *All values stored on parts for this attribute will be deleted too* — and there is no undo and no export of what was lost. If you only want the field to stop being used, rename its label to say so, or clear the values you care about into a document first.

## When something is refused

- *Attribute &ldquo;wall\_thickness&rdquo; already exists for category MECHANICAL* (409) — that internal name is taken on this category. The same name on a different category is fine; uniqueness is per category, not workspace-wide.
- *name must be lowercase letters, digits and underscores (starting with a letter), at most 40 characters* — a capital letter, a space, a hyphen or a leading digit. The dialog catches most of these before it sends.
- *options are required for a LIST attribute* — a list type with no choices. Add at least one.
- *&ldquo;Finish&rdquo; does not apply to SOFTWARE parts* (400) — a value was sent for a definition belonging to a different category than the part. From the screen this only happens if somebody changed the part&apos;s category in another tab while your dialog was open; reload the part.
- No **New attribute** button, or the address bounces you to the dashboard — you are not an **ADMIN**. Ask an administrator to add the definition; you can still fill the values in once it exists.

## See also

- [Working with parts](../product/working-with-parts.md)
- [Access groups and restricting individual items](../admin/access-groups-and-item-access.md)
