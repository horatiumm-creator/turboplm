import type { HelpArticle } from '../../types';
import {
  Btn,
  Field,
  H2,
  H3,
  Link,
  Note,
  P,
  Role,
  SeeAlso,
  Steps,
  Term,
  UL,
  Warn,
} from '../../prose';

export const article: HelpArticle = {
  slug: 'baselines-and-bom-compare',
  title: 'Comparing structures: BOM Compare and Baselines',
  group: 'product',
  summary:
    'Two ways to answer "what changed": compare any two live revisions, or freeze a structure now and compare against that snapshot later.',
  keywords: [
    'diff',
    'difference',
    'delta',
    'snapshot',
    'freeze',
    'as released',
    'what changed',
    'compare bom',
    'baseline',
    'configuration',
    'added',
    'removed',
  ],
  appRoutes: ['/compare', '/baselines'],
  body: () => (
    <>
      <P>
        Two tools answer &ldquo;what changed?&rdquo;, and which one you want depends on whether
        the thing you are comparing against still exists as a live revision.
      </P>
      <UL
        items={[
          <>
            <Link to="/compare">BOM Compare</Link> — put any two revisions side by side, right
            now. Nothing is stored.
          </>,
          <>
            <Link to="/baselines">Baselines</Link> — freeze a structure today, exactly as it
            stands, and compare against that snapshot in six months when every part in it has
            moved on.
          </>,
        ]}
      />

      <H2>BOM Compare</H2>
      <Steps
        items={[
          {
            title: 'Pick the left side',
            detail:
              'Search a part by number or name, then choose one of its revisions. The revision list shows each one with its state, e.g. "Rev B — In Work".',
          },
          {
            title: 'Pick the right side',
            detail:
              'The same again. The two sides need not be the same part — comparing two different products is a normal thing to want.',
          },
          {
            title: 'Press Compare',
            detail:
              'The result appears below, and the two revisions go into the address bar, so the link you paste into a ticket reopens exactly this comparison.',
          },
        ]}
      />
      <H3>Reading the result</H3>
      <P>
        Four tiles across the top count <Field>Added</Field>, <Field>Removed</Field>,{' '}
        <Field>Changed</Field> and <Field>Unchanged</Field>. They count every level of the
        structure, not just the top — a quantity changed four levels down is in the{' '}
        <Field>Changed</Field> tile.
      </P>
      <P>
        Below them is the indented tree, expanded, with the left side&rsquo;s find number,
        quantity and revision beside the right side&rsquo;s, and each row tagged and tinted:
      </P>
      <UL
        items={[
          <>
            <Field>Added</Field> — on the right only. Its whole subtree comes with it.
          </>,
          <>
            <Field>Removed</Field> — on the left only, likewise.
          </>,
          <>
            <Field>Changed</Field> — on both sides but not identical. The{' '}
            <Field>Changed</Field> column at the far right names exactly which fields differ, out
            of quantity, uom, findNumber, refDesignators, notes and revision. The differing values
            themselves are shown in bold.
          </>,
          <>
            <Field>Unchanged</Field> — the same on both sides.
          </>,
        ]}
      />
      <P>
        Children are matched by part, not by find number or by position, so renumbering a line
        does not read as a removal and an addition. Each side expands through the child&rsquo;s
        resolved revision, so <Field>revision</Field> appearing in the Changed column means the two
        sides resolve that child to different revisions — which is often the change you were
        looking for and did not know about.
      </P>
      <Note>
        The comparison goes fifteen levels deep, and a part that reappears on its own ancestor
        branch is tagged <Field>cycle</Field> and stops expanding, exactly as in the BOM tree.
      </Note>
      <P>
        You do not have to arrive here through the pickers. A change order&rsquo;s affected-item
        rows carry a <Btn>Compare</Btn> action that opens this view with the from and to revisions
        already filled in, which is the fastest way to see what a change actually did.
      </P>

      <H2>Baselines</H2>
      <P>
        <Term word="A baseline">a stored snapshot of one revision&rsquo;s whole resolved
        structure</Term>, including the revision letter of every child as it stood at the moment
        it was taken. That last part is the point. A revision keeps changing what it resolves to
        as its children are revised and released; a baseline does not. It keeps saying what it
        said.
      </P>
      <P>Take one at the moments you will later want to reason about: a pilot build, a customer shipment, a design freeze, a released configuration.</P>
      <Steps
        items={[
          {
            title: 'Press New baseline',
            detail: 'Top right of the baselines page. A VIEWER does not get the button.',
          },
          {
            title: 'Choose the part and revision',
            detail: 'Search by part number or name, then pick the revision to snapshot.',
          },
          {
            title: 'Name it',
            detail:
              'Required, up to 120 characters, and worth doing properly — "Pilot build 1" or "Rev B release snapshot" reads better in a year than "baseline 3". The description is where you say why the snapshot was taken.',
          },
        ]}
      />
      <P>
        The list shows the name and description, the root part with its revision, how many lines
        were captured, who took it and when. <Btn>View</Btn> opens the stored tree: part, revision
        letter, find number, quantity and unit of measure at every level.
      </P>

      <H3>Comparing two baselines</H3>
      <P>
        Tick exactly two rows in the list and press <Btn>Compare selected</Btn>. The text beside
        the button tells you how many you have selected and whether it is ready. The result uses
        the same view as BOM Compare — the same four tiles, the same statuses, the same indented
        tree — except that the revision column compares the stored revision letters rather than
        live revisions, because that is what a snapshot holds.
      </P>

      <H3>Deleting a baseline, and what it protects</H3>
      <P>
        A baseline can be deleted by the person who created it or by an <Role>ADMIN</Role>. Anyone
        else is refused with{' '}
        <Field>Only the creator or an administrator can delete this baseline</Field>.
      </P>
      <Warn>
        A part that appears in any baseline cannot be deleted — the attempt is refused with{' '}
        <Field>Part is referenced by a baseline and cannot be deleted</Field>. That is the
        snapshot doing its job: a baseline whose parts could be deleted out from under it would no
        longer be a record of anything. If the part genuinely has to go, delete the baselines that
        hold it first, deliberately.
      </Warn>

      <SeeAlso
        slugs={[
          'building-the-ebom',
          'working-with-parts',
          'change-orders',
          'lifecycle-and-the-edit-gate',
        ]}
      />
    </>
  ),
};
