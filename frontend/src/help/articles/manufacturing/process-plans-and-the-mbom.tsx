import type { HelpArticle } from '../../types';
import { Btn, Field, H2, H3, Note, P, Path, SeeAlso, Steps, Term, UL, Warn } from '../../prose';

export const article: HelpArticle = {
  slug: 'process-plans-and-the-mbom',
  title: 'Process plans and the mBOM',
  group: 'manufacturing',
  summary:
    'Turn an eBOM into a sequence of operations that consume material, with scrap allowances, and read the comparison that shows where the two structures disagree.',
  keywords: [
    'routing',
    'router',
    'operation',
    'work centre',
    'work center',
    'scrap',
    'consumable',
    'manufacturing bom',
    'engineering bom',
    'reconciliation',
    'setup time',
    'run time',
  ],
  appRoutes: ['/parts/:id'],
  body: () => (
    <>
      <P>A part carries two parts lists in this tool, and they are separate structures on purpose.</P>
      <UL
        items={[
          <>
            <Term word="eBOM">what engineering designed</Term>. It lives on the <Path>eBOM</Path>{' '}
            tab: one line per child part, with a find number and a quantity.
          </>,
          <>
            <Term word="mBOM">what manufacturing consumes, and at which operation</Term>. It lives
            on the <Path>mBOM / Manufacturing</Path> tab as a process plan holding a sequence of
            operations, each of which consumes materials.
          </>,
        ]}
      />
      <P>
        The mBOM is not the eBOM with extra columns. It says where each part goes in, it can
        consume the same part at two different operations, and it carries material the eBOM never
        mentions — adhesive, solder, thread-lock. That is why the two are compared rather than
        merged, and the comparison sits at the top of the tab.
      </P>

      <Warn>
        Everything on this tab follows the same edit gate as the eBOM: the plan, its operations and
        their materials can only be changed while the revision you are looking at is In Work. Once
        it is In Review, Released or Obsolete the buttons are gone, and the server refuses with
        &ldquo;Revision B is RELEASED and cannot be modified&rdquo;. To change a released process,
        take a new revision of the part — the new revision starts with a copy of the previous plan,
        operations and materials included.
      </Warn>

      <H2>Creating the plan</H2>
      <P>
        Open the part, select the In Work revision, then the <Path>mBOM / Manufacturing</Path> tab.
        With no plan yet you get <Btn>Create process plan</Btn>, which makes an empty plan named
        Manufacturing Process. <Btn>Edit</Btn> in the plan header renames it and adds a
        description.
      </P>
      <P>
        The faster start is <Btn>Generate from eBOM</Btn>, described below. It creates the plan for
        you if there is not one.
      </P>

      <H2>Operations</H2>
      <P>
        <Btn>Add operation</Btn> opens a form with these fields:
      </P>
      <UL
        items={[
          <>
            <Field>Name</Field> — required. The operation as the floor knows it: Kitting, Press
            fit, Final assembly, Test.
          </>,
          <>
            <Field>Seq</Field> — the order operations run in. Leave it blank and the next multiple
            of ten is assigned (10, 20, 30 and so on), which leaves room to insert an operation
            later without renumbering everything after it. Type a number that is already used and
            the save is refused with &ldquo;Sequence number already used&rdquo;.
          </>,
          <>
            <Field>Work center</Field> — free text: the cell, the bench or the machine.
          </>,
          <>
            <Field>Description</Field> — what the operator does.
          </>,
          <>
            <Field>Setup minutes</Field> and <Field>Run minutes</Field> — the tool stores both and
            sums them into the totals line above the table. It does not multiply run time by a
            build quantity, so record them the way your own costing expects to read them.
          </>,
        ]}
      />
      <P>
        The operations table is ordered by sequence. Expand a row to see the materials that
        operation consumes. Deleting an operation also removes its materials, which the
        confirmation says before you agree to it.
      </P>

      <H2>Materials on an operation</H2>
      <P>
        <Btn>Add material</Btn> inside an expanded operation attaches a part to that operation.
        Search by part number or name, then set:
      </P>
      <UL
        items={[
          <>
            <Field>Quantity</Field> and <Field>UoM</Field> — how much this operation draws per
            assembly.
          </>,
          <>
            <Field>Scrap %</Field> — expected process loss, entered as a percentage. Two per cent
            is typed as 2 and stored as 0.02. The field accepts 0 to 99.
          </>,
          <>
            <Field>Consumable</Field> — a switch. Turn it on for material that is legitimately
            absent from the eBOM: adhesive, solder, thread-lock, masking tape.
          </>,
          <>
            <Field>Notes</Field> — anything the planner needs to say about that draw.
          </>,
        ]}
      />
      <P>
        In the materials table the allowance shows in the <Path>Scrap</Path> column, and{' '}
        <Path>Type</Path> shows either Component or Consumable. The part itself cannot be changed
        once the material is saved — remove the line and add the right part instead.
      </P>
      <Note>
        A scrap factor is a planning figure, not a discrepancy. A material with quantity 4 and 2 %
        scrap still counts as four per assembly in the comparison below; the scrapped-up figure of
        4.08 is reported alongside it so a buyer can plan against the real draw.
      </Note>

      <H2>Generate from eBOM</H2>
      <P>
        <Btn>Generate from eBOM</Btn>, in the header of the <Path>eBOM ↔ mBOM</Path> card, does the
        mechanical part of the job.
      </P>
      <Steps
        items={[
          {
            title: 'It creates the process plan if there is not one',
            detail: 'Named Manufacturing Process, the same as the manual button.',
          },
          {
            title: 'It adds one operation called Assembly',
            detail:
              'Its sequence number is one above the highest already in the plan, so a generated operation lands after your existing ones rather than on a tens boundary. Rename and renumber it afterwards if you want to.',
          },
          {
            title: 'That operation consumes every eBOM line nothing has consumed yet',
            detail:
              'Quantity and unit of measure are copied from the eBOM line. Any part already consumed somewhere in the plan is left alone.',
          },
        ]}
      />
      <P>
        Because it only picks up what is not yet consumed, the button is safe to press twice. The
        second press changes nothing and says &ldquo;Every eBOM line is already consumed by an
        operation&rdquo;. With an empty eBOM it refuses with &ldquo;Add eBOM lines before
        generating a manufacturing plan&rdquo; — build the eBOM first.
      </P>
      <P>
        Treat the result as a starting point. One Assembly operation that consumes everything is
        rarely how the part is really built: split it into real operations and move each material
        on to the operation that actually draws it.
      </P>

      <H2>Reading the eBOM ↔ mBOM comparison</H2>
      <P>
        The card above the operations compares the two structures, one row per part appearing in
        either of them. A banner summarises: green when the plan covers the eBOM, amber with a
        count of discrepancies when it does not. <Btn>Refresh</Btn> re-reads it, and it also
        refreshes itself after any change you make on the tab.
      </P>
      <P>Rows are sorted worst first, then by part number. The statuses are:</P>
      <UL
        items={[
          <>
            <Term word="Quantity differs">
              the part is on both sides, but the eBOM quantity and the total the operations consume
              do not agree. Either the plan is wrong, or the design moved and the plan has not
              caught up
            </Term>
            .
          </>,
          <>
            <Term word="Not consumed">
              on the eBOM, but no operation consumes it. The plan is incomplete: somebody has to
              decide where that part goes in
            </Term>
            .
          </>,
          <>
            <Term word="Not on eBOM">
              an operation consumes it, the eBOM does not list it, and it is not flagged as a
              consumable. Either it belongs on the eBOM, or the material needs the consumable
              switch turned on
            </Term>
            .
          </>,
          <>
            <Term word="Consumable">
              consumed only by materials flagged consumable. Expected, not a defect; it is listed
              so you can see what the process draws that the design does not
            </Term>
            .
          </>,
          <>
            <Term word="Aligned">the quantities agree</Term>.
          </>,
        ]}
      />

      <H3>The columns</H3>
      <UL
        items={[
          <>
            <Path>eBOM</Path> — the quantity on the engineering line.
          </>,
          <>
            <Path>mBOM</Path> — the total nominal quantity across every operation that consumes the
            part. This is the figure the status compares.
          </>,
          <>
            <Path>With scrap</Path> — the same total with each material&rsquo;s scrap factor
            applied, highlighted when it differs from the nominal figure. Nothing is wrong when
            these two disagree; that is what a scrap allowance is for.
          </>,
          <>
            <Path>Consumed by</Path> — which operations draw the part, with the quantity and scrap
            percentage on each. This is how you find the one operation with the wrong quantity when
            a part is consumed at three of them.
          </>,
        ]}
      />

      <H2>Material requirements</H2>
      <P>
        Below the plan, the <Path>Material requirements</Path> card answers the buying question:
        for the number in <Field>Build qty</Field>, how much raw material does this assembly need.
        It walks the BOM tree, totals each material net and gross of scrap, and lists the parts
        that have no
        material specified — those are the holes in material planning, reported rather than
        silently skipped. <Btn>CSV</Btn> exports the table.
      </P>

      <SeeAlso
        slugs={[
          'ebom-mbom-and-cbom',
          'building-the-ebom',
          'materials-and-what-to-buy',
          'lifecycle-and-the-edit-gate',
          'build-units-genealogy-and-recall',
        ]}
      />
    </>
  ),
};
