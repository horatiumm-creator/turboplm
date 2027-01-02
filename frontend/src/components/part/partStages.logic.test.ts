import { describe, expect, it } from 'vitest';
import type { PartStageView, PartTrack } from '../../api/types';
import { draftOf, draftProblem, emptyStage, inputOf, stageStatus, standardTrack } from './partStages.logic';

const keys = () => {
  let n = 0;
  return () => (n += 1);
};

const view = (over: Partial<PartStageView> = {}): PartStageView => ({
  track: { id: 1, name: 'Standard' },
  stages: [],
  current: { id: 1, name: 'Design', enteredAt: '2027-01-01T00:00:00.000Z', releasesAllowed: true },
  unmet: [],
  next: { stage: { id: 2, name: 'Pilot' }, checks: [], approvals: [], ready: true },
  shortcuts: [],
  pending: null,
  history: [],
  startable: [],
  canMove: true,
  canAdminister: false,
  ...over,
});

describe('the standard track', () => {
  it('can be saved as it stands', () => {
    const draft = standardTrack(keys(), []);
    expect(draftProblem(draft)).toBeNull();
    expect(inputOf(draft).stages.map((s) => s.name)).toEqual([
      'In development', 'Prototype', 'Pilot build', 'In production', 'Retired',
    ]);
  });

  it('leaves out categories another track has', () => {
    const other = { categories: ['MECHANICAL'] } as PartTrack;
    expect(standardTrack(keys(), [other]).categories).toEqual(['ASSEMBLY', 'ELECTRICAL', 'SOFTWARE']);
  });
});

describe('a draft', () => {
  it('sends nothing guarding the first stage, even after a reorder', () => {
    const draft = standardTrack(keys(), []);
    draft.stages.reverse();
    const [first] = inputOf(draft).stages;
    expect(first).toMatchObject({ name: 'Retired', fromAnyStage: false, checks: [], approvals: [] });
    // A property of the stage itself rather than of entering it, so it survives.
    expect(first.releasesAllowed).toBe(false);
  });

  it('keeps stage ids, which is what stops a rename from moving parts', () => {
    const track = {
      id: 1, name: 'T', description: null, active: true, categories: [], unplacedCount: 0,
      stages: [5, 6].map((id) => ({
        id, name: `S${id}`, releasesAllowed: true, fromAnyStage: false, partCount: 0, checks: [], approvals: [],
      })),
    } as PartTrack;
    expect(inputOf(draftOf(track, keys())).stages.map((s) => s.id)).toEqual([5, 6]);
  });

  it('names what is missing', () => {
    const key = keys();
    const draft = { name: 'T', description: '', active: true, categories: [], stages: [emptyStage(key, 'A'), emptyStage(key)] };
    expect(draftProblem(draft)).toBe('Stage 2 needs a name');
  });

  it('does not complain about fields a stage moved to the top no longer shows', () => {
    const key = keys();
    const top = emptyStage(key, 'A');
    top.approvals.push({ key: key(), name: '', rule: 'ANY', role: null, userIds: [] });
    const draft = { name: 'T', description: '', active: true, categories: [], stages: [emptyStage(key, 'B'), top] };
    expect(draftProblem(draft)).toBe('A: an approval needs a name');
    draft.stages.reverse();
    expect(draftProblem(draft)).toBeNull();
  });
});

describe('what the row on a part says', () => {
  const pending = {
    toStage: 'Pilot', requestedBy: { id: 1, name: 'Eve' }, requestedAt: '', reason: null,
    approved: false, waitingFor: [{ id: 2, name: 'Ada' }], myTaskId: null, canWithdraw: false, steps: [],
  };
  it('shows nothing at all when the organisation has no tracks', () => {
    expect(stageStatus(view({ current: null, track: null, next: null }))).toEqual({ kind: 'hidden' });
  });
  it('still shows a part on no track to an administrator, or when it has a history', () => {
    const off = { current: null, track: null, next: null };
    expect(stageStatus(view({ ...off, canAdminister: true }))).toEqual({ kind: 'off' });
    const history = [{ id: 1 }] as PartStageView['history'];
    expect(stageStatus(view({ ...off, history }))).toEqual({ kind: 'off' });
  });
  it('counts only the checks that stop the move', () => {
    const c = { kind: 'NO_OPEN_NCR' as const, documentCategory: null, regulation: null, detail: 'x' };
    const next = {
      stage: { id: 2, name: 'Pilot' }, approvals: [], ready: false,
      checks: [{ ...c, ok: false, blocking: true }, { ...c, ok: false, blocking: false }, { ...c, ok: true, blocking: true }],
    };
    expect(stageStatus(view({ next }))).toEqual({ kind: 'blocked', toStage: 'Pilot', failing: 1 });
  });
  it('asks the reader only when it is the reader who is waited for', () => {
    expect(stageStatus(view({ pending }))).toEqual({ kind: 'waiting', toStage: 'Pilot', names: ['Ada'] });
    expect(stageStatus(view({ pending: { ...pending, myTaskId: 9 } })).kind).toBe('decide');
    expect(stageStatus(view({ pending: { ...pending, approved: true, waitingFor: [] } }))).toEqual({
      kind: 'approved', toStage: 'Pilot', ready: true,
    });
  });
  it('knows the end of the track', () => {
    expect(stageStatus(view({ next: null })).kind).toBe('last');
  });
});
