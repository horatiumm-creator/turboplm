import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Descriptions,
  Divider,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Spin,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { DescriptionsProps } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined } from '@ant-design/icons';
import * as api from '../api/client';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import type {
  MaybeDocumentRef,
  MaybeEcnRef,
  MaybeProjectRef,
  Mitigation,
  MitigationInput,
  MitigationState,
  ResidualState,
  RiskDetail,
  RiskInput,
  RiskKind,
  RiskRegister,
  RiskRequirementRef,
  RiskScore,
  RiskStatus,
  RiskSummary,
} from '../api/types';
import { formatDate } from '../components/meta';
import { Hint } from '../components/Hint';

const { Text, Paragraph } = Typography;

/**
 * THE RISK REGISTER (design and process FMEA) — rules RK1-RK6.
 *
 * WHAT THIS SCREEN REFUSES TO IMPLY, and why each refusal is shaped the way it is:
 *
 * 1. THAT RPN IS THE ANSWER (rule RK1). Severity, occurrence and detection are three
 *    judgements about three different things; their product is a lossy summary of all three.
 *    10x2x2 and 2x10x2 are both 40 and one of them is a safety consequence, so the four
 *    numbers are four separate columns of the same size, RPN is last and deliberately not
 *    bold, and the colour — the only thing on this table that catches an eye at a glance — is
 *    on SEVERITY. There is no `sorter` on any column either: the server ranks the whole
 *    register in SQL before paging, so a column sort here would silently re-rank the twenty
 *    rows that were themselves chosen by severity, and page 1 of a risk register has to hold
 *    the worst risks or it is worse than no register. The order is published as a sentence
 *    built from `ordering`, and every row prints its own `sortKey`, so a reader can see WHICH
 *    input put a row where it is rather than taking the placement on trust.
 *
 * 2. THAT A BLANK RESIDUAL MEANS "UNCHANGED" (rule RK3). Nothing here is ever filled in from
 *    the risk's own score, no mitigation renders as three dashes, and `residual.lowest` is
 *    shown BESIDE the risk's score in a panel of the same size — never in place of it. When it
 *    is null the REASON comes out of `notes`; a "—" would invite the reader to assume nothing
 *    improved, where the reason says whether work is outstanding or simply unscored.
 *    `doneNotReScored` gets its own warning because it is the count that makes a register read
 *    better than it is.
 *
 * 3. THAT A REFUSAL IS A FAULT. The two 409s in this surface — a residual severity below the
 *    risk's severity (RK2, from both sides), and closing or deleting a risk with work recorded
 *    against it (RK5) — are decisions the server made for a stated reason, so they render as
 *    warnings carrying the server's own sentence, never as "something went wrong". The delete
 *    refusal names the mitigation count and suggests closing the risk instead, so that
 *    alternative is offered as a button rather than left in the prose.
 *
 * 4. THAT "COULD NOT LOAD" IS "NOTHING RECORDED". A failed read shows the server's message and
 *    says plainly that nothing was read; an empty register says what being empty means, which
 *    includes that redacted rows are kept and counted rather than dropped.
 *
 * 5. THAT A RESTRICTED REF IS SOMETHING YOU CAN OPEN (rule X4b). A redacted ref arrives
 *    as `{ redacted: true, id: null, … 'Restricted' }`; it renders as a plain tag with a
 *    tooltip saying why the row is still counted, and is narrowed with `'redacted' in ref`
 *    rather than on the truthiness of an id, because a real id behind a "Restricted" label is
 *    exactly the failure X4b names.
 *
 * ON RK6, WHICH IS A TRAP: the risk's own free text is `remarks` on the RESPONSE and `notes`
 * on the REQUEST, while `notes: string[]` on every response is the machine's account of what
 * the answer is MISSING. The form field is therefore called `remarks` end to end and is
 * translated to `notes` at exactly one place, in `submitRisk`. Reading the response's `notes`
 * into the edit form would blank somebody's text on the next save.
 */

// ---------------------------------------------------------------------------
// Meta — kept local to this file rather than added to components/meta.tsx, which three other
// features are being written against at the same time.
// ---------------------------------------------------------------------------

const RISK_KIND_META: Record<RiskKind, { label: string; color: string }> = {
  DESIGN: { label: 'Design', color: 'blue' },
  PROCESS: { label: 'Process', color: 'geekblue' },
  USE: { label: 'Use', color: 'purple' },
};

const RISK_STATUS_META: Record<RiskStatus, { label: string; color: string }> = {
  OPEN: { label: 'Open', color: 'red' },
  MITIGATING: { label: 'Mitigating', color: 'gold' },
  ACCEPTED: { label: 'Accepted', color: 'purple' },
  CLOSED: { label: 'Closed', color: 'green' },
};

const MITIGATION_STATE_META: Record<
  MitigationState,
  { label: string; color: string; meaning: string }
> = {
  PLANNED: {
    label: 'Planned',
    color: 'default',
    meaning: 'Recorded, not started. Work somebody still owes, and it blocks closing the risk.',
  },
  IN_PROGRESS: {
    label: 'In progress',
    color: 'blue',
    meaning: 'Under way. Work somebody still owes, and it blocks closing the risk.',
  },
  DONE: {
    label: 'Done',
    color: 'green',
    meaning: 'The work happened, and who completed it is stamped on the row.',
  },
  ABANDONED: {
    label: 'Abandoned',
    color: 'volcano',
    meaning:
      'Recorded as not going to happen. That is a decision somebody made, which the register ' +
      'keeps rather than deletes — it does not count as outstanding.',
  },
};

/**
 * Rule RK3 said in a word, so nothing here has to derive it from three nulls and get it wrong.
 * NOT_RE_SCORED is never worded as "unchanged" and never rendered as dashes.
 */
const RESIDUAL_STATE_META: Record<
  ResidualState,
  { label: string; color: string; meaning: string }
> = {
  RE_SCORED: {
    label: 'Re-scored',
    color: 'green',
    meaning:
      'All three residual numbers were recorded after the work, so this mitigation has a ' +
      'residual RPN of its own.',
  },
  PARTIALLY_RE_SCORED: {
    label: 'Partly re-scored',
    color: 'gold',
    meaning:
      'Some but not all three residual numbers were recorded. A product of two numbers and a ' +
      'blank is not a score, so no residual RPN is reported for this one.',
  },
  NOT_RE_SCORED: {
    label: 'Not re-scored',
    color: 'default',
    meaning:
      'Nobody has re-scored this mitigation. That is NOT "unchanged" — it is the absence of a ' +
      "judgement, and the risk's own score is still the only score it has.",
  },
};

/** `ordering` names the sort inputs; these are their human labels. Unknown keys pass through. */
const ORDERING_LABELS: Record<string, string> = {
  severity: 'severity',
  rpn: 'RPN',
  occurrence: 'occurrence',
  id: 'id (a deterministic tiebreaker, so paging cannot repeat or skip a row)',
};

/**
 * The precedence published on the response, as a sentence. Built from `ordering` rather than
 * written out by hand: the SQL is the ordering and the array is the claim made about it, and a
 * hand-written sentence here would be a third version free to disagree with both.
 */
function orderingSentence(ordering: string[]): string {
  if (ordering.length === 0) return 'This response stated no ordering.';
  return `Ranked by ${ordering.map((key) => ORDERING_LABELS[key] ?? key).join(', then ')}.`;
}

const RESTRICTED_PART =
  'This risk is recorded against a part you may not read. The row is kept and counted with ' +
  "the part's identity stripped — never dropped, because a register that omitted it would " +
  'report fewer outstanding risks than there are. It carries no id, so there is nothing to ' +
  'open: somebody with access to that part has to look at it.';

const RESTRICTED_PROJECT =
  'This risk belongs to a programme you may not read. The row is listed and counted; only the ' +
  "programme's identity is stripped, and it carries no id to open.";

const RESTRICTED_CARRIER =
  'The change order or document carrying this mitigation is one you may not read. The ' +
  'mitigation is listed and counted; only the identity of what carries it is stripped.';

/**
 * Rule RK1, in the one place the four numbers are explained. A higher number is worse for all
 * three inputs — the register ranks descending — which is what makes 10 on detection "would
 * not be caught", not "easily caught".
 */
const SCORE_SCALE_HINT =
  'All three are scored 1-10 and a HIGHER number is worse for each of them, which is what ' +
  'makes their product read as "worse" when it is bigger. Severity is how bad the effect is ' +
  'when it happens; occurrence is how often the cause does; detection is how likely this is to ' +
  'go uncaught before it reaches anybody.';

/**
 * Severity carries the visual weight on this screen, because severity is the thing RPN hides:
 * two risks at RPN 40 scored 10x2x2 and 2x10x2 must not look alike.
 *
 * The bands are a reading aid and nothing more — the contract defines no severity classes, so
 * no band is given a name like "catastrophic" that the register never said.
 *
 * The Tag colour and the text colour are ONE table, because they are the same band seen twice —
 * the register's cell and the drawer's panel — and two lists would be free to drift apart. The
 * text colours are literals rather than `var(--ant-color-…)`: this app does not turn on antd's
 * CSS variables, so such a var resolves to nothing and renders the number in the ordinary text
 * colour, silently losing the one thing on this screen that is meant to catch an eye.
 */
const SEVERITY_BANDS: { min: number; tag: string; text: string }[] = [
  { min: 9, tag: 'red', text: '#cf1322' },
  { min: 7, tag: 'volcano', text: '#d4380d' },
  { min: 4, tag: 'gold', text: '#d48806' },
  { min: 1, tag: 'green', text: '#389e0d' },
];

function severityBand(severity: number): { min: number; tag: string; text: string } {
  return SEVERITY_BANDS.find((band) => severity >= band.min) ?? SEVERITY_BANDS[SEVERITY_BANDS.length - 1];
}

function severityColour(severity: number): string {
  return severityBand(severity).tag;
}

function severityCell(score: RiskScore): ReactNode {
  return (
    <Tooltip
      title={
        `Severity ${score.severity} of 10 — how bad the effect is when it happens. No ` +
        'mitigation can lower it: severity is a property of the effect, and no amount of ' +
        'inspection or process control makes a consequence less bad. The colour is a reading ' +
        'aid for the 1-10 scale, not a classification this register defines.'
      }
    >
      <Tag
        color={severityColour(score.severity)}
        style={{ fontSize: 15, lineHeight: '22px', padding: '0 10px', marginInlineEnd: 0 }}
      >
        {score.severity}
      </Tag>
    </Tooltip>
  );
}

/** Deliberately plain: same size as its three inputs, not bold, with the factors underneath. */
function rpnCell(score: RiskScore): ReactNode {
  return (
    <Space direction="vertical" size={0}>
      <Text>{score.rpn}</Text>
      <Text type="secondary" style={{ fontSize: 12 }}>
        {score.severity} x {score.occurrence} x {score.detection}
      </Text>
    </Space>
  );
}

/**
 * A linked item the caller may not read. Narrowed with `'redacted' in ref`, never on an id: a
 * real id behind a "Restricted" label is rule X4b's exact failure, and `id` is null here so
 * there is nothing to navigate to anyway.
 */
function restrictedTag(reason: string): ReactNode {
  return (
    <Tooltip title={reason}>
      <Tag>Restricted</Tag>
    </Tooltip>
  );
}

function partCell(part: RiskSummary['part']): ReactNode {
  if (part === null) return <Text type="secondary">No part named</Text>;
  if ('redacted' in part) return restrictedTag(RESTRICTED_PART);
  return <Link to={`/parts/${part.id}`}>{part.partNumber}</Link>;
}

function projectCell(project: MaybeProjectRef | null): ReactNode {
  if (project === null) return <Text type="secondary">No programme named</Text>;
  if ('redacted' in project) return restrictedTag(RESTRICTED_PROJECT);
  return <Link to={`/projects/${project.id}`}>{project.code}</Link>;
}

/** `Requirement` is not ACL-bearing, so this ref has no redacted variant to narrow for. */
function requirementCell(requirement: RiskRequirementRef | null): ReactNode {
  if (requirement === null) return <Text type="secondary">No requirement named</Text>;
  return <Link to={`/requirements/${requirement.id}`}>{requirement.reqNumber}</Link>;
}

function ecnCell(ecn: MaybeEcnRef | null): ReactNode {
  if (ecn === null) return <Text type="secondary">—</Text>;
  if ('redacted' in ecn) return restrictedTag(RESTRICTED_CARRIER);
  return <Link to={`/ecns/${ecn.id}`}>{ecn.ecnNumber}</Link>;
}

function documentCell(document: MaybeDocumentRef | null): ReactNode {
  if (document === null) return <Text type="secondary">—</Text>;
  if ('redacted' in document) return restrictedTag(RESTRICTED_CARRIER);
  return <Link to={`/documents/${document.id}`}>{document.docNumber}</Link>;
}

/** One residual number. A blank is said in a word, because a dash reads as a value. */
function residualNumber(value: number | null): ReactNode {
  if (value === null) return <Text type="secondary">blank</Text>;
  return <Text>{value}</Text>;
}

/**
 * A mitigation's residual, in words first.
 *
 * A NOT_RE_SCORED mitigation never renders as three dashes or as "unchanged": both say that
 * somebody looked and the numbers held, which is a judgement nobody made.
 */
function residualCell(mitigation: Mitigation): ReactNode {
  const { residual, residualState } = mitigation;
  if (residualState === 'NOT_RE_SCORED') {
    return (
      <Text type="secondary" style={{ fontSize: 12, whiteSpace: 'normal' }}>
        Nobody has re-scored this. The risk&rsquo;s own score still stands — that is an absence
        of a judgement, not &ldquo;unchanged&rdquo;.
      </Text>
    );
  }
  return (
    <Space direction="vertical" size={0}>
      <Text style={{ fontSize: 12 }}>Severity: {residualNumber(residual.severity)}</Text>
      <Text style={{ fontSize: 12 }}>Occurrence: {residualNumber(residual.occurrence)}</Text>
      <Text style={{ fontSize: 12 }}>Detection: {residualNumber(residual.detection)}</Text>
      <Text style={{ fontSize: 12 }}>
        RPN:{' '}
        {residual.rpn === null ? (
          <Tooltip title="One of the three is blank, and a product of two numbers and a blank is not a score.">
            <Text type="secondary">not computed</Text>
          </Tooltip>
        ) : (
          residual.rpn
        )}
      </Text>
    </Space>
  );
}

/**
 * Rule RK3: when `residual.lowest` is null the reason is in `notes`, and the reason is what
 * gets shown rather than a dash.
 *
 * The match is a display heuristic over the server's own sentences. Every note is ALSO
 * rendered in full at the top of the drawer (house rule 2), so a miss here loses nothing — it
 * falls back to saying what an absent residual does and does not mean.
 */
function residualReasonNotes(detail: RiskDetail): string[] {
  return detail.notes.filter(
    (note) =>
      note.includes('No residual score is reported') || note.includes('no mitigations recorded')
  );
}

const RESIDUAL_REASON_FALLBACK =
  'No residual score is reported for this risk. An absent residual is NOT "unchanged": ' +
  'nobody has re-scored the risk, so the score beside this panel is the only score it has. ' +
  'The notes at the top of this drawer are the whole of what the response said about it.';

// ---------------------------------------------------------------------------
// Errors, and the difference between a fault and a decision
// ---------------------------------------------------------------------------

interface Refusal {
  message: string;
  /** A 409: the server decided, for a stated reason. Not a fault, and not styled as one. */
  refused: boolean;
}

const refusalOf = (err: unknown, fallback: string): Refusal =>
  err instanceof ApiError
    ? { message: err.message, refused: err.status === 409 }
    : { message: fallback, refused: false };

function RefusalAlert({
  refusal,
  onClose,
  style,
  /**
   * The headline for a FAULT, which a read and a write do not share: "this did not go through"
   * describes a write that bounced, and using it for a failed read is the second half of
   * house rule 3 — a reader who sees it over an empty table reads the table as the answer.
   */
  faultMessage = 'This did not go through',
}: {
  refusal: Refusal;
  onClose?: () => void;
  style?: React.CSSProperties;
  faultMessage?: string;
}) {
  return (
    <Alert
      type={refusal.refused ? 'warning' : 'error'}
      showIcon
      closable={onClose !== undefined}
      onClose={onClose}
      style={style}
      message={refusal.refused ? 'Refused — a decision, with its reason' : faultMessage}
      description={refusal.message}
    />
  );
}

// ---------------------------------------------------------------------------
// Searching selects, the way ReplacePartModal picks a part
// ---------------------------------------------------------------------------

interface RefOption {
  value: number;
  label: string;
}

/** Module-level and therefore stable, so the hook below has no changing dependency. */
const fetchParts = (search: string): Promise<RefOption[]> =>
  api
    .listParts({ search: search || undefined, pageSize: 20 })
    .then((res) => res.items.map((p) => ({ value: p.id, label: `${p.partNumber} — ${p.name}` })));

const fetchRequirements = (search: string): Promise<RefOption[]> =>
  api
    .listRequirements({ search: search || undefined, pageSize: 20 })
    .then((res) => res.items.map((r) => ({ value: r.id, label: `${r.reqNumber} — ${r.title}` })));

const fetchEcns = (search: string): Promise<RefOption[]> =>
  api
    .listEcns({ search: search || undefined, pageSize: 20 })
    .then((res) => res.items.map((e) => ({ value: e.id, label: `${e.ecnNumber} — ${e.title}` })));

const fetchDocuments = (search: string): Promise<RefOption[]> =>
  api
    .listDocuments({ search: search || undefined, pageSize: 20 })
    .then((res) => res.items.map((d) => ({ value: d.id, label: `${d.docNumber} — ${d.title}` })));

/**
 * `GET /projects` and `GET /users` take no `?search=`, so these two fetch a page and the Select
 * filters it locally (`optionFilterProp="label"`). Said here rather than discovered later: a
 * reader typing into one of those two boxes is filtering what was already fetched, which is
 * why their page size is larger than the searching ones'.
 */
const fetchProjects = (): Promise<RefOption[]> =>
  api
    .listProjects({ pageSize: 100 })
    .then((res) => res.items.map((p) => ({ value: p.id, label: `${p.code} — ${p.name}` })));

const fetchUsers = (): Promise<RefOption[]> =>
  api.listUsers().then((users) => users.map((u) => ({ value: u.id, label: u.name })));

interface SearchSelect {
  options: RefOption[];
  loading: boolean;
  /** Debounced, and stale responses are dropped by sequence number. */
  search: (text: string) => void;
  reload: () => void;
}

function useSearchSelect(fetcher: (search: string) => Promise<RefOption[]>): SearchSelect {
  const [options, setOptions] = useState<RefOption[]>([]);
  const [loading, setLoading] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const seq = useRef(0);

  const run = useCallback(
    async (text: string) => {
      const id = ++seq.current;
      setLoading(true);
      try {
        const items = await fetcher(text);
        if (seq.current === id) setOptions(items);
      } catch {
        // A failed option lookup is not the screen's answer: the field shows "none found" and
        // the write itself still reports whatever the server says about it.
        if (seq.current === id) setOptions([]);
      } finally {
        if (seq.current === id) setLoading(false);
      }
    },
    [fetcher]
  );

  const search = useCallback(
    (text: string) => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void run(text), 300);
    },
    [run]
  );

  const reload = useCallback(() => {
    void run('');
  }, [run]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return { options, loading, search, reload };
}

/**
 * The search results need not contain the value a record already holds, so on an edit it is
 * prepended — otherwise the field shows a bare id, or worse, looks empty and saves a clear.
 */
function withCurrent(options: RefOption[], current: RefOption | null): RefOption[] {
  if (current === null) return options;
  return options.some((o) => o.value === current.value) ? options : [current, ...options];
}

const optionFor = (
  ref: { id: number } | null,
  label: string | null
): RefOption | null => (ref === null || label === null ? null : { value: ref.id, label });

// ---------------------------------------------------------------------------
// Forms
// ---------------------------------------------------------------------------

/**
 * `remarks` here, not `notes` (rule RK6). The field is named after the RESPONSE throughout the
 * component and translated to the request's `notes` once, in `submitRisk`.
 */
interface RiskFormValues {
  kind: RiskKind;
  title: string;
  failureMode: string;
  effect: string;
  cause?: string;
  severity: number;
  occurrence: number;
  detection: number;
  partId?: number | null;
  requirementId?: number | null;
  projectId?: number | null;
  ownerId?: number | null;
  remarks?: string;
}

interface MitigationFormValues {
  description: string;
  requirementId?: number | null;
  ecnId?: number | null;
  documentId?: number | null;
  residualSeverity?: number | null;
  residualOccurrence?: number | null;
  residualDetection?: number | null;
  state?: MitigationState;
}

/** The sentinel for "no filter" — a Select cannot hold `undefined` as a chosen value. */
const ALL = 'ALL';

const KIND_OPTIONS = [
  { value: ALL, label: 'All kinds' },
  ...(Object.keys(RISK_KIND_META) as RiskKind[]).map((value) => ({
    value,
    label: RISK_KIND_META[value].label,
  })),
];

const STATUS_OPTIONS = [
  { value: ALL, label: 'All statuses' },
  ...(Object.keys(RISK_STATUS_META) as RiskStatus[]).map((value) => ({
    value,
    label: RISK_STATUS_META[value].label,
  })),
];

const KIND_FORM_OPTIONS = (Object.keys(RISK_KIND_META) as RiskKind[]).map((value) => ({
  value,
  label: RISK_KIND_META[value].label,
}));

const MITIGATION_STATE_OPTIONS = (Object.keys(MITIGATION_STATE_META) as MitigationState[]).map(
  (value) => ({ value, label: MITIGATION_STATE_META[value].label })
);

const RISK_STATUS_VALUES = Object.keys(RISK_STATUS_META) as RiskStatus[];

// ---------------------------------------------------------------------------

export default function Risks() {
  // HOOKS FIRST, AND THERE IS NO EARLY RETURN IN THIS COMPONENT AT ALL. Loading is a prop on
  // the Table and a Spin inside the Drawer, never an `if (loading) return <Spin/>` — one of
  // those above a `useState` renders a blank page, compiles clean and passes its tests.
  const { message } = AntdApp.useApp();
  const { user } = useAuth();
  const canEdit = user?.role !== 'VIEWER';

  // ---- register ------------------------------------------------------------
  const [register, setRegister] = useState<RiskRegister | null>(null);
  const [listError, setListError] = useState<Refusal | null>(null);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [kind, setKind] = useState<RiskKind | typeof ALL>(ALL);
  const [status, setStatus] = useState<RiskStatus | typeof ALL>(ALL);
  // Filters hold the chosen option, not a bare id, so the box keeps showing a name.
  const [partFilter, setPartFilter] = useState<RefOption | null>(null);
  const [projectFilter, setProjectFilter] = useState<RefOption | null>(null);
  const listSeq = useRef(0);

  const load = useCallback(async () => {
    const id = ++listSeq.current;
    setLoading(true);
    try {
      const res = await api.listRisks({
        kind: kind === ALL ? undefined : kind,
        status: status === ALL ? undefined : status,
        partId: partFilter?.value,
        projectId: projectFilter?.value,
        page,
        pageSize,
      });
      if (listSeq.current !== id) return; // a newer request has superseded this one
      setRegister(res);
      setListError(null);
    } catch (err) {
      if (listSeq.current !== id) return;
      // Rule 3: the register is CLEARED on a failure rather than left showing stale rows, and
      // the table's empty text says that nothing was read — an error must never be mistaken
      // for an empty register.
      setRegister(null);
      setListError(refusalOf(err, 'The risk register could not be loaded.'));
    } finally {
      if (listSeq.current === id) setLoading(false);
    }
  }, [kind, status, partFilter, projectFilter, page, pageSize]);

  useEffect(() => {
    void load();
  }, [load]);

  // ---- which risk is open --------------------------------------------------
  // Derived from the URL so a risk is linkable: `/risks?risk=12` under the plain route, and
  // `/risks/12` if the parent also wires the id route. Nothing here navigates to `/risks/:id`
  // on its own, so the page is correct under either wiring.
  const routeParams = useParams<{ id?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const openId = Number(routeParams.id ?? searchParams.get('risk') ?? '') || null;

  const [detail, setDetail] = useState<RiskDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<Refusal | null>(null);
  const [actionError, setActionError] = useState<Refusal | null>(null);
  const [deleteRefusal, setDeleteRefusal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadDetail = useCallback(async (id: number) => {
    setDetailLoading(true);
    setDetailError(null);
    try {
      setDetail(await api.getRisk(id));
    } catch (err) {
      setDetail(null);
      setDetailError(refusalOf(err, 'This risk could not be loaded.'));
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (openId === null) {
      setDetail(null);
      setDetailError(null);
      setActionError(null);
      setDeleteRefusal(null);
      return;
    }
    setActionError(null);
    setDeleteRefusal(null);
    void loadDetail(openId);
  }, [openId, loadDetail]);

  const openDetail = (id: number) => {
    if (routeParams.id !== undefined) {
      navigate(`/risks/${id}`);
      return;
    }
    setSearchParams((next) => {
      next.set('risk', String(id));
      return next;
    });
  };

  const closeDetail = () => {
    if (routeParams.id !== undefined) {
      navigate('/risks');
      return;
    }
    setSearchParams((next) => {
      next.delete('risk');
      return next;
    });
  };

  /** Every write goes through here, so every one surfaces the server's own sentence. */
  const runAction = async (
    label: string,
    fn: () => Promise<RiskDetail | void>,
    options: { closeDrawerAfter?: boolean } = {}
  ) => {
    setBusy(true);
    setActionError(null);
    try {
      const result = await fn();
      if (options.closeDrawerAfter) closeDetail();
      else if (result) setDetail(result);
      message.success(label);
      await load();
      return true;
    } catch (err) {
      setActionError(refusalOf(err, `Could not ${label.toLowerCase()}.`));
      return false;
    } finally {
      setBusy(false);
    }
  };

  // ---- create / edit a risk ------------------------------------------------
  const [formTarget, setFormTarget] = useState<RiskDetail | 'new' | null>(null);
  const [formError, setFormError] = useState<Refusal | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<RiskFormValues>();

  const parts = useSearchSelect(fetchParts);
  const requirements = useSearchSelect(fetchRequirements);
  const projects = useSearchSelect(fetchProjects);
  const owners = useSearchSelect(fetchUsers);
  const ecns = useSearchSelect(fetchEcns);
  const documents = useSearchSelect(fetchDocuments);

  const openForm = (target: RiskDetail | 'new') => {
    setFormTarget(target);
    setFormError(null);
    form.resetFields();
    if (target !== 'new') {
      form.setFieldsValue({
        kind: target.kind,
        title: target.title,
        failureMode: target.failureMode,
        effect: target.effect,
        cause: target.cause ?? undefined,
        severity: target.score.severity,
        occurrence: target.score.occurrence,
        detection: target.score.detection,
        // A redacted anchor cannot be shown and must not be cleared — see `submitRisk`.
        partId: target.part && !('redacted' in target.part) ? target.part.id : undefined,
        requirementId: target.requirement ? target.requirement.id : undefined,
        projectId:
          target.project && !('redacted' in target.project) ? target.project.id : undefined,
        ownerId: target.owner ? target.owner.id : undefined,
        // RULE RK6. `remarks` is the risk's own free text. `target.notes` is the machine's
        // account of what the ANSWER is missing and must never reach this field.
        remarks: target.remarks ?? undefined,
      });
    }
    parts.reload();
    requirements.reload();
    projects.reload();
    owners.reload();
  };

  const submitRisk = async (values: RiskFormValues) => {
    setSaving(true);
    setFormError(null);
    const input: RiskInput = {
      kind: values.kind,
      title: values.title.trim(),
      failureMode: values.failureMode.trim(),
      effect: values.effect.trim(),
      cause: values.cause?.trim() ? values.cause.trim() : null,
      severity: values.severity,
      occurrence: values.occurrence,
      detection: values.detection,
      partId: values.partId ?? null,
      requirementId: values.requirementId ?? null,
      projectId: values.projectId ?? null,
      ownerId: values.ownerId ?? null,
      // RULE RK6, and the ONE place the translation happens: the request field is `notes`.
      notes: values.remarks?.trim() ? values.remarks.trim() : null,
    };
    try {
      if (formTarget === 'new') {
        const created = await api.createRisk(input);
        message.success(`${created.riskNumber} created`);
        setFormTarget(null);
        await load();
        openDetail(created.id);
      } else if (formTarget) {
        const patch: Partial<RiskInput> = { ...input };
        /*
         * A REDACTED ANCHOR IS OMITTED FROM THE PATCH, NOT SENT AS NULL.
         *
         * The form cannot show an item the caller may not read, so the field is empty — and an
         * empty field sent as `partId: null` would silently unhook the risk from the part it
         * was raised against. Omitting the key leaves the stored value alone. (Such a write is
         * refused server-side anyway, since no READ means no WRITE on that anchor; this is so
         * the client never even asks for it.)
         */
        if (formTarget.part !== null && 'redacted' in formTarget.part) delete patch.partId;
        if (formTarget.project !== null && 'redacted' in formTarget.project) {
          delete patch.projectId;
        }
        const updated = await api.updateRisk(formTarget.id, patch);
        setDetail(updated);
        setFormTarget(null);
        message.success(`${updated.riskNumber} updated`);
        await load();
      }
    } catch (err) {
      // Raising severity above a residual somebody already recorded is a 409 (rule RK2 from
      // the other side) and renders as a decision, naming the mitigations to re-score.
      setFormError(refusalOf(err, 'This risk could not be saved.'));
    } finally {
      setSaving(false);
    }
  };

  // ---- add / edit a mitigation --------------------------------------------
  const [mitTarget, setMitTarget] = useState<Mitigation | 'new' | null>(null);
  const [mitError, setMitError] = useState<Refusal | null>(null);
  const [mitSaving, setMitSaving] = useState(false);
  const [mitForm] = Form.useForm<MitigationFormValues>();

  const openMitigation = (target: Mitigation | 'new') => {
    setMitTarget(target);
    setMitError(null);
    mitForm.resetFields();
    if (target !== 'new') {
      mitForm.setFieldsValue({
        description: target.description,
        requirementId: target.requirement ? target.requirement.id : undefined,
        ecnId: target.ecn && !('redacted' in target.ecn) ? target.ecn.id : undefined,
        documentId:
          target.document && !('redacted' in target.document) ? target.document.id : undefined,
        // Nulls stay empty. Nothing is ever pre-filled from the risk's own score: that would
        // turn "nobody re-scored this" into "it is unchanged" at the first save (rule RK3).
        residualSeverity: target.residual.severity ?? undefined,
        residualOccurrence: target.residual.occurrence ?? undefined,
        residualDetection: target.residual.detection ?? undefined,
        state: target.state,
      });
    }
    requirements.reload();
    ecns.reload();
    documents.reload();
  };

  const submitMitigation = async (values: MitigationFormValues) => {
    if (!detail) return;
    setMitSaving(true);
    setMitError(null);
    // Every residual field is sent explicitly, including as null: clearing one RECORDS that
    // nobody has re-scored it, which is a different write from not mentioning it.
    const input: MitigationInput = {
      description: values.description.trim(),
      requirementId: values.requirementId ?? null,
      ecnId: values.ecnId ?? null,
      documentId: values.documentId ?? null,
      residualSeverity: values.residualSeverity ?? null,
      residualOccurrence: values.residualOccurrence ?? null,
      residualDetection: values.residualDetection ?? null,
    };
    try {
      // Both writes answer the whole RiskDetail, so the recomputed residual summary arrives
      // with them — the numbers that matter are what the SET adds up to.
      const updated =
        mitTarget === 'new'
          ? await api.addMitigation(detail.id, input)
          : mitTarget
            ? await api.updateMitigation(mitTarget.id, { ...input, state: values.state })
            : null;
      if (!updated) return;
      setDetail(updated);
      setMitTarget(null);
      message.success(mitTarget === 'new' ? 'Mitigation added' : 'Mitigation updated');
      await load();
    } catch (err) {
      // A residual severity below the risk's own is a 409 (rule RK2). It is the server's
      // sentence that names both numbers and says what to do instead, so it is shown verbatim.
      setMitError(refusalOf(err, 'This mitigation could not be saved.'));
    } finally {
      setMitSaving(false);
    }
  };

  const removeMitigation = async (mitigation: Mitigation) => {
    if (!detail) return;
    setBusy(true);
    setActionError(null);
    try {
      await api.deleteMitigation(mitigation.id);
      await loadDetail(detail.id);
      await load();
      message.success('Mitigation deleted — the residual summary has been recomputed');
    } catch (err) {
      setActionError(refusalOf(err, 'Could not delete this mitigation.'));
    } finally {
      setBusy(false);
    }
  };

  const deleteRisk = async () => {
    if (!detail) return;
    setBusy(true);
    setActionError(null);
    setDeleteRefusal(null);
    try {
      await api.deleteRisk(detail.id);
      message.success(`${detail.riskNumber} deleted`);
      closeDetail();
      await load();
    } catch (err) {
      const refusal = refusalOf(err, 'Could not delete this risk.');
      // Rule RK5: the 409 names how many mitigations would be cascaded away, and suggests
      // closing the risk instead. Kept on its own so that alternative can be a button.
      if (refusal.refused) setDeleteRefusal(refusal.message);
      else setActionError(refusal);
    } finally {
      setBusy(false);
    }
  };

  // ---- register columns ----------------------------------------------------
  // NO `sorter` ON ANY COLUMN, and especially not on RPN. The server ranks the whole register
  // in SQL before paging; a sort here would re-rank the twenty rows that were themselves
  // chosen by severity, and present the result as the register's own order.
  const columns: ColumnsType<RiskSummary> = [
    {
      title: 'Risk #',
      key: 'riskNumber',
      width: 120,
      fixed: 'left',
      render: (_, r) => (
        <Button type="link" size="small" style={{ padding: 0 }} onClick={() => openDetail(r.id)}>
          {r.riskNumber}
        </Button>
      ),
    },
    {
      title: 'Kind',
      key: 'kind',
      width: 100,
      render: (_, r) => <Tag color={RISK_KIND_META[r.kind].color}>{RISK_KIND_META[r.kind].label}</Tag>,
    },
    { title: 'Title', dataIndex: 'title', key: 'title', width: 220, ellipsis: true },
    {
      title: 'Failure mode',
      dataIndex: 'failureMode',
      key: 'failureMode',
      width: 200,
      ellipsis: true,
    },
    { title: 'Effect', dataIndex: 'effect', key: 'effect', width: 200, ellipsis: true },
    {
      // The one coloured number on the table. Severity is what RPN hides.
      title: (
        <span>
          Severity
          <Hint title="How bad it is when it happens">
            A property of the EFFECT. No mitigation can lower it — no amount of inspection or
            process control makes a consequence less bad — which is why a residual severity
            below this number is refused. {SCORE_SCALE_HINT}
          </Hint>
        </span>
      ),
      key: 'severity',
      width: 110,
      align: 'center',
      render: (_, r) => severityCell(r.score),
    },
    {
      title: 'Occurrence',
      key: 'occurrence',
      width: 110,
      align: 'center',
      render: (_, r) => <Text>{r.score.occurrence}</Text>,
    },
    {
      title: 'Detection',
      key: 'detection',
      width: 110,
      align: 'center',
      render: (_, r) => <Text>{r.score.detection}</Text>,
    },
    {
      title: (
        <span>
          RPN
          <Hint title="A lossy summary, not a ranking">
            Severity x occurrence x detection, multiplied on every read and stored nowhere. It
            is not a ranking on its own: 10x2x2 and 2x10x2 are both 40, and one of them is a
            safety consequence. It is shown last, in the same weight as its three inputs, for
            exactly that reason.
          </Hint>
        </span>
      ),
      key: 'rpn',
      width: 110,
      align: 'center',
      render: (_, r) => rpnCell(r.score),
    },
    {
      title: (
        <span>
          Sort inputs
          <Hint title="Why this row is here">
            The values the server&rsquo;s sort actually used on this row, in the precedence the
            sentence above the table names. Published per row instead of a composite score, so
            you can see which input placed a row where it is.
          </Hint>
        </span>
      ),
      key: 'sortKey',
      width: 180,
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text style={{ fontSize: 12 }}>Severity: {r.sortKey.severity}</Text>
          <Text style={{ fontSize: 12 }}>RPN: {r.sortKey.rpn}</Text>
          <Text style={{ fontSize: 12 }}>Occurrence: {r.sortKey.occurrence}</Text>
        </Space>
      ),
    },
    {
      title: 'Status',
      key: 'status',
      width: 120,
      render: (_, r) => (
        <Tag color={RISK_STATUS_META[r.status].color}>{RISK_STATUS_META[r.status].label}</Tag>
      ),
    },
    { title: 'Part', key: 'part', width: 150, render: (_, r) => partCell(r.part) },
    { title: 'Programme', key: 'project', width: 150, render: (_, r) => projectCell(r.project) },
    {
      title: 'Owner',
      key: 'owner',
      width: 140,
      render: (_, r) => (r.owner ? r.owner.name : <Text type="secondary">Unassigned</Text>),
    },
    {
      title: 'Mitigations',
      dataIndex: 'mitigationCount',
      key: 'mitigationCount',
      width: 110,
      align: 'right',
    },
  ];

  // ---- mitigation columns --------------------------------------------------
  const mitigationColumns: ColumnsType<Mitigation> = [
    {
      title: 'Mitigation',
      key: 'description',
      render: (_, m) => (
        <Space direction="vertical" size={2}>
          <Text style={{ whiteSpace: 'pre-wrap' }}>{m.description}</Text>
          <Text type="secondary" style={{ fontSize: 12 }}>
            Raised by {m.createdBy.name} · {formatDate(m.createdAt)}
          </Text>
        </Space>
      ),
    },
    {
      title: 'State',
      key: 'state',
      width: 130,
      render: (_, m) => (
        <Tooltip title={MITIGATION_STATE_META[m.state].meaning}>
          <Tag color={MITIGATION_STATE_META[m.state].color}>
            {MITIGATION_STATE_META[m.state].label}
          </Tag>
        </Tooltip>
      ),
    },
    {
      title: (
        <span>
          Re-scored?
          <Hint title="Said in a word">
            `residualState` comes off the response as a word so nothing has to derive it from
            three nulls and get it wrong. &ldquo;Not re-scored&rdquo; is an absence of a
            judgement — it is never &ldquo;unchanged&rdquo;.
          </Hint>
        </span>
      ),
      key: 'residualState',
      width: 150,
      render: (_, m) => (
        <Tooltip title={RESIDUAL_STATE_META[m.residualState].meaning}>
          <Tag color={RESIDUAL_STATE_META[m.residualState].color}>
            {RESIDUAL_STATE_META[m.residualState].label}
          </Tag>
        </Tooltip>
      ),
    },
    { title: 'Residual', key: 'residual', width: 210, render: (_, m) => residualCell(m) },
    {
      title: 'Carried by',
      key: 'carriedBy',
      width: 200,
      render: (_, m) => (
        <Space direction="vertical" size={0}>
          <Text style={{ fontSize: 12 }}>Requirement: {requirementCell(m.requirement)}</Text>
          <Text style={{ fontSize: 12 }}>Change order: {ecnCell(m.ecn)}</Text>
          <Text style={{ fontSize: 12 }}>Document: {documentCell(m.document)}</Text>
        </Space>
      ),
    },
    {
      title: 'Completed',
      key: 'completed',
      width: 170,
      render: (_, m) =>
        m.completedAt === null ? (
          <Text type="secondary">Not completed</Text>
        ) : (
          <Space direction="vertical" size={0}>
            <Text style={{ fontSize: 12 }}>{formatDate(m.completedAt)}</Text>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {m.completedBy ? m.completedBy.name : 'nobody recorded'}
            </Text>
          </Space>
        ),
    },
    ...(canEdit
      ? [
          {
            title: '',
            key: 'actions',
            width: 140,
            render: (_: unknown, m: Mitigation) => (
              <Space size={4}>
                <Button size="small" type="link" onClick={() => openMitigation(m)}>
                  Edit
                </Button>
                <Popconfirm
                  title="Delete this mitigation?"
                  description={
                    <div style={{ maxWidth: 340 }}>
                      This removes the record of what was done about the risk — the requirement
                      raised, the change order, the evidence document, the residual score and
                      who completed it. Deleting it can only remove a residual score, never
                      create one, so the summary is recomputed downwards.
                    </div>
                  }
                  okText="Delete"
                  okButtonProps={{ danger: true }}
                  onConfirm={() => void removeMitigation(m)}
                >
                  <Button size="small" type="text" danger>
                    Delete
                  </Button>
                </Popconfirm>
              </Space>
            ),
          } satisfies ColumnsType<Mitigation>[number],
        ]
      : []),
  ];

  // ---- detail descriptions -------------------------------------------------
  const detailItems: DescriptionsProps['items'] = detail
    ? [
        { key: 'number', label: 'Risk', children: detail.riskNumber },
        {
          key: 'kind',
          label: 'Kind',
          children: (
            <Tag color={RISK_KIND_META[detail.kind].color}>
              {RISK_KIND_META[detail.kind].label}
            </Tag>
          ),
        },
        {
          key: 'status',
          label: 'Status',
          children: (
            <Tag color={RISK_STATUS_META[detail.status].color}>
              {RISK_STATUS_META[detail.status].label}
            </Tag>
          ),
        },
        { key: 'owner', label: 'Owner', children: detail.owner?.name ?? 'Unassigned' },
        { key: 'title', label: 'Title', span: 2, children: detail.title },
        {
          key: 'failureMode',
          label: 'Failure mode',
          span: 2,
          children: <span style={{ whiteSpace: 'pre-wrap' }}>{detail.failureMode}</span>,
        },
        {
          key: 'effect',
          label: 'Effect',
          span: 2,
          children: <span style={{ whiteSpace: 'pre-wrap' }}>{detail.effect}</span>,
        },
        {
          key: 'cause',
          label: 'Cause',
          span: 2,
          children:
            detail.cause === null ? (
              <Text type="secondary">No cause recorded</Text>
            ) : (
              <span style={{ whiteSpace: 'pre-wrap' }}>{detail.cause}</span>
            ),
        },
        { key: 'part', label: 'Part', children: partCell(detail.part) },
        { key: 'project', label: 'Programme', children: projectCell(detail.project) },
        {
          key: 'requirement',
          label: 'Requirement',
          children: requirementCell(detail.requirement),
        },
        { key: 'created', label: 'Raised', children: `${detail.createdBy.name} · ${formatDate(detail.createdAt)}` },
        { key: 'updated', label: 'Updated', children: formatDate(detail.updatedAt) },
        {
          // RULE RK6, on screen: the risk's own free text, labelled so it cannot be read as
          // the caveat banners above it.
          key: 'remarks',
          label: 'Remarks',
          span: 2,
          children:
            detail.remarks === null ? (
              <Text type="secondary">Nobody has written a note on this risk.</Text>
            ) : (
              <span style={{ whiteSpace: 'pre-wrap' }}>{detail.remarks}</span>
            ),
        },
      ]
    : [];

  const residual = detail?.residual ?? null;
  const reasonNotes = detail && residual?.lowest === null ? residualReasonNotes(detail) : [];

  // Option lists, with whatever the record already holds prepended (see `withCurrent`).
  const editing = formTarget !== null && formTarget !== 'new' ? formTarget : null;
  const partOptions = withCurrent(
    parts.options,
    editing && editing.part && !('redacted' in editing.part)
      ? optionFor(editing.part, `${editing.part.partNumber} — ${editing.part.name}`)
      : null
  );
  const projectOptions = withCurrent(
    projects.options,
    editing && editing.project && !('redacted' in editing.project)
      ? optionFor(editing.project, `${editing.project.code} — ${editing.project.name}`)
      : null
  );
  const riskRequirementOptions = withCurrent(
    requirements.options,
    editing && editing.requirement
      ? optionFor(editing.requirement, `${editing.requirement.reqNumber} — ${editing.requirement.title}`)
      : null
  );
  const ownerOptions = withCurrent(
    owners.options,
    editing && editing.owner ? optionFor(editing.owner, editing.owner.name) : null
  );

  const editingMitigation = mitTarget !== null && mitTarget !== 'new' ? mitTarget : null;
  const mitRequirementOptions = withCurrent(
    requirements.options,
    editingMitigation && editingMitigation.requirement
      ? optionFor(
          editingMitigation.requirement,
          `${editingMitigation.requirement.reqNumber} — ${editingMitigation.requirement.title}`
        )
      : null
  );
  const mitEcnOptions = withCurrent(
    ecns.options,
    editingMitigation && editingMitigation.ecn && !('redacted' in editingMitigation.ecn)
      ? optionFor(editingMitigation.ecn, editingMitigation.ecn.ecnNumber)
      : null
  );
  const mitDocumentOptions = withCurrent(
    documents.options,
    editingMitigation &&
      editingMitigation.document &&
      !('redacted' in editingMitigation.document)
      ? optionFor(
          editingMitigation.document,
          `${editingMitigation.document.docNumber} — ${editingMitigation.document.title}`
        )
      : null
  );

  return (
    <div>
      <Typography.Title level={3} style={{ marginTop: 0 }}>
        Risk register
      </Typography.Title>

      {/*
        What an FMEA row holds, and why RPN is a lossy summary.
        It is in the `risk-register-and-fmea` help article, which the header's help button offers on this
        route — read once by whoever wants it, rather than served on every visit.
      */}

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: 12,
          flexWrap: 'wrap',
          marginBottom: 12,
        }}
      >
        <Space wrap>
          <Select
            style={{ width: 150 }}
            options={KIND_OPTIONS}
            value={kind}
            onChange={(v) => {
              setKind(v);
              setPage(1);
            }}
          />
          <Select
            style={{ width: 170 }}
            options={STATUS_OPTIONS}
            value={status}
            onChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
          />
          {/* Filtering is the only re-ranking this screen offers, and it is the SERVER'S:
              narrowing the query re-runs the ranking over what matches, rather than reordering
              a page that was already chosen. */}
          <Select
            showSearch
            allowClear
            style={{ width: 250 }}
            placeholder="Any part"
            filterOption={false}
            onSearch={parts.search}
            onDropdownVisibleChange={(open) => {
              if (open && parts.options.length === 0) parts.reload();
            }}
            loading={parts.loading}
            value={partFilter ? partFilter.value : undefined}
            onChange={(value: number | undefined, option) => {
              const picked = Array.isArray(option) ? option[0] : option;
              setPartFilter(
                value === undefined ? null : { value, label: picked?.label ?? String(value) }
              );
              setPage(1);
            }}
            options={withCurrent(parts.options, partFilter)}
            notFoundContent={parts.loading ? 'Searching…' : 'No parts found'}
          />
          <Select
            showSearch
            allowClear
            optionFilterProp="label"
            style={{ width: 230 }}
            placeholder="Any programme"
            onDropdownVisibleChange={(open) => {
              if (open && projects.options.length === 0) projects.reload();
            }}
            loading={projects.loading}
            value={projectFilter ? projectFilter.value : undefined}
            onChange={(value: number | undefined, option) => {
              const picked = Array.isArray(option) ? option[0] : option;
              setProjectFilter(
                value === undefined ? null : { value, label: picked?.label ?? String(value) }
              );
              setPage(1);
            }}
            options={withCurrent(projects.options, projectFilter)}
            notFoundContent={projects.loading ? 'Loading…' : 'No programmes found'}
          />
        </Space>
        {canEdit && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openForm('new')}>
            Raise a risk
          </Button>
        )}
      </div>

      {/* The order is the register's own, published rather than assumed. */}
      <Paragraph style={{ marginBottom: 12 }}>
        <Text type="secondary">Order: </Text>
        <Text>{register ? orderingSentence(register.ordering) : 'not yet read.'}</Text>
        <Hint title="The order is the register's, not this table's">
          The ranking is applied in SQL across every matching risk BEFORE the page is cut, so
          page 1 holds the worst risks rather than the lowest ids. That is also why no column
          here sorts: a click that reordered these rows would re-rank twenty rows that were
          themselves chosen by severity, and show the result as the register&rsquo;s order. To
          change what is ranked, narrow the filters above — the server then ranks what matches.
        </Hint>
      </Paragraph>

      {/*
        Equal weight, same row, same size: the total is not the whole story on its own, and the
        two redaction counts are the part of it a single total cannot carry.

        A figure that has not been read shows as "—", NEVER as 0 (house rule 3): a zero beside a
        failed read is the error wearing the shape of an answer, and "0 restricted" is the one
        reading this register must not invent.
      */}
      <Space size={40} wrap style={{ marginBottom: 16 }}>
        <Statistic title="Risks matching this filter" value={register ? register.total : '—'} />
        <Statistic
          title="Restricted parts (this page)"
          value={register ? register.counts.redactedParts : '—'}
          valueStyle={
            register && register.counts.redactedParts > 0 ? { color: '#faad14' } : undefined
          }
        />
        <Statistic
          title="Restricted programmes (this page)"
          value={register ? register.counts.redactedProjects : '—'}
          valueStyle={
            register && register.counts.redactedProjects > 0 ? { color: '#faad14' } : undefined
          }
        />
      </Space>

      {listError && (
        <div style={{ marginBottom: 16 }}>
          <RefusalAlert
            refusal={listError}
            faultMessage="Nothing was read — this is not an empty register"
          />
          <Button size="small" style={{ marginTop: 8 }} onClick={() => void load()}>
            Try again
          </Button>
        </div>
      )}

      {/* House rule 2: `notes` carries what the answer is MISSING — which cap was hit, which
          rows were redacted, whether this page is past the end. Every one is rendered, never
          collapsed behind a "show more". */}
      {register?.notes.map((note) => (
        <Alert key={note} type="info" showIcon message={note} style={{ marginBottom: 8 }} />
      ))}

      <Table<RiskSummary>
        size="middle"
        rowKey="id"
        columns={columns}
        dataSource={register?.items ?? []}
        loading={loading}
        /* The sum of the column widths above. Under it, antd squeezes the four score columns —
           the ones this screen exists to show side by side — before anything else. */
        scroll={{ x: 2130 }}
        pagination={{
          current: register?.page ?? page,
          pageSize: register?.pageSize ?? pageSize,
          total: register?.total ?? 0,
          showSizeChanger: true,
          pageSizeOptions: [20, 50, 100],
          // Never "0 risks match this filter" under a failed read — that is the error dressed
          // up as a finding. The server's own sentence is in the alert above.
          showTotal: (t) => (listError ? 'Nothing was read' : `${t} risks match this filter`),
          onChange: (p, size) => {
            setPage(size !== pageSize ? 1 : p);
            setPageSize(size);
          },
        }}
        locale={{
          // Rule 3: these two sentences must never be mistaken for each other.
          emptyText: listError
            ? 'Nothing was read. The register could not be loaded — the server’s message is ' +
              'above. This is not an empty register.'
            : 'No risk matches this filter. Risks against a part or programme you may not read ' +
              'are redacted in place and still counted, never dropped, so this is a genuinely ' +
              'empty result for the filter above — not a short page of a longer register.',
        }}
      />

      {/* ---- one risk ------------------------------------------------------ */}
      <Drawer
        title={detail ? `${detail.riskNumber} — ${detail.title}` : 'Risk'}
        width={1040}
        open={openId !== null}
        onClose={closeDetail}
      >
        {detailLoading && (
          <div style={{ textAlign: 'center', padding: 40 }}>
            <Spin />
          </div>
        )}
        {!detailLoading && detailError && (
          <RefusalAlert
            refusal={detailError}
            faultMessage="This risk was not read — nothing below is its record"
          />
        )}
        {detail && (
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            {actionError && (
              <RefusalAlert refusal={actionError} onClose={() => setActionError(null)} />
            )}

            {deleteRefusal && (
              <Alert
                type="warning"
                showIcon
                closable
                onClose={() => setDeleteRefusal(null)}
                message="This risk was not deleted, and the reason is the record it holds"
                description={
                  <Space direction="vertical" size={8} style={{ width: '100%' }}>
                    <span>{deleteRefusal}</span>
                    {detail.status !== 'CLOSED' && (
                      <Button
                        size="small"
                        loading={busy}
                        onClick={() =>
                          void runAction(`${detail.riskNumber} closed`, () =>
                            api.updateRisk(detail.id, { status: 'CLOSED' })
                          )
                        }
                      >
                        Close the risk instead
                      </Button>
                    )}
                  </Space>
                }
              />
            )}

            {/* House rule 2 again, for the detail response. */}
            {detail.notes.map((note) => (
              <Alert key={note} type="info" showIcon message={note} />
            ))}

            <Descriptions bordered size="small" column={2} items={detailItems} />

            {/*
              THE TWO SCORES, SIDE BY SIDE AND THE SAME SIZE (rule RK3).
              The residual never replaces the risk's score and is never the headline: it sits
              beside it, because the register is ordered by the risk's own score — that is the
              judgement about the failure mode itself.
            */}
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'stretch' }}>
              <Card
                size="small"
                title="This risk's score"
                style={{ flex: '1 1 420px', minWidth: 320 }}
              >
                <Space size={32} wrap>
                  {/*
                    The coloured number, and the only coloured one in this panel. It carries no
                    `prefix` tag of its own: a tag printing the same digit beside the value read
                    as "10 10", which on a 1-10 scale is a number a reader has to stop and parse.
                  */}
                  <Statistic
                    title={
                      <span>
                        Severity
                        <Hint title="The judgement RPN hides">
                          A property of the EFFECT — how bad it is when it happens. No mitigation
                          can lower it, which is why a residual severity below this number is
                          refused. It is the coloured number here for the same reason it is the
                          coloured column in the register. {SCORE_SCALE_HINT}
                        </Hint>
                      </span>
                    }
                    value={detail.score.severity}
                    valueStyle={{ color: severityBand(detail.score.severity).text }}
                  />
                  <Statistic title="Occurrence" value={detail.score.occurrence} />
                  <Statistic title="Detection" value={detail.score.detection} />
                  <Statistic
                    title={
                      <span>
                        RPN
                        <Hint title="A lossy summary">
                          Computed on read, stored nowhere, and never the only thing reported.
                          {' '}
                          {SCORE_SCALE_HINT}
                        </Hint>
                      </span>
                    }
                    value={detail.score.rpn}
                  />
                </Space>
              </Card>

              <Card
                size="small"
                /* The title says which of the two cases this is, so a panel of prose explaining
                   an absence is never read under a heading that claims an achievement. */
                title={
                  residual && residual.lowest !== null
                    ? 'Lowest residual reached'
                    : 'No residual score is reported'
                }
                style={{ flex: '1 1 420px', minWidth: 320 }}
              >
                {residual && residual.lowest !== null ? (
                  <Space direction="vertical" size={8} style={{ width: '100%' }}>
                    <Space size={32} wrap>
                      <Statistic title="Severity" value={residual.lowest.severity} />
                      <Statistic title="Occurrence" value={residual.lowest.occurrence} />
                      <Statistic title="Detection" value={residual.lowest.detection} />
                      <Statistic title="RPN" value={residual.lowest.rpn} />
                    </Space>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      Reached by mitigation {residual.lowest.mitigationId}
                      {(() => {
                        const reached = detail.mitigations.find(
                          (m) => m.id === residual.lowest?.mitigationId
                        );
                        return reached ? ` — ${reached.description}` : '';
                      })()}
                      . This is a RESIDUAL: it is what that mitigation was re-scored to after
                      the work was done, reported beside the risk&rsquo;s own score and never in
                      place of it.
                    </Text>
                  </Space>
                ) : (
                  // Rule RK3: the REASON, never a dash. "—" invites the reader to assume
                  // nothing improved; the reason says whether work is outstanding or the work
                  // simply has not been scored.
                  <Space direction="vertical" size={8} style={{ width: '100%' }}>
                    {(reasonNotes.length > 0 ? reasonNotes : [RESIDUAL_REASON_FALLBACK]).map(
                      (note) => (
                        <Text key={note} style={{ whiteSpace: 'pre-wrap' }}>
                          {note}
                        </Text>
                      )
                    )}
                  </Space>
                )}
              </Card>
            </div>

            {/*
              The COUNT is the warning and stays where it was, in warning colour. What moved is
              the three-line gloss under it, which said at length what the heading says in six
              words and said it again on every visit to every risk in this state — the count is
              also in the Statistic row below, so the fact is on screen twice already.
            */}
            {residual && residual.doneNotReScored > 0 && (
              <Alert
                type="warning"
                showIcon
                message={
                  <>
                    {residual.doneNotReScored} completed{' '}
                    {residual.doneNotReScored === 1 ? 'mitigation was' : 'mitigations were'} never
                    re-scored
                    <Hint align="middle" tone="warning" title="Why this count matters">
                      This is the count that makes a register read better than it is: the work is
                      recorded as finished, and nothing says what the risk is now. No residual
                      score is reported while that is true, and the risk&rsquo;s own score is the
                      only score it has.
                    </Hint>
                  </>
                }
              />
            )}

            {/* Every count the response separates, separated here too: same row, same size. */}
            {residual && (
              <Space size={28} wrap>
                <Statistic title="Mitigations" value={residual.mitigations} />
                <Statistic title="Done" value={residual.done} />
                <Statistic title="Abandoned" value={residual.abandoned} />
                <Statistic
                  title="Outstanding"
                  value={residual.outstanding}
                  valueStyle={residual.outstanding > 0 ? { color: '#faad14' } : undefined}
                />
                <Statistic title="Re-scored" value={residual.reScored} />
                <Statistic title="Partly re-scored" value={residual.partiallyReScored} />
                <Statistic title="Not re-scored" value={residual.notReScored} />
                <Statistic
                  title="Done, not re-scored"
                  value={residual.doneNotReScored}
                  valueStyle={residual.doneNotReScored > 0 ? { color: '#faad14' } : undefined}
                />
              </Space>
            )}

            {canEdit && (
              <Space wrap>
                <Button onClick={() => openForm(detail)}>Edit this risk</Button>
                {RISK_STATUS_VALUES.filter((s) => s !== detail.status).map((s) => (
                  <Button
                    key={s}
                    loading={busy}
                    onClick={() =>
                      void runAction(`${detail.riskNumber} marked ${RISK_STATUS_META[s].label}`, () =>
                        api.updateRisk(detail.id, { status: s })
                      )
                    }
                  >
                    Mark {RISK_STATUS_META[s].label}
                  </Button>
                ))}
                <Popconfirm
                  title="Delete this risk?"
                  description={
                    <div style={{ maxWidth: 340 }}>
                      A risk with any mitigation recorded against it cannot be deleted — the
                      foreign key would cascade the record of everything done about it away with
                      it. The server refuses and names the count; closing the risk is the
                      alternative it offers.
                    </div>
                  }
                  okText="Delete"
                  okButtonProps={{ danger: true }}
                  onConfirm={() => void deleteRisk()}
                >
                  <Button danger type="text" loading={busy}>
                    Delete
                  </Button>
                </Popconfirm>
              </Space>
            )}

            <Divider style={{ margin: 0 }} />

            <div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 12,
                  flexWrap: 'wrap',
                  marginBottom: 8,
                }}
              >
                <Typography.Title level={5} style={{ margin: 0 }}>
                  Mitigations
                </Typography.Title>
                {canEdit && (
                  <Button size="small" icon={<PlusOutlined />} onClick={() => openMitigation('new')}>
                    Add a mitigation
                  </Button>
                )}
              </div>
              <Table<Mitigation>
                size="small"
                rowKey="id"
                columns={mitigationColumns}
                dataSource={detail.mitigations}
                pagination={false}
                scroll={{ x: 1200 }}
                locale={{
                  emptyText:
                    'No mitigation has been recorded against this risk. There is nothing for a ' +
                    'residual to be a residual OF, so the score above is the only score it has.',
                }}
              />
            </div>
          </Space>
        )}
      </Drawer>

      {/* ---- create / edit a risk ------------------------------------------ */}
      <Modal
        title={formTarget === 'new' ? 'Raise a risk' : 'Edit risk'}
        open={formTarget !== null}
        onOk={() => form.submit()}
        okText={formTarget === 'new' ? 'Raise' : 'Save'}
        confirmLoading={saving}
        onCancel={() => setFormTarget(null)}
        width={760}
        forceRender
      >
        {formError && <RefusalAlert refusal={formError} style={{ marginBottom: 16 }} />}
        <Form form={form} layout="vertical" onFinish={(values) => void submitRisk(values)}>
          <Form.Item
            name="kind"
            label="Kind"
            rules={[{ required: true, message: 'Pick what kind of risk this is' }]}
          >
            <Select placeholder="Design, process or use" options={KIND_FORM_OPTIONS} />
          </Form.Item>
          <Form.Item
            name="title"
            label="Title"
            rules={[{ required: true, message: 'A risk needs a title' }, { max: 200 }]}
          >
            <Input placeholder="Short name for this failure mode" />
          </Form.Item>
          <Form.Item
            name="failureMode"
            label="Failure mode"
            tooltip="What goes wrong."
            rules={[{ required: true, message: 'Say what goes wrong' }]}
          >
            <Input.TextArea rows={2} placeholder="What goes wrong?" />
          </Form.Item>
          <Form.Item
            name="effect"
            label="Effect"
            tooltip="What it does when it goes wrong — this is what severity scores."
            rules={[{ required: true, message: 'Say what it does' }]}
          >
            <Input.TextArea rows={2} placeholder="What does it do when it happens?" />
          </Form.Item>
          <Form.Item name="cause" label="Cause" tooltip="Optional — why it goes wrong.">
            <Input.TextArea rows={2} placeholder="Why does it go wrong?" />
          </Form.Item>

          {/*
            The info Alert that used to head this modal said all of this five lines above the
            three fields it is about, on every open. The three fields ARE the "three judgements,
            not one number" — the heading was restating the form. The scale, the RPN and rule RK2
            now hang off Severity, which is the one of the three they are really about, and the
            field's old one-line tooltip is inside the hint rather than beside it: two help icons
            on one label is how a reader learns to ignore both.
          */}
          <Space size={16} style={{ display: 'flex' }} align="start" wrap>
            <Form.Item
              name="severity"
              label={
                <>
                  Severity
                  <Hint align="middle" title="Three judgements, not one number">
                    How bad the effect is when it happens. {SCORE_SCALE_HINT} Their product is
                    reported back as the RPN, which is computed on read and stored nowhere.{' '}
                    <Text strong>Severity cannot be mitigated away</Text>: a mitigation may lower
                    occurrence or detection, and raising this severity above a residual somebody
                    has already recorded is refused, naming the mitigations to re-score first.
                  </Hint>
                </>
              }
              rules={[{ required: true, message: '1 to 10' }]}
              style={{ width: 180 }}
            >
              <InputNumber min={1} max={10} precision={0} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item
              name="occurrence"
              label="Occurrence"
              tooltip="How often the cause happens."
              rules={[{ required: true, message: '1 to 10' }]}
              style={{ width: 180 }}
            >
              <InputNumber min={1} max={10} precision={0} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item
              name="detection"
              label="Detection"
              tooltip="How likely this is to go UNCAUGHT before it reaches anybody — 10 is 'would not be caught'."
              rules={[{ required: true, message: '1 to 10' }]}
              style={{ width: 180 }}
            >
              <InputNumber min={1} max={10} precision={0} style={{ width: '100%' }} />
            </Form.Item>
          </Space>

          <Form.Item
            name="partId"
            label="Part"
            tooltip="Optional. Write access is checked against the part, or against the programme when no part is named."
          >
            <Select
              showSearch
              allowClear
              placeholder={
                editing && editing.part && 'redacted' in editing.part
                  ? 'Restricted — left exactly as it is'
                  : 'Search by part number or name'
              }
              disabled={editing !== null && editing.part !== null && 'redacted' in editing.part}
              filterOption={false}
              onSearch={parts.search}
              loading={parts.loading}
              options={partOptions}
              notFoundContent={parts.loading ? 'Searching…' : 'No parts found'}
            />
          </Form.Item>
          <Form.Item
            name="projectId"
            label="Programme"
            tooltip="Optional. Filing a risk under a programme needs read access to it, not write — that is not a change to the programme."
          >
            <Select
              showSearch
              allowClear
              optionFilterProp="label"
              placeholder={
                editing && editing.project && 'redacted' in editing.project
                  ? 'Restricted — left exactly as it is'
                  : 'Optional'
              }
              disabled={
                editing !== null && editing.project !== null && 'redacted' in editing.project
              }
              loading={projects.loading}
              options={projectOptions}
              notFoundContent={projects.loading ? 'Loading…' : 'No programmes found'}
            />
          </Form.Item>
          <Form.Item name="requirementId" label="Requirement" tooltip="Optional.">
            <Select
              showSearch
              allowClear
              placeholder="Search by requirement number or title"
              filterOption={false}
              onSearch={requirements.search}
              loading={requirements.loading}
              options={riskRequirementOptions}
              notFoundContent={requirements.loading ? 'Searching…' : 'No requirements found'}
            />
          </Form.Item>
          <Form.Item name="ownerId" label="Owner" tooltip="Optional — who carries this risk.">
            <Select
              showSearch
              allowClear
              optionFilterProp="label"
              placeholder="Optional"
              loading={owners.loading}
              options={ownerOptions}
              notFoundContent={owners.loading ? 'Loading…' : 'No users found'}
            />
          </Form.Item>
          {/*
            RULE RK6. This is the risk's own free text. It is `remarks` on every response and
            `notes` on the request, and it is NOT the `notes: string[]` caveat list — reading
            one into the other blanks whatever somebody typed here on the next save.
          */}
          <Form.Item
            name="remarks"
            label="Remarks"
            tooltip="Free text about this risk. Shown on the risk as 'Remarks' — separate from the caveats the register reports about its own answer."
          >
            <Input.TextArea rows={3} maxLength={2000} />
          </Form.Item>
        </Form>
      </Modal>

      {/* ---- add / edit a mitigation --------------------------------------- */}
      <Modal
        title={mitTarget === 'new' ? 'Add a mitigation' : 'Edit mitigation'}
        open={mitTarget !== null}
        onOk={() => mitForm.submit()}
        okText={mitTarget === 'new' ? 'Add' : 'Save'}
        confirmLoading={mitSaving}
        onCancel={() => setMitTarget(null)}
        width={720}
        forceRender
      >
        {mitError && <RefusalAlert refusal={mitError} style={{ marginBottom: 16 }} />}
        <Form form={mitForm} layout="vertical" onFinish={(values) => void submitMitigation(values)}>
          <Form.Item
            name="description"
            label="What is being done"
            rules={[{ required: true, message: 'Say what the mitigation is' }, { max: 2000 }]}
          >
            <Input.TextArea rows={3} />
          </Form.Item>
          {mitTarget !== 'new' && (
            <Form.Item
              name="state"
              label="State"
              tooltip="Reaching Done stamps who completed it and when; leaving Done clears that stamp. Abandoned records that it is not going to happen — a decision the register keeps."
            >
              <Select options={MITIGATION_STATE_OPTIONS} />
            </Form.Item>
          )}
          {/*
            A new mitigation has no State field to read, so WHICH state it starts in stays on
            screen; why that is the only honest starting state does not need to be re-read every
            time somebody adds one.
          */}
          {mitTarget === 'new' && (
            <Paragraph type="secondary" style={{ marginTop: -8 }}>
              It starts <Text code>Planned</Text>.
              <Hint title="Why it starts Planned">
                A mitigation exists before the work does, so that is the only honest starting
                state. Change it from the row once work begins.
              </Hint>
            </Paragraph>
          )}
          <Form.Item name="requirementId" label="Requirement" tooltip="Optional — the requirement this mitigation raised.">
            <Select
              showSearch
              allowClear
              placeholder="Search by requirement number or title"
              filterOption={false}
              onSearch={requirements.search}
              loading={requirements.loading}
              options={mitRequirementOptions}
              notFoundContent={requirements.loading ? 'Searching…' : 'No requirements found'}
            />
          </Form.Item>
          <Form.Item name="ecnId" label="Change order" tooltip="Optional — the ECN carrying this mitigation.">
            <Select
              showSearch
              allowClear
              placeholder="Search by ECN number or title"
              filterOption={false}
              onSearch={ecns.search}
              loading={ecns.loading}
              options={mitEcnOptions}
              notFoundContent={ecns.loading ? 'Searching…' : 'No change orders found'}
            />
          </Form.Item>
          <Form.Item name="documentId" label="Evidence document" tooltip="Optional — the document that evidences it.">
            <Select
              showSearch
              allowClear
              placeholder="Search by document number or title"
              filterOption={false}
              onSearch={documents.search}
              loading={documents.loading}
              options={mitDocumentOptions}
              notFoundContent={documents.loading ? 'Searching…' : 'No documents found'}
            />
          </Form.Item>
          {/*
            What the three blanks MEAN is a fact about this form and stays visible in one line:
            a reader who thinks a blank reads as "unchanged" will leave it blank on purpose. The
            paragraph under it — why severity has a floor, what the refusal says, what to do when
            the effect itself is different — is reasoning, and it was five lines of it above
            three fields, every time anybody touched a mitigation.
          */}
          <Text style={{ display: 'block', marginBottom: 8 }}>
            Blank means <Text strong>nobody has re-scored this</Text>, never
            &ldquo;unchanged&rdquo;; all three are needed before a residual RPN is reported.
            <Hint align="middle" title="A residual is optional, and leaving it blank says something">
              Nothing is ever filled in from the risk&rsquo;s own score, and a product of two
              numbers and a blank is not a score.
              <br />
              <br />
              <Text strong>Residual severity may not go below the risk&rsquo;s severity.</Text> A
              mitigation may lower occurrence or detection; severity is a property of the effect,
              and no amount of inspection makes a consequence less bad. A lower number is refused
              and the refusal names both — if the effect itself is different, that is a different
              failure mode and belongs in its own risk.
            </Hint>
          </Text>
          <Space size={16} style={{ display: 'flex' }} align="start" wrap>
            {/*
              `min` is 1 here, NOT the risk's severity. Clamping the field would hide rule RK2
              behind a disabled spinner; the server's refusal names both numbers and says what
              to do instead, and that sentence is the one worth reading.
            */}
            <Form.Item name="residualSeverity" label="Residual severity" style={{ width: 200 }}>
              <InputNumber min={1} max={10} precision={0} style={{ width: '100%' }} placeholder="blank" />
            </Form.Item>
            <Form.Item name="residualOccurrence" label="Residual occurrence" style={{ width: 200 }}>
              <InputNumber min={1} max={10} precision={0} style={{ width: '100%' }} placeholder="blank" />
            </Form.Item>
            <Form.Item name="residualDetection" label="Residual detection" style={{ width: 200 }}>
              <InputNumber min={1} max={10} precision={0} style={{ width: '100%' }} placeholder="blank" />
            </Form.Item>
          </Space>
        </Form>
      </Modal>
    </div>
  );
}
