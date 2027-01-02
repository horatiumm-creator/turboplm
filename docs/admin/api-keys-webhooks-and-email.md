# API keys, webhooks and email delivery

Connecting TurboPLM to the systems around it, and making sure the notifications it raises actually reach an inbox.

*In the app: `/admin/integration`, `/admin/email`*

---

Two screens, both **ADMIN** only. [Admin › Integration](https://saas.turboplm.com/admin/integration) is where other systems get permission to talk to TurboPLM (API keys) and where TurboPLM is told to talk to them (webhooks). [Admin › Email](https://saas.turboplm.com/admin/email) is where you check that the notifications the tool raises can reach an inbox.

## API keys

An unattended job cannot sign in, so it carries an **API key** — a credential a script or another system uses instead of a password. The `API keys` card at the top of `Admin › Integration` lists the ones this deployment has.

1. **Click New API key**
   Give it a Name that says which system it is for — "ERP nightly sync", "MES label printer". You will be reading that name in a year deciding whether it is safe to revoke.
2. **Choose the Scope**
   Read only, or Read & write. Pick read only unless the integration has to change data — a leaked read key cannot rewrite a BOM.
3. **Copy the key out of the dialog**
   The confirmation reads "Copy this API key now — it is shown only once". Paste it straight into the other system’s secret store, then click "I have copied it".
4. **Send it as the X-API-Key header**
   Every request the integration makes carries the full key in that header. No cookie, no sign-in.

> [!WARNING]
> The full key is shown once, in that dialog, and is never retrievable again — the server keeps only a hash of it and the short prefix you see in the table. Close the dialog without copying and the only remedy is to revoke that key and mint another.

### What a key is allowed to do

A key acts as the person who created it, with its power capped by its scope: a read key behaves like a **VIEWER**, a write key like an **ENGINEER**. A key never grants **ADMIN** rights, so an administrator's key is a strictly weaker credential than the administrator — it cannot manage users, attributes, workflows, or this screen.

> [!NOTE]
> Item-level access follows the creator too. If the person who minted the key has no grant on a restricted part, the key cannot read that part either — it returns the same “not found” they would get. That is worth knowing when an export through the API comes back shorter than the same export on screen.

### Revoking

**Revoke** is the only way to retire a key, and it is one-way. The confirmation is blunt about the consequence — *Any integration still using this key stops working immediately* — and the row stays in the table afterwards, marked `Revoked`, with its `Last used` stamp intact. There is deliberately no delete: the record of what existed, who created it and when it was last used outlives the credential. Revoking an already revoked key answers *API key is already revoked*.

The `Last used` column is how you find keys nobody needs any more. A key that has never been used, months after it was minted, is either a failed integration or a secret sitting somewhere it should not be.

## Webhooks

A webhook is the other direction: TurboPLM POSTs a small JSON body to a URL of yours when something happens, so an MES or an ERP hears about a release without polling for it.

1. **Click New webhook**
   Name it for the listener — "MES release listener".
2. **Give the Endpoint URL**
   An http or https address that accepts a POST. The signature proves who sent the body; it does not hide it, so use https for anything crossing a network you do not own.
3. **Pick the Events**
   A multi-select of the supported events, listed below. At least one is required, and an unrecognised name is refused.
4. **Copy the signing secret**
   "Copy this signing secret now — it is shown only once", exactly like an API key. It cannot be retrieved later and it is not rotated by editing the webhook.

### The events you can subscribe to

- `revision.released` and `part.released` — both fire whenever a revision reaches Released, whether that was a direct approval on the part or the release of a change order.
- `revision.recalled` — a release has been withdrawn and the revision is back In Work. Subscribe to this wherever you subscribe to the release: anything that acted on `revision.released` has that revision marked live in a system TurboPLM cannot reach, and this is the only event that says it is not. There is deliberately no `part.recalled` to go with it — an earlier revision of the part may still be released and in force, so the part itself has not necessarily stopped being the thing to build.
- `part.stage_changed` — a part has moved to another stage of its track, or been taken off it. Not sent when parts are added to a track in bulk, or start on one because they were just created or their category changed.
- `ecn.submitted`, `ecn.approved`, `ecn.released` — the change order's transitions.
- `ecr.raised` — a change request has been raised, including one raised from a drawing markup.
- `document.created` — a document was added to the vault.

That list is the whole set. There is no event for a BOM edit, a quality record, an RFQ or a build unit; if you need those, poll for them with a read API key.

### Verifying a delivery

Each POST carries three headers:

- `X-TurboPLM-Event` — the event name, also repeated in the body.
- `X-TurboPLM-Signature` — `sha256=` followed by an HMAC-SHA256 of the raw request body, keyed with the signing secret. Compute it over the bytes you received, before any JSON parsing, or it will not match.
- `X-TurboPLM-Delivery` — an id for this delivery. A retry re-sends the same id, so a listener can use it to recognise a repeat and not act on the same release twice.

Deliveries are queued in the same transaction as the change that caused them and sent afterwards by a background pass, roughly every twenty seconds. A webhook endpoint that is down cannot delay or fail a release — it only makes the delivery late.

### Testing, pausing and reading the log

- **Test** queues one sample `part.released` delivery to that webhook alone, regardless of what it subscribes to, with a body marked as a sample. You get *Test event queued* immediately — the result appears in the deliveries table once the next pass has run, so reload after a few seconds.
- The `Active` switch pauses a webhook without deleting it. Nothing is queued while it is off, so a pause is not a backlog you will receive later — it is events you will not receive at all.
- Expanding a row shows the **five most recent** deliveries with `Status` (Pending, Delivered or Failed), `Attempts`, `Response`, when it was queued, when it was delivered, and the `Error`. Five is the whole history you can see here; there is no fuller log, so a listener that needs an audit trail should keep its own.
- **Delete** removes the webhook and its delivery history together, as the confirmation says. Pause it instead if you might want the history.

### When a delivery does not arrive

- *That host is not allowed as a webhook target* (400) — the address points at a link-local address or at a cloud metadata service. Those are always refused, and the check runs when you save the webhook.
- *Private and loopback webhook targets are disabled (WEBHOOK\_BLOCK\_PRIVATE\_HOSTS)* (400) — loopback and private-network addresses are accepted by default, because an on-prem ERP or MES legitimately lives on one. They are refused only where the operator has set `WEBHOOK_BLOCK_PRIVATE_HOSTS=true` in the environment, which is worth doing on an internet-facing deployment.
- A redirect is followed, but a 301, 302 or 303 is re-issued as a GET with no body, so the listener never receives the payload. Point the webhook at the address your endpoint actually serves.
- A non-2xx response or a network error is retried, up to five attempts in total, then the delivery is marked Failed and left alone. The `Attempts` column tells you where a Pending delivery is in that count.
- *Unknown webhook event: …* (400) — an event name that is not on the supported list. Pick from the selector rather than typing.

## Email delivery

TurboPLM raises a notification whenever something needs your attention — a review assigned to you, a change order released. Those always appear under the bell in the header. Email is delivery *on top of* that, for the people who will not be looking at the bell.

`Admin › Email` shows one card, `SMTP status`: `Status` reads Configured or Not configured, and `Host` and `From` show the relay and the sending mailbox. Those come from `SMTP_HOST`, `SMTP_USER` and `SMTP_PASS` in the `.env` file at the project root; when the card reads Not configured it prints the block to paste there, and the `docker compose up -d api` that applies it. Configured means those three values are set, not proven: only the test below shows a message actually arriving.

> [!NOTE]
> What the status is *for* is knowing whether the notifications the tool raises also reach an inbox. If it reads Not configured, notifications are still raised and still appear under the bell — nothing is lost — but nobody is emailed.

### Proving it works

**Send test email** sends one message to your own address — the one you signed in with, not an address you can type. Success reports the address it went to. Two failures are worth recognising:

- *SMTP is not configured — set SMTP\_HOST/SMTP\_USER/SMTP\_PASS in .env* (409) — the status card already said Not configured. Nothing has been sent; the bell still works.
- *SMTP send failed: …* (502) — the relay is configured but refused the send. The trailing detail is the relay's own words, shown in a red alert on the card; it is your relay, so that is the message to act on.

> [!WARNING]
> Only notifications raised in the last hour are ever emailed. Email coming back does not release a backlog of everything that happened while it was off — that is deliberate, so configuring email late does not send hundreds of stale messages — but it does mean that an outage of more than an hour costs those emails permanently. The notifications themselves are still in the bell.

## See also

- [Access groups and restricting individual items](../admin/access-groups-and-item-access.md)
- [Analytics and the activity log](../insights/analytics-and-activity.md)
