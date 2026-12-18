import type { HelpArticle } from '../../types';
import { Btn, Em, Field, H2, H3, Link, Note, P, SeeAlso, Steps, UL, Warn } from '../../prose';

export const article: HelpArticle = {
  slug: 'options-and-the-configurator',
  title: 'Product options and the configurator',
  group: 'product',
  summary:
    'Carrying several product variants on one BOM by putting conditions on lines, then resolving a chosen configuration into the list of parts it actually needs.',
  keywords: [
    'variant',
    'configuration',
    'configurable',
    '150% bom',
    'super bom',
    'option group',
    'option value',
    'feature',
    'model',
    'build to order',
    'resolve',
  ],
  appRoutes: ['/configure', '/parts/:id'],
  body: () => (
    <>
      <P>
        Most products ship in more than one flavour, and maintaining a separate assembly for each
        one is how BOMs get out of step with each other. TurboPLM lets one BOM carry every
        variant: lines are tagged with the option values they belong to, and the{' '}
        <Link to="/configure">Configurator</Link> resolves a chosen set of answers into the list of
        parts that configuration actually needs.
      </P>
      <P>
        Three pieces, in order: option groups on the part, conditions on the BOM lines, then a
        resolution.
      </P>

      <H2>Option groups and values</H2>
      <P>
        The <Btn>Options</Btn> tab on a part page is where the choices live. A group is one
        question — Battery, Housing colour, Cable length — and its values are the answers.
      </P>
      <Steps
        items={[
          {
            title: 'Press Add option group',
            detail: 'On the Options tab of the part that is the configurable product.',
          },
          {
            title: 'Give it a Code and a Name',
            detail:
              'The code is the short identifier used when resolving — up to 20 characters of letters, digits, underscore and hyphen, e.g. BATTERY. The name is what people read, e.g. Battery pack. A code already used on this part is refused.',
          },
          {
            title: 'Decide Required and Multi-select',
            detail:
              'Required means a variant cannot be resolved without an answer to this group. Multi-select means more than one value may be chosen at once — leave it off and the group takes exactly one.',
          },
          {
            title: 'Add the values',
            detail:
              'Add value on the group card. Each value has its own code and name (6S — 6-cell pack). Turn on Default to have it preselected on the Configurator page.',
          },
        ]}
      />
      <P>
        Each value shows how many BOM lines currently depend on it, so you can see what deleting
        one would affect. A group with no values cannot be configured, and the table says so.
      </P>

      <H2>Putting conditions on BOM lines</H2>
      <P>
        Conditions are set from the eBOM, not from the Options tab. Open a line with{' '}
        <Btn>Edit</Btn> on the <Btn>eBOM</Btn> tab and an <Field>Options</Field> field appears at
        the foot of the form, grouped by option group. It only appears once the part has at least
        one option group.
      </P>
      <UL
        items={[
          <>
            Leave it empty and the line is <Em>always</Em> included, whatever is chosen.
          </>,
          <>
            Pick one or more values and the line is included only for configurations that selected
            at least one of them.
          </>,
        ]}
      />
      <Note>
        On an existing line, selecting values <Em>replaces</Em> that line&rsquo;s conditions rather
        than adding to them. Leave the field untouched and the conditions stay as they are.
      </Note>
      <P>
        The values offered are only the ones belonging to this part&rsquo;s own option groups.
        Conditioning a line on another part&rsquo;s option is refused with{' '}
        <Field>Option values must belong to an option group of this part</Field>. Like every other
        BOM edit, this needs the revision to be In Work.
      </P>

      <H3>The rule that decides what is in</H3>
      <P>There is only one, and it is worth stating plainly:</P>
      <UL
        items={[
          'A line with no conditions is always included.',
          'A line with conditions is included when at least one of its condition values has been selected.',
        ]}
      />
      <P>
        So conditions on a line are an <Em>or</Em>, not an <Em>and</Em>. A line tagged with both{' '}
        <Field>4S</Field> and <Field>6S</Field> is in for either battery, not only for both.
      </P>

      <H2>Resolving a configuration</H2>
      <P>
        <Link to="/configure">Configurator</Link> is in the sidebar. Pick the product and the
        revision, answer the groups, and press <Btn>Resolve</Btn>.
      </P>
      <P>
        Each group gets one control: a single-select where the group takes one answer, a
        multi-select where it takes several. Values marked default come preselected. Required
        groups are tagged <Field>Required</Field> in red. A part with no option groups says so —
        every line of that revision is unconditional.
      </P>
      <H3>What comes back</H3>
      <UL
        items={[
          <>
            Three tiles: <Field>Included lines</Field>, <Field>Excluded lines</Field> and{' '}
            <Field>Always included</Field>, the last being how many lines carry no conditions at
            all.
          </>,
          <>
            The included lines in a table — find number, part, category, quantity, resolved
            revision, and a <Field>Conditions</Field> column showing either the option codes that
            let the line in, or <Field>always</Field>.
          </>,
          <>
            The excluded lines behind an <Field>Excluded lines</Field> panel you can open. They are
            worth a look: a line you expected in the build appearing here usually means its
            conditions are wrong, not that your answers were.
          </>,
        ]}
      />
      <P>
        The card header repeats the part, the revision and the selections you made, so a
        screenshot of the result says what it was a result of.
      </P>

      <Warn>
        Two things are refused rather than guessed at, both by name. Leaving a required group
        unanswered gives <Field>Select an option for Battery pack</Field>. Giving two values to a
        group that is not multi-select gives <Field>Battery pack accepts a single option</Field>.
        In both cases the message names the group, so you know which control to go back to.
      </Warn>

      <P>
        Resolution is a read. It works on any revision, released or not, and it changes nothing —
        it does not create a variant part, and it does not write to the BOM. What you get is the
        answer to &ldquo;what does this configuration need?&rdquo;, which is the question a build
        or a quote actually asks.
      </P>
      <P>
        Deleting an option value, or a whole group, removes the conditions built on it from every
        BOM line — the confirmation tells you how many lines that is. A line left with no
        conditions at all afterwards is unconditional, which means it starts appearing in every
        configuration. Read the count before you confirm.
      </P>

      <SeeAlso
        slugs={['building-the-ebom', 'working-with-parts', 'baselines-and-bom-compare']}
      />
    </>
  ),
};
