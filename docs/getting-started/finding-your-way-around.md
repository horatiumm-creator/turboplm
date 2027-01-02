# Finding your way around

What the Dashboard, My Work, the search box and the bell are for, and how the left-hand rail is organised.

*In the app: `/`, `/my-work`*

---

The app has the same frame on every screen: a navigation rail down the left, a header across the top with search, Sponsor, the theme switch, help, the notification bell and your avatar, and the page itself in the middle. This article is the first hour — enough to start the day without reading anything else.

## Dashboard

[The Dashboard](https://saas.turboplm.com/) is the state of the workspace at a glance. Six counts across the top — `Total parts`, `In Work`, `In Review`, `Released`, `Process plans` and `Open changes` — then three tables: `Recent parts`, `My in-work revisions` and `Recent changes`. Part numbers and change numbers in those tables are links straight to the item.

> [!NOTE]
> Every number on this page counts only what you are allowed to see. Where individual parts have been restricted, two people can open the Dashboard side by side and read different totals. That is the access control working, not a stale figure.

## My Work

[My Work](https://saas.turboplm.com/my-work) is the page to start the day on. The Dashboard says what is happening in the workspace; this one says what is waiting on you, and everything on it is scoped to your account.

- `Workflow tasks waiting on you` — steps of a running workflow assigned to you, with the change order and the step name. Only tasks on the step that is currently live appear, because those are the only ones you can act on.
- `Stage approvals waiting on you` — parts that somebody has asked to move to another stage, where you are an approver. Shown only when there are any.
- `Reviews waiting on you` — change orders that are in review, where you are a reviewer and have not yet given a decision.
- `My in-work revisions` — revisions you created that are still in work, with the change order managing each one where there is one.
- `My open change requests` — change requests you raised that are still open.
- `My active ECNs` — change orders you created that are still moving: draft, in review or approved.

The two cards at the top carry a count in their title, so an empty pair of them means nothing is blocked on you. The three lists below them show the 20 most recent rows each; for the whole set, use the list page for that type — `Changes › Change Requests` or `Changes › Change Orders`.

## The search box

The `Search parts, documents, changes…` box in the header searches the whole workspace. Type two characters or more and results appear grouped by type: `Parts`, `Documents`, `Changes`, `Requests`, `Manufacturers` and `Requirements`. Picking one takes you to the item.

- It matches numbers and names — a part number or part name, a document number or title, a change number or title, a requirement number or title, a manufacturer name.
- At most five hits per group, so it is a jump-to, not a report. Where you want the whole set, go to the list page for that type and filter there.
- Manufacturers have no page of their own, so a manufacturer hit takes you to the parts list; the count beside the name is how many parts are linked to them.
- Anything you are not allowed to see never appears here.

## The notification bell

The bell carries your unread count and refreshes itself every thirty seconds, so you do not need to reload the page to see something arrive. Notifications come from change work: being assigned as a reviewer or given a workflow task, a decision landing on a change order you raised, a change order being approved, rejected, released or cancelled, a change request being accepted or rejected, a quality record or a project assigned to you, and a comment on a markup.

- Clicking an item marks it read and takes you to whatever it is about.
- **Mark all read** clears the count without opening anything.
- **Refresh** re-reads the list immediately rather than waiting for the next poll.

> [!NOTE]
> The panel shows the most recent few. Notifications are personal — you only ever see your own — and a **VIEWER** gets them and can clear them like anyone else, which is what makes a read-only account workable for a reviewer.

## The navigation rail

`Dashboard` and `My Work` sit at the top on their own. Everything else is grouped, and the groups match the way the work divides:

- `Product` — Parts, Documents, Requirements, Materials, Substances, Risks (FMEA), BOM Compare, Baselines, Configurator.
- `Changes` — Change Requests and Change Orders.
- `Manufacturing` — Build Units, Traceability, Quality, Waivers, Service.
- `Sourcing` — Suppliers, Qualifications, RFQs, Catalog Import, Obsolescence, ERP Exchange.
- `Projects` — on its own, not inside a group.
- `Insights` — Analytics and Activity.
- `Admin` — Users, Access Groups, Attributes, Workflows, Signatures, Email, Catalog Mappings, Integration. The group only appears for an **ADMIN**, and typing one of its addresses as a non-admin returns you to the Dashboard.

The group holding the page you are on opens itself, including when you arrive from search or from a link, so the rail always shows where you are. Closing a group stays your decision.

### On a narrow screen

Below a tablet width the rail collapses to a column of icons, and choosing a destination collapses it again so the page gets the width back. The control at the foot of the rail expands and collapses it by hand. In the header the search field narrows and your name is dropped — the avatar beside it opens the same menu.

## See also

- [Signing in and your account](../getting-started/signing-in-and-your-account.md)
- [Using this help](../getting-started/using-help.md)
