# The risk register and FMEA

One row per failure mode: what goes wrong, what it does, why, and the three numbers an FMEA scores it with — and why the register ranks by severity rather than by RPN.

*In the app: `/risks`*

---

An **FMEA** — failure modes and effects analysis: a list of the ways something can go wrong, what each one does, and what is being done about it is a register, not a document. Each row is one failure mode, scored on three judgements, with the work raised against it attached. The register is at `Product &rsaquo; Risks (FMEA)` and rows are numbered `RSK-10001` upward from your organisation&rsquo;s own sequence.

A risk is either a `Design`, a `Process` or a `Use`  risk — the thing itself, how it is made, or how somebody uses it. The distinction matters because the three attract different mitigations: a design risk is usually answered by a requirement or a change order, a process risk by an inspection or a work instruction.

## Four fields, not one description

Every risk asks for the failure mode, the effect and the cause separately. That is deliberate, and it is the one piece of form design in this product worth explaining.

- `Failure mode` — what goes wrong. &ldquo;The retaining clip fractures.&rdquo;
- `Effect` — what that does. &ldquo;The display assembly falls out of the bezel in service.&rdquo;
- `Cause` — why. &ldquo;Glass-filled nylon is notch-sensitive at the moulding gate.&rdquo; This is the one field that may be left blank: a failure mode whose cause nobody has established yet is a real row, and often the most important one on the register.

An FMEA that collapses all three into one paragraph cannot be reviewed, because a reviewer&rsquo;s question is always *which of the three is the team least sure about*. Three fields make that answerable at a glance.

## The three numbers, and why RPN is not the answer

Severity, occurrence and detection are each scored 1&ndash;10. Their product is the **RPN** — risk priority number: severity &times; occurrence &times; detection, and this product computes it on every read and stores it nowhere.

> [!WARNING]
> **RPN is a lossy summary and the register never ranks by it alone.** A severity of 10, an occurrence of 2 and a detection of 2 give an RPN of 40. So do a severity of 2, an occurrence of 10 and a detection of 2. The first one kills somebody rarely and the second one annoys somebody constantly, and no single number can tell them apart.

So the register is ordered by **severity first**, then by RPN, then by occurrence. The order is printed above the table in those words, and each row can show the values the sort actually used — because a reader has to be able to see *which* input put a row where it is, which is exactly what a single score hides. Severity is the coloured column; RPN sits beside it in plain text.

> [!NOTE]
> Because there is no RPN column in the database, editing any of the three numbers changes the ranking immediately and nothing can drift out of step. A stored RPN would be wrong the moment somebody re-scored an input, and the wrongness would be invisible.

## Mitigations

A mitigation is one thing somebody is doing about a risk. It carries a description, a state, and optionally the requirement it raised, the change order that carries it, and the document that evidences it.

1. **It starts Planned**
   Which is the only honest starting state — a mitigation exists before the work does.
2. **Move it to In progress, then Done**
   Reaching Done stamps who completed it and when. Abandoned is a real outcome too, and it is kept rather than deleted: that somebody tried something and dropped it is part of the record.
3. **Re-score the risk against it**
   The residual severity, occurrence and detection are what the risk is worth with this mitigation in place. They are optional, and blank means nobody has re-scored it yet.

### A mitigation cannot lower severity

> [!WARNING]
> Severity is a property of the *effect* — how bad it is when it happens. No amount of inspection, process control or detection makes a consequence less bad. So a residual severity below the risk&rsquo;s own severity is refused, and so is raising the risk&rsquo;s severity above a residual somebody has already recorded. The message names both numbers: `A mitigation may lower occurrence or detection; it may not lower severity` .

If a change genuinely makes the consequence less bad — a fuse, a guard, a mechanical interlock — then it is a different failure mode with a different effect, and it belongs on a new row. That is not a workaround for the rule; it is what has actually happened.

### Blank means nobody re-scored it

A mitigation with no residual numbers is reported as `Not re-scored`, and one with some but not all three as `Partially re-scored`. Neither is ever shown as &ldquo;unchanged&rdquo;, and the risk&rsquo;s own score is never copied into the blanks: that would turn &ldquo;nobody has formed a judgement&rdquo; into &ldquo;the judgement is that nothing changed&rdquo;, which is a conclusion nobody reached.

The detail panel counts `Done, not re-scored` separately and calls it out when it is not zero. That is the gap that makes a register read better than it is: work finished, and nobody went back to say what it was worth.

### The lowest residual, and when it is shown

The panel shows the lowest residual reached and names the mitigation that reached it — but only when nothing is outstanding, at least one mitigation is done, and every done mitigation has been re-scored. Short of that it is blank *with the reason written out*, because a residual averaged over a half-finished, half-scored set is a lower number presented as an achieved one. It always sits beside the risk&rsquo;s own score and never replaces it.

## Closing a risk, and deleting one

A risk is `Open`, `Mitigating`, `Accepted` or `Closed`. `Accepted` is a real answer: somebody looked at it and decided to live with it, which is different from nobody having looked.

Closing is refused while any mitigation is still planned or in progress. Closed means the risk is dealt with, and a closed risk with work still owed on it reads as dealt with to everybody except the person who owes the work.

> [!WARNING]
> Deleting a risk that has mitigations is refused, and the refusal counts them. Deleting it would take the mitigations with it — the requirement raised, the change order, the evidence document, who completed what and when — which is the half of the register an auditor asks for. **Close** it instead: a risk somebody worked on is a record, not a draft. If a mitigation really was raised in error, delete that one on its own.

## Who can do what, and what you can see

A risk is not one of the access-controlled item types. The part it is raised against is, and so is the programme. Raising, editing or mitigating a risk against a part needs write access to that part, because it writes that design&rsquo;s engineering record. A programme named *alongside* a part needs only read access — filing a risk under a programme is not a change to the programme — but a risk filed against a programme and no part needs write access to it.

> [!WARNING]
> A risk on a part you cannot read stays in the register and is counted; only the part&rsquo;s identity is stripped, shown as `Restricted` with nothing to click on. A register that dropped those rows would answer &ldquo;three open risks&rdquo; when there are five, and a reader would draw exactly the wrong conclusion from the absence.

Filtering by a part or a programme you cannot read answers as though it did not exist. The register will tell you a risk exists on something hidden; it will not confirm which thing.

Open the [risk register](https://saas.turboplm.com/risks) to see where your organisation stands.

## See also

- [Requirements and the traceability matrix](../product/requirements-and-traceability.md)
- [Nonconformances and corrective actions](../manufacturing/quality-ncrs-and-capas.md)
- [Change orders: affected items, effectivity and release](../changes/change-orders.md)
- [Access groups and restricting individual items](../admin/access-groups-and-item-access.md)
