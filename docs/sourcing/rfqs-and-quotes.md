# Requests for quote, quotes and awards

Putting parts out to quote, inviting suppliers, comparing what comes back and awarding a line.

*In the app: `/rfqs`, `/rfqs/:id`*

---

A **request for quote** — a numbered list of parts and quantities you want priced, sent to named suppliers  is the unit of work here. It is numbered RFQ-10001 upwards, and it moves through five states: Draft, Sent, Closed, Awarded and Cancelled. Which state it is in decides what you can do to it, so most of the surprises on this screen come from that.

## Building the request

1. **Choose New RFQ on the Requests for quote page**
   Title is required; description and a Quotes due date are optional. It is created as a Draft and you land on its page.
2. **Add the parts with Add line**
   One line per part: search for the part, give a quantity, and optionally a target unit price and notes about finish, packaging or tolerances.
3. **Invite the suppliers you want prices from**
   The Suppliers invited card is at the foot of the page.
4. **Send it**
   Send to suppliers moves it to Sent and stamps the sent date. That is the point at which invited suppliers can see it and quotes can be recorded.

Lines can only be added or removed while the request is a Draft. Once it is sent, both the **Add line** button and the per-line delete disappear, and the server refuses the change with *RFQ RFQ-10001 is SENT — lines can only be edited in draft*. The same applies to the header: **Edit** is a Draft-only action.

A part can appear only once on a request. A second line for the same part is refused with *Part is already on this RFQ* — if you want two quantities priced, that is two requests, or a note on the one line.

> [!WARNING]
> A request with no lines cannot be sent: *Add at least one line before sending*. The **Send to suppliers** button is disabled until there is at least one, with a tooltip saying so.

## Inviting suppliers

The `Suppliers invited` card lists who has been asked, whether they can actually sign in, and whether they have responded. Pick a supplier from the dropdown and choose **Invite**. Only active suppliers are offered, and only those not already invited.

- Invitations can be added while the request is Draft or Sent. Once it is Closed, Awarded or Cancelled the server refuses with "…is CLOSED and cannot take new invitations".
- While the request is still a Draft the card carries a reminder that invited suppliers see it only once it is sent. Preparing the invitation list before sending is the normal way round.
- The Portal access column shows how many accounts that supplier has that can sign in. A "No portal account" tag means the invitation exists but nobody can act on it — add an account on the Suppliers page first.
- Responded flips to Quoted, with a date, the moment that supplier submits a price through the portal.

> [!WARNING]
> An invitation cannot be withdrawn once that supplier has quoted: *This supplier has already quoted — delete their quotes first*. Removing it would leave the quote with nothing to say where it came from. Delete the quotes on the line first if you genuinely need to undo the invitation.

## Collecting quotes

Prices reach the request one of two ways, and they mix freely.

1. **You record them.** Once the request is Sent, each line grows an **Add quote** action. Fill in the supplier, unit price, currency, and optionally lead time in days, minimum order quantity and notes. This is the path for a price that arrived by email or over the phone.
2. **The supplier enters it.** A supplier with a portal account signs in separately, sees only the requests they were invited to, and submits a price per line. Their submission lands as a normal quote on this page.

Quotes cannot be recorded before the request is sent — the server answers *Send the RFQ before recording quotes* — and not at all once it is Cancelled.

One quote per supplier per line. Recording a second internally is refused with *This supplier has already quoted this line*; if the price has moved, delete the old quote and record the new one. A supplier replacing their own quote through the portal is different and needs no intervention: their re-submission overwrites their previous price, which is the expected behaviour when a quote is revised.

> [!NOTE]
> **Close for quotes** moves a Sent request to Closed. That stops the portal accepting new or withdrawn quotes, but you can still record quotes internally and still award. Use it when the deadline has passed and you want the prices to stop moving underneath the comparison.

## Comparing what came back

The line table shows how many quotes each line has and its best price. Expand a line (the arrow at the start of the row, available once it has at least one quote) to get the comparison table: supplier, unit price, extended price for the line quantity, lead time, minimum order quantity and notes, ordered cheapest first.

The cheapest quote on each line is highlighted and tagged **lowest**. Where two or more suppliers quote exactly the same unit price, **all** of them are tagged — nothing invents a winner. Extended price is simply unit price multiplied by the line quantity, so a low unit price with a punishing minimum order quantity still reads as cheap in that column; the MOQ and lead time columns are there because price alone rarely decides it.

## Awarding

Award is per line, not per request. In the expanded comparison, **Award** next to a quote gives that line to that supplier and stamps the date. The line then shows a gold tag with the winning supplier's name.

- You can only award to a supplier that has actually quoted that line. Anything else is refused with "That supplier has not quoted this line".
- The request must be Sent or Closed to award. A Draft or Cancelled request cannot be awarded.
- When every line has been awarded, the request moves to Awarded on its own — and is stamped closed at the same time if it was still open.
- Awarding is not reversible from this screen: once a line is awarded, its Award and delete actions are gone.

> [!WARNING]
> A quote cannot be deleted once its line is awarded: *This line is already awarded — quotes are locked*. The prices you compared are the evidence for the decision, so they are frozen with it.

### Cancelling

**Cancel RFQ** is available from Draft, Sent or Closed and is final — a cancelled request cannot be sent, quoted or awarded, and cannot be moved back. Use it when the requirement goes away, not to correct a mistake in a draft.

## Who can do what

Everything above needs at least **ENGINEER**. A **VIEWER** sees the request, its lines and the full comparison — including who was invited, who quoted and who won — but gets a read-only notice at the top of the page and no action buttons.

Requests are listed on [the Requests for quote page](https://saas.turboplm.com/rfqs), filterable by status, with the line and quote counts on each row.

## See also

- [Suppliers and manufacturers: two different lists](../sourcing/suppliers-and-manufacturers.md)
- [Working with parts](../product/working-with-parts.md)
