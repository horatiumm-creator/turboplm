import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  DatePicker,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Tag,
  Typography,
} from 'antd';
import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import * as api from '../../api/client';
import { ApiError } from '../../api/client';
import type {
  DocumentSummary,
  Qualification,
  QualificationItem,
  QualificationStatus,
  QualificationSupplierRef,
  SupplierSummary,
} from '../../api/types';
import { businessDayToIso } from '../meta';
import { Hint } from '../Hint';
import { STORED_STATUS_OPTIONS, RESTRICTED_EVIDENCE } from './qualificationMeta';

const { Text, Paragraph } = Typography;

/**
 * Record or amend one supplier qualification.
 *
 * WHAT THIS FORM REFUSES TO IMPLY, and why each one is here:
 *
 * 1. THAT 'EXPIRED' IS SOMETHING YOU CAN CHOOSE. The status Select is built from
 *    `STORED_STATUS_OPTIONS`, which has four members. Expiry is computed on read from
 *    `expiresAt` (rule SQ1) and there is no column that can hold it, so the way to say "this
 *    has run out" is to record the date it ran out on. The way to say "we have stopped buying
 *    from them" is SUSPENDED or WITHDRAWN, which is a different fact with a different author
 *    (rule SQ2).
 *
 * 2. THAT THE PICKER'S RULE IS THE SERVER'S RULE. `expiresAt` before `qualifiedAt` is refused
 *    with a 400 naming the field (rule SQ4), and the picker disables those days so the common
 *    case never round-trips. It cannot prevent the case the server is actually guarding:
 *    on a PATCH the check compares the EFFECTIVE pair, so moving `qualifiedAt` past a stored
 *    `expiresAt` the user never opened is refused by a check this picker cannot see. The
 *    server's sentence is therefore rendered verbatim rather than replaced by a local message.
 *
 * 3. THAT A RESTRICTED EVIDENCE DOCUMENT IS NO EVIDENCE. When the row being edited cites a
 *    document the reader cannot see, its id is null and there is nothing to put in the Select.
 *    Sending `evidenceDocumentId: null` from an empty control would DETACH evidence that is on
 *    file, on a save the user made for some other field entirely. So the field is replaced by
 *    the Restricted tag, `evidenceDocumentId` is left out of the PATCH body altogether, and
 *    replacing the document is a separate, deliberate click.
 *
 * 4. THAT A QUALIFICATION CAN BE MOVED. The supplier is chosen on create and fixed afterwards:
 *    PATCH refuses `supplierId` outright rather than ignoring it, because re-pointing a row
 *    would carry this approval, this evidence and this expiry onto a different company. A row
 *    against the wrong supplier is deleted and recorded again (rule SQ6).
 *
 * The dates are DAYS, not instants — `businessDayToIso` on the way in and the UTC calendar day
 * on the way back out. `dayjs(iso)` would be the bug: a value stored as 2026-08-01T00:00:00Z
 * loads into the picker as 31 July for every reader west of UTC, and saving it back then moves
 * the certificate a day earlier for everybody.
 */

/** The inverse of `businessDayToIso` for a picker: the stored UTC day at LOCAL midnight. */
const businessDayToPicker = (iso: string | null): Dayjs | null =>
  iso === null ? null : dayjs(iso.slice(0, 10));

interface QualificationFormValues {
  supplierId: number;
  status: QualificationStatus;
  qualifiedAt: Dayjs;
  expiresAt?: Dayjs | null;
  scope?: string;
  evidenceDocumentId?: number | null;
  notes?: string;
}

export interface QualificationFormModalProps {
  open: boolean;
  /** The row being amended, or null to record a new one. */
  target: Qualification | null;
  /**
   * The supplier a new row is recorded against when the form is opened from inside one
   * supplier's view. Null on the register, where the supplier has to be chosen.
   */
  supplier?: QualificationSupplierRef | null;
  onClose: () => void;
  /** The saved row AND its `notes` — the envelope says what the answer is missing. */
  onSaved: (item: QualificationItem, created: boolean) => void;
}

export default function QualificationFormModal({
  open,
  target,
  supplier = null,
  onClose,
  onSaved,
}: QualificationFormModalProps) {
  const [form] = Form.useForm<QualificationFormValues>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [suppliers, setSuppliers] = useState<SupplierSummary[]>([]);
  const [supplierError, setSupplierError] = useState<string | null>(null);
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [docLoading, setDocLoading] = useState(false);
  const docTimer = useRef<number | undefined>(undefined);

  /**
   * Whether the user has asked to replace evidence they cannot read. False keeps
   * `evidenceDocumentId` out of the PATCH body entirely — see the header, point 3.
   */
  const [replaceRestricted, setReplaceRestricted] = useState(false);

  const editing = target !== null;
  const evidence = target?.evidenceDocument ?? null;
  const evidenceRestricted = evidence !== null && 'redacted' in evidence;

  const qualifiedAtValue = Form.useWatch('qualifiedAt', form);
  const expiresAtValue = Form.useWatch('expiresAt', form);

  const fetchDocuments = useCallback(async (search: string) => {
    setDocLoading(true);
    try {
      const res = await api.listDocuments({ search: search || undefined, pageSize: 20 });
      setDocuments(res.items);
    } catch {
      // A failed document search leaves the picker empty rather than the form unusable: the
      // evidence document is optional, and the register's own error handling covers the rest.
      setDocuments([]);
    } finally {
      setDocLoading(false);
    }
  }, []);

  const handleDocSearch = (value: string) => {
    window.clearTimeout(docTimer.current);
    docTimer.current = window.setTimeout(() => void fetchDocuments(value), 300);
  };

  useEffect(() => () => window.clearTimeout(docTimer.current), []);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setReplaceRestricted(false);
    form.resetFields();
    if (target !== null) {
      form.setFieldsValue({
        supplierId: target.supplier.id,
        status: target.status,
        qualifiedAt: businessDayToPicker(target.qualifiedAt) ?? undefined,
        expiresAt: businessDayToPicker(target.expiresAt),
        scope: target.scope ?? undefined,
        // Null when there is nothing attached AND when what is attached is restricted; the
        // restricted case is told apart by `evidenceRestricted`, never by this being empty.
        evidenceDocumentId:
          target.evidenceDocument !== null && !('redacted' in target.evidenceDocument)
            ? target.evidenceDocument.id
            : null,
        notes: target.notes ?? undefined,
      });
    } else if (supplier !== null) {
      form.setFieldsValue({ supplierId: supplier.id });
    }
    void fetchDocuments('');
    // The supplier list is only needed to CHOOSE one, which only a create on the register does.
    if (target === null && supplier === null) {
      setSupplierError(null);
      void (async () => {
        try {
          setSuppliers(await api.listSuppliers());
        } catch (err) {
          setSuppliers([]);
          setSupplierError(
            err instanceof ApiError ? err.message : 'Could not load the list of suppliers'
          );
        }
      })();
    }
  }, [open, target, supplier, form, fetchDocuments]);

  const submit = async (values: QualificationFormValues) => {
    const qualifiedAt = businessDayToIso(values.qualifiedAt);
    if (qualifiedAt === null) {
      setError('A qualification needs the day it was granted.');
      return;
    }
    setSaving(true);
    setError(null);
    const scope = values.scope?.trim() ? values.scope.trim() : null;
    const notes = values.notes?.trim() ? values.notes.trim() : null;
    try {
      if (target === null) {
        const item = await api.createQualification(values.supplierId, {
          status: values.status,
          qualifiedAt,
          expiresAt: businessDayToIso(values.expiresAt),
          scope,
          evidenceDocumentId: values.evidenceDocumentId ?? null,
          notes,
        });
        onSaved(item, true);
      } else {
        // `supplierId` is never sent: the server refuses the field with a 400 rather than
        // ignoring it, so sending it would turn every edit into a failure.
        const item = await api.updateQualification(target.id, {
          status: values.status,
          qualifiedAt,
          expiresAt: businessDayToIso(values.expiresAt),
          scope,
          notes,
          // Omitted entirely while a restricted document stays attached — see the header.
          ...(evidenceRestricted && !replaceRestricted
            ? {}
            : { evidenceDocumentId: values.evidenceDocumentId ?? null }),
        });
        onSaved(item, false);
      }
      onClose();
    } catch (err) {
      // The server's own sentence, including the 400 that names `expiresAt` and `qualifiedAt`
      // against the merged pair, and the 409 that says the row moved under this edit.
      setError(err instanceof ApiError ? err.message : 'Could not save this qualification');
    } finally {
      setSaving(false);
    }
  };

  const docOptions = documents.map((d) => ({ value: d.id, label: `${d.docNumber} — ${d.title}` }));
  // The search need not contain the row's own document — prepended so the field shows a number
  // rather than a bare id.
  if (evidence !== null && !('redacted' in evidence) && !docOptions.some((o) => o.value === evidence.id)) {
    docOptions.unshift({ value: evidence.id, label: `${evidence.docNumber} — ${evidence.title}` });
  }

  const supplierOptions =
    supplier !== null || target !== null
      ? [
          {
            value: (target?.supplier ?? supplier)?.id ?? 0,
            label: `${(target?.supplier ?? supplier)?.code} — ${(target?.supplier ?? supplier)?.name}`,
          },
        ]
      : suppliers.map((s) => ({ value: s.id, label: `${s.code} — ${s.name}` }));

  return (
    <Modal
      title={editing ? 'Amend this qualification' : 'Record a qualification'}
      open={open}
      onOk={() => form.submit()}
      okText={editing ? 'Save' : 'Record'}
      confirmLoading={saving}
      onCancel={onClose}
      width={680}
      forceRender
    >
      {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} />}
      {supplierError && (
        <Alert type="error" showIcon message={supplierError} style={{ marginBottom: 16 }} />
      )}

      <Form form={form} layout="vertical" onFinish={(values) => void submit(values)}>
        <Form.Item
          name="supplierId"
          label="Supplier"
          rules={[{ required: true, message: 'Pick the supplier this qualification is for' }]}
          tooltip={
            editing
              ? "A qualification's supplier cannot be changed — the server refuses it. If this was recorded against the wrong company, delete it and record it against the right one."
              : undefined
          }
        >
          <Select
            showSearch
            optionFilterProp="label"
            disabled={editing || supplier !== null}
            placeholder="Search by code or name"
            options={supplierOptions}
          />
        </Form.Item>

        {/*
          Point 1 of the header used to be stated twice: in the Select, which simply has no
          EXPIRED option, and again in a full-width info Alert above the form repeating six
          sentences on every open. The four options ARE the fact, so the banner bought nothing
          but height in a modal that is already tall — and a reader who has seen it once skips
          that whole region, which is where the red save errors appear. The fact stays visible
          in the dropdown; the reasoning is one hover away.
        */}
        <Form.Item
          name="status"
          label={
            <>
              Status — the decision you are recording
              <Hint align="middle" title="There is no Expired to choose">
                The status is what <Text strong>you are deciding</Text>, and there are four of
                them. Whether a qualification has lapsed is worked out from the expiry date every
                time the register is read — so to say &ldquo;this has run out&rdquo;, record the
                date it ran out on. To say &ldquo;we have stopped buying from them&rdquo;, choose{' '}
                <Text strong>Suspended</Text> or <Text strong>Withdrawn</Text>: that is a decision
                with an author, and writing it over a lapsed certificate would invent one.
              </Hint>
            </>
          }
          rules={[{ required: true, message: 'Pick what is being decided' }]}
        >
          {/* Four options. EXPIRED is not among them and cannot be: rule SQ1. */}
          <Select options={STORED_STATUS_OPTIONS} placeholder="Qualified, Provisional, …" />
        </Form.Item>

        <Space size={16} style={{ display: 'flex' }} align="start">
          <Form.Item
            name="qualifiedAt"
            label="Granted on"
            style={{ width: 220 }}
            rules={[{ required: true, message: 'The day it was granted is required' }]}
            tooltip="A day, not a time. A date in the past is fine — this is a record of when the decision was made."
          >
            <DatePicker
              style={{ width: '100%' }}
              // Symmetric with the field below: the pair has to stay in order whichever end of
              // it the user is editing.
              disabledDate={(current) =>
                !!expiresAtValue && current.startOf('day').isAfter(expiresAtValue.startOf('day'))
              }
            />
          </Form.Item>
          <Form.Item
            name="expiresAt"
            label="Expires on"
            style={{ width: 220 }}
            // The second half of the deleted Alert. The field's own placeholder already says
            // "No expiry recorded"; what moved in here is the consequence of leaving it so —
            // that such a row can never come back from a "lapsing within N days" filter.
            tooltip="Leave empty for no expiry recorded — that is not “expires a long time from now”: those rows can never be returned by a “lapsing within N days” filter, so nobody will be reminded about them. Equal to the grant date is allowed — a one-day certificate is legal."
          >
            <DatePicker
              style={{ width: '100%' }}
              placeholder="No expiry recorded"
              disabledDate={(current) =>
                !!qualifiedAtValue &&
                current.startOf('day').isBefore(qualifiedAtValue.startOf('day'))
              }
            />
          </Form.Item>
        </Space>

        <Form.Item
          name="scope"
          label="Scope"
          tooltip="What this qualification covers. A qualification is identified by its supplier and its scope — there is no number column — so two rows for one supplier are told apart by this."
        >
          <Input placeholder="e.g. CNC machined aluminium parts, ISO 9001:2015" maxLength={200} />
        </Form.Item>

        {evidenceRestricted && !replaceRestricted ? (
          <Form.Item
            label="Evidence document"
            tooltip="You do not have access to the attached document, so it cannot be shown or re-selected here."
          >
            <Space direction="vertical" size={4} style={{ width: '100%' }}>
              <Space size={8}>
                <Tag>Restricted</Tag>
                <Text type="secondary">on file, and it stays attached when you save</Text>
              </Space>
              <Paragraph type="secondary" style={{ margin: 0, fontSize: 12 }}>
                {RESTRICTED_EVIDENCE}
              </Paragraph>
              <Button size="small" onClick={() => setReplaceRestricted(true)}>
                Replace it with a document I can see
              </Button>
            </Space>
          </Form.Item>
        ) : (
          <Form.Item
            name="evidenceDocumentId"
            label="Evidence document"
            tooltip="The certificate or audit report behind the decision. A document you cannot read is refused exactly like one that does not exist, so attaching it cannot be used to find out that it is there."
            extra={
              evidenceRestricted ? (
                <Text type="warning">
                  Saving now <Text strong>detaches</Text> the restricted document that is
                  currently on file. Leave this empty and it is replaced by nothing at all.{' '}
                  <Button
                    type="link"
                    size="small"
                    style={{ padding: 0 }}
                    onClick={() => setReplaceRestricted(false)}
                  >
                    Keep the restricted document
                  </Button>
                </Text>
              ) : undefined
            }
          >
            <Select
              allowClear
              showSearch
              placeholder="Optional — search by document number or title"
              filterOption={false}
              onSearch={handleDocSearch}
              loading={docLoading}
              options={docOptions}
              notFoundContent={docLoading ? 'Searching…' : 'No documents found'}
            />
          </Form.Item>
        )}

        <Form.Item
          name="notes"
          label="Notes"
          tooltip="This row's own free text — a person's note. It is a different thing from the advisory notes the register prints above the table, which come from the server and say what an answer is missing."
        >
          <Input.TextArea rows={3} maxLength={5000} />
        </Form.Item>

        {editing && (
          <Text type="secondary" style={{ fontSize: 12 }}>
            Changing the status, the grant date or the expiry re-attributes the decision to you.
            Editing the scope, the notes or swapping in a better scan of the same certificate does
            not — those do not change what was decided.
          </Text>
        )}
      </Form>
    </Modal>
  );
}
