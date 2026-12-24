# Access groups and restricting individual items

How to limit a part, document, change order, project or build unit to named people — and what everyone else sees once you do.

*In the app: `/admin/access-groups`, `/parts/:id`, `/documents/:id`, `/ecns/:id`, `/projects/:id`, `/build-units/:id`*

---

Roles decide what someone may do anywhere in the workspace: an **ENGINEER** may edit parts, a **VIEWER** may not. Item-level access is the other axis. It decides who may see *one particular* part, document, change order, project or build unit — the pre-launch programme, the customer drawing under NDA, the acquisition that nobody outside four people should find.

It applies to five kinds of item and no others: parts, documents, change orders (ECNs), projects and build units. Change requests, quality records, RFQs, suppliers, requirements and materials have no access list of their own.

## The default, and the moment it changes

An item with no grants on it is open. Everyone the role rules already allow can read it and write it, exactly as if this feature did not exist. That is the state of every item until somebody deliberately changes it.

Adding the *first* grant is what restricts the item. From that moment only the people and groups on the list — and administrators — can see it at all. This is the opposite of what &ldquo;add access&rdquo; sounds like, which is why the dialog changes its own title to **Restrict this item** and its confirm button to **Restrict and grant** when the list is still empty.

> [!WARNING]
> The first grant hides the item from everyone you did not name. If you grant read access to one colleague on a part that the whole team was working on, the rest of the team loses it immediately — from lists, from search, from their own bookmarks. Grant the group first, or grant the group in the same sitting.

Removing the last grant reverses it. The item goes back to role-only access and the panel says so: &ldquo;The last grant is gone — this part is open to everyone again&rdquo;.

## The Access panel

Every part, document, change order, project and build unit page carries an `Access` panel. Its title tag is the fastest way to read the item&apos;s state: a green `Open` tag means no grants exist, a red `Restricted` tag means the list below is now the whole audience.

When there are grants, they are listed with `Who` (a group or a single user), `Permission`, and `Granted by` with the date. Anyone who can read the item can read that list — it is deliberately not a secret who else is on it.

The **Grant access** button and the **Remove** links only appear if you may manage the item&apos;s access, which means write access on that item, or **ADMIN**. A read-only grant lets you see who else has access but not change it. A **VIEWER** never manages access, even holding a write grant — the role gate runs first.

### Granting access

1. **Open the item and find the Access panel**
   On a part it sits above the tabs, under the signature panel. On a document, change order, project or build unit it is at the foot of the page.
2. **Click Grant access**
   If the item is still open, the dialog is titled Restrict this item and the information icon beside that title explains what is about to happen.
3. **Choose Access group or Single user under Grant to**
   The group picker offers active groups only, each with its member count. The user picker offers everyone in the organisation.
4. **Choose Read or Read + write**
   Read + write covers both — someone granted write never needs a second read grant.
5. **Confirm**
   On the first grant the button reads Restrict and grant, and the confirmation message says the item is now restricted to the list below.

> [!NOTE]
> One grant per principal per item. To change somebody from read to read + write, remove the existing grant and add the new one. Adding a second grant for the same group or person is refused with a 409 naming the access they already have.

## What someone without access sees

Nothing. That is the whole design, and it goes further than hiding a button:

- The item is absent from its list page.
- It is absent from global search — the miss people most often assume is a bug.
- A direct link reports "Part not found" (or document, ECN, project, build unit) rather than a permission error. A "forbidden" would confirm the item exists, which is exactly what the restriction is protecting.
- CSV and report exports apply the same rules as the screen they mirror, so exporting is not a way around it.
- Notifications raised before the restriction stay in the bell as history, but their link is removed rather than leading to a dead page.

> [!NOTE]
> Because a hidden item and a deleted item answer identically, &ldquo;not found&rdquo; from a link a colleague sent you is not proof the item is gone. Ask them, or ask an administrator — an **ADMIN** always passes and can see who is on the list.

## Inside a BOM, genealogy and where-used: Restricted, not missing

Dropping a hidden child out of a structure would be a lie about the structure: quantities would stop adding up and a cost roll-up would quietly under-report. So inside a structure a hidden item keeps its row and loses its identity.

- On the `eBOM` tab the line stays with its find number, quantity and unit of measure. The part number and name read `Restricted`, the revision is blank, and the branch does not expand — a subtree of redacted rows would still disclose the shape of the assembly.
- In `Where Used` a consuming assembly you cannot read still appears, so the answer to &ldquo;is anything using this part?&rdquo; is never a falsely empty list. Its lifecycle stays visible, because that is what tells you whether the row matters.
- In genealogy and the as-built record a hidden unit or part shows as `Restricted` in the same way, in both directions of the walk.
- In a cost roll-up a hidden child contributes an unknown cost, so it is listed under the missing-cost warning as `Restricted` and every total above it is left blank. A smaller number that still looked authoritative would be worse.
- In material requirements hidden descendants keep their quantities in every total — a censored stock buy is wrong in the direction nobody checks — and appear as `Restricted` in the contributor list.

The same substitution reaches the BOM CSV export: a redacted line exports as `Restricted` with an empty category.

## Access groups

A group is a named list of people. It grants nothing on its own — only a grant on an item does — so creating one is safe, and it is the unit you want to be granting access to: one grant on the item, membership maintained in one place.

Only an **ADMIN** manages groups, at [Admin &rsaquo; Access Groups](https://saas.turboplm.com/admin/access-groups). The table shows each group&apos;s `Members` count, its `Grants` count — how many items it appears on, across all five types — and an `Active` switch.

1. **Click New group**
   Give it a Name and, optionally, a Description. Names are unique.
2. **Click the group name to open its member list**
   A card appears below the table, titled "Members of \<group\>".
3. **Pick someone in Add a user and click Add**
   The picker hides people who are already members. A group with no members grants access to nobody, and the card says so.
4. **Grant the group access on the items it is for**
   That happens on each item, in its Access panel — not here. Nothing on this page restricts anything.

### Deactivating versus deleting

The `Active` switch is the group-wide kill switch: every grant the group holds stops applying at once, everywhere, and the items concerned stay restricted. It is reversible — switching it back on restores every grant. That is usually what you want.

> [!WARNING]
> Deleting a group would delete every grant it holds and widen access on every item it appears on, with no other outward sign, so the server refuses while the count is above zero: *&ldquo;… still holds 4 item grants — remove them first, or deleting the group would widen access on every item it appears on&rdquo;*. Remove the grants item by item first, or deactivate the group instead.

Removing a member is not guarded, because revoking that person&apos;s access is exactly what it is for. It takes effect on every item the group is granted on, immediately, and adding them back restores it.

> [!NOTE]
> A grant may name an inactive group — the server accepts it. It then restricts the item while granting nobody, which is the fail-closed reading, and reactivating the group makes it live. The picker in the Access panel offers active groups only, so this arises when a group is deactivated after the grant was made.

## When something is refused

- &ldquo;Part not found&rdquo; on an item you were sent a link to — you have no grant on it, or it no longer exists. The two are deliberately indistinguishable.
- &ldquo;You do not have write access to this part&rdquo; (403) — you can read it, your grant is read-only. Ask anyone who holds write access on it, or an administrator, to upgrade you: they remove your read grant and add a read + write one.
- &ldquo;… already has READ access to this part&rdquo; (409) — a grant for that group or person exists already. Remove it before adding a different permission.
- The **Grant access** button is missing — you hold read-only access, or you are a **VIEWER**. Managing access needs write on the item, or **ADMIN**.

> [!NOTE]
> An administrator always passes, read and write, on every item. That is deliberate: grants are made item by item and people do lock themselves out, and without an unconditional admin path there would be no way back. It also means an item can never be made invisible to the whole organisation.

## See also

- [Working with parts](../product/working-with-parts.md)
- [Documents, versions and the vault](../product/documents-and-the-vault.md)
- [Custom attributes per part category](../admin/custom-attributes.md)
