import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Divider,
  Drawer,
  Input,
  List,
  Modal,
  Select,
  Space,
  Steps,
  Table,
  Tag,
  Typography,
} from 'antd';
import {
  CheckCircleTwoTone,
  CloseCircleTwoTone,
  ExclamationCircleTwoTone,
} from '@ant-design/icons';
import * as api from '../../api/client';
import { ApiError } from '../../api/client';
import type {
  PartStageMoveEntry,
  PartStageView,
  PartTrack,
  StageApprovalDef,
  StageCheck,
} from '../../api/types';
import { DOC_CATEGORY_META, formatDate, REGULATION_LABEL, WORKFLOW_RULE_META } from '../meta';
import { CHECK_LABEL, stageStatus } from './partStages.logic';

/**
 * Where a part is on its track: one line in the part's header card, and a drawer for the rest.
 *
 * One line because it is a fact about the part, like its unit of measure, and not a subject of
 * its own. It renders nothing in an organisation that has not set up stages.
 */

export const checkText = (check: {
  kind: StageCheck['kind'];
  documentCategory: StageCheck['documentCategory'];
  regulation: StageCheck['regulation'];
}) => {
  if (check.documentCategory) {
    return `${CHECK_LABEL[check.kind]}: ${DOC_CATEGORY_META[check.documentCategory].label}`;
  }
  if (check.regulation) return `${CHECK_LABEL[check.kind]}: ${REGULATION_LABEL[check.regulation]}`;
  return CHECK_LABEL[check.kind];
};

function CheckList({ checks }: { checks: StageCheck[] }) {
  return (
    <List
      size="small"
      dataSource={checks}
      renderItem={(check) => (
        <List.Item style={{ paddingInline: 0 }}>
          <Space align="start">
            {check.ok ? (
              <CheckCircleTwoTone twoToneColor="#52c41a" aria-label="Met" />
            ) : check.blocking ? (
              <CloseCircleTwoTone twoToneColor="#ff4d4f" aria-label="Not met" />
            ) : (
              <ExclamationCircleTwoTone twoToneColor="#faad14" aria-label="Not met, warning only" />
            )}
            <div>
              {checkText(check)}
              {check.detail && (
                <Typography.Text type="secondary" style={{ display: 'block', fontSize: 12 }}>
                  {check.detail}
                  {check.blocking ? '' : ' (warning only)'}
                </Typography.Text>
              )}
            </div>
          </Space>
        </List.Item>
      )}
    />
  );
}

const approverText = (step: StageApprovalDef) =>
  `${step.name}: ${WORKFLOW_RULE_META[step.rule].label.toLowerCase()} — ` +
  [...(step.role ? [step.role.toLowerCase()] : []), ...step.users.map((u) => u.name)].join(', ');

const MOVE_TEXT = (move: PartStageMoveEntry) => {
  switch (move.kind) {
    case 'START':
      return `Started at ${move.to}`;
    case 'ADVANCE':
      return `${move.from} → ${move.to}`;
    case 'RETURN':
      return `Back from ${move.from} to ${move.to}`;
    case 'SET':
      return `Set to ${move.to}`;
    case 'REMOVE':
      return `Taken off ${move.track}`;
  }
};

type Dialog =
  | { kind: 'advance'; stageId?: number; stageName: string; approval: boolean }
  | { kind: 'return' }
  | { kind: 'decide'; decision: 'approve' | 'reject'; taskId: number; stageName: string }
  | { kind: 'start' }
  | { kind: 'admin' };

const okText = (dialog: Dialog) => {
  switch (dialog.kind) {
    case 'decide':
      return dialog.decision === 'approve' ? 'Approve' : 'Reject';
    case 'advance':
      return dialog.approval ? 'Ask for approval' : 'Move';
    case 'start':
      return 'Start';
    case 'return':
      return 'Move back';
    case 'admin':
      return 'Set stage';
  }
};

/** Needs a reason before OK means anything. */
const REASON_REQUIRED: Dialog['kind'][] = ['return', 'admin'];

export default function StageRow({
  partId,
  refreshKey,
  onChanged,
}: {
  partId: number;
  /** The fetched part: a new object after every refetch, since the checks read all of it. */
  refreshKey: unknown;
  onChanged: () => void;
}) {
  const { message, modal } = AntdApp.useApp();
  const [view, setView] = useState<PartStageView | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [text, setText] = useState('');
  const [choice, setChoice] = useState<number | undefined>(undefined);
  const [tracks, setTracks] = useState<PartTrack[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setFailed(false);
    api.getPartStage(partId).then(
      (next) => live && setView(next),
      () => live && setFailed(true)
    );
    return () => {
      live = false;
    };
  }, [partId, refreshKey]);

  const show = useCallback((next: Dialog) => {
    setText('');
    setError(null);
    setChoice(undefined);
    setDialog(next);
  }, []);

  // Not silent: an absent row means "no stages here", which is not what a failed request means.
  if (failed) {
    return <Typography.Text type="secondary">The part’s stage could not be loaded.</Typography.Text>;
  }
  if (!view || (view.track !== null && view.current === null)) return null;
  const status = stageStatus(view);
  if (status.kind === 'hidden') return null;

  const run = async (
    action: () => Promise<PartStageView>,
    done?: string | ((next: PartStageView) => string)
  ) => {
    setSaving(true);
    setError(null);
    try {
      const next = await action();
      setView(next);
      setDialog(null);
      if (done) message.success(typeof done === 'string' ? done : done(next));
      onChanged();
    } catch (err) {
      const reason = err instanceof ApiError ? err.message : 'Something went wrong';
      if (dialog) setError(reason);
      else message.error(reason);
    } finally {
      setSaving(false);
    }
  };

  const openAdmin = async () => {
    try {
      setTracks(await api.listPartTracks());
      show({ kind: 'admin' });
    } catch (err) {
      message.error(err instanceof ApiError ? err.message : 'Something went wrong');
    }
  };

  const submit = () => {
    const note = text.trim() || undefined;
    if (!dialog) return;
    switch (dialog.kind) {
      case 'advance':
        return run(
          () => api.advancePartStage(partId, dialog.stageId, note),
          // From the answer, not from what was expected: a shortcut may need approval too.
          (next) => (next.pending ? 'Sent for approval' : `Moved to ${dialog.stageName}`)
        );
      case 'decide':
        return run(
          () => api.decidePartStage(dialog.taskId, dialog.decision, note),
          dialog.decision === 'approve' ? 'Approved' : 'Rejected'
        );
      case 'return':
        return choice && note
          ? run(() => api.returnPartStage(partId, choice, note))
          : setError('Choose a stage and give a reason');
      case 'start':
        return choice ? run(() => api.startPartStage(partId, choice)) : setError('Choose a track');
      case 'admin':
        return choice !== undefined && note
          ? run(() => api.setPartStage(partId, choice === 0 ? null : choice, note))
          : setError('Choose a stage and give a reason');
    }
  };

  const current = view.stages.findIndex((stage) => stage.id === view.current?.id);
  // Out of a stage that forbids releases, only an administrator may go back to one that allows them.
  const earlier = view.stages
    .slice(0, Math.max(current, 0))
    .filter(
      (stage) => view.canAdminister || view.current?.releasesAllowed || !stage.releasesAllowed
    );
  const pending = view.pending;
  // Going back withdraws a waiting request, so only somebody who may withdraw it can.
  const canReturn = earlier.length > 0 && (!pending || pending.canWithdraw);
  // Asked again on opening: the checks also read documents and compliance, which the tabs below
  // change without telling this row.
  const openDetails = () => {
    setOpen(true);
    api.getPartStage(partId).then(setView, () => undefined);
  };
  const details = (label: string) => (
    <Button type="link" size="small" style={{ paddingInline: 0 }} onClick={openDetails}>
      {label}
    </Button>
  );
  const decideButtons = pending?.myTaskId != null && (
    <Space size={8}>
      {(['approve', 'reject'] as const).map((decision) => (
        <Button
          key={decision}
          size="small"
          type={decision === 'approve' ? 'primary' : 'default'}
          onClick={() =>
            show({
              kind: 'decide',
              decision,
              taskId: pending.myTaskId!,
              stageName: pending.toStage,
            })
          }
        >
          {decision === 'approve' ? 'Approve' : 'Reject'}
        </Button>
      ))}
    </Space>
  );
  const moveButton = view.canMove && view.next && (!pending || pending.approved) && (
    <Button
      size="small"
      disabled={!view.next.ready}
      onClick={() =>
        show({
          kind: 'advance',
          stageId: view.next!.stage.id,
          stageName: view.next!.stage.name,
          approval: !pending && view.next!.approvals.length > 0,
        })
      }
    >
      Move to {view.next.stage.name}
    </Button>
  );

  // Completing an approved request keeps the comment it was made with.
  const finishing = dialog?.kind === 'advance' && pending?.approved === true;

  const DIALOG_TITLE: Record<Dialog['kind'], string> = {
    advance:
      dialog?.kind === 'advance'
        ? dialog.approval
          ? `Ask to move to ${dialog.stageName}`
          : `Move to ${dialog.stageName}`
        : '',
    decide:
      dialog?.kind === 'decide'
        ? `${dialog.decision === 'approve' ? 'Approve' : 'Reject'} the move to ${dialog.stageName}`
        : '',
    return: 'Move back',
    start: 'Put this part on a track',
    admin: 'Set the stage',
  };

  return (
    <>
      <Space size={12} wrap>
        <Typography.Text type="secondary">Stage</Typography.Text>
        {view.current ? (
          <Tag color="cyan" style={{ marginInlineEnd: 0 }}>
            {view.current.name}
          </Tag>
        ) : (
          <Typography.Text type="secondary">Not on a track</Typography.Text>
        )}
        {status.kind === 'startable' && (
          <Button
            size="small"
            onClick={() => {
              show({ kind: 'start' });
              setChoice((view.startable.find((t) => t.suggested) ?? view.startable[0]).id);
            }}
          >
            Start
          </Button>
        )}
        {status.kind === 'decide' && (
          <>
            <span>Waiting for your approval to move to {status.toStage}</span>
            {decideButtons}
          </>
        )}
        {status.kind === 'waiting' && (
          <span>
            Waiting for {status.names.join(', ')} to approve {status.toStage}
          </span>
        )}
        {status.kind === 'approved' && !status.ready && (
          <Typography.Text type="warning">
            Approved for {status.toStage}, but a check is not met
          </Typography.Text>
        )}
        {(status.kind === 'ready' || (status.kind === 'approved' && status.ready)) && moveButton}
        {status.kind === 'blocked' &&
          details(`${status.failing} to do before ${status.toStage}`)}
        {!view.current && view.canAdminister && (
          <Button size="small" onClick={() => void openAdmin()}>
            Set stage
          </Button>
        )}
        {(view.current || view.history.length > 0) && details('Details')}
      </Space>

      <Drawer
        title={view.track ? view.track.name : 'Stage'}
        open={open}
        onClose={() => setOpen(false)}
        width={560}
      >
        <Steps
          direction="vertical"
          size="small"
          current={current}
          items={view.stages.map((stage) => ({
            title: stage.name,
            description:
              stage.id === view.current?.id
                ? `Since ${formatDate(view.current.enteredAt)}`
                : undefined,
          }))}
        />

        {view.unmet.length > 0 && (
          <>
            <Divider orientation="left" plain>
              Not met for {view.current?.name}
            </Divider>
            <CheckList checks={view.unmet} />
          </>
        )}

        {pending && (
          <>
            <Divider orientation="left" plain>
              Waiting to move to {pending.toStage}
            </Divider>
            <Typography.Paragraph type="secondary">
              Asked by {pending.requestedBy.name}, {formatDate(pending.requestedAt)}
              {pending.reason ? ` — ${pending.reason}` : ''}
            </Typography.Paragraph>
            {pending.steps.map((step, index) => (
              <div key={index} style={{ marginBottom: 12 }}>
                <Typography.Text strong={step.current}>
                  {index + 1}. {step.name} ({WORKFLOW_RULE_META[step.rule].label.toLowerCase()})
                </Typography.Text>
                {step.decisions.map((d) => (
                  <div key={d.user.id} style={{ paddingInlineStart: 18 }}>
                    {d.user.name}{' '}
                    <Typography.Text type="secondary">
                      {d.decision === 'PENDING'
                        ? step.current
                          ? 'waiting'
                          : ''
                        : d.decision === 'SKIPPED'
                          ? 'not needed'
                          : `${d.decision.toLowerCase()} ${formatDate(d.decidedAt)}`}
                      {d.comment ? ` — ${d.comment}` : ''}
                    </Typography.Text>
                  </div>
                ))}
              </div>
            ))}
            <Space>
              {decideButtons}
              {pending.canWithdraw && (
                <Button
                  size="small"
                  loading={saving}
                  onClick={() => void run(() => api.withdrawPartStage(partId), 'Withdrawn')}
                >
                  Withdraw
                </Button>
              )}
            </Space>
          </>
        )}

        {view.next && (
          <>
            <Divider orientation="left" plain>
              Before {view.next.stage.name}
            </Divider>
            {view.next.checks.length === 0 && view.next.approvals.length === 0 && (
              <Typography.Text type="secondary">Nothing is required</Typography.Text>
            )}
            {view.next.checks.length > 0 && <CheckList checks={view.next.checks} />}
            {!pending &&
              view.next.approvals.map((step, index) => (
                <div key={index} style={{ paddingBlock: 4 }}>
                  {approverText(step)}
                </div>
              ))}
            <div style={{ marginTop: 12 }}>{moveButton}</div>
          </>
        )}

        {view.canMove && (view.shortcuts.length > 0 || canReturn) && (
          <Space wrap style={{ marginTop: 12 }}>
            {view.shortcuts.map((stage) => (
              <Button
                key={stage.id}
                size="small"
                onClick={() =>
                  show({ kind: 'advance', stageId: stage.id, stageName: stage.name, approval: false })
                }
              >
                Move to {stage.name}
              </Button>
            ))}
            {canReturn && (
              <Button size="small" onClick={() => show({ kind: 'return' })}>
                Move back
              </Button>
            )}
          </Space>
        )}
        {view.canAdminister && (
          <div style={{ marginTop: 12 }}>
            <Button size="small" onClick={() => void openAdmin()}>
              Set stage
            </Button>
          </div>
        )}

        {view.history.length > 0 && (
          <>
            <Divider orientation="left" plain>
              History
            </Divider>
            <Table<PartStageMoveEntry>
              size="small"
              rowKey="id"
              dataSource={view.history}
              pagination={view.history.length > 10 ? { pageSize: 10, size: 'small' } : false}
              columns={[
                {
                  title: 'Move',
                  key: 'move',
                  render: (_, move) => (
                    <>
                      {MOVE_TEXT(move)}{' '}
                      {move.status !== 'COMPLETED' && <Tag>{move.status.toLowerCase()}</Tag>}
                      {move.reason && (
                        <Typography.Text type="secondary" style={{ display: 'block', fontSize: 12 }}>
                          {move.reason}
                        </Typography.Text>
                      )}
                    </>
                  ),
                },
                {
                  title: 'By',
                  key: 'by',
                  width: 150,
                  render: (_, move) => (
                    <>
                      {move.by.name}
                      {move.decisions.map((d, index) => (
                        <Typography.Text
                          key={index}
                          type="secondary"
                          style={{ display: 'block', fontSize: 12 }}
                        >
                          {d.decision.toLowerCase()} by {d.user.name}
                          {d.comment ? ` — ${d.comment}` : ''}
                        </Typography.Text>
                      ))}
                    </>
                  ),
                },
                { title: 'When', key: 'at', width: 130, render: (_, move) => formatDate(move.at) },
              ]}
            />
          </>
        )}
      </Drawer>

      <Modal
        title={dialog ? DIALOG_TITLE[dialog.kind] : ''}
        open={dialog !== null}
        onCancel={() => setDialog(null)}
        onOk={() => {
          if (dialog?.kind === 'admin' && choice === 0) {
            modal.confirm({
              title: 'Take this part off its track?',
              content: 'Its history is kept.',
              onOk: () => submit(),
            });
          } else void submit();
        }}
        okText={dialog ? okText(dialog) : undefined}
        confirmLoading={saving}
        zIndex={1100}
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          {error && <Alert type="error" showIcon message={error} />}
          {(dialog?.kind === 'return' || dialog?.kind === 'admin') && pending && (
            <Alert
              type="warning"
              showIcon
              message={`The request to move to ${pending.toStage} will be withdrawn`}
            />
          )}
          {dialog?.kind === 'return' && (
            <Select
              style={{ width: '100%' }}
              placeholder="Stage"
              value={choice}
              onChange={setChoice}
              options={earlier.map((stage) => ({ value: stage.id, label: stage.name }))}
            />
          )}
          {dialog?.kind === 'start' && (
            <Select
              style={{ width: '100%' }}
              value={choice}
              onChange={setChoice}
              options={view.startable.map((track) => ({ value: track.id, label: track.name }))}
            />
          )}
          {dialog?.kind === 'admin' && (
            <Select
              style={{ width: '100%' }}
              placeholder="Stage"
              value={choice}
              onChange={setChoice}
              options={[
                ...tracks.map((track) => ({
                  label: track.name,
                  options: track.stages
                    .filter((stage) => stage.id !== view.current?.id)
                    .map((stage) => ({ value: stage.id, label: stage.name })),
                })),
                ...(view.current ? [{ value: 0, label: 'Take off the track' }] : []),
              ]}
            />
          )}
          {dialog && dialog.kind !== 'start' && !finishing && (
            <Input.TextArea
              rows={3}
              maxLength={1000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={REASON_REQUIRED.includes(dialog.kind) ? 'Reason' : 'Comment (optional)'}
            />
          )}
        </Space>
      </Modal>
    </>
  );
}
