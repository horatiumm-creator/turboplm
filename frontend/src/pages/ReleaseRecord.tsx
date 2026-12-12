import { useCallback, useEffect, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Alert, App as AntdApp, Button, Empty, Spin } from 'antd';
import { ArrowLeftOutlined, DownloadOutlined, PrinterOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import * as api from '../api/client';
import { ApiError } from '../api/client';
import type { AsReleasedLine, ReleaseRecord as ReleaseRecordDto } from '../api/types';
import {
  DOC_CATEGORY_META,
  formatBusinessDay,
  formatDate,
  MEANING_META,
  SIGNATURE_STATUS_META,
} from '../components/meta';

/*
 * The styles below are EcnReport's, repeated rather than shared: the two are the only printable
 * records this product issues, and a release record that printed in a different hand from the
 * change notice filed beside it would look like it came out of a different system. They are
 * duplicated because neither page exports them, and a printed sheet is the wrong place to
 * discover that a refactor of one quietly restyled the other.
 */
const pageStyle: CSSProperties = {
  background: '#fff',
  minHeight: '100vh',
  padding: '32px 24px 64px',
  color: '#1f1f1f',
};

const sheetStyle: CSSProperties = {
  maxWidth: 900,
  margin: '0 auto',
  fontSize: 14,
  lineHeight: 1.6,
};

const letterheadStyle: CSSProperties = {
  borderBottom: '3px solid #1f1f1f',
  paddingBottom: 8,
  marginBottom: 24,
  fontSize: 13,
  fontWeight: 600,
  letterSpacing: 2,
  textTransform: 'uppercase',
  color: '#434343',
};

const sectionTitleStyle: CSSProperties = {
  fontSize: 13,
  fontWeight: 700,
  letterSpacing: 1,
  textTransform: 'uppercase',
  color: '#434343',
  borderBottom: '1px solid #d9d9d9',
  paddingBottom: 4,
  margin: '32px 0 12px',
};

const metaLabelStyle: CSSProperties = {
  fontSize: 11,
  fontWeight: 600,
  letterSpacing: 1,
  textTransform: 'uppercase',
  color: '#8c8c8c',
};

const tableStyle: CSSProperties = {
  width: '100%',
  borderCollapse: 'collapse',
  fontSize: 13,
};

const cellStyle: CSSProperties = {
  border: '1px solid #bfbfbf',
  padding: '6px 10px',
  textAlign: 'left',
  verticalAlign: 'top',
};

const headCellStyle: CSSProperties = {
  ...cellStyle,
  background: '#f5f5f5',
  fontWeight: 600,
  whiteSpace: 'nowrap',
};

const proseStyle: CSSProperties = { margin: 0, color: '#595959' };

/** A fact the record cannot state. Dark enough to survive a monochrome printer. */
const absentStyle: CSSProperties = { fontWeight: 600, color: '#ad6800' };

/** An identity withheld by rule X4 — never a link, because `id` is null on the redacted node. */
const restrictedStyle: CSSProperties = { color: '#8c8c8c' };

function MetaItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div style={metaLabelStyle}>{label}</div>
      <div>{children}</div>
    </div>
  );
}

/**
 * The child, as the record is entitled to name it.
 *
 * Narrowed on `'redacted' in child`, never on a truthy `id`: the redacted stand-in carries
 * `id: null`, so an id test would drop a line that WAS in this release down to an unnamed row.
 */
function childCell(child: AsReleasedLine['child']): ReactNode {
  if ('redacted' in child) return <span style={restrictedStyle}>Restricted</span>;
  return (
    <>
      <Link to={`/parts/${child.id}`}>
        <strong>{child.partNumber}</strong>
      </Link>{' '}
      — {child.name}
    </>
  );
}

/**
 * The pinned revision, and the two different reasons it can be missing.
 *
 * `unpinned` is read first and `pinnedRevision === null` is never the test, because that is
 * also null for a child the reader may not see. A line that IS pinned but arrives with no
 * revision can only be a withheld one, so the order of these two branches is what keeps
 * "nobody recorded this" apart from "you cannot be told this".
 */
function pinnedRevisionCell(line: AsReleasedLine): ReactNode {
  if (line.unpinned) return <span style={absentStyle}>Not recorded</span>;
  return line.pinnedRevision ?? <span style={restrictedStyle}>Restricted</span>;
}

export default function ReleaseRecord() {
  const { id: idParam } = useParams();
  const revisionId = Number(idParam);
  const navigate = useNavigate();
  const { message } = AntdApp.useApp();

  const [record, setRecord] = useState<ReleaseRecordDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  /* The 409 (rule RM5): a decision with a reason, which is not the same thing as a fault. */
  const [refusal, setRefusal] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!Number.isInteger(revisionId) || revisionId <= 0) {
      setNotFound(true);
      setLoading(false);
      return;
    }
    try {
      setRecord(await api.getReleaseRecord(revisionId));
      setNotFound(false);
      setRefusal(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setNotFound(true);
      else if (err instanceof ApiError && err.status === 409) setRefusal(err.message);
      else message.error(err instanceof ApiError ? err.message : 'Something went wrong');
    } finally {
      setLoading(false);
    }
  }, [revisionId, message]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <div style={{ ...pageStyle, display: 'flex', justifyContent: 'center', paddingTop: 120 }}>
        <Spin size="large" />
      </div>
    );
  }

  if (refusal) {
    return (
      <div style={{ ...pageStyle, paddingTop: 120 }}>
        <div style={sheetStyle}>
          <Alert
            type="warning"
            showIcon
            message="There is no release to record"
            description={
              <>
                <p style={{ margin: '0 0 8px' }}>{refusal}</p>
                <p style={{ margin: 0 }}>
                  Only a released revision has a release record. A revision that was recalled no
                  longer has one either: the release this would have described was withdrawn, and
                  a printed record of it would be read as current.
                </p>
              </>
            }
          />
          <div style={{ marginTop: 16 }}>
            <Button icon={<ArrowLeftOutlined />} onClick={() => navigate(-1)}>
              Back
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (notFound || !record) {
    return (
      <div style={{ ...pageStyle, paddingTop: 120 }}>
        <Empty description="Revision not found">
          <Link to="/parts">Back to parts</Link>
        </Empty>
      </div>
    );
  }

  const { part, revision, bom, signatures } = record;
  /*
   * Whether THIS revision is in force yet — not which revision the shop floor builds, which is
   * `resolveDisplayRevision`'s asymmetric answer on the server and would drift if re-derived
   * here (rule RM2). All this comparison decides is which of the two sentences below is true,
   * and it compares the same instants the server does, so the two cannot disagree about a
   * record read on the cut-in day itself.
   */
  const notYetEffective =
    revision.effectiveFrom !== null && dayjs(revision.effectiveFrom).isAfter(dayjs());

  return (
    <div style={pageStyle}>
      <style>{`@media print { .no-print { display: none !important; } }`}</style>
      <div style={sheetStyle}>
        <div
          className="no-print"
          style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginBottom: 16 }}
        >
          <Button type="primary" icon={<PrinterOutlined />} onClick={() => window.print()}>
            Print
          </Button>
          {/* "Export CSV" rather than "Download CSV": it is what the BOM tab's button beside the
              same content says, and one product should not name the same act two ways. */}
          <Button icon={<DownloadOutlined />} href={api.releaseRecordExportUrl(revision.id)}>
            Export CSV
          </Button>
          <Button icon={<ArrowLeftOutlined />} onClick={() => navigate(-1)}>
            Back
          </Button>
        </div>

        <div style={letterheadStyle}>TurboPLM — Release Record</div>

        <div style={{ fontSize: 30, fontWeight: 700, lineHeight: 1.2 }}>
          {part.partNumber} rev {revision.revision}
        </div>
        <div style={{ fontSize: 18, marginTop: 4 }}>{part.name}</div>
        <p style={{ ...proseStyle, marginBottom: 24 }}>
          What this revision was at the moment it was released. Every line of it is a fact of
          that moment, not of today.
        </p>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: '12px 24px',
            border: '1px solid #d9d9d9',
            borderRadius: 4,
            padding: 16,
          }}
        >
          <MetaItem label="Released">{formatDate(revision.releasedAt)}</MetaItem>
          {/*
            A blank here would read as a rendering fault. The field is null for one reason only
            (rule RM1) — the revision was released before the column existed — and saying so is
            the record's answer; substituting the author or the approver would invent one.
          */}
          <MetaItem label="Released by">
            {record.releasedBy ? (
              `${record.releasedBy.name} · ${record.releasedBy.email}`
            ) : (
              <span style={absentStyle}>Releaser not recorded</span>
            )}
          </MetaItem>
          <MetaItem label="Authored by">
            {record.createdBy.name} · {record.createdBy.email}
          </MetaItem>
          {/* Three cases, and null is a fact about the release rather than a gap in the record. */}
          <MetaItem label="Change order">
            {record.ecn === null ? (
              'Released directly'
            ) : 'redacted' in record.ecn ? (
              <span style={restrictedStyle}>Restricted</span>
            ) : (
              <Link to={`/ecns/${record.ecn.id}`}>{record.ecn.ecnNumber}</Link>
            )}
          </MetaItem>
          <MetaItem label="Unit of measure">{part.uom}</MetaItem>
          <MetaItem label="Effective from">
            {revision.effectiveFrom ? formatBusinessDay(revision.effectiveFrom) : 'On release'}
          </MetaItem>
        </div>

        {revision.effectiveFrom !== null && (
          <p
            style={{
              margin: '12px 0 0',
              border: '1px solid #d9d9d9',
              borderLeft: '4px solid #1f1f1f',
              padding: '8px 12px',
            }}
          >
            {notYetEffective ? (
              <>
                <strong>Released, and not yet in force.</strong> This revision is final —
                approved, signed and frozen — but it is not yet what the shop floor builds: that
                starts on {formatBusinessDay(revision.effectiveFrom)}.
              </>
            ) : (
              <>
                <strong>In force since {formatBusinessDay(revision.effectiveFrom)}.</strong> The
                release was phased in on that date rather than taking effect the moment it was
                released.
              </>
            )}
          </p>
        )}

        <div style={sectionTitleStyle}>Change note</div>
        <p style={{ margin: 0 }}>{revision.changeNote ?? '—'}</p>

        <div style={sectionTitleStyle}>As-released bill of materials</div>
        <p style={{ ...proseStyle, marginBottom: 12 }}>
          The child revisions this assembly was frozen to when it was released, read from the
          pins and never re-resolved. The BOM tab on the part shows the revisions in force
          today: where the two disagree a child has been revised since, and both are right.
        </p>
        {bom.length === 0 ? (
          <p style={proseStyle}>
            No lines: this revision was released with nothing in it. Lines whose child revision
            was never recorded would still be listed here and flagged, so an empty table is an
            empty assembly rather than an unrecorded one.
          </p>
        ) : (
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={headCellStyle}>Find</th>
                <th style={headCellStyle}>Child part</th>
                <th style={headCellStyle}>Revision as released</th>
                <th style={headCellStyle}>Qty</th>
                <th style={headCellStyle}>UoM</th>
                <th style={headCellStyle}>Ref designators</th>
                <th style={headCellStyle}>Notes</th>
              </tr>
            </thead>
            <tbody>
              {bom.map((line) => (
                <tr key={line.findNumber}>
                  <td style={{ ...cellStyle, whiteSpace: 'nowrap' }}>{line.findNumber}</td>
                  <td style={cellStyle}>{childCell(line.child)}</td>
                  <td style={{ ...cellStyle, whiteSpace: 'nowrap' }}>
                    {pinnedRevisionCell(line)}
                  </td>
                  <td style={{ ...cellStyle, whiteSpace: 'nowrap' }}>{line.quantity}</td>
                  <td style={cellStyle}>{line.uom}</td>
                  <td style={cellStyle}>{line.refDesignators ?? '—'}</td>
                  <td style={cellStyle}>{line.notes ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {record.unpinnedLineCount > 0 && (
          <p style={{ ...proseStyle, marginTop: 8 }}>
            No pin was written for {record.unpinnedLineCount} of the {bom.length} lines above,
            which are marked <span style={absentStyle}>Not recorded</span>. They were released
            before the child revision could be frozen, so the record genuinely cannot say which
            revision of those children went out — the revision on the part today is not evidence
            of it.
          </p>
        )}

        <div style={sectionTitleStyle}>Signatures</div>
        {signatures.executed.length === 0 ? (
          <p style={proseStyle}>No signature was executed against this revision.</p>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr style={{ background: '#fafafa' }}>
                <th style={{ textAlign: 'left', padding: 6, border: '1px solid #d9d9d9' }}>
                  Meaning
                </th>
                <th style={{ textAlign: 'left', padding: 6, border: '1px solid #d9d9d9' }}>
                  Printed name
                </th>
                <th style={{ textAlign: 'left', padding: 6, border: '1px solid #d9d9d9' }}>Role</th>
                <th style={{ textAlign: 'left', padding: 6, border: '1px solid #d9d9d9' }}>
                  Date and time
                </th>
                <th style={{ textAlign: 'left', padding: 6, border: '1px solid #d9d9d9' }}>
                  Method
                </th>
                {/*
                  Voided signatures are in this list on purpose, so the column is not optional:
                  without it a signature the product itself no longer accepts prints exactly like
                  one it does.
                */}
                <th style={{ textAlign: 'left', padding: 6, border: '1px solid #d9d9d9' }}>
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              {signatures.executed.map((signature) => (
                <tr key={signature.id}>
                  <td style={{ padding: 6, border: '1px solid #d9d9d9' }}>
                    {MEANING_META[signature.meaning].label}
                  </td>
                  <td style={{ padding: 6, border: '1px solid #d9d9d9' }}>
                    {signature.signedName}
                  </td>
                  <td style={{ padding: 6, border: '1px solid #d9d9d9' }}>
                    {signature.signedRole}
                  </td>
                  <td style={{ padding: 6, border: '1px solid #d9d9d9' }}>
                    {formatDate(signature.signedAt)}
                  </td>
                  <td style={{ padding: 6, border: '1px solid #d9d9d9' }}>
                    {signature.authMethod === 'PASSWORD' ? 'Password' : 'SSO confirmation'}
                  </td>
                  <td style={{ padding: 6, border: '1px solid #d9d9d9' }}>
                    {SIGNATURE_STATUS_META[signature.status].label}
                    {signature.voidedReason ? ` — ${signature.voidedReason}` : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {signatures.outstanding.length > 0 && (
          <p style={{ ...proseStyle, marginTop: 8 }}>
            <span style={absentStyle}>Outstanding requirements:</span>{' '}
            {signatures.outstanding.map((meaning) => MEANING_META[meaning].label).join(', ')}. The
            release was gated by the requirements in force at the time; a requirement added since,
            or a signature voided by a later content change, reads this way too.
          </p>
        )}
        {/* Only beside signatures that exist: with none executed, "complete" merely means no
            requirement was in force, and there is nothing for this sentence to certify. */}
        {signatures.complete && signatures.executed.length > 0 && (
          <p style={{ ...proseStyle, marginTop: 8 }}>
            Every signature requirement in force on this revision has a valid signature. Stated
            rather than left to be inferred from the table above, where a voided signature sits
            in the same list as a valid one.
          </p>
        )}

        <div style={sectionTitleStyle}>Linked documents</div>
        {record.documents.length === 0 ? (
          <p style={proseStyle}>No document was linked to this revision.</p>
        ) : (
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={headCellStyle}>Document</th>
                <th style={headCellStyle}>Title</th>
                <th style={headCellStyle}>Category</th>
              </tr>
            </thead>
            <tbody>
              {record.documents.map((document) => (
                <tr key={document.id}>
                  <td style={{ ...cellStyle, whiteSpace: 'nowrap' }}>
                    <Link to={`/documents/${document.id}`}>
                      <strong>{document.docNumber}</strong>
                    </Link>
                  </td>
                  <td style={cellStyle}>{document.title}</td>
                  <td style={cellStyle}>{DOC_CATEGORY_META[document.category].label}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {record.restrictedDocumentCount > 0 && (
          <p style={{ ...proseStyle, marginTop: 8 }}>
            {record.restrictedDocumentCount} further document
            {record.restrictedDocumentCount === 1 ? '' : 's'} linked to this revision{' '}
            {record.restrictedDocumentCount === 1 ? 'is' : 'are'} restricted and counted here
            rather than named — a controlled drawing must not vanish from the record of a release
            just because this reader cannot open it.
          </p>
        )}

        {/* Always rendered: these are the things the record itself says it cannot state fully. */}
        {record.notes.length > 0 && (
          <>
            <div style={sectionTitleStyle}>Notes on this record</div>
            <ul style={{ margin: 0, paddingLeft: 24, color: '#595959' }}>
              {record.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </>
        )}

        <div
          style={{
            marginTop: 48,
            borderTop: '1px solid #d9d9d9',
            paddingTop: 8,
            fontSize: 11,
            color: '#8c8c8c',
            display: 'flex',
            justifyContent: 'space-between',
          }}
        >
          <span>Generated by TurboPLM</span>
          <span>
            {part.partNumber} rev {revision.revision} · {formatDate(new Date().toISOString())}
          </span>
        </div>
      </div>
    </div>
  );
}
