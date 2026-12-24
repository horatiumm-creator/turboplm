# Requirements and the traceability matrix

Recording what the product has to do, linking each requirement to the parts and documents that satisfy it, and reading the coverage matrix.

*In the app: `/requirements`, `/requirements/:id`, `/parts/:id`*

---

A requirement is a statement of what the product has to do, kept where the parts are so the two can be joined up. [Requirements](https://saas.turboplm.com/requirements) is the list; the **Traceability matrix** tab beside it answers the question the list cannot: which of these has anything actually satisfying it?

## Creating a requirement

1. **Press New requirement**
   Top right of the requirements page. A VIEWER does not get the button.
2. **Write the title and the statement**
   Both are required. The title is a short label; the statement is the requirement itself, up to 4000 characters. The field is prompted with "The system shall…" for a reason.
3. **Set type and priority**
   Type is Functional, Performance, Safety, Regulatory or Interface. Priority runs Low, Medium, High, Critical.
4. **Pick a parent, if this one belongs under another**
   Optional. Search by REQ number or title. Requirements nest as deep as you need.
5. **Add rationale and acceptance criteria**
   Both optional but both worth writing. Rationale is why the requirement exists; acceptance criteria is how it will be verified.

Requirements are numbered automatically — REQ-10001 upwards. The list searches on number or title and filters by status and type.

### Parents and children

A requirement can have a parent and any number of children, which is how a top-level statement is decomposed into the specific ones that implement it. The child list is on the parent&rsquo;s page. A requirement cannot be its own parent, and it cannot be re-parented under one of its own descendants — that is refused with `Setting this parent would create a requirement cycle`.

## The edit gate

> [!WARNING]
> A requirement can only be edited while it is `Draft`. Once approved, the server refuses changes with `Requirement REQ-10004 is APPROVED and cannot be modified`, and the **Edit** button is gone. That is deliberate: a requirement people have designed against must not quietly change underneath them.

The two transitions are one-way and are on the requirement page:

- **Approve** — Draft becomes Approved. The confirmation says what you are giving up: approved requirements can no longer be edited.
- **Mark obsolete** — Approved becomes Obsolete. It is kept for traceability but should no longer be implemented.

There is no route from Obsolete back to Draft, and none from Draft straight to Obsolete. If a draft is wrong, edit it; if it should never have existed, delete it.

**Delete** only works on a Draft with no children. An approved or obsolete requirement is refused, and so is a parent — delete or re-parent its children first. Both refusals name the requirement and the reason.

## Linking a requirement to what satisfies it

The `Linked parts &amp; documents` card takes one target per link: a part, or a document. Search for it, then press **Link part** or **Link document**. **Remove** takes a link off again.

> [!NOTE]
> Links are not gated by status. You can add and remove them on a Draft, an Approved or an Obsolete requirement. Coverage is a fact about the design that carries on changing after the requirement text has been frozen, so locking the links with the text would be wrong.

The same part or document cannot be linked twice to one requirement. From the other direction, the **Requirements** tab on a part page lists every requirement that part satisfies, with type and status — useful before you change something.

## The traceability matrix

The **Traceability matrix** tab is the coverage view. Four tiles across the top:

- `Requirements` — how many there are in total.
- `Approved` — how many have been approved.
- `Covered by parts` — how many have at least one part link, in green.
- `Uncovered` — the rest, in red when it is above zero.

**Covered** — at least one linked part. A requirement with only document links counts as uncovered: a specification describes the thing, it is not the thing. The table below lists every requirement with the parts satisfying it, and uncovered rows are tinted and marked `Not covered`, so the gaps are what you see first rather than something you have to count.

The matrix covers every requirement — it is not narrowed by the filters on the list tab.

## ReqIF exchange

ReqIF is the OMG standard format for moving requirements between tools. **Export ReqIF** downloads every requirement you have access to as a ReqIF 1.2 file, with the parent/child structure expressed as nesting. The search and filters on screen do not narrow the export — it is always the whole set.

**Import ReqIF** reads one back. It is limited to **ADMIN** and **ENGINEER** accounts; a **VIEWER** can export but not import. Choose a `.reqif` or `.xml` file up to 25 MB and press **Import**. Requirements the file matches to existing ones are updated and the rest are created.

> [!WARNING]
> The result panel reports four numbers: Created, Updated, Skipped and `Attributes dropped`. The last one matters. Other requirements tools carry fields TurboPLM has nowhere to put, and those values are discarded rather than stored. The count is the only trace of that, and it is gone once you close the dialog — so read it, and keep the original file if you need those fields.

## See also

- [Working with parts](../product/working-with-parts.md)
- [Documents, versions and the vault](../product/documents-and-the-vault.md)
- [Projects and phase gates](../product/projects-and-phase-gates.md)
- [Building the eBOM](../product/building-the-ebom.md)
