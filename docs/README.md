# TurboPLM documentation

How to use TurboPLM: the vocabulary, the screens, and the rules the server enforces.
These pages are generated from the in-app help centre, so they are the same text the
application shows — see `scripts/build-docs.mjs`.

New here? Start with **[Finding your way around](getting-started/finding-your-way-around.md)**.

## Getting started

A first day in the tool.

- **[Comments, mentions and follows](getting-started/comments-mentions-and-follows.md)** — Discussion and Activity on an item: posting and replying, pulling somebody in with @, following something, and what the history can and cannot tell you.
- **[Finding your way around](getting-started/finding-your-way-around.md)** — What the Dashboard, My Work, the search box and the bell are for, and how the left-hand rail is organised.
- **[Signing in and your account](getting-started/signing-in-and-your-account.md)** — The two ways an account comes into existence, how to sign in, and what can be done when the password is gone.
- **[Using this help](getting-started/using-help.md)** — How the help centre is organised, and how to find the page you need from inside the app.

## Concepts

What this product means by a revision, an eBOM, an mBOM.

- **[eBOM, mBOM and cBOM: three structures, one product](concepts/ebom-mbom-and-cbom.md)** — This tool keeps the CAD structure, the engineering structure and the manufacturing structure as three separate lists, and gives you two views that compare them.
- **[Electronic signatures and controlled release](concepts/electronic-signatures.md)** — An opt-in signing regime: who signed, what they signed, what it meant and when — and why a signature can turn up struck through.
- **[Find numbers, effectivity and alternates](concepts/effectivity-alternates-and-find-numbers.md)** — The three things on a BOM line that are not the quantity — what each one controls, and what it does not.
- **[Lifecycle, and why a revision stops being editable](concepts/lifecycle-and-the-edit-gate.md)** — The four states a revision moves through, what each one allows, and the checks that can refuse a release.
- **[Parts and revisions](concepts/parts-and-revisions.md)** — A part is a permanent identity; a revision is one version of its design, and almost every rule in this tool applies to the revision rather than the part.

## Product

Parts, structure, documents and the release path.

- **[Building the eBOM](product/building-the-ebom.md)** — Adding and importing BOM lines, editing quantities straight in the table, fixing a sub-assembly in place, the consolidated buy list, and the exports a supplier or an ERP will ask for.
- **[Comparing structures: BOM Compare and Baselines](product/baselines-and-bom-compare.md)** — Two ways to answer "what changed": compare any two live revisions, or freeze a structure now and compare against that snapshot later.
- **[Documents, versions and the vault](product/documents-and-the-vault.md)** — Uploading drawings, specs and CAD files, the check-out lock that stops two people overwriting each other, the 3D viewer, and marking up a model for review.
- **[Electronics: importing a KiCad or Altium BOM](product/kicad-and-altium-boms.md)** — A schematic export is a flat list keyed by reference designator, not an indented BOM keyed by part number. Choose the tool that wrote the file and TurboPLM reads its columns the way that tool means them.
- **[Finding duplicate parts](product/finding-duplicate-parts.md)** — A shortlist of parts that are probably the same physical thing entered twice — what the four signals mean, what they cannot see, and why there is no merge button.
- **[FreeCAD: from model to BOM](product/freecad.md)** — FreeCAD models reach TurboPLM as STEP: export the assembly, attach it to the part, and import the structure into the eBOM. There is nothing to install on either side.
- **[Managing a release: effective dates, recalls and records](product/managing-a-release.md)** — Dating a release so it takes effect later, withdrawing one that should never have happened, naming the replacement for a retired part, and printing what a revision was on the day it went out.
- **[Materials and what a build needs](product/materials-and-what-to-buy.md)** — Recording what a part is made from — the stock, the spec, the net quantity and the scrap — and turning that into a buy list for a given build quantity.
- **[Product options and the configurator](product/options-and-the-configurator.md)** — Carrying several product variants on one BOM by putting conditions on lines, then resolving a chosen configuration into the list of parts it actually needs.
- **[Projects and phase gates](product/projects-and-phase-gates.md)** — Running a development programme as a sequence of gates, each with deliverables that have to be complete before the gate can be passed.
- **[Releasing an assembly](product/releasing-an-assembly.md)** — Why an assembly can only be released from the bottom up, how to see everything blocking a release at once, and how to release a whole structure in dependency order.
- **[Requirements and the traceability matrix](product/requirements-and-traceability.md)** — Recording what the product has to do, linking each requirement to the parts and documents that satisfy it, and reading the coverage matrix.
- **[Reworking a BOM](product/reworking-a-bom.md)** — Putting the find numbers back in order in one pass, and swapping a part for another everywhere it is used — including why most usages cannot be changed.
- **[Substance compliance and the assembly roll-up](product/substance-compliance.md)** — Declaring what a part conforms to and what is in it, the shared substance list behind those declarations, and what the roll-up will and will not say about an assembly.
- **[The risk register and FMEA](product/risk-register-and-fmea.md)** — One row per failure mode: what goes wrong, what it does, why, and the three numbers an FMEA scores it with — and why the register ranks by severity rather than by RPN.
- **[Working with parts](product/working-with-parts.md)** — Finding, creating and describing parts: the list filters, the categories, the tabs on a part page, custom attributes and unit cost.

## Changes

Engineering change requests and notices.

- **[Change orders: affected items, effectivity and release](changes/change-orders.md)** — The record that moves a design from one released revision to the next, and releases every part it touches at the same moment.
- **[Change requests](changes/change-requests.md)** — Raise the problem before anyone commits to a solution, and see what happens to the record when the request is accepted or rejected.
- **[Reviews and approval workflows](changes/reviews-and-approval-workflows.md)** — Two ways to get a change order approved — a flat list of reviewers or a multi-step workflow — and how to tell which one a change order is running.

## Manufacturing

Process plans, build units and as-built traceability.

- **[Build units, as-built records and recall](manufacturing/build-units-genealogy-and-recall.md)** — Record what was actually built — serials and lots — what went into each one, how it differs from the design, and which shipped units contain a suspect lot.
- **[Nonconformances and corrective actions](manufacturing/quality-ncrs-and-capas.md)** — Record what went wrong, contain it, and run the corrective action through to verified and closed — including the two ways a quality record turns into a change.
- **[Process plans and the mBOM](manufacturing/process-plans-and-the-mbom.md)** — Turn an eBOM into a sequence of operations that consume material, with scrap allowances, and read the comparison that shows where the two structures disagree.
- **[Service records and the as-maintained configuration](manufacturing/service-and-as-maintained.md)** — What is in a unit now, after it left the factory: repairs, upgrades, inspections, warranty claims, and the part swaps that rewrite a unit’s genealogy.
- **[Waivers](manufacturing/waivers.md)** — Bounded permission, granted in advance by a named person, to ship something that does not match its released design — and how that differs from a deviation report.

## Sourcing

Suppliers, qualification, compliance and obsolescence.

- **[Component obsolescence](sourcing/component-obsolescence.md)** — Filing manufacturer notices against the MPNs they name, what attaching one writes onto the part, and how to read the risk report — including the number it deliberately will not give you.
- **[Requests for quote, quotes and awards](sourcing/rfqs-and-quotes.md)** — Putting parts out to quote, inviting suppliers, comparing what comes back and awarding a line.
- **[Supplier qualification](sourcing/supplier-qualification.md)** — Whether a supplier is approved to supply, against what evidence, and until when — and why an expired qualification is reported as expired rather than quietly suspended.
- **[Suppliers and manufacturers: two different lists](sourcing/suppliers-and-manufacturers.md)** — Who you buy from is kept apart from who makes the part, and each lives on its own screen.

## Insights

Dashboards and reporting.

- **[Analytics and the activity log](insights/analytics-and-activity.md)** — Two read-only screens: one says how change is flowing and where the data is thin, the other says who did what.

## Administration

Users, roles, access groups and signatures.

- **[Access groups and restricting individual items](admin/access-groups-and-item-access.md)** — How to limit a part, document, change order, project or build unit to named people — and what everyone else sees once you do.
- **[API keys, webhooks and email delivery](admin/api-keys-webhooks-and-email.md)** — Connecting TurboPLM to the systems around it, and making sure the notifications it raises actually reach an inbox.
- **[Custom attributes per part category](admin/custom-attributes.md)** — Adding the fields your parts actually need — thickness, finish, voltage — to one category at a time, and what each field type accepts.
- **[Part stages: the steps a part goes through](admin/part-stages.md)** — How to define the stages a part or product goes through over its life, and what it must pass before each one.
