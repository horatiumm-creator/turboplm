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
  slug: 'substance-compliance',
  title: 'Substance compliance and the assembly roll-up',
  group: 'product',
  summary:
    'Declaring what a part conforms to and what is in it, the shared substance list behind those declarations, and what the roll-up will and will not say about an assembly.',
  keywords: [
    'rohs',
    'reach',
    'svhc',
    'pfas',
    'prop 65',
    'proposition 65',
    'conflict minerals',
    '3tg',
    'tsca',
    'declaration of conformity',
    'material declaration',
    'full material disclosure',
    'fmd',
    'ipc-1752',
    'cas number',
    'ppm',
    'threshold',
    'exemption',
    'annex ii',
    'echa',
    'candidate list',
    'restricted substances',
    'environmental compliance',
    'unknown',
  ],
  appRoutes: ['/parts/:id', '/substances'],
  body: () => (
    <>
      <P>
        The <Btn>Compliance</Btn> tab on a part page holds three things: what has been declared
        about this part, what substances are declared present in it, and the roll-up that walks
        the structure beneath it and answers the only question the feature exists for — can this
        assembly, as it is built, be claimed compliant.
      </P>
      <P>
        <Term word="declaration">
          somebody&rsquo;s recorded answer about one part against one regulation
        </Term>
        . It is a statement with a name and a date on it, not a calculated value. TurboPLM never
        writes one for you and never quietly changes one you have made.
      </P>

      <H2>All six regulations, always listed</H2>
      <P>
        The <Field>Declarations</Field> card has one row per regulation whether or not anybody has
        answered it: RoHS, REACH SVHC, PFAS, Prop 65, Conflict minerals and TSCA. The card header
        says so — <Em>one row per regulation, declared or not</Em>.
      </P>
      <P>
        A fixed list of six is deliberate. A table that only showed the regulations somebody had
        got round to would make a part with one RoHS declaration look finished, and the regulation
        nobody has touched would be invisible rather than outstanding.
      </P>

      <H2>Three states, and two of them are not the same</H2>
      <P>
        The <Field>Status</Field> column can be in one of three conditions, and the difference
        between the last two is the point of the whole screen.
      </P>
      <UL
        items={[
          <>
            <Strong>A recorded answer</Strong> — <Field>COMPLIANT</Field>,{' '}
            <Field>NON_COMPLIANT</Field> or <Field>EXEMPT</Field>. Somebody asked, somebody
            answered, and the <Field>Declared</Field> column says <Em>Yes</Em>.
          </>,
          <>
            <Strong>A stored UNKNOWN</Strong> — the status picker spells out what it means:{' '}
            <Field>UNKNOWN &mdash; we asked and nobody could tell us</Field>. That is a real
            answer. Somebody chased a supplier, got nothing usable, and wrote that down.
          </>,
          <>
            <Strong>No declaration at all</Strong> — the cell reads a quiet, italic{' '}
            <Em>Not declared</Em> and <Field>Declared</Field> says <Em>No</Em>. Nobody has asked.
          </>,
        ]}
      />
      <Note>
        A stored <Field>UNKNOWN</Field> and an absent row roll up identically — both make their
        assembly UNKNOWN — and they are reported separately because they are not the same fact.
        One is a closed conversation with a bad outcome; the other is a conversation nobody has
        started. The work they imply is different: chase the supplier again, or find out who owns
        the part.
      </Note>
      <P>
        A <Role>VIEWER</Role> sees every column and none of the editing controls. Writing a
        declaration needs write access to the part itself, the same gate as the rest of the part
        record.
      </P>

      <H2>Recording a declaration</H2>
      <Steps
        items={[
          {
            title: 'Press Declare on the row for that regulation',
            detail:
              'The button reads Declare while the row is undeclared and Edit once it is not. The modal titles itself after the regulation — "Record the RoHS declaration".',
          },
          {
            title: 'Pick a status',
            detail:
              'Each option says what it means in words. UNKNOWN is on the list on purpose: it records that somebody asked and nobody could tell us, and it is not the same as leaving the regulation undeclared.',
          },
          {
            title: 'Set Declared at',
            detail:
              'The date the answer was given to you, not the date you typed it in. Leaving it empty is allowed and is counted — see the undated count in the roll-up.',
          },
          {
            title: 'Set Expires at if the declaration has a life',
            detail:
              'A supplier declaration that was true for a 2023 build is not evidence about this year. A date in the past is accepted.',
          },
          {
            title: 'Write down who told you, in Notes',
            detail:
              'The field prompts for exactly that: "Who told us, and what did they send?" In six months this is the only thing that will let somebody judge the declaration.',
          },
        ]}
      />
      <P>
        Attach the supplier&rsquo;s letter or certificate as a document and the{' '}
        <Field>Evidence</Field> column links to it by document number. The declaration form itself
        does not edit the attachment; it carries the existing one through unchanged.
      </P>
      <Warn>
        There is one exception, and the modal warns you about it in place: if the evidence document
        attached to a declaration is one <Em>you</Em> cannot read, the form has no identifier to
        send back and saving will detach it — &ldquo;This form cannot carry it through, so saving
        here will detach it. Ask somebody with access to the document to make this edit
        instead.&rdquo; Take that at face value. The alternative is silently throwing away somebody
        else&rsquo;s evidence for a claim.
      </Warn>

      <H3>Expired declarations are reported, never reclassified</H3>
      <P>
        Once <Field>Expires</Field> is in the past, the row is tinted, the date turns red and an{' '}
        <Field>Expired</Field> tag appears beside it. The <Field>Status</Field> column still says
        what was declared.
      </P>
      <P>
        TurboPLM does not flip a lapsed <Field>COMPLIANT</Field> to{' '}
        <Field>NON_COMPLIANT</Field> for you. Doing that would invent a fact rather than report
        one, and the two problems are genuinely different: an expired exemption and an expired
        conformity claim need different people to look at them. The roll-up lists expired
        declarations in their own section and leaves the judgement with you.
      </P>
      <Note>
        A past expiry date is accepted on write for the same reason. Recording a declaration that
        has already lapsed is recording the truth; refusing it only pushes the real state out of
        TurboPLM and into somebody&rsquo;s spreadsheet.
      </Note>

      <H2>Declaring substances present in a part</H2>
      <P>
        The <Field>Declared substances</Field> card is the other half of the record: not what the
        part conforms to, but what is actually in it. Press <Btn>Declare a substance</Btn>.
      </P>
      <UL
        items={[
          <>
            <Field>Substance</Field> — searched from the shared reference list, never typed free
            hand. See below for why.
          </>,
          <>
            <Field>Measured concentration (ppm)</Field> — the figure the supplier gave you. Leave
            it empty when they gave none. <Strong>Empty is not zero.</Strong> Zero is a
            measurement; empty means nobody measured, or nobody said.
          </>,
          <>
            <Field>Exemption code</Field> — the named exemption being relied on, written as the
            regulation writes it. The placeholder shows the shape: <Em>6(c)</Em>.
          </>,
          <>
            <Field>Notes</Field> — anything the next person needs in order to trust the row.
          </>,
        ]}
      />
      <P>
        The table then shows your <Field>Measured (ppm)</Field> beside the reference list&rsquo;s{' '}
        <Field>Threshold (ppm)</Field>, so the comparison is on one line. Both columns show a dash
        where there is no figure, and in both cases the dash carries a tooltip saying what the
        absence means — because the two absences mean different things, and neither of them means
        zero.
      </P>
      <P>
        One declaration per substance per part. A repeat comes back as{' '}
        <Msg>Lead is already declared on this part</Msg>. A second measurement is an edit of the
        first, not a second presence: two rows would double the substance in any report that adds
        them up. <Btn>Remove</Btn> takes the declaration off this part and leaves the entry in the
        reference list alone.
      </P>
      <P>
        An empty table means nothing has been declared. It does not mean nothing is present, and
        the card says so under its own heading.
      </P>

      <H2>The shared Substances list</H2>
      <P>
        <Path>Product &rsaquo; Substances</Path> is the reference list that every substance
        declaration points at. It is the <Link to="/substances">Substances</Link> page in the
        Product section of the rail.
      </P>
      <P>
        It exists for one reason. Two people recording &ldquo;lead&rdquo; on two parts must record
        the <Em>same entry</Em> — same name, same CAS number, same regulation — or their
        declarations cannot be compared, summed or reported together. Free text would give you
        &ldquo;lead&rdquo;, &ldquo;Lead (Pb)&rdquo; and &ldquo;PB&rdquo; in one database, and no
        report could tell you they were the same metal.
      </P>
      <P>
        Each row carries a <Field>Declared on</Field> count of the parts that name it, so you can
        see what an entry is load-bearing for before you touch it.
      </P>

      <H3>Install the standard list</H3>
      <P>
        An <Role>ADMIN</Role> sees <Btn>Install the standard list</Btn> next to{' '}
        <Btn>New substance</Btn>. It writes a canonical starting set, is idempotent — a second run
        reports <Msg>created: 0</Msg> rather than pretending — and the banner names both halves of
        what it did: how many entries it created, and how many were already on file.
      </P>
      <Warn>
        Read the notes that come back with it, because they say what the list is <Em>not</Em>.
        &ldquo;RoHS Annex II is complete. The REACH SVHC entries are a starting point, not the
        candidate list, which is revised twice a year — confirm against ECHA before declaring
        against it.&rdquo; RoHS Annex II is ten entries fixed in law, so it can be shipped
        complete. The SVHC candidate list is around 250 entries and moves every six months;
        shipping a snapshot of it as though it were the list would make an incomplete declaration
        look complete, which is the exact failure this part of the product exists to prevent.
      </Warn>
      <P>
        The same applies to what the entries hold. A threshold is recorded only where the
        regulation states a single ppm figure, and the second note says it plainly: &ldquo;A null
        threshold is not zero: it means the regulation states no single ppm figure, or that this
        list does not record one.&rdquo; Zero would be a stricter claim than the regulation makes.
        A CAS number is recorded only where one exists — a substance <Em>group</Em>, such as PFAS
        or short-chain chlorinated paraffins, covers many compounds and has no single CAS number,
        and inventing one is the error a shared list exists to stop.
      </P>

      <H3>Editing and deleting a reference row</H3>
      <P>
        Two refusals here are worth knowing before you meet them.
      </P>
      <UL
        items={[
          <>
            <Strong>Deleting an entry parts declare</Strong> is refused, and the message names the
            count: <Msg>Lead is declared on 3 parts — remove those declarations first</Msg>. The
            database would cascade the delete through every declaration naming it, so tidying a
            reference list would erase the supplier declarations behind a compliance claim with no
            trace. The count is in the message because &ldquo;it is in use&rdquo; with no number is
            not actionable.
          </>,
          <>
            <Strong>Re-pointing an entry at another regulation</Strong> is refused:{' '}
            <Msg>
              A substance&rsquo;s regulation cannot be changed — Lead is declared on 3 part(s)
              under ROHS. Create a new entry.
            </Msg>{' '}
            Moving the entry would move every declaration already made against it, retroactively
            and silently. The <Field>Regulation</Field> field is disabled on an existing entry for
            that reason.
          </>,
        ]}
      />
      <P>
        Names are unique within a regulation, so the same substance can and should exist once per
        regulation that restricts it. A duplicate is refused with{' '}
        <Msg>Lead is already recorded for ROHS</Msg>.
      </P>

      <H2>The assembly roll-up</H2>
      <P>
        <Btn>Run the roll-up</Btn> at the top of the <Field>Assembly roll-up</Field> card walks the
        structure beneath this part and reports, per regulation, what the assembly as built can
        actually be claimed to be. Nothing is written; this endpoint reports. The button becomes{' '}
        <Btn>Re-run the roll-up</Btn> afterwards, and the result is cleared whenever you change a
        declaration, because the answer on screen would then be about a structure that has moved.
      </P>
      <P>
        The header line tells you what was walked: <Field>Structure walked from revision</Field>{' '}
        with its lifecycle, <Field>Parts examined</Field>, and <Field>Restricted parts</Field>. The
        root is taken at its latest Released revision, or its latest revision if it has never been
        released — the same rule the eBOM tree uses.
      </P>

      <H3>One UNKNOWN contributor makes the assembly UNKNOWN</H3>
      <P>
        This is rule CM1, and it is the reason the screen looks the way it does. An assembly reads{' '}
        <Field>COMPLIANT</Field> only if <Em>every</Em> contributor is <Field>COMPLIANT</Field> or{' '}
        <Field>EXEMPT</Field>. A single <Field>UNKNOWN</Field> makes the whole assembly{' '}
        <Field>UNKNOWN</Field> — not compliant, and not non-compliant.{' '}
        <Field>NON_COMPLIANT</Field> outranks <Field>UNKNOWN</Field>, because a known failure is
        more actionable than an absence.
      </P>
      <P>
        An empty contributor set is <Field>UNKNOWN</Field> as well, not{' '}
        <Field>COMPLIANT</Field>. An assembly nobody has said anything about is not compliant by
        default. The regulation card says it in as many words beside the tag:{' '}
        <Em>not a pass — somebody has not told us</Em>.
      </P>
      <Warn>
        <Strong>UNKNOWN is not a pass.</Strong> &ldquo;Nobody has told us&rdquo; is the most common
        real state in any part master that has not been through a full declaration campaign, and it
        is the state most tools round up to green, because green is what the screen is for. The
        number downstream of this one is a legal statement rather than a figure somebody
        sanity-checks, so this is the one roll-up in TurboPLM where the honest answer is worth an
        unpopular screen. If you want the assembly green, the work is to collect the declarations,
        not to reinterpret the colour.
      </Warn>
      <P>
        Each regulation card shows the counts behind its answer — <Field>Compliant</Field>,{' '}
        <Field>Non-compliant</Field>, <Field>Exempt</Field>, <Field>Unknown</Field>,{' '}
        <Field>of which restricted</Field> — then names the non-compliant contributors and the
        UNKNOWN ones so you have a list to work from rather than a verdict.
      </P>

      <H3>What a declaration covers, and the one place it does not</H3>
      <P>
        Rule CM2. A declaration on a part answers for what is inside that part. A purchased module
        declared RoHS compliant answers for its own internals, and asking its undeclared children
        again would make every bought-in assembly <Field>UNKNOWN</Field> for ever — a screen that
        is always UNKNOWN is a screen nobody reads, which is how CM1 gets switched off in practice.
        So an undeclared leaf contributes <Field>UNKNOWN</Field> only when nothing above it has
        declared for that regulation, and an undeclared assembly never contributes itself; its
        children answer.
      </P>
      <P>
        <Strong>The root part is excluded from that coverage</Strong>, and this is the rule that
        makes the roll-up worth running. The declaration on the part you are standing on is the
        claim under test, not evidence for it. If it covered its own descendants, the answer would
        be circular: declare the top assembly <Field>COMPLIANT</Field> and the roll-up would
        confirm it whatever is or is not known underneath — reached by the most ordinary sequence
        there is, which is to record the conformity claim and then open the roll-up to check it.
      </P>
      <P>
        So declaring the top assembly compliant does not make the roll-up agree. When the two
        disagree, the roll-up says so under the heading{' '}
        <Field>What this roll-up could not do completely</Field>: &ldquo;This part carries its own
        declaration for ROHS, but the structure beneath it does not support it.&rdquo; Your
        declaration is kept exactly as you wrote it. The roll-up reports; it never overwrites.
      </P>
      <P>
        Coverage also cannot erase a declaration beneath it. The walk continues through a declared
        part, so a child declared <Field>NON_COMPLIANT</Field> under a parent declared{' '}
        <Field>COMPLIANT</Field> is still a contributor and still wins. A covering declaration
        answers for what nobody has said anything about; it cannot un-say something that was said.
      </P>

      <H3>Parts you cannot read</H3>
      <P>
        Rule CM3. A part in the structure that your access does not reach is always a contributor,
        always <Field>UNKNOWN</Field>, never descended into, and never covered by an
        ancestor&rsquo;s declaration. It appears as a <Field>Restricted</Field> tag — never a link,
        never a dash — and it is counted in <Field>Restricted parts</Field> and in{' '}
        <Field>of which restricted</Field> on each regulation card, which is a subset of the UNKNOWN
        count.
      </P>
      <P>
        That is why the UNKNOWN list can be shorter than the UNKNOWN count, and the card says so
        underneath: <Em>Restricted contributors are counted above and cannot be named here.</Em> If
        a <Field>COMPLIANT</Field> ancestor could cover a hidden child, an assembly whose
        unreadable child is the non-compliant one would read clean — the one outcome this roll-up
        exists to prevent. When any subtree is restricted, the response says in words that the
        roll-up cannot be read as a complete account of the assembly.
      </P>

      <H3>Dates, and where the walk stops</H3>
      <P>
        Each regulation card ends with <Field>Oldest dated evidence</Field> and{' '}
        <Field>Undated declarations</Field> side by side. They belong together: the oldest date
        describes only the declarations that <Em>carry</Em> a date, so on its own it would read as
        &ldquo;the oldest evidence here&rdquo; when it is nothing of the kind. Expired declarations
        get their own table, with the part, the status as declared and the date it lapsed.
      </P>
      <P>
        Two things stop the walk, and both are announced rather than absorbed. Structure deeper than
        fifteen levels is not expanded, and a cycle in the stored structure stops that branch. In
        either case <Field>What this roll-up could not do completely</Field> lists the reason and a
        red banner appears above everything else: <Em>The walk stopped early — this roll-up is NOT a
        complete account of the assembly.</Em> Parts that were never visited are in no count and no
        list on the screen. An unexpanded node counts as a leaf, and therefore as UNKNOWN, which is
        the fail-closed direction: a structure TurboPLM could not finish reading cannot come out
        compliant because of where the reading stopped.
      </P>
      <Warn>
        Treat the roll-up as what it is: the answer somebody is about to put their name to on a
        declaration of conformity, sent to a customer or a regulator. It is deliberately harder to
        get to green than the equivalent screen in other systems, and every reason it will not go
        green is printed on the page — the UNKNOWN contributors by part number, the restricted
        count, the expired declarations, the notes. Clear those, and the colour follows.
      </Warn>

      <SeeAlso
        slugs={[
          'component-obsolescence',
          'materials-and-what-to-buy',
          'working-with-parts',
          'access-groups-and-item-access',
        ]}
      />
    </>
  ),
};
