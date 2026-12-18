import type { HelpArticle } from '../../types';
import {
  Btn,
  Field,
  H2,
  H3,
  Link,
  Note,
  P,
  Role,
  SeeAlso,
  Steps,
  Term,
  UL,
  Warn,
} from '../../prose';

export const article: HelpArticle = {
  slug: 'documents-and-the-vault',
  title: 'Documents, versions and the vault',
  group: 'product',
  summary:
    'Uploading drawings, specs and CAD files, the check-out lock that stops two people overwriting each other, the 3D viewer, and marking up a model for review.',
  keywords: [
    'file',
    'attachment',
    'drawing',
    'spec',
    'cad',
    'step',
    'iges',
    'brep',
    'check out',
    'check in',
    'checkout',
    'lock',
    'vault',
    'viewer',
    'markup',
    'redline',
    'review',
    'comment',
    'pdf',
    'upload',
  ],
  appRoutes: ['/documents', '/documents/:id'],
  body: () => (
    <>
      <P>
        <Link to="/documents">Documents</Link> holds the files: drawings, specifications,
        datasheets, CAD models, photographs. Each document has a number, a title, a category and a
        stack of versions, and it can be linked to the parts, revisions and change orders it
        belongs to.
      </P>
      <P>
        The <Term word="vault" /> is the discipline on top of that. Before you can put up a new
        version of a document you have to check it out, which reserves the right to produce that
        version and tells everyone else you are working on it. Without that, two engineers upload
        minutes apart and the second one silently wins.
      </P>

      <H2>Creating a document</H2>
      <Steps
        items={[
          {
            title: 'Press New document',
            detail: 'Top right of the documents list.',
          },
          {
            title: 'Choose a file',
            detail:
              'A file is required — the server refuses a document with no file. This becomes version 1.',
          },
          {
            title: 'Give it a title and a category',
            detail:
              'Title is required, up to 200 characters. The categories are Drawing, Specification, Datasheet, CAD model, Image and Other.',
          },
          {
            title: 'Press Create',
            detail:
              'The document is numbered automatically — DOC-10001 upwards — and you land on its page.',
          },
        ]}
      />
      <P>
        The list searches on number or title and filters by category. Its <Field>Vault</Field>{' '}
        column shows who is holding what across the whole workspace:{' '}
        <Field>Available</Field>, <Field>Checked out by you</Field>,{' '}
        <Field>Checked out by &lt;name&gt;</Field> or <Field>Lock expired</Field>.
      </P>

      <H2>Linking a document to something</H2>
      <P>
        A link points a document at exactly one thing: a part, a specific part revision, or a
        change order. Attach from the other end — the <Btn>Documents</Btn> tab of a part carries
        two cards, <Field>Part documents</Field> and <Field>Rev &lt;letter&gt; documents</Field>,
        each with <Btn>Attach existing</Btn> and <Btn>Upload new</Btn>. A change order page has
        the same card.
      </P>
      <P>
        Use a part link for something that stays true across revisions (a datasheet, a material
        certificate) and a revision link for something that describes that revision only (the
        drawing at rev C). The same document cannot be linked to the same target twice. The{' '}
        <Field>Linked to</Field> card on the document page lists every link and takes one off with{' '}
        <Btn>Remove</Btn>; from the part side the same action is called <Btn>Unlink</Btn>.
      </P>

      <H2>The vault: check out, check in</H2>
      <P>
        The lock bar sits under the header on a document page and always says what state the
        document is in and what you can do about it.
      </P>
      <Steps
        items={[
          {
            title: 'Check out',
            detail:
              'Takes the lock. The optional Note tells colleagues what you are editing ("Reworking the mounting holes"), and it is shown beside the lock.',
          },
          {
            title: 'Do the work in your CAD system',
            detail: 'The lock does not stop anyone reading or downloading the file — only uploading over it.',
          },
          {
            title: 'Check in',
            detail:
              'Choose the file and an optional version note. The new version is created and the lock is released in one step; a check-in that stored the file but left the lock held would be worse than either outcome alone.',
          },
        ]}
      />
      <P>
        <Btn>Cancel check-out</Btn> releases the lock without creating a version, for when the work
        came to nothing. <Btn>Refresh check-out</Btn> appears when the lock is already yours:
        checking out your own document again is not an error, it just pushes the expiry out. A user
        who lost their browser tab should not be stuck.
      </P>
      <Warn>
        Uploading a version without holding the lock is refused with 409{' '}
        <Field>Check out DOC-10003 before uploading a new version</Field>. On screen you meet this
        earlier and more kindly: <Btn>Upload new version</Btn> is disabled with the reason in a
        tooltip, so you do not choose a file and then fail.
      </Warn>

      <H3>When someone else is holding it</H3>
      <UL
        items={[
          <>
            The bar reads &ldquo;Checked out by &lt;name&gt; since &lt;date&gt;&rdquo;. Your upload
            is refused with <Field>&lt;number&gt; is checked out by &lt;name&gt;</Field>.
          </>,
          <>
            Locks expire after seven days. An expired lock is shown as{' '}
            <Field>Lock expired</Field> and anyone may take it; when you do, the message names
            whose lock you broke, so a takeover is never silent.
          </>,
          <>
            An <Role>ADMIN</Role> can take a live lock with <Btn>Break lock</Btn>, but a reason is
            required and it is written into the audit trail and shown as the new lock note.
            Everyone else is told an administrator can break the lock if it is blocking them.
          </>,
        ]}
      />
      <P>
        Deleting a document does not need the lock — a delete is not an edit of content — but it is
        refused while somebody else holds one, so a delete cannot pull a file out from under
        whoever is editing it. Only the document&rsquo;s creator or an <Role>ADMIN</Role> can
        delete it, and it takes every version and link with it.
      </P>
      <P>
        A <Role>VIEWER</Role> can read the vault state but cannot check documents out.
      </P>

      <H2>Versions</H2>
      <P>
        The <Field>Versions</Field> card lists every version with its file name, size, note, who
        uploaded it and when, and a <Btn>Download</Btn> action. Versions are numbered upwards and
        are never replaced — the previous file stays exactly as it was, which is the point of
        keeping them.
      </P>

      <H2>CAD files and the viewer</H2>
      <P>
        Upload a STEP, IGES or BREP file and TurboPLM converts it in the background for the viewer.
        The upload itself never waits for that and never fails because of it. The{' '}
        <Field>CAD</Field> column on each version, and the{' '}
        <Field>Preview &amp; design review</Field> card, show where the conversion got to:
      </P>
      <UL
        items={[
          <>
            <Field>Converting…</Field> — running. The page polls and updates itself.
          </>,
          <>
            <Field>Derivative ready</Field> — done. The card also shows the triangle count and the
            bounding-box size in millimetres, which are the two numbers that tell you whether a
            model is going to be slow.
          </>,
          <>
            <Field>Not converted</Field> — the format was skipped.
          </>,
          <>
            <Field>Conversion failed</Field> — the kernel could not read the file; the error is
            shown next to the tag.
          </>,
        ]}
      />
      <P>
        For the last two, a <Btn>Convert now</Btn> button runs the conversion again there and then
        and reports what happened. Where a document has several versions, the selector on the
        preview card switches which one you are looking at.
      </P>

      <H2>Design review markup</H2>
      <P>
        A markup is a comment anchored to a place in a specific version, with a thread under it. It
        belongs to the version and not to the document, so a comment about a hole in the wrong
        place does not silently follow a new upload.
      </P>
      <H3>Anchors</H3>
      <P>
        The <Field>Anchor</Field> control offers only the kinds that make sense for the file in
        front of you:
      </P>
      <UL
        items={[
          <>
            <Field>2D point</Field> and <Field>2D box</Field> — on an image. Place them with{' '}
            <Btn>Place 2D point</Btn> or <Btn>Place 2D box</Btn> and click, or drag a box. They are
            stored against a page number and in proportional coordinates, so they stay put when the
            window is resized.
          </>,
          <>
            <Field>3D pin</Field> — a point on a model with the camera that framed it stored
            alongside, so &ldquo;look at what I was looking at&rdquo; works. Existing pins are
            listed in the thread and tagged <Field>3D anchor</Field>.
          </>,
          <>
            <Field>Note</Field> — no position at all, a remark about the version as a whole. This
            is the only kind offered for a PDF drawing.
          </>,
        ]}
      />
      <Note>
        New 3D pins cannot yet be placed from this panel — the panel says so where it applies. A
        pin needs a model-space point and the camera, which only the 3D viewer can supply. Use{' '}
        <Btn>Add note</Btn> in the meantime; existing pins still show and are still discussable.
      </Note>
      <H3>The thread</H3>
      <P>
        Every markup opens with a comment, which is required — an anchor with nothing said is
        noise. Anyone with a write role can <Btn>Reply</Btn>. The author or an <Role>ADMIN</Role>{' '}
        can <Btn>Edit</Btn> the opening comment or <Btn>Delete</Btn> the whole thread, which cannot
        be undone.
      </P>
      <P>
        Close a point with <Btn>Resolve</Btn> or <Btn>Won&apos;t fix</Btn>, or bring it back with{' '}
        <Btn>Reopen</Btn>. Settled markups are hidden until you turn on{' '}
        <Field>Show resolved</Field>, because an old review should not clutter a current one.
        Commenting notifies the markup&rsquo;s author and everyone who commented before you;
        resolving notifies the author.
      </P>
      <H3>Turning a markup into a change</H3>
      <P>
        <Btn>Raise ECR</Btn> opens a change request from the markup, carrying the thread and a link
        back, and tags the markup with the ECR number. That is the path from &ldquo;that hole is in
        the wrong place&rdquo; to a governed change. A markup can only be escalated once, and the
        markup keeps its own status afterwards.
      </P>
      <P>
        A <Role>VIEWER</Role> can read markups but cannot create, comment or resolve.
      </P>

      <SeeAlso
        slugs={[
          'working-with-parts',
          'building-the-ebom',
          'change-requests',
          'change-orders',
          'requirements-and-traceability',
        ]}
      />
    </>
  ),
};
