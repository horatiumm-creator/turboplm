import type { HelpArticle } from '../../types';
import { Btn, Em, H2, H3, Link, Note, P, Path, Role, SeeAlso, Steps, UL, Warn } from '../../prose';

/**
 * Sources: CONTRACTS.md "Item-level access control" (X1-X7); backend/src/lib/acl.ts (the
 * opt-in rule, the admin bypass, WRITE implies READ, 404-never-403, the inactive-group
 * fail-closed reading, REDACTED); backend/src/routes/access.ts (group CRUD, the delete 409
 * and its wording, membership, per-item grants, the duplicate-principal 409, canManageItem's
 * ADMIN/ENGINEER allow-list); frontend/src/pages/AccessGroupsAdmin.tsx and
 * frontend/src/components/ItemAccessCard.tsx (every label quoted below); the redaction
 * appliers in routes/bom.ts (tree + CSV export), traceability.ts (genealogy, as-built),
 * cost.ts (roll-up), materials.ts (requirements), search.ts, notifications.ts, erp.ts.
 */
export const article: HelpArticle = {
  slug: 'access-groups-and-item-access',
  title: 'Access groups and restricting individual items',
  group: 'admin',
  summary:
    'How to limit a part, document, change order, project or build unit to named people — and what everyone else sees once you do.',
  keywords: [
    'acl',
    'permission',
    'permissions',
    'restrict',
    'restricted',
    'confidential',
    'itar',
    'export control',
    'nda',
    'need to know',
    'private',
    'hide',
    'visibility',
    'share',
    'grant',
    'security',
    'team',
    'group',
    '403',
    '404',
    'not found',
  ],
  appRoutes: [
    '/admin/access-groups',
    '/parts/:id',
    '/documents/:id',
    '/ecns/:id',
    '/projects/:id',
    '/build-units/:id',
  ],
  body: () => (
    <>
      <P>
        Roles decide what someone may do anywhere in the workspace: an <Role>ENGINEER</Role> may
        edit parts, a <Role>VIEWER</Role> may not. Item-level access is the other axis. It decides
        who may see <Em>one particular</Em> part, document, change order, project or build unit —
        the pre-launch programme, the customer drawing under NDA, the acquisition that nobody
        outside four people should find.
      </P>
      <P>
        It applies to five kinds of item and no others: parts, documents, change orders (ECNs),
        projects and build units. Change requests, quality records, RFQs, suppliers, requirements
        and materials have no access list of their own.
      </P>

      <H2>The default, and the moment it changes</H2>
      <P>
        An item with no grants on it is open. Everyone the role rules already allow can read it
        and write it, exactly as if this feature did not exist. That is the state of every item
        until somebody deliberately changes it.
      </P>
      <P>
        Adding the <Em>first</Em> grant is what restricts the item. From that moment only the
        people and groups on the list — and administrators — can see it at all. This is the
        opposite of what &ldquo;add access&rdquo; sounds like, which is why the dialog changes its
        own title to <Btn>Restrict this item</Btn> and its confirm button to{' '}
        <Btn>Restrict and grant</Btn> when the list is still empty.
      </P>
      <Warn>
        The first grant hides the item from everyone you did not name. If you grant read access to
        one colleague on a part that the whole team was working on, the rest of the team loses it
        immediately — from lists, from search, from their own bookmarks. Grant the group first, or
        grant the group in the same sitting.
      </Warn>
      <P>
        Removing the last grant reverses it. The item goes back to role-only access and the panel
        says so: &ldquo;The last grant is gone — this part is open to everyone again&rdquo;.
      </P>

      <H2>The Access panel</H2>
      <P>
        Every part, document, change order, project and build unit page carries an{' '}
        <Path>Access</Path> panel. Its title tag is the fastest way to read the item&apos;s state:
        a green <Path>Open</Path> tag means no grants exist, a red <Path>Restricted</Path> tag
        means the list below is now the whole audience.
      </P>
      <P>
        When there are grants, they are listed with <Path>Who</Path> (a group or a single user),{' '}
        <Path>Permission</Path>, and <Path>Granted by</Path> with the date. Anyone who can read
        the item can read that list — it is deliberately not a secret who else is on it.
      </P>
      <P>
        The <Btn>Grant access</Btn> button and the <Btn>Remove</Btn> links only appear if you may
        manage the item&apos;s access, which means write access on that item, or <Role>ADMIN</Role>.
        A read-only grant lets you see who else has access but not change it. A{' '}
        <Role>VIEWER</Role> never manages access, even holding a write grant — the role gate runs
        first.
      </P>

      <H3>Granting access</H3>
      <Steps
        items={[
          {
            title: 'Open the item and find the Access panel',
            detail:
              'On a part it sits above the tabs, under the signature panel. On a document, change order, project or build unit it is at the foot of the page.',
          },
          {
            title: 'Click Grant access',
            detail:
              'If the item is still open, the dialog is titled Restrict this item and the information icon beside that title explains what is about to happen.',
          },
          {
            title: 'Choose Access group or Single user under Grant to',
            detail:
              'The group picker offers active groups only, each with its member count. The user picker offers everyone in the organisation.',
          },
          {
            title: 'Choose Read or Read + write',
            detail:
              'Read + write covers both — someone granted write never needs a second read grant.',
          },
          {
            title: 'Confirm',
            detail:
              'On the first grant the button reads Restrict and grant, and the confirmation message says the item is now restricted to the list below.',
          },
        ]}
      />
      <Note>
        One grant per principal per item. To change somebody from read to read + write, remove the
        existing grant and add the new one. Adding a second grant for the same group or person is
        refused with a 409 naming the access they already have.
      </Note>

      <H2>What someone without access sees</H2>
      <P>
        Nothing. That is the whole design, and it goes further than hiding a button:
      </P>
      <UL
        items={[
          'The item is absent from its list page.',
          'It is absent from global search — the miss people most often assume is a bug.',
          'A direct link reports "Part not found" (or document, ECN, project, build unit) rather than a permission error. A "forbidden" would confirm the item exists, which is exactly what the restriction is protecting.',
          'CSV and report exports apply the same rules as the screen they mirror, so exporting is not a way around it.',
          'Notifications raised before the restriction stay in the bell as history, but their link is removed rather than leading to a dead page.',
        ]}
      />
      <Note>
        Because a hidden item and a deleted item answer identically, &ldquo;not found&rdquo; from a
        link a colleague sent you is not proof the item is gone. Ask them, or ask an administrator
        — an <Role>ADMIN</Role> always passes and can see who is on the list.
      </Note>

      <H2>Inside a BOM, genealogy and where-used: Restricted, not missing</H2>
      <P>
        Dropping a hidden child out of a structure would be a lie about the structure: quantities
        would stop adding up and a cost roll-up would quietly under-report. So inside a structure
        a hidden item keeps its row and loses its identity.
      </P>
      <UL
        items={[
          <>
            On the <Path>eBOM</Path> tab the line stays with its find number, quantity and unit of
            measure. The part number and name read <Path>Restricted</Path>, the revision is blank,
            and the branch does not expand — a subtree of redacted rows would still disclose the
            shape of the assembly.
          </>,
          <>
            In <Path>Where Used</Path> a consuming assembly you cannot read still appears, so the
            answer to &ldquo;is anything using this part?&rdquo; is never a falsely empty list. Its
            lifecycle stays visible, because that is what tells you whether the row matters.
          </>,
          <>
            In genealogy and the as-built record a hidden unit or part shows as{' '}
            <Path>Restricted</Path> in the same way, in both directions of the walk.
          </>,
          <>
            In a cost roll-up a hidden child contributes an unknown cost, so it is listed under the
            missing-cost warning as <Path>Restricted</Path> and every total above it is left blank.
            A smaller number that still looked authoritative would be worse.
          </>,
          <>
            In material requirements hidden descendants keep their quantities in every total — a
            censored stock buy is wrong in the direction nobody checks — and appear as{' '}
            <Path>Restricted</Path> in the contributor list.
          </>,
        ]}
      />
      <P>
        The same substitution reaches the BOM CSV export: a redacted line exports as{' '}
        <Path>Restricted</Path> with an empty category.
      </P>

      <H2>Access groups</H2>
      <P>
        A group is a named list of people. It grants nothing on its own — only a grant on an item
        does — so creating one is safe, and it is the unit you want to be granting access to: one
        grant on the item, membership maintained in one place.
      </P>
      <P>
        Only an <Role>ADMIN</Role> manages groups, at{' '}
        <Link to="/admin/access-groups">Admin &rsaquo; Access Groups</Link>. The table shows each
        group&apos;s <Path>Members</Path> count, its <Path>Grants</Path> count — how many items it
        appears on, across all five types — and an <Path>Active</Path> switch.
      </P>
      <Steps
        items={[
          {
            title: 'Click New group',
            detail: 'Give it a Name and, optionally, a Description. Names are unique.',
          },
          {
            title: 'Click the group name to open its member list',
            detail: 'A card appears below the table, titled "Members of <group>".',
          },
          {
            title: 'Pick someone in Add a user and click Add',
            detail:
              'The picker hides people who are already members. A group with no members grants access to nobody, and the card says so.',
          },
          {
            title: 'Grant the group access on the items it is for',
            detail:
              'That happens on each item, in its Access panel — not here. Nothing on this page restricts anything.',
          },
        ]}
      />

      <H3>Deactivating versus deleting</H3>
      <P>
        The <Path>Active</Path> switch is the group-wide kill switch: every grant the group holds
        stops applying at once, everywhere, and the items concerned stay restricted. It is
        reversible — switching it back on restores every grant. That is usually what you want.
      </P>
      <Warn>
        Deleting a group would delete every grant it holds and widen access on every item it
        appears on, with no other outward sign, so the server refuses while the count is above
        zero: <Em>&ldquo;… still holds 4 item grants — remove them first, or deleting the group
        would widen access on every item it appears on&rdquo;</Em>. Remove the grants item by item
        first, or deactivate the group instead.
      </Warn>
      <P>
        Removing a member is not guarded, because revoking that person&apos;s access is exactly
        what it is for. It takes effect on every item the group is granted on, immediately, and
        adding them back restores it.
      </P>
      <Note>
        A grant may name an inactive group — the server accepts it. It then restricts the item
        while granting nobody, which is the fail-closed reading, and reactivating the group makes
        it live. The picker in the Access panel offers active groups only, so this arises when a
        group is deactivated after the grant was made.
      </Note>

      <H2>When something is refused</H2>
      <UL
        items={[
          <>
            &ldquo;Part not found&rdquo; on an item you were sent a link to — you have no grant on
            it, or it no longer exists. The two are deliberately indistinguishable.
          </>,
          <>
            &ldquo;You do not have write access to this part&rdquo; (403) — you can read it, your
            grant is read-only. Ask anyone who holds write access on it, or an administrator, to
            upgrade you: they remove your read grant and add a read + write one.
          </>,
          <>
            &ldquo;… already has READ access to this part&rdquo; (409) — a grant for that group or
            person exists already. Remove it before adding a different permission.
          </>,
          <>
            The <Btn>Grant access</Btn> button is missing — you hold read-only access, or you are a{' '}
            <Role>VIEWER</Role>. Managing access needs write on the item, or <Role>ADMIN</Role>.
          </>,
        ]}
      />
      <Note>
        An administrator always passes, read and write, on every item. That is deliberate: grants
        are made item by item and people do lock themselves out, and without an unconditional
        admin path there would be no way back. It also means an item can never be made invisible
        to the whole organisation.
      </Note>

      <SeeAlso
        slugs={[
          'working-with-parts',
          'documents-and-the-vault',
          'custom-attributes',
        ]}
      />
    </>
  ),
};
