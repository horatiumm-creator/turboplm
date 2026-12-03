import { Typography } from 'antd';
import { useAuth } from '../auth/AuthContext';
import QualificationRegister from '../components/supplier/QualificationRegister';

const { Text, Paragraph } = Typography;

/**
 * The supplier-qualification register, across every supplier.
 *
 * WHAT THIS PAGE IS FOR, and the one thing it refuses to do: a qualification is a decision —
 * somebody approved this supplier, for this scope, against this evidence, on this day — and
 * separately a fact about the clock, which is whether the certificate behind that decision is
 * still in date. Those are two fields, `status` and `effectiveStatus`, and this page shows
 * both on every row. Collapsing them either loses the decision (nobody is named for a
 * qualification that reads only "Expired") or hides the lapse (a Qualified tag over a
 * certificate that ran out in March).
 *
 * The register itself lives in `components/supplier/QualificationRegister`, which the
 * per-supplier modal on the suppliers list also renders: the rules about the two statuses,
 * about rows with no expiry recorded, and about redacted evidence belong to the data rather
 * than to one of the two screens, so there is one implementation of them.
 *
 * There is no detail route and no `/qualifications/:id`. A qualification has no number column
 * on purpose — it is identified by its supplier and its scope — so there is nothing for a
 * per-row page to be addressed by, and everything a row holds fits on its row.
 */
export default function Qualifications() {
  const { user } = useAuth();
  const canEdit = user?.role !== 'VIEWER';

  return (
    <div>
      <Typography.Title level={3} style={{ marginTop: 0 }}>
        Supplier qualifications
      </Typography.Title>

      <Paragraph type="secondary" style={{ maxWidth: 940 }}>
        A <Text strong>qualification</Text> records that somebody approved a supplier to supply —
        for a stated scope, against a named piece of evidence, from a given day, and often until
        a given day. The decision and the date are two different facts, and this register keeps
        them apart: <Text strong>Decided</Text> is what a person chose and is the only thing
        stored, while <Text strong>Is now</Text> is that same decision read against today&rsquo;s
        date. A qualification whose certificate has lapsed reads as Expired without anything
        having been rewritten and without anybody having run anything — there is no nightly job
        in this product, and no status here depends on one.
      </Paragraph>

      <Paragraph type="secondary" style={{ maxWidth: 940 }}>
        An expired qualification is <Text strong>reported</Text>, never quietly downgraded to
        Suspended: suspending a supplier is a decision with an author, a lapsed certificate is
        nobody&rsquo;s decision at all, and writing one over the other would invent a fact rather
        than merely hide one. And a qualification with <Text strong>no expiry recorded</Text> is
        not one that expires a long time from now: there is no date on it to compare against, so
        a &ldquo;lapsing within N days&rdquo; filter can never return it and nobody is ever
        reminded about it. Those rows are counted beside the matching ones below.
      </Paragraph>

      <QualificationRegister canEdit={canEdit} />
    </div>
  );
}
