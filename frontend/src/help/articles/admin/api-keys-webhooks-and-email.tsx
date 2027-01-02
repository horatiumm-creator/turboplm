import type { HelpArticle } from '../../types';
import { Btn, Em, H2, H3, Link, Note, P, Path, Role, SeeAlso, Steps, Strong, Term, UL, Warn } from '../../prose';

/**
 * Sources: CONTRACTS.md "I1 — API keys", "I2 — Webhooks" (including the event-emission list)
 * and the EmailAdmin paragraph in the frontend section;
 * backend/src/routes/integration.ts (the three key endpoints, webhook CRUD, the test queue,
 * the 409 on a second revoke), backend/src/middleware/apikey.ts (tplm_<prefix>_<secret>, the
 * scope-to-role mapping and the "never ADMIN" cap),
 * backend/src/lib/webhooks.ts (WEBHOOK_EVENTS, the signature and headers, the SSRF host
 * guard and its two messages, MAX_ATTEMPTS = 5, the 20-second pass),
 * backend/src/routes/email.ts and backend/src/lib/mailer.ts (emailStatus, the 409 and 502,
 * the outbox and its one-hour age-out, the 30-second pass);
 * frontend/src/pages/IntegrationAdmin.tsx and frontend/src/pages/EmailAdmin.tsx (every label
 * and confirmation quoted below); emitEvent call sites in routes/parts.ts, ecns.ts, ecrs.ts,
 * markup.ts and documents.ts.
 */
export const article: HelpArticle = {
  slug: 'api-keys-webhooks-and-email',
  title: 'API keys, webhooks and email delivery',
  group: 'admin',
  summary:
    'Connecting TurboPLM to the systems around it, and making sure the notifications it raises actually reach an inbox.',
  keywords: [
    'api',
    'token',
    'credential',
    'integration',
    'integrations',
    'webhook',
    'callback',
    'event',
    'events',
    'subscribe',
    // Someone whose ERP acted on a release comes looking for the withdrawal event by name.
    'recall',
    'hmac',
    'signature',
    'secret',
    'smtp',
    'mail',
    'notification',
    'invitation',
    'undelivered',
    'erp',
    'mes',
    'automation',
    'x-api-key',
  ],
  appRoutes: ['/admin/integration', '/admin/email'],
  body: () => (
    <>
      <P>
        Two screens, both <Role>ADMIN</Role> only.{' '}
        <Link to="/admin/integration">Admin &rsaquo; Integration</Link> is where other systems get
        permission to talk to TurboPLM (API keys) and where TurboPLM is told to talk to them
        (webhooks). <Link to="/admin/email">Admin &rsaquo; Email</Link> is where you check that the
        notifications the tool raises can reach an inbox.
      </P>

      <H2>API keys</H2>
      <P>
        An unattended job cannot sign in, so it carries an{' '}
        <Term word="API key">a credential a script or another system uses instead of a
        password</Term>. The <Path>API keys</Path> card at the top of{' '}
        <Path>Admin &rsaquo; Integration</Path> lists the ones this deployment has.
      </P>
      <Steps
        items={[
          {
            title: 'Click New API key',
            detail:
              'Give it a Name that says which system it is for — "ERP nightly sync", "MES label printer". You will be reading that name in a year deciding whether it is safe to revoke.',
          },
          {
            title: 'Choose the Scope',
            detail:
              'Read only, or Read & write. Pick read only unless the integration has to change data — a leaked read key cannot rewrite a BOM.',
          },
          {
            title: 'Copy the key out of the dialog',
            detail:
              'The confirmation reads "Copy this API key now — it is shown only once". Paste it straight into the other system’s secret store, then click "I have copied it".',
          },
          {
            title: 'Send it as the X-API-Key header',
            detail:
              'Every request the integration makes carries the full key in that header. No cookie, no sign-in.',
          },
        ]}
      />
      <Warn>
        The full key is shown once, in that dialog, and is never retrievable again — the server
        keeps only a hash of it and the short prefix you see in the table. Close the dialog without
        copying and the only remedy is to revoke that key and mint another.
      </Warn>

      <H3>What a key is allowed to do</H3>
      <P>
        A key acts as the person who created it, with its power capped by its scope: a read key
        behaves like a <Role>VIEWER</Role>, a write key like an{' '}
        <Role>ENGINEER</Role>. A key never grants <Role>ADMIN</Role> rights, so an
        administrator&apos;s key is a strictly weaker credential than the administrator — it
        cannot manage users, attributes, workflows, or this screen.
      </P>
      <Note>
        Item-level access follows the creator too. If the person who minted the key has no grant
        on a restricted part, the key cannot read that part either — it returns the same
        &ldquo;not found&rdquo; they would get. That is worth knowing when an export through the
        API comes back shorter than the same export on screen.
      </Note>

      <H3>Revoking</H3>
      <P>
        <Btn>Revoke</Btn> is the only way to retire a key, and it is one-way. The confirmation is
        blunt about the consequence — <Em>Any integration still using this key stops working
        immediately</Em> — and the row stays in the table afterwards, marked{' '}
        <Path>Revoked</Path>, with its <Path>Last used</Path> stamp intact. There is deliberately
        no delete: the record of what existed, who created it and when it was last used outlives
        the credential. Revoking an already revoked key answers <Em>API key is already
        revoked</Em>.
      </P>
      <P>
        The <Path>Last used</Path> column is how you find keys nobody needs any more. A key that
        has never been used, months after it was minted, is either a failed integration or a
        secret sitting somewhere it should not be.
      </P>

      <H2>Webhooks</H2>
      <P>
        A webhook is the other direction: TurboPLM POSTs a small JSON body to a URL of yours when
        something happens, so an MES or an ERP hears about a release without polling for it.
      </P>
      <Steps
        items={[
          {
            title: 'Click New webhook',
            detail: 'Name it for the listener — "MES release listener".',
          },
          {
            title: 'Give the Endpoint URL',
            detail:
              'An http or https address that accepts a POST. The signature proves who sent the body; it does not hide it, so use https for anything crossing a network you do not own.',
          },
          {
            title: 'Pick the Events',
            detail:
              'A multi-select of the supported events, listed below. At least one is required, and an unrecognised name is refused.',
          },
          {
            title: 'Copy the signing secret',
            detail:
              '"Copy this signing secret now — it is shown only once", exactly like an API key. It cannot be retrieved later and it is not rotated by editing the webhook.',
          },
        ]}
      />

      <H3>The events you can subscribe to</H3>
      <UL
        items={[
          <>
            <Path>revision.released</Path> and <Path>part.released</Path> — both fire whenever a
            revision reaches Released, whether that was a direct approval on the part or the
            release of a change order.
          </>,
          <>
            <Path>revision.recalled</Path> — a release has been withdrawn and the revision is back
            In Work. Subscribe to this wherever you subscribe to the release: anything that acted
            on <Path>revision.released</Path> has that revision marked live in a system TurboPLM
            cannot reach, and this is the only event that says it is not. There is deliberately
            no <Path>part.recalled</Path> to go with it — an earlier revision of the part may
            still be released and in force, so the part itself has not necessarily stopped being
            the thing to build.
          </>,
          <>
            <Path>part.stage_changed</Path> — a part has moved to another stage of its track, or
            been taken off it. Not sent when parts are added to a track in bulk, or start on one
            because they were just created or their category changed.
          </>,
          <>
            <Path>ecn.submitted</Path>, <Path>ecn.approved</Path>, <Path>ecn.released</Path> — the
            change order&apos;s transitions.
          </>,
          <>
            <Path>ecr.raised</Path> — a change request has been raised, including one raised from
            a drawing markup.
          </>,
          <>
            <Path>document.created</Path> — a document was added to the vault.
          </>,
        ]}
      />
      <P>
        That list is the whole set. There is no event for a BOM edit, a quality record, an RFQ or
        a build unit; if you need those, poll for them with a read API key.
      </P>

      <H3>Verifying a delivery</H3>
      <P>Each POST carries three headers:</P>
      <UL
        items={[
          <>
            <Path>X-TurboPLM-Event</Path> — the event name, also repeated in the body.
          </>,
          <>
            <Path>X-TurboPLM-Signature</Path> — <Path>sha256=</Path> followed by an HMAC-SHA256 of
            the raw request body, keyed with the signing secret. Compute it over the bytes you
            received, before any JSON parsing, or it will not match.
          </>,
          <>
            <Path>X-TurboPLM-Delivery</Path> — an id for this delivery. A retry re-sends the same
            id, so a listener can use it to recognise a repeat and not act on the same release
            twice.
          </>,
        ]}
      />
      <P>
        Deliveries are queued in the same transaction as the change that caused them and sent
        afterwards by a background pass, roughly every twenty seconds. A webhook endpoint that is
        down cannot delay or fail a release — it only makes the delivery late.
      </P>

      <H3>Testing, pausing and reading the log</H3>
      <UL
        items={[
          <>
            <Btn>Test</Btn> queues one sample <Path>part.released</Path> delivery to that webhook
            alone, regardless of what it subscribes to, with a body marked as a sample. You get{' '}
            <Em>Test event queued</Em> immediately — the result appears in the deliveries table
            once the next pass has run, so reload after a few seconds.
          </>,
          <>
            The <Path>Active</Path> switch pauses a webhook without deleting it. Nothing is queued
            while it is off, so a pause is not a backlog you will receive later — it is events you
            will not receive at all.
          </>,
          <>
            Expanding a row shows the <Strong>five most recent</Strong> deliveries with{' '}
            <Path>Status</Path> (Pending, Delivered or Failed), <Path>Attempts</Path>,{' '}
            <Path>Response</Path>, when it was queued, when it was delivered, and the{' '}
            <Path>Error</Path>. Five is the whole history you can see here; there is no fuller
            log, so a listener that needs an audit trail should keep its own.
          </>,
          <>
            <Btn>Delete</Btn> removes the webhook and its delivery history together, as the
            confirmation says. Pause it instead if you might want the history.
          </>,
        ]}
      />

      <H3>When a delivery does not arrive</H3>
      <UL
        items={[
          <>
            <Em>That host is not allowed as a webhook target</Em> (400) — the address points at a
            link-local address or at a cloud metadata service. Those are always refused, and the
            check runs when you save the webhook.
          </>,
          <>
            <Em>Private and loopback webhook targets are disabled
            (WEBHOOK_BLOCK_PRIVATE_HOSTS)</Em> (400) — loopback and private-network addresses are
            accepted by default, because an on-prem ERP or MES legitimately lives on one. They are
            refused only where the operator has set{' '}
            <Path>WEBHOOK_BLOCK_PRIVATE_HOSTS=true</Path> in the environment, which is worth doing
            on an internet-facing deployment.
          </>,
          <>
            A redirect is followed, but a 301, 302 or 303 is re-issued as a GET with no body, so
            the listener never receives the payload. Point the webhook at the address your
            endpoint actually serves.
          </>,
          <>
            A non-2xx response or a network error is retried, up to five attempts in total, then
            the delivery is marked Failed and left alone. The <Path>Attempts</Path> column tells
            you where a Pending delivery is in that count.
          </>,
          <>
            <Em>Unknown webhook event: …</Em> (400) — an event name that is not on the supported
            list. Pick from the selector rather than typing.
          </>,
        ]}
      />

      <H2>Email delivery</H2>
      <P>
        TurboPLM raises a notification whenever something needs your attention — a review assigned
        to you, a change order released. Those always appear under the bell in the header. Email
        is delivery <Em>on top of</Em> that, for the people who will not be looking at the bell.
      </P>
      <P>
        <Path>Admin &rsaquo; Email</Path> shows one card, <Path>SMTP status</Path>:{' '}
        <Path>Status</Path> reads Configured or Not configured, and <Path>Host</Path> and{' '}
        <Path>From</Path> show the relay and the sending mailbox. Those come from{' '}
        <Path>SMTP_HOST</Path>, <Path>SMTP_USER</Path> and <Path>SMTP_PASS</Path> in the{' '}
        <Path>.env</Path> file at the project root; when the card reads Not configured it prints
        the block to paste there, and the <Path>docker compose up -d api</Path> that applies it.
        Configured means those three values are set, not proven: only the test below shows a
        message actually arriving.
      </P>
      <Note>
        What the status is <Em>for</Em> is knowing whether the notifications the tool raises also
        reach an inbox. If it reads Not configured, notifications are still raised and still
        appear under the bell — nothing is lost — but nobody is emailed.
      </Note>

      <H3>Proving it works</H3>
      <P>
        <Btn>Send test email</Btn> sends one message to your own address — the one you signed in
        with, not an address you can type. Success reports the address it went to. Two failures
        are worth recognising:
      </P>
      <UL
        items={[
          <>
            <Em>SMTP is not configured — set SMTP_HOST/SMTP_USER/SMTP_PASS in .env</Em> (409) —
            the status card already said Not configured. Nothing has been sent; the bell still
            works.
          </>,
          <>
            <Em>SMTP send failed: …</Em> (502) — the relay is configured but refused the send. The
            trailing detail is the relay&apos;s own words, shown in a red alert on the card; it is
            your relay, so that is the message to act on.
          </>,
        ]}
      />
      <Warn>
        Only notifications raised in the last hour are ever emailed. Email coming back does not
        release a backlog of everything that happened while it was off — that is deliberate, so
        configuring email late does not send hundreds of stale messages — but it does mean that
        an outage of more than an hour costs those emails permanently. The notifications
        themselves are still in the bell.
      </Warn>

      <SeeAlso
        slugs={[
          'access-groups-and-item-access',
          'analytics-and-activity',
        ]}
      />
    </>
  ),
};
