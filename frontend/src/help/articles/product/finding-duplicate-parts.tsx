import type { HelpArticle } from '../../types';
import {
  Btn,
  Em,
  Field,
  H2,
  H3,
  Link,
  Note,
  P,
  Path,
  SeeAlso,
  Strong,
  UL,
  Warn,
} from '../../prose';

export const article: HelpArticle = {
  slug: 'finding-duplicate-parts',
  title: 'Finding duplicate parts',
  group: 'product',
  summary:
    'A shortlist of parts that are probably the same physical thing entered twice — what the four signals mean, what they cannot see, and why there is no merge button.',
  keywords: [
    'duplicate',
    'duplicates',
    'duplicate parts',
    'deduplicate',
    'dedupe',
    'merge',
    'merge parts',
    'combine parts',
    'same part',
    'part proliferation',
    'proliferation',
    'rationalisation',
    'rationalization',
    'cleanup',
    'clean up part master',
    'data quality',
    'mpn',
    'manufacturer part number',
    'duplicate mpn',
    'same name',
    'fuzzy match',
    'similar parts',
  ],
  appRoutes: ['/parts/duplicates', '/parts'],
  body: () => (
    <>
      <P>
        A part master grows duplicates the way a shared drive grows copies of a spreadsheet. An
        engineer cannot find the 10k resistor that is already there, enters it again under a new
        number, and from then on two part numbers mean one physical thing. Nobody notices until a
        BOM roll-up double-counts it or two purchase orders buy the same reel twice.
      </P>
      <P>
        The shortlist is at <Path>Product &rsaquo; Parts &rsaquo; Duplicate candidates</Path>. It
        is computed from scratch every time you open it — there is no stored list and no overnight
        job, so what you see is the part master as it is right now.
      </P>

      <H2>There is no merge button, and there will not be one</H2>
      <Warn>
        <Strong>This screen proposes; it never merges.</Strong> Merging two parts would have to
        rewrite BOM lines, released structures, as-built genealogy, baselines and the change
        history that says what shipped — the records that are your evidence the product was built
        the way the drawings said. One button doing that in one unreviewed click would be the most
        destructive thing in this product, and afterwards the destruction would be invisible,
        because the old rows would not be there to compare against.
      </Warn>
      <P>
        The supported way to retire a duplicate already exists, and it leaves a trail:
      </P>
      <UL
        items={[
          <>
            <Btn>Replace across BOMs</Btn> on the part you are retiring. It swaps it for the one
            you are keeping on every BOM it can, refuses every usage on a released revision, and
            lists what it could not change and why.
          </>,
          <>
            Then carry the retirement through the change process, so somebody approved it and the
            record says who.
          </>,
        ]}
      />
      <P>
        The screen also does not say <Em>which</Em> part in a group is the one to keep. That
        depends on what is released, what is used where and what has shipped — a judgement for the
        people making the change. The parts in a group are listed oldest first purely so the order
        is predictable; the oldest is not a recommendation.
      </P>

      <H2>The four signals</H2>
      <P>
        Each group names every signal that fired on it, with what that signal means <Em>and what
        it does not</Em>. Nothing is blended into a single opinion.
      </P>
      <UL
        items={[
          <>
            <Field>Same MPN</Field> (strength 4) — the same manufacturer part number from the same
            manufacturer. That is very nearly proof: one manufacturer, one part number, two
            internal parts.
          </>,
          <>
            <Field>Same MPN, other manufacturer</Field> (3) — the same manufacturer part number,
            but not under one manufacturer. Manufacturer part numbers are <Em>not</Em> globally
            unique, so this can be a coincidence between two unrelated catalogues. It is reported
            as the weaker signal for exactly that reason.
          </>,
          <>
            <Field>Same name</Field> (2) — identical names once case, punctuation and spacing are
            ignored.
          </>,
          <>
            <Field>Same category and attributes</Field> (1) — same category, and every custom
            attribute value both parts carry is equal. The weakest signal here: two genuinely
            different parts can share every attribute anybody bothered to fill in.
          </>,
        ]}
      />
      <Note>
        A group&rsquo;s <Field>score</Field> is the strength of the strongest signal that fired,
        and nothing else. It is never a sum. Two weak signals must not add up to a strong one — a
        part sharing a category and one attribute value with another is not evidence of anything,
        and arithmetic that made it look like evidence would rank it above a genuine same-MPN
        duplicate. The whole scale is printed on the screen so the number is never unexplained.
      </Note>
      <P>
        The <Field>Minimum score</Field> control filters on that number. Whenever it is filtering,
        the screen says how many groups it excluded, so the filter cannot hide its own effect.
      </P>

      <H3>Names are compared exactly, after normalisation</H3>
      <P>
        Names are lower-cased, every run of punctuation and whitespace is reduced to one space, and
        then they are compared <Strong>exactly</Strong>. Two names that differ by a character do
        not match.
      </P>
      <P>
        There is deliberately no fuzzy distance scoring. A similarity threshold would be a number
        nobody in your organisation could explain, it would behave differently on two deployments
        of the same product, and the list it produced would be argued with once and then ignored.
        An exact normalised match is a claim you can check by looking at the two names. A name
        written in a script with no Latin letters or digits is not compared at all, and the screen
        says so.
      </P>

      <H2>What it cannot see</H2>
      <Warn>
        <Strong>An empty list is not evidence that your part master is clean.</Strong> This looks
        at manufacturer part numbers, part names and custom attribute values, and nothing else. It
        cannot know that two differently-named parts are interchangeable, and a part with no
        manufacturer parts recorded and a name nothing else shares will never appear here however
        many times it has been duplicated.
      </Warn>
      <P>
        That sentence is on the screen as well as in this article, because the screen is what
        people read.
      </P>

      <H2>The caps, all of which are stated</H2>
      <P>
        A few bounds keep the list usable, and every one of them is reported rather than applied
        in silence:
      </P>
      <UL
        items={[
          <>
            A match shared by more than 25 parts is a naming convention or a common attribute
            value, not a duplicate. It is excluded and counted — including it would chain
            unrelated parts into one enormous group and bury the real candidates inside it.
          </>,
          <>
            Signals chain: A shares a name with B, B shares attributes with C. Past 40 parts the
            chain is no longer a claim that these are all the same thing, so the group is excluded
            and counted.
          </>,
          <>
            On a very large part master the grouping stops after reading 2,000 matches —{' '}
            <Em>strongest signal first</Em>, so the same-MPN matches are all in and what gets left
            behind is the weak end. The screen says it was capped, and the per-signal match counts
            stay complete.
          </>,
        ]}
      />

      <H2>What you can see</H2>
      <Warn>
        A part you have no access to keeps its place in its group, shown as <Field>Restricted</Field>{' '}
        with nothing to click on, and the group&rsquo;s size still counts it. A group in which you
        can read nothing at all is not listed — four <Field>Restricted</Field> rows are not
        something you can act on — but it <Em>is</Em> counted, with a note saying so. Otherwise the
        answer &ldquo;no duplicates&rdquo; would depend on who was asking.
      </Warn>
      <P>
        Open the <Link to="/parts/duplicates">duplicate candidates</Link> for your part master.
      </P>

      <SeeAlso
        slugs={[
          'working-with-parts',
          'reworking-a-bom',
          'suppliers-and-manufacturers',
          'custom-attributes',
        ]}
      />
    </>
  ),
};
