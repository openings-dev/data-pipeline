import { withSourceLicenseNotices } from "./source-license-notices.mjs";
import { sortOpportunitiesByDate } from "../../opportunities/opportunity-mapper.mjs";
import { buildFacetIndex, buildFacetSummary } from "./facet-index.mjs";
import { buildJobBuckets } from "./jobs.mjs";
import { buildVisibility } from "./visibility.mjs";
import { buildItemPages, buildPageLookup } from "./pages.mjs";
import { staticApiAliasesPath, staticApiCommunitiesPath, staticApiFacetIndexPath, staticApiJobIdsPath, staticApiManifestPath, staticApiOrderPath, staticApiPageLookupPath, staticApiSearchIndexPath, staticApiStatusHistoryPath, staticApiStatusPath, toFile } from "./paths.mjs";
import { buildSearchIndex } from "./search-text.mjs";
import { buildCommunities } from "./communities.mjs";
import { deduplicateOpportunities } from "../../opportunities/deduplicate-opportunities.mjs";
import { classifyFreshness } from "../../opportunities/opportunity-freshness.mjs";
import { buildStaticApiManifest } from "./manifest.mjs";
import { buildOpportunityAliases } from "./aliases.mjs";
import { buildCommunityStatus } from "./community-status.mjs";
import { buildStatusHistory } from "./status-history.mjs";
import { toFactualOpportunity } from "../../opportunities/factual-opportunity.mjs";
import { collectRepositoryItems, collectSynchronizedRepositories } from "./repository-items.mjs";
import { buildAuthorArtifacts } from "./authors.mjs";
function normalizeOpenItems(countrySnapshots, generatedAt, repositories) {
  const allowed = new Map(repositories.map(source => [source.repository.toLowerCase(), source]));
  const itemsById = new Map();
  for (const item of collectRepositoryItems(countrySnapshots)) {
    const source = allowed.get(item.repository?.toLowerCase());
    if (!source || item.issueState !== "open" || item.publicationHold) continue;
    const safe = toFactualOpportunity(item);
    if (safe.publicationHold) continue;
    if (source.excludedIssues?.some(entry => safe.sourceId === item.repository + "#" + entry.number)) continue;
    if (source.contentLicense) safe.contentLicenses = [source.contentLicense];
    itemsById.set(safe.id, safe);
  }
  return sortOpportunitiesByDate(
    deduplicateOpportunities([...itemsById.values()]).map((item) => ({
      ...item,
      freshness: classifyFreshness(item.createdAt, generatedAt),
    })),
  );
}
export function buildStaticApiFiles(params) {
  const {
    snapshotRootDir, generatedAt, countrySnapshots, repositories,
    failedRepositories = [],
    previousStatus = null,
    previousStatusHistory = null,
    startedAt = generatedAt,
  } = params;
  const items = normalizeOpenItems(countrySnapshots, generatedAt, repositories);
  const communities = buildCommunities(repositories, items);
  const synchronizedRepositories = collectSynchronizedRepositories(countrySnapshots);
  const status = buildCommunityStatus({
    generatedAt,
    repositories,
    items,
    failedRepositories,
    previousStatus,
    synchronizedRepositories,
  });
  const statusHistory = buildStatusHistory({
    startedAt,
    completedAt: generatedAt,
    repositories,
    synchronizedRepositories,
    failedRepositories,
    status,
    openOpportunities: items.length,
    previousHistory: previousStatusHistory,
  });
  const aliases = buildOpportunityAliases(items);
  const publicItems = items.map(withSourceLicenseNotices);
  const pages = buildItemPages(publicItems, generatedAt);
  const pageLookup = buildPageLookup(pages);
  const facetIndex = buildFacetIndex(items);
  const authorArtifacts = buildAuthorArtifacts(items, generatedAt);
  const files = pages.map(page => toFile(snapshotRootDir, page.file, page.payload));
  files.push(toFile(snapshotRootDir, "api/source-licenses.json", { generatedAt, sources: repositories.flatMap(source => source.contentLicense ? [source.contentLicense] : []) }));
  files.push(toFile(snapshotRootDir, staticApiPageLookupPath(), { generatedAt, pageLookup }));
  files.push(toFile(snapshotRootDir, staticApiFacetIndexPath(), { generatedAt, ...facetIndex }));
  files.push(toFile(snapshotRootDir, staticApiSearchIndexPath(), {
    generatedAt, items: buildSearchIndex(items),
  }));
  const ids = items.map(item => item.id);
  files.push(toFile(snapshotRootDir, staticApiJobIdsPath(), { generatedAt, ids }));
  files.push(toFile(snapshotRootDir, staticApiOrderPath(), { generatedAt, ids }));
  files.push(toFile(snapshotRootDir, staticApiAliasesPath(), { generatedAt, ...aliases }));
  files.push(toFile(snapshotRootDir, staticApiCommunitiesPath(), { generatedAt, ...communities }));
  files.push(toFile(snapshotRootDir, staticApiStatusPath(), status));
  files.push(toFile(snapshotRootDir, staticApiStatusHistoryPath(), statusHistory));
  files.push(...buildJobBuckets(publicItems, generatedAt).map((bucket) =>
    toFile(snapshotRootDir, bucket.file, bucket.payload),
  ));
  files.push(...authorArtifacts.map((artifact) =>
    toFile(snapshotRootDir, artifact.file, artifact.payload),
  ));
  const manifest = buildStaticApiManifest({ generatedAt, items, pages, facetSummary: buildFacetSummary(facetIndex), facetIndex, communities, aliases, status, statusHistory, authorArtifacts });
  files.push(toFile(snapshotRootDir, staticApiManifestPath(), manifest));
  files.push(toFile(snapshotRootDir, "api/visibility.json", buildVisibility(items, countrySnapshots, repositories)));
  return files;
}
