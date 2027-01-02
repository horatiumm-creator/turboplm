import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Empty, Modal, Space, Spin, Tag, Tooltip, Typography } from 'antd';
import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  InfoCircleOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import { Link } from 'react-router-dom';
import * as api from '../../api/client';
import { ApiError } from '../../api/client';
import type { Advisory, Blocker, MaybePartRef, ReleaseReadiness } from '../../api/types';

const { Text, Paragraph, Title } = Typography;

/**
 * Everything stopping this release, in one place.
 *
 * WHAT THIS SCREEN IS FOR. The release runs a chain of gates and each one throws as soon as it
 * fails, so the only way to learn what is wrong is to try, read one refusal, fix it, try
 * again. On an assembly with forty children that is a morning. This shows them all at once.
 *
 * THE ONE THING IT MUST NOT DO is say "ready" to somebody who is then refused. The server
 * computes `ready` from the same sources as the gates (rule RR1) and this component does not
 * second-guess it: it never derives readiness from the lists, never hides a blocker it does
 * not have a nice name for, and never promotes an advisory into one.
 *
 * BLOCKERS AND ADVISORIES ARE DRAWN DIFFERENTLY ON PURPOSE. An advisory — an end-of-life
 * component, an undeclared substance — does not stop the release, and dressing it up as
 * though it did would teach people that the red ones are negotiable too. That is the one
 * impression this screen cannot afford to give.
 */

const BLOCKER_TITLE: Record<Blocker['kind'], string> = {
  NO_WRITE_ACCESS: 'You cannot release this',
  WRONG_LIFECYCLE: 'Wrong state',
  STAGE_FORBIDS_RELEASE: 'The stage does not allow releases',
  MANAGED_BY_ECN: 'Managed by a change order',
  SIGNATURES_OUTSTANDING: 'Signatures outstanding',
  UNRELEASED_CHILDREN: 'Child parts are not released',
};

const ADVISORY_TITLE: Record<Advisory['kind'], string> = {
  COMPONENT_OBSOLESCENCE: 'Components the manufacturer has stopped standing behind',
  COMPLIANCE_NON_COMPLIANT: 'Declared non-compliant',
  COMPLIANCE_NOT_DECLARED: 'No compliance declaration',
  OPEN_WAIVERS: 'Approved waivers on this part',
};

/**
 * A part reference, or the fact that there is one and this caller may not read it.
 *
 * Rule X4b: the row stays, the identity goes, and a redacted ref is NEVER a link —
 * `id` is null, so there is nothing to link to, and offering one would be a control that
 * cannot work. Narrowed on `'redacted' in ref` rather than on a truthy id.
 */
function partTag(ref: MaybePartRef, index: number) {
  if ('redacted' in ref) {
    return (
      <Tooltip
        key={`redacted-${index}`}
        title="You do not have access to this part. It still blocks the release — somebody who can see it has to deal with it."
      >
        <Tag>Restricted</Tag>
      </Tooltip>
    );
  }
  return (
    <Link key={ref.id} to={`/parts/${ref.id}`}>
      <Tag color="blue">{ref.partNumber}</Tag>
    </Link>
  );
}

export interface ReleaseReadinessModalProps {
  revisionId: number;
  open: boolean;
  onClose: () => void;
}

export default function ReleaseReadinessModal({
  revisionId,
  open,
  onClose,
}: ReleaseReadinessModalProps) {
  const [data, setData] = useState<ReleaseReadiness | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.getReleaseReadiness(revisionId));
    } catch (err) {
      // Deliberately not falling back to a cheerful empty state: "could not check" and
      // "nothing is wrong" are the two answers that must never look alike here.
      setError(err instanceof ApiError ? err.message : 'Could not check release readiness');
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [revisionId]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title="Release readiness"
      width={760}
      footer={[
        <Button key="refresh" icon={<ReloadOutlined />} onClick={() => void load()}>
          Re-check
        </Button>,
        <Button key="close" type="primary" onClick={onClose}>
          Close
        </Button>,
      ]}
    >
      {loading && (
        <div style={{ textAlign: 'center', padding: 32 }}>
          <Spin />
        </div>
      )}

      {!loading && error && <Alert type="error" showIcon message={error} />}

      {!loading && !error && data && (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Alert
            type={data.ready ? 'success' : 'error'}
            showIcon
            icon={data.ready ? <CheckCircleOutlined /> : <CloseCircleOutlined />}
            message={
              data.ready
                ? `Revision ${data.revision.revision} is ready to release`
                : `Revision ${data.revision.revision} cannot be released yet — ${
                    data.blockers.length
                  } thing${data.blockers.length === 1 ? '' : 's'} in the way`
            }
            description={
              data.ready
                ? 'Every gate the release checks is clear. Any advisories below do not stop it.'
                : 'Each of these will refuse the release. They are listed together so you can clear them in one pass rather than discovering them one at a time.'
            }
          />

          {data.blockers.length > 0 && (
            <div>
              <Title level={5} style={{ marginTop: 0 }}>
                Blocking
              </Title>
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                {data.blockers.map((blocker) => (
                  <Alert
                    key={blocker.kind}
                    type="error"
                    showIcon
                    message={BLOCKER_TITLE[blocker.kind]}
                    description={
                      <Space direction="vertical" size={4} style={{ width: '100%' }}>
                        {/* The gate's own sentence, verbatim — so this and the refusal cannot
                            describe one condition two different ways. */}
                        <Text>{blocker.summary}</Text>
                        <Text type="secondary">{blocker.remedy}</Text>
                        {blocker.meanings && blocker.meanings.length > 0 && (
                          <Space size={4} wrap>
                            {blocker.meanings.map((meaning) => (
                              <Tag key={meaning} color="orange">
                                {meaning}
                              </Tag>
                            ))}
                          </Space>
                        )}
                        {blocker.parts && blocker.parts.length > 0 && (
                          <Space size={4} wrap>
                            {blocker.parts.map(partTag)}
                          </Space>
                        )}
                      </Space>
                    }
                  />
                ))}
              </Space>
            </div>
          )}

          {data.advisories.length > 0 && (
            <div>
              <Title level={5} style={{ marginBottom: 4 }}>
                Worth knowing
              </Title>
              {/* Said before the list, not after it: the reader has just looked at a column of
                  red boxes and needs to know these are a different kind of thing. */}
              <Paragraph type="secondary" style={{ marginBottom: 8 }}>
                None of these stop the release. They are here because somebody about to release
                a revision is the right person to see them.
              </Paragraph>
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                {data.advisories.map((advisory) => (
                  <Alert
                    key={advisory.kind}
                    type="warning"
                    showIcon
                    icon={<InfoCircleOutlined />}
                    message={ADVISORY_TITLE[advisory.kind]}
                    description={
                      <Space direction="vertical" size={4} style={{ width: '100%' }}>
                        <Text>{advisory.summary}</Text>
                        {advisory.parts && advisory.parts.length > 0 && (
                          <Space size={4} wrap>
                            {advisory.parts.map(partTag)}
                          </Space>
                        )}
                        {advisory.seeAlso && (
                          <Link to={advisory.seeAlso} onClick={onClose}>
                            Open the full report
                          </Link>
                        )}
                      </Space>
                    }
                  />
                ))}
              </Space>
            </div>
          )}

          {data.ready && data.advisories.length === 0 && (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="Nothing blocking and nothing to flag."
            />
          )}

          {/* Always rendered. These carry the restricted counts and the scope of the
              advisory signals — the difference between an answer and a complete one. */}
          {data.notes.length > 0 && (
            <Alert
              type="info"
              showIcon
              message="About this check"
              description={
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {data.notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              }
            />
          )}
        </Space>
      )}
    </Modal>
  );
}
