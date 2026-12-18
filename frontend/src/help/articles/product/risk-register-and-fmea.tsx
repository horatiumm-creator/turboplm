import type { HelpArticle } from '../../types';
import {
  Btn,
  Em,
  Field,
  H2,
  H3,
  Link,
  Msg,
  Note,
  P,
  Path,
  SeeAlso,
  Steps,
  Strong,
  Term,
  UL,
  Warn,
} from '../../prose';

export const article: HelpArticle = {
  slug: 'risk-register-and-fmea',
  title: 'The risk register and FMEA',
  group: 'product',
  summary:
    'One row per failure mode: what goes wrong, what it does, why, and the three numbers an FMEA scores it with — and why the register ranks by severity rather than by RPN.',
  keywords: [
    'fmea',
    'dfmea',
    'pfmea',
    'design fmea',
    'process fmea',
    'failure mode',
    'failure modes and effects analysis',
    'risk',
    'risk register',
    'rpn',
    'risk priority number',
    'severity',
    'occurrence',
    'detection',
    'detectability',
    'mitigation',
    'countermeasure',
    'corrective action',
    'residual risk',
    'residual rpn',
    'criticality',
    'hazard',
    'safety',
    'rsk',
  ],
  appRoutes: ['/risks'],
  body: () => (
    <>
      <P>
        An <Term word="FMEA">failure modes and effects analysis: a list of the ways something can
        go wrong, what each one does, and what is being done about it</Term> is a register, not a
        document. Each row is one failure mode, scored on three judgements, with the work raised
        against it attached. The register is at <Path>Product &rsaquo; Risks (FMEA)</Path> and rows are
        numbered <Field>RSK-10001</Field> upward from your organisation&rsquo;s own sequence.
      </P>
      <P>
        A risk is either a <Field>Design</Field>, a <Field>Process</Field> or a <Field>Use</Field>{' '}
        risk — the thing itself, how it is made, or how somebody uses it. The distinction matters
        because the three attract different mitigations: a design risk is usually answered by a
        requirement or a change order, a process risk by an inspection or a work instruction.
      </P>

      <H2>Four fields, not one description</H2>
      <P>
        Every risk asks for the failure mode, the effect and the cause separately. That is
        deliberate, and it is the one piece of form design in this product worth explaining.
      </P>
      <UL
        items={[
          <>
            <Field>Failure mode</Field> — what goes wrong. &ldquo;The retaining clip fractures.&rdquo;
          </>,
          <>
            <Field>Effect</Field> — what that does. &ldquo;The display assembly falls out of the
            bezel in service.&rdquo;
          </>,
          <>
            <Field>Cause</Field> — why. &ldquo;Glass-filled nylon is notch-sensitive at the
            moulding gate.&rdquo; This is the one field that may be left blank: a failure mode
            whose cause nobody has established yet is a real row, and often the most important one
            on the register.
          </>,
        ]}
      />
      <P>
        An FMEA that collapses all three into one paragraph cannot be reviewed, because a
        reviewer&rsquo;s question is always <Em>which of the three is the team least sure
        about</Em>. Three fields make that answerable at a glance.
      </P>

      <H2>The three numbers, and why RPN is not the answer</H2>
      <P>
        Severity, occurrence and detection are each scored 1&ndash;10. Their product is the{' '}
        <Term word="RPN">risk priority number: severity &times; occurrence &times; detection</Term>,
        and this product computes it on every read and stores it nowhere.
      </P>
      <Warn>
        <Strong>RPN is a lossy summary and the register never ranks by it alone.</Strong> A
        severity of 10, an occurrence of 2 and a detection of 2 give an RPN of 40. So do a severity
        of 2, an occurrence of 10 and a detection of 2. The first one kills somebody rarely and the
        second one annoys somebody constantly, and no single number can tell them apart.
      </Warn>
      <P>
        So the register is ordered by <Strong>severity first</Strong>, then by RPN, then by
        occurrence. The order is printed above the table in those words, and each row can show the
        values the sort actually used — because a reader has to be able to see <Em>which</Em> input
        put a row where it is, which is exactly what a single score hides. Severity is the coloured
        column; RPN sits beside it in plain text.
      </P>
      <Note>
        Because there is no RPN column in the database, editing any of the three numbers changes
        the ranking immediately and nothing can drift out of step. A stored RPN would be wrong the
        moment somebody re-scored an input, and the wrongness would be invisible.
      </Note>

      <H2>Mitigations</H2>
      <P>
        A mitigation is one thing somebody is doing about a risk. It carries a description, a
        state, and optionally the requirement it raised, the change order that carries it, and the
        document that evidences it.
      </P>
      <Steps
        items={[
          {
            title: 'It starts Planned',
            detail:
              'Which is the only honest starting state — a mitigation exists before the work does.',
          },
          {
            title: 'Move it to In progress, then Done',
            detail:
              'Reaching Done stamps who completed it and when. Abandoned is a real outcome too, and it is kept rather than deleted: that somebody tried something and dropped it is part of the record.',
          },
          {
            title: 'Re-score the risk against it',
            detail:
              'The residual severity, occurrence and detection are what the risk is worth with this mitigation in place. They are optional, and blank means nobody has re-scored it yet.',
          },
        ]}
      />

      <H3>A mitigation cannot lower severity</H3>
      <Warn>
        Severity is a property of the <Em>effect</Em> — how bad it is when it happens. No amount of
        inspection, process control or detection makes a consequence less bad. So a residual
        severity below the risk&rsquo;s own severity is refused, and so is raising the
        risk&rsquo;s severity above a residual somebody has already recorded. The message names
        both numbers:{' '}
        <Msg>
          A mitigation may lower occurrence or detection; it may not lower severity
        </Msg>
        .
      </Warn>
      <P>
        If a change genuinely makes the consequence less bad — a fuse, a guard, a mechanical
        interlock — then it is a different failure mode with a different effect, and it belongs on
        a new row. That is not a workaround for the rule; it is what has actually happened.
      </P>

      <H3>Blank means nobody re-scored it</H3>
      <P>
        A mitigation with no residual numbers is reported as <Field>Not re-scored</Field>, and one
        with some but not all three as <Field>Partially re-scored</Field>. Neither is ever shown as
        &ldquo;unchanged&rdquo;, and the risk&rsquo;s own score is never copied into the blanks:
        that would turn &ldquo;nobody has formed a judgement&rdquo; into &ldquo;the judgement is
        that nothing changed&rdquo;, which is a conclusion nobody reached.
      </P>
      <P>
        The detail panel counts <Field>Done, not re-scored</Field> separately and calls it out when
        it is not zero. That is the gap that makes a register read better than it is: work
        finished, and nobody went back to say what it was worth.
      </P>

      <H3>The lowest residual, and when it is shown</H3>
      <P>
        The panel shows the lowest residual reached and names the mitigation that reached it — but
        only when nothing is outstanding, at least one mitigation is done, and every done
        mitigation has been re-scored. Short of that it is blank <Em>with the reason written
        out</Em>, because a residual averaged over a half-finished, half-scored set is a lower
        number presented as an achieved one. It always sits beside the risk&rsquo;s own score and
        never replaces it.
      </P>

      <H2>Closing a risk, and deleting one</H2>
      <P>
        A risk is <Field>Open</Field>, <Field>Mitigating</Field>, <Field>Accepted</Field> or{' '}
        <Field>Closed</Field>. <Field>Accepted</Field> is a real answer: somebody looked at it and
        decided to live with it, which is different from nobody having looked.
      </P>
      <P>
        Closing is refused while any mitigation is still planned or in progress. Closed means the
        risk is dealt with, and a closed risk with work still owed on it reads as dealt with to
        everybody except the person who owes the work.
      </P>
      <Warn>
        Deleting a risk that has mitigations is refused, and the refusal counts them. Deleting it
        would take the mitigations with it — the requirement raised, the change order, the evidence
        document, who completed what and when — which is the half of the register an auditor asks
        for. <Btn>Close</Btn> it instead: a risk somebody worked on is a record, not a draft. If a
        mitigation really was raised in error, delete that one on its own.
      </Warn>

      <H2>Who can do what, and what you can see</H2>
      <P>
        A risk is not one of the access-controlled item types. The part it is raised against is,
        and so is the programme. Raising, editing or mitigating a risk against a part needs write
        access to that part, because it writes that design&rsquo;s engineering record. A programme
        named <Em>alongside</Em> a part needs only read access — filing a risk under a programme is
        not a change to the programme — but a risk filed against a programme and no part needs
        write access to it.
      </P>
      <Warn>
        A risk on a part you cannot read stays in the register and is counted; only the
        part&rsquo;s identity is stripped, shown as <Field>Restricted</Field> with nothing to click
        on. A register that dropped those rows would answer &ldquo;three open risks&rdquo; when
        there are five, and a reader would draw exactly the wrong conclusion from the absence.
      </Warn>
      <P>
        Filtering by a part or a programme you cannot read answers as though it did not exist. The
        register will tell you a risk exists on something hidden; it will not confirm which thing.
      </P>
      <P>
        Open the <Link to="/risks">risk register</Link> to see where your organisation stands.
      </P>

      <SeeAlso
        slugs={[
          'requirements-and-traceability',
          'quality-ncrs-and-capas',
          'change-orders',
          'access-groups-and-item-access',
        ]}
      />
    </>
  ),
};
