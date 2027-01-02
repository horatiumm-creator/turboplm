# TurboPLM

**Open source PLM for hardware teams.** The part master, the multi-level bill of
materials, revisions with a lifecycle the server actually enforces, and engineering
change control — for the BOMs and drawings currently living in a spreadsheet and a
shared drive.

### ▶ [Start free — one person, 100 parts, no card](https://saas.turboplm.com/register)

Open a private workspace and load a worked example into it in one click: a modular
conveyance system 38 parts deep, with a configurable bill of materials, a released
change order, and a shared bearing rail you can trace upwards through every assembly
that uses it.

![The bill of materials of a drone assembly in TurboPLM: find numbers, quantities, units,
effectivity and reference designators, with each child resolved to the revision in force
](media/screenshots/part-bom.png)

<sub>Captured from the seeded stack this repository ships — `docker compose up -d --build`
and you have the same thing. This is `DRN-1000` rev B, which is *In Work*: the tree reads
read-only because the capture signs in as the demo's read-only account, and the same screen
is editable in place for anyone who can change the revision.</sub>

**Three ways to run it**

| | |
|---|---|
| **Hosted, free** | [saas.turboplm.com](https://saas.turboplm.com) — one person, 100 parts, no card. No cap on team or parts is 10 USD per seat, per month. |
| **Self-hosted** | Clone this repository, `docker compose up`. Free, unlimited, your hardware, your database. See [Quick Start](#quick-start). |
| **Just looking** | Start free above and load the worked example — a real workspace with real structure in it, nothing to install. |

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)
[![Node 20](https://img.shields.io/badge/Node-20-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![React 18](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=white)](https://react.dev)
[![Postgres 16](https://img.shields.io/badge/Postgres-16-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org)
[![Docker](https://img.shields.io/badge/Docker-compose-2496ED?logo=docker&logoColor=white)](https://docs.docker.com/compose/)
[![Sponsor](https://img.shields.io/badge/GitHub%20Sponsors-FF009D?logo=githubsponsors&logoColor=fff)](https://github.com/sponsors/horatiumm-creator)

> **Pre-1.0.** It runs, and everything below works, but read the Deployment Notes
> before putting it anywhere that matters.

**If it holds up for you, star the repository.** It gets cloned a good deal more often than
it gets starred, and stars are most of how a project like this gets found by the next
hardware team looking for one.

### What is here, and what is only on the hosted service

Everything under **Features** below is in this repository and runs when you `docker compose
up` — including substance compliance, component obsolescence, waivers, the risk register,
supplier qualification, duplicate part detection, the release tools, BOM rework, spreadsheet
and KiCad/Altium BOM import, and the collaboration features. Nothing in that list is a teaser,
with one exception stated where it belongs: a markup comment can be pinned to a point or a box
on a drawing, but not yet to a location on a 3D model.

What is not here:

| Not here | Why |
|---|---|
| Accounts for several organisations, and billing | They exist because a hosted service needs them. A self-hosted installation is one organisation and has no bill. |
| Unit conversion in roll-ups | The hosted build converts a line's unit to the part's stock unit before adding it, and reports a blank rather than a total where it cannot. Not yet ported, so the consolidated BOM, the cost roll-up and the material-requirements sheet here add quantities as the lines state them. Nothing is wrong unless a line's unit differs from the part's stock unit — and when one does, the BOM now says so on the line (rule BW2), which is the warning this edition has instead of the conversion. |
| Project action items and schedule health | The `ActionItem` model and phase dependencies are in the schema, but nothing reads them: no endpoint, no screen. Project phases and deliverables work; the per-phase readiness roll-up on top of them does not. |
| Periodic review of controlled documents | Built on the hosted service first and not yet ported. It is an ordinary feature with no hosted dependency — nothing about it needs several organisations or a bill — so it will come across the way the compliance, obsolescence, waiver and risk screens did. |

If one of those is the reason you would adopt TurboPLM, say so on an issue — that is the
signal that moves it.

## Roadmap

There are two editions of this software and one person writing both. Features are generally
built on the hosted service first, where they can be watched in use, and then brought across
to this repository — which is why the table above reads as a list of ports rather than a list
of ideas. Everything in it is intended to land here; none of it has a date, because promising
one would be inventing it.

**What 1.0 means.** Not more features. It means the Deployment Notes stop being a warning:
documented upgrades between versions, a migration path that is tested rather than assumed, and
a release you can pin. The feature surface is already wider than the warning suggests — the
honest gap is operational, not functional.

**Working toward it, roughly in order:**

| | |
|---|---|
| **Tagged releases** | So a self-hoster can pin a version and know what changed. Today the only way to track this project is to watch `main`. |
| **Unit conversion in roll-ups** | Until it lands, the consolidated BOM, the cost roll-up and the material-requirements sheet add quantities as the lines state them, and flag any line whose unit differs from the part's stock unit. |
| **Periodic document review** | An ordinary feature with no hosted dependency; it will come across the way compliance, obsolescence, waivers and the risk register did. |
| **Project readiness roll-up** | The data model is already here; nothing reads it yet. |

**What is deliberately not planned.** Multi-organisation accounts and billing are not coming
to this repository. They exist because a hosted service needs them, and a self-hosted
installation is one organisation with no bill. Their absence is the design, not a gap.

Recent direction is visible in the commit history rather than in a plan: the last few months
brought the consolidated BOM, BOM pinning at release, release recall, phase-in by effective
date, part stages, part supersession, the compliance and obsolescence screens, waivers, the risk register
and supplier qualification. **If something here is the reason you would or would not adopt
TurboPLM, open an issue and say so** — with one maintainer and no sales team, that is genuinely
the input that reorders this list.

---
## Features

### Product structure
- **Parts & revisions** — part master with lettered revisions (A, B, … Z, AA) and a
  lifecycle state machine: *In Work → In Review → Released → Obsolete*, with reject.
  Released revisions are immutable, enforced server-side.
- **Part stages** — where the part itself is in its life, across all its revisions: from
  prototype through production to retired, or whatever steps your company uses. An
  administrator defines the stages, and what a part needs before it may enter each one:
  checks TurboPLM answers from its own records (a released revision, released BOM children,
  required attributes, a document, a compliance declaration, no open NCRs) and approvals by a
  role or by named people, in order. A stage can also forbid releases, which then refuses them
  on every release path. Every move is kept in the part's history. Entirely optional: with no
  stages defined, nothing behaves differently.

![A quadcopter's part page with its stage, Pilot build, in the header, and a side panel listing
the five stages, what is needed before In production, and who requested and approved the last
move](media/screenshots/part-stages.png)

- **Multi-level eBOM** — find numbers, quantities, units, reference designators, notes,
  rendered as an indented product-structure tree. Cycle prevention, where-used lookup,
  and children resolving to the latest released revision that is in force — or, once the
  parent is released, to the exact child revision it was released with, which does not move
  afterwards.
- **Consolidated BOM** — the same structure as one row per distinct part instead of an
  indented tree: the quantity the whole product takes, how many times the part appears, the
  shallowest level it appears at, and which assemblies it sits under. A build quantity
  multiplies the lot on the server, so the screen and the CSV export cannot disagree about
  what was rounded where. This is the question a buyer or a contract manufacturer actually
  asks, and the tree does not answer it. Two honest limits: quantities are summed as the
  lines state them, because there is no unit conversion in this edition — a line calling out
  millimetres against a part stocked in metres is added as a bare number — and the indented
  view's "as of" filter deliberately does not narrow the roll-up, which says so when one is
  set.
- **Release gate** — a revision cannot be released while any BOM child lacks a released
  revision; the error names the offending parts.
- **Revise** — creating the next revision deep-copies the BOM (including effectivity
  windows and alternates) and the process plan.
- **Effectivity & alternates** — date-effective BOM lines with an "as of" filter, and
  substitute parts per line.
- **Baselines** — freeze a revision's resolved structure as a named snapshot, and diff any
  two baselines against each other. A baseline captures BOM lines — not documents,
  attributes or process plans — so it is a structure snapshot, not a release package.
- **BOM compare** — align any two revisions (same part or different products) into one
  tree: Added / Removed / Changed / Unchanged per node, with the changed fields listed.
- **Cost roll-up** — unit costs rolled through the multi-level BOM, flagging parts with
  unknown cost. Straight unit-cost arithmetic: no currency conversion, no labour/overhead
  split, no quantity price breaks.
- **Variants** — option groups and values per part, BOM lines conditional on selected
  options, and a configurator that resolves a selection to a concrete structure. Lines are
  included by option value; there are no compatibility rules and no per-option pricing.
- **Custom attributes** — admin-defined typed attributes (text/number/date/boolean/list)
  scoped to a part category and validated server-side. This is how parts are classified
  beyond the built-in categories; values are entered on the part, and custom attributes
  are not targets of the catalog importer.
- **Supplier qualification** — whether a supplier is approved to supply, against what
  evidence, and until when: a scope, a status, the approving person and an optional evidence
  document. Expiry is a date and not a status — EXPIRED is never stored, because a
  qualification does not become something else at midnight by itself. The stored status is
  what somebody decided, and expiry is computed against the clock on every read, so nothing
  here runs on a schedule. A register view across all suppliers sits beside the per-supplier
  one on the Suppliers page.
- **Risk register (FMEA)** — failure modes scored on severity, occurrence and detection,
  with mitigations that carry a residual re-score. The three numbers are stored separately and
  the RPN is never stored: it is multiplied on read and every response carries all four,
  because 10x2x2 and 2x10x2 are both 40 and one of them kills somebody. A mitigation may lower
  occurrence or detection but **never severity** — severity is a property of the effect, and no
  amount of inspection makes a consequence less bad; that refusal is enforced from both sides,
  since raising a risk's severity above a recorded residual reaches the same forbidden state
  from the other direction. A blank residual is reported as "not re-scored" and never inferred
  to mean unchanged. Ordering happens in SQL before paging, so page 1 really is the most severe
  rows.
- **Duplicate candidates** — a shortlist of parts that are probably the same thing, from
  four signals: the same manufacturer part number at the same manufacturer, the same MPN at
  a different one, the same name after normalisation, and the same category with every
  shared attribute value equal. Names match exactly after normalisation and not one
  character further: there is no fuzzy matching, so two merely similar names are not a
  candidate. The score is the strongest single signal and never a sum, so two weak signals
  never out-rank a genuine same-MPN duplicate. It proposes and never merges — there is no
  merge action anywhere in the product. A part you may not read is counted and stripped
  rather than dropped, so access never changes the answer "there are duplicates", and a cap
  that bites is counted and stated rather than silently truncating.
- **Substance compliance** — per-part declarations against RoHS, REACH SVHC, PFAS,
  Prop 65, conflict minerals and TSCA, the substances declared present (ppm, exemption
  code) and an assembly roll-up. The roll-up's one rule: an assembly is compliant only if
  every contributor is compliant or exempt, so a single UNKNOWN makes the whole thing
  UNKNOWN — not compliant, and not nearly. A declaration covers its own internals except
  at the root, where it is the claim being tested rather than evidence for it. Expired
  declarations are reported, never silently reclassified. The shipped substance list has
  RoHS Annex II complete and the REACH SVHC entries labelled as a starting point, because
  the candidate list is revised twice a year and shipping a snapshot as if it were complete
  would make an incomplete declaration look complete.
- **Editing the BOM in place** — find number, quantity, unit and reference designators are
  click-to-edit in the tree itself. Enter or blur commits, Escape abandons, an unchanged
  value sends nothing, and a failed save keeps the editor open with what you typed — a
  colliding find number is something to correct, not to retype from memory. Saves are one
  PATCH per line, serialised, because two find-number edits in flight would both pass the
  uniqueness check and the loser would trip the database index. Each row also carries Edit,
  Remove and **add a component under this assembly** — the last edits that sub-assembly's own
  BOM without leaving the page, and warns that the change applies everywhere the assembly is
  used. A component that does not exist yet can be created from the line form itself. A row
  whose owning revision is not In Work shows which revision to revise instead of refusing
  silently.
- **Two warnings on a BOM line** — a designator list that disagrees with the line's quantity,
  and a line called out in a unit the part is not stocked in. Both are advisory, a tooltip on
  the row and a non-blocking note in the form, because both have legitimate forms: a partly
  populated board carries fewer designators than places, and a part stocked in metres is
  genuinely used in millimetres. Ranges are expanded (`R1-R4` is four, `J1-A` is one), and
  nothing is said about a blank list or a fractional quantity, because a warning that fires on
  correct input is one nobody reads. Shown on the row as well as in the form, since the reader
  who most needs it is looking at a released BOM they cannot open for editing.
- **Renumber in tens** — restate a level's find numbers as 10, 20, 30 in one transaction.
  It reads the whole revision rather than the rows on screen, because an "as of" filter
  hides lines that still hold find numbers, and renumbering a visible subset onto them
  collides with a line the reader cannot see.
- **Bulk BOM editing** — many add / update / remove operations as one transaction,
  validated against the BOM they would produce rather than the one in the database, so a
  removal and an add can share a find number and two lines can swap theirs directly.
- **Replace across BOMs** — swap a part for another everywhere it is used, previewed
  first. Most usages normally cannot be changed, because a BOM is editable only while its
  revision is In Work; those are listed with a reason each rather than silently skipped.
- **Release readiness** — every gate that will refuse a release, answered at once instead
  of one 409 at a time: access, lifecycle, ECN management, outstanding signatures and
  unreleased children. Obsolete components and compliance gaps are reported beside it as
  advisories and deliberately do not block.
- **Release in dependency order** — release an assembly and everything under it bottom-up
  in one transaction, all or nothing. It never submits a revision for review and never
  signs one: both are decisions with a person's name on them.
- **Who released it** — a released revision records the person who pressed release, not only
  the moment, and all three release paths write it: the direct transition, releasing a change
  order, and the dependency-order cascade. It is not the author and not the approver — those
  are kept separately and are allowed to disagree, because a revision signed off by one person
  and released by another is normal. Revisions released before the field existed read as blank
  rather than being backfilled from the audit log with a guess.
- **Release with an effective date (phase-in)** — release a revision now and have it take
  effect later, so the shop floor keeps building the previous revision until the cut-in date
  arrives. A released revision that is not in force yet is not what a BOM resolves to — unless
  there is nothing effective behind it, in which case it is shown anyway rather than letting
  the part read as having no revision at all. The date can be moved or cleared afterwards while
  the revision is released, because a plan slips; a date in the past is accepted and simply
  means "in force now". BOM lines already frozen at release keep what they were frozen to.

![A motor mount at revision B, Released, with an orange tag reading "Released, in force from
2027-01-30" beside the lifecycle, and a row of the overview table spelling out that until that
date the previous revision is the one to build](media/screenshots/part-release-header.png)

*A revision released and waiting. The tag is deliberately louder than the date beside it:
"Released" and "what the floor builds today" are two different facts here, and a reader who
takes away only one of them should take away the second.*
- **Recall a release** — put a mistaken release back to In Work, with a reason that is
  required. This is for the release that should not have happened, not for a part whose life
  really ended: that is still Obsolete. Five things refuse a recall, and they are reported
  together rather than one 409 at a time — a released or obsolete assembly frozen to the
  revision, a serial or lot built to it, a baseline capturing it, an approved or released
  change order that produced it, and a newer released revision of the same part. A recall
  clears the release date, the releaser, the effective date and the revision's own BOM
  freeze, so the draft follows its children again. The reason lives in the audit trail and
  nowhere else, and that trail records what was written rather than what it replaced.
- **Release record** — what a revision *was* at the moment it was released: part and
  revision, when, who, the effective date, the BOM as it was frozen, the signatures with their
  meanings and methods, and the linked documents — as a screen and as CSV. It reads the frozen
  child revisions and never re-resolves them, so revising a child next year cannot change what
  the record says was released. Lines released before anything was frozen say so and are
  counted, because an empty table otherwise reads as "nothing was in it" when it may mean
  "nothing was recorded". Refused for a revision that is not released, including after a
  recall.

![The release record for DRN-1000 rev A: released date, released by, authored by, change order,
effective date, the as-released bill of materials naming each child's revision as released, and
sections for signatures and linked documents](media/screenshots/release-record.png)

*The record of the demo drone's first release, as it prints. "Revision as released" is read
from the frozen pins, not worked out again — the sentence above the table says so on the page,
because a column of revision letters is exactly the kind of thing a reader assumes is live.*
- **Supersession** — a retired part can point at the part that replaces it, with a note, so
  "do not use this" also answers "buy this instead". It is a property of the part rather than
  of a revision, can be set while retiring the part or corrected afterwards, and chains
  (A → B → C) are kept rather than rewritten to the newest end. Cycles are refused, including
  one already sitting in the data. Following a chain to its end is the reader's job — nothing
  walks it for you, and a replacement you have no access to keeps its row and loses its name.

![A retired GPS module with a warning banner at the top of the page reading "This part number
is superseded. Use ELE-3006 — GPS Module M10 instead", followed by the note explaining the
end-of-life](media/screenshots/part-superseded.png)

*At the top of the part, not in a tab. Somebody who opens an old part number has usually
arrived from a drawing or an order line, and the one thing they need is on screen before they
have decided which tab to click.*
- **Materials** — a material master (class, form, density, unit cost) attached to parts
  with a net quantity and a scrap factor, so a modelled volume becomes a purchasable mass.
- **Material requirements** — gross demand rolled up across a revision's BOM
  (*net × (1 + scrap)*, accumulated per material) with estimated cost, a list of parts
  that declare no material at all, and CSV export. This is a demand calculation, not MRP:
  nothing nets against on-hand stock, and nothing plans supply or lead times.

![The consolidated view of the same drone: one row per distinct part, with quantity per
assembly, total quantity, how many times it occurs, the lowest level it appears at, and the
assemblies it is used under](media/screenshots/bom-consolidated.png)

<sub>The consolidated BOM — the same product as the tree at the top of this page. `PUR-4001`
is one row here and three places in the structure, which is the question the indented view
cannot answer.</sub>

### Manufacturing
- **Process plans (mBOM)** — per-revision routings: sequenced operations with work
  centers and setup/run times, each consuming materials.
- **mBOM from the eBOM** — seed a process plan's consumption straight from the engineering
  BOM, then reconcile the two: every part is reported as matched, quantity-mismatched,
  designed but never consumed, consumed but never designed, or consumable-only. The last is
  deliberately not a defect — a consumable the plan uses and the eBOM was never meant to
  carry is reported so the reader can see it was considered, not so they can fix it. Defects
  are listed first, because what needs fixing is the point of the view.

- **Waivers** — bounded permission, granted in advance by somebody other than the
  requester, to ship something that does not match its released design. Bounded is enforced:
  a waiver needs a quantity, a date or both. The remaining allowance is computed from the
  recorded usages and never stored, so deleting one recorded in error gives it back, and
  expiry takes effect on read rather than waiting for a job. Not the same thing as a
  deviation report, which is an after-the-fact observation carrying no approval.

### Traceability & service
- **Build units** — record what was physically made as serial numbers or lots
  (`SN-…` / `LOT-…`), each tied to a released revision and moved through a build status;
  a shipped or scrapped unit is locked. You cannot build to an unreleased revision.
- **As-built records** — log which child serials and lots were consumed into each unit. A
  serial can be consumed by exactly one parent, a lot cannot be over-drawn, and structural
  cycles are refused under a database advisory lock, so two people recording builds at the
  same moment cannot both slip past the check.
- **Genealogy** — walk backwards from a unit through everything inside it, level by level
  (capped at 15 levels, and flagged when the walk is truncated).
- **Where-consumed** — walk forwards from a suspect lot to every unit that contains it,
  with the *shipped* units listed separately, which is the answer a recall actually needs.
- **As-built deviations** — compare a unit against the BOM it was supposed to be built to:
  match, quantity mismatch, missing, unplanned, or substituted — and an approved BOM
  alternate is reported as a substitution rather than as a defect.
- **Service records** — log repairs, upgrades, inspections, warranty claims and
  decommissions against a shipped unit, and drive each record through to completion.
  Record-keeping, not field service: no maintenance scheduling, dispatch, labour costing
  or spares inventory.
- **Part swaps & as-maintained** — record the unit removed and the unit fitted in its
  place; committing a swap rewrites the as-built graph under the same lock, so genealogy
  and service history can never disagree. A unit's as-maintained view then shows what is
  installed today next to what originally shipped.

### Change management
- **ECR intake** — engineering change requests raised against a part, then triaged:
  reject with a resolution, or accept to auto-create a linked draft ECN.
- **ECN** — change notices with their own lifecycle (*Draft → In Review → Approved →
  Released*, plus reject and cancel), priority, reason, and **effectivity date**.
  Affected items carry *from → to* revisions, change descriptions and **stock
  dispositions** (use as is / rework / scrap / return to vendor).
- **Guard rails** — a part can be on only one active ECN; revisions managed by an ECN
  cannot be transitioned directly; releasing the ECN releases every one of its revisions
  **atomically**, with the BOM release gate aware that siblings release together.
- **Reviewers & workflow engine** — either flat reviewer sign-off, or an admin-defined
  approval template: ordered steps, each any-one or all-must-approve, assignees by user
  or role. Tasks activate step by step, the final step approves the ECN, any rejection
  returns it to Draft.
- **Change impact** — per-ECN where-used rollup showing which assemblies a change ripples
  into.
- **Change brief** — the fuller answer to "what does this change reach?", on every change
  order and computed rather than written: the finished products the affected parts roll up
  into, the already-released assemblies committed to the exact revision in play, what has
  been built and what of it has shipped, the requirements the parts trace to, and any open
  nonconformance against them. It walks item-level access the way every other read does — a
  product the reader may not open is counted and redacted rather than dropped, because a
  brief that quietly shortened itself would be worse than one that says "and three you
  cannot see". It needs no AI key: the model below is handed these figures and asked to put
  them in a sentence, and with no key the figures are still all there.
- **AI assistance (optional)** — three things a model can do over this instance's own data:
  explain in prose what a change reaches, turn a one-sentence description into a draft change
  order you then edit, and propose reviewers from who has recorded work on the affected parts.
  The model is handed figures the server has already retrieved and asked to explain them; it is
  never asked for a part number, a quantity or a cost. Part numbers it names are checked
  against real rows and dropped if they do not exist, suggested people are resolved back to
  real users, and every answer is labelled advisory and rendered next to the data it was
  written from. **Off unless a key is configured:** with no key there are no AI controls
  anywhere in the UI, and nothing else in the product depends on them.
- **Bring your own AI key** — each person can add their own Anthropic or OpenAI key in their
  profile, so the calls are billed to their own account. It is encrypted at rest, never
  returned by any endpoint, and once saved only its last four characters are ever displayed;
  an administrator can revoke someone's key but cannot read it. A deployment-wide
  `ANTHROPIC_API_KEY` is an optional fallback for everyone who has not set one — see
  [Environment Variables](#environment-variables).
- **Printable ECN notice** — a formal change document at `/ecns/:id/report` with items,
  dispositions, sign-offs and impact, ready to print to PDF.
- **Quality (NCR/CAPA)** — nonconformances with severity, quantity, a link to the exact
  build unit affected (or free-text lot/serial) and a disposition
  (*Open → Contained → Closed*; closing requires a disposition), one-click
  escalation into a draft ECN, and CAPAs with root-cause / corrective / preventive
  records whose Verify and Close steps are gated on evidence and on linked NCRs.

### Documents & CAD
- **Versioned documents** — `DOC-10001` records with file storage, categories, download,
  and links to parts, revisions and ECNs. Files up to 50 MB each are kept on the server's
  own filesystem — there is no object store, no CDN and no virus scanning.
- **Vault check-out / check-in** — take a lock before you edit, so two engineers cannot
  silently overwrite each other's work. A second simultaneous check-out is refused, and
  check-in creates the new version and releases the lock in one transaction. Locks expire
  after seven days (after which anyone may take them), and an admin can break a lock with
  a recorded reason. This is a web vault: you download the file and upload its
  replacement — there is no desktop client, CAD add-in or workspace sync.
- **Design review markup** — pin a comment to a point or a box on a drawing image, thread
  the discussion under it, resolve it, or escalate it straight into a change request. PDFs
  take version-level notes rather than positional pins. A pin on a **3D** location is the one
  thing here that is not finished: the kind exists and the API accepts it, so the seeded
  examples render and the thread lists them, but the viewer does not yet hand the panel a
  picked point, and the panel says so where you would place one rather than pretending. Markups stay anchored to the version they were raised on and
  deliberately do not carry forward to the next upload.
- **CAD viewer** — in-browser 3D preview: **STEP / IGES / BREP** via OpenCascade
  WebAssembly, plus STL, glTF/GLB, OBJ and 3MF via three.js (orbit, zoom, pan, fit,
  wireframe). PDFs and images preview inline.
- **CAD conversion service** — a separate container runs the OpenCascade kernel
  out-of-process and tessellates uploaded STEP/IGES/BREP into a glTF derivative with
  triangle count and bounding box, so heavy assemblies open instantly.
- **cBOM from CAD** — the same kernel returns the assembly structure, stored as a CAD BOM
  on the document version. Diff it between two CAD versions, reconcile it against the
  engineering BOM (added, removed, quantity changed), or import it — dry run first — to
  build the eBOM, creating missing parts and walking sub-assemblies recursively.
  Components are matched to the part catalog by name, so anything the kernel could not
  name stays unmatched.

> **Important:** kernel work — derivative conversion and assembly-structure extraction —
> happens on neutral formats only: STEP, IGES and BREP (mesh formats such as STL and glTF
> render directly). Native CATIA (`.CATPart`), SolidWorks (`.sldprt`) and NX (`.prt`)
> files are proprietary formats that require vendor SDKs to decode; TurboPLM stores them
> as documents but cannot read inside them, and there is no plug-in that pushes data out
> of a CAD seat. Export a neutral file and upload it — the same approach commercial PLM
> systems take under the hood. Extraction is best-effort: if the conversion container is
> down or the model is too slow to tessellate, the upload still succeeds and the version
> is marked failed.

- **Spreadsheet BOM import** — CSV or tab-separated, dry run first. Two shapes are read
  without being asked about: an indented BOM with a level column, and a flat parent/child
  list. The preview names every problem by line — unknown part, missing quantity, a cycle,
  a line that contradicts an earlier one — and nothing is written until you approve it.
  Missing parts can be created as part of the import, or the import can refuse them.
- **KiCad and Altium BOM import** — name the tool that wrote the file and a schematic
  export is read as the flat list of components it is, with every row a child of the
  assembly being imported into. Both tools' default column spellings are recognised,
  including the one each uses for the component value (`Value` in KiCad, `Comment` in
  Altium). A part that appears on several rows is merged rather than dropped, and the merged
  quantity is counted off the designators the rows name between them, so neither a repeated
  row nor two overlapping groups can order parts the board does not take. Quantity comes from
  the designators when the export has no quantity column, and designator ranges such as
  `C13-C15` count as the three parts they name. Rows marked do
  not place, or not fitted, are left out and counted. The schematic has to carry the part
  number in a field — see
  [the documentation](docs/product/kicad-and-altium-boms.md) for how to add one.

![The import dialog reading a KiCad export: tags saying "One level, under this assembly",
"3 not fitted, left out" and "8 rows read"; the column map pairing Part Number, Qty, Refs and
Value; KiCad selected as the tool that wrote the file; and five preview rows, each marked new,
carrying the designator ranges D1-D4 and R1-R8 beside quantities of 4 and
8](media/screenshots/bom-import-kicad.png)

*A KiCad export, previewed before anything is written. The two mounting holes and the test
point are in the file and not in the count: they are marked do-not-place, and a BOM line has
nowhere to record that a position exists but is never stuffed. Nothing is imported until this
screen is approved.*

### Sourcing & suppliers
- **AML / sourcing** — manufacturers and manufacturer part numbers per part with
  preferred / approved / alternate / obsolete status. A static approved-source list: no
  live availability, pricing, lead time or end-of-life alerting.
- **Supplier RFQ** — suppliers, RFQ lines per part, quotes with lead time and MOQ,
  automatic lowest-price flagging and extended pricing, and award tracking that closes
  the RFQ once every line is awarded. An award is a record, not a purchase order.
- **Supplier portal** — invited suppliers sign in under `/portal` with accounts that are a
  wholly separate identity from internal users, and see only the RFQs they were invited
  to, where they submit and withdraw quotes. They cannot see competitors, competitors'
  prices, your target price, parts, BOMs, documents or changes; an RFQ they were not
  invited to answers "not found" rather than "forbidden", so its existence is not leaked.
- **Vendor catalog import** — upload a distributor or manufacturer catalog as **CSV, TSV
  or BMEcat XML**, map its columns onto part fields, validate row by row and fix bad rows
  in place, then commit the good ones. Five vendor presets ship seeded and admins can save
  reusable mappings. Excel workbooks are rejected. File-based import only: there is no
  distributor API, pricing feed or scheduled sync.
- **ERP exchange** — item master and BOM export as CSV or JSON, and bulk part / BOM-line
  import from CSV with a dry-run validation mode. This is file exchange rather than a live
  ERP connector — no middleware, no scheduled sync, no vendor adapter.

- **Component obsolescence** — manufacturer notices (PCN, EOL, NRND, discontinuation)
  recorded as received, with the MPNs they name. Attaching one carries its facts onto the
  AML row and only ever forwards, so a late NRND bulletin cannot un-announce an
  end-of-life, and the earliest last-time-buy date binds. The manufacturer's lifecycle and
  your own sourcing decision are kept as separate fields and never merged. The risk report
  states what is known and deliberately computes **no recommended buy quantity**: that
  depends on demand nobody has committed to, so the inputs are listed and the arithmetic is
  left to a person.

### Requirements & projects
- **Requirements traceability** — `REQ-10001` items with typed statements, priority,
  lifecycle and parent/child decomposition, linked to satisfying parts and verifying
  documents, plus a traceability matrix with coverage totals.
- **ReqIF exchange** — requirements import and export as ReqIF, the format DOORS, Polarion
  and the other requirements tools already speak, so a team that keeps its requirements
  somewhere else can bring them in and send them back rather than retyping them. A round
  trip keeps the identifiers, the hierarchy and the typed attributes; what it does not carry
  is anything the other tool models and this one does not.
- **Phase-gate projects** — projects with an ordered gate set (Concept → Design →
  Validation → Pilot → Production by default) and deliverables optionally bound to
  parts, documents, requirements or ECNs. A gate refuses to pass while an earlier gate is
  open or a required deliverable is outstanding.

- **Comments, @mentions and follows** — threads one level deep on parts, changes, projects
  and requirements; mentions resolved at write time and stored, so renaming somebody later
  does not rewrite history; follow/unfollow with auto-follow on posting. A follower who
  loses access stops being notified and can still unfollow. Viewers may comment and may
  follow — the people most likely to have the comment worth reading are often the ones held
  read-only, and somebody who cannot edit a part has no other way of keeping up with it. The
  Follow button sits beside the title on all five subjects; posting follows the thing you
  posted on whether or not you pressed it. Notifications are in-app by default, and
  configuring SMTP (below) sends every type by email, @mentions included — the mail
  dispatcher reads the notification table and does not filter by type.
- **Per-item activity timeline** — revisions, changes, comments, gate passes and audit rows
  drawn into one feed per item, paged, with audit detail withheld from everybody but an
  administrator. An incomplete answer says so rather than reading as "nothing happened".

### Access control & signatures
- **RBAC** — Viewer (read-only), Engineer (edit), Admin (users, attributes, workflows,
  integrations), enforced app-wide on the server and reflected in the UI. Three global
  roles, no custom ones.
- **Item-level access** — grant an individual part, document, ECN, project or build unit
  to named users or to access groups, with read or read-write permission. Enforcement sits
  in one library used by every router: an item you may not read answers "not found" rather
  than "forbidden", so its existence is not disclosed, and a restricted child inside a BOM
  you *can* see is redacted to a **Restricted** placeholder instead of being dropped —
  quantities and find numbers survive, so the structure in front of you is never quietly
  falsified. Grants are opt-in per item; an item with no grants is governed by role alone,
  and admins always pass.
- **Electronic signatures** — Part 11-style signing: an admin defines who must sign — a
  named person or a role — before an ECN can be approved or a part revision released. A
  document can be signed as well, on the same panel and with the same re-authentication, with
  one difference worth knowing before you rely on it: a document signature is *recorded* but
  gates nothing, because a document has no transition to refuse.
  Signing re-authenticates the signer — password re-entry, or, for an account that has no
  password because it only ever signs in with Google, retyping its own address — and the
  method used is recorded on the signature, so the strength of each one stays auditable.
  (That second path is a weak factor: anyone already at the keyboard can satisfy it. Treat
  password accounts as the ones that carry real signing weight until this is hardened.)
  Signing stamps the printed name and role at the moment of signing, and binds the
  signature to a hash of exactly what was signed, so editing the signed content voids the
  signature and re-blocks the release. Signatures are
  append-only and cannot be edited or deleted. Requirements are opt-in: configure none and
  nothing is gated. These are Part 11-*informed* mechanics, not a validated or certified
  installation.
- **Audit trail** — successful mutations through the internal API logged with actor, path
  and sanitized payload, on a filterable Activity page. Three caveats worth knowing: an
  administrator sees the whole trail and everyone else sees only their own rows, because an
  entry records the request that made the change and a workspace-wide feed would describe
  items whose access is restricted (CONTRACTS X5a); the supplier-portal and auth routers
  mount ahead of the audit middleware, so supplier quote writes are not captured; and the
  audit row is written after the response, best-effort, so a failed insert loses the entry
  rather than failing the request.

### Platform
- **Auth** — app-managed registration and login (bcrypt + JWT in an httpOnly cookie), plus
  optional Google sign-in that appears automatically once configured: the callback
  compares a CSRF `state` cookie in constant time and refuses accounts whose Google
  address is unverified. Google is the only federated provider.
- **Notifications** — in-app bell with unread badge, plus optional email delivery over
  any SMTP relay (Microsoft 365 documented). Email uses the notification table as an
  outbox, so mail can never delay or roll back a PLM operation.
- **My Work inbox** — approval tasks waiting on you, your in-work revisions, your open
  change requests and active ECNs, in one queue.
- **Global search** — header omnibox across parts, documents, ECNs, ECRs, requirements
  and manufacturers. It matches record metadata — numbers, titles, statuses — not the
  contents of uploaded files.
- **Help centre** — 42 articles, searchable, served from the app itself with no network
  call. The header's `?` reads the route you are on and offers the article for that screen,
  which is why the registers explain the mechanism once in an article rather than in a
  paragraph above every table. Five of the hosted service's articles are absent here
  because the features they describe are — the four in the table above, plus project action
  items and schedule health.
- **Integration** — API keys with read/write scopes, and HMAC-signed webhooks with a fixed
  event list, a test-fire button and delivery history. Admin-only.
- **Analytics** — a fixed KPI dashboard for change cycle time, BOM health, requirement
  coverage, top cost drivers and throughput (parts created against parts released, by month),
  filtered by the same item-level access rules as the rest of the app. Not a report builder.
- **Exports** — what leaves the system as a file, in full: the multi-level BOM and the
  consolidated BOM to CSV from any revision, material requirements to CSV, the release record
  to CSV, requirements as ReqIF, the ERP-shaped item/BOM extracts above, and a revision's
  product structure as **STEP (AP242)** — the assembly tree, quantities and part
  identification, which is what a supplier's own CAD system reads. The STEP file carries
  structure and identification only; there is no geometry in it, and the button says so.

---

## Quick Start

You need **Docker Desktop** (or Docker Engine + Compose v2). Nothing else — Node,
Postgres and the CAD toolchain all live in containers.

```bash
git clone https://github.com/horatiumm-creator/turboplm.git
cd turboplm
cp .env.example .env          # sensible local defaults; edit only if you want email/OAuth
docker network create edge    # once per host; see below
docker compose up -d --build
```

That third line is not optional and is easy to miss. `docker-compose.yml` attaches the web
and landing containers to a network named `edge`, declared **external**, so that a reverse
proxy already running on the host can reach them without this stack owning the TLS. Compose
refuses to start *anything* when an external network is absent — the error is `network edge
declared as external, but could not be found`, and it names the network rather than the
missing command. Creating it is harmless if you have no proxy: it is then an empty network
with two containers on it.

Open **http://localhost:3010** and sign in with one of the seeded development accounts:

| Email | Password | Role |
|---|---|---|
| `demo@turboplm.local` | `demo1234` | Engineer — full read/write |
| `admin@turboplm.local` | `admin1234` | Admin — plus users, attributes, workflows, integrations |
| `viewer@turboplm.local` | `viewer1234` | Viewer — read-only (all edit controls hidden) |

> **Important:** those are **local development credentials only**, published here on
> purpose. Never expose an instance that has them. For anything reachable from the
> internet, start it with `SEED_DEMO_DATA=false` and `ALLOW_REGISTRATION=false`, then
> create your first administrator explicitly:
>
> ```bash
> docker compose exec api npm run create-admin -- you@example.com 'a-long-strong-password' 'Your Name'
> ```

The database seeds itself on first start with a demo product: a **TurboDrone X1**
quadcopter (28 parts, four BOM levels, released and in-work revisions, two process
plans) plus a **TurboDrone X1 Pro** variant that shares subassemblies — so BOM compare,
where-used and change management have real data to work on immediately. The release
features have data too: the assemblies record who released them, the top assembly's lines
are frozen to the child revisions it went out with, one motor mount is released with a
cut-in date six weeks out, and a retired GPS module points at the part that replaced it.

> **Tip:** Register your own account from the login page if you'd rather start clean.
> New self-registered users get the **Viewer** (read-only) role by default — change that
> with `REGISTRATION_ROLE=ENGINEER`, or set `ALLOW_REGISTRATION=false` to turn
> self-registration off entirely.

To stop, and to wipe everything including the database and uploaded files:

```bash
docker compose down          # stop
docker compose down -v       # stop and delete all data
```

---



## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│  Browser                                                     │
│  React 18 · TypeScript · Ant Design 5 · three.js            │
└───────────────────────────┬─────────────────────────────────┘
                            │ :3010
┌───────────────────────────▼─────────────────────────────────┐
│  web — nginx (serves the Vite build, proxies /api)          │
└───────────────────────────┬─────────────────────────────────┘
                            │ :4000 (host :8010)
┌───────────────────────────▼─────────────────────────────────┐
│  api — Node 20 · Express 4 · Prisma 5                       │
│  auth · RBAC · audit · notifications · webhooks · ERP        │
└──────────┬────────────────────────────────┬─────────────────┘
           │ :5432 (host :5442)             │ :4100
┌──────────▼──────────────┐      ┌──────────▼──────────────────┐
│  db — Postgres 16       │      │  cad — OpenCascade (WASM)   │
│  volume: turboplm-pgdata│      │  STEP/IGES/BREP → glTF      │
└─────────────────────────┘      └─────────────────────────────┘
                                  shared volume: turboplm-uploads

     landing — nginx (the marketing site at landing/; built by the same
     `docker compose up`, and not needed to run the application)

     web and landing also join the external `edge` network, so a reverse
     proxy on the host can terminate TLS in front of them. See Quick Start.
```

`CONTRACTS.md` is the pinned specification — every API endpoint, DTO shape and business
rule (edit gates, release gates, cycle prevention, ECN rules E1–E13, workflow rules
W1–W8, and the rest). Both sides of the app were built against it; keep it updated when
you change an endpoint.

---

## Local Development (without Docker)

You need **Node 20+** and a **Postgres 16** instance.

**Backend**

```bash
cd backend
npm install
# Port 5442 is the Postgres this repo's own stack publishes, so this works against
# `docker compose up -d db`. The password is whatever POSTGRES_PASSWORD says in your
# .env — compose makes it mandatory and .env.example ships `change-me-in-production`,
# so there is no `turboplm:turboplm` account anywhere unless you created one.
export DATABASE_URL="postgresql://turboplm:$POSTGRES_PASSWORD@localhost:5442/turboplm"
npx prisma generate
npx prisma db push        # create/update the schema
npx tsc                   # compile to dist/
node dist/seed.js         # seed demo data (idempotent)
node dist/index.js        # API on :4000
```

**Frontend**

```bash
cd frontend
npm install
npm run dev               # Vite dev server on :3010, proxies /api to :8010
```

**CAD service** (only needed for STEP/IGES/BREP conversion)

```bash
cd cad
npm install
UPLOAD_DIR=../backend/uploads npm start   # :4100
```

**Type-checking** — both packages are strict TypeScript. Use the package script rather
than a bare `tsc`: the backend's runs twice, and the second pass is the one that covers
`backend/tests/`, which `tsconfig.json` alone leaves out. A bare `npx tsc --noEmit` will
happily pass while the test suite no longer compiles.

```bash
cd backend  && npm run typecheck     # tsc --noEmit && tsc --noEmit -p tsconfig.test.json
cd frontend && npm run typecheck
```

**Tests** — the backend suite runs against a real Postgres rather than a mock, so it
needs a database of its own. The name **must end in `_test`**; both the setup script and
the vitest config refuse anything else, which is what stops a stray `DATABASE_URL` from
truncating your development data between tests.

```bash
cd backend
npm run test:db:setup     # creates turboplm_test and pushes the schema into it
npm test                  # 39 suites, every table truncated between tests

cd ../frontend
npm test                  # the pure-logic suites: BOM arithmetic, warnings, auth redirect
```

`.github/workflows/ci.yml` runs exactly that on every push: a throwaway Postgres service,
`npm run typecheck`, then `npm test`, for both packages.

---

## Environment Variables

Copy `.env.example` to `.env`; Docker Compose loads it automatically. Set both secrets
to long, random values before exposing the stack beyond localhost.

| Variable | Default | Description |
|---|---|---|
| `JWT_SECRET` | *(required; 32+ random characters)* | Signs session cookies. The API refuses missing, weak, or placeholder values. |
| `POSTGRES_PASSWORD` | *(required)* | Password for the local Postgres service. Keep it out of source control. |
| `PUBLIC_URL` | `http://localhost:3010` | Public base URL; used for the Google OAuth redirect. |
| `GOOGLE_CLIENT_ID` | *(empty)* | Google OAuth client id. The Google button appears only when both Google vars are set. |
| `GOOGLE_CLIENT_SECRET` | *(empty)* | Google OAuth client secret. Redirect URI: `<PUBLIC_URL>/api/auth/google/callback` |
| `SMTP_HOST` | *(empty)* | SMTP relay host. Leave empty to keep notifications in-app only. M365: `smtp.office365.com` |
| `SMTP_PORT` | `587` | SMTP port. |
| `SMTP_SECURE` | `false` | `true` for implicit TLS (465); `false` uses STARTTLS. |
| `SMTP_USER` / `SMTP_PASS` | *(empty)* | Mailbox credentials. M365 needs *Authenticated SMTP* enabled; with MFA use an app password. |
| `SMTP_FROM` | *(empty)* | From address on outgoing mail. |
| `ANTHROPIC_API_KEY` | *(empty)* | Optional deployment-wide fallback key for the AI features, used for anyone who has not set their own. Leave empty and the AI features stay hidden from everyone who has not. |
| `AI_KEY_ENCRYPTION_KEY` | *(empty; 32+ random characters)* | Required before a user can store their own provider key — it encrypts those keys at rest. Without it, `PUT /api/ai/key` answers 409 rather than keeping somebody's paid credential under something weaker. Anything shorter than 32 characters counts as unset. |
| `AI_KEY_ENCRYPTION_KEY_PREVIOUS` | *(empty)* | Comma-separated former values of the key above, kept while rotating. **Rotate without this and every stored user key becomes unreadable** — each ciphertext names the key that sealed it, and a row re-seals itself under the current key the next time it is written. |
| `ANTHROPIC_MODEL` / `OPENAI_MODEL` | *(empty)* | Override the default model per provider. Empty tracks the built-in defaults, which is what you want unless a model is retired under you. |
| `WEBHOOK_BLOCK_PRIVATE_HOSTS` | `false` | Set `true` on internet-facing deployments to refuse private/loopback webhook targets. Link-local and cloud-metadata hosts are always refused. |
| `JSON_BODY_LIMIT` | `25mb` | Max JSON body — bulk ERP CSV imports travel in the request body. |
| `CAD_SERVICE_URL` | `http://cad:4100` | Where the API reaches the CAD conversion service. |
| `DATABASE_URL` | set by Compose | Postgres connection string. |
| `UPLOAD_DIR` | `/app/uploads` | Where document files and CAD derivatives are stored. |
| `ALLOW_REGISTRATION` | `true` | Self-registration from the login page. Set `false` for anything internet-facing and create accounts as an admin. |
| `SEED_DEMO_DATA` | `true` | Plant the demo product and the three seeded logins on start. **Set `false` before exposing an instance** — those passwords are published in this file. |
| `REGISTRATION_ROLE` | `VIEWER` | Role granted to self-signups. `VIEWER` is the default because it is the safe one, not the useful one: for a team you probably want `ENGINEER`, or registration off entirely. |

---

## Database Management

```bash
# Apply schema changes after editing backend/prisma/schema.prisma.
# $POSTGRES_PASSWORD is the one from your .env — see Local Development above.
cd backend && DATABASE_URL="postgresql://turboplm:$POSTGRES_PASSWORD@localhost:5442/turboplm" \
  npx prisma db push

# Browse the data
npx prisma studio

# psql shell inside the container
docker exec -it turboplm-db-1 psql -U turboplm -d turboplm
```

The seed is idempotent and runs on every API start — it only fills in what's missing, so
it's safe to leave enabled. Uploaded files live in the `turboplm-uploads` volume; the
database in `turboplm-pgdata`.

---

## Deployment Notes

- **Set strong secrets.** `JWT_SECRET` and `POSTGRES_PASSWORD` are required by Compose;
  the API refuses weak or missing JWT secrets, and Postgres is bound to localhost by
  default rather than exposed on all host interfaces.
- **Set `SEED_DEMO_DATA=false`** so the demo product and the demo logins above are never
  created, and bootstrap your admin with `npm run create-admin`.
- **Set `ALLOW_REGISTRATION=false`** unless you intend a public sandbox; open
  registration grants Engineer-level write access to anyone.
- **Serve over HTTPS.** Session cookies are automatically marked `secure` when
  `PUBLIC_URL` is an `https://` URL.
- **Reading is open by default; restrict individual items to narrow it.** Any signed-in
  user can read every part, BOM and change that carries no access grant, and for engineering
  data roles only gate writes (the admin and access-group screens are ADMIN-only to read). Per-item grants can lock a single part, document, ECN, project or build unit
  down to named users or groups, but they are opt-in: an item with no grant stays readable
  by everyone the role rules already allow, and a global ADMIN always passes. So a
  read-only account limits what someone can change, not what they can see — grant the
  items that matter, or do not give them an account.
- **Set `WEBHOOK_BLOCK_PRIVATE_HOSTS=true`** if the instance is reachable from the
  internet, so webhook targets can't be used to probe your internal network.
- **Back up both volumes** — the Postgres data and the uploads (documents and CAD files
  are on disk, not in the database).
- **Back up before upgrading.** `prisma db push` is used for schema changes, which can be
  destructive on column removals.
- **One-time step when upgrading across the release that made follows unique.** `Watch` now
  carries one constraint per subject — one follow per person per object — and before it did,
  the auto-follow in `POST /comments` inserted another row for every comment its author wrote.
  An instance that has been running a while therefore has duplicates — but that is not what
  stops it first. The API container runs `prisma db push` on boot, and the push refuses to add
  a unique constraint at all without a flag, even to a table with no duplicates in it:

  ```
  Error: Use the --accept-data-loss flag to ignore the data loss warnings
  ```

  So the container exits, and under `restart: unless-stopped` it keeps trying. The boot push
  deliberately carries no such flag — that flag is what stands between a future schema edit and
  a silently dropped column — so this upgrade is applied once by hand. Stop the API, collapse
  the duplicate follows (the earliest of each object is kept, with its original date), push once
  with the flag, and start again:

  ```bash
  docker compose stop api
  docker compose run --rm api node scripts/dedupe-watches.js            # report, change nothing
  docker compose run --rm api node scripts/dedupe-watches.js --apply    # delete the duplicates
  docker compose run --rm api npx prisma db push --skip-generate --accept-data-loss
  docker compose up -d api
  ```

  If duplicates are still there when the flagged push runs, it answers
  `Unique constraint failed on the fields: (userId,partId)` and names the subject it tripped on.
  That failure is partly applied: the indexes are built in order, so the constraints before the
  one that tripped are already in place. Nothing is damaged — each of those held — and both
  commands are safe to run again, so re-run the de-duplication and the push.

  A fresh install needs none of this, and once the constraints exist the boot push is a no-op
  again — so this is one step, once, not a change to how the app runs.

---

## Project Structure

```
turboplm/
├── docker-compose.yml        # db · api · cad · web · landing
├── CONTRACTS.md              # pinned API / DTO / business-rule spec
├── .github/workflows/ci.yml  # typecheck + both test suites, on every push
├── backend/
│   ├── prisma/schema.prisma  # 95 models: parts, BOM, ECN, quality, projects, RFQ…
│   ├── scripts/              # one-off maintenance an operator runs (see Deployment Notes)
│   ├── tests/                # 39 vitest suites against a real Postgres
│   └── src/
│       ├── index.ts          # app wiring, middleware chain
│       ├── lib/              # prisma, errors, notify, mailer, webhooks, csv, plm helpers
│       ├── middleware/       # auth, api keys, RBAC, audit, uploads, portal sessions
│       ├── routes/           # one router per domain (parts, bom, ecns, quality, …)
│       └── seed.ts           # idempotent demo data
├── frontend/
│   ├── nginx.conf
│   └── src/
│       ├── api/              # types.ts (DTOs) + client.ts (typed fetch layer)
│       ├── auth/             # session context, route guards
│       ├── components/       # layout, shared meta/tags, cad/, part/ tabs
│       ├── hooks/            # per-user table column state
│       ├── pages/            # one page per route
│       ├── theme/            # light/dark
│       └── types/            # ambient declarations
├── landing/                  # the marketing site, served by its own container
├── media/                    # the screenshots this README embeds, and how to retake them
├── deploy/                   # host-side deployment files
└── cad/
    └── src/                  # OpenCascade WASM service + glTF encoder
```

---

## Contributing

Issues and pull requests are welcome. Three conventions keep the codebase coherent:

1. **`CONTRACTS.md` first.** It is the single source of truth for endpoints, DTO shapes
   and business rules. Update it in the same change that alters behavior.
2. **DTOs are pinned.** `frontend/src/api/types.ts` defines the wire format; backend
   mappers must match it exactly (field names, nullability, ISO date strings). Both
   packages must pass `npm run typecheck` — the script, not a bare `tsc`, because the
   backend's second pass is the one that covers `backend/tests/`.
3. **A behaviour change comes with a test.** The backend suite runs against a real
   Postgres (`npm run test:db:setup && npm test`, see Local Development) and CI runs both
   suites on every push, so a pull request that changes what the server answers and adds
   nothing to `backend/tests/` will be asked for one.

---

## License

[GNU AGPL v3](LICENSE) — free and open source software, OSI-approved.

Use it, study it, change it and share it, commercially or otherwise. The single
obligation is reciprocal, and it is why this was chosen over MIT: if you modify TurboPLM
and let other people use it **over a network**, you have to offer them your modified
source too. Running an unmodified copy — for your own company, on your own hardware —
carries no obligation at all.

Relicensed from FSL-1.1-MIT on 1 August 2026. Copyright (C) 2026 Hai-Soft Inc.

## About

Built as an exploration of how much of a commercial PLM's core — product structure,
change control, configuration management — can be assembled into something a small
hardware team could actually run themselves.
