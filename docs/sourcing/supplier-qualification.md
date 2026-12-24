# Supplier qualification

Whether a supplier is approved to supply, against what evidence, and until when — and why an expired qualification is reported as expired rather than quietly suspended.

*In the app: `/qualifications`, `/suppliers`*

---

A **qualification** — a recorded decision that a supplier is approved to supply, against named evidence, until a named date answers three questions at once: is this supplier approved, on what basis, and for how much longer. The register across every supplier is at `Sourcing &rsaquo; Qualifications`, and each supplier&rsquo;s own qualifications are on their record.

A supplier can hold more than one, because approval is usually scoped. &ldquo;Machined aluminium parts&rdquo; and &ldquo;injection moulding&rdquo; are separate decisions with separate evidence and separate expiry dates, and collapsing them into one supplier-level flag loses the only part anybody needs when they are choosing where to place an order.

> [!NOTE]
> Qualifications have no number of their own. A qualification is identified by its supplier and its scope, not by a document number — a generated `SQ-10001` nobody asked for would just be a second identifier for the same row. Refusals call it `qualification #412`.

## The four statuses are decisions

- `Qualified` — approved to supply within the scope.
- `Provisional` — approved, with reservations. First article pending, a corrective action outstanding, an audit finding not yet closed.
- `Suspended` — somebody has decided to stop buying from them, for now.
- `Withdrawn` — approval has been taken away.

Each of those is something a person decided, on a date, and the record names them. Changing the status, the grant date or the expiry date re-stamps who decided it; editing the scope, the notes or swapping in a better scan of the same certificate does not, because none of those change what was decided.

## Expiry is read off the clock, not written by a job

**Expired is not one of the four statuses**, and that is on purpose. A qualification does not become a different decision at midnight by itself. So every row carries two things, and the register gives each its own column: `Decided` is the status somebody recorded, and is the only one stored. `Is now` is that same decision read against today&rsquo;s date — which for a qualified supplier whose certificate ran out last month reads `Expired`, with the recorded `Qualified` still visible beside it.

Keeping both on the row is the point. `Is now` alone would lose the fact that somebody did approve this supplier; `Decided` alone would report a lapsed certificate as a live approval. The filter above the table matches `Decided`, not `Is now` — so filtering by `Qualified` still returns rows that read as `Expired`, because expiry is computed on every read and is not a status anybody wrote.

> [!NOTE]
> There is no overnight task in this product, so nothing has to have run for that to be right. The comparison is made on the read that reports it. A certificate that lapsed an hour ago reads as lapsed an hour later, with nobody having touched anything.

> [!WARNING]
> An expired qualification is never quietly rewritten to `Suspended`. `Suspended` is somebody&rsquo;s decision to stop buying from a supplier; a lapsed certificate is nobody&rsquo;s decision at all. Writing one over the other invents a fact rather than hiding one, which is the quieter and worse mistake. Expiry only overrides the two statuses that *permit* supply — reporting a withdrawn qualification as expired would overwrite *why* it stopped being usable.

### No expiry recorded is not &ldquo;expires far away&rdquo;

Leaving `Expires` blank is allowed, and it means something specific: nobody has been told when this approval runs out. The screen shows `No expiry recorded`  rather than a dash, never sorts it as though it were the longest-dated row, and gives it its own bucket.

> [!WARNING]
> When you filter by `Expiring within`, those rows *cannot* match — a filter is a comparison against a date, and they have no date. The screen counts them and says how many, because otherwise it would answer &ldquo;nothing lapsing&rdquo; for the suppliers nobody ever set a review date for, which are precisely the ones worth looking at.

Days remaining goes negative once the date has passed, and the register reads it out as *42 days overdue*. Sorted soonest-first, the already-lapsed come first, which is the order somebody chasing certificates actually works in.

With no horizon set, the register orders by `qualifiedAt` instead — newest decision first, making no claim about expiry. That is deliberate rather than an oversight: the unfiltered register includes the open-ended rows, and sorting those by a date they do not have would place them somewhere the data does not support. The register states which ordering it used under the table, because the two answer different questions.

## Evidence

A qualification can point at the document that evidences it — the certificate, the audit report, the first-article inspection. Documents are access-controlled, and that cuts both ways:

- Attaching a document you cannot read answers as though the document did not exist. It has to, or attaching one and reading its number back out of the register would be a way of discovering documents you have no access to.
- A qualification whose evidence you cannot read still shows the evidence row, marked `Restricted` with nothing to click. Dropping it instead would make the qualification read as having *no* evidence at all, which is a different and much more comfortable fact than the truth.

An expiry date earlier than the grant date is refused by the server with `expiresAt (2026-01-01) is before qualifiedAt (2026-06-01) — a qualification cannot expire before it was granted` . The form&rsquo;s date picker disables those days as you go, but it cannot catch an edit that moves `Granted on` past an expiry date you never opened, so the server&rsquo;s sentence is shown word for word when it comes back. Nothing in the database enforces this underneath.

## Ending one, and deleting one

To end a qualification that has run its course, set it to `Withdrawn` or `Suspended`. That keeps the decision and the person who made it, and the supplier&rsquo;s history reads correctly: they *were* qualified, and now they are not.

> [!WARNING]
> **Delete** is for a row recorded in error — against the wrong supplier, or entered twice. Deleting a real qualification leaves the supplier with no qualification history at all, which reads as &ldquo;never qualified&rdquo; rather than &ldquo;no longer qualified&rdquo;. Deleting is not refused on any status, because a mistake is usually noticed later and nothing in the record distinguishes the mistake from the decision — but the audit trail keeps who deleted what.

## Who can do what

Suppliers are not one of the access-controlled item types, so qualifications are governed by role alone: an **ENGINEER** or an **ADMIN** can record and change them, and a **VIEWER** can read the register and see none of the buttons. The one exception is the evidence document, which carries its own access.

Open the [qualification register](https://saas.turboplm.com/qualifications), or a supplier&rsquo;s own record from [Suppliers](https://saas.turboplm.com/suppliers).

## See also

- [Suppliers and manufacturers: two different lists](../sourcing/suppliers-and-manufacturers.md)
- [Requests for quote, quotes and awards](../sourcing/rfqs-and-quotes.md)
- [Documents, versions and the vault](../product/documents-and-the-vault.md)
- [Nonconformances and corrective actions](../manufacturing/quality-ncrs-and-capas.md)
