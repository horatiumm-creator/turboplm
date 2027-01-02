import type { HelpArticle, HelpGroup } from './types';

/*
 * ---------------------------------------------------------------------------
 * ARTICLE IMPORTS — one line per article, alphabetical by slug.
 * ---------------------------------------------------------------------------
 * Each article file exports `article`, so it is imported under an alias named after its
 * slug in camelCase, and the alias is added to HELP_ARTICLES below in the same order.
 * Two lines, both alphabetical: several people can add articles at once and land in
 * different places in each list.
 * ---------------------------------------------------------------------------
 */
import { article as accessGroupsAndItemAccess } from './articles/admin/access-groups-and-item-access';
import { article as analyticsAndActivity } from './articles/insights/analytics-and-activity';
import { article as apiKeysWebhooksAndEmail } from './articles/admin/api-keys-webhooks-and-email';
import { article as baselinesAndBomCompare } from './articles/product/baselines-and-bom-compare';
import { article as buildUnitsGenealogyAndRecall } from './articles/manufacturing/build-units-genealogy-and-recall';
import { article as buildingTheEbom } from './articles/product/building-the-ebom';
import { article as changeOrders } from './articles/changes/change-orders';
import { article as changeRequests } from './articles/changes/change-requests';
import { article as commentsMentionsAndFollows } from './articles/getting-started/comments-mentions-and-follows';
import { article as componentObsolescence } from './articles/sourcing/component-obsolescence';
import { article as customAttributes } from './articles/admin/custom-attributes';
import { article as documentsAndTheVault } from './articles/product/documents-and-the-vault';
import { article as ebomMbomAndCbom } from './articles/concepts/ebom-mbom-and-cbom';
import { article as effectivityAlternatesAndFindNumbers } from './articles/concepts/effectivity-alternates-and-find-numbers';
import { article as electronicSignatures } from './articles/concepts/electronic-signatures';
import { article as findingDuplicateParts } from './articles/product/finding-duplicate-parts';
import { article as findingYourWayAround } from './articles/getting-started/finding-your-way-around';
import { article as freecad } from './articles/product/freecad';
import { article as kicadAndAltiumBoms } from './articles/product/kicad-and-altium-boms';
import { article as lifecycleAndTheEditGate } from './articles/concepts/lifecycle-and-the-edit-gate';
import { article as managingARelease } from './articles/product/managing-a-release';
import { article as materialsAndWhatToBuy } from './articles/product/materials-and-what-to-buy';
import { article as optionsAndTheConfigurator } from './articles/product/options-and-the-configurator';
import { article as partStages } from './articles/admin/part-stages';
import { article as partsAndRevisions } from './articles/concepts/parts-and-revisions';
import { article as processPlansAndTheMbom } from './articles/manufacturing/process-plans-and-the-mbom';
import { article as projectsAndPhaseGates } from './articles/product/projects-and-phase-gates';
import { article as qualityNcrsAndCapas } from './articles/manufacturing/quality-ncrs-and-capas';
import { article as releasingAnAssembly } from './articles/product/releasing-an-assembly';
import { article as requirementsAndTraceability } from './articles/product/requirements-and-traceability';
import { article as reviewsAndApprovalWorkflows } from './articles/changes/reviews-and-approval-workflows';
import { article as riskRegisterAndFmea } from './articles/product/risk-register-and-fmea';
import { article as reworkingABom } from './articles/product/reworking-a-bom';
import { article as rfqsAndQuotes } from './articles/sourcing/rfqs-and-quotes';
import { article as serviceAndAsMaintained } from './articles/manufacturing/service-and-as-maintained';
import { article as signingInAndYourAccount } from './articles/getting-started/signing-in-and-your-account';
import { article as substanceCompliance } from './articles/product/substance-compliance';
import { article as supplierQualification } from './articles/sourcing/supplier-qualification';
import { article as suppliersAndManufacturers } from './articles/sourcing/suppliers-and-manufacturers';
import { article as usingHelp } from './articles/getting-started/using-help';
import { article as waivers } from './articles/manufacturing/waivers';
import { article as workingWithParts } from './articles/product/working-with-parts';

/**
 * Every article in the help centre.
 *
 * Order here is alphabetical by slug purely so the list stays mechanical to edit — nothing
 * reads it in this order. The index groups by `group` and sorts by title; search sorts by
 * score.
 */
// One entry per line, alphabetical by slug — a one-line array would put every writer's
// addition on the same line and turn every parallel edit into a merge conflict.
export const HELP_ARTICLES: HelpArticle[] = [
  accessGroupsAndItemAccess,
  analyticsAndActivity,
  apiKeysWebhooksAndEmail,
  baselinesAndBomCompare,
  buildUnitsGenealogyAndRecall,
  buildingTheEbom,
  changeOrders,
  changeRequests,
  commentsMentionsAndFollows,
  componentObsolescence,
  customAttributes,
  documentsAndTheVault,
  ebomMbomAndCbom,
  effectivityAlternatesAndFindNumbers,
  electronicSignatures,
  findingDuplicateParts,
  findingYourWayAround,
  freecad,
  kicadAndAltiumBoms,
  lifecycleAndTheEditGate,
  managingARelease,
  materialsAndWhatToBuy,
  optionsAndTheConfigurator,
  partStages,
  partsAndRevisions,
  processPlansAndTheMbom,
  projectsAndPhaseGates,
  qualityNcrsAndCapas,
  releasingAnAssembly,
  requirementsAndTraceability,
  reviewsAndApprovalWorkflows,
  riskRegisterAndFmea,
  reworkingABom,
  rfqsAndQuotes,
  serviceAndAsMaintained,
  signingInAndYourAccount,
  substanceCompliance,
  supplierQualification,
  suppliersAndManufacturers,
  usingHelp,
  waivers,
  workingWithParts,
];

/**
 * The sections of the help centre, in the order they appear.
 *
 * The labels match the navigation rail in AppLayout on purpose. Somebody who clicked
 * "Sourcing" to get to RFQs should find the help for it under "Sourcing" too.
 */
export const HELP_GROUPS: { key: HelpGroup; label: string; blurb: string }[] = [
  {
    key: 'getting-started',
    label: 'Getting started',
    blurb: 'Your first hour in TurboPLM: signing in, finding your work, making a first change.',
  },
  {
    key: 'concepts',
    label: 'Concepts',
    blurb: 'What this product means by a revision, a lifecycle state, an eBOM and an mBOM.',
  },
  {
    key: 'product',
    label: 'Product',
    blurb: 'Parts, revisions, bills of materials, documents, requirements and baselines.',
  },
  {
    key: 'changes',
    label: 'Changes',
    blurb: 'Change requests and change orders — proposing, reviewing and releasing a change.',
  },
  {
    key: 'manufacturing',
    label: 'Manufacturing',
    blurb: 'Process plans, build units, traceability, quality records and service history.',
  },
  {
    key: 'sourcing',
    label: 'Sourcing',
    blurb: 'Suppliers, RFQs, quotes, vendor catalogues and the ERP exchange.',
  },
  {
    key: 'insights',
    label: 'Insights',
    blurb: 'Analytics and the activity log — what changed, when, and who changed it.',
  },
  {
    key: 'admin',
    label: 'Admin',
    blurb: 'Workspace settings: people, roles, access groups, workflows and integrations.',
  },
];

export function findArticle(slug: string): HelpArticle | undefined {
  return HELP_ARTICLES.find((article) => article.slug === slug);
}

/**
 * Does one `appRoutes` pattern cover this pathname?
 *
 * Segment by segment, with `:param` matching any one segment — so '/parts/:id' covers
 * '/parts/42' but not '/parts' and not '/parts/42/bom'. Deliberately not a prefix match:
 * '/parts' and '/parts/:id' are different screens with different help, and a prefix rule
 * would show the list article on every part page.
 */
function routeMatches(pattern: string, pathname: string): boolean {
  const patternParts = pattern.split('/').filter(Boolean);
  const pathParts = pathname.split('/').filter(Boolean);
  if (patternParts.length !== pathParts.length) return false;
  return patternParts.every((part, i) => part.startsWith(':') || part === pathParts[i]);
}

/**
 * The articles that help with the screen the reader is on. Drives the header help button.
 *
 * A literal match beats a parameterised one: on '/parts/42', an article listing
 * '/parts/:id' is about that screen, while one that only matched through a wildcard is a
 * looser fit and sorts below it.
 */
export function articlesForRoute(pathname: string): HelpArticle[] {
  const scored = HELP_ARTICLES.map((article) => {
    const matches = article.appRoutes.filter((route) => routeMatches(route, pathname));
    const exact = matches.some((route) => !route.includes(':'));
    return { article, matched: matches.length > 0, exact };
  }).filter((entry) => entry.matched);
  /*
   * A literal match WINS OUTRIGHT, rather than merely sorting first.
   *
   * `/parts/:id` matches any single segment, `duplicates` included — so on
   * /parts/duplicates this used to offer twenty-one articles with the right one at the top
   * and twenty pieces of noise under it. A menu headed "Help for this page" that lists
   * everything about parts is not contextual help; it is the index with a misleading title,
   * and it is exactly the thing somebody gives up on.
   *
   * Where a page claims an article by its own literal path, that is the article it claims —
   * and nothing matched by a wildcard belongs beside it. Where nothing literal matches, as
   * on a real /parts/42, the wildcard matches are all there is and all of them are offered,
   * which is the behaviour this had before and still wants.
   */
  const literal = scored.filter((entry) => entry.exact);
  const chosen = literal.length > 0 ? literal : scored;
  return chosen
    .sort((a, b) => a.article.title.localeCompare(b.article.title))
    .map((entry) => entry.article);
}

function groupLabel(group: HelpGroup): string {
  return HELP_GROUPS.find((g) => g.key === group)?.label ?? group;
}

/**
 * Search, entirely in the browser — there is no help endpoint, and there does not need to
 * be for a few dozen articles.
 *
 * Every word typed must appear somewhere in the article, so adding a word narrows the
 * result rather than widening it. Where a word appears decides the rank: the title counts
 * for more than the keywords, which count for more than the summary. An exact title, or a
 * title the query starts, jumps to the front outright — someone who types "revisions" wants
 * the article called Revisions, not the six that mention them.
 */
export function searchArticles(query: string): HelpArticle[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const terms = q.split(/\s+/);
  const hits: { article: HelpArticle; score: number }[] = [];
  for (const article of HELP_ARTICLES) {
    const title = article.title.toLowerCase();
    // Ordered by weight, so the first field a term hits is the best one it hits.
    const fields = [
      { text: title, weight: 8 },
      { text: article.keywords.join(' ').toLowerCase(), weight: 4 },
      { text: article.summary.toLowerCase(), weight: 2 },
      { text: `${article.group} ${groupLabel(article.group)}`.toLowerCase(), weight: 1 },
    ];
    let score = title === q ? 1000 : title.startsWith(q) ? 200 : 0;
    let matchedEveryTerm = true;
    for (const term of terms) {
      const field = fields.find((f) => f.text.includes(term));
      if (!field) {
        matchedEveryTerm = false;
        break;
      }
      score += field.weight;
    }
    if (matchedEveryTerm) hits.push({ article, score });
  }
  return hits
    .sort((a, b) => b.score - a.score || a.article.title.localeCompare(b.article.title))
    .map((hit) => hit.article);
}
