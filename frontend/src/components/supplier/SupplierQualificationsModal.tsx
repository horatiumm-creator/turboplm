import { Modal, Typography } from 'antd';
import type { SupplierSummary } from '../../api/types';
import QualificationRegister from './QualificationRegister';

const { Text, Paragraph } = Typography;

/**
 * One supplier's qualification register, opened from the suppliers list.
 *
 * The suppliers page is a list with a modal per supplier, so this is a modal too rather than a
 * new route — and the table inside it is the same `QualificationRegister` the `/qualifications`
 * page renders, with the Supplier column off and the supplier fixed on the create form. The
 * alternative, a second table written for this one view, is a second place for the two-status
 * rule and the no-expiry rule to drift.
 *
 * `destroyOnClose` is deliberate: the register fetches on mount, so closing and reopening a
 * supplier asks the server again instead of showing what was true when the modal was last
 * open. Filters and page do not survive a close either, which is the right default for a
 * dialog that answers "where does this supplier stand".
 */
export default function SupplierQualificationsModal({
  supplier,
  open,
  canEdit,
  onClose,
}: {
  supplier: SupplierSummary | null;
  open: boolean;
  canEdit: boolean;
  onClose: () => void;
}) {
  return (
    <Modal
      title={supplier ? `Qualifications — ${supplier.code} ${supplier.name}` : 'Qualifications'}
      open={open}
      onCancel={onClose}
      footer={null}
      width={1100}
      destroyOnClose
    >
      <Paragraph type="secondary">
        Every row carries the decision somebody recorded and what that decision means today. An
        empty table here means this supplier has <Text strong>never been qualified</Text> — it
        does not mean a qualification lapsed, and a lapsed one is still listed.
      </Paragraph>
      {supplier && (
        <QualificationRegister
          supplier={{ id: supplier.id, code: supplier.code, name: supplier.name }}
          canEdit={canEdit}
        />
      )}
    </Modal>
  );
}
