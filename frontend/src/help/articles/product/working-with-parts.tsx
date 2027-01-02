import type { HelpArticle } from '../../types';
import { Btn, Em, Field, H2, H3, Link, Note, P, Path, Role, SeeAlso, Steps, Term, UL, Warn } from '../../prose';

export const article: HelpArticle = {
  slug: 'working-with-parts',
  title: 'Working with parts',
  group: 'product',
  summary:
    'Finding, creating and describing parts: the list filters, the categories, the tabs on a part page, custom attributes and unit cost.',
  keywords: [
    'item',
    'component',
    'part master',
    'sku',
    'catalogue',
    'catalog',
    'classification',
    'uom',
    'unit of measure',
    'where used',
    'roll-up',
    'rollup',
  ],
  appRoutes: ['/parts', '/parts/:id'],
  body: () => (
    <>
      <P>
        A part is the thing everything else in TurboPLM hangs off. It has one identity that never
        changes — its part number — and one or more revisions that carry the detail: the bill of
        materials, the process plan, the change note. <Link to="/parts">The parts list</Link> is
        where you find one; the part page is where you work on it.
      </P>

      <H2>Finding a part</H2>
      <P>
        The search box, <Field>Search part number or name</Field>, matches either field, anywhere
        in it and ignoring case: typing <Field>bracket</Field> finds <Field>Motor Mount Bracket</Field>,
        and typing <Field>10042</Field> finds <Field>P-10042</Field>. It does not search
        descriptions or attribute values.
      </P>
      <P>
        Two filters sit beside it. <Field>Category</Field> matches the part&rsquo;s category
        exactly. <Field>Lifecycle</Field> is the one worth understanding: it filters on the state
        of the part&rsquo;s <Em>latest</Em> revision, not on whether the part has ever had a
        revision in that state. A part on rev A Released and rev B In Work answers to In Work and
        not to Released, because B is the latest.
      </P>
      <P>
        If an administrator has set up <Link to="/help/part-stages">part stages</Link>, there is
        also a <Field>Stage</Field> filter, which can pick out parts that are not on a track, and a
        Stage column.
      </P>
      <P>
        The list shows twenty parts a page, sorted by part number, and the page-size control at the
        bottom goes up to 100. The columns are Part Number, Name, Category, Rev, State, UoM,
        Revisions (how many the part has) and Created.
      </P>

      <H2>Creating a part</H2>
      <Steps
        items={[
          {
            title: 'Press New part',
            detail:
              'Top right of the parts list. The button is not there for a VIEWER account — read on for what each role can do.',
          },
          {
            title: 'Give it a name',
            detail:
              'Required, up to 200 characters. This is what people will scan for in a BOM, so make it descriptive rather than clever.',
          },
          {
            title: 'Leave Part number empty unless you have one',
            detail:
              'Empty means TurboPLM issues the next number in its own sequence, P-10001 upwards. Your own number is allowed: letters, digits, full stop, underscore and hyphen only, up to 40 characters. A number already in use is refused.',
          },
          {
            title: 'Pick a category and a unit of measure',
            detail:
              'Both are required. The unit of measure defaults to "ea" (each) and is what a BOM line inherits when you add this part to an assembly.',
          },
          {
            title: 'Create',
            detail:
              'The part is created together with revision A, In Work, in your name, and you land on its page.',
          },
        ]}
      />

      <H3>What the six categories mean</H3>
      <P>
        The category is TurboPLM&rsquo;s classification. It is not decoration: it decides which
        custom attributes the part has, and it is what the material-planning report uses to decide
        which parts ought to have a material declared.
      </P>
      <UL
        items={[
          <>
            <Term word="Assembly" /> — something built from other parts. This is the category that
            normally carries an eBOM.
          </>,
          <>
            <Term word="Mechanical" /> — a made part: machined, moulded, fabricated, printed.
            Mechanical parts are expected to declare a material.
          </>,
          <>
            <Term word="Electrical" /> — a component with reference designators: resistors,
            connectors, boards.
          </>,
          <>
            <Term word="Purchased" /> — bought complete to a supplier&rsquo;s specification, with
            nothing of yours inside it.
          </>,
          <>
            <Term word="Raw material" /> — stock consumed rather than assembled. Also expected to
            declare a material.
          </>,
          <>
            <Term word="Software" /> — firmware or an application that ships as part of the
            product.
          </>,
        ]}
      />
      <Note>
        You can change a part&rsquo;s category later from <Btn>Edit</Btn> on the part page.
        Attributes belong to a category, so a part that moves category answers to a different set
        of attributes afterwards.
      </Note>

      <H2>The part page</H2>
      <P>
        The header carries the part number, the name and the category, plus <Btn>Edit</Btn> and{' '}
        <Btn>Delete</Btn>. Below it is the revision bar: a <Field>Revision</Field> selector listing
        every revision as &ldquo;Rev B &mdash; In Work&rdquo;, the lifecycle tag, and whichever
        actions that revision allows — <Btn>Submit for review</Btn>, <Btn>Approve &amp; release</Btn>,{' '}
        <Btn>Reject</Btn>, <Btn>Mark obsolete</Btn>, <Btn>New revision</Btn>.
      </P>
      <P>
        Everything under the revision bar is about the <Em>selected revision</Em>, not about the
        part in general. Switching revision switches the BOM, the process plan and the cost with
        it. The selected revision is in the address bar, so a link you paste into a ticket reopens
        the same one.
      </P>

      <H3>The tabs</H3>
      <UL
        items={[
          <>
            <Btn>Overview</Btn> — the revision at a glance: lifecycle, how many BOM lines, whether
            it has a process plan, who created it, when it was released, and the change note. While
            the revision is In Work the change note is editable in place, with{' '}
            <Btn>Save change note</Btn> beneath it.
          </>,
          <>
            <Btn>Attributes</Btn> — the custom fields defined for this part&rsquo;s category. The
            tab only appears when the category has any defined (an <Role>ADMIN</Role> always sees
            it, so they can tell that none are defined yet).
          </>,
          <>
            <Btn>cBOM</Btn> — the assembly structure read out of a linked CAD model, and how it
            compares with the eBOM.
          </>,
          <>
            <Btn>eBOM</Btn> — the engineering bill of materials: what this revision is made of.
          </>,
          <>
            <Btn>Where Used</Btn> — every BOM that contains this part.
          </>,
          <>
            <Btn>mBOM / Manufacturing</Btn> — the process plan, the operations, what each operation
            consumes, and the material requirements for a build.
          </>,
          <>
            <Btn>Materials</Btn> — what this part is made from: stock, net quantity, scrap.
          </>,
          <>
            <Btn>Compliance</Btn> — the substance declarations behind this part and what they add
            up to. See{' '}
            <Link to="/help/substance-compliance">
              Substance compliance and the assembly roll-up
            </Link>
            .
          </>,
          <>
            <Btn>Options</Btn> — option groups and values, if this is a configurable product.
          </>,
          <>
            <Btn>Documents</Btn> — two lists: documents attached to the part, and documents
            attached to this specific revision.
          </>,
          <>
            <Btn>Sourcing</Btn> — the approved manufacturer list, and the part&rsquo;s unit cost.
          </>,
          <>
            <Btn>Cost</Btn> — the rolled-up cost of this revision&rsquo;s whole structure.
          </>,
          <>
            <Btn>Requirements</Btn> — the requirements this part satisfies.
          </>,
          <>
            <Btn>History</Btn> — every revision of the part, with its change note, who created it
            and when it was released. Clicking a revision here selects it.
          </>,
        ]}
      />

      <H2>Custom attributes</H2>
      <P>
        Attributes are extra fields defined per category — a thickness and a finish on Mechanical
        parts, an IP rating on Electrical ones. Only an <Role>ADMIN</Role> can define them, at{' '}
        <Path>Admin &rsaquo; Attributes</Path>; everyone with a write role fills them in, from{' '}
        <Btn>Edit attributes</Btn> on the <Btn>Attributes</Btn> tab.
      </P>
      <P>
        An attribute has a type — text, number, date, yes/no, or a list of allowed values — and the
        editor gives you the right control for it. A definition marked required shows a red{' '}
        <Field>required</Field> tag while the value is empty. That tag is a prompt, not a gate:
        nothing in the part lifecycle refuses to move because an attribute is blank.
      </P>

      <H2>Unit cost, and how it rolls up</H2>
      <P>
        A part&rsquo;s unit cost lives on the <Btn>Sourcing</Btn> tab, beside the approved
        manufacturer list, under <Field>Unit cost</Field>. Press the small <Btn>Edit</Btn> beside
        the figure, type it, and confirm.
      </P>
      <P>
        The <Btn>Cost</Btn> tab walks the selected revision&rsquo;s whole structure and totals it.
        For each part in the tree it uses the part&rsquo;s own unit cost where one is set;
        otherwise it adds up its children, which is why a subassembly with no cost of its own still
        shows a figure, marked <Field>roll-up</Field>. Extended cost is that figure times the
        quantity on the line.
      </P>
      <Note>
        Where a part has no unit cost <Em>and</Em> no children to add up, it has nothing to
        contribute and the total cannot be completed. The tab says so — a warning naming every part
        with no cost, so a total is never presented as complete when it is not. Fill those in on
        each part&rsquo;s <Btn>Sourcing</Btn> tab and the total resolves.
      </Note>

      <H2>Where Used — what breaks if I change this</H2>
      <P>
        <Btn>Where Used</Btn> answers the question you ask before touching anything: who depends on
        this part? It lists every BOM line anywhere in the workspace that has this part as a child
        — the parent part, the parent revision and its state, the find number and the quantity —
        newest parent revision first. Released parents are the ones that matter: changing this part
        means a change order against each of them.
      </P>
      <P>
        A part used nowhere says &ldquo;This part is not used in any BOM&rdquo;, which is also the
        condition for being able to delete it.
      </P>

      <H2>Deleting a part</H2>
      <Warn>
        Deleting a part removes all of its revisions, BOM lines and process plans, and it is not
        reversible. TurboPLM refuses the delete while anything else refers to the part, naming what
        is in the way: it is used in a BOM or process plan, it is named as a BOM alternate, it is
        on a change order, or it appears in a baseline. Remove those references first, or leave the
        part and mark its latest revision obsolete instead.
      </Warn>

      <H2>Who can do what</H2>
      <UL
        items={[
          <>
            <Role>VIEWER</Role> — reads everything they have access to. No <Btn>New part</Btn>, no{' '}
            <Btn>Edit</Btn>, no BOM changes. The buttons are simply absent.
          </>,
          <>
            <Role>ENGINEER</Role> — creates and edits parts, revisions, BOMs and process plans.
          </>,
          <>
            <Role>ADMIN</Role> — the same, plus defining attributes and everything else under{' '}
            <Path>Admin</Path>.
          </>,
        ]}
      />
      <P>
        Every part page carries an <Field>Access</Field> card. While it is tagged <Field>Open</Field>,
        everyone your role rules already allow can see the part. Adding the first grant restricts
        it: from then on only the listed people and groups — and administrators — can find it at
        all, in search, in a BOM or in a where-used. Remove every grant to open it again.
      </P>

      <SeeAlso
        slugs={[
          'building-the-ebom',
          'materials-and-what-to-buy',
          'documents-and-the-vault',
          'requirements-and-traceability',
          'parts-and-revisions',
          'lifecycle-and-the-edit-gate',
        ]}
      />
    </>
  ),
};
