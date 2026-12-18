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
  UL,
  Warn,
} from '../../prose';

/**
 * Sources: CONTRACTS "## BB" (rules BB1–BB3, bulk BOM editing) and "## RP" (rules RP1–RP3,
 * replacing a part across BOMs); backend/src/routes/bomBulk.ts and backend/src/routes/replace.ts
 * for the refusal wording; components/part/BomTab.tsx for the "Renumber in tens" button, the
 * operations it builds and the toolbar it sits on; components/part/ReplacePartModal.tsx for the
 * counts, the column headings and the reason labels; pages/PartDetail.tsx for where the
 * part-level button lives and who sees it.
 */
export const article: HelpArticle = {
  slug: 'reworking-a-bom',
  title: 'Reworking a BOM',
  group: 'product',
  summary:
    'Putting the find numbers back in order in one pass, and swapping a part for another everywhere it is used — including why most usages cannot be changed.',
  keywords: [
    'renumber',
    'resequence',
    'find number',
    'balloon',
    'bulk edit',
    'batch',
    'mass change',
    'replace',
    'swap',
    'supersede',
    'substitute',
    'interchange',
    'obsolete',
    'end of life',
    'eol',
    'last time buy',
    'where used',
    'rework',
    'tidy up',
  ],
  appRoutes: ['/parts/:id'],
  body: () => (
    <>
      <P>
        The <Btn>eBOM</Btn> tab edits one line at a time, which is the right shape for one change
        of mind. This article is about the two jobs that are not: putting the find numbers back
        into order after a few rounds of insertions and deletions, and swapping one part for
        another everywhere it is used.
      </P>
      <P>
        Both are single requests rather than a loop of edits, and in both cases that is the
        feature rather than an optimisation — the reasons are below.
      </P>

      <H2>Renumbering the find numbers</H2>
      <P>
        <Btn>Renumber in tens</Btn> is on the eBOM toolbar, between{' '}
        <Btn>Import from CAD</Btn> and <Btn>Add component</Btn>. It reassigns the
        first-level find numbers as 10, 20, 30 and so on, following the order the table is
        already showing them in, and it does the whole thing in one request.
      </P>
      <P>
        The button is only there while the revision is In Work — the edit gate applies to this
        exactly as it does to a single line — and only when there is more than one first-level
        line, because below that there is nothing to resequence.
      </P>
      <P>
        Tens rather than ones for the same reason new lines are issued in tens: it leaves room.
        After renumbering, a line that belongs between 20 and 30 can be given 25 without
        touching anything else. Renumbering is the thing to do when you have run out of that
        room, or when the numbers no longer match the balloons on the drawing.
      </P>
      <P>
        A line already sitting on its target number is left out of the request altogether. An
        update that changes nothing is still an audit entry saying somebody edited the line, and
        a trail full of those makes the real edits harder to find later. When every line is
        already in place nothing is sent at all and the page says{' '}
        <Msg>The find numbers are already 10, 20, 30…</Msg>.
      </P>

      <H3>Why this is one request and not twenty</H3>
      <P>
        Done a line at a time, a resequence collides with itself. A find number is unique within
        a parent revision, so the instant you set line A to 20 while line B still holds 20, the
        save is refused — and the two lines you most often want to swap are exactly the case that
        hits it. The fix by hand is a detour: move B to a number nobody is using, move A to 20,
        then move B to 30. Three edits, and a temporary value you have to remember to clear up,
        to exchange two lines.
      </P>
      <P>
        A batch has neither problem, and both halves of that are deliberate. Every rule is
        checked against the BOM the batch <Em>would produce</Em> rather than the one currently
        stored, so freeing a number and filling it in the same breath is legal where
        one-at-a-time editing refused it. And the lines whose numbers change are first written to
        a parking range above everything in play, then written to their real values, so no moment
        in the middle ever has two lines holding one number. Removing that detour is the whole
        reason the button exists instead of a hint telling you to work around it.
      </P>
      <Warn>
        It is all or nothing. One refused line fails the whole request and nothing at all is
        written, because a half-applied resequence is a structure nobody designed and you cannot
        tell which half landed without diffing the BOM against what you meant. Refusals name the
        operation that caused them, so the message reads like{' '}
        <Msg>
          operations[3]: find number 30 would be used twice on this BOM once the whole batch is
          applied
        </Msg>
        .
      </Warn>
      <Note>
        There is no need to clear the <Field>As of</Field> date first.{' '}
        <Btn>Renumber in tens</Btn> always covers the whole first level of the revision, even
        when the filter is hiding part of it — renumbering only the visible lines would ask for
        a number a hidden line already holds, which is what the refusal above describes. With a
        filter on, the confirmation says so: it reports the count as every line of the
        revision, including the ones the <Field>As of</Field> filter is hiding.
      </Note>
      <Note>
        A batch is capped at 500 operations. A first level longer than that answers{' '}
        <Msg>
          operations has 640 entries, more than the 500 this endpoint accepts. Split it, or use
          the spreadsheet import for a whole-BOM load.
        </Msg>{' '}
        — which is the honest answer, since a BOM of that size is a load rather than an edit. That
        import is not on this toolbar: it is on{' '}
        <Link to="/erp">ERP Exchange</Link>, in the <Path>Import</Path> card with{' '}
        <Btn>BOM lines</Btn> selected.
      </Note>
      <P>
        Only the first level moves, and only the find numbers. Deeper rows in the tree belong to
        the child revisions and are renumbered by opening the child part; quantities, units,
        reference designators, notes and effectivity are left exactly as they were.
      </P>

      <H2>Replacing a part across BOMs</H2>
      <P>
        <Btn>Replace across BOMs</Btn> is on the revision row above the tabs, with the other
        revision actions, rather than on any one revision&rsquo;s eBOM tab. That placement is
        the point: the action rewrites <Em>other</Em> assemblies&rsquo; BOMs, not this
        part&rsquo;s own structure. A <Role>VIEWER</Role> does not see it.
      </P>
      <P>
        This is the action the obsolescence report implies. When a component is going
        end-of-life and you have settled on what replaces it, <Btn>Where Used</Btn> names the
        assemblies that carry it; this makes the swap without opening each of them by hand.
      </P>
      <Warn>
        <Strong>Most usages normally cannot be changed, and that is not a fault.</Strong> A BOM
        may only be edited while its revision is In Work, and a released BOM is the record of
        what was released — editing it would rewrite what shipped. So on a part that has been in
        production for a while, &ldquo;three of these forty can be changed&rdquo; is the normal
        answer, and the other thirty-seven are listed with a reason each rather than left out.
        The screen is built this way because the alternative is worse than useless: quietly
        changing the three and reporting success would leave you believing the part was gone from
        your product.
      </Warn>
      <Steps
        items={[
          {
            title: 'Press Replace across BOMs',
            detail:
              'The dialog is titled "Replace <part number> across BOMs" and opens with nothing selected.',
          },
          {
            title: 'Choose the replacement',
            detail:
              'The box reads "Replace with… (search by part number or name)" and searches as you type. The part you are standing on is not in the list — a part cannot replace itself.',
          },
          {
            title: 'Read the preview',
            detail:
              'It runs as soon as you choose, and writes nothing. Four counts appear, then up to two tables: what would change, and what cannot. A note above them says so in words: "Nothing has been changed yet — this is a preview of what the swap would do."',
          },
          {
            title: 'Press the Replace button',
            detail:
              'It names the number it is about to change — "Replace 3 usages" — and stays disabled while that number is zero. Close leaves without writing anything. Nothing is written until you press it.',
          },
        ]}
      />
      <P>
        The preview being the default is not caution for its own sake. A structural edit across
        assemblies other people own is not something to do because a request arrived without a
        flag, so the safe reading of the instruction is always the preview.
      </P>

      <H3>The four counts</H3>
      <UL
        items={[
          <>
            <Field>Usages in total</Field> — every BOM line anywhere in the workspace that
            carries this part, at any lifecycle state.
          </>,
          <>
            <Field>Would change</Field> — the lines the swap can actually write. After you apply
            it, the same figure is relabelled <Field>Changed</Field>.
          </>,
          <>
            <Field>Cannot change</Field> — the lines left exactly as they are, each with its own
            reason.
          </>,
          <>
            <Field>Restricted</Field> — usages in assemblies you are not allowed to read.
          </>,
        ]}
      />
      <P>
        All four sit in one row at the same size, and the table of blocked usages is never
        collapsed behind a &ldquo;show more&rdquo;. The count that cannot be changed is not a
        footnote to the count that can — on an established part it is usually the larger of the
        two, and it is the number that tells you how much work is left.
      </P>

      <H3>Why a usage cannot be changed</H3>
      <P>
        Each blocked row carries its own verdict in the <Field>Why not</Field> column, with a
        sentence under it. The whole operation is never failed on the first obstacle, because a
        swap across forty assemblies will always hit one somewhere, and failing everything at
        that point would make the feature useless exactly when it matters.
      </P>
      <UL
        items={[
          <>
            <Field>Revision is not In Work</Field> — by far the commonest, and the one the whole
            screen is shaped around:{' '}
            <Msg>
              Revision B is RELEASED and cannot be modified. A released BOM records what was
              released — revise the part and make the change on the new revision.
            </Msg>{' '}
            The remedy is to revise that parent and make the change on the new revision, usually
            under a change order.
          </>,
          <>
            <Field>No write access</Field> —{' '}
            <Msg>
              You do not have write access to this assembly, so this usage was left as it is.
            </Msg>{' '}
            Somebody who can write that assembly has to make the same swap.
          </>,
          <>
            <Field>Replacement already on this BOM</Field> — the parent already carries the
            replacement, and a part may appear only once per revision. See below.
          </>,
          <>
            <Field>Would create a cycle</Field> — the parent is reachable from the replacement,
            so the swap would make the structure contain itself. The message names both parts.
          </>,
        ]}
      />

      <H3>Two lines are not merged</H3>
      <P>
        Where the replacement is already on the assembly, the obvious-looking move would be to
        add the quantities together and delete the old line. The swap refuses instead:
      </P>
      <P>
        <Msg>
          BRK-200 is already on this BOM, and a part may appear only once per revision. Decide
          whether the two uses should be merged, and by what quantity — this endpoint will not
          guess.
        </Msg>
      </P>
      <P>
        Whether those are two uses of one part or one use and a spare is a judgement about the
        design, and it is often recorded nowhere but the reference designators. Summing them
        would silently change a quantity that somebody chose. Open that assembly and decide.
      </P>

      <H3>Restricted assemblies are counted, never dropped</H3>
      <P>
        Where you cannot read the parent, the row still appears — as a plain{' '}
        <Field>Restricted</Field> tag instead of a link to the part — and it is still counted:
      </P>
      <P>
        <Msg>
          2 usages are in an assembly you may not read, shown as &ldquo;Restricted&rdquo;. They
          are counted here and were not changed — somebody with access to them has to make the
          same swap.
        </Msg>
      </P>
      <P>
        Dropping those rows would be the more comfortable screen and the wrong one. A total that
        silently omitted them would tell you the part had been dealt with everywhere while two
        assemblies still carried it, and nothing on the page would ever say otherwise.
      </P>

      <H3>What the swap changes, and what it leaves alone</H3>
      <P>
        Only the child part on the line changes. The find number, quantity, unit of measure,
        reference designators and effectivity are all untouched, because they record the{' '}
        <Em>position</Em> in the assembly rather than which part sits in it — position 40 is still
        position 40 when a different connector goes into it.
      </P>
      <P>
        There is one exception, and it is reported rather than left for you to find. Where a line
        pinned a specific revision of the part being replaced, the pin cannot carry across — it
        names a revision of a part that is no longer on the line — so it is cleared and the
        number of lines affected is stated:
      </P>
      <P>
        <Msg>
          2 lines pinned a specific revision of CON-118. A pin names a revision of the part being
          replaced and cannot carry across, so it was cleared and those lines now resolve to the
          released revision of CON-119.
        </Msg>
      </P>
      <Warn>
        If the facts change while the swap runs — somebody releases one of those revisions, or
        makes the same swap from another window — fewer lines match than were planned, and you
        get the numbers rather than a success message:{' '}
        <Msg>
          28 of 30 usages were replaced — the rest changed while this ran (a release, or the same
          swap from elsewhere). Re-run the preview to see the current state.
        </Msg>{' '}
        Choose the replacement again to re-run the preview and see where things actually stand.
      </Warn>
      <Note>
        The swap is a BOM edit and nothing more. It does not mark the old part obsolete, revise
        anything, raise a change order or submit anything for review. Retiring the old part and
        revising the released assemblies that still carry it are separate jobs, and the blocked
        table is the list of assemblies they apply to.
      </Note>

      <SeeAlso
        slugs={[
          'building-the-ebom',
          'component-obsolescence',
          'lifecycle-and-the-edit-gate',
          'effectivity-alternates-and-find-numbers',
        ]}
      />
    </>
  ),
};
