/**
 * The parts of the stage screens that are decisions rather than markup, kept free of React so
 * they can be tested.
 */
import type {
  PartCategory,
  PartStageCheckKind,
  PartStageView,
  PartTrack,
  Role,
  StageCheckDef,
  WorkflowRule,
} from '../../api/types';
import type { PartTrackInput } from '../../api/client';

export const CHECK_LABEL: Record<PartStageCheckKind, string> = {
  HAS_RELEASED_REVISION: 'A revision is released',
  BOM_CHILDREN_RELEASED: 'Every BOM child is released',
  REQUIRED_ATTRIBUTES: 'Required attributes are filled in',
  DOCUMENT_PRESENT: 'A document is attached',
  COMPLIANCE_DECLARED: 'Compliance is declared',
  NO_OPEN_NCR: 'No open NCRs',
};

export interface ApprovalDraft {
  key: number;
  name: string;
  rule: WorkflowRule;
  role: Role | null;
  userIds: number[];
}

export interface CheckDraft extends StageCheckDef {
  key: number;
}

export interface StageDraft {
  key: number;
  id?: number;
  partCount: number;
  name: string;
  releasesAllowed: boolean;
  fromAnyStage: boolean;
  checks: CheckDraft[];
  approvals: ApprovalDraft[];
}

export interface TrackDraft {
  name: string;
  description: string;
  active: boolean;
  categories: PartCategory[];
  stages: StageDraft[];
}

type NextKey = () => number;

export const emptyStage = (key: NextKey, name = ''): StageDraft => ({
  key: key(),
  partCount: 0,
  name,
  releasesAllowed: true,
  fromAnyStage: false,
  checks: [],
  approvals: [],
});

export const emptyApproval = (key: NextKey): ApprovalDraft => ({
  key: key(),
  name: '',
  rule: 'ANY',
  role: null,
  userIds: [],
});

const check = (key: NextKey, kind: PartStageCheckKind): CheckDraft => ({
  key: key(),
  kind,
  blocking: true,
  documentCategory: null,
  regulation: null,
});

/** A usable starting point. Categories another track already claims are left out. */
export function standardTrack(key: NextKey, existing: PartTrack[]): TrackDraft {
  const claimed = new Set(existing.flatMap((track) => track.categories));
  const wanted: PartCategory[] = ['ASSEMBLY', 'MECHANICAL', 'ELECTRICAL', 'SOFTWARE'];
  const admin = (name: string): ApprovalDraft => ({ ...emptyApproval(key), name, role: 'ADMIN' });
  return {
    name: 'Standard',
    description: '',
    active: true,
    categories: wanted.filter((category) => !claimed.has(category)),
    stages: [
      emptyStage(key, 'In development'),
      { ...emptyStage(key, 'Prototype'), checks: [check(key, 'REQUIRED_ATTRIBUTES')] },
      {
        ...emptyStage(key, 'Pilot build'),
        checks: [check(key, 'HAS_RELEASED_REVISION')],
        approvals: [admin('Pilot approval')],
      },
      {
        ...emptyStage(key, 'In production'),
        checks: [check(key, 'NO_OPEN_NCR')],
        approvals: [admin('Production approval')],
      },
      {
        ...emptyStage(key, 'Retired'),
        releasesAllowed: false,
        fromAnyStage: true,
        approvals: [admin('Retirement approval')],
      },
    ],
  };
}

export const draftOf = (track: PartTrack, key: NextKey): TrackDraft => ({
  name: track.name,
  description: track.description ?? '',
  active: track.active,
  categories: track.categories,
  stages: track.stages.map((stage) => ({
    key: key(),
    id: stage.id,
    partCount: stage.partCount,
    name: stage.name,
    releasesAllowed: stage.releasesAllowed,
    fromAnyStage: stage.fromAnyStage,
    checks: stage.checks.map((c) => ({ ...c, key: key() })),
    approvals: stage.approvals.map((a) => ({
      key: key(),
      name: a.name,
      rule: a.rule,
      role: a.role,
      userIds: a.users.map((user) => user.id),
    })),
  })),
});

/** The first thing wrong with a draft, or null. The server checks again and more. */
export function draftProblem(draft: TrackDraft): string | null {
  if (!draft.name.trim()) return 'Give the track a name';
  if (draft.stages.length < 2) return 'A track needs at least two stages';
  for (const [index, stage] of draft.stages.entries()) {
    const label = stage.name.trim() || `Stage ${index + 1}`;
    if (!stage.name.trim()) return `Stage ${index + 1} needs a name`;
    // The editor hides the first stage's checks and approvals, and `inputOf` drops them.
    if (index === 0) continue;
    for (const item of stage.checks) {
      if (item.kind === 'DOCUMENT_PRESENT' && !item.documentCategory) {
        return `${label}: choose which kind of document`;
      }
      if (item.kind === 'COMPLIANCE_DECLARED' && !item.regulation) {
        return `${label}: choose a regulation`;
      }
    }
    for (const step of stage.approvals) {
      if (!step.name.trim()) return `${label}: an approval needs a name`;
      if (!step.role && step.userIds.length === 0) {
        return `${label}: "${step.name.trim()}" needs a role or at least one person`;
      }
    }
  }
  return null;
}

/**
 * The request for a draft. The first stage is where parts start, so nothing guards it: whatever
 * it still carries from before it was moved to the top is dropped here, as the editor shows.
 */
export const inputOf = (draft: TrackDraft): PartTrackInput => ({
  name: draft.name.trim(),
  description: draft.description.trim() || null,
  active: draft.active,
  categories: draft.categories,
  stages: draft.stages.map((stage, index) => ({
    id: stage.id,
    name: stage.name.trim(),
    releasesAllowed: stage.releasesAllowed,
    fromAnyStage: index > 0 && stage.fromAnyStage,
    checks:
      index === 0
        ? []
        : stage.checks.map(({ kind, blocking, documentCategory, regulation }) => ({
            kind,
            blocking,
            documentCategory: kind === 'DOCUMENT_PRESENT' ? documentCategory : null,
            regulation: kind === 'COMPLIANCE_DECLARED' ? regulation : null,
          })),
    approvals:
      index === 0
        ? []
        : stage.approvals.map(({ name, rule, role, userIds }) => ({
            name: name.trim(),
            rule,
            role,
            userIds,
          })),
  })),
});

/** What the part's stage row says beside the stage name. */
export type StageStatus =
  | { kind: 'hidden' }
  | { kind: 'startable' }
  /** On no track and nothing to start, but there is a history to read or a stage to set. */
  | { kind: 'off' }
  | { kind: 'decide'; toStage: string }
  | { kind: 'waiting'; toStage: string; names: string[] }
  | { kind: 'approved'; toStage: string; ready: boolean }
  | { kind: 'ready'; toStage: string; needsApproval: boolean }
  | { kind: 'blocked'; toStage: string; failing: number }
  | { kind: 'last' };

export function stageStatus(view: PartStageView): StageStatus {
  if (!view.current) {
    if (view.startable.length > 0) return { kind: 'startable' };
    return { kind: view.canAdminister || view.history.length > 0 ? 'off' : 'hidden' };
  }
  if (view.pending) {
    const { toStage, myTaskId, approved, waitingFor } = view.pending;
    if (approved) return { kind: 'approved', toStage, ready: view.next?.ready ?? false };
    if (myTaskId !== null) return { kind: 'decide', toStage };
    return { kind: 'waiting', toStage, names: waitingFor.map((user) => user.name) };
  }
  if (!view.next) return { kind: 'last' };
  const toStage = view.next.stage.name;
  if (view.next.ready) {
    return { kind: 'ready', toStage, needsApproval: view.next.approvals.length > 0 };
  }
  return {
    kind: 'blocked',
    toStage,
    failing: view.next.checks.filter((c) => !c.ok && c.blocking).length,
  };
}
