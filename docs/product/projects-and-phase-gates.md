# Projects and phase gates

Running a development programme as a sequence of gates, each with deliverables that have to be complete before the gate can be passed.

*In the app: `/projects`, `/projects/:id`*

---

[Projects](https://saas.turboplm.com/projects) runs a development programme as a sequence of gates. Each gate carries the deliverables that have to exist before the programme is allowed through it, and TurboPLM will not let you pass a gate while a required one is outstanding — which is the whole point of a gate.

## Creating a project

1. **Press New project**
   Top right of the projects list. A VIEWER does not get the button.
2. **Choose a Code**
   You pick this one, not the system: 2 to 20 characters of letters, digits and hyphens, e.g. NPD-2026. It is stored upper case and must be unique; a duplicate is refused with "Project code NPD-2026 already exists".
3. **Name it and set an owner**
   Both required. The owner is chosen from the people with accounts on this deployment and defaults to you; it is who the programme belongs to.
4. **Add the dates**
   Start and Target are optional, and Target is what the list shows so a slipping programme is visible without opening it.

A new project comes with the five default gates: `Concept`, `Design`, `Validation`, `Pilot` and `Production`. Add your own with **Add gate** on the project page — a name, optional exit criteria (&ldquo;what must be true to pass this gate?&rdquo;) and an optional target date. Added gates go on the end.

The list shows each project with its status, its current gate, a progress bar of gates passed against gates total, the owner and the target date. The current gate is the first one not yet passed; when they all are, it reads `All gates passed`.

## Deliverables

A deliverable hangs off one gate and is the evidence that the work was done. Press **Add deliverable** on a gate card.

- `Deliverable` — what it is, in the words your reviewers use: &ldquo;Design review pack signed off&rdquo;, &ldquo;FMEA&rdquo;, &ldquo;DV report&rdquo;.
- `Required to pass the gate` — on by default. Turn it off for something you want tracked but are not prepared to be blocked by; those show an `optional` tag.
- `Owner` and `Due` — who and when. Both optional.
- A link to what the deliverable is evidenced by: a `Part`, a `Document`, a `Requirement` or a `Change`, each searched from its own box. The `Linked item` column shows one of them and goes straight there, so a gate review is not an exercise in finding the file.

Each deliverable moves through `Pending`, `In Progress`, `Complete` and `Waived`, changed in place from the status dropdown on the row. **Waived** — deliberately excused, not done — it counts as satisfied for the gate, and it is a decision someone made rather than an item that quietly disappeared.

> [!NOTE]
> Once a gate is passed its deliverables become read-only, and its **Add deliverable**  and **Pass gate** buttons go away. A passed gate is a record of what was signed off, so it stops being editable at the moment it becomes a record.

## Passing a gate

**Pass gate** is on each gate card. It records who passed it and when, and moves the next gate from `Not started` to `In Progress`.

> [!WARNING]
> There are exactly two reasons a gate will not pass, and both name the obstacle rather than just refusing:

- An earlier gate has not been passed — `Pass gate Design first`. Gates are a sequence, not a checklist; you cannot skip ahead.
- Required deliverables are neither complete nor waived — `Blocked by: FMEA, DV report`, naming each one.

You normally meet both of these before the request is sent: the **Pass gate** button is disabled while anything is blocking, with the reason in a tooltip — `Pass gate Design first` or `Complete or waive every required deliverable first` — and the gate&rsquo;s own header carries a red tag counting the outstanding required deliverables. A gate already passed cannot be passed again.

### Reading a gate at a glance

Each gate card has a coloured rail down its left side matching its state: `Not started`, `In Progress` in blue, `Passed` in green, `Blocked` in red. Under the header sit the exit criteria, the target date, and — once passed — when and by whom.

## Restricting a project to specific people

The project page carries an `Access` card. While it is tagged `Open`, everyone your role rules already allow can see the project. Press **Grant access** and add the first person or group and the card becomes `Restricted`: from that moment only the listed people and groups — and administrators — can see it at all. Remove every grant to open it again.

Only someone who can manage access on the project sees the **Grant access** button; an **ADMIN** always can.

## See also

- [Requirements and the traceability matrix](../product/requirements-and-traceability.md)
- [Documents, versions and the vault](../product/documents-and-the-vault.md)
- [Change orders: affected items, effectivity and release](../changes/change-orders.md)
- [Access groups and restricting individual items](../admin/access-groups-and-item-access.md)
