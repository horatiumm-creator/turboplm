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
  SeeAlso,
  Steps,
  Strong,
  Term,
  UL,
  Warn,
} from '../../prose';

export const article: HelpArticle = {
  slug: 'managing-a-release',
  title: 'Managing a release: effective dates, recalls and records',
  group: 'product',
  summary:
    'Dating a release so it takes effect later, withdrawing one that should never have happened, naming the replacement for a retired part, and printing what a revision was on the day it went out.',
  keywords: [
    'effective date',
    'effective from',
    'phase in',
    'phase-in',
    'cut in',
    'cut-in date',
    'future dated',
    'not yet in force',
    'which revision do i build',
    'recall',
    'recall a release',
    'withdraw',
    'un-release',
    'unrelease',
    'undo a release',
    'released by mistake',
    'reason',
    'superseded',
    'supersession',
    'superseded by',
    'replacement part',
    'what to buy instead',
    'retired part',
    'release record',
    'as released',
    'as-released bom',
    'released by',
    'who released it',
    'restricted',
  ],
  appRoutes: ['/parts', '/parts/:id'],
  body: () => (
    <>
      <P>
        A release is the strongest statement this product makes: <Em>this</Em> design, at{' '}
        <Em>this</Em> revision, is what suppliers and production should build. This article is about
        the things that happen around that statement rather than at it — dating it to take effect
        later, moving that date when the plan slips, withdrawing a release that should never have
        happened, pointing a retired part number at whatever replaced it, and reading back what a
        revision actually was on the day it went out.
      </P>
      <P>
        All of them live on the part page, beside the <Field>Revision</Field> selector and on the
        part&rsquo;s own details. None of them change how a release is made — that is{' '}
        <Btn>Approve &amp; release</Btn>, covered in{' '}
        <Link to="/help/releasing-an-assembly">Releasing an assembly</Link>.
      </P>

      <H2>Releasing with an effective date</H2>
      <P>
        Releasing offers an <Field>Effective from</Field> date. Leave it empty and the release is in
        force the moment you press the button, which is how every release worked before this
        existed. Fill it in and you have <Term word="phased the change in">released the revision
        now, and told the shop floor to carry on with the current one until that date</Term>.
      </P>
      <Warn>
        A future date does not mean the revision is provisional, pending or still being worked on.
        It is <Strong>released</Strong> — approved, signed, frozen, final, and no longer editable,
        exactly like any other released revision. What the date changes is only{' '}
        <Em>which revision answers the question &ldquo;what do I build today&rdquo;</Em>: until it
        arrives, that is still the previous release. Those are two different facts about the same
        revision, and reading the first as the second is how a change gets built a quarter early.
      </Warn>
      <P>
        So a part with rev B released and in force and rev C released from the first of next month
        reads as rev B everywhere work actually happens — the parent assemblies that use it, the
        drawing somebody prints, the BOM the shop floor is issued. On the first of next month, with
        nothing else changed by anybody, it reads as rev C.
      </P>
      <P>
        A date in the <Em>past</Em> is accepted and simply means in force now. Backdating a release
        to the day the decision was really taken is legitimate record-keeping, and refusing it would
        only push people into recording a date that is wrong or none at all.
      </P>
      <Note>
        One case behaves differently on purpose. A future-dated release with{' '}
        <Strong>nothing released behind it</Strong> — the first release this part has ever had —
        is shown as the part&rsquo;s revision anyway, with its date, because the alternative is a
        part that reads as having no released design at all. &ldquo;Released, not in force until
        the 14th&rdquo; is a state this product can describe; &ldquo;this part has never been
        released&rdquo; would be untrue.
      </Note>

      <H2>Changing or clearing the date</H2>
      <P>
        Plans slip, and a cut-in date is a plan. The <Field>Effective from</Field> date on a
        released revision can be moved later, brought forward, or cleared altogether — clearing it
        means the release is in force now.
      </P>
      <Steps
        items={[
          {
            title: 'Open the released revision',
            detail:
              'The date is editable only while the revision is Released. A draft has no release to date, and the attempt is refused quoting the state the revision is actually in.',
          },
          {
            title: 'Pick a new date, or clear the field',
            detail:
              'Clearing it is the way to say "bring this into force now" without touching anything else about the revision.',
          },
        ]}
      />
      <P>
        This is deliberately the one thing about a released revision that can still be edited.
        Everything describing the design — the BOM, the process plan, the change note — is
        frozen, and must be. An effective date is not the design; it is a decision about when the
        design takes over, and without a way to move it the only routes out of a mistyped date
        would be a recall or a whole new revision for a change nobody made.
      </P>
      <Note>
        The date it had before is kept with the change in the{' '}
        <Link to="/activity">activity log</Link>, against your name and the moment, because
        &ldquo;what was this before somebody moved it&rdquo; is exactly the question a mistyped
        cut-in date gets opened for.
      </Note>
      <P>
        Moving the date does not reach back into assemblies that were already released: what a
        released assembly contained is a record of the past, and that did not change. Every
        resolution from now on follows the new date, which is the point of moving it.
      </P>

      <H2>Recalling a release</H2>
      <P>
        <Btn>Recall release</Btn> takes a released revision back to In Work. It is for a{' '}
        <Strong>release that should never have happened</Strong> — the wrong row approved, a BOM
        that was half-edited, a signature collected against the wrong revision. The mistake is
        corrected in place, and the part&rsquo;s history stops claiming two deliberate releases
        where there was one and an accident.
      </P>

      <H3>It is not the same as marking obsolete</H3>
      <P>
        <Btn>Mark obsolete</Btn> retires a release that really happened: the design was built, it
        served its purpose, something newer took over. The record of it stays, because it is a
        record of something true. A recall says the release itself was an error. They are not two
        ways of doing the same thing, and reaching for the wrong one leaves either a mistake
        preserved as history or a real release erased from it.
      </P>

      <H3>A reason is required</H3>
      <P>
        You cannot recall without saying why, in up to two thousand characters. The reason is kept
        with the change in the <Link to="/activity">activity log</Link>, against your name and the
        moment — expand the row there to read it back. So write it for the person who asks in a
        year, not for the dialog: a recall with no explanation is indistinguishable from the
        mis-click it is recording.
      </P>

      <H3>What the recall undoes</H3>
      <UL
        items={[
          'The release date and the name of whoever released it, which described a release that no longer stands.',
          'The effective date, if there was one — a cut-in date for a withdrawn release is a date on which nothing happens.',
          'The child revisions this revision’s own BOM lines were frozen to, so the structure follows its children again like any other In Work revision. Releasing it again freezes them afresh, from what the children are then.',
        ]}
      />

      <H3>Once anything depends on the release, it is refused</H3>
      <P>
        A recall rewrites a revision. It cannot rewrite the assembly that contains it or the unit
        somebody shipped — so the moment something outside the revision has taken the release as
        settled fact, the recall is refused. Five things count, and the refusal lists{' '}
        <Strong>every one that applies at once</Strong> rather than making you clear them one
        request at a time with a bad release left standing:
      </P>
      <UL
        items={[
          'Something was built to it. A serial or a lot built to the revision is physical evidence that the release was acted on, which settles the question: it was not a mistake.',
          'A released or retired assembly contains it at that revision. That pin is the record of what the assembly was built from, and un-releasing underneath it would leave a released assembly pointing at a draft.',
          'A baseline captured it. A baseline is somebody’s "this is what we agreed", taken against a release; it must not end up citing a draft.',
          'It is the outcome of a change order that has been approved or released. The change order says this revision is what the change produced.',
          'A newer revision of the part has already been released. The shop floor has moved on, and reopening the one it replaced would leave two editable revisions with no answer to which is current.',
        ]}
      />
      <P>
        The message names them together, in those terms:{' '}
        <Msg>Cannot recall revision B: it is pinned into assemblies that were released: ASM-1002
        rev A; 2 build units were built to it</Msg>.
      </P>
      <Warn>
        There is no acknowledgement, no override and no administrator who can force it through. If
        the recall is refused, the route forward is a <Strong>new revision</Strong>: revise the
        part, correct the design there, and release that — through a change order, and with a
        nonconformance where product was already built to the bad release. The release stays in the
        history because it genuinely happened and things downstream were built on it.
      </Warn>
      <Note>
        An assembly you have no access to still blocks a recall and is named{' '}
        <Field>Restricted</Field> — it must, or whether a recall succeeded would depend on who was
        looking. Build units are counted and never named, for the same reason. Somebody with
        access has to deal with what you cannot see.
      </Note>
      <P>
        If another system hears about releases through a webhook, it hears about this too: a recall
        raises an event of its own, because an ERP or an MES that acted on the release has the
        revision marked live somewhere TurboPLM cannot reach. Worth confirming the downstream system
        actually acted on it — the subscription is set up in{' '}
        <Link to="/help/api-keys-webhooks-and-email">API keys, webhooks and email delivery</Link>.
      </P>

      <H2>Superseding: what to buy instead</H2>
      <P>
        An obsolete part used to answer &ldquo;do not use this&rdquo; and nothing else. The question
        people are actually asking is <Em>what do I buy instead</Em>, and the answer used to live in
        somebody&rsquo;s head or in a spreadsheet. The replacement is recorded on the part itself,
        where the person asking is already looking.
      </P>
      <Warn>
        This is a property of the <Strong>part number</Strong>, not of a revision, and that
        distinction is the one worth getting right. Obsoleting rev A while rev B is released
        replaces nothing — B <Em>is</Em> the replacement, and the revision list already says so.
        Supersession is for when the part number itself stops being the thing to buy, and filling
        it in on every routine retirement would bury the one case it exists for.
      </Warn>
      <P>Two places to set it, and both exist for a reason:</P>
      <UL
        items={[
          <>
            As part of marking the last revision obsolete — the signpost is written in the same
            breath as the retirement, rather than in a second action somebody might never get
            round to.
          </>,
          <>
            On the part afterwards, from <Btn>Set replacement</Btn> (<Btn>Change replacement</Btn>{' '}
            once one is set), where the fields are <Field>Replaced by</Field> and{' '}
            <Field>Why that part replaces this one</Field>. The replacement is often chosen weeks
            after the part was retired, and a pointer at the wrong part has to be correctable.
            Clearing the field removes it entirely.
          </>,
        ]}
      />
      <P>
        Below it, once a replacement is chosen, <Field>Why that part replaces this one</Field> is
        free text for whatever the reader needs to know: the footprint is different, the
        replacement needs a new fixture, use up existing stock first. The note annotates the
        replacement, so there has to be a replacement for it to annotate.
      </P>

      <H3>Chains are normal</H3>
      <P>
        A part superseded by B, with B later superseded by C, is a chain this product is happy to
        hold. Nothing quietly rewrites the first pointer to C — what replaced what is the record,
        and flattening it would destroy the lineage. Following the chain to its end is the
        reader&rsquo;s job, and it terminates: a part cannot be superseded by itself, nor by
        anything that leads back round to it. Those are refused outright, naming the hop that would
        close the loop, because &ldquo;what do I buy instead&rdquo; has to have a last answer.
      </P>

      <H3>Restricted does not mean nothing</H3>
      <Warn>
        Where the replacement is a part you have no access to, the pointer reads{' '}
        <Field>Restricted</Field> with no link. That means <Em>this part was replaced, by
        something you cannot see</Em> — not that nothing replaced it. The instruction to stop
        using this part number still stands, and somebody with access can tell you what to use.
        The note beside it is not restricted and is often enough to go on.
      </Warn>

      <H2>The release record</H2>
      <P>
        <Btn>Release record</Btn> on a released revision prints what that revision{' '}
        <Strong>was at the moment it was released</Strong>. It is the document to attach to a
        customer submission, a first-article inspection or an audit question, and{' '}
        <Btn>Export CSV</Btn> takes the same content away as a file.
      </P>
      <P>It carries:</P>
      <UL
        items={[
          'The part and the revision, the release date, and the effective date if the release was phased in.',
          'Who released it, and separately who raised the revision. These are allowed to be different people, and often are.',
          'The bill of materials as released — see below.',
          'The signatures: each one’s meaning, the printed name, how it was given and when, including any that were later voided.',
          'The documents linked to the revision, and the change order it was released through, where it was released through one.',
        ]}
      />

      <H3>As released, not as it is today</H3>
      <P>
        This is the whole point of the record and the thing to understand about it. Each BOM line
        shows the child revision that line was <Em>frozen to</Em> when the assembly was released —
        not what that child resolves to now.
      </P>
      <P>
        So an assembly released in March, whose bracket was revised and released again in June,
        keeps saying rev A of the bracket. Today&rsquo;s BOM on the part page says rev B. Both are
        correct and they answer different questions: the part page says what you would build today,
        the release record says what was released in March and what was built to it. A record that
        re-resolved would quietly rewrite itself every time a child moved on, which would make it
        useless as evidence of anything.
      </P>
      <Note>
        A child part you have no access to keeps its row — with its quantity and find number —
        and loses its number and name. Documents you cannot open are counted rather than listed.
        A printed record is not a way around item-level access.
      </Note>

      <H3>Two things the record says about itself</H3>
      <UL
        items={[
          <>
            <Strong>How many lines were not recorded.</Strong> An empty or short table has two
            completely different meanings — the assembly genuinely had nothing in it, or the
            revision was released before TurboPLM froze child revisions at all. Only that count
            separates &ldquo;this is the structure that was released&rdquo; from &ldquo;the
            structure was never recorded&rdquo;, and taking the second for the first claims far
            more than the record can support.
          </>,
          <>
            <Strong>The notes at the foot.</Strong> They say what this record could not state
            completely: an unnamed releaser on a revision released before that was recorded,
            restricted children, counted documents. A blank where a name should be is never filled
            in with a guess.
          </>,
        ]}
      />
      <Note>
        The record is available only while the revision is Released. After a recall it stops being
        offered, because the release it described was withdrawn — and a printable document headed
        &ldquo;release record&rdquo; would be read as current by whoever was handed it.
      </Note>

      <SeeAlso
        slugs={[
          'releasing-an-assembly',
          'lifecycle-and-the-edit-gate',
          'electronic-signatures',
          'baselines-and-bom-compare',
        ]}
      />
    </>
  ),
};
