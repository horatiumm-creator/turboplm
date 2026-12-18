import type { HelpArticle } from '../../types';
import {
  Btn,
  Field,
  H2,
  H3,
  Link,
  Note,
  P,
  SeeAlso,
  Steps,
  Term,
  UL,
  Warn,
} from '../../prose';

export const article: HelpArticle = {
  slug: 'materials-and-what-to-buy',
  title: 'Materials and what a build needs',
  group: 'product',
  summary:
    'Recording what a part is made from — the stock, the spec, the net quantity and the scrap — and turning that into a buy list for a given build quantity.',
  keywords: [
    'material',
    'raw stock',
    'stock',
    'alloy',
    'aluminium',
    'aluminum',
    'steel',
    'plastic',
    'resin',
    'specification',
    'scrap',
    'gross',
    'net',
    'density',
    'buy list',
    'purchasing',
    'requirements',
  ],
  appRoutes: ['/materials', '/parts/:id'],
  body: () => (
    <>
      <P>
        <Link to="/materials">Materials</Link> is the raw-stock catalogue: the alloys, polymers and
        composites your parts are made from, each with its controlling specification and what it
        costs. The <Btn>Materials</Btn> tab on a part says what that particular part is made from
        and how much of it. Put the two together and the{' '}
        <Field>Material requirements</Field> report on the <Btn>mBOM / Manufacturing</Btn> tab can
        answer the buyer&rsquo;s question: what do we need to order to build this?
      </P>

      <H2>Three different things that all look like &ldquo;material&rdquo;</H2>
      <P>
        TurboPLM keeps them separate on purpose, and mixing them up is the usual source of a
        confusing report.
      </P>
      <UL
        items={[
          <>
            <Term word="A BOM line">composes parts</Term> — this assembly contains four of that
            part. It lives on the <Btn>eBOM</Btn> tab.
          </>,
          <>
            <Term word="A part material">says what a part is made from</Term> — this bracket is
            cut from 6061-T6 bar. It lives on the <Btn>Materials</Btn> tab of the part.
          </>,
          <>
            <Term word="An operation material">is what an operation consumes</Term> — this
            assembly step uses two of that part, plus a consumable. It lives on the{' '}
            <Btn>mBOM / Manufacturing</Btn> tab.
          </>,
        ]}
      />

      <H2>The materials catalogue</H2>
      <P>
        A material is the stock itself, not a part. Press <Btn>New material</Btn> and fill in:
      </P>
      <UL
        items={[
          <>
            <Field>Code</Field> — the short handle, 2 to 32 characters of letters, digits, dot,
            dash or underscore. It must be unique; a duplicate is refused with{' '}
            <Field>Material AL6061-T6 already exists</Field>.
          </>,
          <>
            <Field>Name</Field> — what people call it, e.g. Aluminium 6061-T6.
          </>,
          <>
            <Field>Class</Field> — Metal, Polymer, Composite, Ceramic, Elastomer or Other.
          </>,
          <>
            <Field>Specification</Field> — the controlling spec a supplier certifies against: AL
            6061-T6, ASTM A36, PA66-GF30, AMS 4027. This is the field that makes the record
            purchasable rather than descriptive.
          </>,
          <>
            <Field>Stock UoM</Field> — the unit stock is bought in: kg, m, sheet. Required, and
            every quantity below is in this unit.
          </>,
          <>
            <Field>Density (g/cm³)</Field> — optional, and it is what lets a volume become a mass.
          </>,
          <>
            <Field>Cost / stock UoM</Field> — optional, and what the estimated cost in the report
            is built from.
          </>,
        ]}
      />
      <P>
        The list searches code, name and specification, and filters by class. The{' '}
        <Field>Used by</Field> column shows how many parts declare each material, and the{' '}
        <Field>Active</Field> switch takes one out of circulation without touching anything that
        already refers to it.
      </P>
      <Warn>
        A material that is in use cannot be deleted. The refusal names the count —{' '}
        <Field>AL6061-T6 is used by 7 parts — deactivate it instead</Field> — because deleting it
        would silently strip the material from parts whose requirements somebody is ordering
        against. Turn <Field>Active</Field> off instead: existing declarations keep working and
        the material stops being offered for new ones.
      </Warn>

      <H2>Saying what a part is made from</H2>
      <Steps
        items={[
          {
            title: 'Open the Materials tab on the part and press Add material',
            detail: 'It is between mBOM / Manufacturing and Compliance.',
          },
          {
            title: 'Pick the material',
            detail:
              'Only active materials are offered. The unit shown in brackets after the name is the stock unit every quantity below is measured in.',
          },
          {
            title: 'Choose the Form',
            detail:
              'How the stock arrives. The list reads SHEET, PLATE, BAR, ROD, TUBE, PROFILE, CASTING, FORGING, POWDER, LIQUID and OTHER, and the form is shown as a tag on the row afterwards.',
          },
          {
            title: 'Enter Net qty / part',
            detail:
              'What ends up in the finished part, in the stock unit. Greater than zero, and required.',
          },
          {
            title: 'Enter Scrap %',
            detail:
              'What is lost to machining, trim or sprue. Entered as a percentage from 0 to 99; gross is net times one plus scrap, and the tab shows it computed in the Gross / part column.',
          },
          {
            title: 'Add the Stock size',
            detail:
              'Free text the buyer orders against — "50 × 50 × 6 mm bar". Nothing calculates from it; it is there so a purchase order can be written without ringing the designer.',
          },
        ]}
      />
      <P>
        The same material can be declared twice on one part in two different forms — bar and
        sheet — but not twice in the same form; that is refused with{' '}
        <Field>AL6061-T6 is already recorded on this part in that form</Field>.
      </P>
      <Note>
        A Mechanical or Raw material part with nothing declared shows an informational panel
        saying so. It is a prompt, never a block: nothing in the lifecycle refuses to move because
        a material is missing. What it does mean is that the part will appear as a planning gap in
        every material-requirements report that includes it.
      </Note>

      <H2>Material requirements for a build</H2>
      <P>
        The <Field>Material requirements</Field> card sits on the{' '}
        <Btn>mBOM / Manufacturing</Btn> tab of a part. Set <Field>Build qty</Field> to the number
        of units you intend to build and the report recalculates.
      </P>
      <P>
        It walks the whole product structure from the selected revision — every child at its
        resolved revision, the same rule the BOM tree uses — adds up how many of each part a build
        needs, and turns that into one row per material:
      </P>
      <UL
        items={[
          <>
            <Field>Net</Field> — what ends up in the product, summed across every part that
            declares this material.
          </>,
          <>
            <Field>Gross (incl. scrap)</Field> — the same figure with each part&rsquo;s scrap
            factor applied. This is the number to order against.
          </>,
          <>
            <Field>Est. cost</Field> — gross times the material&rsquo;s unit cost, or a{' '}
            <Field>no cost</Field> tag where the material has no cost recorded. The summary row at
            the foot totals the estimated material cost for the whole build.
          </>,
        ]}
      />
      <P>
        Under each material&rsquo;s name is the list of parts that contributed and how many of
        each the build needs, so a total that looks wrong can be traced back to the part that
        caused it. <Btn>CSV</Btn> downloads the whole report for the buyer.
      </P>

      <H3>The gaps are reported as loudly as the totals</H3>
      <Warn>
        Above the table, an amber panel lists every part in the structure that plausibly needs a
        material and has none — the Mechanical and Raw material parts with nothing on their
        Materials tab — with how many of each the build needs. Those are the holes in the plan. A
        report that quietly left them out would read as complete when it is not, and somebody
        would order against it.
      </Warn>

      <H3>Notes</H3>
      <P>
        Blue notes under the panel carry two things worth knowing. An assembly that carries
        material directly is reported by name — that is allowed, not blocked, because adhesives
        and potting compound are real, and an assembly&rsquo;s material normally coming from its
        children does not make the exception impossible. And if the structure is deeper than
        fifteen levels the report says it was not expanded fully, so you know the totals stop
        somewhere.
      </P>

      <SeeAlso
        slugs={[
          'working-with-parts',
          'process-plans-and-the-mbom',
          'building-the-ebom',
          'ebom-mbom-and-cbom',
        ]}
      />
    </>
  ),
};
