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

export const article: HelpArticle = {
  slug: 'build-units-genealogy-and-recall',
  title: 'Build units, as-built records and recall',
  group: 'manufacturing',
  summary:
    'Record what was actually built — serials and lots — what went into each one, how it differs from the design, and which shipped units contain a suspect lot.',
  keywords: [
    'serial number',
    'lot',
    'batch',
    'as built',
    'genealogy',
    'traceability',
    'recall',
    'where consumed',
    'deviation',
    'substitution',
    'work order',
    'unit',
  ],
  appRoutes: ['/build-units', '/build-units/:id', '/traceability'],
  body: () => (
    <>
      <P>
        The eBOM says what should be built. A build unit says what was. Everything under{' '}
        <Path>Manufacturing &rsaquo; Build Units</Path> is a record of real hardware: the serial or
        lot code on it, the revision it was built to, and the units that went inside it.
      </P>
      <P>There are two kinds, and they are the same sort of record:</P>
      <UL
        items={[
          <>
            <Term word="Serial">
              one physical object. Its quantity is exactly 1 and the field is locked to it
            </Term>
            .
          </>,
          <>
            <Term word="Lot">
              a batch, with a quantity greater than zero. A lot can be split across several parents
              until it is used up
            </Term>
            .
          </>,
        ]}
      />
      <P>
        Because both are one kind of record, a trace does not care which it walks through: a lot of
        cells inside a pack inside a vehicle is one chain.
      </P>

      <H2>Creating a build unit</H2>
      <P>
        <Btn>New build unit</Btn> on <Link to="/build-units">the build units list</Link> opens the
        form.
      </P>
      <Steps
        items={[
          {
            title: 'Pick the kind, and the quantity if it is a lot',
            detail:
              'A serial is fixed at quantity 1. A lot needs a quantity — that is the size of the batch, and it is the ceiling on how much of it can be consumed later.',
          },
          {
            title: 'Leave Identifier blank unless you have one to type',
            detail:
              'Blank generates the next number: SN-10001 upwards for serials, LOT-10001 upwards for lots. Serials and lots draw from separate runs. A typed identifier must be unique — a clash is refused with "Identifier SN-10042 is already in use".',
          },
          {
            title: 'Choose the part, then the revision it is built to',
            detail:
              'Only released revisions are offered. If the picker says the part has no released revision yet, that part cannot be built to yet — release a revision first.',
          },
          {
            title: 'Add notes if they are worth keeping',
            detail: 'Work order, cell, operator. Free text.',
          },
        ]}
      />
      <Note>
        The revision you choose is not decoration. It is the baseline the deviation report compares
        the finished unit against, so building to the wrong revision makes every later comparison
        wrong. Building to an unreleased revision is refused outright, with &ldquo;Cannot build to
        C: it is IN_WORK&rdquo;.
      </Note>

      <H2>The status of a unit</H2>
      <P>A unit moves through these states, using the buttons on its own page:</P>
      <UL
        items={[
          <>
            <Term word="In Progress">
              the unit is being built. This is the only state in which its as-built record can be
              changed
            </Term>
            .
          </>,
          <>
            <Term word="Completed">
              <Btn>Complete</Btn> stamps the built date and freezes the as-built record
            </Term>
            .
          </>,
          <>
            <Term word="Shipped">
              <Btn>Ship</Btn> stamps the shipped date. A shipped unit can no longer be edited at all
            </Term>
            .
          </>,
          <>
            <Term word="Scrapped">
              <Btn>Scrap</Btn>, available from In Progress or Completed
            </Term>
            .
          </>,
        ]}
      />
      <P>
        <Btn>Reopen</Btn> takes a Completed unit back to In Progress and clears its built date,
        which is how you correct an as-built record you have already closed.
      </P>
      <Warn>
        Two refusals to know about. Reopening is refused once a parent has consumed the unit —
        &ldquo;Cannot reopen: SN-10005 is already built into SN-10011&rdquo; — because changing what
        is inside it would invalidate that parent&rsquo;s record. And scrapping cannot be undone
        through the app: there is no transition out of Scrapped, so a mistake there is permanent
        data.
      </Warn>
      <P>
        Editing the identifier, quantity or notes stops once the unit is Shipped or Scrapped;
        the <Btn>Edit</Btn> button disappears and the server answers &ldquo;SN-10005 is SHIPPED and
        cannot be modified&rdquo;. Reducing a lot&rsquo;s quantity below what parents have already
        drawn from it is refused too, and the message says how much is already consumed.
      </P>

      <H2>Recording what went into it</H2>
      <P>
        The <Path>As-built record</Path> card is the list of units consumed by this one.{' '}
        <Btn>Add consumed unit</Btn> appears only while the parent is In Progress.
      </P>
      <UL
        items={[
          <>
            <Field>Unit consumed</Field> — search by serial or lot code. Only Completed and Shipped
            units are offered: you cannot build something into a product before it is itself
            finished. Forced through anyway, the server answers &ldquo;LOT-10004 is IN_PROGRESS and
            cannot be consumed&rdquo;.
          </>,
          <>
            <Field>Quantity consumed</Field> — how much of it went in. For a lot this draws down its
            remaining balance.
          </>,
          <>
            <Field>eBOM line satisfied</Field> — which line of the design this consumption covers.
            Leave it blank to record an unplanned consumption.
          </>,
        ]}
      />
      <P>These are the refusals you will meet, and what each one means:</P>
      <UL
        items={[
          <>
            &ldquo;SN-10011 is COMPLETED — reopen it to change the as-built record&rdquo;. The
            parent is finished. Reopen it, add the line, complete it again.
          </>,
          <>
            &ldquo;SN-10004 is already built into SN-10009&rdquo;. One physical object is in one
            place. If it really came back out, remove it from the other parent first — or record
            the removal as a service part swap.
          </>,
          <>
            &ldquo;Cannot consume 5 of LOT-10002: only 3 of 10 remains&rdquo;. A lot can be split
            across many parents, but not beyond its own quantity.
          </>,
          <>
            &ldquo;LOT-10002 is already recorded on SN-10011 — remove that line first&rdquo;. One
            line per child on a parent; change the existing line rather than adding a second.
          </>,
          <>
            &ldquo;Recording this consumption would create a genealogy cycle&rdquo;. The unit you
            are consuming already contains this one, somewhere further down.
          </>,
        ]}
      />
      <Note>
        Leaving <Field>eBOM line satisfied</Field> blank is allowed on purpose. What is being
        recorded is reality, and reality sometimes includes a part nobody planned. It shows in the
        table as an unplanned line, and in the deviation report as Unplanned.
      </Note>

      <H3>Substitutions are worked out for you</H3>
      <P>
        If the unit you picked is of a different part from the one on the eBOM line you pointed at,
        the line is flagged as a substitution automatically — you never set that flag yourself. The
        modal warns before you save (&ldquo;Recorded as a substitution: P-10044 in place of
        P-10012&rdquo;) so the tag is not a surprise afterwards.
      </P>

      <H2>Genealogy</H2>
      <P>
        The <Path>Genealogy</Path> card shows what went into this unit, several levels down, as an
        expandable tree. Each row is a consumed unit with its part, the quantity consumed and its
        current status. The walk stops at fifteen levels; a row that has more underneath it than
        the walk reached is tagged &ldquo;depth limit — not expanded&rdquo;.
      </P>
      <P>
        The reverse view is on the unit&rsquo;s header, under <Path>Consumed by</Path>: the parents
        this unit went into.
      </P>

      <H2>As-built versus as-designed</H2>
      <P>
        The <Path>As-built vs as-designed</Path> card compares the as-built record against the eBOM
        of the revision the unit was built to. One row per part, worst first:
      </P>
      <Note>
        The <Path>Planned</Path> figure is the eBOM quantity multiplied by the unit&rsquo;s own
        quantity. For a serial that multiplier is 1, so nothing changes; for a lot of 10 assemblies
        a line of 4 per assembly is expected to have drawn 40. Record what the whole lot consumed,
        not what one of them did, or every row reads Qty mismatch.
      </Note>
      <UL
        items={[
          <>
            <Term word="Qty mismatch">
              planned and built quantities differ. A shortfall counts here even when an alternate
              was involved, so a short build cannot hide behind a substitution
            </Term>
            .
          </>,
          <>
            <Term word="Missing">on the eBOM, never consumed</Term>.
          </>,
          <>
            <Term word="Unplanned">consumed, not on the eBOM</Term>.
          </>,
          <>
            <Term word="Substituted">
              an approved alternate of the planned part was used. Reported distinctly, not as a
              defect — the plan was met, just not with the first-choice part
            </Term>
            .
          </>,
          <>
            <Term word="Match">planned and built agree</Term>.
          </>,
        ]}
      />
      <P>
        Only an approved alternate of the planned part reads as Substituted. A swap to anything
        else reads as two rows — the planned part Missing, the fitted part Unplanned —
        with the <Path>Stood in for</Path> column naming the link between them, so the pair reads as
        one event rather than two unrelated defects.
      </P>
      <P>
        The <Path>Nonconformances</Path> card at the foot of the page lists quality records raised
        against this unit, so its build history and its quality history sit on one screen.
      </P>

      <H2>Tracing forward: the recall question</H2>
      <P>
        Genealogy answers &ldquo;what is in this unit&rdquo;.{' '}
        <Link to="/traceability">Traceability</Link> answers the opposite question, which is the one
        that matters when a lot turns out to be bad: what did this end up inside, and how much of it
        has left the building.
      </P>
      <Steps
        items={[
          {
            title: 'Pick the suspect serial or lot',
            detail: 'One search box at the top of the page, by identifier.',
          },
          {
            title: 'Read the shipped count first',
            detail:
              'Shipped units containing this one is the large figure. Red means those units are out of your hands and someone has to act on them; green means nothing has left. The three tiles beside it — Units affected, Still in-house, Already scrapped — break the same set down into what you can still stop and what is already written off.',
          },
          {
            title: 'Work from the Shipped units to act on table',
            detail:
              'Copy identifiers puts the whole list on your clipboard, ready to paste into a recall or customer notice.',
          },
          {
            title: 'Use the full forward trace for the rest',
            detail:
              'Every unit the suspect one ended up in, nearest first. Levels up is how many consumptions away it is; How it got in spells out the chain, and top level marks the units nothing else contains.',
          },
        ]}
      />
      <P>Two answers that are not tables, and are easy to misread:</P>
      <UL
        items={[
          'A unit that was shipped without ever being built into anything gets a warning rather than a trace — it went out on its own, so the recall set is that unit itself.',
          'A unit that has not been consumed anywhere and has not shipped gets an empty state, which means exactly what it says: nothing to chase.',
        ]}
      />

      <H2>Who can do this</H2>
      <P>
        A <Role>VIEWER</Role> can read every screen here but cannot create a unit, record a
        consumption or change a status. On a unit&rsquo;s own page the reason is written out
        (&ldquo;An engineer account is needed to build or change this unit&rdquo;); on the list the{' '}
        <Btn>New build unit</Btn> button is not shown at all. Where item-level access has
        been applied to a unit, someone without write access to that unit is refused with
        &ldquo;You do not have write access to this build unit&rdquo; even though they can see it.
      </P>

      <SeeAlso
        slugs={[
          'service-and-as-maintained',
          'quality-ncrs-and-capas',
          'process-plans-and-the-mbom',
        ]}
      />
    </>
  ),
};
