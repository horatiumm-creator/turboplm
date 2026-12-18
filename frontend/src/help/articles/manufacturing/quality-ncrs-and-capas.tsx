import type { HelpArticle } from '../../types';
import {
  Btn,
  Field,
  H2,
  H3,
  Note,
  P,
  Path,
  Role,
  SeeAlso,
  Steps,
  Term,
  UL,
  Warn,
} from '../../prose';

export const article: HelpArticle = {
  slug: 'quality-ncrs-and-capas',
  title: 'Nonconformances and corrective actions',
  group: 'manufacturing',
  summary:
    'Record what went wrong, contain it, and run the corrective action through to verified and closed — including the two ways a quality record turns into a change.',
  keywords: [
    'ncr',
    'capa',
    'nonconformance',
    'non-conformance',
    'defect',
    'reject',
    'scrap',
    'rework',
    'disposition',
    'root cause',
    '8d',
    'containment',
    'preventive',
    'escalate',
    'mrb',
  ],
  appRoutes: ['/quality', '/ncrs/:id', '/capas/:id'],
  body: () => (
    <>
      <P>
        <Path>Manufacturing &rsaquo; Quality</Path> holds two kinds of record, on two tabs, and
        they do different jobs.
      </P>
      <UL
        items={[
          <>
            <Term word="Nonconformance">
              one thing that went wrong, on one part, at one moment. Numbered NCR-10001 upwards.
              It answers what was found, how bad it is, how many are affected, and what was
              decided about the material
            </Term>
            .
          </>,
          <>
            <Term word="Corrective action">
              the investigation that stops it happening again. Numbered CAPA-10001 upwards. One
              corrective action usually gathers several nonconformances underneath it
            </Term>
            .
          </>,
        ]}
      />
      <P>
        A nonconformance can be closed on its own — plenty of them are a one-off with an obvious
        disposition. Open a corrective action when the same failure keeps coming back, or when
        somebody has asked for a root cause.
      </P>

      <H2>Raising a nonconformance</H2>
      <P>
        <Btn>Raise NCR</Btn> on the <Path>Nonconformances</Path> tab opens the form. Only{' '}
        <Field>Title</Field> and <Field>Description</Field> are required; everything else can be
        filled in later from the record itself.
      </P>
      <UL
        items={[
          <>
            <Field>Title</Field> — what was found, in one line. This is what people read in the
            list, so &ldquo;Bore undersize on 12 housings&rdquo; beats &ldquo;NCR&rdquo;.
          </>,
          <>
            <Field>Description</Field> — what is wrong and where it was detected. This text is
            also what fills in the reason on a change order if you escalate later, so it is worth
            writing properly the first time.
          </>,
          <>
            <Field>Severity</Field> — Minor, Major or Critical. It sets the priority of any change
            order raised from this record, so it is not only a colour.
          </>,
          <>
            <Field>Quantity affected</Field> — how many pieces, if you know.
          </>,
          <>
            <Field>Lot / serial</Field> — free text. The lot code or serial the material came
            with.
          </>,
          <>
            <Field>Affected part</Field> — the part the nonconformance is against. Optional here,
            but the form says why it matters: without a part you cannot raise a change order from
            the record later.
          </>,
        ]}
      />
      <P>
        Saving takes you straight to the record. The detail page also shows a <Path>Revision</Path>{' '}
        row, which names the specific revision the nonconformance is against when the record
        carries one.
      </P>
      <Note>
        Where a nonconformance is tied to a tracked build unit, it appears on that unit&rsquo;s own
        page under <Path>Nonconformances</Path>, so its build history and its quality history sit
        on one screen. The <Btn>Raise NCR</Btn> form has no picker for that link — what you type in{' '}
        <Field>Lot / serial</Field> is plain text and is not matched against build units.
      </Note>

      <H2>Working a nonconformance</H2>
      <P>The action bar on the record carries the whole lifecycle:</P>
      <Steps
        items={[
          {
            title: 'Open',
            detail:
              'Where every nonconformance starts. Use Edit to fill in severity, quantity, lot or serial, and the disposition.',
          },
          {
            title: 'Contain',
            detail:
              'Moves it to Contained: the suspect material is quarantined, the bleeding has stopped, but the record is not finished. Only available while it is Open.',
          },
          {
            title: 'Close',
            detail:
              'Available from Open or Contained. Stamps who closed it and when. A disposition has to be recorded first.',
          },
          {
            title: 'Reopen',
            detail:
              'Takes a closed record back to Open and clears the closed stamp, for when the disposition turns out to be wrong.',
          },
        ]}
      />
      <P>
        The <Field>Disposition</Field> is set in the <Btn>Edit</Btn> modal, and it is the decision
        about the material itself: <Path>Use as is</Path>, <Path>Rework</Path>, <Path>Scrap</Path>{' '}
        or <Path>Return to vendor</Path>.
      </P>
      <Warn>
        Closing without a disposition is refused with &ldquo;Set a disposition before
        closing&rdquo;. That is deliberate: a closed nonconformance with no decision recorded
        against the material is the record an auditor asks about and nobody can answer. Set the
        disposition in <Btn>Edit</Btn>, then close.
      </Warn>
      <P>
        A closed record is read-only. <Btn>Edit</Btn> disappears and the server answers &ldquo;NCR
        NCR-10007 is closed&rdquo; — reopen it, change it, close it again. Taking an action from
        the wrong state is refused in the same words the record uses, for example &ldquo;Cannot
        contain: NCR NCR-10007 is CONTAINED (requires OPEN)&rdquo;.
      </P>

      <H2>Linking to a corrective action</H2>
      <P>
        The <Path>Corrective action</Path> card at the foot of a nonconformance links it to a CAPA.
        The picker offers corrective actions that are not closed; pick one and the link is made
        immediately, with <Btn>Unlink</Btn> to undo it. The same link is what the corrective action
        lists under <Path>Linked nonconformances</Path>, and what its closing rule checks.
      </P>

      <H2>Raising a change from a nonconformance</H2>
      <P>
        When the fix is a design change rather than a rework, <Btn>Raise ECN from this NCR</Btn>{' '}
        turns the record into a draft change order without retyping it. The button only appears
        when the record has a part, has no change order yet, and is not closed.
      </P>
      <P>What it creates:</P>
      <UL
        items={[
          'A change order in Draft, titled "NCR NCR-10007: <the nonconformance title>".',
          'The reason on the change order is the description from the nonconformance.',
          'The priority comes from the severity: Critical raises a Critical change, Major raises a High one, Minor raises a Medium one.',
          'One item on the change, for the affected part, starting from that part’s latest released revision where it has one, and described as "Raised from NCR-10007".',
          'A notification to whoever raised the nonconformance, so the person who found the problem hears that a change came out of it.',
        ]}
      />
      <P>Three refusals, and what each one means:</P>
      <UL
        items={[
          <>
            &ldquo;This NCR already has an ECN&rdquo;. One change order per nonconformance. The
            existing one is linked in the <Path>Engineering change</Path> row.
          </>,
          <>
            &ldquo;Set the affected part before raising an ECN&rdquo;. A change order changes a
            part, so the record has to name one. Add it with <Btn>Edit</Btn>.
          </>,
          <>
            &ldquo;Part P-10004 is already on active ECN ECN-10012&rdquo;. A part can only be on
            one active change order at a time. Fold this problem into that change instead of
            opening a second one.
          </>,
        ]}
      />

      <H2>Corrective actions</H2>
      <P>
        <Btn>New CAPA</Btn> on the <Path>Corrective actions</Path> tab needs a{' '}
        <Field>Title</Field>, a <Field>Problem statement</Field> and an <Field>Owner</Field>, with
        an optional <Field>Due date</Field>. The owner is the person accountable for the
        investigation, not necessarily the person who raises it.
      </P>
      <P>
        The record is laid out as an <Term word="8D-style" /> investigation. The{' '}
        <Path>Investigation</Path> card has five sections, all edited through the single{' '}
        <Btn>Edit</Btn> modal, and each shows a prompt while it is empty:
      </P>
      <UL
        items={[
          <>
            <Path>Problem</Path> — what is happening, stated so somebody outside the team
            understands it.
          </>,
          <>
            <Path>Containment</Path> — what was done immediately to limit the impact.
          </>,
          <>
            <Path>Root cause</Path> — why it happened. Required before verification.
          </>,
          <>
            <Path>Corrective action</Path> — what fixes this occurrence. Required before
            verification.
          </>,
          <>
            <Path>Preventive action</Path> — what stops it happening again.
          </>,
        ]}
      />

      <H3>The status of a corrective action</H3>
      <Steps
        items={[
          {
            title: 'Start',
            detail: 'Open → In Progress. Work has begun.',
          },
          {
            title: 'Verify',
            detail:
              'In Progress → Verified, and stamps the verified date. This is the point at which somebody has checked the corrective action actually worked.',
          },
          {
            title: 'Close',
            detail: 'Verified → Closed, and stamps the closed date.',
          },
          {
            title: 'Reopen',
            detail:
              'From Verified or Closed back to In Progress, clearing the verified and closed dates. Use it when the problem comes back.',
          },
        ]}
      />
      <Warn>
        Two gates, both of which name what is missing. Verifying is refused until a root cause and
        a corrective action are both recorded: &ldquo;Record a root cause and a corrective action
        before verifying&rdquo;. Closing is refused while any linked nonconformance is not Closed —
        Contained counts as still open here — and the message lists them: &ldquo;Cannot close:
        these NCRs are still open: NCR-10007, NCR-10009&rdquo;. Close those first: the point of the
        rule is that a corrective action cannot be finished while the material it came from is
        still undecided.
      </Warn>
      <P>
        Both gates are also shown on the page before you press anything: an amber banner appears
        while the record is In Progress and missing a root cause or corrective action, and another
        while it is Verified with nonconformances still open, naming them. A closed corrective
        action is read-only in the same way a closed nonconformance is (&ldquo;CAPA CAPA-10003 is
        closed&rdquo;) — reopen it to change anything.
      </P>

      <H2>Who can do this</H2>
      <P>
        A <Role>VIEWER</Role> can read every quality record but cannot raise one, edit one or move
        its status; both detail pages say so where the action bar would be. Everyone else can work
        both kinds of record.
      </P>

      <SeeAlso
        slugs={[
          'build-units-genealogy-and-recall',
          'service-and-as-maintained',
          'change-orders',
        ]}
      />
    </>
  ),
};
