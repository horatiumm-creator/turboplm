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
  slug: 'service-and-as-maintained',
  title: 'Service records and the as-maintained configuration',
  group: 'manufacturing',
  summary:
    'What is in a unit now, after it left the factory: repairs, upgrades, inspections, warranty claims, and the part swaps that rewrite a unit’s genealogy.',
  keywords: [
    'service',
    'repair',
    'upgrade',
    'inspection',
    'warranty',
    'decommission',
    'field',
    'maintenance',
    'swap',
    'replacement',
    'as maintained',
    'rma',
    'technician',
  ],
  appRoutes: ['/service', '/service/:id', '/build-units/:id'],
  body: () => (
    <>
      <P>
        A build unit records what left the factory. A unit in the field then keeps changing:
        motors get replaced, boards get upgraded, something comes back under warranty. Service
        records are where that is written down, and they are the only sanctioned way to change the
        contents of a unit that has already been finished.
      </P>
      <P>
        <Term word="As built">the configuration the unit shipped with</Term>.{' '}
        <Term word="As maintained">what is inside it now</Term>. The gap between the two is the
        list of part swaps recorded against it.
      </P>

      <H2>Raising a service record</H2>
      <P>
        <Btn>Raise service record</Btn> on <Link to="/service">the Service page</Link> opens the
        form. Records are numbered SVC-10001 upwards.
      </P>
      <UL
        items={[
          <>
            <Field>Serviced unit</Field> — search by serial or lot code. Only units that are
            Completed or Shipped are offered, because you do not service something that was never
            finished.
          </>,
          <>
            <Field>Kind</Field> — Repair, Upgrade, Inspection, Warranty claim or Decommission. It
            defaults to Repair and it is what the list filters on, so pick the one somebody
            searching would pick.
          </>,
          <>
            <Field>Reported</Field> — when the problem was reported, not when you are typing.
            Leaving it blank stamps now.
          </>,
          <>
            <Field>Technician</Field> — who is doing the work. Naming somebody sends them a
            notification that they are the technician on the record.
          </>,
          <>
            <Field>Title</Field> — what was reported, in one line. Required.
          </>,
          <>
            <Field>Description</Field> — symptoms, findings, context.
          </>,
        ]}
      />
      <P>
        Picking a unit that is still In Progress, or one that has been scrapped, is refused with
        &ldquo;SN-10005 is IN_PROGRESS — only a COMPLETED or SHIPPED unit can be serviced&rdquo;.
        The picker will not offer those units in the first place; the message is what you get if
        the unit&rsquo;s status moved while the form was open.
      </P>
      <P>
        <Btn>Edit</Btn> on the record adds the two links that matter later:{' '}
        <Field>Nonconformance</Field>, because a field failure is often a quality record too, and{' '}
        <Field>ECN</Field>, because an upgrade is usually implementing a change order. Both show as
        links in the header details once set.
      </P>

      <H2>The status of a record</H2>
      <Steps
        items={[
          {
            title: 'Start work',
            detail: 'Open → In Progress. The work has begun.',
          },
          {
            title: 'Close',
            detail:
              'From Open or In Progress. A closed record can no longer be edited and takes no further swaps.',
          },
          {
            title: 'Cancel',
            detail:
              'From Open or In Progress. Keeps the record and the swaps already made, but stops the work — for a call-out that turned out to be nothing.',
          },
          {
            title: 'Reopen',
            detail: 'From Closed or Cancelled, back to Open, clearing the closed date.',
          },
        ]}
      />
      <P>
        Editing a closed record is refused with &ldquo;SVC-10004 is CLOSED and cannot be
        modified&rdquo;, and both closing and cancelling stop new swaps. Reopen the record if the
        job turns out not to be finished.
      </P>
      <Note>
        A cancelled record is equally final on the server, but the page still offers{' '}
        <Btn>Edit</Btn> on one. Saving from it comes back with &ldquo;SVC-10004 is CANCELLED and
        cannot be modified&rdquo;. Reopen the record first if there is really something to change.
      </Note>

      <H2>Part swaps</H2>
      <P>
        The swaps are the point of the record. <Btn>Record swap</Btn> on the{' '}
        <Path>Part swaps</Path> card asks for four things:
      </P>
      <UL
        items={[
          <>
            <Field>Removed unit</Field> — what came out. The picker offers only what is currently
            inside the serviced unit, read from its genealogy at the moment you open the modal.
          </>,
          <>
            <Field>Installed unit</Field> — what went in. Only Completed units are offered: a
            shipped unit is somebody else&rsquo;s product, and an in-progress one is not finished
            being built.
          </>,
          <>
            <Field>Position</Field> — free text, and worth filling in: &ldquo;left motor&rdquo;
            reads better in six months than a serial number does.
          </>,
          <>
            <Field>Reason</Field> — why the part was swapped. Required.
          </>,
        ]}
      />
      <P>
        At least one side is required. A swap that neither removes nor installs anything is not an
        event, and is refused with &ldquo;A swap must remove a unit, install a unit, or
        both&rdquo;. Recording only an installed unit is an addition; recording only a removed unit
        is a strip-out.
      </P>

      <H3>What committing a swap actually does</H3>
      <P>
        It rewrites the as-built graph. The removed unit&rsquo;s line is deleted and the installed
        unit&rsquo;s line is created in the same place, so the unit&rsquo;s genealogy and its
        service history can never disagree — which is the whole reason swaps exist rather than
        letting people edit a finished unit&rsquo;s as-built record directly.
      </P>
      <UL
        items={[
          'The replacement is attached where the removed part hung, not at the top. Replacing a cell inside a pack inside a vehicle leaves the cell inside the pack.',
          'The whole recorded consumption comes out. A swap has no quantity field, so it moves exactly what the deleted line held.',
          'The replacement inherits the eBOM line the removed part satisfied. A like-for-like replacement therefore stays a planned consumption and the unit’s deviation report keeps reading Match; fitting a different part flags the new line as a substitution, in the same way the factory as-built record does.',
        ]}
      />
      <P>These are the refusals, and what each one is protecting:</P>
      <UL
        items={[
          <>
            &ldquo;SN-10021 is not part of SN-10011&rdquo;. You can only remove something that is
            inside the serviced unit right now. Containment counts at any depth, so a cell inside a
            pack inside a vehicle can be swapped on the vehicle&rsquo;s record.
          </>,
          <>
            &ldquo;LOT-10002 is recorded in 3 places inside SN-10011 — raise the service record
            against the sub-assembly it came out of&rdquo;. The same lot sits in several
            sub-assemblies and the record cannot say which one was touched. Raise the record
            against the sub-assembly instead, where that lot appears once.
          </>,
          <>
            &ldquo;SN-10030 is SHIPPED and cannot be installed&rdquo;. Only a Completed unit can be
            fitted.
          </>,
          <>
            &ldquo;SN-10030 is already built into SN-10012&rdquo;. One physical object is in one
            place; take it out of the other unit on its own service record first.
          </>,
          <>
            &ldquo;Cannot consume 5 of LOT-10002: only 3 of 10 remains&rdquo;. A lot cannot be
            drawn beyond its own quantity.
          </>,
          <>
            &ldquo;Recording this consumption would create a genealogy cycle&rdquo;. The unit you
            are fitting already contains the one you are fitting it into.
          </>,
        ]}
      />

      <H3>The removed unit is not scrapped</H3>
      <P>
        A part that comes out stays Completed. Its as-built line is gone, so it is free to be
        fitted somewhere else — which is what actually happens to a working part pulled for
        access, or to a module swapped out for bench testing.
      </P>
      <Warn>
        Nothing you type in <Field>Reason</Field> changes the removed unit&rsquo;s status, whatever
        the hint on that field suggests. This is on purpose: scrapping cannot be undone through the
        app, and reading intent out of prose once wrote off working hardware on the standard
        phrasing &ldquo;removed for bench test, no fault found&rdquo;. If the part really is scrap,
        scrap it deliberately from its own build unit page.
      </Warn>

      <H3>Deleting a swap</H3>
      <P>
        <Btn>Delete</Btn> on a swap row is a reversal, not a row delete: the installed unit is
        detached and the removed one is put back where it was. It is available only while the
        record is Open or In Progress, and it undoes only what that swap did.
      </P>
      <P>Two cases where the reversal is refused rather than guessed at:</P>
      <UL
        items={[
          <>
            A swap that removed a part but installed nothing in its place cannot be reversed — the
            position it came out of is not recorded anywhere once the line is gone.
            The message says what to do instead: record a new swap that installs it.
          </>,
          <>
            A swap whose installed unit has since been moved, or which now appears in several
            places inside the serviced unit, cannot be identified any more. The as-built record
            changed after the swap, so put it right with a new swap rather than by unwinding an
            old one.
          </>,
        ]}
      />

      <H2>Reading the as-maintained configuration</H2>
      <P>
        A swap takes effect immediately, so the <Path>Genealogy</Path> card on the unit&rsquo;s own
        page is always the current configuration — what is inside it now, not what shipped. The{' '}
        <Path>As-built vs as-designed</Path> card on the same page keeps comparing that against the
        eBOM of the revision the unit was built to, which is how a field replacement with a
        different part shows up as a substitution long after the unit left the factory.
      </P>
      <P>
        The <Path>Part swaps</Path> card carries a link labelled &ldquo;as maintained&rdquo; that
        goes to the serviced unit&rsquo;s page. What you get there is the current genealogy, as
        above — the change log is not on that page, so read the history where it is written down.
      </P>
      <P>
        The history that explains how it got there is the swaps themselves. To read a single
        unit&rsquo;s service history, use the <Field>Any unit</Field> filter on{' '}
        <Link to="/service">the Service page</Link> — the last of the four filters, searched by
        serial or lot code — and you get every record raised against that unit, with its swap
        count, kind, status and dates.
      </P>
      <Note>
        A service record is a write against the unit it names, not just a note about it. Where
        item-level access has been applied to a build unit, raising a record, moving its status or
        recording a swap all need write access to that unit.
      </Note>

      <H2>Who can do this</H2>
      <P>
        A <Role>VIEWER</Role> can read service records and their swaps but cannot raise a record,
        change one or record a swap; both the list and the detail page say so.
      </P>

      <SeeAlso slugs={['build-units-genealogy-and-recall', 'quality-ncrs-and-capas']} />
    </>
  ),
};
