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
  OL,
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
  slug: 'component-obsolescence',
  title: 'Component obsolescence',
  group: 'sourcing',
  summary:
    'Filing manufacturer notices against the MPNs they name, what attaching one writes onto the part, and how to read the risk report — including the number it deliberately will not give you.',
  keywords: [
    'pcn',
    'eol',
    'end of life',
    'nrnd',
    'not recommended for new designs',
    'discontinued',
    'last time buy',
    'ltb',
    'lifetime buy',
    'product change notification',
    'product discontinuation notice',
    'mpn',
    'aml',
    'approved manufacturer list',
    'lifecycle',
    'obsolete',
    'replacement part',
    'second source',
    'risk report',
    'supply risk',
  ],
  appRoutes: ['/obsolescence', '/parts/:id'],
  body: () => (
    <>
      <P>
        <Path>Sourcing &rsaquo; Obsolescence</Path> has two tabs. <Btn>Notices</Btn> is the register
        of what manufacturers have told you, as received. <Btn>Risk</Btn> is the report of what this
        organisation is exposed to as a result. Open it from{' '}
        <Link to="/obsolescence">Obsolescence</Link> in the Sourcing section of the rail.
      </P>
      <P>
        <Term word="notice">one letter or bulletin from one manufacturer</Term>, filed once and
        then attached to each of the manufacturer part numbers it names. The filing is the record;
        the attachment is what makes it reach your parts.
      </P>

      <H2>Filing a notice</H2>
      <P>
        Press <Btn>File a notice</Btn> on the <Btn>Notices</Btn> tab. A <Role>VIEWER</Role> can read
        the register and does not see the button.
      </P>
      <Steps
        items={[
          {
            title: 'Pick the Kind',
            detail:
              'PCN, EOL, NRND or Discontinued, as the bulletin describes itself. The field says what turns on the choice: a PCN asserts no lifecycle at all; EOL, NRND and DISCONTINUED do.',
          },
          {
            title: 'Pick the Manufacturer that sent it',
            detail:
              'Every MPN you attach later must be made by this manufacturer. If the manufacturer list cannot be loaded, the field falls back to a numeric Manufacturer id and says why rather than pretending to offer a picker.',
          },
          {
            title: 'Title it as the notice titles itself',
            detail:
              'Required. Put the manufacturer’s own reference in Reference, so somebody can quote it back to them.',
          },
          {
            title: 'Transcribe the dates',
            detail:
              'Issued at, Effective at and Last-time-buy at. These are calendar days, not instants, and they are the fields every later decision rests on.',
          },
          {
            title: 'Record the Replacement MPN if the notice names one',
            detail:
              'It is adopted onto a part only where the part has none — a supplier’s default suggestion does not overwrite an engineer’s chosen alternate.',
          },
          {
            title: 'Press File',
            detail:
              'The notice gets a number of its own, MN-10001 upward, and the toast quotes it back: "MN-10014 filed".',
          },
        ]}
      />
      <P>
        Notice numbers run in one sequence across all four kinds rather than one per kind. A notice
        number is a filing reference people quote at each other, and <Field>Kind</Field> is editable
        — numbering by kind would mean either renumbering a filed record when somebody corrects it,
        or two notices sharing a number.
      </P>
      <Warn>
        A last-time-buy date before the issue date is refused with the field named:{' '}
        <Msg>
          lastTimeBuyAt is before issuedAt — a last-time-buy date cannot precede the notice that
          announced it. Check the transcription.
        </Msg>{' '}
        This is almost always a typed year or a transposed day, and it is checked loudly because
        this is the one field every obsolescence decision is made from.
      </Warn>
      <Note>
        <Field>Effective at</Field> is not the last ship date. The notice says when the change takes
        effect; the last ship date is a separate fact about when the factory stops shipping, and
        nothing on this form writes it.
      </Note>

      <H2>Attaching the MPNs the notice names</H2>
      <P>
        Click a row in the register to open the notice. Underneath its details is the list of{' '}
        <Field>MPNs on this notice</Field> with the count beside it, and, for anybody who can edit,
        an <Field>Attach an MPN</Field> panel.
      </P>
      <P>
        Choose the <Field>Part</Field> the MPN sits on, then the <Field>MPN</Field> itself from
        that part&rsquo;s approved manufacturer list. The MPN list stays disabled until a part is
        chosen, because there is no way to search manufacturer parts across the whole master —
        and a notice names an MPN you already know the part for. Each option shows the
        manufacturer beside the MPN, so a row made by the wrong manufacturer is visible before
        you press anything rather than after. Add an optional <Field>Disposition</Field> — your
        decision about this MPN in a few words, <Em>last-time-buy</Em> or <Em>requalify</Em> —
        and press <Btn>Attach</Btn>.
      </P>
      <Warn>
        <Strong>Attaching writes the part&rsquo;s lifecycle.</Strong> This is not a filing action
        with no consequences: the notice&rsquo;s assertion is copied onto the manufacturer part
        there and then — lifecycle, end-of-life announced date, last-time-buy date and replacement
        MPN. The toast says what happened: &ldquo;MPN attached — the part lifecycle was advanced if
        the notice said so.&rdquo;
      </Warn>
      <P>
        The MPN must be made by the manufacturer that sent the notice. Anything else comes back as{' '}
        <Msg>That manufacturer part is made by a different manufacturer than the notice is from</Msg>
        . There is no database relationship forcing that — the check exists because an item attached
        across manufacturers means somebody picked the wrong row out of a long list, and the next
        thing the server would do is write an end-of-life date onto whatever they picked. A conflict
        costs one re-click; the alternative is a live part reported obsolete, or an obsolete one
        nobody looks at again. One item per notice and MPN, so a repeat is refused with{' '}
        <Msg>This notice already names that manufacturer part</Msg>.
      </P>

      <H3>The lifecycle only ever moves forward</H3>
      <P>
        The order is <Field>Unknown</Field> → <Field>Active</Field> →{' '}
        <Field>Not recommended</Field> → <Field>EOL announced</Field> → <Field>Obsolete</Field>, and
        attaching a notice only ever moves a part along it. Never back.
      </P>
      <P>
        Notices arrive out of order in real life. A distributor forwards an old NRND bulletin
        months after the manufacturer&rsquo;s EOL letter, and the inbox order has nothing to do with
        the order things were decided in. A bulletin saying the part is merely not recommended must
        not be able to un-announce an end-of-life, so it cannot. A <Field>PCN</Field> asserts no
        lifecycle at all and moves nothing.
      </P>
      <P>
        Where two notices name two last-time-buy dates on the same MPN,{' '}
        <Strong>the earliest binds</Strong>. The column header on the register says so. Taking the
        later date would tell purchasing they have more time than they do, which is the single most
        expensive error this feature can make; taking the earlier one at worst buys stock sooner
        than strictly necessary.
      </P>

      <H3>The facts are carried onto the part, so deleting the notice changes nothing</H3>
      <P>
        Everything a notice asserts is copied onto the manufacturer part, rather than being read
        back through the notice whenever somebody asks. That has one visible consequence, and both
        the <Btn>Detach</Btn> and the <Btn>Delete notice</Btn> confirmations spell it out before you
        commit: the lifecycle, end-of-life announced date, last-time-buy date and replacement MPN{' '}
        <Em>survive</Em>. Deleting removes the filing, not the facts, and the toast repeats it:
        &ldquo;Notice deleted. The lifecycle facts it carried onto the parts remain.&rdquo;
      </P>
      <P>
        That is the point of carrying them across. If the lifecycle lived only on the notice, a
        tidy-up — a superseded bulletin deleted, a duplicate filing removed — would quietly make an
        ending part look live again. A record that forgets an end-of-life when somebody deletes an
        email is worse than no record.
      </P>
      <Note>
        For the same reason, editing a notice&rsquo;s dates does not reach back into the parts
        already attached to it. A correction to a notice is a prompt for a human to go and look at
        the part, not a licence for an edit to rewrite facts somebody has since acted on.
      </Note>

      <H2>The manufacturer&rsquo;s lifecycle is not your sourcing status</H2>
      <P>
        Rule OB3, and the reason the risk table has two chip columns that look deliberately
        different. They are two different facts about the same MPN and they are never merged.
      </P>
      <UL
        items={[
          <>
            <Field>Lifecycle</Field> is <Strong>the manufacturer&rsquo;s fact</Strong>: Active, Not
            recommended, EOL announced, Obsolete, Unknown. It is written by the notices you attach,
            and it is theirs, not yours.
          </>,
          <>
            <Field>Sourcing status — ours</Field> is{' '}
            <Strong>this organisation&rsquo;s own decision</Strong>: preferred, approved, alternate,
            or one you have stopped using. It is changed on the part&rsquo;s <Btn>Sourcing</Btn> tab
            and nowhere on this screen. The chip is prefixed <Field>OURS</Field> and styled
            differently so no glance can read one column as the other.
          </>,
        ]}
      />
      <P>
        They disagree constantly and both answers are legitimate. A part you still call preferred
        can be end-of-life at the factory — that is exactly what the months between an EOL
        announcement and the last ship date look like while you burn down stock and qualify a
        replacement. A manufacturer announcing EOL does not get to decide that you have dropped the
        part, and a supplier&rsquo;s email does not get to edit a procurement decision. Merging them
        would let one silently rewrite the other, in whichever direction happened to be written
        last.
      </P>

      <H2>Reading the risk report</H2>
      <P>
        The <Btn>Risk</Btn> tab opens with an <Em>As of</Em> timestamp, a <Btn>Refresh</Btn> button
        and six counts.
      </P>
      <OL
        items={[
          'At risk — NRND, EOL announced or obsolete',
          'Unknown lifecycle — nobody has asked yet',
          'Last-time-buy passed — a date exists and has gone by',
          'Last-time-buy with no date — absent, which is not distant',
          'At risk, restricted — counted, identity withheld',
          'Unknown, restricted — counted, identity withheld',
        ]}
      />
      <P>
        The counts come from count queries over everything. The two tables below them are capped —
        a hundred at-risk rows, two hundred unknown ones — and the banner between them says so:{' '}
        <Em>The counts above are complete; the tables below are capped.</Em> A short table is not a
        small problem, and the report adds a note naming both numbers when it has truncated a list.
      </P>

      <H3>The at-risk table</H3>
      <P>
        One row per MPN the manufacturer has stopped standing behind, with the internal part it
        hangs off, both status columns, the last-time-buy, the units of the products it reaches, and
        the sort inputs that placed it where it is. Expand a row for the products it reaches, with
        the BOM path to each, and the notices that said so.
      </P>
      <P>
        There is no composite risk score. The report publishes its sort <Em>inputs</Em> instead —{' '}
        <Field>Last-time-buy bucket</Field>, <Field>Units shipped</Field>, <Field>Lifecycle</Field>,
        in precedence order, with each row&rsquo;s own values in its <Field>Sort inputs</Field> cell
        — because one blended number would hide which input mattered for a given row.
      </P>

      <H3>No date is its own bucket</H3>
      <P>
        The last-time-buy buckets are <Field>Passed</Field>, <Field>Within 30 days</Field>,{' '}
        <Field>Within 90 days</Field>, <Field>Within a year</Field>, <Field>Later</Field> and{' '}
        <Field>No date given</Field>.
      </P>
      <P>
        That last one is not a tidy-up for missing data. An absent last-time-buy is not a distant
        one, and it is certainly not a passed one, so it is never rendered as either. The cell says
        it in words beneath the tag: <Em>No last-time-buy date has been given — that is not the same
        as a distant one.</Em> <Field>Passed</Field> is true only when a date exists and has gone
        by, and days remaining go negative once it has — <Em>42 days ago — the window has shut</Em>.
      </P>
      <P>
        These rows sort last because they cannot be ordered against a date, and the report says so
        rather than letting the position imply safety: &ldquo;They sort last because they cannot be
        ordered against a date, not because they are less urgent — nobody has been told when the
        window shuts.&rdquo;
      </P>

      <H3>The Unknown lifecycle table</H3>
      <P>
        Its own section, never folded in with the at-risk rows and never counted as Active.{' '}
        <Field>Unknown</Field> means nobody has asked the manufacturer, which is a different state
        from &ldquo;we asked and they still ship it&rdquo; and a far more common one — it is the
        default for every AML row until somebody files something. The report states that too:
        &ldquo;That is not low risk: nobody has asked the manufacturer. They are listed separately
        rather than counted as active.&rdquo;
      </P>
      <P>
        These rows are deliberately lighter than the at-risk rows: the MPN, the manufacturer, the
        internal part, and whether there is a <Field>Notice on file</Field>. The action an unknown
        row implies is &ldquo;go and ask the manufacturer&rdquo;, which needs nothing more than
        that. A notice on file with no lifecycle recorded from it is the interesting case — it is
        evidence that a conversation happened and that its answer was never written down.
      </P>

      <H3>Rows you cannot read are counted, not dropped</H3>
      <P>
        An at-risk MPN hanging off an internal part your access does not reach appears as a{' '}
        <Field>Restricted</Field> tag with its identity stripped, and it is counted in{' '}
        <Field>At risk, restricted</Field> and <Field>Unknown, restricted</Field>. Those two cards
        are on screen at zero as well as above it, so a zero is a statement rather than an absence.
        Unit counts carry their own excluded figure for the same reason:{' '}
        <Em>12 units excluded because you may not read them</Em>.
      </P>
      <P>
        A report that silently omitted them would answer &ldquo;no outstanding exposure&rdquo; when
        there are three, which is the one error this screen must not make. Nothing in the
        notification path leaks the other way either: telling somebody that an MPN on a part they
        cannot see is going end-of-life would hand them everything the access rules are there to
        withhold.
      </P>

      <H2>There is no recommended buy quantity</H2>
      <Warn>
        <Strong>
          Nothing on this screen tells you how many to buy, and that is a decision rather than a
          gap.
        </Strong>{' '}
        A last-time-buy quantity is a function of demand over the remaining life of the product, and
        that demand is not in this database — nobody has committed to it. Every number TurboPLM
        could produce would rest on an assumption it had invented for you: that next year looks like
        last year, that shipped history is the forecast, that the open build is the whole pipeline.
        The report says so at the top of the tab in its own words:{' '}
        <Msg>
          This report states what is known, not how many to buy. The quantity depends on demand
          nobody has committed to, so the inputs are listed and the arithmetic is left to a person.
        </Msg>
      </Warn>
      <P>
        What you get instead is everything that <Em>was</Em> retrieved, per row, in the{' '}
        <Field>Units of the products reached</Field> cell:
      </P>
      <UL
        items={[
          'Units shipped, and units in build now, for the products this MPN reaches.',
          'The period the dated shipments actually span, with its first and last date — not a tidy twelve months, the real window.',
          'How many shipments carry no date at all and are therefore not inside that period, called out separately because they would otherwise inflate a rate computed from it.',
          'The products reached, with the BOM path, plus a count of those reached but not readable by you.',
          'Days remaining until last-time-buy, negative once it has passed.',
        ]}
      />
      <P>
        You multiply. Take the shipped units over the period they genuinely span to get a rate,
        decide which of the reached products are still being quoted and which are winding down, add
        what is in build, add service and spares cover, add yield loss, and then add your own margin
        for being wrong. Every one of those steps needs something this process does not have: you
        know which programmes have a future, and the database does not.
      </P>
      <Note>
        If your organisation genuinely has committed demand, the forecast belongs where that demand
        lives, under a name that says whose assumption it is. A number produced here would arrive
        with no owner and the authority of a system field, which is the worst of both.
      </Note>

      <H2>The two actions on a risk row</H2>
      <P>
        Both risk tables end in an <Path>Actions</Path> column. <Btn>Impact</Btn> opens a drawer
        headed with the MPN and what it reaches — the per-MPN walk upwards that the truncation
        note on a long product list points at. Anyone who can read the part can run it.
      </P>
      <P>
        <Btn>Set lifecycle</Btn> is the deliberate human override. It is hidden from a{' '}
        <Role>VIEWER</Role>, and refused unless you have write access to the internal part. It is
        the one place a lifecycle can be walked <Em>backwards</Em> — manufacturers do reinstate
        parts, and the record has to be able to say so, which attaching a notice never can. The
        form carries the lifecycle, the three dates and the replacement MPN together, and it is
        the whole set: a date left blank there is cleared.
      </P>

      <SeeAlso
        slugs={[
          'suppliers-and-manufacturers',
          'substance-compliance',
          'working-with-parts',
          'change-orders',
        ]}
      />
    </>
  ),
};
