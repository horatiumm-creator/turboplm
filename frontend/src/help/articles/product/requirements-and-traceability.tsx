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
  slug: 'requirements-and-traceability',
  title: 'Requirements and the traceability matrix',
  group: 'product',
  summary:
    'Recording what the product has to do, linking each requirement to the parts and documents that satisfy it, and reading the coverage matrix.',
  keywords: [
    'req',
    'specification',
    'spec',
    'shall',
    'coverage',
    'covered',
    'uncovered',
    'verification',
    'acceptance criteria',
    'reqif',
    'doors',
    'matrix',
    'trace',
  ],
  appRoutes: ['/requirements', '/requirements/:id', '/parts/:id'],
  body: () => (
    <>
      <P>
        A requirement is a statement of what the product has to do, kept where the parts are so
        the two can be joined up. <Link to="/requirements">Requirements</Link> is the list;
        the <Btn>Traceability matrix</Btn> tab beside it answers the question the list cannot:
        which of these has anything actually satisfying it?
      </P>

      <H2>Creating a requirement</H2>
      <Steps
        items={[
          {
            title: 'Press New requirement',
            detail: 'Top right of the requirements page. A VIEWER does not get the button.',
          },
          {
            title: 'Write the title and the statement',
            detail:
              'Both are required. The title is a short label; the statement is the requirement itself, up to 4000 characters. The field is prompted with "The system shall…" for a reason.',
          },
          {
            title: 'Set type and priority',
            detail:
              'Type is Functional, Performance, Safety, Regulatory or Interface. Priority runs Low, Medium, High, Critical.',
          },
          {
            title: 'Pick a parent, if this one belongs under another',
            detail:
              'Optional. Search by REQ number or title. Requirements nest as deep as you need.',
          },
          {
            title: 'Add rationale and acceptance criteria',
            detail:
              'Both optional but both worth writing. Rationale is why the requirement exists; acceptance criteria is how it will be verified.',
          },
        ]}
      />
      <P>
        Requirements are numbered automatically — REQ-10001 upwards. The list searches on number
        or title and filters by status and type.
      </P>

      <H3>Parents and children</H3>
      <P>
        A requirement can have a parent and any number of children, which is how a top-level
        statement is decomposed into the specific ones that implement it. The child list is on the
        parent&rsquo;s page. A requirement cannot be its own parent, and it cannot be re-parented
        under one of its own descendants — that is refused with{' '}
        <Field>Setting this parent would create a requirement cycle</Field>.
      </P>

      <H2>The edit gate</H2>
      <Warn>
        A requirement can only be edited while it is <Field>Draft</Field>. Once approved, the
        server refuses changes with{' '}
        <Field>Requirement REQ-10004 is APPROVED and cannot be modified</Field>, and the{' '}
        <Btn>Edit</Btn> button is gone. That is deliberate: a requirement people have designed
        against must not quietly change underneath them.
      </Warn>
      <P>
        The two transitions are one-way and are on the requirement page:
      </P>
      <UL
        items={[
          <>
            <Btn>Approve</Btn> — Draft becomes Approved. The confirmation says what you are
            giving up: approved requirements can no longer be edited.
          </>,
          <>
            <Btn>Mark obsolete</Btn> — Approved becomes Obsolete. It is kept for traceability but
            should no longer be implemented.
          </>,
        ]}
      />
      <P>
        There is no route from Obsolete back to Draft, and none from Draft straight to Obsolete.
        If a draft is wrong, edit it; if it should never have existed, delete it.
      </P>
      <P>
        <Btn>Delete</Btn> only works on a Draft with no children. An approved or obsolete
        requirement is refused, and so is a parent — delete or re-parent its children first. Both
        refusals name the requirement and the reason.
      </P>

      <H2>Linking a requirement to what satisfies it</H2>
      <P>
        The <Field>Linked parts &amp; documents</Field> card takes one target per link: a part, or
        a document. Search for it, then press <Btn>Link part</Btn> or <Btn>Link document</Btn>.{' '}
        <Btn>Remove</Btn> takes a link off again.
      </P>
      <Note>
        Links are not gated by status. You can add and remove them on a Draft, an Approved or an
        Obsolete requirement. Coverage is a fact about the design that carries on changing after
        the requirement text has been frozen, so locking the links with the text would be wrong.
      </Note>
      <P>
        The same part or document cannot be linked twice to one requirement. From the other
        direction, the <Btn>Requirements</Btn> tab on a part page lists every requirement that
        part satisfies, with type and status — useful before you change something.
      </P>

      <H2>The traceability matrix</H2>
      <P>
        The <Btn>Traceability matrix</Btn> tab is the coverage view. Four tiles across the top:
      </P>
      <UL
        items={[
          <>
            <Field>Requirements</Field> — how many there are in total.
          </>,
          <>
            <Field>Approved</Field> — how many have been approved.
          </>,
          <>
            <Field>Covered by parts</Field> — how many have at least one part link, in green.
          </>,
          <>
            <Field>Uncovered</Field> — the rest, in red when it is above zero.
          </>,
        ]}
      />
      <P>
        <Term word="Covered">at least one linked part</Term>. A requirement with only document
        links counts as uncovered: a specification describes the thing, it is not the thing. The
        table below lists every requirement with the parts satisfying it, and uncovered rows are
        tinted and marked <Field>Not covered</Field>, so the gaps are what you see first rather
        than something you have to count.
      </P>
      <P>The matrix covers every requirement — it is not narrowed by the filters on the list tab.</P>

      <H2>ReqIF exchange</H2>
      <P>
        ReqIF is the OMG standard format for moving requirements between tools.{' '}
        <Btn>Export ReqIF</Btn> downloads every requirement you have access to as a ReqIF 1.2
        file, with the parent/child structure expressed as nesting. The search and filters on
        screen do not narrow the export — it is always the whole set.
      </P>
      <P>
        <Btn>Import ReqIF</Btn> reads one back. It is limited to <Role>ADMIN</Role> and{' '}
        <Role>ENGINEER</Role> accounts; a <Role>VIEWER</Role> can export but not import. Choose a{' '}
        <Field>.reqif</Field> or <Field>.xml</Field> file up to 25 MB and press{' '}
        <Btn>Import</Btn>. Requirements the file matches to existing ones are updated and the rest
        are created.
      </P>
      <Warn>
        The result panel reports four numbers: Created, Updated, Skipped and{' '}
        <Field>Attributes dropped</Field>. The last one matters. Other requirements tools carry
        fields TurboPLM has nowhere to put, and those values are discarded rather than stored. The
        count is the only trace of that, and it is gone once you close the dialog — so read it,
        and keep the original file if you need those fields.
      </Warn>

      <SeeAlso
        slugs={[
          'working-with-parts',
          'documents-and-the-vault',
          'projects-and-phase-gates',
          'building-the-ebom',
        ]}
      />
    </>
  ),
};
