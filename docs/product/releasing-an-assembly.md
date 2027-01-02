# Releasing an assembly

Why an assembly can only be released from the bottom up, how to see everything blocking a release at once, and how to release a whole structure in dependency order.

*In the app: `/parts/:id`*

---

Releasing a single part is one button: **Approve & release** on a revision that is In Review. Releasing an *assembly* is a different problem, because a revision cannot be released while any part on its BOM lacks a released revision. The structure has to go out from the bottom upwards.

That rule is not a sequencing preference. A released assembly is a statement that this exact set of parts, at these exact revisions, is what suppliers and production should build. An assembly released over children that are still in work would be a statement about parts that can still change underneath it, which is no statement at all.

Two screens on the part page deal with the consequences. **Check release readiness**  tells you everything standing in the way of releasing *this* revision. **Release with children** works out the order for the whole structure and runs it.

> [!NOTE]
> **Check release readiness** is offered while the revision is In Work as well as In Review, which is the point: find out what will block the release *before* submitting it, not after. **Release with children** appears only on an In Review revision that is not managed by an active change order. A **VIEWER** sees neither.

## Check release readiness

The release runs a chain of gates and each one refuses as soon as it fails, so the only way to learn what is wrong is to try, read one refusal, fix it and try again. On an assembly with forty children that is a morning. This screen lists them all at once.

The header is the answer: either `Revision B is ready to release`, or `Revision B cannot be released yet — 3 things in the way`. Below it, `Blocking` holds the things that will refuse the release, `Worth knowing`  holds the things that will not, and `About this check` carries the notes about what the check covered. **Re-check** runs it again after you have fixed something.

### Ready means it will actually succeed

This is the whole value of the screen and the one thing that can really break it. A readiness check that says ready and then refuses is worse than no check at all, because people stop reading it after the first time it lies.

So every blocker is computed from the **same source** as the gate it mirrors — the same signature manifest, the same change-order lookup, the same child-revision test — never from a second implementation that could drift. Each blocker carries the gate’s own sentence, so the screen and the refusal cannot describe one condition in two different ways. Nothing checks automatically that the two agree — they stay in step only because they read the same source.

> [!NOTE]
> Reading this report changes nothing about the revision, with one deliberate exception: the signature check voids any signature whose content has changed since it was given. That is what stops a stale signature satisfying a gate. A cheaper check that did not void would let this screen report “signatures complete” on a manifest the release is about to void and refuse.

### The six blockers

- `You cannot release this` — write access, which is two gates rather than one. A **VIEWER** (and a read-scoped API key, which acts as one) is refused before the part’s own grants are even consulted (`Viewers have read-only access, so you cannot release this revision`); then the part’s grants apply (`You do not have write access to this part, so you cannot release it`).
- `Wrong state` — release requires In Review: `Revision B is IN_WORK (release requires IN_REVIEW)`. From In Work the remedy is to submit it for review first.
- `The stage does not allow releases` — the part is in a [stage](../admin/part-stages.md), such as Retired, where revisions cannot be released. Move the part to another stage first.
- `Managed by a change order` — `Revision is managed by ECN-1004 (IN_REVIEW) — progress the change through the ECN`. A revision under a change order is released by releasing the change order, not around it.
- `Signatures outstanding` — `Signatures outstanding for: Engineering approval, Quality approval`, with each outstanding meaning listed as a tag. Each needs a valid signature from somebody who satisfies it.
- `Child parts are not released` — `Cannot release: 3 child parts without a released revision`, with the offending part numbers listed as links. This is the one that sends you to **Release with children**.

> [!WARNING]
> A child part you have no access to still blocks the release — it must, or whether a release succeeds would depend on who was looking. It is shown as `Restricted` with no link, counted in the notes, and somebody who can see it has to deal with it. The same is true of a change order you cannot see: it still governs the revision, and filtering it out of this report would promise a release that is about to be refused.

### Advisories never block

**blocker** — something that will refuse the release today. **advisory** — something worth knowing that will not. They are separate lists, drawn differently, and the distinction is load-bearing: inflate an advisory into a blocker and you teach people that blockers are negotiable, which is the one impression this screen cannot afford to give.

Four things are reported and none of them touch the answer:

- `Components the manufacturer has stopped standing behind` — a source marked NRND, end-of-life or obsolete.
- `Declared non-compliant` — a part here is declared NON\_COMPLIANT for at least one regulation.
- `No compliance declaration` — `2 parts here have no compliance declaration at all — nobody has said anything about them, which is not the same as compliant`. An assembly nobody has declared anything about is not compliant by default, and this wording is deliberate about saying so.
- `Approved waivers on this part` — `1 approved waiver on this part: WVR-10001. A waiver permits a departure from the released design — check it still describes what you are releasing.`

Whether an end-of-life component or an undeclared substance *should* stop a release is a decision this product does not make for anybody, and the notes say exactly that: `Advisories never block a release. Whether an end-of-life component or an undeclared substance should stop one is a decision this product does not make for you.`

> [!WARNING]
> The compliance and obsolescence signals here cover **this part and its direct children only**, and the notes say so. The assembly roll-up walks the whole structure and is the authoritative answer — one UNKNOWN contributor deep in the tree makes the whole assembly UNKNOWN, and this cheap signal will not find it. A cheap signal that states its scope is honest; the same signal presented as the whole answer is not.

## Release with children

**Release with children** builds a plan for the whole structure under this revision and releases it in one go. The modal is titled `Release BRK-114 and everything under it`, and the plan is the screen: a table of steps in the order they will run, indented by depth so the shape of the structure is visible in the order.

1. **Press Release with children**
   On an In Review revision, beside Approve & release.
2. **Read the plan**
   One row per part that needs releasing, deepest first, children before parents. Each row shows the revision it would release, its lifecycle, and either Ready or the reason it cannot run.
3. **Check the notes**
   They carry the restricted count, whether the walk was truncated, and the statement that nothing is submitted or signed on your behalf.
4. **Press Release N revisions**
   Disabled unless every step is clear. The count on the button is the number of revisions it is about to release.

Parts that already have a released revision are not steps; they are counted below the table instead (`4 parts in this structure already have a released revision and are not listed`). The root is always a step even when an older revision of it is released, because you asked to release *this* revision. If there is nothing at all to do, the modal says `Nothing to release`.

### The order is the feature, not a convenience

The steps are a topological order of the parts in the structure: deepest first, every child before its parent. A part reached by two routes keeps its deepest level, because the order has to satisfy every path through the structure.

A plan in the wrong order is not slower, it is one that cannot run — releasing a parent before its children is precisely what the release gate forbids. Hand-walking the tree and taking a refusal when the order is wrong is the thing this replaces.

### All or nothing

Every planned release happens in one transaction. If any step is blocked, nothing is released at all, and the notes say why: `2 of 7 steps cannot run. The cascade is all or nothing, so nothing is released until every step is clear — a half-released assembly is the state this exists to avoid.`

The plan is rebuilt inside the run rather than taken from what is on your screen — a plan from five minutes ago must not decide what gets released now — and the child rule is re-checked per step inside the transaction. A revision that moved since the plan was built stops the cascade instead of being released from a stale decision.

### It never submits and never signs

> [!WARNING]
> A cascade does not submit a revision for review and does not sign one on anybody’s behalf. A revision reaches In Review because somebody decided it was ready, and it is released because the people named in the signature manifest said so. Both are human acts with a name attached, and a tool that quietly performed either would be forging the one output of this product that must not be forgeable.

So a step that is not ready is reported and left alone:

- `Not in review` — `Revision B is IN_WORK. A cascade only releases revisions already in review — submitting one is a decision with somebody’s name on it, so it is left to a person.` A part with no revisions at all reports `This part has no revisions at all.`
- `Signatures outstanding` — `Signatures outstanding for: Quality approval.` Go and get them.
- `Stage does not allow releases` — the part is in a stage where revisions cannot be released.
- `No write access` — `You do not have write access to this part.`
- `Managed by a change order` — `Managed by ECN-1004 — progress the change through the ECN.`
- `Restricted` — see below.

The notes repeat it in the server’s own words, on every plan: `Nothing here is submitted for review or signed on your behalf. Both are decisions with a person’s name on them.`

### A restricted part makes the plan un-runnable

> [!WARNING]
> A part in the structure you have no access to appears as a step marked `Restricted`, and it makes the whole plan un-runnable rather than being quietly assumed fine. Assuming a part nobody here can read needs nothing would produce a plan that stops partway with a refusal nobody predicted. The step reads `This part is restricted. The release gate will still require it to have a released revision, so somebody with access has to deal with it.`

A restricted part is also not descended into, so the plan cannot be read as a complete account of the assembly, and a note says so. If the walk stopped early for depth, that is a note too: `The walk stopped early, so there may be parts below what is listed here.`

## A working order

For an assembly of any size, the sequence that wastes least time is: open **Check release readiness** while the revision is still In Work, clear the blockers it lists, submit for review, collect signatures, then open **Release with children** and look at the plan before pressing anything. The readiness check tells you about *this*  revision; the plan tells you about the structure. Between them there is nothing left to find out by trial and error.

Advisories are worth a read on the way past, even though they stop nothing. The [obsolescence report](https://saas.turboplm.com/obsolescence) and the [waiver register](https://saas.turboplm.com/waivers) are the full versions of two of them.

## See also

- [Lifecycle, and why a revision stops being editable](../concepts/lifecycle-and-the-edit-gate.md)
- [Electronic signatures and controlled release](../concepts/electronic-signatures.md)
- [Building the eBOM](../product/building-the-ebom.md)
- [Waivers](../manufacturing/waivers.md)
