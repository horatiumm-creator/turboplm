# Electronic signatures and controlled release

An opt-in signing regime: who signed, what they signed, what it meant and when — and why a signature can turn up struck through.

*In the app: `/parts/:id`, `/ecns/:id`, `/documents/:id`, `/admin/signatures`*

---

A signature here is not a tick box. It is a record of four things — who signed, what they signed, what their signature meant, and when — shaped after 21 CFR Part 11 and ISO 13485. What makes it worth anything is what happens afterwards: a signature stops being trusted the moment the content it covers changes.

> [!WARNING]
> The whole feature is opt-in. With no requirement configured for a type, no signing panel appears, no release is refused and nothing about the tool changes. An unregulated shop can ignore this article entirely.

## The requirement matrix

An **ADMIN** sets requirements up at `Admin &rsaquo; Signatures`. **Add requirement** asks for four things:

- `Applies to` — `Part revision` (gates releasing a revision on its own), `Change notice` (gates approving a change order) or `Document` (recorded against a document; no release gate).
- `Meaning` — what the signature certifies: `Authored` that you prepared the content, `Reviewed` that you reviewed it and found it correct, `Approved` that you approve it for release, or `QA approved` that it meets the applicable quality requirements.
- `Step` — the order the steps are displayed in.
- `Who may sign` — either `Anyone holding a role` ( `Any engineer` or `Any administrator`) or `A named person`.

A role is matched exactly. An administrator does not satisfy a step that requires an engineer, which is what makes separation of duties hold rather than collapsing at the top of the org chart. A **VIEWER** cannot be a signer at all, by role or by name.

> [!NOTE]
> Use the `Active` switch to retire a requirement rather than deleting it. An inactive requirement gates nothing but stays in the matrix with its history. Deleting one is allowed too, and the signatures already executed against it are kept either way.

## Signing

Where requirements exist, a `Signatures` card appears above the tabs on the part page and on the change order page. It lists one row per active requirement: the step, the meaning, who may sign it, who did, the method they used, and either a `Signed` tag, a **Sign** button or a `Pending` tag when you do not hold the role that step requires. While anything is outstanding the card is expanded and says "Cannot be released until signed: Approved"; once every step is signed it collapses to a `Complete` tag.

1. **Press Sign on the step you are satisfying**
   The dialog names the thing you are signing and spells out what the meaning certifies.
2. **Re-authenticate**
   An account with a password fills in Your password. An account that signs in with Google has no password, so the dialog asks it to Retype your email address instead — its own, exactly, though capitalisation does not matter.
3. **Add a comment if it needs one**
   Comment (optional) is the right place for what you checked or any conditions you signed under.

Re-authentication is not decoration: it is what makes the signature yours rather than whoever last used the machine. Which method was used is stored on the record, so the strength of every signature stays auditable — the panel tags it `Password` or `SSO confirm`, and the printed report spells the second one out as `SSO confirmation`.

What the server refuses, and what it means:

- "Password is incorrect" or "That is not your email address" — the re-authentication failed. Nothing was recorded.
- "Read-only accounts cannot sign" — a VIEWER account, refused regardless of the matrix.
- "You have already signed this as APPROVED" — one signer, one meaning, once.
- "APPROVED must be signed by ENGINEER" — you do not satisfy the requirement for that meaning. The message names the role, or the person, that does.
- "APPROVED is not a required signature for this REVISION" — no active requirement exists for that meaning, so there is nothing to sign.

> [!NOTE]
> The record keeps the signer's printed name and role as a standalone copy, not a link to their account. Somebody renamed, re-roled or removed a year later does not change what the signature says — which is the whole point of a printed name on a signature record.

## Why a signature gets voided

**Voided** — a signature that was valid when executed and stopped applying when the signed content changed.  Signatures are never deleted and there is no way to edit one. Voiding is the only thing that ever happens to a signature after it is made.

The check is a fingerprint of the signed content, recomputed every single time the panel is read and compared with the one stored on each signature. Any signature whose fingerprint no longer matches is voided on the spot, with a reason naming what changed — "P-10001 rev B changed after signing". Recomputing on read rather than on write is deliberate: content changes through paths that never think about signatures, and a stale signature must never be able to satisfy a release gate.

Voided signatures move to a `Voided signatures` table under the requirement list, with the signer's name struck through and the reason beside it. They are kept because the fact that somebody signed, and that the content then changed under them, is part of the record.

### What counts as the signed content

The fingerprint covers what a signer is attesting to, and nothing else:

- A revision — the part number, the revision letter, and every eBOM line with its find number, child part number, quantity, unit of measure and reference designators. Editing the BOM voids the signatures on it. Editing the change note, the part description or the process plan does not.
- A change order — its number, title, priority, and every affected item with its part number, from and to revision letters and disposition. Adding or removing an affected item voids the signatures; adding a comment does not.
- A document — the document number, title, category, and the version number, file name and byte size of its latest version. Uploading a new version voids the signatures on it.

> [!NOTE]
> A revision's lifecycle state is deliberately excluded from the fingerprint. Advancing it is the thing the signature authorises, so hashing it would mean every release voided its own authorisation the instant it happened. The same reasoning excludes a change order's effectivity date, which release stamps by itself. A serial-number cut-in is included, because moving it from S/N 0100 to S/N 0001 applies the change to hardware already built.

## The release gates

Where active requirements exist for a type, the corresponding transition is refused until each of them holds a valid signature:

- Releasing a revision on its own — "Cannot release: signatures outstanding for: APPROVED".
- Approving a change order — "Cannot approve: signatures outstanding for: APPROVED, QA\_APPROVED".

A revision that is being released through a change order is gated by the change order's own signatures rather than by its own, so nobody is asked to sign the same content twice. And because signatures are voided when the content changes, a revision signed and then edited will refuse to release again until it is re-signed — that is the gate working, not a fault.

## Getting it on paper

**Print notice** on a change order opens a printable report with an `Electronic signatures` block: meaning, printed name, role, date and time, and method, one row per requirement, with unsigned steps shown as "— not signed —". Underneath it prints the first part of the content fingerprint, so a paper copy can be tied back to the exact content that was signed.

> [!WARNING]
> The `Document` option in the matrix records a requirement but gates nothing, and there is no signing panel on a document page. Do not add one expecting it to hold a document back from being used — for a controlled release, put the requirement on the part revision or the change notice.

## See also

- [Lifecycle, and why a revision stops being editable](../concepts/lifecycle-and-the-edit-gate.md)
- [Change orders: affected items, effectivity and release](../changes/change-orders.md)
- [Parts and revisions](../concepts/parts-and-revisions.md)
