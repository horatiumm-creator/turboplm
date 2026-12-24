# Documents, versions and the vault

Uploading drawings, specs and CAD files, the check-out lock that stops two people overwriting each other, the 3D viewer, and marking up a model for review.

*In the app: `/documents`, `/documents/:id`*

---

[Documents](https://saas.turboplm.com/documents) holds the files: drawings, specifications, datasheets, CAD models, photographs. Each document has a number, a title, a category and a stack of versions, and it can be linked to the parts, revisions and change orders it belongs to.

The **vault** is the discipline on top of that. Before you can put up a new version of a document you have to check it out, which reserves the right to produce that version and tells everyone else you are working on it. Without that, two engineers upload minutes apart and the second one silently wins.

## Creating a document

1. **Press New document**
   Top right of the documents list.
2. **Choose a file**
   A file is required — the server refuses a document with no file. This becomes version 1.
3. **Give it a title and a category**
   Title is required, up to 200 characters. The categories are Drawing, Specification, Datasheet, CAD model, Image and Other.
4. **Press Create**
   The document is numbered automatically — DOC-10001 upwards — and you land on its page.

The list searches on number or title and filters by category. Its `Vault`  column shows who is holding what across the whole workspace: `Available`, `Checked out by you`, `Checked out by &lt;name&gt;` or `Lock expired`.

## Linking a document to something

A link points a document at exactly one thing: a part, a specific part revision, or a change order. Attach from the other end — the **Documents** tab of a part carries two cards, `Part documents` and `Rev &lt;letter&gt; documents`, each with **Attach existing** and **Upload new**. A change order page has the same card.

Use a part link for something that stays true across revisions (a datasheet, a material certificate) and a revision link for something that describes that revision only (the drawing at rev C). The same document cannot be linked to the same target twice. The `Linked to` card on the document page lists every link and takes one off with **Remove**; from the part side the same action is called **Unlink**.

## The vault: check out, check in

The lock bar sits under the header on a document page and always says what state the document is in and what you can do about it.

1. **Check out**
   Takes the lock. The optional Note tells colleagues what you are editing ("Reworking the mounting holes"), and it is shown beside the lock.
2. **Do the work in your CAD system**
   The lock does not stop anyone reading or downloading the file — only uploading over it.
3. **Check in**
   Choose the file and an optional version note. The new version is created and the lock is released in one step; a check-in that stored the file but left the lock held would be worse than either outcome alone.

**Cancel check-out** releases the lock without creating a version, for when the work came to nothing. **Refresh check-out** appears when the lock is already yours: checking out your own document again is not an error, it just pushes the expiry out. A user who lost their browser tab should not be stuck.

> [!WARNING]
> Uploading a version without holding the lock is refused with 409 `Check out DOC-10003 before uploading a new version`. On screen you meet this earlier and more kindly: **Upload new version** is disabled with the reason in a tooltip, so you do not choose a file and then fail.

### When someone else is holding it

- The bar reads &ldquo;Checked out by &lt;name&gt; since &lt;date&gt;&rdquo;. Your upload is refused with `&lt;number&gt; is checked out by &lt;name&gt;`.
- Locks expire after seven days. An expired lock is shown as `Lock expired` and anyone may take it; when you do, the message names whose lock you broke, so a takeover is never silent.
- An **ADMIN** can take a live lock with **Break lock**, but a reason is required and it is written into the audit trail and shown as the new lock note. Everyone else is told an administrator can break the lock if it is blocking them.

Deleting a document does not need the lock — a delete is not an edit of content — but it is refused while somebody else holds one, so a delete cannot pull a file out from under whoever is editing it. Only the document&rsquo;s creator or an **ADMIN** can delete it, and it takes every version and link with it.

A **VIEWER** can read the vault state but cannot check documents out.

## Versions

The `Versions` card lists every version with its file name, size, note, who uploaded it and when, and a **Download** action. Versions are numbered upwards and are never replaced — the previous file stays exactly as it was, which is the point of keeping them.

## CAD files and the viewer

Upload a STEP, IGES or BREP file and TurboPLM converts it in the background for the viewer. The upload itself never waits for that and never fails because of it. The `CAD` column on each version, and the `Preview &amp; design review` card, show where the conversion got to:

- `Converting…` — running. The page polls and updates itself.
- `Derivative ready` — done. The card also shows the triangle count and the bounding-box size in millimetres, which are the two numbers that tell you whether a model is going to be slow.
- `Not converted` — the format was skipped.
- `Conversion failed` — the kernel could not read the file; the error is shown next to the tag.

For the last two, a **Convert now** button runs the conversion again there and then and reports what happened. Where a document has several versions, the selector on the preview card switches which one you are looking at.

## Design review markup

A markup is a comment anchored to a place in a specific version, with a thread under it. It belongs to the version and not to the document, so a comment about a hole in the wrong place does not silently follow a new upload.

### Anchors

The `Anchor` control offers only the kinds that make sense for the file in front of you:

- `2D point` and `2D box` — on an image. Place them with **Place 2D point** or **Place 2D box** and click, or drag a box. They are stored against a page number and in proportional coordinates, so they stay put when the window is resized.
- `3D pin` — a point on a model with the camera that framed it stored alongside, so &ldquo;look at what I was looking at&rdquo; works. Existing pins are listed in the thread and tagged `3D anchor`.
- `Note` — no position at all, a remark about the version as a whole. This is the only kind offered for a PDF drawing.

> [!NOTE]
> New 3D pins cannot yet be placed from this panel — the panel says so where it applies. A pin needs a model-space point and the camera, which only the 3D viewer can supply. Use **Add note** in the meantime; existing pins still show and are still discussable.

### The thread

Every markup opens with a comment, which is required — an anchor with nothing said is noise. Anyone with a write role can **Reply**. The author or an **ADMIN**  can **Edit** the opening comment or **Delete** the whole thread, which cannot be undone.

Close a point with **Resolve** or **Won&apos;t fix**, or bring it back with **Reopen**. Settled markups are hidden until you turn on `Show resolved`, because an old review should not clutter a current one. Commenting notifies the markup&rsquo;s author and everyone who commented before you; resolving notifies the author.

### Turning a markup into a change

**Raise ECR** opens a change request from the markup, carrying the thread and a link back, and tags the markup with the ECR number. That is the path from &ldquo;that hole is in the wrong place&rdquo; to a governed change. A markup can only be escalated once, and the markup keeps its own status afterwards.

A **VIEWER** can read markups but cannot create, comment or resolve.

## See also

- [Working with parts](../product/working-with-parts.md)
- [Building the eBOM](../product/building-the-ebom.md)
- [Change requests](../changes/change-requests.md)
- [Change orders: affected items, effectivity and release](../changes/change-orders.md)
- [Requirements and the traceability matrix](../product/requirements-and-traceability.md)
