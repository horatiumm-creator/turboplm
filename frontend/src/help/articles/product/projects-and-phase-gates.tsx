import type { HelpArticle } from '../../types';
import {
  Btn,
  Field,
  H2,
  H3,
  Link,
  Note,
  P,
  Role,
  SeeAlso,
  Steps,
  Term,
  UL,
  Warn,
} from '../../prose';

export const article: HelpArticle = {
  slug: 'projects-and-phase-gates',
  title: 'Projects and phase gates',
  group: 'product',
  summary:
    'Running a development programme as a sequence of gates, each with deliverables that have to be complete before the gate can be passed.',
  keywords: [
    'programme',
    'program',
    'npd',
    'new product development',
    'stage gate',
    'phase gate',
    'milestone',
    'deliverable',
    'gate review',
    'toll gate',
    'dvp',
    'pilot',
    'launch',
  ],
  appRoutes: ['/projects', '/projects/:id'],
  body: () => (
    <>
      <P>
        <Link to="/projects">Projects</Link> runs a development programme as a sequence of gates.
        Each gate carries the deliverables that have to exist before the programme is allowed
        through it, and TurboPLM will not let you pass a gate while a required one is outstanding
        — which is the whole point of a gate.
      </P>

      <H2>Creating a project</H2>
      <Steps
        items={[
          {
            title: 'Press New project',
            detail: 'Top right of the projects list. A VIEWER does not get the button.',
          },
          {
            title: 'Choose a Code',
            detail:
              'You pick this one, not the system: 2 to 20 characters of letters, digits and hyphens, e.g. NPD-2026. It is stored upper case and must be unique; a duplicate is refused with "Project code NPD-2026 already exists".',
          },
          {
            title: 'Name it and set an owner',
            detail:
              'Both required. The owner is chosen from the people with accounts on this deployment and defaults to you; it is who the programme belongs to.',
          },
          {
            title: 'Add the dates',
            detail:
              'Start and Target are optional, and Target is what the list shows so a slipping programme is visible without opening it.',
          },
        ]}
      />
      <P>
        A new project comes with the five default gates:{' '}
        <Field>Concept</Field>, <Field>Design</Field>, <Field>Validation</Field>,{' '}
        <Field>Pilot</Field> and <Field>Production</Field>. Add your own with{' '}
        <Btn>Add gate</Btn> on the project page — a name, optional exit criteria (&ldquo;what must
        be true to pass this gate?&rdquo;) and an optional target date. Added gates go on the end.
      </P>
      <P>
        The list shows each project with its status, its current gate, a progress bar of gates
        passed against gates total, the owner and the target date. The current gate is the first
        one not yet passed; when they all are, it reads <Field>All gates passed</Field>.
      </P>

      <H2>Deliverables</H2>
      <P>
        A deliverable hangs off one gate and is the evidence that the work was done. Press{' '}
        <Btn>Add deliverable</Btn> on a gate card.
      </P>
      <UL
        items={[
          <>
            <Field>Deliverable</Field> — what it is, in the words your reviewers use: &ldquo;Design
            review pack signed off&rdquo;, &ldquo;FMEA&rdquo;, &ldquo;DV report&rdquo;.
          </>,
          <>
            <Field>Required to pass the gate</Field> — on by default. Turn it off for something
            you want tracked but are not prepared to be blocked by; those show an{' '}
            <Field>optional</Field> tag.
          </>,
          <>
            <Field>Owner</Field> and <Field>Due</Field> — who and when. Both optional.
          </>,
          <>
            A link to what the deliverable is evidenced by: a <Field>Part</Field>, a{' '}
            <Field>Document</Field>, a <Field>Requirement</Field> or a <Field>Change</Field>, each
            searched from its own box. The <Field>Linked item</Field> column shows one of them and
            goes straight there, so a gate review is not an exercise in finding the file.
          </>,
        ]}
      />
      <P>
        Each deliverable moves through <Field>Pending</Field>, <Field>In Progress</Field>,{' '}
        <Field>Complete</Field> and <Field>Waived</Field>, changed in place from the status
        dropdown on the row. <Term word="Waived">deliberately excused, not done</Term> — it counts
        as satisfied for the gate, and it is a decision someone made rather than an item that
        quietly disappeared.
      </P>
      <Note>
        Once a gate is passed its deliverables become read-only, and its <Btn>Add deliverable</Btn>{' '}
        and <Btn>Pass gate</Btn> buttons go away. A passed gate is a record of what was signed off,
        so it stops being editable at the moment it becomes a record.
      </Note>

      <H2>Passing a gate</H2>
      <P>
        <Btn>Pass gate</Btn> is on each gate card. It records who passed it and when, and moves the
        next gate from <Field>Not started</Field> to <Field>In Progress</Field>.
      </P>
      <Warn>
        There are exactly two reasons a gate will not pass, and both name the obstacle rather than
        just refusing:
      </Warn>
      <UL
        items={[
          <>
            An earlier gate has not been passed — <Field>Pass gate Design first</Field>. Gates are
            a sequence, not a checklist; you cannot skip ahead.
          </>,
          <>
            Required deliverables are neither complete nor waived —{' '}
            <Field>Blocked by: FMEA, DV report</Field>, naming each one.
          </>,
        ]}
      />
      <P>
        You normally meet both of these before the request is sent: the <Btn>Pass gate</Btn> button
        is disabled while anything is blocking, with the reason in a tooltip —{' '}
        <Field>Pass gate Design first</Field> or{' '}
        <Field>Complete or waive every required deliverable first</Field> — and the gate&rsquo;s
        own header carries a red tag counting the outstanding required deliverables. A gate already
        passed cannot be passed again.
      </P>

      <H3>Reading a gate at a glance</H3>
      <P>
        Each gate card has a coloured rail down its left side matching its state:{' '}
        <Field>Not started</Field>, <Field>In Progress</Field> in blue, <Field>Passed</Field> in
        green, <Field>Blocked</Field> in red. Under the header sit the exit criteria, the target
        date, and — once passed — when and by whom.
      </P>

      <H2>Restricting a project to specific people</H2>
      <P>
        The project page carries an <Field>Access</Field> card. While it is tagged{' '}
        <Field>Open</Field>, everyone your role rules already allow can see the project. Press{' '}
        <Btn>Grant access</Btn> and add the first person or group and the card becomes{' '}
        <Field>Restricted</Field>: from that moment only the listed people and groups — and
        administrators — can see it at all. Remove every grant to open it again.
      </P>
      <P>
        Only someone who can manage access on the project sees the <Btn>Grant access</Btn> button;
        an <Role>ADMIN</Role> always can.
      </P>

      <SeeAlso
        slugs={[
          'requirements-and-traceability',
          'documents-and-the-vault',
          'change-orders',
          'access-groups-and-item-access',
        ]}
      />
    </>
  ),
};
