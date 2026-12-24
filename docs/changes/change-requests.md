# Change requests

Raise the problem before anyone commits to a solution, and see what happens to the record when the request is accepted or rejected.

*In the app: `/ecrs`, `/ecrs/:id`*

---

A change request is the place to write down that something is wrong before anyone has decided what to do about it. It changes nothing on its own: no revision moves, no part is touched. It is a numbered record — **ECR-10001** upwards, allocated when you create it — that someone else can accept or reject, with the reason kept on the record either way.

Requests live under `Changes &rsaquo; Change Requests`. The work of actually changing a design happens on a change order, which is a separate record with its own lifecycle.

## Raising a request

1. **Open `Changes &rsaquo; Change Requests` and click New request**
   The button is not shown to a **VIEWER**; read-only accounts can open and read requests but not raise them.
2. **Fill in `Title`**
   Required, at most 200 characters. This becomes the title of the change order if the request is accepted, so write it as the thing that needs to change rather than as a complaint.
3. **Describe the problem in `Description`**
   Optional, but it is carried across as the reason for change on any change order created from this request — the one field a reviewer reads before deciding.
4. **Set `Priority`**
   Low, Medium, High or Critical. Medium if you leave it alone. The priority is copied onto the change order.
5. **Pick `Related part (optional)`**
   Search by part number or name. Naming the part is what lets the accept step build the change order for you, with that part already listed as affected.

Raising a request notifies every **ADMIN** account other than your own. Your own open requests are listed on [My Work](https://saas.turboplm.com/my-work) under "My open change requests".

## Editing, and when it stops

The **Edit** button on a request appears only while its status is Open. Once a request has been accepted or rejected the server refuses the edit with the message "ECR ECR-10001 is ACCEPTED and cannot be modified". That is deliberate: the request is the evidence for a decision that has already been taken, so it is frozen at the point of decision. If the request was wrong, raise a new one.

## Accepting a request

Two buttons accept, and they differ only in which change order the request ends up pointing at.

- **Accept &amp; create ECN** — a new change order is created in Draft, titled from the request, carrying the request's description as its reason for change and its priority. If the request named a part, that part is added as the first affected item, with its latest released revision recorded as the "from" revision. A dialog then offers **Open ECN** so you can carry straight on.
- **Accept — link existing ECN** — search an existing change order by number or title and attach the request to it. Use this when the work is already in flight.

Either way the request moves to Accepted, its resolution is filled in as "Accepted — see ECN-10007", the person who accepted it and the time are recorded, and whoever raised the request is notified. A green banner on the request links through to the change order.

> [!WARNING]
> A part can be on only one active change order at a time. If the request's part is already on another Draft, In Review or Approved change order, **Accept &amp; create ECN** is refused with "Part P-10004 is already on active ECN ECN-10007 — accept this ECR by linking that ECN instead". Do exactly that: use **Accept — link existing ECN** and pick ECN-10007, so both problems are solved by one change rather than two competing ones.

## Rejecting a request

**Reject** asks for a resolution and will not proceed without one. The text is stored on the request and shown in the `Resolution` field, so the record says why the work is not being done — six months later, that sentence is the whole value of the record. The person who raised the request is notified.

> [!NOTE]
> If two people act on the same request at once, the second gets a 409 saying the request was changed concurrently. Reload; the first decision stands.

## Requests that arrive from elsewhere

Not every request is typed into **New request**. Two other paths in the product end up here:

### From a design-review markup

A markup on a document version has a **Raise ECR** action. It opens a request whose title is summarised from the opening comment and whose description carries the whole comment thread, the markup's anchor and a link back to the document — copied rather than linked, so the request still reads on its own if the markup is later deleted. The related part is filled in only when the document points at exactly one part; otherwise it is left blank for whoever reviews the request. A markup can be escalated once, and a second attempt is refused with "This markup already has an ECR".

### From a nonconformance

An NCR has **Raise ECN from this NCR**, which skips the request stage entirely and creates a Draft change order directly — titled "NCR NCR-10001: …", carrying the NCR's description as the reason for change, its severity mapped to a priority (Critical to Critical, Major to High, Minor to Medium), and the affected part already added as an item. The NCR needs its affected part set first, it can raise only one change order, and the same one-active-change-order rule applies to the part.

## When something is refused

- 409 "… is ACCEPTED and cannot be modified" — the request is closed. Raise a new one instead of reopening this.
- 409 "Part … is already on active ECN …" — link that change order rather than creating a second one.
- 403 "Viewers have read-only access" — the account is a VIEWER. An administrator can change the role under Admin › Users.

## See also

- [Change orders: affected items, effectivity and release](../changes/change-orders.md)
- [Reviews and approval workflows](../changes/reviews-and-approval-workflows.md)
