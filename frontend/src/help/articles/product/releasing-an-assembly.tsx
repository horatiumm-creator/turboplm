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
  Role,
  SeeAlso,
  Steps,
  Strong,
  Term,
  UL,
  Warn,
} from '../../prose';

export const article: HelpArticle = {
  slug: 'releasing-an-assembly',
  title: 'Releasing an assembly',
  group: 'product',
  summary:
    'Why an assembly can only be released from the bottom up, how to see everything blocking a release at once, and how to release a whole structure in dependency order.',
  keywords: [
    'release',
    'release readiness',
    'readiness',
    'blocker',
    'advisory',
    'cascade',
    'release cascade',
    'dependency order',
    'topological',
    'bottom up',
    'unreleased children',
    'child parts',
    'release plan',
    'all or nothing',
    'in review',
  ],
  appRoutes: ['/parts/:id'],
  body: () => (
    <>
      <P>
        Releasing a single part is one button: <Btn>Approve &amp; release</Btn> on a revision that
        is In Review. Releasing an <Em>assembly</Em> is a different problem, because a revision
        cannot be released while any part on its BOM lacks a released revision. The structure has
        to go out from the bottom upwards.
      </P>
      <P>
        That rule is not a sequencing preference. A released assembly is a statement that this
        exact set of parts, at these exact revisions, is what suppliers and production should
        build. An assembly released over children that are still in work would be a statement
        about parts that can still change underneath it, which is no statement at all.
      </P>
      <P>
        Two screens on the part page deal with the consequences. <Btn>Check release readiness</Btn>{' '}
        tells you everything standing in the way of releasing <Em>this</Em> revision.{' '}
        <Btn>Release with children</Btn> works out the order for the whole structure and runs it.
      </P>
      <Note>
        <Btn>Check release readiness</Btn> is offered while the revision is In Work as well as In
        Review, which is the point: find out what will block the release <Em>before</Em> submitting
        it, not after. <Btn>Release with children</Btn> appears only on an In Review revision that
        is not managed by an active change order. A <Role>VIEWER</Role> sees neither.
      </Note>

      <H2>Check release readiness</H2>
      <P>
        The release runs a chain of gates and each one refuses as soon as it fails, so the only way
        to learn what is wrong is to try, read one refusal, fix it and try again. On an assembly
        with forty children that is a morning. This screen lists them all at once.
      </P>
      <P>
        The header is the answer: either <Field>Revision B is ready to release</Field>, or{' '}
        <Field>Revision B cannot be released yet — 3 things in the way</Field>. Below it,{' '}
        <Path>Blocking</Path> holds the things that will refuse the release, <Path>Worth knowing</Path>{' '}
        holds the things that will not, and <Path>About this check</Path> carries the notes about
        what the check covered. <Btn>Re-check</Btn> runs it again after you have fixed something.
      </P>

      <H3>Ready means it will actually succeed</H3>
      <P>
        This is the whole value of the screen and the one thing that can really break it. A
        readiness check that says ready and then refuses is worse than no check at all, because
        people stop reading it after the first time it lies.
      </P>
      <P>
        So every blocker is computed from the <Strong>same source</Strong> as the gate it mirrors —
        the same signature manifest, the same change-order lookup, the same child-revision test —
        never from a second implementation that could drift. Each blocker carries the gate&rsquo;s
        own sentence, so the screen and the refusal cannot describe one condition in two different
        ways. Nothing checks automatically that the two agree — they stay in step only because
        they read the same source.
      </P>
      <Note>
        Reading this report changes nothing about the revision, with one deliberate exception: the
        signature check voids any signature whose content has changed since it was given. That is
        what stops a stale signature satisfying a gate. A cheaper check that did not void would let
        this screen report &ldquo;signatures complete&rdquo; on a manifest the release is about to
        void and refuse.
      </Note>

      <H3>The six blockers</H3>
      <UL
        items={[
          <>
            <Field>You cannot release this</Field> — write access, which is two gates rather than
            one. A <Role>VIEWER</Role> (and a read-scoped API key, which acts as one) is refused
            before the part&rsquo;s own grants are even consulted (<Msg>Viewers have read-only
            access, so you cannot release this revision</Msg>); then the part&rsquo;s grants apply
            (<Msg>You do not have write access to this part, so you cannot release it</Msg>).
          </>,
          <>
            <Field>Wrong state</Field> — release requires In Review:{' '}
            <Msg>Revision B is IN_WORK (release requires IN_REVIEW)</Msg>. From In Work the remedy
            is to submit it for review first.
          </>,
          <>
            <Field>The stage does not allow releases</Field> — the part is in a{' '}
            <Link to="/help/part-stages">stage</Link>, such as Retired, where revisions cannot be
            released. Move the part to another stage first.
          </>,
          <>
            <Field>Managed by a change order</Field> —{' '}
            <Msg>Revision is managed by ECN-1004 (IN_REVIEW) — progress the change through the
            ECN</Msg>. A revision under a change order is released by releasing the change order,
            not around it.
          </>,
          <>
            <Field>Signatures outstanding</Field> —{' '}
            <Msg>Signatures outstanding for: Engineering approval, Quality approval</Msg>, with each
            outstanding meaning listed as a tag. Each needs a valid signature from somebody who
            satisfies it.
          </>,
          <>
            <Field>Child parts are not released</Field> —{' '}
            <Msg>Cannot release: 3 child parts without a released revision</Msg>, with the offending
            part numbers listed as links. This is the one that sends you to{' '}
            <Btn>Release with children</Btn>.
          </>,
        ]}
      />
      <Warn>
        A child part you have no access to still blocks the release — it must, or whether a release
        succeeds would depend on who was looking. It is shown as <Field>Restricted</Field> with no
        link, counted in the notes, and somebody who can see it has to deal with it. The same is
        true of a change order you cannot see: it still governs the revision, and filtering it out
        of this report would promise a release that is about to be refused.
      </Warn>

      <H3>Advisories never block</H3>
      <P>
        <Term word="blocker">something that will refuse the release today</Term>.{' '}
        <Term word="advisory">something worth knowing that will not</Term>. They are separate lists,
        drawn differently, and the distinction is load-bearing: inflate an advisory into a blocker
        and you teach people that blockers are negotiable, which is the one impression this screen
        cannot afford to give.
      </P>
      <P>Four things are reported and none of them touch the answer:</P>
      <UL
        items={[
          <>
            <Field>Components the manufacturer has stopped standing behind</Field> — a source marked
            NRND, end-of-life or obsolete.
          </>,
          <>
            <Field>Declared non-compliant</Field> — a part here is declared NON_COMPLIANT for at
            least one regulation.
          </>,
          <>
            <Field>No compliance declaration</Field> —{' '}
            <Msg>2 parts here have no compliance declaration at all — nobody has said anything
            about them, which is not the same as compliant</Msg>. An assembly nobody has declared
            anything about is not compliant by default, and this wording is deliberate about saying
            so.
          </>,
          <>
            <Field>Approved waivers on this part</Field> —{' '}
            <Msg>1 approved waiver on this part: WVR-10001. A waiver permits a departure from the
            released design — check it still describes what you are releasing.</Msg>
          </>,
        ]}
      />
      <P>
        Whether an end-of-life component or an undeclared substance <Em>should</Em> stop a release
        is a decision this product does not make for anybody, and the notes say exactly that:{' '}
        <Msg>Advisories never block a release. Whether an end-of-life component or an undeclared
        substance should stop one is a decision this product does not make for you.</Msg>
      </P>
      <Warn>
        The compliance and obsolescence signals here cover <Strong>this part and its direct
        children only</Strong>, and the notes say so. The assembly roll-up walks the whole structure
        and is the authoritative answer — one UNKNOWN contributor deep in the tree makes the whole
        assembly UNKNOWN, and this cheap signal will not find it. A cheap signal that states its
        scope is honest; the same signal presented as the whole answer is not.
      </Warn>

      <H2>Release with children</H2>
      <P>
        <Btn>Release with children</Btn> builds a plan for the whole structure under this revision
        and releases it in one go. The modal is titled{' '}
        <Field>Release BRK-114 and everything under it</Field>, and the plan is the screen: a table
        of steps in the order they will run, indented by depth so the shape of the structure is
        visible in the order.
      </P>
      <Steps
        items={[
          {
            title: 'Press Release with children',
            detail: 'On an In Review revision, beside Approve & release.',
          },
          {
            title: 'Read the plan',
            detail:
              'One row per part that needs releasing, deepest first, children before parents. Each row shows the revision it would release, its lifecycle, and either Ready or the reason it cannot run.',
          },
          {
            title: 'Check the notes',
            detail:
              'They carry the restricted count, whether the walk was truncated, and the statement that nothing is submitted or signed on your behalf.',
          },
          {
            title: 'Press Release N revisions',
            detail:
              'Disabled unless every step is clear. The count on the button is the number of revisions it is about to release.',
          },
        ]}
      />
      <P>
        Parts that already have a released revision are not steps; they are counted below the table
        instead (<Field>4 parts in this structure already have a released revision and are not
        listed</Field>). The root is always a step even when an older revision of it is released,
        because you asked to release <Em>this</Em> revision. If there is nothing at all to do, the
        modal says <Field>Nothing to release</Field>.
      </P>

      <H3>The order is the feature, not a convenience</H3>
      <P>
        The steps are a topological order of the parts in the structure: deepest first, every child
        before its parent. A part reached by two routes keeps its deepest level, because the order
        has to satisfy every path through the structure.
      </P>
      <P>
        A plan in the wrong order is not slower, it is one that cannot run — releasing a parent
        before its children is precisely what the release gate forbids. Hand-walking the tree and
        taking a refusal when the order is wrong is the thing this replaces.
      </P>

      <H3>All or nothing</H3>
      <P>
        Every planned release happens in one transaction. If any step is blocked, nothing is
        released at all, and the notes say why:{' '}
        <Msg>2 of 7 steps cannot run. The cascade is all or nothing, so nothing is released until
        every step is clear — a half-released assembly is the state this exists to avoid.</Msg>
      </P>
      <P>
        The plan is rebuilt inside the run rather than taken from what is on your screen — a plan
        from five minutes ago must not decide what gets released now — and the child rule is
        re-checked per step inside the transaction. A revision that moved since the plan was built
        stops the cascade instead of being released from a stale decision.
      </P>

      <H3>It never submits and never signs</H3>
      <Warn>
        A cascade does not submit a revision for review and does not sign one on anybody&rsquo;s
        behalf. A revision reaches In Review because somebody decided it was ready, and it is
        released because the people named in the signature manifest said so. Both are human acts
        with a name attached, and a tool that quietly performed either would be forging the one
        output of this product that must not be forgeable.
      </Warn>
      <P>So a step that is not ready is reported and left alone:</P>
      <UL
        items={[
          <>
            <Field>Not in review</Field> —{' '}
            <Msg>Revision B is IN_WORK. A cascade only releases revisions already in review —
            submitting one is a decision with somebody&rsquo;s name on it, so it is left to a
            person.</Msg> A part with no revisions at all reports{' '}
            <Msg>This part has no revisions at all.</Msg>
          </>,
          <>
            <Field>Signatures outstanding</Field> —{' '}
            <Msg>Signatures outstanding for: Quality approval.</Msg> Go and get them.
          </>,
          <>
            <Field>Stage does not allow releases</Field> — the part is in a stage where revisions
            cannot be released.
          </>,
          <>
            <Field>No write access</Field> —{' '}
            <Msg>You do not have write access to this part.</Msg>
          </>,
          <>
            <Field>Managed by a change order</Field> —{' '}
            <Msg>Managed by ECN-1004 — progress the change through the ECN.</Msg>
          </>,
          <>
            <Field>Restricted</Field> — see below.
          </>,
        ]}
      />
      <P>
        The notes repeat it in the server&rsquo;s own words, on every plan:{' '}
        <Msg>Nothing here is submitted for review or signed on your behalf. Both are decisions with
        a person&rsquo;s name on them.</Msg>
      </P>

      <H3>A restricted part makes the plan un-runnable</H3>
      <Warn>
        A part in the structure you have no access to appears as a step marked{' '}
        <Field>Restricted</Field>, and it makes the whole plan un-runnable rather than being quietly
        assumed fine. Assuming a part nobody here can read needs nothing would produce a plan that
        stops partway with a refusal nobody predicted. The step reads{' '}
        <Msg>This part is restricted. The release gate will still require it to have a released
        revision, so somebody with access has to deal with it.</Msg>
      </Warn>
      <P>
        A restricted part is also not descended into, so the plan cannot be read as a complete
        account of the assembly, and a note says so. If the walk stopped early for depth, that is a
        note too: <Msg>The walk stopped early, so there may be parts below what is listed
        here.</Msg>
      </P>

      <H2>A working order</H2>
      <P>
        For an assembly of any size, the sequence that wastes least time is: open{' '}
        <Btn>Check release readiness</Btn> while the revision is still In Work, clear the blockers it
        lists, submit for review, collect signatures, then open <Btn>Release with children</Btn> and
        look at the plan before pressing anything. The readiness check tells you about <Em>this</Em>{' '}
        revision; the plan tells you about the structure. Between them there is nothing left to find
        out by trial and error.
      </P>
      <P>
        Advisories are worth a read on the way past, even though they stop nothing. The{' '}
        <Link to="/obsolescence">obsolescence report</Link> and the{' '}
        <Link to="/waivers">waiver register</Link> are the full versions of two of them.
      </P>

      <SeeAlso
        slugs={[
          'lifecycle-and-the-edit-gate',
          'electronic-signatures',
          'building-the-ebom',
          'waivers',
        ]}
      />
    </>
  ),
};
