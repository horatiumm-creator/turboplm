import { useCallback, useEffect, useRef, useState } from 'react';
import type { Key, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  Alert,
  App as AntdApp,
  Button,
  DatePicker,
  Divider,
  Form,
  Input,
  InputNumber,
  List,
  Modal,
  Segmented,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ResizableTitle } from '../ResizableTitle';
import { useTableColumns } from '../../hooks/useTableColumns';
import { ColumnPicker } from '../ColumnPicker';
import {
  ColumnWidthOutlined,
  DeleteOutlined,
  DownloadOutlined,
  UploadOutlined,
  EditOutlined,
  OrderedListOutlined,
  PartitionOutlined,
  PlusOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import * as api from '../../api/client';
import { ApiError } from '../../api/client';
import type {
  BomLineAlternateDetail,
  BomTreeNode,
  BulkOperation,
  OptionGroupDetail,
  PartCategory,
  PartRef,
  RevisionDetail,
  RevisionRef,
} from '../../api/types';
import { CATEGORY_OPTIONS, CategoryTag, LIFECYCLE_META, LifecycleTag } from '../meta';
import BomImportModal from './BomImportModal';
import CadImportModal from './CadImportModal';
import EditableBomCell from './EditableBomCell';
import SummarizedBomTable from './SummarizedBomTable';
import { Hint } from '../Hint';

/**
 * Which question the tab is answering.
 *
 * `tree` is the indented product structure — what this is made of and how it is arranged,
 * and the only view the BOM can be edited from. `summary` is the consolidated roll-up — how
 * many of each distinct part the product takes in total, which is what gets bought.
 *
 * Two views rather than one table with a checkbox, because the columns genuinely differ: a
 * find number and a reference designator belong to a POSITION in an assembly and mean nothing
 * on a row that stands for nine positions at once.
 */
type BomView = 'tree' | 'summary';

export interface TreeRow {
  key: string;
  node: BomTreeNode;
  /** 0 = direct child of the viewed revision. */
  depth: number;
  /**
   * Whether THIS row's line may be edited — the one flag the Actions column and every
   * editable cell read.
   *
   * A line belongs to the assembly ABOVE it, so this is the OWNER's editability, not the
   * row's own: it comes from the parent node's `bomEditable`, or at depth 0 from the
   * `editable` prop, which is the same question asked about the revision on screen.
   */
  lineEditable: boolean;
  /**
   * The assembly this line sits on — null at depth 0, where it is the revision being viewed.
   *
   * Carried so a locked row can SAY WHY. "Lower levels belong to child revisions" was true
   * and useless; "SUB-204 rev B is Released — revise it to change its BOM" names the part to
   * go and look at. It also lets an edit admit whose structure it is about to change.
   */
  owner: { part: PartRef; revision: RevisionRef | null } | null;
  children?: TreeRow[];
}

interface BomLineFormValues {
  childPartId: number;
  quantity: number;
  uom?: string;
  findNumber?: number;
  /** True for an ordinary line. False means the position exists and is deliberately empty. */
  fitted?: boolean;
  refDesignators?: string;
  notes?: string;
  effective?: [Dayjs | null, Dayjs | null] | null;
}

/**
 * The part being created from inside the add-component form.
 *
 * Deliberately the SHORT form of a part — four fields, two of them optional. The full part
 * form on the parts list also takes a description, and leaving it out here is the point: this
 * exists so that discovering a missing part halfway through building an assembly does not end
 * the task. Everything else about the part can be filled in on the part itself afterwards,
 * and the one thing that cannot be deferred is the BOM line you were in the middle of
 * writing.
 */
interface NewPartFormValues {
  partNumber?: string;
  name: string;
  category: PartCategory;
  uom?: string;
}

/**
 * The server's tree as table rows, resolving each line's editability ONCE on the way down.
 *
 * The off-by-one-level here is the whole subtlety of in-place editing, so it is done in one
 * place: a node's `bomEditable` answers "may I change the lines OF this assembly", which is
 * the question its CHILDREN need answered about themselves. So the flag is passed DOWN as
 * `ownerEditable` rather than read off the row, and the first level is passed the editability
 * of the revision on screen.
 */
export function toRows(
  nodes: BomTreeNode[],
  prefix: string,
  depth: number,
  /**
   * The tab-level gate: the reader's role allows writing AND the revision on screen is In
   * Work. Constant all the way down, and it is what keeps a RELEASED assembly's BOM reading
   * as read-only — without it, a sub-assembly that happens to be In Work would sprout
   * editable cells on the page of a released product, where everything else says "frozen".
   * Going to that sub-assembly's own page is then the way to edit it, which is what the
   * locked rows' tooltips say.
   */
  enabled: boolean,
  ownerEditable: boolean,
  owner: TreeRow['owner']
): TreeRow[] {
  return nodes.map((node, index) => {
    const key = `${prefix}${node.line.id}-${index}`;
    const children =
      node.children.length > 0
        ? toRows(node.children, `${key}/`, depth + 1, enabled, node.bomEditable, {
            part: node.part,
            revision: node.revision,
          })
        : undefined;
    return { key, node, depth, lineEditable: enabled && ownerEditable, owner, children };
  });
}

function collectExpandableKeys(rows: TreeRow[]): Key[] {
  const keys: Key[] = [];
  for (const row of rows) {
    if (row.children && row.children.length > 0) {
      keys.push(row.key);
      keys.push(...collectExpandableKeys(row.children));
    }
  }
  return keys;
}

/**
 * Starting column widths, keyed by column `key`.
 *
 * The single source of truth: a column listed here gets that width and a drag handle, a
 * column left out stays flexible and gets neither. Widths live here rather than on the
 * column definitions so they cannot drift out of step with what the resize hook restores.
 *
 * They add up to 1116px, which fits the 1122px content area of a 1440px window with the
 * sidebar open, so a read-only BOM needs no horizontal scrolling. Once a BOM
 * scrolls by default the right-hand columns are effectively hidden, and a reader who never
 * scrolls will not know Notes exists.
 */
const BOM_DEFAULT_WIDTHS: Record<string, number> = {
  part: 330,
  findNumber: 72,
  category: 120,
  rev: 140,
  quantity: 64,
  uom: 60,
  effectivity: 140,
  refDesignators: 100,
  notes: 90,
  actions: 150,
};

/*
 * Two quiet disagreements a BOM can carry, and the words for them.
 *
 * Both are WARNINGS and never errors, because both have legitimate forms. A line may carry
 * fewer designators than its quantity because the board is partly populated; a line may call
 * out a different unit from the part's own because the part is stocked in metres and used in
 * millimetres. Refusing the save would be wrong. Saying nothing is what is wrong today: these
 * are exactly the two mistakes that survive review, reach the floor, and are found by a
 * stuffer holding three resistors and a list of two places to put them.
 */

/**
 * Designators in a list, counting a range as the parts it stands for.
 *
 * Ranges are expanded because EDA tools print them: a list reading `R1-R4` means four
 * resistors, and a count that returned 1 for it would fire the warning on the most common
 * correct input there is. A warning that cries wolf is not read, so the cost of skipping the
 * range case is the whole feature.
 *
 * Dash forms are normalised BEFORE splitting so `R1 - R4` is one token rather than three.
 * Anything whose tail is not a number — `J1-A`, a connector pin; `TP-1`, a hyphenated name —
 * fails the range pattern and counts as the single designator it is.
 */
export function countRefDesignators(raw: string): number {
  const RANGE = /^([A-Za-z]+)(\d+)(?:-|\.\.|–)([A-Za-z]+)?(\d+)$/;
  let total = 0;
  for (const token of raw.replace(/\s*(-|\.\.|–)\s*/g, '$1').split(/[,;\s]+/)) {
    const trimmed = token.trim();
    if (!trimmed) continue;
    const match = RANGE.exec(trimmed);
    if (match) {
      const [, prefix, startText, endPrefix, endText] = match;
      const start = Number(startText);
      const end = Number(endText);
      // A range only counts as one when both ends name the same series and it runs forwards.
      if ((!endPrefix || endPrefix.toUpperCase() === prefix.toUpperCase()) && end > start) {
        total += end - start + 1;
        continue;
      }
    }
    total += 1;
  }
  return total;
}

/**
 * The designator count against the quantity, or null when there is nothing to say.
 *
 * Silent on a blank list — most mechanical lines have no designators at all, and nagging for
 * them on every bracket and screw would train the reader to ignore the one line where it
 * matters. Silent on a fractional quantity too: 0.5 m of wire has no half-designator, so
 * there is no count to compare it against.
 */
export function refDesignatorWarning(
  raw: string | null | undefined,
  quantity: number | null | undefined
): string | null {
  const text = raw?.trim();
  if (!text) return null;
  if (typeof quantity !== 'number' || !Number.isFinite(quantity) || !Number.isInteger(quantity)) {
    return null;
  }
  const found = countRefDesignators(text);
  if (found === quantity) return null;
  const places = found === 1 ? '1 designator' : `${found} designators`;
  return found > quantity
    ? `${places} listed for a quantity of ${quantity}.`
    : `${places} listed for a quantity of ${quantity} — ${quantity - found} place${
        quantity - found === 1 ? '' : 's'
      } unaccounted for.`;
}

/**
 * The line's unit against the part's own, or null when they agree.
 *
 * Compared case- and space-insensitively, since `EA` and `ea ` are the same unit typed by two
 * people. A real difference is worth saying out loud because every quantity roll-up adds these
 * numbers as if the units matched.
 */
export function uomWarning(
  lineUom: string | null | undefined,
  partUom: string | null | undefined
): string | null {
  const line = lineUom?.trim();
  const part = partUom?.trim();
  if (!line || !part) return null;
  if (line.toLowerCase() === part.toLowerCase()) return null;
  return `This line is in ${line}; the part is stocked in ${part}.`;
}

/** The two fields renumbering cares about, so the arithmetic can be tested without a DTO. */
export interface RenumberableLine {
  id: number;
  findNumber: number;
}

/**
 * The batch that puts `lines` on 10, 20, 30… in the order they are given.
 *
 * Pure, and separated from the request for one reason: the thing most likely to be wrong here
 * is WHICH lines go in, not the multiplication. Caller must pass EVERY direct child of the
 * revision — a subset renumbers onto numbers the lines left out are still holding, which the
 * server rejects with a find-number clash naming a line the reader may not be able to see.
 *
 * A line already sitting on its target number is left out of the batch: an update that changes
 * nothing is still an audit row saying somebody edited it.
 */
export function renumberOperations(lines: readonly RenumberableLine[]): BulkOperation[] {
  return lines
    .map((line, index) => ({
      op: 'update' as const,
      bomLineId: line.id,
      findNumber: (index + 1) * 10,
    }))
    .filter((operation, index) => lines[index].findNumber !== operation.findNumber);
}

const formatDay = (iso: string) => dayjs(iso).format('YYYY-MM-DD');

function formatEffectivity(from: string | null, to: string | null): string {
  if (from && to) return `${formatDay(from)} → ${formatDay(to)}`;
  if (from) return `from ${formatDay(from)}`;
  if (to) return `until ${formatDay(to)}`;
  return '—';
}

export default function BomTab({
  revision,
  editable,
  onChanged,
}: {
  revision: RevisionDetail;
  editable: boolean;
  onChanged: () => void;
}): JSX.Element {
  const { message, modal } = AntdApp.useApp();
  const [cadOpen, setCadOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [treeRows, setTreeRows] = useState<TreeRow[]>([]);
  const [renumbering, setRenumbering] = useState(false);
  const [expandedKeys, setExpandedKeys] = useState<readonly Key[]>([]);
  const [asOf, setAsOf] = useState<Dayjs | null>(null);
  const [view, setView] = useState<BomView>('tree');
  const {
    widths,
    hidden,
    setWidth,
    setVisible,
    reset: resetColumns,
    customised,
  } = useTableColumns('turboplm.bom.columnWidths', BOM_DEFAULT_WIDTHS);

  // Add / edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRow, setEditingRow] = useState<TreeRow | null>(null);
  /**
   * The assembly a new line is being added TO — null means the revision on screen.
   *
   * Set when "Add under" is used on a sub-assembly row, which is the same POST against a
   * different revision id. Two fields of the form stop making sense when it is set, and both
   * are gated on it below: option conditions (the server only accepts option values from the
   * line's own parent part, so offering this part's would be a guaranteed 409) and the
   * cycle-avoiding self-exclusion in the part search, which has to exclude the assembly being
   * added to rather than the one on screen.
   */
  const [addTarget, setAddTarget] = useState<TreeRow | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [partOptions, setPartOptions] = useState<PartRef[]>([]);
  /**
   * Parts created from inside this form, kept OUTSIDE the searched list.
   *
   * `fetchParts` replaces `partOptions` wholesale and runs on a 300 ms debounce, so a part
   * prepended to that list is silently dropped by a search that lands a moment later — and
   * then the selected id matches no option, the Select renders a bare number, and the unit
   * never gets copied from the part. Pinned separately, it survives every search.
   */
  const [pinnedParts, setPinnedParts] = useState<PartRef[]>([]);
  const [partLoading, setPartLoading] = useState(false);
  const searchTimer = useRef<number | undefined>(undefined);
  const [form] = Form.useForm<BomLineFormValues>();

  // Alternates (edit modal only)
  const [alternates, setAlternates] = useState<BomLineAlternateDetail[]>([]);
  const [altOptions, setAltOptions] = useState<PartRef[]>([]);
  const [altLoading, setAltLoading] = useState(false);
  const [altPartId, setAltPartId] = useState<number | undefined>(undefined);
  const [altNote, setAltNote] = useState('');
  const [altAdding, setAltAdding] = useState(false);
  const altSearchTimer = useRef<number | undefined>(undefined);

  /*
   * Creating the component part from inside the add form.
   *
   * A nested Modal rather than a form in the Select's dropdown (the pattern SourcingTab uses
   * for a manufacturer). A manufacturer needs one field; a part needs a name AND a category,
   * and a category is a Select — a popup opened from inside another popup, which is the one
   * antd arrangement that reliably eats the first click and closes the list underneath it.
   * The nested modal costs the same two clicks and cannot misbehave.
   */
  const [newPartOpen, setNewPartOpen] = useState(false);
  const [newPartError, setNewPartError] = useState<string | null>(null);
  const [creatingPart, setCreatingPart] = useState(false);
  const [newPartForm] = Form.useForm<NewPartFormValues>();

  // Option conditions (variants): the part's option groups are fetched once, the first
  // time the add/edit modal is opened, and the Options field only shows when there are any.
  const [optionGroups, setOptionGroups] = useState<OptionGroupDetail[]>([]);
  const optionGroupsLoadedRef = useRef(false);
  const [lineOptionIds, setLineOptionIds] = useState<number[]>([]);
  const [optionsDirty, setOptionsDirty] = useState(false);

  /**
   * Refetch the tree.
   *
   * `quiet` skips the spinner, for the reloads that follow an inline cell save. The server is
   * the source of truth after every edit — a changed find number reorders a level, and a
   * changed quantity moves numbers on three other tabs — so the tree is refetched rather
   * than patched in place. Patching would also have to find EVERY copy of the edited line: a
   * sub-assembly used twice appears twice, and a merge that updated the first match would
   * leave the second showing the old value.
   *
   * The sequence guard is not theoretical. Two cells edited in quick succession fire two
   * reloads, and nothing makes the responses arrive in order; without it the tree can settle
   * on the older of the two answers and show an edit as having been lost.
   */
  const loadSeqRef = useRef(0);
  const load = useCallback(
    async ({ quiet = false }: { quiet?: boolean } = {}) => {
      const seq = loadSeqRef.current + 1;
      loadSeqRef.current = seq;
      if (!quiet) setLoading(true);
      try {
        const tree = await api.getBomTree(revision.id, asOf ? asOf.toISOString() : undefined);
        if (loadSeqRef.current !== seq) return;
        // `ownerEditable: true` for the first level — the revision on screen is its owner, and
        // whether IT is editable is exactly what `editable` already answers.
        const rows = toRows(tree, '', 0, editable, true, null);
        setTreeRows(rows);
        // Only a loud load re-expands. A quiet one follows a cell edit, which changes no
        // structure — re-expanding there would throw away a branch the reader collapsed to
        // get the assembly they are working on onto one screen.
        if (!quiet) setExpandedKeys(collectExpandableKeys(rows));
      } catch (err) {
        if (loadSeqRef.current !== seq) return;
        message.error(err instanceof ApiError ? err.message : 'Something went wrong');
      } finally {
        if (!quiet && loadSeqRef.current === seq) setLoading(false);
      }
    },
    [revision.id, asOf, editable, message]
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    return () => {
      window.clearTimeout(searchTimer.current);
      window.clearTimeout(altSearchTimer.current);
    };
  }, []);

  useEffect(() => {
    optionGroupsLoadedRef.current = false;
    setOptionGroups([]);
  }, [revision.partId]);

  const ensureOptionGroups = useCallback(async () => {
    if (optionGroupsLoadedRef.current) return;
    optionGroupsLoadedRef.current = true;
    try {
      setOptionGroups(await api.listOptionGroups(revision.partId));
    } catch {
      // Options are an optional extra — keep the field hidden when they cannot be loaded.
      optionGroupsLoadedRef.current = false;
    }
  }, [revision.partId]);

  /**
   * Search parts for the component field.
   *
   * `excludePartId` is the assembly the line is being added to, which must not be offered as
   * its own child. It is a parameter rather than `revision.partId` because "Add under" points
   * the same form at a sub-assembly, and the part to leave out is whichever assembly is being
   * added to. Deeper cycles are not the client's job — rule 4 catches those on the server.
   */
  const fetchParts = useCallback(async (search: string, excludePartId: number) => {
    setPartLoading(true);
    try {
      const res = await api.listParts({ search: search || undefined, pageSize: 20 });
      setPartOptions(res.items.filter((p) => p.id !== excludePartId));
    } catch {
      setPartOptions([]);
    } finally {
      setPartLoading(false);
    }
  }, []);

  /** The assembly a new line lands on: the "Add under" target, else the revision on screen. */
  const addParentPartId = addTarget?.node.part.id ?? revision.partId;
  const addParentRevisionId = addTarget?.node.revision?.id ?? revision.id;

  const handlePartSearch = (value: string) => {
    window.clearTimeout(searchTimer.current);
    searchTimer.current = window.setTimeout(() => {
      void fetchParts(value, addParentPartId);
    }, 300);
  };

  const fetchAltParts = useCallback(async (search: string) => {
    setAltLoading(true);
    try {
      const res = await api.listParts({ search: search || undefined, pageSize: 20 });
      setAltOptions(res.items);
    } catch {
      setAltOptions([]);
    } finally {
      setAltLoading(false);
    }
  }, []);

  const handleAltSearch = (value: string) => {
    window.clearTimeout(altSearchTimer.current);
    altSearchTimer.current = window.setTimeout(() => {
      void fetchAltParts(value);
    }, 300);
  };

  /** `target` adds under that sub-assembly instead of under the revision being viewed. */
  const openAdd = (target: TreeRow | null = null) => {
    setEditingRow(null);
    setAddTarget(target);
    setModalError(null);
    setPinnedParts([]);
    form.resetFields();
    form.setFieldsValue({ quantity: 1 });
    setLineOptionIds([]);
    setOptionsDirty(false);
    void fetchParts('', target?.node.part.id ?? revision.partId);
    void ensureOptionGroups();
    setModalOpen(true);
  };

  const openEdit = (row: TreeRow) => {
    setEditingRow(row);
    setAddTarget(null);
    setModalError(null);
    setPinnedParts([]);
    form.resetFields();
    setPartOptions([row.node.part]);
    setAlternates(row.node.line.alternates);
    setAltOptions([]);
    setAltPartId(undefined);
    setAltNote('');
    setLineOptionIds([]);
    setOptionsDirty(false);
    form.setFieldsValue({
      childPartId: row.node.part.id,
      quantity: row.node.line.quantity,
      uom: row.node.line.uom,
      findNumber: row.node.line.findNumber,
      fitted: row.node.line.fitted,
      refDesignators: row.node.line.refDesignators ?? undefined,
      notes: row.node.line.notes ?? undefined,
      effective:
        row.node.line.effectiveFrom || row.node.line.effectiveTo
          ? [
              row.node.line.effectiveFrom ? dayjs(row.node.line.effectiveFrom) : null,
              row.node.line.effectiveTo ? dayjs(row.node.line.effectiveTo) : null,
            ]
          : undefined,
    });
    void fetchAltParts('');
    void ensureOptionGroups();
    setModalOpen(true);
  };

  /** Every part the component Select can currently offer: pinned creations, then the search. */
  const selectableParts: PartRef[] = [
    ...pinnedParts,
    ...partOptions.filter((p) => !pinnedParts.some((pinned) => pinned.id === p.id)),
  ];

  const handlePartSelect = (partId: number) => {
    const part = selectableParts.find((p) => p.id === partId);
    if (part) {
      form.setFieldsValue({ uom: part.uom });
    }
  };

  const handleSubmit = async () => {
    let values: BomLineFormValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    const effectiveFrom = values.effective?.[0] ? values.effective[0].toISOString() : null;
    const effectiveTo = values.effective?.[1] ? values.effective[1].toISOString() : null;
    setSubmitting(true);
    setModalError(null);
    try {
      let savedLineId: number;
      if (editingRow) {
        await api.updateBomLine(editingRow.node.line.id, {
          quantity: values.quantity,
          uom: values.uom?.trim() || undefined,
          findNumber: values.findNumber ?? undefined,
          fitted: values.fitted ?? true,
          refDesignators: values.refDesignators?.trim() ? values.refDesignators.trim() : null,
          notes: values.notes?.trim() ? values.notes.trim() : null,
          effectiveFrom,
          effectiveTo,
        });
        savedLineId = editingRow.node.line.id;
        message.success('BOM line updated');
      } else {
        const created = await api.addBomLine(addParentRevisionId, {
          childPartId: values.childPartId,
          quantity: values.quantity,
          uom: values.uom?.trim() || undefined,
          findNumber: values.findNumber ?? undefined,
          fitted: values.fitted ?? true,
          refDesignators: values.refDesignators?.trim() || undefined,
          notes: values.notes?.trim() || undefined,
          effectiveFrom,
          effectiveTo,
        });
        savedLineId = created.id;
        message.success(
          addTarget
            ? `Component added under ${addTarget.node.part.partNumber}`
            : 'Component added'
        );
      }
      // The line itself is already saved — an option-condition failure must not roll the
      // modal back into an "unsaved" state, so it is reported separately. Skipped entirely
      // for a line on another assembly: the field is hidden there, so `lineOptionIds` holds
      // this part's option values, which that line cannot legally carry.
      if (optionsDirty && optionGroups.length > 0 && !foreignAssembly) {
        try {
          await api.setBomLineOptions(savedLineId, lineOptionIds);
        } catch (err) {
          message.error(
            `Line saved, but the option conditions could not be updated: ${
              err instanceof ApiError ? err.message : 'something went wrong'
            }`
          );
        }
      }
      setModalOpen(false);
      await load();
      onChanged();
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : 'Something went wrong');
    } finally {
      setSubmitting(false);
    }
  };

  /**
   * Whether the line in the form sits on an assembly OTHER than the one on screen.
   *
   * Two things in the form are about THIS part and become wrong when the line is not: the
   * option conditions (the server only accepts option values belonging to the line's own
   * parent part) and the wording, which has to name whose structure is being changed.
   */
  const foreignOwner: { part: PartRef; revision: RevisionRef | null } | null = editingRow
    ? editingRow.depth > 0
      ? editingRow.owner
      : null
    : addTarget
      ? { part: addTarget.node.part, revision: addTarget.node.revision }
      : null;
  const foreignAssembly = foreignOwner !== null;

  /**
   * Why this row's line cannot be edited, phrased as what to go and do about it.
   *
   * The sentence this replaced — "Lower levels belong to child revisions, open the child part
   * to edit them" — was true of every deep row whether it was editable or not, and said
   * nothing about which of the two reasons applied here. There are exactly two: the assembly
   * the line sits on is not In Work, or it is and the reader has no write access to it. Both
   * are now distinguishable, because the server answers the second one (rule S6).
   */
  const lockedReason = (row: TreeRow): string => {
    const owner = row.owner;
    // Depth 0 — unreachable while the column itself is gated on `editable`, but a stale
    // "this is locked" is a worse answer than the plain truth if that ever changes.
    if (!owner) return `${revision.part.partNumber} rev ${revision.revision} is not In Work.`;
    const name = owner.part.partNumber;
    if (!owner.revision) return `${name} has no revision whose BOM could be edited.`;
    if (owner.revision.lifecycle !== 'IN_WORK') {
      return (
        `This line belongs to ${name} rev ${owner.revision.revision}, which is ` +
        `${LIFECYCLE_META[owner.revision.lifecycle].label} — revise ${name} to change its BOM.`
      );
    }
    return `You do not have write access to ${name}.`;
  };

  /**
   * Save one field of one line, from the cell the reader is looking at.
   *
   * REJECTS on failure, and that is load-bearing: `EditableBomCell` reads the rejection as
   * "keep the editor open with what was typed still in it". A find number that collides is
   * the common case here, and it is a correctable mistake — reverting the cell and making
   * the user find it again would be the wrong answer to it.
   *
   * ONE AT A TIME, through `cellQueueRef`. A reader can commit one cell and start another
   * before the first request lands, and two find-number PATCHes in flight together both pass
   * the server's `assertFindNumberFree` — the loser then trips the database's unique index
   * and surfaces as the generic "Duplicate value for a unique field", which names neither the
   * field nor the line. Serialising removes that race for the price of a few milliseconds
   * nobody can feel, and makes the saves land in the order they were typed.
   *
   * Reordering several find numbers at once is still a job for "Renumber in tens": a single
   * PATCH cannot swap two numbers, because the intermediate state collides (rules BB1/BB2).
   */
  const cellQueueRef = useRef<Promise<void>>(Promise.resolve());
  const saveCell = (
    row: TreeRow,
    patch: Parameters<typeof api.updateBomLine>[1],
    what: string
  ): Promise<void> => {
    const task = async (): Promise<void> => {
      try {
        await api.updateBomLine(row.node.line.id, patch);
      } catch (err) {
        message.error(err instanceof ApiError ? err.message : `The ${what} could not be saved`);
        throw err;
      }
      // Quiet: no spinner over a table the reader is working in, and no re-expansion of
      // branches they collapsed. The refetch is still a refetch — see `load`.
      await load({ quiet: true });
      onChanged();
    };
    // Both arms run `task`: the queue waits for the previous save to SETTLE, and a save that
    // failed must not stop the next one from being attempted.
    const run = cellQueueRef.current.then(task, task);
    cellQueueRef.current = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  };

  /**
   * Create the component part without leaving the form, then select it into the line.
   *
   * The new part gets revision A In Work, which is what `POST /parts` does and what the BOM
   * should show: the tree will mark the line as unreleased, and the release gate (rule 2)
   * will refuse to release this assembly until the new part has a released revision. That is
   * the honest state of a part somebody invented thirty seconds ago, and hiding it would turn
   * a visible to-do into a surprise at release.
   */
  const createComponentPart = async () => {
    let values: NewPartFormValues;
    try {
      values = await newPartForm.validateFields();
    } catch {
      return;
    }
    setCreatingPart(true);
    setNewPartError(null);
    try {
      const created = await api.createPart({
        name: values.name.trim(),
        partNumber: values.partNumber?.trim() ? values.partNumber.trim() : undefined,
        category: values.category,
        uom: values.uom?.trim() ? values.uom.trim() : undefined,
      });
      const option: PartRef = {
        id: created.id,
        partNumber: created.partNumber,
        name: created.name,
        category: created.category,
        uom: created.uom,
      };
      setPinnedParts((prev) => [option, ...prev.filter((p) => p.id !== option.id)]);
      /*
       * The unit comes from the new part, exactly as picking an existing one does.
       *
       * Not cosmetic: neither the add endpoint nor the bulk one copies the child's stock unit
       * — both fall through to `ea`. A part stocked in metres added with the default would be
       * a line in `ea` against a part in `m`, which every roll-up then reports as a unit clash
       * it cannot reconcile. The form is where that is prevented.
       */
      form.setFieldsValue({ childPartId: option.id, uom: option.uom });
      setNewPartOpen(false);
      newPartForm.resetFields();
      message.success(`Part ${created.partNumber} created`);
    } catch (err) {
      setNewPartError(err instanceof ApiError ? err.message : 'Something went wrong');
    } finally {
      setCreatingPart(false);
    }
  };

  const addAlternate = async () => {
    if (!editingRow || altPartId === undefined) return;
    setAltAdding(true);
    setModalError(null);
    try {
      const created = await api.addBomLineAlternate(editingRow.node.line.id, {
        partId: altPartId,
        note: altNote.trim() || undefined,
      });
      setAlternates((prev) => [...prev, created]);
      setAltPartId(undefined);
      setAltNote('');
      message.success('Alternate added');
      await load();
      onChanged();
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : 'Something went wrong');
    } finally {
      setAltAdding(false);
    }
  };

  const removeAlternate = async (alternateId: number) => {
    setModalError(null);
    try {
      await api.removeBomLineAlternate(alternateId);
      setAlternates((prev) => prev.filter((a) => a.id !== alternateId));
      message.success('Alternate removed');
      await load();
      onChanged();
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : 'Something went wrong');
    }
  };

  const confirmDelete = (row: TreeRow) => {
    const owner = row.owner;
    modal.confirm({
      title: 'Remove BOM line',
      /*
       * A removal from a SUB-ASSEMBLY names the sub-assembly and says it is shared.
       *
       * "Remove X from this BOM" is a true sentence about a first-level line and a misleading
       * one about a line three levels down: the line belongs to the sub-assembly's own
       * revision, so it disappears from every product built on that sub-assembly, not just
       * the one on screen. The dialogue is the last point at which that can be said.
       */
      content: owner
        ? `Remove ${row.node.part.partNumber} — ${row.node.part.name} from the BOM of ` +
          `${owner.part.partNumber}${owner.revision ? ` rev ${owner.revision.revision}` : ''}? ` +
          `It is removed everywhere ${owner.part.partNumber} is used, not only under ` +
          `${revision.part.partNumber}.`
        : `Remove ${row.node.part.partNumber} — ${row.node.part.name} from this BOM?`,
      okText: 'Remove',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await api.deleteBomLine(row.node.line.id);
          message.success('BOM line removed');
          await load();
          onChanged();
        } catch (err) {
          message.error(err instanceof ApiError ? err.message : 'Something went wrong');
        }
      },
    });
  };

  /**
   * Renumber the direct children 10, 20, 30…
   *
   * ONE REQUEST, not one per line. Every line moves at once, so the intermediate states a
   * sequence of single edits would pass through — where two lines briefly share a number —
   * never exist: the batch is validated against the BOM it would produce and the server parks
   * the changing numbers out of the way before writing the final ones (rules BB1, BB2).
   * Done a line at a time this is the case that forces a detour through a temporary value.
   *
   * THE LINES COME FROM THE SERVER, NOT FROM THE TABLE, and that is the fix for a real bug.
   * `treeRows` is the tree as RENDERED, and the As-of picker filters it at every level — so
   * with an effectivity date set this used to renumber a SUBSET while the server validated
   * against the whole revision. A BOM at 10, 20, 30, 40 filtered down to 10 and 40 produced
   * "move 40 to 20", which collides with a line the reader cannot see: a 409 reading
   * `Find number already used` about a line that is not on the screen, which is unexplainable
   * from where they are standing. Renumbering is a property of the assembly, not of the view
   * of it, so it is computed from the unfiltered list every time.
   */
  const renumber = async () => {
    setRenumbering(true);
    try {
      // No `asOf`: the whole revision, in find-number order, which is the order the table
      // shows them in too (both the flat list and the tree come back sorted by it).
      const lines = await api.getBom(revision.id);
      const operations = renumberOperations(lines);
      if (operations.length === 0) {
        message.info('The find numbers are already 10, 20, 30…');
        return;
      }
      const result = await api.bulkEditBom(revision.id, operations);
      message.success(
        asOf
          ? `${result.applied.updated} line(s) renumbered — every line of this revision, ` +
              'including the ones the As of filter is hiding'
          : `${result.applied.updated} line(s) renumbered`
      );
      onChanged();
      await load();
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : 'The lines could not be renumbered');
    } finally {
      setRenumbering(false);
    }
  };

  const columns: ColumnsType<TreeRow> = [
    {
      title: 'Part',
      key: 'part',
      render: (_, row) => (
        <Space size={8}>
          {/* The part number keeps the link colour: it is the one token a reader scans
              for, and inheriting the row colour made it look like ordinary prose. */}
          <Link to={`/parts/${row.node.part.id}`} className="bom-pn">
            <Typography.Text strong={row.depth === 0} style={{ color: 'inherit' }}>
              {row.node.part.partNumber}
            </Typography.Text>
          </Link>
          <Typography.Text type="secondary">{row.node.part.name}</Typography.Text>
          {/*
            Marked on the row rather than explained on the page. The tooltip carries the detail
            for whoever wants it; the tag alone is enough for anyone scanning the column, which
            is what reading a BOM actually is.
          */}
          {!row.node.line.fitted && (
            <Tooltip title="This position exists and is deliberately empty. It is excluded from cost, purchasing, material requirements, the substance roll-up and the STEP export.">
              <Tag color="default">not fitted</Tag>
            </Tooltip>
          )}
          {row.node.line.alternates.length > 0 && (
            <Tooltip
              title={`Alternates: ${row.node.line.alternates
                .map((a) => a.part.partNumber)
                .join(', ')}`}
            >
              <Tag>+{row.node.line.alternates.length} alt</Tag>
            </Tooltip>
          )}
          {row.node.cycle && (
            <Tooltip title="This branch loops back on itself and is truncated.">
              <Tag color="red">cycle</Tag>
            </Tooltip>
          )}
        </Space>
      ),
    },
    {
      title: 'Find #',
      key: 'findNumber',
      className: 'bom-num',
      align: 'right',
      render: (_, row) => (
        <EditableBomCell
          value={row.node.line.findNumber}
          kind="integer"
          label="find number"
          min={1}
          align="right"
          editable={row.lineEditable}
          onSave={(next) => saveCell(row, { findNumber: next as number }, 'find number')}
        >
          {row.node.line.findNumber}
        </EditableBomCell>
      ),
    },
    {
      title: 'Category',
      key: 'category',
      render: (_, row) => <CategoryTag category={row.node.part.category} />,
    },
    {
      title: 'Rev',
      key: 'rev',
      render: (_, row) =>
        row.node.revision ? (
          <Space size={4}>
            <Tag>{row.node.revision.revision}</Tag>
            <LifecycleTag lifecycle={row.node.revision.lifecycle} />
            {row.node.unreleased && (
              <Tooltip title="This part has no released revision; showing its latest revision.">
                <WarningOutlined style={{ color: '#faad14' }} />
              </Tooltip>
            )}
          </Space>
        ) : (
          '—'
        ),
    },
    {
      title: 'Qty',
      key: 'quantity',
      className: 'bom-num',
      align: 'right',
      render: (_, row) => (
        <EditableBomCell
          value={row.node.line.quantity}
          kind="decimal"
          label="quantity"
          /*
            The same floor the form uses. A quantity of zero is not a quantity — a line that
            contributes nothing is a line to delete, and leaving it at 0 instead hides a
            component from every roll-up while keeping it on the structure.
          */
          min={0.001}
          align="right"
          editable={row.lineEditable}
          onSave={(next) => saveCell(row, { quantity: next as number }, 'quantity')}
        >
          {row.node.line.quantity}
        </EditableBomCell>
      ),
    },
    {
      title: 'UoM',
      key: 'uom',
      /*
        Flagged in the TABLE as well as in the form, because the reader who most needs to know
        cannot open the form: a released BOM is read-only, and the whole point of the warning
        is that the disagreement is already saved.
      */
      render: (_, row) => {
        const warning = uomWarning(row.node.line.uom, row.node.part.uom);
        return (
          <EditableBomCell
            value={row.node.line.uom}
            kind="text"
            label="unit of measure"
            placeholder={row.node.part.uom}
            editable={row.lineEditable}
            onSave={(next) => saveCell(row, { uom: next as string }, 'unit')}
          >
            <Space size={4}>
              {row.node.line.uom}
              {warning && (
                <Tooltip title={warning}>
                  <WarningOutlined style={{ color: '#faad14' }} />
                </Tooltip>
              )}
            </Space>
          </EditableBomCell>
        );
      },
    },
    {
      title: 'Effectivity',
      key: 'effectivity',
      render: (_, row) =>
        formatEffectivity(row.node.line.effectiveFrom, row.node.line.effectiveTo),
    },
    {
      title: 'RefDes',
      key: 'refDesignators',
      ellipsis: true,
      render: (_, row) => {
        const warning = refDesignatorWarning(
          row.node.line.refDesignators,
          row.node.line.quantity
        );
        return (
          <EditableBomCell
            value={row.node.line.refDesignators}
            kind="text"
            label="reference designators"
            // The one editable field here that HAS an empty state: clearing the cell means
            // "this line has no designators", which is both legal and common.
            allowEmpty
            placeholder="R1, R2 — or R1-R4"
            editable={row.lineEditable}
            onSave={(next) =>
              saveCell(row, { refDesignators: next as string | null }, 'reference designators')
            }
          >
            <Space size={4}>
              {row.node.line.refDesignators ?? '—'}
              {warning && (
                <Tooltip title={warning}>
                  <WarningOutlined style={{ color: '#faad14' }} />
                </Tooltip>
              )}
            </Space>
          </EditableBomCell>
        );
      },
    },
    {
      title: 'Notes',
      key: 'notes',
      ellipsis: true,
      render: (_, row) => row.node.line.notes ?? '—',
    },
    ...(editable
      ? ([
          {
            title: 'Actions',
            key: 'actions',
            /*
             * Icons, not labels, and the column width is why.
             *
             * There are now up to three actions on a row, and the widths above are chosen so a
             * read-only BOM needs no horizontal scrolling — once the table scrolls by default
             * the right-hand columns are effectively hidden. Three labelled link buttons do not
             * fit in 150px and widening the column pushes Notes off the screen to buy a word
             * nobody needed. Each button carries a tooltip and an aria-label, and the primary
             * way to change a quantity is now the quantity cell itself rather than any of these.
             */
            render: (_, row) => {
              const owner = row.owner;
              const actions: ReactNode[] = [];
              if (row.lineEditable) {
                actions.push(
                  <Tooltip
                    key="edit"
                    title={
                      owner
                        ? `Edit this line of ${owner.part.partNumber} — effectivity, alternates and notes`
                        : 'Edit this line — effectivity, alternates and notes'
                    }
                  >
                    <Button
                      type="link"
                      size="small"
                      aria-label="Edit line"
                      icon={<EditOutlined />}
                      onClick={() => openEdit(row)}
                    />
                  </Tooltip>
                );
              }
              if (row.node.bomEditable) {
                actions.push(
                  <Tooltip
                    key="add"
                    title={`Add a component under ${row.node.part.partNumber} rev ${
                      row.node.revision?.revision ?? ''
                    }`}
                  >
                    <Button
                      type="link"
                      size="small"
                      aria-label={`Add a component under ${row.node.part.partNumber}`}
                      icon={<PlusOutlined />}
                      onClick={() => openAdd(row)}
                    />
                  </Tooltip>
                );
              }
              if (row.lineEditable) {
                actions.push(
                  <Tooltip key="delete" title="Remove this line">
                    <Button
                      type="link"
                      size="small"
                      danger
                      aria-label="Remove line"
                      icon={<DeleteOutlined />}
                      onClick={() => confirmDelete(row)}
                    />
                  </Tooltip>
                );
              }
              if (actions.length === 0) {
                return (
                  <Tooltip title={lockedReason(row)}>
                    <Typography.Text type="secondary">—</Typography.Text>
                  </Tooltip>
                );
              }
              return <Space size={0}>{actions}</Space>;
            },
          },
        ] as ColumnsType<TreeRow>)
      : []),
  ];

  // The picker list is derived from the column definitions rather than written out beside
  // them, so a column added above appears in the picker automatically and cannot fall out of
  // step with what the table actually renders.
  const pickerItems = columns.map((column) => ({
    key: String(column.key),
    label: typeof column.title === 'string' ? column.title : String(column.key),
    // Part carries the row's identity and the tree expander. Hide it and the BOM becomes a
    // list of quantities belonging to nothing, with no way to collapse a branch.
    locked: column.key === 'part',
  }));

  // Apply the remembered widths and hang a drag handle off each header. Done here rather
  // than inside each column def so that adding a column to the array above is enough — it
  // becomes resizable and hideable without anyone remembering to opt it in.
  const resizableColumns: ColumnsType<TreeRow> = columns
    .filter((column) => column.key === 'part' || !hidden.has(String(column.key)))
    .map((column) => {

      const key = String(column.key);
      const width = widths[key];
      return {
        ...column,
        width,
        // antd types onHeaderCell as returning plain HTML attributes, so the two extra props
        // our header component reads have to be cast through. They are passed straight to
        // ResizableTitle, which is the only header cell this table uses.
        onHeaderCell: () =>
          ({
            width,
            onResize: (next: number) => setWidth(key, next),
          }) as React.HTMLAttributes<HTMLElement>,
      };
    });

  // The table is told its own total width so it scrolls rather than crushing columns to fit.
  // Below this figure antd stretches it to the container, so a wide window still fills.
  const tableWidth = resizableColumns.reduce(
    (sum, column) => sum + (typeof column.width === 'number' ? column.width : 0),
    0
  );

  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 12,
          marginBottom: 16,
        }}
      >
        {/*
          The sentence has to carry the new rule, because the rule is not guessable.
          It used to say "first level is editable", which was the whole truth; now editability
          follows the assembly a line belongs to, so a line four levels down can be editable
          while the one above it is not. Nothing on the row says that on its own — the locked
          rows explain themselves on hover, and this says what to expect before hovering.
        */}
        {view === 'tree' ? (
          <Typography.Text type="secondary">
            Product structure of {revision.part.partNumber} rev {revision.revision} —{' '}
            {editable
              ? 'click a quantity, find number, unit or designator to change it. Deeper lines are editable too, wherever the sub-assembly they belong to is itself In Work.'
              : 'read-only; it becomes editable when this revision is In Work.'}
          </Typography.Text>
        ) : (
          <span />
        )}
        <Space size={8} wrap>
          {/*
            The toggle stays put while everything after it changes, so the control that swaps
            the view is never the control that moves when you swap it.
          */}
          <Segmented<BomView>
            value={view}
            onChange={setView}
            options={[
              { label: 'Indented', value: 'tree' },
              { label: 'Consolidated', value: 'summary' },
            ]}
          />
          <Hint title="Indented or consolidated">
            <b>Indented</b> is the product structure: what this is made of, arranged as it is
            built, and the only view you can edit from. <b>Consolidated</b> rolls the whole
            structure up into one row per part with the total the product takes — the list you
            buy from, and the one to send a contract manufacturer.
          </Hint>
          {view === 'tree' && (
            <>
              {asOf && <Tag>effectivity filter active</Tag>}
              <DatePicker
                allowClear
                placeholder="As of"
                value={asOf}
                onChange={(value) => setAsOf(value)}
              />
              {/*
                Only once the widths have actually been changed. A permanent "reset" for a state
                nobody has entered is clutter, and it invites the reader to wonder what is broken.
              */}
              <ColumnPicker items={pickerItems} hidden={hidden} onToggle={setVisible} />
              {customised && (
                <Tooltip title="Restore the default column widths and show every column">
                  <Button icon={<ColumnWidthOutlined />} onClick={resetColumns}>
                    Reset columns
                  </Button>
                </Tooltip>
              )}
              <Button icon={<DownloadOutlined />} href={api.bomExportUrl(revision.id)}>
                Export CSV
              </Button>
              {/*
                "structure" is in the label, not only in the hint. STEP is the format people
                associate with CAD geometry, so a button reading "Export STEP" beside a BOM would be
                read as "download the model" — and the download would arrive with no shapes in it.
                One word in the label prevents that; the hint below explains the rest to whoever
                wants it.
              */}
              <span>
                <Button icon={<DownloadOutlined />} href={api.revisionStepExportUrl(revision.id)}>
                  Export STEP structure
                </Button>
                <Hint title="What the STEP file contains">
                  The product structure of this revision as STEP: the assembly tree, quantities and
                  part identification. It carries no geometry — opening it in a CAD system gives you
                  an empty assembly, not a model. Shapes live in the CAD files attached on the
                  Documents tab. Use this to hand the breakdown to a system that reads STEP.
                </Hint>
              </span>
              {editable && (
                <Button icon={<PartitionOutlined />} onClick={() => setCadOpen(true)}>
                  Import from CAD
                </Button>
              )}
              {editable && (
                <Button icon={<UploadOutlined />} onClick={() => setSheetOpen(true)}>
                  Import from spreadsheet
                </Button>
              )}
              {/*
                `bomLineCount`, not `treeRows.length`: the count of direct children on the
                REVISION, which the As-of filter does not touch. Keyed off the rendered rows,
                the button disappeared whenever a filter left one line showing — hiding an
                action that would have worked, on the view where it is most likely wanted.
              */}
              {editable && revision.bomLineCount > 1 && (
                <Tooltip
                  title={
                    asOf
                      ? 'Renumbers every line of this revision 10, 20, 30… — including the ones the As of filter is hiding.'
                      : 'Renumber the first level 10, 20, 30…, leaving room to insert a line later.'
                  }
                >
                  <Button
                    icon={<OrderedListOutlined />}
                    loading={renumbering}
                    onClick={() => void renumber()}
                  >
                    Renumber in tens
                  </Button>
                </Tooltip>
              )}
              {editable && (
                <Button type="primary" icon={<PlusOutlined />} onClick={() => openAdd()}>
                  Add component
                </Button>
              )}
            </>
          )}
        </Space>
      </div>

      {view === 'summary' && (
        <SummarizedBomTable revision={revision} effectivityFilterActive={asOf !== null} />
      )}

      {/*
        Kept mounted and hidden rather than unmounted, so switching views does not throw away a
        half-expanded tree — and so the add/edit Modal below keeps its Form instance either way.
      */}
      <div style={{ display: view === 'tree' ? undefined : 'none' }}>
        <Table<TreeRow>
          size="middle"
          className="bom-tree"
          rowKey="key"
          columns={resizableColumns}
          dataSource={treeRows}
          loading={loading}
          pagination={false}
          components={{ header: { cell: ResizableTitle } }}
          scroll={{ x: tableWidth }}
          /*
            Wider than antd's default 15px. At 15 the levels of a deep assembly sit almost on
            top of one another and the shape of the tree — the thing this view exists to show —
            has to be inferred from the guide lines rather than seen. 26 separates them clearly
            while still fitting five or six levels in the Part column.
          */
          indentSize={26}
          expandable={{
            expandedRowKeys: expandedKeys as Key[],
            onExpandedRowsChange: (keys) => setExpandedKeys(keys),
          }}
        />
      </div>

      <Modal
        title={
          editingRow
            ? 'Edit BOM line'
            : addTarget
              ? `Add component under ${addTarget.node.part.partNumber}`
              : 'Add component'
        }
        open={modalOpen}
        onOk={() => void handleSubmit()}
        okText={editingRow ? 'Save' : 'Add'}
        confirmLoading={submitting}
        onCancel={() => setModalOpen(false)}
        width={editingRow ? 640 : 520}
        forceRender
      >
        {modalError && (
          <Alert type="error" showIcon message={modalError} style={{ marginBottom: 16 }} />
        )}
        {/*
          Says whose structure this changes, BEFORE it is changed.
          A line reached from this tree can belong to a sub-assembly, and that sub-assembly is
          shared: the edit lands on every product built from it, not on the one whose page this
          is. That is the single most surprising consequence of editing in place, so it is
          stated on the way in rather than discovered later from a where-used list.
        */}
        {foreignOwner && (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 16 }}
            message={`This is the BOM of ${foreignOwner.part.partNumber}${
              foreignOwner.revision ? ` rev ${foreignOwner.revision.revision}` : ''
            }, not of ${revision.part.partNumber}`}
            description={`The change applies everywhere ${foreignOwner.part.partNumber} is used.`}
          />
        )}
        <Form form={form} layout="vertical">
          <Form.Item
            name="childPartId"
            label="Component part"
            rules={[{ required: true, message: 'Select a part' }]}
          >
            <Select
              showSearch
              disabled={editingRow !== null}
              placeholder="Search by part number or name"
              filterOption={false}
              onSearch={handlePartSearch}
              onSelect={(value: number) => handlePartSelect(value)}
              loading={partLoading}
              options={selectableParts.map((p) => ({
                value: p.id,
                label: `${p.partNumber} — ${p.name}`,
              }))}
              notFoundContent={partLoading ? 'Searching…' : 'No parts found'}
              /*
                The way out of the dead end this field used to be.
                "No parts found" was the whole answer when the component did not exist yet,
                and the only route onward was to abandon the line, go to the parts list,
                create the part, come back and start again. The button is in the dropdown
                because that is where the reader is when they find out.
              */
              // `popupRender`, not `dropdownRender`: the latter is deprecated in this antd and
              // warns on every render. The older spelling is still used elsewhere in the app.
              popupRender={
                editingRow
                  ? undefined
                  : (menu) => (
                      <>
                        {menu}
                        <Divider style={{ margin: '8px 0' }} />
                        <div style={{ padding: '0 8px 8px' }}>
                          <Button
                            block
                            size="small"
                            icon={<PlusOutlined />}
                            onClick={() => {
                              setNewPartError(null);
                              newPartForm.resetFields();
                              setNewPartOpen(true);
                            }}
                          >
                            New part
                          </Button>
                        </div>
                      </>
                    )
              }
            />
          </Form.Item>
          <Space size={16} style={{ display: 'flex' }} align="start">
            <Form.Item
              name="quantity"
              label="Quantity"
              rules={[{ required: true, message: 'Quantity is required' }]}
              style={{ flex: 1 }}
            >
              <InputNumber min={0.001} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item
              name="uom"
              label="UoM"
              style={{ flex: 1 }}
              dependencies={['childPartId']}
              /*
                warningOnly, so validateFields() still RESOLVES and the line saves. A blocking
                rule here would be wrong: calling a part out in a different unit from the one it
                is stocked in is a real thing engineers do on purpose.
              */
              rules={[
                {
                  warningOnly: true,
                  validator: (_, value) => {
                    const partId = form.getFieldValue('childPartId') as number | undefined;
                    const part = partOptions.find((candidate) => candidate.id === partId);
                    const warning = uomWarning(value as string | undefined, part?.uom);
                    return warning ? Promise.reject(new Error(warning)) : Promise.resolve();
                  },
                },
              ]}
            >
              <Input placeholder="ea" />
            </Form.Item>
            <Form.Item name="findNumber" label="Find #" style={{ flex: 1 }}>
              <InputNumber
                min={1}
                max={2147483647}
                precision={0}
                placeholder="auto"
                style={{ width: '100%' }}
              />
            </Form.Item>
          </Space>
          <Form.Item name="effective" label="Effective">
            <DatePicker.RangePicker allowEmpty={[true, true]} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item
            name="refDesignators"
            label="Reference designators"
            dependencies={['quantity']}
            rules={[
              {
                warningOnly: true,
                validator: (_, value) => {
                  const warning = refDesignatorWarning(
                    value as string | undefined,
                    form.getFieldValue('quantity') as number | undefined
                  );
                  return warning ? Promise.reject(new Error(warning)) : Promise.resolve();
                },
              },
            ]}
          >
            <Input placeholder="e.g. R1, R2, C4 — or R1-R4" />
          </Form.Item>
          <Form.Item name="notes" label="Notes">
            <Input.TextArea rows={2} />
          </Form.Item>
          {/*
            `valuePropName="checked"` because a Switch reports its state there, not in `value`.
            The default is ON, so adding a component behaves exactly as it did before this field
            existed — switching it off is always a deliberate act.
          */}
          <Form.Item
            name="fitted"
            label="Fitted"
            valuePropName="checked"
            initialValue
            tooltip="Switch off for a position that exists but is deliberately left empty — a footprint stuffed only on another variant, or a jumper removed after test. The line stays on the bill of materials with its designators; cost, purchasing, material requirements, the substance roll-up and the STEP export all leave it out."
          >
            <Switch checkedChildren="Fitted" unCheckedChildren="Not fitted" />
          </Form.Item>
          {/*
            Hidden for a line on another assembly, because the server would refuse it: option
            values may only come from an option group of the line's OWN parent part (409
            "Option values must belong to an option group of this part"). Offering this part's
            option values on a sub-assembly's line would be a field that can only fail.
          */}
          {optionGroups.length > 0 && !foreignAssembly && (
            <Form.Item
              label="Options"
              help={
                editingRow
                  ? 'Selecting values replaces this line’s option conditions; leave untouched to keep them as they are.'
                  : 'Leave empty to always include this line; pick option values to include it only for those variants.'
              }
            >
              <Select<number[]>
                mode="multiple"
                allowClear
                showSearch
                optionFilterProp="label"
                placeholder="Always included"
                value={lineOptionIds}
                onChange={(ids) => {
                  setLineOptionIds(ids ?? []);
                  setOptionsDirty(true);
                }}
                options={optionGroups.map((group) => ({
                  label: group.name,
                  options: group.values.map((value) => ({
                    value: value.id,
                    label: `${value.code} — ${value.name}`,
                  })),
                }))}
              />
            </Form.Item>
          )}
        </Form>
        {editingRow && (
          <>
            <Divider orientation="left" plain>
              Alternates
            </Divider>
            <List
              size="small"
              dataSource={alternates}
              locale={{ emptyText: 'No alternate parts' }}
              renderItem={(alt) => (
                <List.Item
                  actions={[
                    <Button
                      key="remove"
                      type="link"
                      size="small"
                      danger
                      icon={<DeleteOutlined />}
                      onClick={() => void removeAlternate(alt.id)}
                    >
                      Remove
                    </Button>,
                  ]}
                >
                  <Space size={8}>
                    <Typography.Text>{alt.part.partNumber}</Typography.Text>
                    <Typography.Text type="secondary">{alt.part.name}</Typography.Text>
                    {alt.note && <Typography.Text type="secondary">— {alt.note}</Typography.Text>}
                  </Space>
                </List.Item>
              )}
            />
            <Space.Compact style={{ width: '100%', marginTop: 8 }}>
              <Select<number>
                showSearch
                style={{ width: '45%' }}
                placeholder="Search part to add as alternate"
                filterOption={false}
                value={altPartId}
                onSearch={handleAltSearch}
                onChange={(value) => setAltPartId(value)}
                loading={altLoading}
                options={altOptions
                  .filter(
                    (p) =>
                      p.id !== editingRow.node.part.id &&
                      !alternates.some((a) => a.part.id === p.id)
                  )
                  .map((p) => ({ value: p.id, label: `${p.partNumber} — ${p.name}` }))}
                notFoundContent={altLoading ? 'Searching…' : 'No parts found'}
              />
              <Input
                style={{ width: '35%' }}
                placeholder="Note (optional)"
                value={altNote}
                onChange={(e) => setAltNote(e.target.value)}
              />
              <Button
                style={{ width: '20%' }}
                icon={<PlusOutlined />}
                loading={altAdding}
                disabled={altPartId === undefined}
                onClick={() => void addAlternate()}
              >
                Add
              </Button>
            </Space.Compact>
          </>
        )}
      </Modal>

      {/*
        Creating the component part without abandoning the line.
        Deliberately NOT atomic with the line, and deliberately honest about it: the part is
        created by its own request and exists from that moment, whether or not the line that
        prompted it goes on to save. Saying "Part P-10042 created" rather than folding it into
        the line's own success message is what makes that visible — the alternative would be a
        failed line add that silently leaves a part nobody knows about in the part master.
      */}
      <Modal
        title="New part"
        open={newPartOpen}
        onOk={() => void createComponentPart()}
        okText="Create and use"
        confirmLoading={creatingPart}
        onCancel={() => setNewPartOpen(false)}
        width={460}
        destroyOnHidden
      >
        {newPartError && (
          <Alert type="error" showIcon message={newPartError} style={{ marginBottom: 16 }} />
        )}
        <Form form={newPartForm} layout="vertical" initialValues={{ uom: 'ea' }}>
          <Form.Item
            name="name"
            label="Name"
            rules={[{ required: true, message: 'Name is required' }]}
          >
            <Input placeholder="e.g. M3×8 socket screw" autoFocus />
          </Form.Item>
          <Form.Item
            name="category"
            label="Category"
            rules={[{ required: true, message: 'Category is required' }]}
          >
            <Select placeholder="Select a category" options={CATEGORY_OPTIONS} />
          </Form.Item>
          <Space size={16} style={{ display: 'flex' }} align="start">
            <Form.Item
              name="partNumber"
              label="Part number"
              style={{ flex: 1 }}
              help="Leave blank to let TurboPLM allocate the next one"
            >
              <Input placeholder="auto" />
            </Form.Item>
            <Form.Item name="uom" label="Stock UoM" style={{ flex: 1 }}>
              <Input placeholder="ea" />
            </Form.Item>
          </Space>
          <Typography.Text type="secondary">
            The part is created at revision A, In Work. The line will show it as unreleased, and
            this assembly cannot be released until the new part has a released revision.
          </Typography.Text>
        </Form>
      </Modal>

      <BomImportModal
        revisionId={revision.id}
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        /*
         * `load()` as well as `onChanged()`, the same as the CAD import beside it.
         *
         * `onChanged` refetches the REVISION, and this tab's `load` is a useCallback keyed on
         * `revision.id`, which an import does not change. The parent's refetch therefore never
         * recreates it, the effect that calls it never re-runs, and the table went on showing
         * the BOM from before the import until the page was left and come back to.
         */
        onImported={() => {
          void load();
          onChanged();
        }}
      />

      <CadImportModal
        revision={revision}
        open={cadOpen}
        onClose={() => setCadOpen(false)}
        onApplied={() => {
          void load();
          onChanged();
        }}
      />
    </div>
  );
}
