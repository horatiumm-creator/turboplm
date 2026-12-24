# Suppliers and manufacturers: two different lists

Who you buy from is kept apart from who makes the part, and each lives on its own screen.

*In the app: `/suppliers`, `/parts/:id`*

---

TurboPLM keeps two lists that are easy to confuse, because in conversation both get called "the vendor".

- **Supplier** — a company you buy from and that quotes you. It has a code, a contact and a running count of the quotes it has given. Suppliers live on [the Suppliers page](https://saas.turboplm.com/suppliers) and are what a request for quote is sent to.
- **Manufacturer** — the company whose part number you are specifying. It has no contact details and no quotes. Manufacturers are recorded against a part, on the part's Sourcing tab.

The same company can appear in both lists — a distributor who quotes you, and a manufacturer whose part number you have approved — and that is normal. They are separate records because they answer separate questions: who will sell it to me, and what am I allowed to buy.

## The supplier list

`Sourcing &rsaquo; Suppliers` is one flat table: `Code`, `Supplier`, `Contact`, `Email`, the number of quotes they have given, and a status of Active or Inactive. There is no paging and no search — the list is meant to stay short enough to read.

**Add supplier** asks for a code and a name; contact, contact email and notes are optional. The code is 2 to 20 letters, digits or hyphens, is stored in upper case, and **cannot be changed afterwards** — it is what identifies the supplier on quotes, so the field is disabled once the supplier exists. A code already in use is refused with *Supplier code ACME-MFG already exists*.

The pencil icon reopens the supplier for editing, and only then does an `Active` switch appear. Turning it off is how a supplier leaves the picture: an inactive supplier still shows on every quote it has already given, but is no longer offered when you record a quote or invite someone to a request for quote.

> [!NOTE]
> There is no way to delete a supplier, deliberately. A supplier that has quoted is part of the commercial record of a decision, and deleting it would leave quotes and awards pointing at nothing. Deactivate instead.

Everything on this page is read-only for a **VIEWER**: the buttons are not rendered, and the server refuses the write as well.

## Manufacturers and the approved manufacturer list

Open a part and choose the `Sourcing` tab. What you see there is that part's **approved manufacturer list** — the manufacturer part numbers that are acceptable for this part  — commonly shortened to AML — plus the part's unit cost, which you can edit in place from the same tab.

**Add manufacturer part** records one entry:

- `Manufacturer` — type to search the existing manufacturers. If the company is not there yet, type the name into the box at the foot of the dropdown and use **New manufacturer**. Manufacturer names are unique across the workspace, so a name that already exists is refused rather than duplicated.
- `Manufacturer part number` — the manufacturer's own number, at most 80 characters. Required.
- `Status` — Preferred, Approved, Alternate or Obsolete. New entries default to Approved.
- `Description` — optional, for the detail that distinguishes one entry from another (packaging, tolerance grade, finish).

The list is sorted with Preferred first, then Approved, Alternate and Obsolete, and alphabetically by part number inside each group. That ordering is the point of the status field: whoever is buying reads down the list and stops at the first line they can get.

The same manufacturer part number cannot be recorded twice against one part. A repeat is refused with *This manufacturer part is already listed for the part*. The same manufacturer appearing twice with two *different* part numbers is fine, and is how a second source is usually recorded.

Changing an entry lets you edit the part number, status and description, but not the manufacturer — to move a part number to a different company, remove the entry and add it again. Removing an entry asks for confirmation and takes it off the list; it does not touch the manufacturer record itself, which stays available to every other part.

## Giving a supplier access to their own quotes

A supplier can enter their own prices instead of emailing them to you, without getting anywhere near the PLM. That is what a **portal account** is for.

1. **Open the supplier row on the Suppliers page**
   The people icon at the end of the row opens the Portal accounts dialog for that supplier.
2. **Enter a contact name and email, then choose Invite**
   One account per named person, not one per company — the email address must be unique across all portal accounts, and a repeat is refused with "…already has a portal account".
3. **Copy the invitation link and send it to your contact**
   The link appears in a green panel with a Copy button. It is single-use and valid for fourteen days.
4. **They set a password and sign in**
   The link opens Set your password on the supplier portal. Passwords must be at least 12 characters. After that they sign in at the portal, not at the PLM.

> [!WARNING]
> The invitation link is shown exactly once. Close the dialog and it is gone — no later screen and no API response will show it again. If you lose it, use **Reissue**  on that row, which issues a fresh link and **invalidates the previous one**. Reissue also clears any password already set, so it doubles as the way back in for a supplier who is locked out — but it does log them out of the account until they accept again.

The status column reads Invited (with the expiry date in its tooltip) until the invitation is accepted, then Active, and Disabled once the Enabled switch is turned off. As with suppliers themselves, deactivate rather than delete: a person who has submitted a quote is part of the record of that quote.

### What that account can and cannot see

This is the part worth being sure about before you invite anyone. A portal account is not a limited PLM login — it is a different kind of account altogether, and the separation is enforced in the server's middleware rather than screen by screen.

- They sign in on a separate Supplier Portal page with a separate session. A portal session cannot reach any PLM screen or endpoint, and a PLM session — including an administrator’s — cannot reach the portal. The two can be open in the same browser at once without interfering.
- They see only the requests for quote they were invited to, and only once those have been sent. A draft request is invisible to them even after the invitation exists, so you can line the invitations up before you are ready to send.
- A request they were not invited to reports "Request for quote not found" rather than refusing them — the portal does not confirm that it exists.
- On a request they can see, they see the lines, the quantities and their own prices. Competitors’ prices, how many quotes have come in, and which quote is lowest are all withheld.
- They are never told who won. A line awarded to someone else shows as awarded with no supplier named; a line awarded to them says so.

A supplier submits or updates their price while the request is Sent. Re-submitting replaces their previous price rather than adding a second one, and they can withdraw their own quote up until the request stops accepting changes or the line is awarded.

> [!NOTE]
> An invitation and a portal account are two different things. Inviting a supplier to a request for quote does not create a login, and the Suppliers invited card on the request shows a **No portal account** tag when nobody at that company can actually sign in. Add the account here first, then invite.

## See also

- [Requests for quote, quotes and awards](../sourcing/rfqs-and-quotes.md)
- [Working with parts](../product/working-with-parts.md)
