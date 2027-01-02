import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  DatePicker,
  Descriptions,
  Form,
  Input,
  Modal,
  Result,
  Select,
  Skeleton,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  CalendarOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  FileDoneOutlined,
  PlusOutlined,
  RocketOutlined,
  RollbackOutlined,
  SafetyCertificateOutlined,
  SendOutlined,
  StopOutlined,
  SwapOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import * as api from '../api/client';
import { ApiError } from '../api/client';
import type {
  PartCategory,
  PartDetail as PartDetailDto,
  RevisionDetail,
  RevisionSummary,
  TransitionAction,
} from '../api/types';
import {
  businessDayToIso,
  CategoryTag,
  CATEGORY_OPTIONS,
  ECN_STATUS_META,
  formatBusinessDay,
  formatDate,
  LifecycleTag,
  LIFECYCLE_META,
} from '../components/meta';
import StageRow from '../components/part/StageRow';
import BomTab from '../components/part/BomTab';
import SignaturePanel from '../components/SignaturePanel';
import CbomTab from '../components/part/CbomTab';
import WhereUsedTab from '../components/part/WhereUsedTab';
import ProcessTab from '../components/part/ProcessTab';
import OptionsTab from '../components/part/OptionsTab';
import SourcingTab from '../components/part/SourcingTab';
import MaterialsTab from '../components/part/MaterialsTab';
import ComplianceTab from '../components/part/ComplianceTab';
import ReleaseReadinessModal from '../components/part/ReleaseReadinessModal';
import ReleaseCascadeModal from '../components/part/ReleaseCascadeModal';
import ReplacePartModal from '../components/part/ReplacePartModal';
import CommentThread from '../components/CommentThread';
import ActivityTimeline from '../components/ActivityTimeline';
import WatchToggle from '../components/WatchToggle';
import MaterialRequirementsCard from '../components/part/MaterialRequirementsCard';
import ItemAccessCard from '../components/ItemAccessCard';
import CostTab from '../components/part/CostTab';
import RequirementsTab from '../components/part/RequirementsTab';
import AttributesPanel from '../components/part/AttributesPanel';
import DocumentsCard from '../components/DocumentsCard';
import { useAuth } from '../auth/AuthContext';

interface EditPartFormValues {
  name: string;
  description?: string;
  category: PartCategory;
  uom: string;
}

/** Both writes of rule RM3 ask the same two questions, so they share a shape. */
interface ReplacementFormValues {
  supersededByPartId?: number;
  supersessionNote?: string;
}

interface EffectiveFromFormValues {
  effectiveFrom?: Dayjs | null;
}

interface RecallFormValues {
  reason: string;
}

/** Rule RM4's limit, said in the field rather than discovered as a 400. */
const RECALL_REASON_MAX = 2000;

/**
 * The inverse of `businessDayToIso` for a picker: the stored UTC day at LOCAL midnight.
 *
 * `dayjs(iso)` is the bug — a date stored as 2026-08-01T00:00:00Z loads into the picker as 31
 * July for every reader west of UTC, and saving it back moves the cut-in a day earlier for
 * everybody.
 */
const businessDayToPicker = (iso: string | null): Dayjs | null =>
  iso === null ? null : dayjs(iso.slice(0, 10));

export default function PartDetailPage() {
  const params = useParams<{ id: string }>();
  const partId = Number(params.id);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { message, modal } = AntdApp.useApp();
  const { user } = useAuth();
  const canEdit = user?.role !== 'VIEWER';

  const [part, setPart] = useState<PartDetailDto | null>(null);
  const [readinessOpen, setReadinessOpen] = useState(false);
  const [cascadeOpen, setCascadeOpen] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [partLoading, setPartLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [revision, setRevision] = useState<RevisionDetail | null>(null);
  const [revisionLoading, setRevisionLoading] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [editForm] = Form.useForm<EditPartFormValues>();

  const [noteDraft, setNoteDraft] = useState('');
  const [noteSaving, setNoteSaving] = useState(false);

  // ---- release management (rules RM2-RM4) ---------------------------------

  const [obsoleteOpen, setObsoleteOpen] = useState(false);
  const [obsoleteSaving, setObsoleteSaving] = useState(false);
  const [obsoleteForm] = Form.useForm<ReplacementFormValues>();
  const obsoleteReplacement = Form.useWatch('supersededByPartId', obsoleteForm);

  const [supersessionOpen, setSupersessionOpen] = useState(false);
  const [supersessionSaving, setSupersessionSaving] = useState(false);
  const [supersessionError, setSupersessionError] = useState<string | null>(null);
  const [supersessionForm] = Form.useForm<ReplacementFormValues>();
  const supersessionReplacement = Form.useWatch('supersededByPartId', supersessionForm);

  const [releaseOpen, setReleaseOpen] = useState(false);
  const [releaseSaving, setReleaseSaving] = useState(false);
  const [releaseForm] = Form.useForm<EffectiveFromFormValues>();

  const [effectiveOpen, setEffectiveOpen] = useState(false);
  const [effectiveSaving, setEffectiveSaving] = useState(false);
  const [effectiveForm] = Form.useForm<EffectiveFromFormValues>();

  const [recallOpen, setRecallOpen] = useState(false);
  const [recallSaving, setRecallSaving] = useState(false);
  const [recallError, setRecallError] = useState<string | null>(null);
  const [recallForm] = Form.useForm<RecallFormValues>();

  // One part picker for both places that name a replacement, searched server-side the way
  // ReplacePartModal searches. `pinnedOption` holds the part a form was opened on: it may be
  // nowhere in the page the search returns, and a Select with no matching option shows a
  // bare id.
  const [partOptions, setPartOptions] = useState<{ value: number; label: string }[]>([]);
  const [partSearching, setPartSearching] = useState(false);
  const [pinnedOption, setPinnedOption] = useState<{ value: number; label: string } | null>(null);

  // ---- data loading -------------------------------------------------------

  const fetchPart = useCallback(async () => {
    try {
      setPart(await api.getPart(partId));
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Something went wrong');
    }
  }, [partId]);

  useEffect(() => {
    setPart(null);
    setRevision(null);
    if (!Number.isFinite(partId)) {
      setLoadError('Invalid part id');
      setPartLoading(false);
      return;
    }
    setPartLoading(true);
    void fetchPart().finally(() => setPartLoading(false));
  }, [partId, fetchPart]);

  const revParam = searchParams.get('rev');
  const selectedRevId = useMemo(() => {
    if (!part) return undefined;
    const parsed = revParam !== null ? Number(revParam) : NaN;
    if (Number.isFinite(parsed) && part.revisions.some((r) => r.id === parsed)) {
      return parsed;
    }
    return part.revisions[0]?.id;
  }, [part, revParam]);

  const revRequestRef = useRef(0);
  const refetchRevision = useCallback(async () => {
    if (selectedRevId === undefined) return;
    const requestId = ++revRequestRef.current;
    try {
      const loaded = await api.getRevision(selectedRevId);
      // Drop stale responses: an older load must not overwrite a newer one.
      if (revRequestRef.current === requestId) setRevision(loaded);
    } catch (err) {
      if (revRequestRef.current === requestId) {
        message.error(err instanceof ApiError ? err.message : 'Something went wrong');
      }
    }
  }, [selectedRevId, message]);

  useEffect(() => {
    if (selectedRevId === undefined) return;
    setRevisionLoading(true);
    void refetchRevision().finally(() => setRevisionLoading(false));
  }, [selectedRevId, refetchRevision]);

  useEffect(() => {
    setNoteDraft(revision?.changeNote ?? '');
  }, [revision?.id, revision?.changeNote]);

  // A BOM or attribute edit changes what a signer signed, so every refresh has to make the
  // signature panel re-read its manifest — that read is what voids stale signatures.
  const [signatureKey, setSignatureKey] = useState(0);

  const handleChanged = useCallback(() => {
    void refetchRevision();
    void fetchPart();
    setSignatureKey((key) => key + 1);
  }, [refetchRevision, fetchPart]);

  // ---- helpers ------------------------------------------------------------

  const showError = useCallback(
    (err: unknown, title: string) => {
      if (err instanceof ApiError && err.status === 409) {
        modal.error({ title, content: err.message });
      } else {
        message.error(err instanceof ApiError ? err.message : 'Something went wrong');
      }
    },
    [modal, message]
  );

  const selectRevision = useCallback(
    (revId: number) => {
      setSearchParams({ rev: String(revId) });
    },
    [setSearchParams]
  );

  // ---- part actions -------------------------------------------------------

  const openEdit = () => {
    if (!part) return;
    editForm.setFieldsValue({
      name: part.name,
      description: part.description ?? '',
      category: part.category,
      uom: part.uom,
    });
    setEditOpen(true);
  };

  const handleEditOk = async () => {
    if (!part) return;
    let values: EditPartFormValues;
    try {
      values = await editForm.validateFields();
    } catch {
      return; // antd highlights invalid fields
    }
    setEditSaving(true);
    try {
      await api.updatePart(part.id, {
        name: values.name,
        description: values.description ?? '',
        category: values.category,
        uom: values.uom,
      });
      message.success('Part updated');
      setEditOpen(false);
      await fetchPart();
    } catch (err) {
      showError(err, 'Cannot update part');
    } finally {
      setEditSaving(false);
    }
  };

  const handleDelete = () => {
    if (!part) return;
    modal.confirm({
      title: 'Delete part',
      content: `Delete ${part.partNumber} — ${part.name}? All revisions, BOM lines and process plans of this part will be removed.`,
      okText: 'Delete',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await api.deletePart(part.id);
          message.success('Part deleted');
          navigate('/parts');
        } catch (err) {
          showError(err, 'Cannot delete part');
        }
      },
    });
  };

  // ---- revision actions ---------------------------------------------------

  /*
   * The transitions a confirm can carry on its own: submit and reject. Release takes an
   * optional effective date (rule RM2), obsolete an optional replacement (rule RM3) and recall
   * a required reason (rule RM4) — none of which a `modal.confirm` can collect — so those
   * three have form modals of their own further down.
   */
  const doTransition = (
    action: TransitionAction,
    opts: { title: string; content: string; okText: string; success: string; danger?: boolean }
  ) => {
    if (!revision) return;
    const revId = revision.id;
    modal.confirm({
      title: opts.title,
      content: opts.content,
      okText: opts.okText,
      okButtonProps: opts.danger ? { danger: true } : undefined,
      onOk: async () => {
        try {
          await api.transitionRevision(revId, action);
          message.success(opts.success);
          await Promise.all([fetchPart(), refetchRevision()]);
        } catch (err) {
          showError(err, opts.title);
        }
      },
    });
  };

  const handleNewRevision = () => {
    if (!part) return;
    modal.confirm({
      title: 'Create new revision',
      content: `Create the next revision of ${part.partNumber}? The BOM and process plan of the previous revision will be copied.`,
      okText: 'Create',
      onOk: async () => {
        try {
          const newRev = await api.createRevision(part.id);
          message.success(`Revision ${newRev.revision} created`);
          await fetchPart();
          setSearchParams({ rev: String(newRev.id) });
        } catch (err) {
          showError(err, 'Cannot create revision');
        }
      },
    });
  };

  const saveChangeNote = async () => {
    if (!revision) return;
    setNoteSaving(true);
    try {
      await api.updateRevision(revision.id, {
        changeNote: noteDraft.trim() === '' ? null : noteDraft,
      });
      message.success('Change note saved');
      await refetchRevision();
    } catch (err) {
      showError(err, 'Cannot save change note');
    } finally {
      setNoteSaving(false);
    }
  };

  // ---- release management: replacement, recall, phase-in ------------------

  const searchParts = useCallback(async (text: string) => {
    setPartSearching(true);
    try {
      const res = await api.listParts({ search: text, pageSize: 20 });
      setPartOptions(
        res.items.map((p) => ({ value: p.id, label: `${p.partNumber} — ${p.name}` }))
      );
    } catch {
      // A picker with nothing in it is the honest outcome of a failed search, and naming a
      // replacement is optional in both forms that use it — so this does not get its own error.
      setPartOptions([]);
    } finally {
      setPartSearching(false);
    }
  }, []);

  const openObsolete = () => {
    obsoleteForm.resetFields();
    setPinnedOption(null);
    setObsoleteOpen(true);
    void searchParts('');
  };

  const submitObsolete = async () => {
    if (!revision) return;
    let values: ReplacementFormValues;
    try {
      values = await obsoleteForm.validateFields();
    } catch {
      return; // antd highlights invalid fields
    }
    const revLabel = revision.revision;
    const replacementId = values.supersededByPartId;
    const note = values.supersessionNote?.trim();
    /*
     * Omitted rather than sent as null when no replacement was chosen. An explicit null CLEARS
     * the pointer, so sending one here would wipe a replacement this part already records
     * because somebody retired a second revision and left the field alone.
     */
    const body =
      replacementId === undefined
        ? {}
        : { supersededByPartId: replacementId, supersessionNote: note || null };
    setObsoleteSaving(true);
    try {
      await api.transitionRevision(revision.id, 'obsolete', body);
      message.success(`Revision ${revLabel} marked obsolete`);
      setObsoleteOpen(false);
      await Promise.all([fetchPart(), refetchRevision()]);
    } catch (err) {
      /*
       * Refusals are reported HERE rather than in `doTransition`, and that separation is the
       * point: retiring a revision is the one act on this page whose refusal could ever be
       * something to re-ask rather than report — end-of-life for a part that is still in
       * products is a real thing to do — and keeping it in its own handler is what stops such
       * a re-ask from ever reaching recall. A recall's 409 (rule RM4) lists things that have
       * already taken the release as settled fact, and nothing the reader can say makes a
       * recall rewrite the assembly that contains the revision.
       */
      showError(err, 'Cannot mark obsolete');
    } finally {
      setObsoleteSaving(false);
    }
  };

  const openSupersession = () => {
    if (!part) return;
    const current = part.supersededByPart;
    // Only a pointer the reader can see is editable here (the button says why), so only that
    // case prefills.
    const named = current !== null && !('redacted' in current) ? current : null;
    setPinnedOption(
      named ? { value: named.id, label: `${named.partNumber} — ${named.name}` } : null
    );
    supersessionForm.setFieldsValue({
      supersededByPartId: named?.id,
      supersessionNote: part.supersessionNote ?? undefined,
    });
    setSupersessionError(null);
    setSupersessionOpen(true);
    void searchParts('');
  };

  const submitSupersession = async () => {
    if (!part) return;
    let values: ReplacementFormValues;
    try {
      values = await supersessionForm.validateFields();
    } catch {
      return;
    }
    const replacementId = values.supersededByPartId ?? null;
    const note = values.supersessionNote?.trim();
    setSupersessionSaving(true);
    setSupersessionError(null);
    try {
      // Both fields every time, because this form shows the whole of what is recorded: the
      // note annotates the pointer, so clearing the pointer takes the note with it rather than
      // leaving a sentence about a replacement that is no longer there.
      await api.setPartSupersession(part.id, {
        supersededByPartId: replacementId,
        supersessionNote: replacementId === null ? null : note || null,
      });
      message.success(replacementId === null ? 'Replacement cleared' : 'Replacement recorded');
      setSupersessionOpen(false);
      await fetchPart();
    } catch (err) {
      // Inline: a refused cycle names the hop that closes the loop, and the reader fixes it in
      // the field they are looking at.
      setSupersessionError(
        err instanceof ApiError ? err.message : 'Could not record the replacement'
      );
    } finally {
      setSupersessionSaving(false);
    }
  };

  const openRelease = () => {
    releaseForm.resetFields();
    setReleaseOpen(true);
  };

  const submitRelease = async () => {
    if (!revision) return;
    let values: EffectiveFromFormValues;
    try {
      values = await releaseForm.validateFields();
    } catch {
      return;
    }
    const revLabel = revision.revision;
    // A day, not an instant: a picked day sent as a local midnight becomes the day before for
    // half the people reading it, and a cut-in date is the one date a shop floor acts on.
    const effectiveFrom = businessDayToIso(values.effectiveFrom);
    setReleaseSaving(true);
    try {
      await api.transitionRevision(revision.id, 'approve', { effectiveFrom });
      message.success(
        effectiveFrom === null
          ? `Revision ${revLabel} released`
          : `Revision ${revLabel} released, in force from ${formatBusinessDay(effectiveFrom)}`
      );
      setReleaseOpen(false);
      await Promise.all([fetchPart(), refetchRevision()]);
    } catch (err) {
      showError(err, 'Cannot release this revision');
    } finally {
      setReleaseSaving(false);
    }
  };

  const openEffective = () => {
    if (!revision) return;
    effectiveForm.setFieldsValue({ effectiveFrom: businessDayToPicker(revision.effectiveFrom) });
    setEffectiveOpen(true);
  };

  const submitEffective = async () => {
    if (!revision) return;
    let values: EffectiveFromFormValues;
    try {
      values = await effectiveForm.validateFields();
    } catch {
      return;
    }
    const effectiveFrom = businessDayToIso(values.effectiveFrom);
    setEffectiveSaving(true);
    try {
      await api.setRevisionEffectiveFrom(revision.id, effectiveFrom);
      message.success(
        effectiveFrom === null
          ? 'Effective date cleared — in force now'
          : `In force from ${formatBusinessDay(effectiveFrom)}`
      );
      setEffectiveOpen(false);
      await Promise.all([fetchPart(), refetchRevision()]);
    } catch (err) {
      showError(err, 'Cannot move the effective date');
    } finally {
      setEffectiveSaving(false);
    }
  };

  const openRecall = () => {
    recallForm.resetFields();
    setRecallError(null);
    setRecallOpen(true);
  };

  const submitRecall = async () => {
    if (!revision) return;
    let values: RecallFormValues;
    try {
      values = await recallForm.validateFields();
    } catch {
      return;
    }
    const revLabel = revision.revision;
    setRecallSaving(true);
    setRecallError(null);
    try {
      await api.transitionRevision(revision.id, 'recall', { reason: values.reason.trim() });
      message.success(`Revision ${revLabel} recalled and back In Work`);
      setRecallOpen(false);
      await Promise.all([fetchPart(), refetchRevision()]);
    } catch (err) {
      /*
       * Shown in the modal and NOT re-asked. A recall's 409 names every one of the five things
       * that have already taken the release as settled — a released assembly pinning this
       * revision, a unit built to it, a baseline, an actioned change order, a newer revision —
       * and there is no acknowledgement that overrides any of them: a recall rewrites the
       * revision, and it cannot rewrite the assembly that contains it or the unit somebody
       * shipped. The reason the reader typed stays in the field, because the way out is a new
       * revision rather than a second attempt at this one.
       */
      setRecallError(err instanceof ApiError ? err.message : 'Could not recall this release');
    } finally {
      setRecallSaving(false);
    }
  };

  // ---- render -------------------------------------------------------------

  if (partLoading && !part) {
    return (
      <Card>
        <Skeleton active paragraph={{ rows: 6 }} />
      </Card>
    );
  }

  if (!part) {
    return (
      <Result
        status="warning"
        title="Could not load part"
        subTitle={loadError ?? 'Something went wrong'}
        extra={
          <Button type="primary" onClick={() => navigate('/parts')}>
            Back to parts
          </Button>
        }
      />
    );
  }

  const revisionOptions = part.revisions.map((r) => ({
    value: r.id,
    label: `Rev ${r.revision} — ${LIFECYCLE_META[r.lifecycle].label}`,
  }));

  const managedByActiveEcn =
    revision?.ecn != null &&
    (revision.ecn.status === 'DRAFT' ||
      revision.ecn.status === 'IN_REVIEW' ||
      revision.ecn.status === 'APPROVED');

  const supersededBy = part.supersededByPart;
  /*
   * Rule X4 — narrow on `redacted` and never on `id`. The redacted node's `id` IS null, so an
   * id test reads "replaced by a part you cannot see" as "not replaced at all", which is the
   * one reading that is actively wrong.
   */
  const supersededByRestricted = supersededBy !== null && 'redacted' in supersededBy;

  /*
   * Rule RM2. Compared as an instant, the way the server's `resolveDisplayRevision` compares it
   * (`effectiveFrom <= now`), so this page never calls a revision in force earlier than the
   * resolver that decides which revision the shop floor is shown.
   */
  const effectiveFuture =
    revision?.effectiveFrom != null && dayjs(revision.effectiveFrom).isAfter(dayjs());

  // The part itself is left out: a part superseded by itself is refused by name (rule RM3).
  const replacementOptions = (
    pinnedOption && !partOptions.some((o) => o.value === pinnedOption.value)
      ? [pinnedOption, ...partOptions]
      : partOptions
  ).filter((o) => o.value !== part.id);

  /* One way to choose a part, as ReplacePartModal does it: the server searches, and
     `filterOption={false}` stops antd filtering the page it sent back a second time. */
  const replacementPicker = (
    <Select
      showSearch
      allowClear
      placeholder="Search by part number or name"
      filterOption={false}
      loading={partSearching}
      onSearch={(text) => void searchParts(text)}
      options={replacementOptions}
    />
  );

  const historyColumns: ColumnsType<RevisionSummary> = [
    {
      title: 'Rev',
      dataIndex: 'revision',
      key: 'revision',
      render: (_, r) => (
        <Space size={8}>
          <Typography.Link onClick={() => selectRevision(r.id)}>Rev {r.revision}</Typography.Link>
          {r.id === selectedRevId && <Tag color="processing">Viewing</Tag>}
        </Space>
      ),
    },
    {
      title: 'Lifecycle',
      dataIndex: 'lifecycle',
      key: 'lifecycle',
      render: (_, r) => <LifecycleTag lifecycle={r.lifecycle} />,
    },
    {
      title: 'Change note',
      dataIndex: 'changeNote',
      key: 'changeNote',
      ellipsis: true,
      render: (_, r) => r.changeNote || '—',
    },
    {
      title: 'Created by',
      dataIndex: 'createdBy',
      key: 'createdBy',
      render: (_, r) => r.createdBy.name,
    },
    {
      title: 'Created',
      dataIndex: 'createdAt',
      key: 'createdAt',
      render: (_, r) => formatDate(r.createdAt),
    },
    {
      title: 'Released',
      dataIndex: 'releasedAt',
      key: 'releasedAt',
      render: (_, r) => formatDate(r.releasedAt),
    },
  ];

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card>
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              flexWrap: 'wrap',
              gap: 12,
            }}
          >
            <Space align="center" size={12} wrap>
              <Typography.Title level={3} style={{ margin: 0 }}>
                {part.partNumber} — {part.name}
              </Typography.Title>
              <CategoryTag category={part.category} />
            </Space>
            {canEdit && (
              <Space>
                <Button icon={<EditOutlined />} onClick={openEdit}>
                  Edit
                </Button>
                {/*
                  Rule RM3's second write path. The replacement is usually settled after the
                  part was retired, and a wrong pointer has to be correctable — so this is
                  offered once the part is retired or already carries one; on a live part there
                  is nothing to point at yet. Not offered while the pointer is RESTRICTED: the
                  form cannot show a part the reader may not see, and saving it would clear a
                  pointer they were never able to read.
                */}
                {!supersededByRestricted &&
                  (supersededBy !== null || part.revisions[0]?.lifecycle === 'OBSOLETE') && (
                    <Button onClick={openSupersession}>
                      {supersededBy === null ? 'Set replacement' : 'Change replacement'}
                    </Button>
                  )}
                <Button danger icon={<DeleteOutlined />} onClick={handleDelete}>
                  Delete
                </Button>
              </Space>
            )}
          </div>
          {/*
            Rule RM3 — at the top of the part, not in a tab. "Do not use this part number" is
            the first thing a reader of this page needs to come away with, and the answer they
            actually arrived for is what to use instead.
          */}
          {supersededBy !== null && (
            <Alert
              type="warning"
              showIcon
              message={
                <Space size={6} wrap>
                  <span>This part number is superseded. Use</span>
                  {'redacted' in supersededBy ? (
                    <Tooltip title="The replacement is a part you do not have access to. The instruction to stop using this part number still stands — somebody with access to it can tell you what to use.">
                      <Tag>Restricted</Tag>
                    </Tooltip>
                  ) : (
                    <Link to={`/parts/${supersededBy.id}`}>
                      {supersededBy.partNumber} — {supersededBy.name}
                    </Link>
                  )}
                  <span>instead.</span>
                </Space>
              }
              // Written on THIS part by somebody who could already write it, so it is not
              // redacted with the pointer and can be the only sentence a reader gets.
              description={part.supersessionNote}
            />
          )}
          <Descriptions size="small" column={{ xs: 1, sm: 2, md: 4 }}>
            <Descriptions.Item label="Unit of measure">{part.uom}</Descriptions.Item>
            <Descriptions.Item label="Description">{part.description || '—'}</Descriptions.Item>
            <Descriptions.Item label="Created by">{part.createdBy.name}</Descriptions.Item>
            <Descriptions.Item label="Created">{formatDate(part.createdAt)}</Descriptions.Item>
          </Descriptions>
          <StageRow partId={part.id} refreshKey={part} onChanged={() => void fetchPart()} />
        </Space>
      </Card>

      <Card>
        {revision && managedByActiveEcn && revision.ecn && (
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            message={
              <span>
                This revision is managed by{' '}
                <Link to={`/ecns/${revision.ecn.id}`}>{revision.ecn.ecnNumber}</Link> (
                {ECN_STATUS_META[revision.ecn.status].label}) — progress the change through the
                ECN.
              </span>
            }
          />
        )}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
            marginBottom: 12,
          }}
        >
          <Space wrap>
            <Typography.Text strong>Revision</Typography.Text>
            <Select
              value={selectedRevId}
              options={revisionOptions}
              onChange={selectRevision}
              style={{ minWidth: 220 }}
              loading={revisionLoading}
            />
            {revision && <LifecycleTag lifecycle={revision.lifecycle} />}
            {revision?.releasedAt && (
              <Typography.Text type="secondary">
                Released {formatDate(revision.releasedAt)}
              </Typography.Text>
            )}
            {/* Only while it is RELEASED: an obsolete revision keeps the date it was phased in
                on, and a row that still says "in force" about a retired revision is worse than
                one that says nothing. The Overview tab prints it either way. */}
            {revision?.lifecycle === 'RELEASED' &&
              revision.effectiveFrom !== null &&
              (effectiveFuture ? (
                /* Rule RM2 — a released revision whose date has not arrived is final and is
                   NOT what the shop floor builds; the previous revision still is. A tag rather
                   than one more line of grey text, because the reader skimming this row has to
                   come away with the difference. */
                <Tag color="orange">
                  Released, in force from {formatBusinessDay(revision.effectiveFrom)}
                </Tag>
              ) : (
                <Typography.Text type="secondary">
                  In force since {formatBusinessDay(revision.effectiveFrom)}
                </Typography.Text>
              ))}
            {revision?.lifecycle === 'RELEASED' && (
              /* Rule RM5 — a page of its own, and deliberately not embedded here: the record is
                 what the revision WAS when it was released, read from the pins, while this
                 screen shows what it is today. Outside the canEdit actions below because
                 reading it is not an edit. */
              <Link to={`/revisions/${revision.id}/release-record`}>
                <Button type="link" size="small" icon={<FileDoneOutlined />}>
                  Release record
                </Button>
              </Link>
            )}
          </Space>
          {revision && (
            <Space wrap style={{ marginBottom: 8 }}>
              <WatchToggle subject="part" id={part.id} />
            </Space>
          )}
          {revision && canEdit && (
            <Space wrap>
              {/* Offered in In Work as well as In Review: the point is to find out what will
                  block the release BEFORE submitting, not after. */}
              {revision.lifecycle !== 'RELEASED' && revision.lifecycle !== 'OBSOLETE' && (
                <Button
                  icon={<SafetyCertificateOutlined />}
                  onClick={() => setReadinessOpen(true)}
                >
                  Check release readiness
                </Button>
              )}
              {revision.lifecycle === 'IN_REVIEW' && (
                <Button icon={<RocketOutlined />} onClick={() => setCascadeOpen(true)}>
                  Release with children
                </Button>
              )}
              <Button icon={<SwapOutlined />} onClick={() => setReplaceOpen(true)}>
                Replace across BOMs
              </Button>
              {!managedByActiveEcn && revision.lifecycle === 'IN_WORK' && (
                <Button
                  type="primary"
                  icon={<SendOutlined />}
                  onClick={() =>
                    doTransition('submit', {
                      title: 'Submit for review',
                      content: `Submit revision ${revision.revision} of ${part.partNumber} for review?`,
                      okText: 'Submit',
                      success: `Revision ${revision.revision} submitted for review`,
                    })
                  }
                >
                  Submit for review
                </Button>
              )}
              {!managedByActiveEcn && revision.lifecycle === 'IN_REVIEW' && (
                <>
                  <Button type="primary" icon={<CheckCircleOutlined />} onClick={openRelease}>
                    Approve & release
                  </Button>
                  <Button
                    danger
                    icon={<CloseCircleOutlined />}
                    onClick={() =>
                      doTransition('reject', {
                        title: 'Reject revision',
                        content: `Reject revision ${revision.revision} of ${part.partNumber} and send it back to In Work?`,
                        okText: 'Reject',
                        success: `Revision ${revision.revision} sent back to In Work`,
                        danger: true,
                      })
                    }
                  >
                    Reject
                  </Button>
                </>
              )}
              {revision.lifecycle === 'RELEASED' && (
                /* Not gated on the ECN: an effective date is a plan rather than a change to
                   the revision's content, and it is its own route for exactly that reason. */
                <Button icon={<CalendarOutlined />} onClick={openEffective}>
                  {revision.effectiveFrom === null ? 'Set effective date' : 'Adjust effective date'}
                </Button>
              )}
              {!managedByActiveEcn && revision.lifecycle === 'RELEASED' && (
                <Button danger icon={<StopOutlined />} onClick={openObsolete}>
                  Mark obsolete
                </Button>
              )}
              {!managedByActiveEcn && revision.lifecycle === 'RELEASED' && (
                /* Beside "Mark obsolete" and not instead of it: one withdraws a release that
                   should not have happened, the other ends a life that really did. */
                <Button danger icon={<RollbackOutlined />} onClick={openRecall}>
                  Recall release
                </Button>
              )}
              {(part.revisions[0]?.lifecycle === 'RELEASED' ||
                part.revisions[0]?.lifecycle === 'OBSOLETE') && (
                <Button type="primary" icon={<PlusOutlined />} onClick={handleNewRevision}>
                  New revision
                </Button>
              )}
            </Space>
          )}
        </div>

        <Spin spinning={revisionLoading}>
          {revision ? (
            <>
            <SignaturePanel
              entityType="REVISION"
              entityId={revision.id}
              refreshKey={signatureKey}
              onSigned={handleChanged}
            />

            <ItemAccessCard entityType="PART" entityId={part.id} />

            <Tabs
              defaultActiveKey="overview"
              destroyInactiveTabPane
              items={[
                {
                  key: 'overview',
                  label: 'Overview',
                  children: (
                    <Descriptions bordered size="middle" column={{ xs: 1, sm: 2 }}>
                      <Descriptions.Item label="Revision">Rev {revision.revision}</Descriptions.Item>
                      <Descriptions.Item label="Lifecycle">
                        <LifecycleTag lifecycle={revision.lifecycle} />
                      </Descriptions.Item>
                      <Descriptions.Item label="BOM lines">
                        {revision.bomLineCount}
                      </Descriptions.Item>
                      <Descriptions.Item label="Process plan">
                        {revision.hasProcessPlan ? 'Yes' : 'No'}
                      </Descriptions.Item>
                      <Descriptions.Item label="Created by">
                        {revision.createdBy.name}
                      </Descriptions.Item>
                      <Descriptions.Item label="Created">
                        {formatDate(revision.createdAt)}
                      </Descriptions.Item>
                      <Descriptions.Item label="Released">
                        {formatDate(revision.releasedAt)}
                      </Descriptions.Item>
                      {/* Rule RM1 — a null releaser has one meaning: the revision was released
                          before the column existed. The absence is printed rather than filled
                          in from the author or the approver, who are legitimately other
                          people. */}
                      <Descriptions.Item label="Released by">
                        {revision.releasedBy?.name ?? (revision.releasedAt ? 'Not recorded' : '—')}
                      </Descriptions.Item>
                      {/* Rule RM2 — "released" and "what the shop floor builds" stop being the
                          same fact the moment a cut-in date is set, so this row says which of
                          the two it is reporting. */}
                      <Descriptions.Item label="In force" span={2}>
                        {revision.lifecycle !== 'RELEASED' ? (
                          // Obsoleting does not clear the date, so a retired revision still
                          // carries the day it was phased in on. The date is a fact; the
                          // lifecycle above says whether anybody is building to it.
                          revision.effectiveFrom === null ? (
                            '—'
                          ) : (
                            `Effective from ${formatBusinessDay(revision.effectiveFrom)}`
                          )
                        ) : revision.effectiveFrom === null ? (
                          'From the moment it was released'
                        ) : effectiveFuture ? (
                          <Typography.Text type="warning">
                            Released, in force from{' '}
                            {formatBusinessDay(revision.effectiveFrom)} — until that date the
                            previous revision is the one to build.
                          </Typography.Text>
                        ) : (
                          `Since ${formatBusinessDay(revision.effectiveFrom)}`
                        )}
                      </Descriptions.Item>
                      {revision.ecn && (
                        <Descriptions.Item label="ECN">
                          <Link to={`/ecns/${revision.ecn.id}`}>{revision.ecn.ecnNumber}</Link>{' '}
                          ({ECN_STATUS_META[revision.ecn.status].label})
                        </Descriptions.Item>
                      )}
                      <Descriptions.Item label="Change note" span={2}>
                        {canEdit && revision.lifecycle === 'IN_WORK' ? (
                          <Space direction="vertical" style={{ width: '100%' }}>
                            <Input.TextArea
                              rows={3}
                              value={noteDraft}
                              onChange={(e) => setNoteDraft(e.target.value)}
                              placeholder="Describe what changed in this revision"
                            />
                            <Button
                              type="primary"
                              size="small"
                              loading={noteSaving}
                              disabled={noteDraft === (revision.changeNote ?? '')}
                              onClick={() => void saveChangeNote()}
                            >
                              Save change note
                            </Button>
                          </Space>
                        ) : (
                          revision.changeNote || '—'
                        )}
                      </Descriptions.Item>
                    </Descriptions>
                  ),
                },
                ...(part.attributes.length > 0 || user?.role === 'ADMIN'
                  ? [
                      {
                        key: 'attributes',
                        label: 'Attributes',
                        children: (
                          <AttributesPanel part={part} onChanged={() => void fetchPart()} />
                        ),
                      },
                    ]
                  : []),
                {
                  key: 'cbom',
                  label: 'cBOM',
                  children: <CbomTab revision={revision} />,
                },
                {
                  key: 'bom',
                  label: 'eBOM',
                  children: (
                    <BomTab
                      revision={revision}
                      editable={canEdit && revision.lifecycle === 'IN_WORK'}
                      onChanged={handleChanged}
                    />
                  ),
                },
                {
                  key: 'where-used',
                  label: 'Where Used',
                  children: <WhereUsedTab partId={part.id} />,
                },
                {
                  key: 'process',
                  label: 'mBOM / Manufacturing',
                  children: (
                    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                      <ProcessTab
                        revision={revision}
                        editable={canEdit && revision.lifecycle === 'IN_WORK'}
                        onChanged={handleChanged}
                      />
                      <MaterialRequirementsCard revisionId={revision.id} />
                    </Space>
                  ),
                },
                {
                  key: 'materials',
                  label: 'Materials',
                  children: <MaterialsTab part={part} editable={canEdit} />,
                },
                {
                  key: 'compliance',
                  label: 'Compliance',
                  children: <ComplianceTab part={part} editable={canEdit} />,
                },
                {
                  key: 'options',
                  label: 'Options',
                  children: (
                    <OptionsTab part={part} editable={canEdit} onChanged={handleChanged} />
                  ),
                },
                {
                  key: 'documents',
                  label: 'Documents',
                  children: (
                    <Space direction="vertical" size={16} style={{ width: '100%' }}>
                      <DocumentsCard title="Part documents" partId={part.id} editable={canEdit} />
                      <DocumentsCard
                        title={`Rev ${revision.revision} documents`}
                        revisionId={revision.id}
                        editable={canEdit}
                      />
                    </Space>
                  ),
                },
                {
                  key: 'sourcing',
                  label: 'Sourcing',
                  children: <SourcingTab part={part} editable={canEdit} />,
                },
                {
                  key: 'cost',
                  label: 'Cost',
                  children: <CostTab revision={revision} />,
                },
                {
                  key: 'requirements',
                  label: 'Requirements',
                  children: <RequirementsTab part={part} />,
                },
                {
                  key: 'history',
                  label: 'History',
                  children: (
                    <Table<RevisionSummary>
                      size="middle"
                      rowKey="id"
                      columns={historyColumns}
                      dataSource={part.revisions}
                      pagination={false}
                    />
                  ),
                },
                {
                  key: 'discussion',
                  label: 'Discussion',
                  children: <CommentThread subject="part" id={part.id} />,
                },
                {
                  key: 'activity',
                  label: 'Activity',
                  children: <ActivityTimeline subject="part" id={part.id} />,
                },
              ]}
            />
            </>
          ) : (
            <Skeleton active />
          )}
        </Spin>
      </Card>

      <Modal
        title="Edit part"
        open={editOpen}
        onOk={() => void handleEditOk()}
        onCancel={() => setEditOpen(false)}
        confirmLoading={editSaving}
        okText="Save"
      >
        <Form form={editForm} layout="vertical" name="edit-part">
          <Form.Item
            name="name"
            label="Name"
            rules={[{ required: true, message: 'Name is required' }]}
          >
            <Input maxLength={120} />
          </Form.Item>
          <Form.Item name="description" label="Description">
            <Input.TextArea rows={3} />
          </Form.Item>
          <Form.Item
            name="category"
            label="Category"
            rules={[{ required: true, message: 'Category is required' }]}
          >
            <Select options={CATEGORY_OPTIONS} />
          </Form.Item>
          <Form.Item
            name="uom"
            label="Unit of measure"
            rules={[{ required: true, message: 'Unit of measure is required' }]}
          >
            <Input maxLength={16} />
          </Form.Item>
        </Form>
      </Modal>

      {revision && (
        <Modal
          title={`Release revision ${revision.revision}`}
          open={releaseOpen}
          onOk={() => void submitRelease()}
          onCancel={() => setReleaseOpen(false)}
          confirmLoading={releaseSaving}
          okText="Approve & release"
          width={560}
          forceRender
        >
          <Typography.Paragraph type="secondary">
            Releases revision {revision.revision} of {part.partNumber}. A released revision can
            no longer be edited, and its BOM is frozen against the revisions of its children.
          </Typography.Paragraph>
          <Typography.Paragraph type="secondary">
            An effective date is optional. Leave it blank and the release is in force as soon as
            it is made — which is how every release worked before phase-in existed. Set a future
            date and this revision is released, frozen and final, while the shop floor keeps
            building the <Typography.Text strong>previous</Typography.Text> revision until that
            date arrives.
          </Typography.Paragraph>
          <Form form={releaseForm} layout="vertical" name="release-revision">
            <Form.Item
              name="effectiveFrom"
              label="In force from"
              extra="A past date is accepted and simply means in force now: backdating a release that happened on paper last week is how it gets recorded correctly."
            >
              <DatePicker
                allowClear
                style={{ width: '100%' }}
                placeholder="As soon as it is released"
              />
            </Form.Item>
          </Form>
        </Modal>
      )}

      {revision && (
        <Modal
          title={`Effective date — revision ${revision.revision}`}
          open={effectiveOpen}
          onOk={() => void submitEffective()}
          onCancel={() => setEffectiveOpen(false)}
          confirmLoading={effectiveSaving}
          okText="Save"
          width={560}
          forceRender
        >
          <Typography.Paragraph type="secondary">
            An effective date is a plan, and plans slip — which is why it can be moved without
            revising anything. Moving it leaves the pins already written into released
            assemblies exactly as they are, because those record what an assembly contained;
            every resolution from now on follows the new date.
          </Typography.Paragraph>
          <Form form={effectiveForm} layout="vertical" name="effective-from">
            <Form.Item
              name="effectiveFrom"
              label="In force from"
              extra="Clear it to put this revision in force now."
            >
              <DatePicker allowClear style={{ width: '100%' }} placeholder="In force now" />
            </Form.Item>
          </Form>
        </Modal>
      )}

      {revision && (
        <Modal
          title={`Mark revision ${revision.revision} obsolete`}
          open={obsoleteOpen}
          onOk={() => void submitObsolete()}
          onCancel={() => setObsoleteOpen(false)}
          confirmLoading={obsoleteSaving}
          okText="Mark obsolete"
          okButtonProps={{ danger: true }}
          width={560}
          forceRender
        >
          <Typography.Paragraph type="secondary">
            Retiring {part.partNumber} answers &ldquo;do not use this&rdquo;. The question people
            actually arrive with is what to use instead, so it is recorded here, against the
            part, in the same write as the retirement — a pointer left for a second visit is one
            that never gets written.
          </Typography.Paragraph>
          <Form form={obsoleteForm} layout="vertical" name="obsolete-revision">
            <Form.Item
              name="supersededByPartId"
              label="Replaced by"
              extra={
                supersededBy !== null
                  ? 'Optional. Left blank, the replacement this part already records is kept.'
                  : 'Optional. A chain is fine — A replaced by B replaced by C is the record of what replaced what.'
              }
            >
              {replacementPicker}
            </Form.Item>
            {/*
              The note annotates the pointer, so a note with no pointer is a 400. Hidden rather
              than disabled: with no replacement there is nothing for it to say, and that is not
              a pair the reader can fix by trying harder.
            */}
            {obsoleteReplacement !== undefined && (
              <Form.Item name="supersessionNote" label="Why that part replaces this one">
                <Input.TextArea rows={3} placeholder="Same footprint, wider temperature range" />
              </Form.Item>
            )}
          </Form>
        </Modal>
      )}

      {revision && (
        <Modal
          title={`Recall revision ${revision.revision}`}
          open={recallOpen}
          onOk={() => void submitRecall()}
          onCancel={() => setRecallOpen(false)}
          confirmLoading={recallSaving}
          okText="Recall release"
          okButtonProps={{ danger: true }}
          width={600}
          forceRender
        >
          {recallError && (
            <Alert type="error" showIcon message={recallError} style={{ marginBottom: 16 }} />
          )}
          <Typography.Paragraph type="secondary">
            A recall withdraws a release that should not have happened — the wrong row, or the
            wrong BOM — and sends the revision back to In Work; a part whose life really did end
            is marked obsolete instead.
          </Typography.Paragraph>
          <Typography.Paragraph type="secondary">
            The release date, the releaser, any effective date and this revision&rsquo;s own BOM
            pins go with it. It is refused outright if anything outside the revision has already
            taken the release as settled — a released assembly pinning it, a unit built to it, a
            baseline, an actioned change order, or a newer revision of this part.
          </Typography.Paragraph>
          <Form form={recallForm} layout="vertical" name="recall-release">
            <Form.Item
              name="reason"
              label="Why is this release being withdrawn?"
              extra="Recorded in the audit trail against this revision, with your name and the time. A recall with no reason is indistinguishable from the mis-click it is recording."
              rules={[{ required: true, whitespace: true, message: 'A reason is required' }]}
            >
              <Input.TextArea rows={4} maxLength={RECALL_REASON_MAX} showCount />
            </Form.Item>
          </Form>
        </Modal>
      )}

      <Modal
        title={`Replacement for ${part.partNumber}`}
        open={supersessionOpen}
        onOk={() => void submitSupersession()}
        onCancel={() => setSupersessionOpen(false)}
        confirmLoading={supersessionSaving}
        okText="Save"
        width={560}
        forceRender
      >
        {supersessionError && (
          <Alert type="error" showIcon message={supersessionError} style={{ marginBottom: 16 }} />
        )}
        <Typography.Paragraph type="secondary">
          Where to go once {part.partNumber} stops being the thing to buy. It belongs to the part
          rather than to a revision: obsoleting one revision while another is released replaces
          nothing, and the revision list already says so. Clear the field to record that nothing
          replaces this part.
        </Typography.Paragraph>
        <Form form={supersessionForm} layout="vertical" name="part-supersession">
          <Form.Item
            name="supersededByPartId"
            label="Replaced by"
            extra="A chain is fine — A replaced by B replaced by C keeps the record of what replaced what. A loop back to this part is refused, naming the hop that closes it."
          >
            {replacementPicker}
          </Form.Item>
          {supersessionReplacement !== undefined && (
            <Form.Item name="supersessionNote" label="Why that part replaces this one">
              <Input.TextArea rows={3} placeholder="Same footprint, wider temperature range" />
            </Form.Item>
          )}
        </Form>
      </Modal>

      {revision && (
        <ReleaseReadinessModal
          revisionId={revision.id}
          open={readinessOpen}
          onClose={() => setReadinessOpen(false)}
        />
      )}

      {revision && (
        <ReleaseCascadeModal
          revisionId={revision.id}
          partNumber={part.partNumber}
          open={cascadeOpen}
          onClose={() => setCascadeOpen(false)}
          onReleased={handleChanged}
        />
      )}

      <ReplacePartModal
        partId={part.id}
        partNumber={part.partNumber}
        open={replaceOpen}
        onClose={() => setReplaceOpen(false)}
        // The swap rewrites BOMs this page may be showing (where-used in particular), so the
        // page is reloaded rather than left displaying the structure as it was.
        onReplaced={handleChanged}
      />
    </Space>
  );
}
