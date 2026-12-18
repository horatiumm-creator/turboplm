import type { HelpArticle } from '../../types';
import {
  Btn,
  Field,
  H2,
  H3,
  Note,
  P,
  Path,
  Role,
  SeeAlso,
  Steps,
  Term,
  UL,
  Warn,
} from '../../prose';

export const article: HelpArticle = {
  slug: 'electronic-signatures',
  title: 'Electronic signatures and controlled release',
  group: 'concepts',
  summary:
    'An opt-in signing regime: who signed, what they signed, what it meant and when — and why a signature can turn up struck through.',
  keywords: [
    '21 cfr part 11',
    'part 11',
    'iso 13485',
    'esig',
    'e-signature',
    'sign-off',
    'sign off',
    'attest',
    'certify',
    'audit trail',
    'voided',
    'void',
    'meaning',
    'authored',
    'reviewed',
    'qa approved',
    'regulated',
    'fda',
  ],
  appRoutes: ['/parts/:id', '/ecns/:id', '/documents/:id', '/admin/signatures'],
  body: () => (
    <>
      <P>
        A signature here is not a tick box. It is a record of four things — who signed, what they
        signed, what their signature meant, and when — shaped after 21 CFR Part 11 and ISO 13485.
        What makes it worth anything is what happens afterwards: a signature stops being trusted
        the moment the content it covers changes.
      </P>
      <Warn>
        The whole feature is opt-in. With no requirement configured for a type, no signing panel
        appears, no release is refused and nothing about the tool changes. An unregulated shop can
        ignore this article entirely.
      </Warn>

      <H2>The requirement matrix</H2>
      <P>
        An <Role>ADMIN</Role> sets requirements up at <Path>Admin &rsaquo; Signatures</Path>.{' '}
        <Btn>Add requirement</Btn> asks for four things:
      </P>
      <UL
        items={[
          <>
            <Field>Applies to</Field> — <Path>Part revision</Path> (gates releasing a revision on
            its own), <Path>Change notice</Path> (gates approving a change order) or{' '}
            <Path>Document</Path> (recorded against a document; no release gate).
          </>,
          <>
            <Field>Meaning</Field> — what the signature certifies: <Path>Authored</Path> that you
            prepared the content, <Path>Reviewed</Path> that you reviewed it and found it
            correct, <Path>Approved</Path> that you approve it for release, or{' '}
            <Path>QA approved</Path> that it meets the applicable quality requirements.
          </>,
          <>
            <Field>Step</Field> — the order the steps are displayed in.
          </>,
          <>
            <Field>Who may sign</Field> — either <Path>Anyone holding a role</Path> (
            <Path>Any engineer</Path> or <Path>Any administrator</Path>) or{' '}
            <Path>A named person</Path>.
          </>,
        ]}
      />
      <P>
        A role is matched exactly. An administrator does not satisfy a step that requires an
        engineer, which is what makes separation of duties hold rather than collapsing at the top
        of the org chart. A <Role>VIEWER</Role> cannot be a signer at all, by role or by name.
      </P>
      <Note>
        Use the <Field>Active</Field> switch to retire a requirement rather than deleting it. An
        inactive requirement gates nothing but stays in the matrix with its history. Deleting one
        is allowed too, and the signatures already executed against it are kept either way.
      </Note>

      <H2>Signing</H2>
      <P>
        Where requirements exist, a <Path>Signatures</Path> card appears above the tabs on the part
        page and on the change order page. It lists one row per active requirement: the step, the
        meaning, who may sign it, who did, the method they used, and either a{' '}
        <Path>Signed</Path> tag, a <Btn>Sign</Btn> button or a <Path>Pending</Path> tag when
        you do not hold the role that step requires. While anything is outstanding the card is
        expanded and says "Cannot be released until signed: Approved"; once every step is signed it
        collapses to a <Path>Complete</Path> tag.
      </P>
      <Steps
        items={[
          {
            title: 'Press Sign on the step you are satisfying',
            detail:
              'The dialog names the thing you are signing and spells out what the meaning certifies.',
          },
          {
            title: 'Re-authenticate',
            detail:
              'An account with a password fills in Your password. An account that signs in with Google has no password, so the dialog asks it to Retype your email address instead — its own, exactly, though capitalisation does not matter.',
          },
          {
            title: 'Add a comment if it needs one',
            detail:
              'Comment (optional) is the right place for what you checked or any conditions you signed under.',
          },
        ]}
      />
      <P>
        Re-authentication is not decoration: it is what makes the signature yours rather than
        whoever last used the machine. Which method was used is stored on the record, so the
        strength of every signature stays auditable — the panel tags it <Path>Password</Path> or{' '}
        <Path>SSO confirm</Path>, and the printed report spells the second one out as{' '}
        <Path>SSO confirmation</Path>.
      </P>
      <P>What the server refuses, and what it means:</P>
      <UL
        items={[
          '"Password is incorrect" or "That is not your email address" — the re-authentication failed. Nothing was recorded.',
          '"Read-only accounts cannot sign" — a VIEWER account, refused regardless of the matrix.',
          '"You have already signed this as APPROVED" — one signer, one meaning, once.',
          '"APPROVED must be signed by ENGINEER" — you do not satisfy the requirement for that meaning. The message names the role, or the person, that does.',
          '"APPROVED is not a required signature for this REVISION" — no active requirement exists for that meaning, so there is nothing to sign.',
        ]}
      />
      <Note>
        The record keeps the signer's printed name and role as a standalone copy, not a link to
        their account. Somebody renamed, re-roled or removed a year later does not change what the
        signature says — which is the whole point of a printed name on a signature record.
      </Note>

      <H2>Why a signature gets voided</H2>
      <P>
        <Term word="Voided">
          a signature that was valid when executed and stopped applying when the signed content
          changed.
        </Term>{' '}
        Signatures are never deleted and there is no way to edit one. Voiding is the only thing
        that ever happens to a signature after it is made.
      </P>
      <P>
        The check is a fingerprint of the signed content, recomputed every single time the panel is
        read and compared with the one stored on each signature. Any signature whose fingerprint no
        longer matches is voided on the spot, with a reason naming what changed — "P-10001 rev B
        changed after signing". Recomputing on read rather than on write is deliberate: content
        changes through paths that never think about signatures, and a stale signature must never
        be able to satisfy a release gate.
      </P>
      <P>
        Voided signatures move to a <Path>Voided signatures</Path> table under the requirement
        list, with the signer's name struck through and the reason beside it. They are kept because
        the fact that somebody signed, and that the content then changed under them, is part of the
        record.
      </P>

      <H3>What counts as the signed content</H3>
      <P>The fingerprint covers what a signer is attesting to, and nothing else:</P>
      <UL
        items={[
          'A revision — the part number, the revision letter, and every eBOM line with its find number, child part number, quantity, unit of measure and reference designators. Editing the BOM voids the signatures on it. Editing the change note, the part description or the process plan does not.',
          'A change order — its number, title, priority, and every affected item with its part number, from and to revision letters and disposition. Adding or removing an affected item voids the signatures; adding a comment does not.',
          'A document — the document number, title, category, and the version number, file name and byte size of its latest version. Uploading a new version voids the signatures on it.',
        ]}
      />
      <Note>
        A revision's lifecycle state is deliberately excluded from the fingerprint. Advancing it is
        the thing the signature authorises, so hashing it would mean every release voided its own
        authorisation the instant it happened. The same reasoning excludes a change order's
        effectivity date, which release stamps by itself. A serial-number cut-in is included,
        because moving it from S/N 0100 to S/N 0001 applies the change to hardware already built.
      </Note>

      <H2>The release gates</H2>
      <P>
        Where active requirements exist for a type, the corresponding transition is refused until
        each of them holds a valid signature:
      </P>
      <UL
        items={[
          'Releasing a revision on its own — "Cannot release: signatures outstanding for: APPROVED".',
          'Approving a change order — "Cannot approve: signatures outstanding for: APPROVED, QA_APPROVED".',
        ]}
      />
      <P>
        A revision that is being released through a change order is gated by the change order's
        own signatures rather than by its own, so nobody is asked to sign the same content twice.
        And because signatures are voided when the content changes, a revision signed and then
        edited will refuse to release again until it is re-signed — that is the gate working, not a
        fault.
      </P>

      <H2>Getting it on paper</H2>
      <P>
        <Btn>Print notice</Btn> on a change order opens a printable report with an{' '}
        <Path>Electronic signatures</Path> block: meaning, printed name, role, date and time, and
        method, one row per requirement, with unsigned steps shown as "— not signed —". Underneath
        it prints the first part of the content fingerprint, so a paper copy can be tied back to
        the exact content that was signed.
      </P>

      <Warn>
        The <Path>Document</Path> option in the matrix records a requirement but gates nothing,
        and there is no signing panel on a document page. Do not add one expecting it to hold a
        document back from being used — for a controlled release, put the requirement on the part
        revision or the change notice.
      </Warn>

      <SeeAlso slugs={['lifecycle-and-the-edit-gate', 'change-orders', 'parts-and-revisions']} />
    </>
  ),
};
