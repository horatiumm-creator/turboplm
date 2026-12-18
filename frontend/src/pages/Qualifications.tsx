import { Typography } from 'antd';
import { useAuth } from '../auth/AuthContext';
import QualificationRegister from '../components/supplier/QualificationRegister';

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

      {/*
        Both paragraphs that stood here — what a qualification is, Decided versus Is now, why an
        expiry is reported rather than written, and what "no expiry recorded" means — are in the
        `supplier-qualification` help article, which the header's help button offers on this
        route. They were 1,160 characters of explanation served to everybody on every visit,
        including the people who read this register daily.
      */}
      <QualificationRegister canEdit={canEdit} />
    </div>
  );
}
