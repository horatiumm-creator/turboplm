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
  Strong,
  Term,
  UL,
  Warn,
} from '../../prose';

export const article: HelpArticle = {
  slug: 'supplier-qualification',
  title: 'Supplier qualification',
  group: 'sourcing',
  summary:
    'Whether a supplier is approved to supply, against what evidence, and until when — and why an expired qualification is reported as expired rather than quietly suspended.',
  keywords: [
    'qualification',
    'qualified',
    'approved supplier',
    'approved vendor list',
    'avl',
    'asl',
    'supplier approval',
    'vendor approval',
    'audit',
    'certificate',
    'certification',
    'iso 9001',
    'as9100',
    'iatf',
    'expiry',
    'expires',
    'expired',
    'lapsed',
    'renewal',
    'recertification',
    'provisional',
    'conditional approval',
    'suspended',
    'withdrawn',
    'disqualified',
    'scope of approval',
  ],
  appRoutes: ['/qualifications', '/suppliers'],
  body: () => (
    <>
      <P>
        A <Term word="qualification">a recorded decision that a supplier is approved to supply,
        against named evidence, until a named date</Term> answers three questions at once: is this
        supplier approved, on what basis, and for how much longer. The register across every
        supplier is at <Path>Sourcing &rsaquo; Qualifications</Path>, and each supplier&rsquo;s own
        qualifications are on their record.
      </P>
      <P>
        A supplier can hold more than one, because approval is usually scoped. &ldquo;Machined
        aluminium parts&rdquo; and &ldquo;injection moulding&rdquo; are separate decisions with
        separate evidence and separate expiry dates, and collapsing them into one supplier-level
        flag loses the only part anybody needs when they are choosing where to place an order.
      </P>
      <Note>
        Qualifications have no number of their own. A qualification is identified by its supplier
        and its scope, not by a document number — a generated <Field>SQ-10001</Field> nobody asked
        for would just be a second identifier for the same row. Refusals call it{' '}
        <Field>qualification #412</Field>.
      </Note>

      <H2>The four statuses are decisions</H2>
      <UL
        items={[
          <>
            <Field>Qualified</Field> — approved to supply within the scope.
          </>,
          <>
            <Field>Provisional</Field> — approved, with reservations. First article pending, a
            corrective action outstanding, an audit finding not yet closed.
          </>,
          <>
            <Field>Suspended</Field> — somebody has decided to stop buying from them, for now.
          </>,
          <>
            <Field>Withdrawn</Field> — approval has been taken away.
          </>,
        ]}
      />
      <P>
        Each of those is something a person decided, on a date, and the record names them. Changing
        the status, the grant date or the expiry date re-stamps who decided it; editing the scope,
        the notes or swapping in a better scan of the same certificate does not, because none of
        those change what was decided.
      </P>

      <H2>Expiry is read off the clock, not written by a job</H2>
      <P>
        <Strong>Expired is not one of the four statuses</Strong>, and that is on purpose. A
        qualification does not become a different decision at midnight by itself. So every row
        carries two things, and the register gives each its own column:{' '}
        <Field>Decided</Field> is the status somebody recorded, and is the only one stored.{' '}
        <Field>Is now</Field> is that same decision read against today&rsquo;s date — which for a
        qualified supplier whose certificate ran out last month reads <Field>Expired</Field>,
        with the recorded <Field>Qualified</Field> still visible beside it.
      </P>
      <P>
        Keeping both on the row is the point. <Field>Is now</Field> alone would lose the fact
        that somebody did approve this supplier; <Field>Decided</Field> alone would report a
        lapsed certificate as a live approval. The filter above the table matches{' '}
        <Field>Decided</Field>, not <Field>Is now</Field> — so filtering by{' '}
        <Field>Qualified</Field> still returns rows that read as <Field>Expired</Field>, because
        expiry is computed on every read and is not a status anybody wrote.
      </P>
      <Note>
        There is no overnight task in this product, so nothing has to have run for that to be
        right. The comparison is made on the read that reports it. A certificate that lapsed an
        hour ago reads as lapsed an hour later, with nobody having touched anything.
      </Note>
      <Warn>
        An expired qualification is never quietly rewritten to <Field>Suspended</Field>.{' '}
        <Field>Suspended</Field> is somebody&rsquo;s decision to stop buying from a supplier; a
        lapsed certificate is nobody&rsquo;s decision at all. Writing one over the other invents a
        fact rather than hiding one, which is the quieter and worse mistake. Expiry only overrides
        the two statuses that <Em>permit</Em> supply — reporting a withdrawn qualification as
        expired would overwrite <Em>why</Em> it stopped being usable.
      </Warn>

      <H3>No expiry recorded is not &ldquo;expires far away&rdquo;</H3>
      <P>
        Leaving <Field>Expires</Field> blank is allowed, and it means something specific: nobody
        has been told when this approval runs out. The screen shows <Field>No expiry recorded</Field>{' '}
        rather than a dash, never sorts it as though it were the longest-dated row, and gives it
        its own bucket.
      </P>
      <Warn>
        When you filter by <Field>Expiring within</Field>, those rows <Em>cannot</Em> match — a
        filter is a comparison against a date, and they have no date. The screen counts them and
        says how many, because otherwise it would answer &ldquo;nothing lapsing&rdquo; for the
        suppliers nobody ever set a review date for, which are precisely the ones worth looking
        at.
      </Warn>
      <P>
        Days remaining goes negative once the date has passed, and the register reads it out as{' '}
        <Em>42 days overdue</Em>. Sorted soonest-first, the already-lapsed come first, which is the
        order somebody chasing certificates actually works in.
      </P>
      <P>
        With no horizon set, the register orders by <Field>qualifiedAt</Field> instead — newest
        decision first, making no claim about expiry. That is deliberate rather than an
        oversight: the unfiltered register includes the open-ended rows, and sorting those by a
        date they do not have would place them somewhere the data does not support. The register
        states which ordering it used under the table, because the two answer different
        questions.
      </P>

      <H2>Evidence</H2>
      <P>
        A qualification can point at the document that evidences it — the certificate, the audit
        report, the first-article inspection. Documents are access-controlled, and that cuts both
        ways:
      </P>
      <UL
        items={[
          <>
            Attaching a document you cannot read answers as though the document did not exist. It
            has to, or attaching one and reading its number back out of the register would be a
            way of discovering documents you have no access to.
          </>,
          <>
            A qualification whose evidence you cannot read still shows the evidence row, marked{' '}
            <Field>Restricted</Field> with nothing to click. Dropping it instead would make the
            qualification read as having <Em>no</Em> evidence at all, which is a different and much
            more comfortable fact than the truth.
          </>,
        ]}
      />
      <P>
        An expiry date earlier than the grant date is refused by the server with{' '}
        <Msg>
          expiresAt (2026-01-01) is before qualifiedAt (2026-06-01) — a qualification cannot
          expire before it was granted
        </Msg>
        . The form&rsquo;s date picker disables those days as you go, but it cannot catch an edit
        that moves <Field>Granted on</Field> past an expiry date you never opened, so the
        server&rsquo;s sentence is shown word for word when it comes back. Nothing in the database
        enforces this underneath.
      </P>

      <H2>Ending one, and deleting one</H2>
      <P>
        To end a qualification that has run its course, set it to <Field>Withdrawn</Field> or{' '}
        <Field>Suspended</Field>. That keeps the decision and the person who made it, and the
        supplier&rsquo;s history reads correctly: they <Em>were</Em> qualified, and now they are
        not.
      </P>
      <Warn>
        <Btn>Delete</Btn> is for a row recorded in error — against the wrong supplier, or entered
        twice. Deleting a real qualification leaves the supplier with no qualification history at
        all, which reads as &ldquo;never qualified&rdquo; rather than &ldquo;no longer
        qualified&rdquo;. Deleting is not refused on any status, because a mistake is usually
        noticed later and nothing in the record distinguishes the mistake from the decision — but
        the audit trail keeps who deleted what.
      </Warn>

      <H2>Who can do what</H2>
      <P>
        Suppliers are not one of the access-controlled item types, so qualifications are governed
        by role alone: an <Role>ENGINEER</Role> or an <Role>ADMIN</Role> can record and change
        them, and a <Role>VIEWER</Role> can read the register and see none of the buttons. The one
        exception is the evidence document, which carries its own access.
      </P>
      <P>
        Open the <Link to="/qualifications">qualification register</Link>, or a supplier&rsquo;s
        own record from <Link to="/suppliers">Suppliers</Link>.
      </P>

      <SeeAlso
        slugs={[
          'suppliers-and-manufacturers',
          'rfqs-and-quotes',
          'documents-and-the-vault',
          'quality-ncrs-and-capas',
        ]}
      />
    </>
  ),
};
