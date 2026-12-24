/*
 * The documentation sections, and the order they appear in.
 *
 * Shared by build-docs.mjs (Markdown) and build-docs-html.mjs (the turboplm.com pages) so the
 * two cannot disagree about what the sections are called or what order they run in. The order
 * mirrors the app's navigation rail, plus the two sections that have no menu of their own.
 */
export const GROUPS = [
  ['getting-started', 'Getting started', 'A first day in the tool.'],
  ['concepts', 'Concepts', 'What this product means by a revision, an eBOM, an mBOM.'],
  ['product', 'Product', 'Parts, structure, documents and the release path.'],
  ['changes', 'Changes', 'Engineering change requests and notices.'],
  ['manufacturing', 'Manufacturing', 'Process plans, build units and as-built traceability.'],
  ['sourcing', 'Sourcing', 'Suppliers, qualification, compliance and obsolescence.'],
  ['insights', 'Insights', 'Dashboards and reporting.'],
  ['admin', 'Administration', 'Users, roles, access groups and signatures.'],
]
