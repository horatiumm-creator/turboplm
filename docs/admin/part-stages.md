# Part stages: the steps a part goes through

How to define the stages a part or product goes through over its life, and what it must pass before each one.

*In the app: `/admin/workflows`, `/parts`, `/parts/:id`*

---

A revision is In Work, In Review, Released or Obsolete. That describes one version of the design. It does not say whether the product itself is a prototype or has been in production for ten years. Stages say that: they belong to the part, and carry on across all its revisions.

Nothing changes until an administrator creates a track. A part that is not on a track has no stage, and everything about it works as it always did.

## Setting up a track

A **track** — an ordered list of stages. You can have several, for example one for products and a shorter one for purchased parts. Go to [Admin → Workflows](https://saas.turboplm.com/admin/workflows), tab `Part stages`. This needs **ADMIN**.

1. **Choose Use the standard track or New track**
   The standard track is a starting point; change anything in it before saving.
2. **Choose categories under `Parts that start on it`**
   New parts in them begin at the first stage, however they are created: by hand, from a CAD assembly or by an import. So does an existing part when its category is changed to one of them, unless it is already on a track or has a released or obsolete revision. Each category belongs to one track.
3. **Name the stages and put them in order**
4. **For each stage after the first, add what a part needs *before it may enter***

### Checks

Checks are answered by TurboPLM from what is already recorded. Each is either **Must pass** or **Warn only**.

- A revision is released.
- Every BOM child is released.
- Required attributes are filled in.
- A document of a given kind is attached to the part or its latest revision.
- Compliance is declared for a regulation: compliant, or exempt with an exemption that has not expired.
- No open NCRs on the part, its revisions or units built from it.

### Approvals

An approval names a role, particular people, or both, and needs any one of them or all of them. Several approvals run in order. Viewers cannot approve.

### Two settings on each stage

- `Revisions can be released`. Clear it for a stage such as Retired. No revision of the part can then be released, whether on its own, with its assembly, or through a change order.
- `Reachable from any earlier stage`. Parts normally go one stage at a time. Set this for a stage a part may jump to, again such as Retired.

## Adding the parts you already have

Creating a track does not touch existing parts. The list shows **Add existing parts** with how many there are; choose the stage to put them at. Checks are not run. Parts already on a track are left alone. To place parts at different stages, use **Set stage** on each part.

## Moving a part

The stage is at the top of the part page. Anyone who can edit the part can move it. If something is missing, the row says how many things, and **Details** lists them.

- With no approvals, the part moves straight away.
- With approvals, the request goes to the approvers. They are notified, it appears in their My Work, and they decide on the part page.
- You are not asked to approve your own request, unless nobody else can.
- **Withdraw** takes a request back. The person who asked can do it, or an administrator.
- **Move back** returns to an earlier stage and needs a reason. Nothing is checked. Only an administrator can move a part back from a stage where releases are not allowed to one where they are. Going back also withdraws a waiting request, so it needs the person who asked, or an administrator.

> [!NOTE]
> Checks run when the move is requested and again when the last approval is given. If one has failed in between, the approval is kept. Put the problem right and press the move button again; nobody has to approve twice.

Recalling or obsoleting a revision does not move the part. Its stage stays, and **Details** lists what is not met.

## When a part is stuck

An administrator can use **Set stage** to put a part at any stage of any track, or take it off. No checks are run, a reason is required, and the move is recorded in the part’s history with their name.

## Changing a track later

Rename, reorder and add stages freely; parts stay where they are. A request already waiting keeps the approvers it was sent to. Checks are always the ones on the stage now, so a check you add also applies to a request that is waiting.

> [!WARNING]
> A stage that holds parts, or that a part is waiting to enter, cannot be removed. Nor can a track that holds parts. Switch a track off instead: new parts stop starting on it, and the parts already on it carry on.

## See also

- [Lifecycle, and why a revision stops being editable](../concepts/lifecycle-and-the-edit-gate.md)
- [Managing a release: effective dates, recalls and records](../product/managing-a-release.md)
- [Reviews and approval workflows](../changes/reviews-and-approval-workflows.md)
- [Custom attributes per part category](../admin/custom-attributes.md)
