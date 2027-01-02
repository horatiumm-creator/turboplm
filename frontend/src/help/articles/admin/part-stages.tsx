import type { HelpArticle } from '../../types';
import { Btn, Em, Field, H2, H3, Link, Note, P, Path, Role, SeeAlso, Steps, Term, UL, Warn } from '../../prose';

/**
 * Sources: CONTRACTS.md "Part stages" (PS1-PS12); backend/src/lib/partStages.ts (every rule and
 * the wording of each check); backend/src/routes/partStages.ts (what a track may not contain);
 * frontend/src/components/PartTracksAdmin.tsx and components/part/StageRow.tsx (the labels).
 */
export const article: HelpArticle = {
  slug: 'part-stages',
  title: 'Part stages: the steps a part goes through',
  group: 'admin',
  summary:
    'How to define the stages a part or product goes through over its life, and what it must pass before each one.',
  keywords: [
    'workflow',
    'lifecycle',
    'life cycle',
    'stage gate',
    'gate',
    'phase',
    'maturity',
    'prototype',
    'pilot',
    'production',
    'end of life',
    'retire',
    'approval',
    'checklist',
    'track',
    'status',
  ],
  appRoutes: ['/admin/workflows', '/parts', '/parts/:id'],
  body: () => (
    <>
      <P>
        A revision is In Work, In Review, Released or Obsolete. That describes one version of the
        design. It does not say whether the product itself is a prototype or has been in production
        for ten years. Stages say that: they belong to the part, and carry on across all its
        revisions.
      </P>
      <P>
        Nothing changes until an administrator creates a track. A part that is not on a track has
        no stage, and everything about it works as it always did.
      </P>

      <H2>Setting up a track</H2>
      <P>
        A <Term word="track">an ordered list of stages.</Term> You can have several, for example one
        for products and a shorter one for purchased parts. Go to{' '}
        <Link to="/admin/workflows">Admin → Workflows</Link>, tab <Path>Part stages</Path>. This
        needs <Role>ADMIN</Role>.
      </P>
      <Steps
        items={[
          {
            title: (
              <>
                Choose <Btn>Use the standard track</Btn> or <Btn>New track</Btn>
              </>
            ),
            detail: 'The standard track is a starting point; change anything in it before saving.',
          },
          {
            title: (
              <>
                Choose categories under <Field>Parts that start on it</Field>
              </>
            ),
            detail:
              'New parts in them begin at the first stage, however they are created: by hand, from a CAD assembly or by an import. So does an existing part when its category is changed to one of them, unless it is already on a track or has a released or obsolete revision. Each category belongs to one track.',
          },
          { title: 'Name the stages and put them in order' },
          {
            title: (
              <>
                For each stage after the first, add what a part needs <Em>before it may enter</Em>
              </>
            ),
          },
        ]}
      />

      <H3>Checks</H3>
      <P>
        Checks are answered by TurboPLM from what is already recorded. Each is either{' '}
        <Btn>Must pass</Btn> or <Btn>Warn only</Btn>.
      </P>
      <UL
        items={[
          'A revision is released.',
          'Every BOM child is released.',
          'Required attributes are filled in.',
          'A document of a given kind is attached to the part or its latest revision.',
          'Compliance is declared for a regulation: compliant, or exempt with an exemption that has not expired.',
          'No open NCRs on the part, its revisions or units built from it.',
        ]}
      />
      <H3>Approvals</H3>
      <P>
        An approval names a role, particular people, or both, and needs any one of them or all of
        them. Several approvals run in order. Viewers cannot approve.
      </P>
      <H3>Two settings on each stage</H3>
      <UL
        items={[
          <>
            <Field>Revisions can be released</Field>. Clear it for a stage such as Retired. No
            revision of the part can then be released, whether on its own, with its assembly, or
            through a change order.
          </>,
          <>
            <Field>Reachable from any earlier stage</Field>. Parts normally go one stage at a time.
            Set this for a stage a part may jump to, again such as Retired.
          </>,
        ]}
      />

      <H2>Adding the parts you already have</H2>
      <P>
        Creating a track does not touch existing parts. The list shows{' '}
        <Btn>Add existing parts</Btn> with how many there are; choose the stage to put them at.
        Checks are not run. Parts already on a track are left alone. To place parts at different
        stages, use <Btn>Set stage</Btn> on each part.
      </P>

      <H2>Moving a part</H2>
      <P>
        The stage is at the top of the part page. Anyone who can edit the part can move it. If
        something is missing, the row says how many things, and <Btn>Details</Btn> lists them.
      </P>
      <UL
        items={[
          'With no approvals, the part moves straight away.',
          'With approvals, the request goes to the approvers. They are notified, it appears in their My Work, and they decide on the part page.',
          'You are not asked to approve your own request, unless nobody else can.',
          <>
            <Btn>Withdraw</Btn> takes a request back. The person who asked can do it, or an
            administrator.
          </>,
          <>
            <Btn>Move back</Btn> returns to an earlier stage and needs a reason. Nothing is checked.
            Only an administrator can move a part back from a stage where releases are not allowed to
            one where they are.
            Going back also withdraws a waiting request, so it needs the person who asked, or an
            administrator.
          </>,
        ]}
      />
      <Note>
        Checks run when the move is requested and again when the last approval is given. If one has
        failed in between, the approval is kept. Put the problem right and press the move button
        again; nobody has to approve twice.
      </Note>
      <P>
        Recalling or obsoleting a revision does not move the part. Its stage stays, and{' '}
        <Btn>Details</Btn> lists what is not met.
      </P>

      <H2>When a part is stuck</H2>
      <P>
        An administrator can use <Btn>Set stage</Btn> to put a part at any
        stage of any track, or take it off. No checks are run, a reason is required, and the move is
        recorded in the part&rsquo;s history with their name.
      </P>

      <H2>Changing a track later</H2>
      <P>
        Rename, reorder and add stages freely; parts stay where they are. A request already waiting
        keeps the approvers it was sent to. Checks are always the ones on the stage now, so a check
        you add also applies to a request that is waiting.
      </P>
      <Warn>
        A stage that holds parts, or that a part is waiting to enter, cannot be removed. Nor can a
        track that holds parts. Switch a track off instead: new parts stop starting on it, and the
        parts already on it carry on.
      </Warn>

      <SeeAlso
        slugs={[
          'lifecycle-and-the-edit-gate',
          'managing-a-release',
          'reviews-and-approval-workflows',
          'custom-attributes',
        ]}
      />
    </>
  ),
};
