import type { HelpArticle } from '../../types';
import {
  Btn,
  Field,
  H2,
  H3,
  Link,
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

/**
 * Sources for every claim below:
 *   backend/src/routes/ecns.ts          — reviewer assignment, decisions, the approve gate,
 *                                         the submit reset, the workflow guard on approve
 *   backend/src/routes/workflows.ts     — template rules, instantiation, task decisions
 *   frontend/src/pages/EcnDetail.tsx    — Reviewers card, Approval workflow card, submit modal
 *   frontend/src/pages/WorkflowsAdmin.tsx — the template builder and its labels
 *   frontend/src/pages/MyWork.tsx       — the two cards at the top of My Work
 */
export const article: HelpArticle = {
  slug: 'reviews-and-approval-workflows',
  title: 'Reviews and approval workflows',
  group: 'changes',
  summary:
    'Two ways to get a change order approved — a flat list of reviewers or a multi-step workflow — and how to tell which one a change order is running.',
  keywords: [
    'reviewer',
    'sign-off',
    'signoff',
    'approval',
    'approver',
    'routing',
    'route',
    'ecn',
    'template',
    'step',
    'task',
    'serial approval',
    'parallel approval',
    'request changes',
  ],
  appRoutes: ['/ecns/:id', '/admin/workflows', '/my-work'],
  body: () => (
    <>
      <P>
        A change order does not approve itself. Someone has to say yes, and TurboPLM has two
        ways of asking. A change order runs one or the other, never both, and which one it runs
        is decided at the moment it is submitted for review.
      </P>
      <UL
        items={[
          <Term word="Flat reviewers">
            a list of people, all asked at once, all of whom must approve before the change order
            can be approved. No order, no stages.
          </Term>,
          <Term word="An approval workflow">
            an ordered set of steps defined in advance by an administrator. Step 2 does not begin
            until step 1 is complete, and the final approval approves the change order itself.
          </Term>,
        ]}
      />

      <H2>Telling which one is running</H2>
      <P>
        Look at the card between the action buttons and <Path>Affected parts</Path> on the change
        order. If it is headed <Path>Reviewers</Path>, the change order is on flat reviewers. If
        it is headed <Path>Approval workflow</Path> — with a status tag and the template name
        beside it — a workflow is in charge, and the reviewers card is not shown at all.
      </P>
      <Note>
        Once a change order has ever run a workflow, the workflow card stays on the page even
        after that workflow has finished or been rejected, so you can still read who decided
        what. Submitting again without picking a template clears a finished workflow and brings
        the reviewers card back.
      </Note>

      <H2>Flat reviewers</H2>
      <H3>Assigning them</H3>
      <P>
        <Btn>Add reviewer</Btn> on the <Path>Reviewers</Path> card is available while the change
        order is in Draft or In Review, so a reviewer can still be added after the change order
        has gone out for review. Pick a person and they are notified straight away, with a link
        back to the change order.
      </P>
      <P>
        With no reviewers assigned the card says so: "No reviewers assigned — the ECN can be
        approved directly. Add reviewers to require their sign-off." That is not a warning, it is
        the rule. A change order with an empty reviewer list can be approved by anyone who can
        write to it.
      </P>
      <UL
        items={[
          'Adding the same person twice is refused with "User is already a reviewer".',
          'A read-only account cannot be a reviewer: "Viewers cannot approve — Sam Reed is a read-only user". They could never record a decision, so the change order would be stuck at the approve gate for ever.',
          'Once the change order is Approved, Released or Cancelled the reviewer list is frozen — "ECN ECN-10001 is APPROVED and cannot be modified".',
        ]}
      />

      <H3>Recording your decision</H3>
      <P>
        While the change order is In Review, a reviewer sees a panel at the foot of the{' '}
        <Path>Reviewers</Path> card headed "Your review", with{' '}
        <Field>Review comment (optional)</Field> and two buttons: <Btn>Approve</Btn> and{' '}
        <Btn>Request changes</Btn>. Requesting changes shows in the table as "Changes requested";
        it does not, by itself, move the change order anywhere. It records that you are not
        satisfied and blocks the approve gate below.
      </P>
      <P>
        Only the person the review belongs to can decide it — anyone else is refused with "Only
        the assigned reviewer can decide", including an administrator. Decisions are only taken
        while the change order is In Review; before or after that you get "ECN ECN-10001 is DRAFT
        — decisions are made while it is IN_REVIEW". You may change your mind as often as you
        like while it is still In Review: deciding again overwrites your previous decision and
        comment. Each decision notifies whoever created the change order.
      </P>

      <H3>The approve gate</H3>
      <Warn>
        As soon as there is at least one reviewer, <Btn>Approve</Btn> is refused until every one
        of them has approved: "Cannot approve: reviews outstanding for: Dana Ellis, Sam Reed".
        The message names everyone who is not on Approved — those who have not answered and
        those who requested changes alike. Chase them, or remove a reviewer who is no longer
        relevant.
      </Warn>
      <P>
        A reviewer can be removed with <Btn>Remove</Btn> in the table, but only while their
        decision is still Pending and only while the change order is in Draft or In Review; a
        decided review is part of the record and is kept — "A decided review cannot be removed".
      </P>

      <H3>What happens when it goes back to Draft</H3>
      <P>
        <Btn>Reject</Btn> on the change order sends it back to Draft with everything intact. When
        it is submitted again, every review is reset to Pending and the decision dates are
        cleared, but the comments are kept — so the second round starts from scratch while
        whoever raised a concern can still see what they wrote. Every reviewer is notified again.
      </P>

      <H2>Approval workflows</H2>
      <P>
        A workflow is worth setting up when the same route runs every time: engineering, then
        quality, then manufacturing. It gets the order right, tells each group when it is their
        turn, and takes the approval decision out of the hands of whoever happens to be looking
        at the change order.
      </P>

      <H3>Defining a template</H3>
      <P>
        Templates live under <Path>Admin &rsaquo; Workflows &rsaquo; Change approvals</Path>, a page only an{' '}
        <Role>ADMIN</Role> can open. The table shows each template's name, description, an
        active switch, the step summary and how many change orders have used it.
      </P>
      <Steps
        items={[
          {
            title: (
              <>
                Click <Btn>New template</Btn> and give it a <Field>Name</Field>
              </>
            ),
            detail:
              'Required, at most 100 characters, and unique across the organisation — a duplicate is refused with A workflow template named "Standard ECN approval" already exists. The name is what people pick from when they submit a change order, so name it after the route, not the department.',
          },
          {
            title: (
              <>
                Click <Btn>Add step</Btn> and type into <Field>Step name</Field>
              </>
            ),
            detail:
              'A template needs at least one step. The up and down arrows on each row move it; the position is the order the steps run in, and the bin icon removes one.',
          },
          {
            title: <>Choose how many approvals the step needs</>,
            detail:
              'Any one approves — the first person to approve completes the step and the rest are marked Skipped. All must approve — every person on the step has to approve before it completes.',
          },
          {
            title: (
              <>
                Say who the step is for: <Field>Assign by role</Field>,{' '}
                <Field>Assign specific users</Field>, or both
              </>
            ),
            detail:
              'A step needs at least one of the two. A role means everyone holding that role when a change order is submitted, which keeps the template correct as people join and leave; named people are for the individual whose sign-off is the point.',
          },
        ]}
      />
      <P>
        A step cannot be assigned to <Role>VIEWER</Role>, by role or by name: read-only accounts
        cannot approve, so the step would never complete. The role list still offers Viewer and
        the user list still offers read-only people — it is the save that refuses, with "Viewers
        cannot approve — a step role must be ENGINEER or ADMIN", or, for a named person, "Viewers
        cannot approve — remove: Sam Reed".
      </P>

      <H3>Attaching one to a change order</H3>
      <P>
        <Btn>Submit for review</Btn> opens a small dialog with one choice. The default is "No
        workflow — flat reviewers"; the other options are the active templates. Pick one and{' '}
        <Btn>Submit</Btn>, and the workflow starts in the same instant the change order becomes
        In Review.
      </P>
      <P>
        Every task for every step is created at submission, not one step at a time. That is
        deliberate: the whole route is visible from the start, so anyone can see who is going to
        be asked and in what order, and the people on step 3 can read the change order before it
        reaches them. Only step 1 is notified.
      </P>
      <P>Three refusals happen at this moment rather than later:</P>
      <UL
        items={[
          'A step that resolves to nobody — a role nobody holds, and no named users — stops the submission with Workflow step "Quality sign-off" resolves to no users. Fix the template first — a step nobody can complete would strand the change order in review.',
          'Someone on the template who has since been made read-only: Workflow template "Standard ECN approval" assigns read-only users (Sam Reed) who cannot approve — update the template first.',
          'A template that has been deactivated since the list was loaded: Workflow template "Standard ECN approval" is not active.',
        ]}
      />

      <H3>Doing your bit</H3>
      <P>
        The <Path>Approval workflow</Path> card shows the steps across the top and a table of
        every task beneath: the step, the person, their decision, their comment and when they
        decided. When a task is yours and it is your step's turn, a panel appears headed "Your
        approval — step 2: Quality sign-off", with a comment box and <Btn>Approve</Btn> and{' '}
        <Btn>Request changes</Btn>.
      </P>
      <P>
        The panel is the only way to act, and it appears under narrow conditions, all of which
        the server re-checks:
      </P>
      <UL
        items={[
          'The task is yours — "Only the assigned user can decide this task". A colleague on the same step cannot cover for you, and neither can an administrator.',
          'Your step is the current one — "This task is for step 2; the workflow is on step 1". Approving ahead of your turn is not possible.',
          'The task has not been decided — "This task is already APPROVED".',
          'The workflow is still running and the change order is still In Review.',
        ]}
      />
      <P>
        Approving completes your step if the rule allows it, and the workflow moves on and
        notifies the next step. Approving the last step approves the change order itself: the
        workflow is marked Completed, the change order becomes Approved with your name against
        it, and the creator and everyone who held a task is notified.
      </P>
      <Warn>
        Requesting changes on any task ends the whole workflow immediately. The workflow is
        marked Rejected and the change order drops back to Draft — not to the previous step.
        Approvals already given on earlier steps do not survive; submitting again starts the
        route from step 1. That is the intended severity: a rejection means the change itself
        needs rework, not that one signature is missing.
      </Warn>
      <Note>
        The final approval still enforces the ordinary rule that every affected part must have a
        working revision. If one does not, the last approver is refused with "Cannot approve: no
        working revision for: P-10004 — the change owner must start the change before final
        approval". That is a message for the change owner, not the approver: they need{' '}
        <Btn>Start change</Btn> on the row before the workflow can finish.
      </Note>

      <H3>While a workflow is running</H3>
      <P>
        The ordinary <Btn>Approve</Btn> button on the change order stops working: it is refused
        with "Cannot approve: approval is managed by workflow Standard ECN approval". The
        workflow owns that decision. <Btn>Reject</Btn> and <Btn>Cancel ECN</Btn> still work and
        cancel the running workflow along with the change order's own transition.
      </P>

      <H3>Changing a template later</H3>
      <P>
        A template's name, description and active switch can be changed at any time. Its steps
        cannot be replaced while any change order is mid-flow on it — the save is refused with a
        409 saying the template has running workflow instances and its steps cannot be changed.
        Running instances keep the steps they started with, so the alternative would be moving
        the goalposts under a review that is already under way. Build the new route as a second
        template instead.
      </P>
      <P>
        A template that has ever been used cannot be deleted either: the refusal reads that the
        template has workflow instances and to deactivate it instead. Turn the active switch off
        and the template disappears from the submit dialog for new change orders, while the
        history of the ones that used it stays readable.
      </P>

      <Note>
        The Approvals table on <Btn>Print notice</Btn> is the flat reviewer list only. Workflow
        task decisions are not carried onto the notice, so a change order approved through a
        workflow with no reviewers assigned prints "No reviewers assigned." there. Where a signed
        paper record is the point, the electronic signature block does print, with printed name,
        role, date and method.
      </Note>

      <H2>Finding what is waiting on you</H2>
      <P>
        <Link to="/my-work">My Work</Link> opens with the two cards that matter here, both with a
        count badge: "Workflow tasks waiting on you" — your pending tasks whose step is the
        current one — and "Reviews waiting on you", your pending flat reviews on change orders
        that are In Review. Both link straight to the change order. Assignments and step
        advances also arrive as notifications on the bell in the header.
      </P>

      <H2>When something is refused</H2>
      <UL
        items={[
          '409 "Cannot approve: reviews outstanding for: …" — the named reviewers have not approved. This gate applies only when the change order has no workflow.',
          '409 "Cannot approve: approval is managed by workflow …" — use the workflow card, not the Approve button.',
          '403 "Only the assigned reviewer can decide" / 403 "Only the assigned user can decide this task" — a decision belongs to one person and cannot be recorded on their behalf.',
          '409 "This task is for step 2; the workflow is on step 1" — wait for your step.',
          '409 "Viewers cannot approve — …" — a read-only account cannot be a reviewer or a step assignee. An ADMIN can change the role under Admin › Users.',
          '403 "Administrator access required" — workflow templates are managed by administrators only. Reading them is open to everyone.',
          '409 "The workflow was changed concurrently — reload and try again" — someone decided at the same moment. Reload; nothing was half-applied.',
        ]}
      />

      <SeeAlso slugs={['change-orders', 'change-requests']} />
    </>
  ),
};
